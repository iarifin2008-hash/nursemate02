import { z } from 'zod';

export const ClaimItemSchema = z.object({
  text: z.string().min(1),
  source: z.enum(['dari modul', 'tambahan AI']),
});

export const SummarySectionSchema = z.object({
  id: z.string().min(1),
  heading: z.string().min(1),
  claims: z.array(ClaimItemSchema).min(1),
});

export const ConceptNodeSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  detail: z.string().default(''),
  parentId: z.string().nullable().default(null),
});

export const ComparisonTableSchema = z.object({
  title: z.string().default('Tabel Perbandingan'),
  headers: z.array(z.string()).default([]),
  rows: z.array(z.array(z.string())).default([]),
});

export const MnemonicItemSchema = z.object({
  acronym: z.string().min(1),
  meaning: z.string().min(1),
  explanation: z.string().default(''),
});

export const GlossaryItemSchema = z.object({
  term: z.string().min(1),
  definition: z.string().min(1),
  source: z.enum(['dari modul', 'tambahan AI']).default('dari modul'),
});

export const ModuleSummaryContentSchema = z.object({
  oneMinuteCore: z.array(ClaimItemSchema).min(1),
  sections: z.array(SummarySectionSchema).min(1),
  conceptMap: z.array(ConceptNodeSchema).default([]),
  comparisonTable: ComparisonTableSchema.nullable().default(null),
  mnemonics: z.array(MnemonicItemSchema).default([]),
  clinicalLink: z.object({
    relevance: z.string().min(1),
    miniCase: z.string().min(1),
    nursingTakeaway: z.string().min(1),
    source: z.enum(['dari modul', 'tambahan AI']).default('dari modul'),
  }),
  glossary: z.array(GlossaryItemSchema).default([]),
  missingInfoNote: z.string().default(''),
});

export type ModuleSummaryContent = z.infer<typeof ModuleSummaryContentSchema>;

export const AnimationSceneSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  narration: z.string().min(1),
  category: z.enum(['patofisiologi', 'anatomi', 'prosedur', 'perbandingan', 'mnemonik']).default('prosedur'),
  svgMarkup: z.string().min(10),
});

export const AnimationDeckSchema = z.object({
  topic: z.string().min(1),
  scenes: z.array(AnimationSceneSchema).min(2),
});

export const QuizQuestionSchema = z.object({
  type: z.enum(['mcq', 'sata', 'case', 'truefalse', 'short']),
  stem: z.string().min(1),
  options: z.array(z.string()).default([]),
  answer: z.union([z.string(), z.array(z.string())]),
  explanation: z.string().min(1),
  wrongOptionsReason: z.string().default(''),
  topic: z.string().min(1),
  bloom: z.enum(['C1', 'C2', 'C3', 'C4', 'C5', 'C6']).default('C2'),
  source_ref: z.string().default('Berdasarkan modul'),
});

export const QuizGenerationSchema = z.object({
  title: z.string().min(1),
  questions: z.array(QuizQuestionSchema).min(1),
});

export const KrsCourseSchema = z.object({
  name: z.string().min(1),
  code: z.string().default(''),
  sks: z.number().int().min(1).max(12).default(2),
  lecturer: z.string().default(''),
  day_of_week: z.number().int().min(0).max(6).nullable().default(1),
  start_time: z.string().default('08:00'),
  end_time: z.string().default('09:40'),
  room: z.string().default(''),
});

export const KrsExtractionSchema = z.object({
  courses: z.array(KrsCourseSchema),
});

export const CourseAnalysisSchema = z.object({
  estimatedTopics: z.array(z.object({
    week: z.number().int().min(1),
    topic: z.string().min(1),
    priority: z.enum(['tinggi', 'sedang', 'rendah']),
    note: z.string().default('Estimasi berdasarkan nama mata kuliah'),
  })).min(1),
  weeklyPlan: z.string().min(1),
  examTips: z.string().min(1),
});

export const StudyPlanSchema = z.object({
  items: z.array(z.object({
    title: z.string().min(1),
    kind: z.enum(['belajar', 'osce', 'tugas']).default('belajar'),
    suggestedDateOffsetDays: z.number().int().min(0).max(30),
    suggestedHour: z.number().int().min(6).max(22).default(19),
    durationMinutes: z.number().int().min(20).max(180).default(60),
    notes: z.string().default(''),
  })).min(1),
});

export const OsceExtractedItemSchema = z.object({
  id: z.string().min(1),
  section: z.string().default('Pelaksanaan'),
  label: z.string().min(1),
  meaning: z.string().min(1),
  groups: z.array(z.array(z.string()).min(1)).min(1),
  critical: z.boolean().default(false),
  weight: z.number().int().min(1).max(5).default(1),
  must_order: z.boolean().default(false),
  verify: z.boolean().default(false),
  reference_text: z.string().default(''),
});

export const OsceStationExtractionSchema = z.object({
  title: z.string().min(1),
  description: z.string().default(''),
  items: z.array(OsceExtractedItemSchema).min(1),
});

export const OsceSemanticVerdictSchema = z.object({
  verdicts: z.array(z.object({
    id: z.string().min(1),
    status: z.enum(['met', 'partial', 'incorrect', 'missed']),
    evidence: z.string().default(''),
    reason: z.string().default(''),
    correction: z.string().default(''),
  })),
});

export const OsceFeedbackSchema = z.object({
  strengths: z.array(z.string()).min(1).max(4),
  priorities: z.array(z.string()).min(1).max(4),
  therapeuticCheck: z.object({
    salam: z.boolean(),
    identifikasiPasien: z.boolean(),
    persetujuanTindakan: z.boolean(),
    empati: z.boolean(),
    edukasiPenutup: z.boolean(),
  }),
  structureCheck: z.object({
    pembuka: z.boolean(),
    isi: z.boolean(),
    penutup: z.boolean(),
  }),
  followUpQuestions: z.array(z.string()).default([]),
});

export const SearchAgentAnswerSchema = z.object({
  shortAnswer: z.string().min(1),
  explanation: z.string().min(1),
  clinicalPoints: z.array(z.string()).default([]),
  redFlags: z.array(z.string()).default([]),
  comparisonTable: z.object({
    headers: z.array(z.string()),
    rows: z.array(z.array(z.string())),
  }).nullable().default(null),
  confidence: z.enum(['tinggi', 'sedang', 'rendah', 'tidak ditemukan di modul']).default('sedang'),
  citations: z.array(z.object({
    index: z.number().int().min(1),
    title: z.string().min(1),
    sourceType: z.string().default('Referensi'),
    url: z.string().default(''),
  })).default([]),
});
