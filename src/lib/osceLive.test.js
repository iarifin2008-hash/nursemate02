import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateTranscript } from './osceMatcher.js';
import {
  LIVE_MODEL, UPDATE_CHECKLIST_TOOL, buildExaminerInstruction, buildLiveTokenConfig, applyUpdateChecklist,
  downsampleTo16k, floatToPcm16, pcm16ToFloat, int16ToBase64, base64ToInt16, createOsceSession,
} from './osceLive.js';

const station = {
  title: 'Pemeriksaan tekanan darah',
  items: [
    { id: 'cuci', label: 'Cuci tangan', meaning: 'membersihkan tangan sebelum tindakan', groups: [['cuci tangan']], critical: true, weight: 2 },
    { id: 'tensi', label: 'Ukur tekanan darah', groups: [['tekanan darah'], ['mmhg']], verify: true },
  ],
};

test('instruksi: memuat id item, makna inti, penanda kritis & verify', () => {
  const t = buildExaminerInstruction(station, 'latihan');
  assert.match(t, /\[cuci\]/); assert.match(t, /makna inti: membersihkan tangan/); assert.match(t, /KRITIS/); assert.match(t, /periksa angka/);
  assert.match(t, /MODE LATIHAN/);
});
test('instruksi mode ujian: dilarang berbicara/memberi petunjuk', () => {
  const t = buildExaminerInstruction(station, 'ujian');
  assert.match(t, /MODE UJIAN/); assert.match(t, /JANGAN berbicara/); assert.doesNotMatch(t, /MODE LATIHAN/);
});
test('deklarasi tool: non-blocking dan field wajib', () => {
  const fn = UPDATE_CHECKLIST_TOOL.functionDeclarations[0];
  assert.equal(fn.name, 'update_checklist'); assert.equal(fn.behavior, 'NON_BLOCKING');
  assert.deepEqual(fn.parameters.properties.updates.items.required, ['item_id', 'status', 'evidence']);
});
test('token config: sekali pakai, kedaluwarsa wajar, konfigurasi terkunci', () => {
  const now = Date.UTC(2026, 11, 2, 10, 0, 0);
  const c = buildLiveTokenConfig(station, 'ujian', now);
  assert.equal(c.uses, 1);
  assert.ok(new Date(c.newSessionExpireTime) < new Date(c.expireTime));
  assert.equal(c.liveConnectConstraints.model, LIVE_MODEL);
  const cfg = c.liveConnectConstraints.config;
  assert.deepEqual(cfg.responseModalities, ['AUDIO']);
  assert.ok(cfg.sessionResumption && cfg.contextWindowCompression && cfg.inputAudioTranscription);
  assert.match(cfg.systemInstruction, /MODE UJIAN/);
});
test('applyUpdateChecklist: terima valid, tolak kutipan palsu & id asing', () => {
  const tr = 'sebelum mulai saya bersihkan tangan saya dengan sabun dan air mengalir';
  const local = evaluateTranscript(tr, station.items);
  const { merged, response } = applyUpdateChecklist({ updates: [
    { item_id: 'cuci', status: 'met', evidence: 'saya bersihkan tangan saya dengan sabun dan air mengalir' },
    { item_id: 'tensi', status: 'met', evidence: 'tekanan darah bapak 120 per 80 mmHg' },
    { item_id: 'zzz', status: 'met', evidence: 'apa saja' },
  ] }, { transcript: tr, items: station.items, local });
  assert.equal(merged.results[0].status, 'met');
  assert.equal(merged.results[1].status, 'missed');
  assert.deepEqual(response.accepted, ['cuci']);
  assert.deepEqual(response.rejected.map((r) => r.id).sort(), ['tensi', 'zzz']);
  assert.equal(response.ok, false);
});
test('applyUpdateChecklist: argumen rusak tidak melempar error', () => {
  const local = evaluateTranscript('', station.items);
  const { response } = applyUpdateChecklist({ updates: [null, { item_id: 5 }, { item_id: 'cuci', status: 'ngawur' }] }, { transcript: '', items: station.items, local });
  assert.equal(response.accepted.length, 0);
  const r2 = applyUpdateChecklist(undefined, { transcript: '', items: station.items, local });
  assert.equal(r2.response.ok, true);
});
test('audio: downsample 48k -> 16k memberi 1/3 panjang', () => {
  const out = downsampleTo16k(new Float32Array(4800).fill(0.5), 48000);
  assert.equal(out.length, 1600); assert.ok(Math.abs(out[10] - 0.5) < 1e-6);
  assert.equal(downsampleTo16k(new Float32Array(10), 16000).length, 10);
});
test('audio: float -> pcm16 meng-clamp & round-trip base64 utuh', () => {
  const pcm = floatToPcm16(Float32Array.from([0, 1, -1, 2, -2, 0.5]));
  assert.deepEqual(Array.from(pcm), [0, 32767, -32768, 32767, -32768, 16384]);
  const back = base64ToInt16(int16ToBase64(pcm));
  assert.deepEqual(Array.from(back), Array.from(pcm));
  const f = pcm16ToFloat(pcm);
  assert.ok(Math.abs(f[1] - 1) < 1e-6 && Math.abs(f[2] + 1) < 1e-6);
});

test('sesi: transkrip bertahap mencentang item secara lokal', () => {
  const s = createOsceSession(station.items);
  assert.equal(s.addTranscript('selamat pagi').results[0].status, 'missed');
  assert.equal(s.addTranscript('saya cuci tangan dulu').results[0].status, 'met');
});
test('sesi: putusan makna dari AI bertahan saat transkrip terus bertambah', () => {
  const s = createOsceSession(station.items);
  s.addTranscript('sebelum mulai saya bersihkan tangan dengan sabun dan air mengalir');
  const { snapshot, response } = s.applyToolCall({ updates: [{ item_id: 'cuci', status: 'met', evidence: 'saya bersihkan tangan dengan sabun dan air mengalir' }] });
  assert.equal(snapshot.results[0].status, 'met'); assert.equal(response.ok, true);
  const after = s.addTranscript('lalu saya pasang manset di lengan kiri bapak');
  assert.equal(after.results[0].status, 'met');
  assert.equal(after.results[0].source, 'ai');
});
test('sesi: kutipan palsu ditolak dan tidak tersimpan', () => {
  const s = createOsceSession(station.items);
  s.addTranscript('selamat pagi bapak');
  const { response } = s.applyToolCall({ updates: [{ item_id: 'cuci', status: 'met', evidence: 'saya mencuci tangan dengan antiseptik' }] });
  assert.equal(response.ok, false);
  assert.equal(s.addTranscript('silakan duduk').results[0].status, 'missed');
});
test('sesi: mahasiswa meralat, putusan terbaru menggantikan yang lama', () => {
  const items = [{ id: 'dosis', label: 'Dosis 500 mg', groups: [['paracetamol'], ['500 mg']], verify: true }];
  const s = createOsceSession(items);
  s.addTranscript('saya berikan paracetamol 1000 mg');
  let r = s.applyToolCall({ updates: [{ item_id: 'dosis', status: 'incorrect', evidence: 'berikan paracetamol 1000 mg', reason: 'Dosis tidak sesuai modul', correction: '500 mg' }] });
  assert.equal(r.snapshot.results[0].status, 'incorrect');
  s.addTranscript('maaf maksud saya paracetamol 500 mg');
  r = s.applyToolCall({ updates: [{ item_id: 'dosis', status: 'met', evidence: 'maksud saya paracetamol 500 mg' }] });
  assert.equal(r.snapshot.results[0].status, 'met');
});
