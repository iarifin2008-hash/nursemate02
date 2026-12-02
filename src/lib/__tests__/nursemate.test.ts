import { describe, expect, it } from 'vitest';
import { calculateSm2, isCardDue } from '../sm2.ts';
import {
  computeRemainingSeconds,
  computeWeeklyPomodoroStats,
  formatTimerSeconds,
  getNextPomodoroPhase,
  getPhaseDurationSeconds,
} from '../pomodoro.ts';
import {
  expandScheduleOccurrences,
  findDueReminders,
  generateIcsCalendar,
  parseReminderMinutes,
  type ScheduleItem,
} from '../scheduleUtils.ts';
import {
  ModuleSummaryContentSchema,
  OsceSemanticVerdictSchema,
  OsceStationExtractionSchema,
  QuizGenerationSchema,
  SearchAgentAnswerSchema,
} from '../schemas.ts';
import { evaluateTranscript } from '../osceMatcher.js';
import { enrichOsceItemsWithSpokenSynonyms } from '../osceSynonyms.ts';
import { runTwoStageOsceEvaluation } from '../../../server/lib/osceEvaluator.ts';

describe('SM-2 Spaced Repetition', () => {
  it('resets reps and interval to 1 day when forgotten (quality < 3)', () => {
    const now = Date.UTC(2026, 11, 2, 10, 0, 0);
    const res = calculateSm2({ ease: 2.5, intervalDays: 12, reps: 4 }, 1, now);
    expect(res.reps).toBe(0);
    expect(res.intervalDays).toBe(1);
    expect(res.ease).toBeLessThan(2.5);
    expect(Date.parse(res.dueAt)).toBe(now + 86400000);
  });

  it('progresses 1 -> 6 -> interval*ease on successful recalls', () => {
    const now = Date.UTC(2026, 11, 2, 10, 0, 0);
    const r1 = calculateSm2({ ease: 2.5, intervalDays: 0, reps: 0 }, 4, now);
    expect(r1.intervalDays).toBe(1);
    expect(r1.reps).toBe(1);

    const r2 = calculateSm2(r1, 4, now);
    expect(r2.intervalDays).toBe(6);
    expect(r2.reps).toBe(2);

    const r3 = calculateSm2(r2, 5, now);
    expect(r3.intervalDays).toBeGreaterThanOrEqual(14);
    expect(r3.reps).toBe(3);
  });

  it('never drops ease factor below 1.3 and detects due cards', () => {
    const res = calculateSm2({ ease: 1.3, intervalDays: 1, reps: 0 }, 0);
    expect(res.ease).toBe(1.3);
    expect(isCardDue(new Date(Date.now() - 1000).toISOString())).toBe(true);
    expect(isCardDue(new Date(Date.now() + 60000).toISOString())).toBe(false);
  });
});

describe('Pomodoro Timer Logic', () => {
  it('computes accurate remaining seconds from Date.now delta even after tab sleep', () => {
    const startMs = 1_700_000_000_000;
    const targetEndMs = startMs + 25 * 60 * 1000;
    const afterTwoMinutesMs = startMs + 2 * 60 * 1000;
    const rem = computeRemainingSeconds(targetEndMs, 1500, afterTwoMinutesMs);
    expect(rem).toBe(23 * 60);
    expect(formatTimerSeconds(rem)).toBe('23:00');
  });

  it('transitions phases to long break after 4 focus sessions', () => {
    expect(getNextPomodoroPhase('focus', 0, 4)).toBe('short_break');
    expect(getNextPomodoroPhase('focus', 3, 4)).toBe('long_break');
    expect(getNextPomodoroPhase('short_break', 1, 4)).toBe('focus');
    expect(getPhaseDurationSeconds('focus')).toBe(1500);
  });

  it('computes weekly focus minutes and streak days', () => {
    const now = Date.UTC(2026, 11, 2, 15, 0, 0);
    const todayIso = new Date(now).toISOString();
    const yesterdayIso = new Date(now - 86400000).toISOString();
    const stats = computeWeeklyPomodoroStats(
      [
        { phase: 'focus', actual_minutes: 25, completed: true, started_at: todayIso },
        { phase: 'focus', actual_minutes: 25, completed: true, started_at: yesterdayIso },
        { phase: 'short_break', actual_minutes: 5, completed: true, started_at: todayIso },
      ],
      now,
    );
    expect(stats.totalFocusMinutes).toBe(50);
    expect(stats.completedFocusSessions).toBe(2);
    expect(stats.streakDays).toBe(2);
  });
});

describe('Schedule & Reminder Parser', () => {
  it('parses reminder minutes, deduplicates, and sorts descending', () => {
    expect(parseReminderMinutes('15, 60, 1440, 60, -5')).toEqual([1440, 60, 15]);
  });

  it('expands weekly repeating events and detects due reminders', () => {
    const baseStart = new Date('2026-12-01T08:00:00.000Z').getTime();
    const schedule: ScheduleItem = {
      id: 'sch-1',
      title: 'Praktikum KMB',
      kind: 'praktikum',
      starts_at: new Date(baseStart).toISOString(),
      repeat_weekly: true,
      remind_minutes: [15],
      done: false,
    };
    const occs = expandScheduleOccurrences(schedule, baseStart, baseStart + 15 * 86400000);
    expect(occs.length).toBe(3);

    const checkAt = baseStart + 7 * 86400000 - 15 * 60 * 1000 + 5000;
    const due = findDueReminders([schedule], checkAt);
    expect(due.length).toBe(1);
    expect(due[0].minutesBefore).toBe(15);
  });

  it('generates valid .ics calendar content', () => {
    const ics = generateIcsCalendar([
      {
        id: '1',
        title: 'OSCE Anak',
        kind: 'osce',
        starts_at: '2026-12-03T09:00:00.000Z',
        repeat_weekly: false,
        remind_minutes: [30],
        done: false,
      },
    ]);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('SUMMARY:[OSCE] OSCE Anak');
    expect(ics).toContain('END:VCALENDAR');
  });
});

describe('Zod Schemas & OSCE Two-Stage Server Evaluation', () => {
  it('validates structured AI schemas', () => {
    expect(() =>
      ModuleSummaryContentSchema.parse({
        oneMinuteCore: [{ text: 'Cuci tangan mencegah infeksi.', source: 'dari modul' }],
        sections: [{ id: 's1', heading: 'Pendahuluan', claims: [{ text: 'Cuci tangan 6 langkah.', source: 'dari modul' }] }],
        conceptMap: [],
        comparisonTable: null,
        mnemonics: [],
        clinicalLink: {
          relevance: 'Klinis',
          miniCase: 'Pasien ruang rawat',
          nursingTakeaway: 'Patuhi 5 momen',
          source: 'dari modul',
        },
        glossary: [],
        missingInfoNote: '',
      }),
    ).not.toThrow();

    expect(() =>
      QuizGenerationSchema.parse({
        title: 'Latihan KMB',
        questions: [
          {
            type: 'mcq',
            stem: 'Tindakan awal sebelum menyentuh pasien?',
            options: ['Cuci tangan', 'Dokumentasi'],
            answer: 'Cuci tangan',
            explanation: 'Mencegah transmisi silang.',
            topic: 'PPI',
            bloom: 'C2',
            source_ref: 'Bab 1',
          },
        ],
      }),
    ).not.toThrow();

    expect(() =>
      OsceStationExtractionSchema.parse({
        title: 'Tanda Vital',
        description: 'Ukur TD',
        items: [
          {
            id: 'cuci',
            section: 'Pra-interaksi',
            label: 'Cuci tangan',
            meaning: 'Membersihkan tangan sebelum kontak pasien',
            groups: [['cuci tangan']],
            critical: true,
            weight: 2,
            must_order: true,
            verify: false,
          },
        ],
      }),
    ).not.toThrow();

    expect(() =>
      SearchAgentAnswerSchema.parse({
        shortAnswer: 'Jawaban singkat',
        explanation: 'Penjelasan lengkap',
        clinicalPoints: ['Poin 1'],
        redFlags: [],
        comparisonTable: null,
        confidence: 'tinggi',
        citations: [{ index: 1, title: 'WHO', sourceType: 'WHO', url: 'https://www.who.int' }],
      }),
    ).not.toThrow();

    expect(() =>
      OsceSemanticVerdictSchema.parse({
        verdicts: [{ id: 'cuci', status: 'met', evidence: 'saya bersihkan tangan', reason: '', correction: '' }],
      }),
    ).not.toThrow();
  });

  it('runs osceMatcher + two-stage mock Gemini evaluation accurately', async () => {
    const items = [
      { id: 'cuci', label: 'Cuci tangan', meaning: 'membersihkan tangan', groups: [['cuci tangan']], critical: true, weight: 2 },
      { id: 'dosis', label: 'Dosis paracetamol 500 mg', groups: [['paracetamol'], ['500 mg']], weight: 2, verify: true },
    ];
    const transcript = 'sebelum tindakan saya bersihkan kedua tangan dengan handrub lalu berikan paracetamol 1000 mg';

    const local = evaluateTranscript(transcript, items);
    expect(local.results[0].status).toBe('missed');
    expect(local.results[1].status).toBe('partial');

    const evalRes = await runTwoStageOsceEvaluation({
      stationTitle: 'Pemberian Obat',
      transcript,
      items,
      evaluateWithAi: async () => ({
        verdicts: [
          {
            id: 'cuci',
            status: 'met',
            evidence: 'saya bersihkan kedua tangan dengan handrub',
            reason: 'Makna cuci tangan terpenuhi',
            correction: '',
          },
          {
            id: 'dosis',
            status: 'incorrect',
            evidence: 'berikan paracetamol 1000 mg',
            reason: 'Dosis tidak sesuai modul',
            correction: '500 mg',
          },
        ],
      }),
    });

    expect(evalRes.merged.results[0].status).toBe('met');
    expect(evalRes.merged.results[1].status).toBe('incorrect');
    expect(evalRes.merged.results[1].correction).toBe('500 mg');
    expect(evalRes.merged.criticalMissed).toEqual([]);
  });

  it('keeps unspoken OSCE items unlocked across progressive turns and snaps single-word evidence', async () => {
    const items = [
      { id: 'salam', label: 'Mengucapkan salam', meaning: 'Menyapa pasien dengan ramah', groups: [['salam']] },
      { id: 'cuci', label: 'Cuci tangan', meaning: 'Membersihkan tangan sebelum tindakan', groups: [['cuci tangan']] },
    ];

    // Putaran 1: mahasiswa baru menyapa "halo ibu" (AI mengutip 1 kata "halo")
    const turn1 = await runTwoStageOsceEvaluation({
      stationTitle: 'Tanda Vital',
      transcript: 'halo ibu',
      items,
      alreadyJudgedIds: [],
      evaluateWithAi: async () => ({
        verdicts: [
          { id: 'salam', status: 'met', evidence: 'halo', reason: 'Ucapan salam terpenuhi', correction: '' },
          { id: 'cuci', status: 'missed', evidence: '', reason: 'Belum disebut', correction: '' },
        ],
      }),
    });

    expect(turn1.merged.results[0].status).toBe('met');
    expect(turn1.reviewedIds).toEqual(['salam']); // "cuci" tetap terbuka untuk putaran berikutnya

    // Putaran 2: mahasiswa melanjutkan dengan "saya bersihkan tangan dulu"
    const turn2 = await runTwoStageOsceEvaluation({
      stationTitle: 'Tanda Vital',
      transcript: 'halo ibu saya bersihkan tangan dulu',
      items,
      alreadyJudgedIds: turn1.reviewedIds,
      evaluateWithAi: async ({ itemsToReview }) => {
        expect(itemsToReview.map((x) => x.id)).toEqual(['cuci']);
        return {
          verdicts: [
            {
              id: 'cuci',
              status: 'met',
              evidence: 'saya bersihkan tangan dulu',
              reason: 'Makna cuci tangan terpenuhi',
              correction: '',
            },
          ],
        };
      },
    });

    expect(turn2.merged.results[1].status).toBe('met');
    expect(turn2.reviewedIds).toEqual(['cuci']);
  });

  it('matches spoken Indonesian greeting variations like selamat malam or halo ibu against Mengucapkan salam draft', () => {
    const strictItems = [
      { id: 'salam', label: 'Mengucapkan salam', meaning: 'Menyapa pasien', groups: [['mengucapkan'], ['salam']] },
    ];
    const enriched = enrichOsceItemsWithSpokenSynonyms(strictItems);
    for (const spoken of ['selamat pagi bu', 'selamat siang bapak', 'selamat malam', 'halo ibu apa kabar', 'assalamualaikum']) {
      const res = evaluateTranscript(spoken, enriched);
      expect(res.results[0].status).toBe('met');
    }
  });
});
