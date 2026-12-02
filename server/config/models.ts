export const MODEL_CONFIG = {
  // Model utama untuk ringkasan, soal, chat, ekstrak KRS/OSCE, dan evaluasi makna
  defaultText: 'gemini-4-hydrogen',
  // Mode Teliti untuk analisis lebih mendalam
  thoroughText: 'gemini-3.1-pro-preview',
  // Ilustrasi gambar AI (jika akun mendukung model gambar)
  image: 'gemini-3.1-flash-lite-image',
  // Dosen penguji OSCE suara waktu nyata (Live API)
  liveAudio: 'gemini-3.8-live',
  // Transkripsi rekaman audio cadangan saat Web Speech API tidak tersedia
  transcribe: 'gemini-3.5-transcribe',
} as const;

export type StudyDepthMode = 'standard' | 'thorough';

export function resolveTextModel(mode?: string): string {
  return mode === 'thorough' ? MODEL_CONFIG.thoroughText : MODEL_CONFIG.defaultText;
}
