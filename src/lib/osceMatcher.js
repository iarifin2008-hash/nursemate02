// osceMatcher.js - pencocok checklist OSCE (tanpa dependensi, ESM)
const NEGATIONS = new Set(['tidak', 'tak', 'bukan', 'jangan', 'tanpa', 'belum']);
const FILLERS = new Set(['eh', 'em', 'emm', 'hmm', 'anu', 'kayak', 'kayaknya', 'gitu']);
const PREFIXES = ['meng', 'meny', 'peng', 'peny', 'mem', 'men', 'pem', 'pen', 'per', 'ber', 'ter', 'me', 'pe', 'di', 'ke', 'se'];
const SUFFIXES = ['kan', 'lah', 'kah', 'nya', 'an', 'i'];

export function normalize(text = '') {
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function stem(word) {
  if (word.length <= 4) return word;
  let s = word;
  // Awalan dulu, lalu akhiran; sisa kata minimal 4 huruf agar tidak over-stemming.
  for (const pre of PREFIXES) if (s.startsWith(pre) && s.length - pre.length >= 4) { s = s.slice(pre.length); break; }
  for (const suf of SUFFIXES) if (s.endsWith(suf) && s.length - suf.length >= 4) { s = s.slice(0, -suf.length); break; }
  return s;
}

export const tokenize = (text) => normalize(text).split(' ').filter(Boolean);

export function editDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

function sameWord(a, b) {
  if (a === b) return true;
  const max = Math.max(a.length, b.length);
  const limit = max <= 5 ? 0 : max <= 9 ? 1 : 2;
  return limit > 0 && editDistance(a, b) <= limit;
}

// Cari frasa (urut, boleh disisipi maksimal maxGap kata) di dalam token transkrip.
export function findPhrase(textStems, phrase, maxGap = 2) {
  const p = tokenize(phrase).map(stem);
  if (!p.length) return null;
  for (let i = 0; i < textStems.length; i++) {
    if (!sameWord(textStems[i], p[0])) continue;
    let pos = i, ok = true;
    for (let k = 1; k < p.length && ok; k++) {
      let found = -1;
      for (let j = pos + 1; j <= pos + 1 + maxGap && j < textStems.length; j++)
        if (sameWord(textStems[j], p[k])) { found = j; break; }
      if (found < 0) ok = false; else pos = found;
    }
    if (ok) return { start: i, end: pos };
  }
  return null;
}

/**
 * item: { id, label, groups: string[][], meaning?, verify?, critical?, weight?, mustOrder?, expectNegation? }
 * groups: setiap grup = daftar sinonim; item "met" bila SEMUA grup terpenuhi.
 * status: met | partial | negated (perlu verifikasi AI) | missed
 */
export function evaluateTranscript(transcript, items) {
  const tokens = tokenize(transcript);
  const stems = tokens.map(stem);
  const results = items.map((item) => {
    let matched = 0, first = Infinity, negated = false, evidence = '';
    for (const group of item.groups) {
      let hit = null;
      for (const alt of group) { hit = findPhrase(stems, alt); if (hit) break; }
      if (hit) {
        matched++; first = Math.min(first, hit.start);
        const before = tokens.slice(Math.max(0, hit.start - 3), hit.start);
        if (!item.expectNegation && before.some((t) => NEGATIONS.has(t))) negated = true;
        if (!evidence) evidence = tokens.slice(Math.max(0, hit.start - 3), hit.end + 4).join(' ');
      }
    }
    const ratio = item.groups.length ? matched / item.groups.length : 0;
    const status = negated ? 'negated' : ratio === 1 ? 'met' : ratio >= 0.5 ? 'partial' : 'missed';
    return { id: item.id, status, ratio, firstIndex: first === Infinity ? -1 : first, evidence };
  });

  // Pemeriksaan urutan untuk item mustOrder
  const ordered = items.map((it, i) => ({ it, r: results[i] })).filter((x) => x.it.mustOrder && x.r.status === 'met');
  let last = -1;
  for (const x of ordered) {
    if (x.r.firstIndex < last) x.r.outOfOrder = true; else last = x.r.firstIndex;
  }

  return { results, ...summarize(items, results) };
}

/** Hitung skor, jumlah kesalahan, item kritis terlewat, dan antrean tinjauan AI. */
export function summarize(items, results) {
  const totalWeight = items.reduce((s, it) => s + (it.weight ?? 1), 0);
  const earned = items.reduce((s, it, i) => {
    const r = results[i]; const w = it.weight ?? 1;
    return s + (r.status === 'met' ? w : r.status === 'partial' ? w * 0.5 : 0);
  }, 0);
  return {
    score: totalWeight ? Math.round((earned / totalWeight) * 100) : 0,
    mistakes: results.filter((r) => ['missed', 'negated', 'incorrect'].includes(r.status) || r.outOfOrder).length,
    criticalMissed: items.filter((it, i) => it.critical && results[i].status !== 'met').map((it) => it.id),
    needsAiReview: results.filter((r) => (r.status === 'partial' || r.status === 'negated') && r.source !== 'ai').map((r) => r.id),
  };
}

/**
 * Item mana yang perlu dinilai maknanya oleh AI:
 * semua item yang belum 'met', ditambah item bertanda verify (angka/dosis/nilai),
 * kecuali yang sudah pernah diputuskan AI (alreadyJudged).
 */
export function selectForSemanticReview(items, results, alreadyJudged = new Set()) {
  return items
    .filter((it, i) => !alreadyJudged.has(it.id) && (results[i].status !== 'met' || it.verify))
    .map((it) => it.id);
}

/**
 * Anti-halusinasi: kutipan bukti dari AI harus benar-benar ada di transkrip.
 * Syarat: minimal 2 kata, dan >= 80% kata (setelah stem) muncul di transkrip.
 */
export function evidenceInTranscript(transcript, evidence = '') {
  const e = tokenize(evidence).map(stem);
  if (e.length < 2) return false;
  const t = tokenize(transcript).map(stem);
  const found = e.filter((w) => t.some((x) => sameWord(x, w))).length;
  return found / e.length >= 0.8;
}

/**
 * Gabungkan putusan makna dari AI (teks atau Live API) ke hasil pencocokan lokal.
 * verdict: { id, status: 'met'|'partial'|'incorrect'|'missed', evidence, reason?, correction? }
 * Aturan:
 *  - met      : diterima bila kutipan ada di transkrip dan tidak mengandung negasi (menaikkan missed/partial/negated -> met).
 *  - partial  : diterima bila kutipan valid dan status lokal 'missed' (-> partial).
 *  - incorrect: diterima bila kutipan valid DAN ada reason + correction (isi salah, mis. angka/dosis/langkah keliru).
 *  - missed   : tidak pernah menurunkan item yang sudah 'met' secara lokal (hanya ditandai disputed).
 */
export function mergeVerdicts(transcript, items, local, verdicts = []) {
  const results = local.results.map((r) => ({ ...r }));
  for (const v of verdicts) {
    const idx = items.findIndex((it) => it.id === v.id);
    if (idx < 0) continue;
    const r = results[idx];
    const evOk = evidenceInTranscript(transcript, v.evidence);
    const evNegated = tokenize(v.evidence || '').some((t) => NEGATIONS.has(t)) && !items[idx].expectNegation;
    if (v.status === 'met' && evOk && !evNegated) {
      Object.assign(r, { status: 'met', source: 'ai', evidence: v.evidence, reason: v.reason ?? '' });
      delete r.outOfOrder;
    } else if (v.status === 'partial' && evOk && r.status === 'missed') {
      Object.assign(r, { status: 'partial', source: 'ai', evidence: v.evidence, reason: v.reason ?? '' });
    } else if (v.status === 'incorrect' && evOk && v.reason && v.correction) {
      Object.assign(r, { status: 'incorrect', source: 'ai', evidence: v.evidence, reason: v.reason, correction: v.correction });
    } else if (v.status === 'missed' && r.status === 'met') {
      r.disputed = true;
    } else if (v.status === 'missed' && r.source !== 'ai' && r.status === 'negated') {
      r.source = 'ai';
    }
  }
  return { results, ...summarize(items, results) };
}

export function analyzeDelivery(transcript, durationSeconds) {
  const tokens = tokenize(transcript);
  const fillers = tokens.filter((t) => FILLERS.has(t)).length;
  const wpm = durationSeconds > 0 ? Math.round((tokens.length / durationSeconds) * 60) : 0;
  return {
    words: tokens.length, wpm, fillers,
    fillerPer100: tokens.length ? +((fillers / tokens.length) * 100).toFixed(1) : 0,
    pace: wpm === 0 ? 'unknown' : wpm < 90 ? 'terlalu lambat' : wpm > 170 ? 'terlalu cepat' : 'ideal',
  };
}
