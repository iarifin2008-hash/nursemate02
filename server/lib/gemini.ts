import { GoogleGenAI, type ContentListUnion } from '@google/genai';
import type { ZodType } from 'zod';

let cachedAi: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY belum tersedia di lingkungan server.');
  }
  if (!cachedAi) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAi;
}

export function formatGeminiError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err ?? 'Kesalahan tidak diketahui');
  const lower = msg.toLowerCase();
  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    return {
      status: 429,
      message: 'Kuota Gemini sedang penuh atau model memerlukan paket berbayar di Settings > Secrets. Coba lagi sebentar atau gunakan mode Standar.',
    };
  }
  if (lower.includes('403') || lower.includes('permission_denied') || lower.includes('api_key_invalid')) {
    return {
      status: 403,
      message: 'Kunci Gemini tidak valid atau tidak memiliki izin. Periksa GEMINI_API_KEY di panel Secrets.',
    };
  }
  if (lower.includes('404') || lower.includes('not_found')) {
    return {
      status: 404,
      message: 'Model AI yang diminta tidak tersedia saat ini. Coba ganti ke mode Standar.',
    };
  }
  if (lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand')) {
    return {
      status: 503,
      message: 'Server model AI sedang sibuk sementara. Silakan coba kirim ulang pertanyaan Anda beberapa detik lagi.',
    };
  }
  return {
    status: 500,
    message: `Permintaan AI gagal diproses: ${msg.slice(0, 200)}`,
  };
}

function isTransientCapacityError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('timeout')
  );
}

function stripJsonFence(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  return trimmed;
}

export interface StructuredJsonParams<T> {
  model: string;
  contents: ContentListUnion;
  systemInstruction?: string;
  responseSchema: Record<string, unknown>;
  zodSchema: ZodType<T>;
  maxRetries?: number;
}

/**
 * Memanggil Gemini dengan responseMimeType application/json + responseSchema,
 * memvalidasi dengan Zod, dan melakukan retry saat 503 sementara atau JSON tidak valid.
 */
export async function generateStructuredJson<T>(params: StructuredJsonParams<T>): Promise<T> {
  const ai = getGeminiClient();
  const maxAttempts = 1 + (params.maxRetries ?? 1);
  const candidateModels =
    params.model === 'gemini-3.1-flash-lite'
      ? [params.model]
      : [params.model, 'gemini-3.1-flash-lite'];
  let lastError: unknown = null;

  for (const activeModel of candidateModels) {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const retryHint =
        attempt > 1
          ? '\n\nPERINGATAN RETRY: Keluaran sebelumnya tidak memenuhi format JSON yang diminta. Pastikan hanya mengembalikan JSON valid sesuai skema.'
          : '';

      try {
        const response = await ai.models.generateContent({
          model: activeModel,
          contents: params.contents,
          config: {
            systemInstruction: params.systemInstruction ? `${params.systemInstruction}${retryHint}` : undefined,
            responseMimeType: 'application/json',
            responseSchema: params.responseSchema,
          },
        });

        const rawText = stripJsonFence(response.text ?? '');
        const parsed = JSON.parse(rawText);
        const validated = params.zodSchema.safeParse(parsed);
        if (validated.success) {
          return validated.data;
        }
        lastError = new Error(`Validasi skema JSON gagal: ${validated.error.issues.map((i) => i.message).join('; ')}`);
      } catch (err) {
        lastError = err;
        if (isTransientCapacityError(err)) {
          await new Promise((r) => setTimeout(r, 700 * attempt));
          // Lanjutkan retry atau pindah ke model cadangan
          continue;
        }
        const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
        if (msg.includes('403') || msg.includes('api_key_invalid') || msg.includes('permission_denied')) {
          throw err;
        }
      }
    }
    if (!isTransientCapacityError(lastError)) {
      const msg = (lastError instanceof Error ? lastError.message : String(lastError ?? '')).toLowerCase();
      if (!msg.includes('429') && !msg.includes('quota') && !msg.includes('404')) {
        break;
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Gagal menghasilkan keluaran JSON terstruktur yang valid.');
}
