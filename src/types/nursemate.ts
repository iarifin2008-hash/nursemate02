import type { ModuleSummaryContent } from '../lib/schemas.ts';

export type NavSection =
  | 'dashboard'
  | 'modules'
  | 'animations'
  | 'quizzes'
  | 'osce'
  | 'schedule'
  | 'pomodoro'
  | 'search';

export interface Profile {
  id: string;
  full_name: string | null;
  university: string | null;
  created_at: string;
}

export interface Course {
  id: string;
  user_id: string;
  name: string;
  code: string | null;
  sks: number | null;
  semester: number | null;
  lecturer: string | null;
  day_of_week: number | null;
  start_time: string | null;
  end_time: string | null;
  room: string | null;
  color: string | null;
  analysis: {
    estimatedTopics?: { week: number; topic: string; priority: string; note?: string }[];
    weeklyPlan?: string;
    examTips?: string;
  } | null;
  created_at: string;
}

export interface ModuleRow {
  id: string;
  user_id: string;
  course_id: string | null;
  title: string;
  file_path: string | null;
  file_type: string | null;
  size_bytes: number | null;
  extracted_text: string | null;
  status: 'uploaded' | 'processing' | 'ready' | 'failed';
  error: string | null;
  created_at: string;
}

export interface SummaryRow {
  id: string;
  module_id: string;
  kind: string;
  content: ModuleSummaryContent;
  created_at: string;
}

export interface AnimationScene {
  id: string;
  title: string;
  narration: string;
  category: 'patofisiologi' | 'anatomi' | 'prosedur' | 'perbandingan' | 'mnemonik';
  svgMarkup: string;
}

export interface AnimationRow {
  id: string;
  module_id: string | null;
  topic: string;
  scenes: AnimationScene[];
  created_at: string;
}

export interface QuizRow {
  id: string;
  module_ids: string[];
  title: string;
  config: Record<string, unknown>;
  created_at: string;
}

export interface QuestionRow {
  id: string;
  quiz_id: string;
  type: 'mcq' | 'sata' | 'case' | 'truefalse' | 'short';
  stem: string;
  options: string[];
  answer: { correct: string | string[]; wrongOptionsReason?: string };
  explanation: string | null;
  topic: string | null;
  bloom: string | null;
  source_ref: string | null;
}

export interface FlashcardRow {
  id: string;
  question_id: string | null;
  front: string;
  back: string;
  ease: number;
  interval_days: number;
  reps: number;
  due_at: string;
  created_at: string;
}

export interface OsceStationRow {
  id: string;
  title: string;
  description: string | null;
  source_module_id: string | null;
  created_at: string;
}

export interface OsceItemRow {
  id: string;
  station_id: string;
  position: number;
  section: string | null;
  label: string;
  groups: string[][];
  critical: boolean;
  weight: number;
  must_order: boolean;
  reference_text: string | null;
  meaning: string | null;
  verify: boolean;
}

export interface OsceAttemptRow {
  id: string;
  station_id: string;
  mode: 'latihan' | 'ujian';
  transcript: string | null;
  duration_seconds: number | null;
  score: number | null;
  mistakes: number | null;
  analysis: Record<string, unknown> | null;
  created_at: string;
}

export interface ScheduleRow {
  id: string;
  course_id: string | null;
  title: string;
  kind: 'kuliah' | 'praktikum' | 'ujian' | 'osce' | 'tugas' | 'belajar';
  starts_at: string;
  ends_at: string | null;
  repeat_weekly: boolean;
  remind_minutes: number[];
  notes: string | null;
  done: boolean;
  created_at: string;
}

export interface PomodoroSessionRow {
  id: string;
  course_id: string | null;
  phase: 'focus' | 'short_break' | 'long_break';
  planned_minutes: number;
  actual_minutes: number | null;
  completed: boolean;
  started_at: string;
  ended_at: string | null;
}

export interface SearchHistoryRow {
  id: string;
  mode: 'web' | 'modul';
  query: string;
  answer: string | null;
  sources: { index: number; title: string; sourceType: string; url: string }[];
  created_at: string;
}
