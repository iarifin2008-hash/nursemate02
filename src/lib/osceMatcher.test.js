import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, stem, editDistance, evaluateTranscript, analyzeDelivery, mergeVerdicts, evidenceInTranscript, selectForSemanticReview } from './osceMatcher.js';

const items = [
  { id: 'salam', label: 'Memberi salam & memperkenalkan diri', groups: [['selamat pagi', 'selamat siang', 'assalamualaikum', 'halo'], ['perkenalkan', 'nama saya', 'saya perawat']], weight: 1 },
  { id: 'cuci', label: 'Cuci tangan', groups: [['cuci tangan', 'handrub', 'hand rub']], critical: true, weight: 2, mustOrder: true },
  { id: 'tensi', label: 'Ukur tekanan darah', groups: [['tekanan darah', 'tensi'], ['mmhg', 'milimeter', 'hasil']], weight: 2, mustOrder: true },
];

test('normalize: huruf kecil, tanpa tanda baca', () => assert.equal(normalize('  Halo,  Bapak! '), 'halo bapak'));
test('stem: imbuhan dasar', () => { assert.equal(stem('mencuci'), 'cuci'); assert.equal(stem('cuci'), 'cuci'); });
test('editDistance', () => { assert.equal(editDistance('tekan', 'tekann'), 1); assert.equal(editDistance('a', 'a'), 0); });

test('cocok persis + sinonim', () => {
  const r = evaluateTranscript('Selamat pagi bapak, perkenalkan nama saya Rina', items);
  assert.equal(r.results.find((x) => x.id === 'salam').status, 'met');
});
test('imbuhan: "mencuci tangan" cocok dengan "cuci tangan"', () => {
  const r = evaluateTranscript('sekarang saya mencuci tangan dulu', items);
  assert.equal(r.results.find((x) => x.id === 'cuci').status, 'met');
});
test('salah ketik/ucap ringan ditoleransi', () => {
  const r = evaluateTranscript('saya ukur tekannan darah bapak hasilnya 120 mmHg', items);
  assert.equal(r.results.find((x) => x.id === 'tensi').status, 'met');
});
test('sebagian grup -> partial', () => {
  const r = evaluateTranscript('saya ukur tekanan darah', items);
  assert.equal(r.results.find((x) => x.id === 'tensi').status, 'partial');
  assert.ok(r.needsAiReview.includes('tensi'));
});
test('negasi terdeteksi, tidak dihitung benar', () => {
  const r = evaluateTranscript('saya tidak cuci tangan sebelum tindakan', items);
  assert.equal(r.results.find((x) => x.id === 'cuci').status, 'negated');
  assert.ok(r.criticalMissed.includes('cuci'));
});
test('tidak disebut -> missed + kritis terdata', () => {
  const r = evaluateTranscript('selamat pagi nama saya Rina', items);
  assert.equal(r.results.find((x) => x.id === 'cuci').status, 'missed');
  assert.deepEqual(r.criticalMissed, ['cuci']);
  assert.ok(r.mistakes >= 2);
});
test('urutan salah ditandai', () => {
  const r = evaluateTranscript('ukur tekanan darah hasil 120 baru cuci tangan', items);
  // tensi disebut sebelum cuci tangan, padahal di checklist cuci tangan lebih dulu
  assert.equal(r.results.find((x) => x.id === 'tensi').outOfOrder, true);
  assert.ok(!r.results.find((x) => x.id === 'cuci').outOfOrder);
});
test('skor berbobot 0-100, semua benar = 100', () => {
  const r = evaluateTranscript('halo nama saya Rina, saya cuci tangan, lalu ukur tensi hasil 120 mmhg', items);
  assert.equal(r.score, 100);
  assert.equal(r.mistakes, 0);
});
test('transkrip kosong tidak error', () => {
  const r = evaluateTranscript('', items);
  assert.equal(r.score, 0);
});
test('analisis penyampaian: WPM & filler', () => {
  const d = analyzeDelivery('eh jadi saya anu cuci tangan dulu ya em', 6);
  assert.equal(d.fillers, 3);
  assert.ok(d.wpm > 0);
});

// ---------- Pencocokan berbasis makna (putusan AI digabung ke hasil lokal) ----------
const itemsSem = [
  { id: 'cuci', label: 'Cuci tangan', groups: [['cuci tangan']], critical: true, weight: 2 },
  { id: 'inform', label: 'Menjelaskan tindakan & meminta persetujuan', groups: [['informed consent', 'persetujuan']], weight: 1 },
  { id: 'dosis', label: 'Dosis paracetamol 500 mg', groups: [['paracetamol'], ['500 mg']], weight: 2, verify: true },
];

test('makna sama, kata beda: AI menaikkan missed -> met bila kutipan ada di transkrip', () => {
  const tr = 'sebelum menyentuh pasien saya bersihkan kedua tangan dengan sabun dan air mengalir';
  const local = evaluateTranscript(tr, itemsSem);
  assert.equal(local.results[0].status, 'missed');
  const m = mergeVerdicts(tr, itemsSem, local, [{ id: 'cuci', status: 'met', evidence: 'saya bersihkan kedua tangan dengan sabun dan air mengalir' }]);
  assert.equal(m.results[0].status, 'met');
  assert.equal(m.results[0].source, 'ai');
  assert.ok(!m.criticalMissed.includes('cuci'));
});
test('anti-halusinasi: kutipan yang tidak ada di transkrip ditolak', () => {
  const tr = 'selamat pagi bapak';
  const local = evaluateTranscript(tr, itemsSem);
  const m = mergeVerdicts(tr, itemsSem, local, [{ id: 'cuci', status: 'met', evidence: 'saya mencuci tangan dengan antiseptik' }]);
  assert.equal(m.results[0].status, 'missed');
  assert.ok(m.criticalMissed.includes('cuci'));
});
test('kutipan bernegasi tidak bisa dipakai untuk met', () => {
  const tr = 'saya tidak perlu membersihkan tangan lagi';
  const local = evaluateTranscript(tr, itemsSem);
  const m = mergeVerdicts(tr, itemsSem, local, [{ id: 'cuci', status: 'met', evidence: 'tidak perlu membersihkan tangan' }]);
  assert.notEqual(m.results[0].status, 'met');
});
test('persetujuan dengan kata lain dinilai met oleh AI', () => {
  const tr = 'bapak, boleh saya lakukan pengukuran sekarang, apakah bapak setuju';
  const local = evaluateTranscript(tr, itemsSem);
  const m = mergeVerdicts(tr, itemsSem, local, [{ id: 'inform', status: 'met', evidence: 'boleh saya lakukan pengukuran sekarang apakah bapak setuju' }]);
  assert.equal(m.results[1].status, 'met');
});
test('isi salah: incorrect butuh kutipan valid + reason + correction', () => {
  const tr = 'saya berikan paracetamol 1000 mg tiga kali sehari';
  const local = evaluateTranscript(tr, itemsSem);
  assert.equal(local.results[2].status, 'partial');
  const bad = mergeVerdicts(tr, itemsSem, local, [{ id: 'dosis', status: 'incorrect', evidence: 'paracetamol 1000 mg' }]);
  assert.notEqual(bad.results[2].status, 'incorrect');
  const ok = mergeVerdicts(tr, itemsSem, local, [{ id: 'dosis', status: 'incorrect', evidence: 'paracetamol 1000 mg tiga kali sehari', reason: 'Dosis tidak sesuai modul', correction: '500 mg' }]);
  assert.equal(ok.results[2].status, 'incorrect');
  assert.ok(ok.mistakes >= 1);
  assert.equal(ok.results[2].correction, '500 mg');
});
test('AI tidak boleh menurunkan item yang sudah met secara lokal (hanya disputed)', () => {
  const tr = 'saya cuci tangan dulu';
  const local = evaluateTranscript(tr, itemsSem);
  const m = mergeVerdicts(tr, itemsSem, local, [{ id: 'cuci', status: 'missed', evidence: '' }]);
  assert.equal(m.results[0].status, 'met');
  assert.equal(m.results[0].disputed, true);
});
test('id tidak dikenal diabaikan; skor dihitung ulang', () => {
  const tr = 'saya bersihkan tangan dengan sabun dan air mengalir';
  const local = evaluateTranscript(tr, itemsSem);
  const before = local.score;
  const m = mergeVerdicts(tr, itemsSem, local, [
    { id: 'xxx', status: 'met', evidence: 'bersihkan tangan dengan sabun' },
    { id: 'cuci', status: 'met', evidence: 'bersihkan tangan dengan sabun dan air mengalir' },
  ]);
  assert.ok(m.score > before);
});
test('evidenceInTranscript: syarat minimal 2 kata & 80% cocok', () => {
  assert.equal(evidenceInTranscript('saya cuci tangan dulu', 'cuci tangan'), true);
  assert.equal(evidenceInTranscript('saya cuci tangan dulu', 'cuci'), false);
  assert.equal(evidenceInTranscript('saya cuci tangan dulu', 'pasang infus sekarang'), false);
});
test('selectForSemanticReview: yang belum met + item verify, kecuali sudah dinilai AI', () => {
  const tr = 'saya cuci tangan lalu berikan paracetamol 500 mg';
  const local = evaluateTranscript(tr, itemsSem);
  assert.deepEqual(selectForSemanticReview(itemsSem, local.results), ['inform', 'dosis']);
  assert.deepEqual(selectForSemanticReview(itemsSem, local.results, new Set(['dosis'])), ['inform']);
});
