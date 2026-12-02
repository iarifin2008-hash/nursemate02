import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import multer from 'multer';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  Behavior,
  FunctionResponseScheduling,
  Modality,
  Type,
  type LiveServerMessage,
} from '@google/genai';
import {
  aiRateLimiter,
  getSupabaseEnv,
  requireSupabaseUser,
  verifySupabaseToken,
  type AuthenticatedRequest,
} from './server/middleware/auth.ts';
import { MODEL_CONFIG, resolveTextModel } from './server/config/models.ts';
import { formatGeminiError, generateStructuredJson, getGeminiClient } from './server/lib/gemini.ts';
import {
  detectFileKind,
  extractTextFromDocx,
  extractTextFromPptx,
  splitIntoChunks,
} from './server/lib/extractor.ts';
import { searchPubMed } from './server/lib/pubmed.ts';
import {
  OSCE_SEMANTIC_RESPONSE_SCHEMA,
  runTwoStageOsceEvaluation,
  type OsceChecklistItemInput,
} from './server/lib/osceEvaluator.ts';
import {
  AnimationDeckSchema,
  CourseAnalysisSchema,
  KrsExtractionSchema,
  ModuleSummaryContentSchema,
  OsceFeedbackSchema,
  OsceSemanticVerdictSchema,
  OsceStationExtractionSchema,
  QuizGenerationSchema,
  SearchAgentAnswerSchema,
  StudyPlanSchema,
} from './src/lib/schemas.ts';
import { buildExaminerInstruction, createOsceSession } from './src/lib/osceLive.js';
import { enrichOsceItemsWithSpokenSynonyms } from './src/lib/osceSynonyms.ts';

const PORT = Number(process.env.PORT || 3000);
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '4mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

// -------------------- Health & Public Config --------------------
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'NurseMate' });
});

app.get('/api/public-config', (_req, res) => {
  const { url, anonKey, configured } = getSupabaseEnv();
  res.json({
    configured,
    supabaseUrl: configured ? url : null,
    supabaseAnonKey: configured ? anonKey : null,
  });
});

// -------------------- Shared Gemini Response Schemas --------------------
const SUMMARY_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    oneMinuteCore: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          text: { type: Type.STRING },
          source: { type: Type.STRING, enum: ['dari modul', 'tambahan AI'] },
        },
        required: ['text', 'source'],
      },
    },
    sections: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          heading: { type: Type.STRING },
          claims: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                text: { type: Type.STRING },
                source: { type: Type.STRING, enum: ['dari modul', 'tambahan AI'] },
              },
              required: ['text', 'source'],
            },
          },
        },
        required: ['id', 'heading', 'claims'],
      },
    },
    conceptMap: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          label: { type: Type.STRING },
          detail: { type: Type.STRING },
          parentId: { type: Type.STRING, nullable: true },
        },
        required: ['id', 'label', 'detail'],
      },
    },
    comparisonTable: {
      type: Type.OBJECT,
      nullable: true,
      properties: {
        title: { type: Type.STRING },
        headers: { type: Type.ARRAY, items: { type: Type.STRING } },
        rows: { type: Type.ARRAY, items: { type: Type.ARRAY, items: { type: Type.STRING } } },
      },
    },
    mnemonics: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          acronym: { type: Type.STRING },
          meaning: { type: Type.STRING },
          explanation: { type: Type.STRING },
        },
        required: ['acronym', 'meaning', 'explanation'],
      },
    },
    clinicalLink: {
      type: Type.OBJECT,
      properties: {
        relevance: { type: Type.STRING },
        miniCase: { type: Type.STRING },
        nursingTakeaway: { type: Type.STRING },
        source: { type: Type.STRING, enum: ['dari modul', 'tambahan AI'] },
      },
      required: ['relevance', 'miniCase', 'nursingTakeaway', 'source'],
    },
    glossary: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          term: { type: Type.STRING },
          definition: { type: Type.STRING },
          source: { type: Type.STRING, enum: ['dari modul', 'tambahan AI'] },
        },
        required: ['term', 'definition', 'source'],
      },
    },
    missingInfoNote: { type: Type.STRING },
  },
  required: ['oneMinuteCore', 'sections', 'conceptMap', 'mnemonics', 'clinicalLink', 'glossary'],
};

async function summarizeTextToStructured(params: {
  title: string;
  text: string;
  model: string;
}) {
  const chunks = splitIntoChunks(params.text, 14000);
  let workingContext = params.text;

  // Untuk dokumen panjang, ringkas bertahap per bab lalu gabungkan
  if (chunks.length > 1) {
    const chunkNotes: string[] = [];
    for (let i = 0; i < Math.min(chunks.length, 6); i++) {
      const ai = getGeminiClient();
      const partialRes = await ai.models.generateContent({
        model: MODEL_CONFIG.defaultText,
        contents: `Ekstrak poin-poin inti keperawatan secara faktual dari bagian ${i + 1}/${chunks.length} modul "${params.title}". Pertahankan angka, dosis, langkah, dan istilah penting:\n\n${chunks[i]}`,
      });
      chunkNotes.push(`=== Bagian ${i + 1} ===\n${partialRes.text ?? ''}`);
    }
    workingContext = chunkNotes.join('\n\n');
  }

  return generateStructuredJson({
    model: params.model,
    systemInstruction:
      'Kamu adalah dosen pembimbing keperawatan yang ramah dan akurat. Buat ringkasan belajar terstruktur dalam Bahasa Indonesia sederhana. ATURAN KETAT: Setiap klaim wajib ditandai "dari modul" (jika benar-benar ada di teks modul) atau "tambahan AI" (jika merupakan penjelasan konteks tambahan). Jika suatu informasi tidak ada di modul, nyatakan dengan jelas pada missingInfoNote dan JANGAN mengarang fakta dari modul.',
    contents: `Judul Modul: ${params.title}\n\nIsi Modul:\n${workingContext}`,
    responseSchema: SUMMARY_RESPONSE_SCHEMA,
    zodSchema: ModuleSummaryContentSchema,
  });
}

// -------------------- 1. MODULES & SUMMARIES --------------------
app.post(
  '/api/modules/process',
  requireSupabaseUser,
  aiRateLimiter,
  upload.single('file'),
  async (req: AuthenticatedRequest, res) => {
    const supabase = req.supabase!;
    const moduleId = String(req.body?.moduleId || '');
    const depthMode = String(req.body?.depthMode || 'standard');
    const model = resolveTextModel(depthMode);

    if (!moduleId) {
      res.status(400).json({ error: 'moduleId wajib diisi.' });
      return;
    }

    try {
      const { data: mod, error: modErr } = await supabase
        .from('modules')
        .select('*')
        .eq('id', moduleId)
        .single();

      if (modErr || !mod) {
        res.status(404).json({ error: 'Modul tidak ditemukan atau Anda tidak memiliki akses.' });
        return;
      }

      await supabase.from('modules').update({ status: 'processing', error: null }).eq('id', moduleId);

      let buffer: Buffer | null = req.file?.buffer ?? null;
      let filename = req.file?.originalname || mod.file_path || mod.title || 'modul.txt';
      let mimeType = req.file?.mimetype || mod.file_type || '';

      if (!buffer && mod.file_path) {
        const { data: blob, error: dlErr } = await supabase.storage.from('modules').download(mod.file_path);
        if (dlErr || !blob) {
          throw new Error('File modul tidak dapat dibaca dari penyimpanan.');
        }
        buffer = Buffer.from(await blob.arrayBuffer());
      }

      let extractedText = mod.extracted_text || '';
      if (buffer) {
        const kind = detectFileKind(filename, mimeType);
        if (kind === 'pdf') {
          const ai = getGeminiClient();
          const pdfPart = {
            inlineData: {
              mimeType: 'application/pdf',
              data: buffer.toString('base64'),
            },
          };
          const extractRes = await ai.models.generateContent({
            model: MODEL_CONFIG.defaultText,
            contents: {
              parts: [
                pdfPart,
                {
                  text: 'Ekstrak seluruh teks penting, judul bab, poin klinis, angka/dosis, dan langkah prosedur dari PDF modul keperawatan ini secara utuh dalam Bahasa Indonesia agar bisa dipelajari.',
                },
              ],
            },
          });
          extractedText = (extractRes.text ?? '').trim();
        } else if (kind === 'docx') {
          extractedText = await extractTextFromDocx(buffer);
        } else if (kind === 'pptx') {
          extractedText = await extractTextFromPptx(buffer);
        } else if (kind === 'text') {
          extractedText = buffer.toString('utf8').trim();
        } else {
          throw new Error('Format file belum didukung. Gunakan PDF, DOCX, PPTX, TXT, atau MD.');
        }
      }

      if (!extractedText || extractedText.length < 20) {
        throw new Error('Teks pada modul terlalu pendek atau tidak terbaca. Pastikan file tidak terkunci/kosong.');
      }

      const summaryContent = await summarizeTextToStructured({
        title: mod.title,
        text: extractedText,
        model,
      });

      await supabase
        .from('modules')
        .update({
          extracted_text: extractedText.slice(0, 120000),
          status: 'ready',
          error: null,
        })
        .eq('id', moduleId);

      await supabase.from('summaries').delete().eq('module_id', moduleId).eq('kind', 'full');
      const { data: savedSummary, error: sumErr } = await supabase
        .from('summaries')
        .insert({
          module_id: moduleId,
          kind: 'full',
          content: summaryContent,
        })
        .select('*')
        .single();

      if (sumErr) throw sumErr;

      res.json({
        moduleId,
        status: 'ready',
        extractedTextPreview: extractedText.slice(0, 500),
        summary: savedSummary,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memproses modul.';
      await supabase.from('modules').update({ status: 'failed', error: msg }).eq('id', moduleId);
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: msg.includes('Format') || msg.includes('terbaca') ? msg : formatted.message });
    }
  },
);

app.post('/api/modules/merge-summary', requireSupabaseUser, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
  try {
    const supabase = req.supabase!;
    const moduleIds: string[] = Array.isArray(req.body?.moduleIds) ? req.body.moduleIds : [];
    const depthMode = String(req.body?.depthMode || 'standard');
    if (moduleIds.length < 2) {
      res.status(400).json({ error: 'Pilih minimal 2 modul untuk digabungkan.' });
      return;
    }

    const { data: mods, error } = await supabase
      .from('modules')
      .select('id, title, extracted_text')
      .in('id', moduleIds);

    if (error || !mods?.length) {
      res.status(404).json({ error: 'Modul tidak ditemukan.' });
      return;
    }

    const combinedText = mods
      .map((m) => `=== MODUL: ${m.title} ===\n${(m.extracted_text || '').slice(0, 18000)}`)
      .join('\n\n');

    const mergedTitle = `Ringkasan Gabungan (${mods.map((m) => m.title).join(' + ')})`;
    const summaryContent = await summarizeTextToStructured({
      title: mergedTitle,
      text: combinedText,
      model: resolveTextModel(depthMode),
    });

    const { data: savedSummary, error: saveErr } = await supabase
      .from('summaries')
      .insert({
        module_id: mods[0].id,
        kind: 'merged',
        content: summaryContent,
      })
      .select('*')
      .single();

    if (saveErr) throw saveErr;
    res.json({ title: mergedTitle, summary: savedSummary });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/modules/section-assist', requireSupabaseUser, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
  try {
    const action = req.body?.action === 'example' ? 'example' : 'simplify';
    const heading = String(req.body?.heading || '');
    const content = String(req.body?.content || '');
    const depthMode = String(req.body?.depthMode || 'standard');
    if (!content) {
      res.status(400).json({ error: 'Konten bagian wajib diisi.' });
      return;
    }

    const ai = getGeminiClient();
    const prompt =
      action === 'simplify'
        ? `Jelaskan bagian "${heading}" berikut dengan Bahasa Indonesia yang jauh lebih sederhana, ramah untuk mahasiswa keperawatan baru, maksimal 4 poin pendek atau analogi mudah:\n\n${content}`
        : `Berikan 1 contoh kasus klinis keperawatan nyata yang singkat dan mudah dipahami untuk menjelaskan bagian "${heading}" berikut:\n\n${content}`;

    const response = await ai.models.generateContent({
      model: resolveTextModel(depthMode),
      contents: prompt,
    });

    res.json({ text: response.text ?? '' });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// -------------------- 2. ANIMATIONS & ILLUSTRATIONS --------------------
app.post('/api/animations/generate', requireSupabaseUser, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
  try {
    const supabase = req.supabase!;
    const topic = String(req.body?.topic || '').trim();
    const moduleId = req.body?.moduleId ? String(req.body.moduleId) : null;
    const category = String(req.body?.category || 'prosedur');
    const depthMode = String(req.body?.depthMode || 'standard');

    if (!topic) {
      res.status(400).json({ error: 'Topik animasi wajib diisi.' });
      return;
    }

    let moduleContext = '';
    if (moduleId) {
      const { data: mod } = await supabase
        .from('modules')
        .select('title, extracted_text')
        .eq('id', moduleId)
        .single();
      if (mod?.extracted_text) {
        moduleContext = `\nAcuan modul "${mod.title}":\n${mod.extracted_text.slice(0, 12000)}`;
      }
    }

    const deck = await generateStructuredJson({
      model: resolveTextModel(depthMode),
      systemInstruction:
        'Kamu adalah ilustrator edukasi medis keperawatan. Buat 4 adegan berurutan berisi SVG animasi (viewBox="0 0 640 360") menggunakan animasi CSS (<style>@keyframes...</style>) atau SMIL (<animate>, <animateTransform>) dengan label Bahasa Indonesia yang jelas dan mudah dibaca. DILARANG menggunakan <script>, event handler inline (onload/onclick), atau URL eksternal (<image href="http...">). Gunakan palet warna hangat teal (#0D9488), mint (#CCFBF1), biru klinis (#0284C7), dan koral (#F43F5E) di latar terang (#F8FAFC).',
      contents: `Buat 4 adegan SVG animasi untuk topik keperawatan: "${topic}" (jenis: ${category}).${moduleContext}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          topic: { type: Type.STRING },
          scenes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                title: { type: Type.STRING },
                narration: { type: Type.STRING },
                category: {
                  type: Type.STRING,
                  enum: ['patofisiologi', 'anatomi', 'prosedur', 'perbandingan', 'mnemonik'],
                },
                svgMarkup: { type: Type.STRING },
              },
              required: ['id', 'title', 'narration', 'category', 'svgMarkup'],
            },
          },
        },
        required: ['topic', 'scenes'],
      },
      zodSchema: AnimationDeckSchema,
    });

    const { data: saved, error } = await supabase
      .from('animations')
      .insert({
        module_id: moduleId,
        topic: deck.topic,
        scenes: deck.scenes,
      })
      .select('*')
      .single();

    if (error) throw error;
    res.json({ animation: saved });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/animations/image', requireSupabaseUser, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
  try {
    const topic = String(req.body?.topic || '').trim();
    if (!topic) {
      res.status(400).json({ error: 'Topik ilustrasi wajib diisi.' });
      return;
    }

    const ai = getGeminiClient();
    const response = await ai.models.generateContent({
      model: MODEL_CONFIG.image,
      contents: {
        parts: [
          {
            text: `Clean educational nursing textbook medical illustration of ${topic}. Clear anatomical/clinical diagram style, soft teal and warm coral accents on clean off-white background, no distorted text.`,
          },
        ],
      },
      config: {
        imageConfig: {
          aspectRatio: '16:9',
        },
      },
    });

    let imageUrl: string | null = null;
    for (const part of response.candidates?.[0]?.content?.parts ?? []) {
      if (part.inlineData?.data) {
        const mime = part.inlineData.mimeType ?? 'image/png';
        imageUrl = `data:${mime};base64,${part.inlineData.data}`;
        break;
      }
    }

    if (!imageUrl) {
      res.status(502).json({ error: 'Model tidak mengembalikan gambar. Coba ubah deskripsi topik.' });
      return;
    }

    res.json({
      imageUrl,
      label: 'Ilustrasi AI, verifikasi dengan modul',
    });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// -------------------- 3. SEARCH AGENT (TANYA AI) --------------------
app.post('/api/search', requireSupabaseUser, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
  try {
    const supabase = req.supabase!;
    const query = String(req.body?.query || '').trim();
    const mode = req.body?.mode === 'modul' ? 'modul' : 'web';
    const moduleIds: string[] = Array.isArray(req.body?.moduleIds) ? req.body.moduleIds : [];
    const history: { role: string; text: string }[] = Array.isArray(req.body?.history) ? req.body.history : [];
    const depthMode = String(req.body?.depthMode || 'standard');
    const model = resolveTextModel(depthMode);

    if (!query) {
      res.status(400).json({ error: 'Pertanyaan wajib diisi.' });
      return;
    }

    const historyText = history
      .slice(-6)
      .map((h) => `${h.role === 'user' ? 'Mahasiswa' : 'Tutor'}: ${h.text}`)
      .join('\n');

    let resultData;

    if (mode === 'modul') {
      let queryBuilder = supabase.from('modules').select('id, title, extracted_text').eq('status', 'ready');
      if (moduleIds.length > 0) {
        queryBuilder = queryBuilder.in('id', moduleIds);
      }
      const { data: mods } = await queryBuilder.limit(6);

      if (!mods?.length) {
        res.status(400).json({ error: 'Belum ada modul siap pakai untuk mode "Dari modul saya". Unggah modul terlebih dahulu atau gunakan mode "Dari web".' });
        return;
      }

      const contextText = mods
        .map((m) => `=== MODUL: ${m.title} ===\n${(m.extracted_text || '').slice(0, 14000)}`)
        .join('\n\n');

      resultData = await generateStructuredJson({
        model,
        systemInstruction:
          'Kamu adalah asisten belajar keperawatan. Jawab HANYA berdasarkan teks modul yang diberikan. ATURAN MUTLAK: Jika jawaban tidak ada dalam modul, isi confidence="tidak ditemukan di modul", nyatakan dengan jujur di shortAnswer dan explanation bahwa informasi tersebut tidak terdapat di modul yang dipilih, dan JANGAN mengarang fakta atau mengambil dari luar modul.',
        contents: `${historyText ? `Riwayat percakapan:\n${historyText}\n\n` : ''}Pertanyaan mahasiswa: ${query}\n\nIsi Modul Terpilih:\n${contextText}`,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            shortAnswer: { type: Type.STRING },
            explanation: { type: Type.STRING },
            clinicalPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
            redFlags: { type: Type.ARRAY, items: { type: Type.STRING } },
            comparisonTable: {
              type: Type.OBJECT,
              nullable: true,
              properties: {
                headers: { type: Type.ARRAY, items: { type: Type.STRING } },
                rows: { type: Type.ARRAY, items: { type: Type.ARRAY, items: { type: Type.STRING } } },
              },
            },
            confidence: { type: Type.STRING, enum: ['tinggi', 'sedang', 'rendah', 'tidak ditemukan di modul'] },
            citations: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  index: { type: Type.INTEGER },
                  title: { type: Type.STRING },
                  sourceType: { type: Type.STRING },
                  url: { type: Type.STRING },
                },
                required: ['index', 'title', 'sourceType', 'url'],
              },
            },
          },
          required: ['shortAnswer', 'explanation', 'clinicalPoints', 'redFlags', 'confidence', 'citations'],
        },
        zodSchema: SearchAgentAnswerSchema,
      });
    } else {
      // Mode Web: Google Search grounding (opsional jika kuota tersedia) + PubMed E-utilities + sintesis Gemini
      const ai = getGeminiClient();

      // Terjemahkan / ringkas kueri Indonesia ke kata kunci klinis Inggris agar pencarian PubMed akurat
      let pubmedQuery = query;
      try {
        const kwRes = await ai.models.generateContent({
          model: 'gemini-3.1-flash-lite',
          contents: `Ekstrak tepat 2 sampai 4 kata kunci medis inti dalam bahasa Inggris untuk mencari jurnal PubMed dari pertanyaan berikut.\nPertanyaan: ${query}`,
          config: {
            systemInstruction:
              'Kembalikan HANYA JSON {"keywords": "kata kunci inggris singkat"}. Jangan pakai operator boolean AND/OR, jangan pakai penjelasan.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                keywords: { type: Type.STRING },
              },
              required: ['keywords'],
            },
          },
        });
        const parsedKw = JSON.parse((kwRes.text ?? '{}').trim()) as { keywords?: string };
        const candidateKw = String(parsedKw.keywords || '')
          .replace(/[\r\n]+/g, ' ')
          .replace(/\b(AND|OR|NOT)\b/g, ' ')
          .replace(/["'`*]/g, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (candidateKw && candidateKw.length <= 80) {
          pubmedQuery = candidateKw;
        }
      } catch {
        pubmedQuery = query;
      }

      const [pubmedArticles, groundedAttempt] = await Promise.all([
        searchPubMed(pubmedQuery, 4).then(async (rows) =>
          rows.length > 0 || pubmedQuery === query ? rows : searchPubMed(query, 4),
        ),
        ai.models
          .generateContent({
            model,
            contents: `${historyText ? `Konteks sebelumnya:\n${historyText}\n\n` : ''}Pertanyaan keperawatan: ${query}\n\nUtamakan sumber klinis tepercaya: Kemenkes RI, WHO, PPNI (SDKI/SLKI/SIKI), CDC, NICE, jurnal bereputasi, dan buku ajar keperawatan. Jawab dalam Bahasa Indonesia yang jelas.`,
            config: {
              tools: [{ googleSearch: {} }],
            },
          })
          .then((res) => ({ ok: true as const, res }))
          .catch((err) => ({ ok: false as const, err })),
      ]);

      const groundedRes = groundedAttempt.ok ? groundedAttempt.res : null;
      const groundingChunks = groundedRes?.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const webSources: { title: string; url: string; sourceType: string }[] = [];
      for (const ch of groundingChunks) {
        if (ch.web?.uri) {
          webSources.push({
            title: ch.web.title || ch.web.uri,
            url: ch.web.uri,
            sourceType: 'Web Grounding',
          });
        }
      }
      for (const pm of pubmedArticles) {
        webSources.push({
          title: `${pm.title} (${pm.journal}${pm.pubdate ? ` ${pm.pubdate}` : ''})`,
          url: pm.url,
          sourceType: 'PubMed',
        });
      }

      const sourceListText = webSources
        .map((s, idx) => `[${idx + 1}] ${s.title} | ${s.sourceType} | ${s.url}`)
        .join('\n');

      const pubmedAbstractsText = pubmedArticles.length
        ? pubmedArticles
            .map(
              (pm, i) =>
                `PubMed #${i + 1} [PMID:${pm.pmid}] ${pm.title} (${pm.journal} ${pm.pubdate})\nAbstrak: ${pm.abstract || 'Abstrak tidak tersedia di ringkasan PubMed.'}`,
            )
            .join('\n\n')
        : 'Tidak ada artikel PubMed yang cocok untuk kata kunci ini.';

      const synthesisPrompt = groundedRes?.text
        ? `${historyText ? `Konteks sebelumnya:\n${historyText}\n\n` : ''}Pertanyaan mahasiswa: ${query}\n\nHasil Pencarian Web Grounding:\n${groundedRes.text}\n\nRingkasan Artikel PubMed:\n${pubmedAbstractsText}\n\nDaftar Sumber Terverifikasi:\n${sourceListText || 'Tidak ada tautan eksternal ditemukan'}`
        : `${historyText ? `Konteks sebelumnya:\n${historyText}\n\n` : ''}Pertanyaan mahasiswa keperawatan: ${query}\n\nCatatan: Pencarian Web Grounding langsung sedang dibatasi kuota API, jadi gunakan abstrak jurnal PubMed terverifikasi di bawah ini serta pengetahuan klinis keperawatan tepercaya (PPNI SDKI/SLKI/SIKI, Kemenkes RI, WHO, NICE, CDC) untuk menyusun jawaban akurat dalam Bahasa Indonesia.\n\nArtikel PubMed Ditemukan (kueri: "${pubmedQuery}"):\n${pubmedAbstractsText}\n\nDaftar Sumber Terverifikasi:\n${sourceListText || 'Tidak ada tautan eksternal ditemukan'}`;

      resultData = await generateStructuredJson({
        model,
        systemInstruction:
          'Susun jawaban klinis keperawatan dalam format JSON terstruktur berbahasa Indonesia yang jelas, praktis untuk mahasiswa keperawatan, dan aman. Sertakan poin klinis, tanda bahaya (redFlags), serta sitasi bernomor yang HANYA merujuk pada Daftar Sumber Terverifikasi yang diberikan (jangan mengarang URL). Jika daftar sumber kosong, biarkan citations kosong dan jelaskan dengan jujur di explanation.',
        contents: synthesisPrompt,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            shortAnswer: { type: Type.STRING },
            explanation: { type: Type.STRING },
            clinicalPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
            redFlags: { type: Type.ARRAY, items: { type: Type.STRING } },
            comparisonTable: {
              type: Type.OBJECT,
              nullable: true,
              properties: {
                headers: { type: Type.ARRAY, items: { type: Type.STRING } },
                rows: { type: Type.ARRAY, items: { type: Type.ARRAY, items: { type: Type.STRING } } },
              },
            },
            confidence: { type: Type.STRING, enum: ['tinggi', 'sedang', 'rendah', 'tidak ditemukan di modul'] },
            citations: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  index: { type: Type.INTEGER },
                  title: { type: Type.STRING },
                  sourceType: { type: Type.STRING },
                  url: { type: Type.STRING },
                },
                required: ['index', 'title', 'sourceType', 'url'],
              },
            },
          },
          required: ['shortAnswer', 'explanation', 'clinicalPoints', 'redFlags', 'confidence', 'citations'],
        },
        zodSchema: SearchAgentAnswerSchema,
      });

      if (resultData.citations.length === 0 && webSources.length > 0) {
        resultData.citations = webSources.slice(0, 6).map((s, i) => ({
          index: i + 1,
          title: s.title,
          sourceType: s.sourceType,
          url: s.url,
        }));
      }
    }

    try {
      await supabase.from('search_history').insert({
        mode,
        query,
        answer: JSON.stringify(resultData),
        sources: resultData.citations,
      });
    } catch {
      // Abaikan error penyimpanan riwayat agar jawaban tetap terkirim ke pengguna
    }

    res.json({
      result: resultData,
      disclaimer: 'Catatan: Informasi ini disusun untuk tujuan belajar mahasiswa keperawatan dan bukan pengganti keputusan klinis.',
    });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// -------------------- 4. QUIZZES & FLASHCARDS --------------------
app.post('/api/quizzes/generate', requireSupabaseUser, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
  try {
    const supabase = req.supabase!;
    const moduleIds: string[] = Array.isArray(req.body?.moduleIds) ? req.body.moduleIds : [];
    const questionType = String(req.body?.questionType || 'mcq');
    const count = Math.min(20, Math.max(1, Number(req.body?.count || 5)));
    const bloom = String(req.body?.bloom || 'C3');
    const focusTopic = String(req.body?.focusTopic || '').trim();
    const sampleQuestions = String(req.body?.sampleQuestions || '').trim();
    const depthMode = String(req.body?.depthMode || 'standard');

    let contextText = '';
    if (moduleIds.length > 0) {
      const { data: mods } = await supabase
        .from('modules')
        .select('id, title, extracted_text')
        .in('id', moduleIds);
      contextText = (mods ?? [])
        .map((m) => `=== MODUL: ${m.title} ===\n${(m.extracted_text || '').slice(0, 12000)}`)
        .join('\n\n');
    }

    if (!contextText && !sampleQuestions) {
      res.status(400).json({ error: 'Pilih minimal satu modul atau tempel contoh soal.' });
      return;
    }

    const typeInstruction =
      questionType === 'mcq'
        ? 'pilihan ganda 5 opsi (A-E) gaya UKMPPN/NCLEX'
        : questionType === 'sata'
          ? 'Select All That Apply (answer berupa array berisi lebih dari 1 opsi benar)'
          : questionType === 'case'
            ? 'kasus klinis vignette keperawatan dengan 5 opsi jawaban'
            : questionType === 'truefalse'
              ? 'benar-salah dengan opsi ["Benar", "Salah"]'
              : 'isian singkat (options kosong [], answer singkat jelas)';

    const generated = await generateStructuredJson({
      model: resolveTextModel(depthMode),
      systemInstruction:
        'Kamu adalah pembuat soal uji kompetensi keperawatan (UKMPPN & NCLEX). Buat soal berkualitas tinggi berbahasa Indonesia dengan pembahasan lengkap, alasan mengapa opsi lain salah, dan rujukan bagian modul.',
      contents: `Buat ${count} soal tipe ${typeInstruction}, level kognitif Bloom ${bloom}.${focusTopic ? ` Topik fokus: ${focusTopic}.` : ''}${sampleQuestions ? `\n\nBuat variasi baru serupa dari contoh soal ini:\n${sampleQuestions}` : ''}${contextText ? `\n\nMateri Modul:\n${contextText}` : ''}`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          questions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                type: { type: Type.STRING, enum: ['mcq', 'sata', 'case', 'truefalse', 'short'] },
                stem: { type: Type.STRING },
                options: { type: Type.ARRAY, items: { type: Type.STRING } },
                answer:
                  questionType === 'sata'
                    ? { type: Type.ARRAY, items: { type: Type.STRING } }
                    : { type: Type.STRING },
                explanation: { type: Type.STRING },
                wrongOptionsReason: { type: Type.STRING },
                topic: { type: Type.STRING },
                bloom: { type: Type.STRING, enum: ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'] },
                source_ref: { type: Type.STRING },
              },
              required: ['type', 'stem', 'options', 'answer', 'explanation', 'topic', 'bloom', 'source_ref'],
            },
          },
        },
        required: ['title', 'questions'],
      },
      zodSchema: QuizGenerationSchema,
    });

    const { data: savedQuiz, error: qErr } = await supabase
      .from('quizzes')
      .insert({
        module_ids: moduleIds,
        title: generated.title,
        config: { questionType, count, bloom, focusTopic },
      })
      .select('*')
      .single();

    if (qErr || !savedQuiz) throw qErr;

    const questionRows = generated.questions.map((q) => ({
      quiz_id: savedQuiz.id,
      type: q.type,
      stem: q.stem,
      options: q.options,
      answer: { correct: q.answer, wrongOptionsReason: q.wrongOptionsReason },
      explanation: `${q.explanation}${q.wrongOptionsReason ? `\n\nAlasan opsi lain salah: ${q.wrongOptionsReason}` : ''}`,
      topic: q.topic,
      bloom: q.bloom,
      source_ref: q.source_ref,
    }));

    const { data: savedQuestions, error: qsErr } = await supabase
      .from('questions')
      .insert(questionRows)
      .select('*');

    if (qsErr) throw qsErr;
    res.json({ quiz: savedQuiz, questions: savedQuestions });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/quizzes/remedial', requireSupabaseUser, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
  try {
    const supabase = req.supabase!;
    const weakTopics: string[] = Array.isArray(req.body?.weakTopics) ? req.body.weakTopics : [];
    const wrongStems: string[] = Array.isArray(req.body?.wrongStems) ? req.body.wrongStems : [];
    const moduleIds: string[] = Array.isArray(req.body?.moduleIds) ? req.body.moduleIds : [];

    if (wrongStems.length === 0) {
      res.status(400).json({ error: 'Tidak ada soal salah untuk dibuatkan remedial.' });
      return;
    }

    const generated = await generateStructuredJson({
      model: MODEL_CONFIG.defaultText,
      systemInstruction:
        'Buat soal remedial keperawatan baru yang menargetkan konsep yang sebelumnya dijawab salah oleh mahasiswa. Sertakan pembahasan jelas.',
      contents: `Topik lemah: ${weakTopics.join(', ')}\nSoal yang sebelumnya salah:\n- ${wrongStems.slice(0, 6).join('\n- ')}\n\nBuat ${Math.min(5, Math.max(3, wrongStems.length))} soal pilihan ganda remedial.`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          questions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                type: { type: Type.STRING, enum: ['mcq', 'case'] },
                stem: { type: Type.STRING },
                options: { type: Type.ARRAY, items: { type: Type.STRING } },
                answer: { type: Type.STRING },
                explanation: { type: Type.STRING },
                wrongOptionsReason: { type: Type.STRING },
                topic: { type: Type.STRING },
                bloom: { type: Type.STRING, enum: ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'] },
                source_ref: { type: Type.STRING },
              },
              required: ['type', 'stem', 'options', 'answer', 'explanation', 'topic', 'bloom', 'source_ref'],
            },
          },
        },
        required: ['title', 'questions'],
      },
      zodSchema: QuizGenerationSchema,
    });

    const { data: savedQuiz, error: qErr } = await supabase
      .from('quizzes')
      .insert({
        module_ids: moduleIds,
        title: `Remedial: ${generated.title}`,
        config: { remedial: true, weakTopics },
      })
      .select('*')
      .single();

    if (qErr || !savedQuiz) throw qErr;

    const { data: savedQuestions, error: qsErr } = await supabase
      .from('questions')
      .insert(
        generated.questions.map((q) => ({
          quiz_id: savedQuiz.id,
          type: q.type,
          stem: q.stem,
          options: q.options,
          answer: { correct: q.answer, wrongOptionsReason: q.wrongOptionsReason },
          explanation: `${q.explanation}${q.wrongOptionsReason ? `\n\nAlasan opsi lain salah: ${q.wrongOptionsReason}` : ''}`,
          topic: q.topic,
          bloom: q.bloom,
          source_ref: q.source_ref,
        })),
      )
      .select('*');

    if (qsErr) throw qsErr;
    res.json({ quiz: savedQuiz, questions: savedQuestions });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// -------------------- 5. KRS / COURSES & STUDY PLAN --------------------
app.post(
  '/api/courses/extract-krs',
  requireSupabaseUser,
  aiRateLimiter,
  upload.single('file'),
  async (req: AuthenticatedRequest, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Unggah file PDF atau foto KRS terlebih dahulu.' });
        return;
      }

      const part = {
        inlineData: {
          mimeType: req.file.mimetype || 'application/pdf',
          data: req.file.buffer.toString('base64'),
        },
      };

      const extracted = await generateStructuredJson({
        model: MODEL_CONFIG.defaultText,
        systemInstruction:
          'Ekstrak daftar mata kuliah dari dokumen/foto KRS mahasiswa keperawatan ini. day_of_week: 0=Minggu, 1=Senin, 2=Selasa, 3=Rabu, 4=Kamis, 5=Jumat, 6=Sabtu. Format jam HH:MM.',
        contents: {
          parts: [part, { text: 'Ekstrak semua mata kuliah (nama, kode, SKS, dosen, hari, jam mulai, jam selesai, ruangan).' }],
        },
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            courses: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  code: { type: Type.STRING },
                  sks: { type: Type.INTEGER },
                  lecturer: { type: Type.STRING },
                  day_of_week: { type: Type.INTEGER, nullable: true },
                  start_time: { type: Type.STRING },
                  end_time: { type: Type.STRING },
                  room: { type: Type.STRING },
                },
                required: ['name'],
              },
            },
          },
          required: ['courses'],
        },
        zodSchema: KrsExtractionSchema,
      });

      res.json(extracted);
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  },
);

app.post('/api/courses/analyze', requireSupabaseUser, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
  try {
    const supabase = req.supabase!;
    const courseId = String(req.body?.courseId || '');
    const depthMode = String(req.body?.depthMode || 'standard');

    const { data: course, error } = await supabase.from('courses').select('*').eq('id', courseId).single();
    if (error || !course) {
      res.status(404).json({ error: 'Mata kuliah tidak ditemukan.' });
      return;
    }

    const analysis = await generateStructuredJson({
      model: resolveTextModel(depthMode),
      systemInstruction:
        'Kamu adalah penasihat akademik keperawatan. Buat perkiraan silabus topik mingguan untuk mata kuliah ini. Tandai semua topik sebagai estimasi agar mahasiswa mencocokkan dengan RPS kampus.',
      contents: `Mata kuliah: ${course.name} (${course.code || '-'}, ${course.sks || 2} SKS, Semester ${course.semester || '-'})`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          estimatedTopics: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                week: { type: Type.INTEGER },
                topic: { type: Type.STRING },
                priority: { type: Type.STRING, enum: ['tinggi', 'sedang', 'rendah'] },
                note: { type: Type.STRING },
              },
              required: ['week', 'topic', 'priority'],
            },
          },
          weeklyPlan: { type: Type.STRING },
          examTips: { type: Type.STRING },
        },
        required: ['estimatedTopics', 'weeklyPlan', 'examTips'],
      },
      zodSchema: CourseAnalysisSchema,
    });

    await supabase.from('courses').update({ analysis }).eq('id', courseId);
    res.json({ analysis });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post('/api/schedules/study-plan', requireSupabaseUser, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
  try {
    const supabase = req.supabase!;
    const [{ data: courses }, { data: schedules }] = await Promise.all([
      supabase.from('courses').select('name, sks, day_of_week'),
      supabase.from('schedules').select('title, kind, starts_at').eq('done', false),
    ]);

    const exams = (schedules ?? []).filter((s) => ['ujian', 'osce', 'tugas'].includes(s.kind));
    const plan = await generateStructuredJson({
      model: MODEL_CONFIG.defaultText,
      systemInstruction:
        'Susun rencana belajar mingguan realistis untuk mahasiswa keperawatan berdasarkan mata kuliah KRS dan jadwal ujian/OSCE mendatang.',
      contents: `Daftar KRS: ${JSON.stringify(courses ?? [])}\nJadwal Ujian/OSCE/Tugas: ${JSON.stringify(exams)}\nBuat 4-6 sesi belajar terjadwal dalam 14 hari ke depan.`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          items: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                kind: { type: Type.STRING, enum: ['belajar', 'osce', 'tugas'] },
                suggestedDateOffsetDays: { type: Type.INTEGER },
                suggestedHour: { type: Type.INTEGER },
                durationMinutes: { type: Type.INTEGER },
                notes: { type: Type.STRING },
              },
              required: ['title', 'kind', 'suggestedDateOffsetDays', 'suggestedHour', 'durationMinutes'],
            },
          },
        },
        required: ['items'],
      },
      zodSchema: StudyPlanSchema,
    });

    const now = new Date();
    const inserts = plan.items.map((item) => {
      const start = new Date(now);
      start.setDate(start.getDate() + item.suggestedDateOffsetDays);
      start.setHours(item.suggestedHour, 0, 0, 0);
      const end = new Date(start.getTime() + item.durationMinutes * 60000);
      return {
        title: item.title,
        kind: item.kind,
        starts_at: start.toISOString(),
        ends_at: end.toISOString(),
        repeat_weekly: false,
        remind_minutes: [60, 15],
        notes: item.notes,
        done: false,
      };
    });

    const { data: created, error } = await supabase.from('schedules').insert(inserts).select('*');
    if (error) throw error;
    res.json({ created });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// -------------------- 6. OSCE ENDPOINTS --------------------
app.post(
  '/api/osce/extract-station',
  requireSupabaseUser,
  aiRateLimiter,
  upload.single('file'),
  async (req: AuthenticatedRequest, res) => {
    try {
      const supabase = req.supabase!;
      const rawTextInput = String(req.body?.text || '').trim();
      const moduleId = req.body?.moduleId ? String(req.body.moduleId) : null;
      const depthMode = String(req.body?.depthMode || 'standard');

      let sourceParts: unknown[] = [];
      let textContext = rawTextInput;

      if (req.file) {
        const kind = detectFileKind(req.file.originalname, req.file.mimetype);
        if (kind === 'pdf') {
          sourceParts.push({
            inlineData: {
              mimeType: 'application/pdf',
              data: req.file.buffer.toString('base64'),
            },
          });
        } else if (kind === 'docx') {
          textContext += `\n${await extractTextFromDocx(req.file.buffer)}`;
        } else if (kind === 'pptx') {
          textContext += `\n${await extractTextFromPptx(req.file.buffer)}`;
        } else {
          textContext += `\n${req.file.buffer.toString('utf8')}`;
        }
      } else if (moduleId && !textContext) {
        const { data: mod } = await supabase
          .from('modules')
          .select('title, extracted_text')
          .eq('id', moduleId)
          .single();
        if (mod?.extracted_text) {
          textContext = `Modul ${mod.title}:\n${mod.extracted_text.slice(0, 18000)}`;
        }
      }

      if (!textContext.trim() && sourceParts.length === 0) {
        res.status(400).json({ error: 'Unggah file modul OSCE, pilih modul, atau tempel daftar langkah OSCE.' });
        return;
      }

      const promptText = `Ekstrak checklist stasiun OSCE keperawatan dari materi berikut.\nSetiap item wajib memiliki:\n- id unik singkat (huruf kecil/angka, mis. "salam", "cuci_tangan")\n- section (mis. "Tahap Pra-Interaksi", "Orientasi", "Tahap Kerja", "Terminasi")\n- label jelas\n- meaning: inti MAKNA langkah dalam 1 kalimat beserta contoh bahasa lisan sehari-hari yang dianggap memenuhi (mis. untuk salam: "Menyapa pasien dengan ucapan salam seperti selamat pagi/siang/sore/malam, assalamualaikum, halo, atau permisi")\n- groups: array grup sinonim untuk pencocokan cepat. ATURAN PENTING groups: gunakan hanya 1 sampai 2 grup konsep inti agar tidak terlalu kaku, dan isi banyak variasi ucapan lisan sehari-hari + istilah klinis (contoh untuk salam: [["salam", "selamat pagi", "selamat siang", "selamat sore", "selamat malam", "assalamualaikum", "halo", "hai", "permisi", "selamat datang"]]; contoh perkenalan: [["perkenalan", "perkenalkan", "nama saya", "saya perawat", "saya suster", "saya ners"]]; contoh cuci tangan: [["cuci tangan", "mencuci tangan", "bersihkan tangan", "handrub", "hand rub", "handwash", "hand hygiene"]]).\n- critical: true untuk langkah wajib/keselamatan pasien (mis. cuci tangan, identifikasi pasien, persetujuan, prinsip steril)\n- weight: bobot 1-3\n- must_order: true jika urutan wajib diperhatikan\n- verify: true jika item mengandung angka, dosis, nilai normal, atau teknik spesifik yang perlu diverifikasi AI\n- reference_text: kutipan singkat dari modul.\n\nMateri:\n${textContext}`;

      const contents = sourceParts.length > 0 ? { parts: [...sourceParts, { text: promptText }] } : promptText;

      const extracted = await generateStructuredJson({
        model: resolveTextModel(depthMode),
        systemInstruction:
          'Kamu adalah dosen penguji OSCE keperawatan yang menyusun rubrik checklist terstruktur berbasis modul.',
        contents: contents as never,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            description: { type: Type.STRING },
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  section: { type: Type.STRING },
                  label: { type: Type.STRING },
                  meaning: { type: Type.STRING },
                  groups: { type: Type.ARRAY, items: { type: Type.ARRAY, items: { type: Type.STRING } } },
                  critical: { type: Type.BOOLEAN },
                  weight: { type: Type.INTEGER },
                  must_order: { type: Type.BOOLEAN },
                  verify: { type: Type.BOOLEAN },
                  reference_text: { type: Type.STRING },
                },
                required: ['id', 'section', 'label', 'meaning', 'groups', 'critical', 'weight', 'must_order', 'verify'],
              },
            },
          },
          required: ['title', 'description', 'items'],
        },
        zodSchema: OsceStationExtractionSchema,
      });

      const { data: station, error: stErr } = await supabase
        .from('osce_stations')
        .insert({
          title: extracted.title,
          description: extracted.description,
          source_module_id: moduleId,
        })
        .select('*')
        .single();

      if (stErr || !station) throw stErr;

      const enrichedItems = enrichOsceItemsWithSpokenSynonyms(
        extracted.items.map((it, idx) => ({
          id: it.id || `item_${idx + 1}`,
          label: it.label,
          meaning: it.meaning,
          groups: it.groups,
        })),
      );

      const { data: items, error: itErr } = await supabase
        .from('osce_items')
        .insert(
          extracted.items.map((it, idx) => ({
            station_id: station.id,
            position: idx,
            section: it.section,
            label: it.label,
            groups: enrichedItems[idx]?.groups ?? it.groups,
            critical: it.critical,
            weight: it.weight,
            must_order: it.must_order,
            reference_text: it.reference_text,
            meaning: it.meaning,
            verify: it.verify,
          })),
        )
        .select('*')
        .order('position');

      if (itErr) throw itErr;
      res.json({ station, items });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  },
);

app.post('/api/osce/evaluate-semantic', requireSupabaseUser, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
  try {
    const stationTitle = String(req.body?.stationTitle || 'Stasiun OSCE');
    const transcript = String(req.body?.transcript || '');
    const items: OsceChecklistItemInput[] = Array.isArray(req.body?.items) ? req.body.items : [];
    const alreadyJudgedIds: string[] = Array.isArray(req.body?.alreadyJudgedIds) ? req.body.alreadyJudgedIds : [];

    const outcome = await runTwoStageOsceEvaluation({
      stationTitle,
      transcript,
      items,
      alreadyJudgedIds,
      evaluateWithAi: async ({ stationTitle: title, transcript: tr, itemsToReview }) => {
        const list = itemsToReview
          .map(
            (it) =>
              `- id: "${it.id}" | label: "${it.label}" | makna inti: "${it.meaning || it.label}"${it.reference_text ? ` | acuan modul: "${it.reference_text}"` : ''}${it.verify ? ' | PERIKSA ANGKA/DOSIS' : ''}`,
          )
          .join('\n');

        return generateStructuredJson({
          model: MODEL_CONFIG.defaultText,
          systemInstruction:
            'Kamu adalah dosen penguji OSCE keperawatan yang menilai berdasarkan MAKNA ucapan, BUKAN kecocokan kata literal dengan draft checklist.\n' +
            'PRINSIP UTAMA:\n' +
            'Mahasiswa berbicara alami dengan bahasa lisan sehari-hari. Cocokkan maksud/maknanya terhadap "makna inti" setiap item!\n' +
            'Contoh pencocokan makna yang BENAR:\n' +
            '- Draft "Mengucapkan salam" -> jika mahasiswa berkata "selamat pagi", "selamat siang", "selamat malam", "halo ibu", "assalamualaikum", atau "permisi pak" => WAJIB status "met".\n' +
            '- Draft "Memperkenalkan diri" -> jika berkata "saya suster Rina", "nama saya Andi mahasiswa perawat" => WAJIB "met".\n' +
            '- Draft "Identifikasi pasien" -> jika berkata "boleh sebutkan nama dan tanggal lahir ibu?" => WAJIB "met".\n' +
            '- Draft "Menjelaskan tujuan & kontrak waktu" -> jika berkata "saya mau cek tensi ibu sekitar 5 menit ya" => WAJIB "met".\n' +
            '- Draft "Meminta persetujuan tindakan" -> jika berkata "apakah bapak bersedia sekarang?", "izin ya bu saya periksa" => WAJIB "met".\n' +
            'ATURAN STATUS:\n' +
            '- "met": makna inti langkah tersampaikan walaupun susunan kata/sinonim berbeda dari draft.\n' +
            '- "partial": baru sebagian komponen penting tersampaikan.\n' +
            '- "incorrect": isi bertentangan dengan acuan modul (mis. salah dosis, salah angka normal, salah prosedur); WAJIB isi reason dan correction singkat.\n' +
            '- "missed": belum ada ucapan yang bermakna sama atau mengandung negasi (mis. "saya tidak mencuci tangan").\n' +
            'ATURAN BUKTI: evidence WAJIB kutipan PERSIS dari Transkrip Mahasiswa sepanjang minimal 2 kata berurutan (ambil kata sekitar jika ucapannya hanya 1 kata). Jangan mengarang kutipan.',
          contents: `Stasiun: ${title}\n\nTranskrip Mahasiswa:\n"${tr}"\n\nItem yang perlu dinilai:\n${list}`,
          responseSchema: OSCE_SEMANTIC_RESPONSE_SCHEMA,
          zodSchema: OsceSemanticVerdictSchema,
        });
      },
    });

    res.json(outcome);
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

app.post(
  '/api/osce/transcribe',
  requireSupabaseUser,
  aiRateLimiter,
  upload.single('audio'),
  async (req: AuthenticatedRequest, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Berkas audio rekaman tidak ditemukan.' });
        return;
      }

      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: MODEL_CONFIG.transcribe,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: req.file.mimetype || 'audio/webm',
                data: req.file.buffer.toString('base64'),
              },
            },
            {
              text: 'Transkripsikan ucapan mahasiswa keperawatan ini dalam Bahasa Indonesia secara akurat. Kembalikan teks transkrip saja tanpa komentar.',
            },
          ],
        },
      });

      res.json({ transcript: (response.text ?? '').trim() });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  },
);

app.post('/api/osce/feedback', requireSupabaseUser, aiRateLimiter, async (req: AuthenticatedRequest, res) => {
  try {
    const stationTitle = String(req.body?.stationTitle || 'Stasiun OSCE');
    const mode = req.body?.mode === 'ujian' ? 'ujian' : 'latihan';
    const transcript = String(req.body?.transcript || '');
    const criticalMissed = Array.isArray(req.body?.criticalMissed) ? req.body.criticalMissed : [];
    const resultsSummary = Array.isArray(req.body?.resultsSummary) ? req.body.resultsSummary : [];

    const feedback = await generateStructuredJson({
      model: MODEL_CONFIG.defaultText,
      systemInstruction:
        'Kamu adalah dosen penguji OSCE keperawatan yang suportif, ramah, dan teliti. Berikan umpan balik terstruktur: 3 hal yang sudah bagus, 3 prioritas perbaikan, evaluasi komunikasi terapeutik (salam, identifikasi pasien, persetujuan tindakan, empati, edukasi/penutup), struktur penyampaian (pembuka, isi, penutup), serta 1-2 pertanyaan lanjutan singkat bila mode="ujian" dan ada langkah kritis terlewat.',
      contents: `Stasiun: ${stationTitle}\nMode: ${mode}\nItem kritis terlewat: ${JSON.stringify(criticalMissed)}\nRingkasan hasil item: ${JSON.stringify(resultsSummary)}\nTranskrip:\n"${transcript}"`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
          priorities: { type: Type.ARRAY, items: { type: Type.STRING } },
          therapeuticCheck: {
            type: Type.OBJECT,
            properties: {
              salam: { type: Type.BOOLEAN },
              identifikasiPasien: { type: Type.BOOLEAN },
              persetujuanTindakan: { type: Type.BOOLEAN },
              empati: { type: Type.BOOLEAN },
              edukasiPenutup: { type: Type.BOOLEAN },
            },
            required: ['salam', 'identifikasiPasien', 'persetujuanTindakan', 'empati', 'edukasiPenutup'],
          },
          structureCheck: {
            type: Type.OBJECT,
            properties: {
              pembuka: { type: Type.BOOLEAN },
              isi: { type: Type.BOOLEAN },
              penutup: { type: Type.BOOLEAN },
            },
            required: ['pembuka', 'isi', 'penutup'],
          },
          followUpQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['strengths', 'priorities', 'therapeuticCheck', 'structureCheck', 'followUpQuestions'],
      },
      zodSchema: OsceFeedbackSchema,
    });

    res.json({ feedback });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
});

// -------------------- HTTP + WebSocket Server (OSCE Live Relay) --------------------
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', async (request, socket, head) => {
  try {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (url.pathname !== '/api/osce/live') {
      return;
    }

    const token = url.searchParams.get('token') || '';
    const stationId = url.searchParams.get('stationId') || '';
    const mode = url.searchParams.get('mode') === 'ujian' ? 'ujian' : 'latihan';

    const verified = token ? await verifySupabaseToken(token) : null;
    if (!verified || !stationId) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    const { data: station } = await verified.supabase
      .from('osce_stations')
      .select('*')
      .eq('id', stationId)
      .single();
    const { data: items } = await verified.supabase
      .from('osce_items')
      .select('*')
      .eq('station_id', stationId)
      .order('position');

    if (!station || !items?.length) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      handleOsceLiveConnection(ws, {
        title: station.title,
        mode,
        items: items.map((it) => ({
          id: it.id,
          label: it.label,
          meaning: it.meaning,
          groups: Array.isArray(it.groups) ? it.groups : [],
          critical: Boolean(it.critical),
          weight: Number(it.weight ?? 1),
          mustOrder: Boolean(it.must_order),
          verify: Boolean(it.verify),
        })),
      });
    });
  } catch {
    socket.destroy();
  }
});

async function handleOsceLiveConnection(
  clientWs: WebSocket,
  station: {
    title: string;
    mode: 'latihan' | 'ujian';
    items: OsceChecklistItemInput[];
  },
) {
  let liveSession: Awaited<ReturnType<ReturnType<typeof getGeminiClient>['live']['connect']>> | null = null;
  const osce = createOsceSession(station.items);

  try {
    const ai = getGeminiClient();
    const instruction = buildExaminerInstruction(station, station.mode);

    liveSession = await ai.live.connect({
      model: MODEL_CONFIG.liveAudio,
      config: {
        responseModalities: [Modality.AUDIO],
        sessionResumption: {},
        contextWindowCompression: { slidingWindow: {} },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } },
        },
        systemInstruction: instruction,
        tools: [
          {
            functionDeclarations: [
              {
                name: 'update_checklist',
                description:
                  'Catat penilaian item checklist OSCE berdasarkan ucapan mahasiswa. Panggil segera setelah satu atau lebih item jelas terpenuhi, sebagian, atau keliru.',
                behavior: Behavior.NON_BLOCKING,
                parameters: {
                  type: Type.OBJECT,
                  properties: {
                    updates: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          item_id: { type: Type.STRING },
                          status: { type: Type.STRING, enum: ['met', 'partial', 'incorrect', 'missed'] },
                          evidence: { type: Type.STRING },
                          reason: { type: Type.STRING },
                          correction: { type: Type.STRING },
                        },
                        required: ['item_id', 'status', 'evidence'],
                      },
                    },
                  },
                  required: ['updates'],
                },
              },
            ],
          },
        ],
      },
      callbacks: {
        onopen: () => {
          if (clientWs.readyState === 1) {
            clientWs.send(JSON.stringify({ type: 'ready' }));
          }
        },
        onmessage: (msg: LiveServerMessage) => {
          if (clientWs.readyState !== 1) return;
          const sc = msg.serverContent;
          if (sc?.inputTranscription?.text) {
            const snapshot = osce.addTranscript(sc.inputTranscription.text);
            clientWs.send(
              JSON.stringify({
                type: 'input_transcript',
                delta: sc.inputTranscription.text,
                transcript: osce.transcript,
                snapshot,
              }),
            );
          }
          if (sc?.outputTranscription?.text) {
            clientWs.send(
              JSON.stringify({
                type: 'examiner_text',
                text: sc.outputTranscription.text,
              }),
            );
          }
          for (const p of sc?.modelTurn?.parts ?? []) {
            if (p.inlineData?.data) {
              clientWs.send(JSON.stringify({ type: 'audio', data: p.inlineData.data }));
            }
          }
          if (sc?.interrupted) {
            clientWs.send(JSON.stringify({ type: 'interrupted' }));
          }
          if (msg.toolCall?.functionCalls?.length) {
            const functionResponses = msg.toolCall.functionCalls.map((fc) => {
              const { snapshot, response } = osce.applyToolCall(fc.args as never);
              clientWs.send(JSON.stringify({ type: 'snapshot', snapshot, transcript: osce.transcript }));
              const hasIncorrect = Array.isArray((fc.args as { updates?: { status?: string }[] })?.updates) &&
                (fc.args as { updates?: { status?: string }[] }).updates!.some((u) => u.status === 'incorrect');
              return {
                id: fc.id,
                name: fc.name,
                response,
                scheduling:
                  station.mode === 'latihan' && hasIncorrect
                    ? FunctionResponseScheduling.WHEN_IDLE
                    : FunctionResponseScheduling.SILENT,
              };
            });
            liveSession?.sendToolResponse({ functionResponses });
          }
        },
        onerror: (err) => {
          if (clientWs.readyState === 1) {
            const formatted = formatGeminiError(err);
            clientWs.send(JSON.stringify({ type: 'error', message: formatted.message }));
          }
        },
        onclose: () => {
          if (clientWs.readyState === 1) {
            clientWs.send(JSON.stringify({ type: 'closed' }));
          }
        },
      },
    });

    clientWs.on('message', (raw) => {
      try {
        const payload = JSON.parse(raw.toString()) as { type?: string; data?: string; text?: string };
        if (!liveSession) return;
        if (payload.type === 'audio' && payload.data) {
          liveSession.sendRealtimeInput({
            audio: { data: payload.data, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (payload.type === 'end') {
          liveSession.sendRealtimeInput({ audioStreamEnd: true });
          liveSession.sendRealtimeInput({ text: payload.text || 'SELESAI' });
        }
      } catch {
        // abaikan frame tidak valid
      }
    });

    clientWs.on('close', () => {
      try {
        liveSession?.close();
      } catch {
        // abaikan
      }
    });
  } catch (err) {
    if (clientWs.readyState === 1) {
      const formatted = formatGeminiError(err);
      clientWs.send(JSON.stringify({ type: 'error', message: formatted.message }));
      clientWs.close();
    }
  }
}

// -------------------- Vite Dev / Production Static --------------------
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server },
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build dist/ tidak ditemukan. Jalankan npm run build.');
      }
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`NurseMate server berjalan di http://localhost:${PORT}`);
  });
}

startServer();
