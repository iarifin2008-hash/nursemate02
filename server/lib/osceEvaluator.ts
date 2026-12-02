import { Type } from '@google/genai';
import { OsceSemanticVerdictSchema } from '../../src/lib/schemas.ts';
import {
  evaluateTranscript,
  evidenceInTranscript,
  mergeVerdicts,
  selectForSemanticReview,
  stem,
  tokenize,
} from '../../src/lib/osceMatcher.js';

export interface OsceChecklistItemInput {
  id: string;
  label: string;
  meaning?: string | null;
  groups: string[][];
  critical?: boolean;
  weight?: number;
  mustOrder?: boolean;
  verify?: boolean;
  reference_text?: string | null;
}

export type SemanticEvaluatorFn = (params: {
  stationTitle: string;
  transcript: string;
  itemsToReview: OsceChecklistItemInput[];
}) => Promise<{
  verdicts: {
    id: string;
    status: 'met' | 'partial' | 'incorrect' | 'missed';
    evidence: string;
    reason: string;
    correction: string;
  }[];
}>;

export const OSCE_SEMANTIC_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    verdicts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          status: { type: Type.STRING, enum: ['met', 'partial', 'incorrect', 'missed'] },
          evidence: { type: Type.STRING },
          reason: { type: Type.STRING },
          correction: { type: Type.STRING },
        },
        required: ['id', 'status', 'evidence', 'reason', 'correction'],
      },
    },
  },
  required: ['verdicts'],
};

/**
 * Jika AI mengutip hanya 1 kata (mis. "assalamualaikum" atau "halo") atau variasi kecil,
 * cari potongan asli 2-4 kata yang benar-benar ada di transkrip agar verifikasi bukti anti-halusinasi tetap lulus
 * tanpa pernah mengarang kata.
 */
function snapEvidenceToTranscript(transcript: string, rawEvidence: string): string {
  const trimmed = (rawEvidence || '').trim();
  if (!trimmed) return '';
  if (evidenceInTranscript(transcript, trimmed)) return trimmed;

  const tTokens = tokenize(transcript);
  if (tTokens.length < 2) return trimmed;
  const tStems = tTokens.map(stem);
  const eStems = tokenize(trimmed).map(stem);
  if (eStems.length === 0) return trimmed;

  let bestStart = -1;
  let bestScore = 0;
  for (let i = 0; i < tStems.length; i++) {
    const winEnd = Math.min(tStems.length, i + Math.max(3, eStems.length + 2));
    const slice = tStems.slice(i, winEnd);
    const hits = eStems.filter((es) => slice.includes(es)).length;
    if (hits > bestScore) {
      bestScore = hits;
      bestStart = i;
    }
  }

  // Butuh kecocokan nyata di transkrip (>=1 kata untuk kutipan 1 kata, atau >=50% untuk kutipan multi-kata)
  const minRequired = eStems.length === 1 ? 1 : Math.ceil(eStems.length * 0.5);
  if (bestStart >= 0 && bestScore >= minRequired) {
    const sliceStart = Math.max(0, bestStart === tTokens.length - 1 ? bestStart - 1 : bestStart);
    const sliceEnd = Math.min(tTokens.length, sliceStart + Math.max(2, Math.min(5, eStems.length + 2)));
    const snapped = tTokens.slice(sliceStart, sliceEnd).join(' ');
    if (evidenceInTranscript(transcript, snapped)) {
      return snapped;
    }
  }

  return trimmed;
}

/**
 * Evaluasi OSCE dua tahap di server (dapat diuji dengan mock AI).
 */
export async function runTwoStageOsceEvaluation(params: {
  stationTitle: string;
  transcript: string;
  items: OsceChecklistItemInput[];
  alreadyJudgedIds?: string[];
  evaluateWithAi: SemanticEvaluatorFn;
}) {
  const local = evaluateTranscript(params.transcript, params.items);
  const already = new Set(params.alreadyJudgedIds ?? []);
  const idsToReview = selectForSemanticReview(params.items, local.results, already);

  if (idsToReview.length === 0 || !params.transcript.trim()) {
    return {
      merged: local,
      reviewedIds: [] as string[],
      verdicts: [],
    };
  }

  const itemsToReview = params.items.filter((it) => idsToReview.includes(it.id));
  const aiOut = await params.evaluateWithAi({
    stationTitle: params.stationTitle,
    transcript: params.transcript,
    itemsToReview,
  });

  const validated = OsceSemanticVerdictSchema.parse(aiOut);
  const normalizedVerdicts = validated.verdicts.map((v) => ({
    ...v,
    evidence:
      v.status === 'missed'
        ? v.evidence
        : snapEvidenceToTranscript(params.transcript, v.evidence),
  }));

  const merged = mergeVerdicts(params.transcript, params.items, local, normalizedVerdicts);

  // Penting: hanya tandai sebagai selesai (reviewedIds) item yang sudah diputuskan "met"
  // agar item yang belum sempat diucapkan mahasiswa ("missed" / "partial") tetap bisa dinilai
  // ulang saat ucapan mahasiswa terus bertambah.
  const reviewedIdSet = new Set(idsToReview);
  const resolvedIds = merged.results
    .filter((r: { id: string; status: string }) => reviewedIdSet.has(r.id) && r.status === 'met')
    .map((r: { id: string; status: string }) => r.id);

  return {
    merged,
    reviewedIds: resolvedIds,
    verdicts: normalizedVerdicts,
  };
}
