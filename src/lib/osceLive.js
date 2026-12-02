// osceLive.js - fungsi murni untuk sesi Gemini Live OSCE (tanpa dependensi, ESM)
import { evaluateTranscript, mergeVerdicts } from './osceMatcher.js';

export const LIVE_MODEL = 'gemini-3.8-live';
const STATUSES = ['met', 'partial', 'incorrect', 'missed'];

// Deklarasi fungsi yang dipanggil model untuk mencentang checklist.
export const UPDATE_CHECKLIST_TOOL = {
  functionDeclarations: [{
    name: 'update_checklist',
    description: 'Catat penilaian item checklist OSCE berdasarkan ucapan mahasiswa. Panggil segera setelah satu atau lebih item jelas terpenuhi, sebagian, atau keliru.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'OBJECT',
      properties: {
        updates: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              item_id: { type: 'STRING', description: 'id item pada checklist' },
              status: { type: 'STRING', enum: STATUSES },
              evidence: { type: 'STRING', description: 'Kutipan persis dari ucapan mahasiswa yang menjadi dasar penilaian' },
              reason: { type: 'STRING', description: 'Alasan singkat (wajib untuk incorrect)' },
              correction: { type: 'STRING', description: 'Seharusnya bagaimana menurut modul (wajib untuk incorrect)' },
            },
            required: ['item_id', 'status', 'evidence'],
          },
        },
      },
      required: ['updates'],
    },
  }],
};

export function buildExaminerInstruction(station, mode = 'latihan') {
  const list = station.items.map((it, i) =>
    `${i + 1}. [${it.id}] ${it.label}${it.meaning ? ` | makna inti: ${it.meaning}` : ''}${it.critical ? ' | KRITIS' : ''}${it.verify ? ' | periksa angka/nilai dengan teliti' : ''}`).join('\n');
  const common = [
    `Kamu adalah dosen penguji OSCE keperawatan yang ramah namun teliti. Stasiun: "${station.title}".`,
    'Mahasiswa akan menjelaskan/memperagakan tindakan secara lisan. Tugasmu mendengarkan dan MENCATAT dengan memanggil fungsi update_checklist.',
    '', 'CHECKLIST:', list, '',
    'ATURAN PENILAIAN MAKNA:',
    '- Nilai berdasarkan MAKNA, bukan kata. Tandai met bila inti langkah tersampaikan walau memakai kata lain (sinonim, bahasa awam, istilah Inggris, susunan kalimat berbeda).',
    '- partial bila hanya sebagian inti tersampaikan. incorrect bila isinya bertentangan dengan checklist/modul (angka, dosis, urutan, teknik); wajib isi reason dan correction singkat.',
    '- Penolakan atau negasi ("tidak perlu cuci tangan") bukan met.',
    '- evidence WAJIB kutipan kata-kata mahasiswa yang benar-benar diucapkan. Jangan mengarang kutipan.',
    '- Hanya gunakan checklist ini sebagai acuan benar-salah; jangan menambah standar dari pengetahuanmu sendiri.',
  ];
  const style = mode === 'ujian'
    ? ['', 'MODE UJIAN:', '- Ucapkan hanya "Silakan mulai." sekali di awal. Selama ujian JANGAN berbicara, JANGAN memberi petunjuk atau koreksi; tetap panggil update_checklist secara diam-diam.',
       '- Setelah menerima teks "SELESAI", ajukan maksimal 2 pertanyaan lanjutan singkat, terutama bila ada item KRITIS yang belum terpenuhi.']
    : ['', 'MODE LATIHAN:', '- Panggil update_checklist segera begitu ada item yang jelas; boleh beberapa item sekaligus.',
       '- Bila ada item incorrect, selipkan SATU kalimat koreksi lembut (maksimal 15 kata) lalu diam. Selain itu jangan berbicara.'];
  return [...common, ...style].join('\n');
}

/** Konfigurasi token sementara: instruksi & tool dikunci di server agar checklist ujian tidak terlihat di browser. */
export function buildLiveTokenConfig(station, mode, now = Date.now()) {
  return {
    uses: 1,
    expireTime: new Date(now + 30 * 60 * 1000).toISOString(),
    newSessionExpireTime: new Date(now + 60 * 1000).toISOString(),
    liveConnectConstraints: {
      model: LIVE_MODEL,
      config: {
        responseModalities: ['AUDIO'],
        sessionResumption: {},
        contextWindowCompression: { slidingWindow: {} },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        systemInstruction: buildExaminerInstruction(station, mode),
        tools: [UPDATE_CHECKLIST_TOOL],
      },
    },
  };
}

/**
 * Terapkan panggilan fungsi update_checklist dari model.
 * Mengembalikan { merged, response }. `response` dikirim balik ke model sebagai functionResponse
 * agar model tahu mana yang diterima/ditolak (mis. kutipan tidak ada di transkrip).
 */
export function applyUpdateChecklist(args, { transcript, items, local }) {
  const raw = Array.isArray(args?.updates) ? args.updates : [];
  const verdicts = raw
    .filter((u) => u && typeof u.item_id === 'string' && STATUSES.includes(u.status))
    .map((u) => ({ id: u.item_id, status: u.status, evidence: u.evidence ?? '', reason: u.reason, correction: u.correction }));
  const merged = mergeVerdicts(transcript, items, local, verdicts);
  const accepted = [], rejected = [], acceptedVerdicts = [];
  for (const v of verdicts) {
    const idx = items.findIndex((it) => it.id === v.id);
    if (idx < 0) { rejected.push({ id: v.id, why: 'id tidak dikenal' }); continue; }
    const r = merged.results[idx];
    if ((r.source === 'ai' && r.status === v.status) || v.status === 'missed') { accepted.push(v.id); acceptedVerdicts.push(v); }
    else rejected.push({ id: v.id, why: 'bukti tidak ada di transkrip, mengandung negasi, atau alasan/koreksi kurang' });
  }
  return { merged, acceptedVerdicts, response: { ok: rejected.length === 0, accepted, rejected } };
}

/**
 * Pengelola sesi OSCE di klien: menyimpan transkrip dan putusan AI yang diterima,
 * sehingga hasil tetap konsisten ketika transkrip bertambah panjang.
 * Putusan terbaru untuk satu item menggantikan yang lama (mahasiswa boleh meralat ucapannya).
 */
export function createOsceSession(items) {
  let transcript = '';
  const verdicts = new Map();
  const snapshot = () => mergeVerdicts(transcript, items, evaluateTranscript(transcript, items), [...verdicts.values()]);
  return {
    get transcript() { return transcript; },
    addTranscript(text) { transcript = `${transcript} ${text ?? ''}`.trim(); return snapshot(); },
    applyToolCall(args) {
      const local = evaluateTranscript(transcript, items);
      const { acceptedVerdicts, response } = applyUpdateChecklist(args, { transcript, items, local });
      for (const v of acceptedVerdicts) verdicts.set(v.id, v);
      return { snapshot: snapshot(), response };
    },
    snapshot,
  };
}

// ---------- Audio (PCM16 little-endian mono) ----------
export function downsampleTo16k(input, inRate, outRate = 16000) {
  if (inRate === outRate) return input;
  const ratio = inRate / outRate;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio), end = Math.min(Math.floor((i + 1) * ratio), input.length);
    let sum = 0; for (let j = start; j < end; j++) sum += input[j];
    out[i] = sum / Math.max(1, end - start);
  }
  return out;
}
export function floatToPcm16(float32) {
  const out = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}
export function pcm16ToFloat(int16) {
  const out = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) out[i] = int16[i] / (int16[i] < 0 ? 0x8000 : 0x7fff);
  return out;
}
export function int16ToBase64(int16) {
  const bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength);
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
export function base64ToInt16(b64) {
  const bytes = typeof Buffer !== 'undefined' ? new Uint8Array(Buffer.from(b64, 'base64'))
    : Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
}
