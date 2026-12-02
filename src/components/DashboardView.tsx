import { motion } from 'motion/react';
import {
  ArrowRight,
  BookOpen,
  Calendar,
  ClipboardCheck,
  Clock,
  FileQuestion,
  Layers,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type {
  FlashcardRow,
  ModuleRow,
  NavSection,
  OsceAttemptRow,
  PomodoroSessionRow,
  ScheduleRow,
} from '../types/nursemate.ts';
import { isCardDue } from '../lib/sm2.ts';
import { computeWeeklyPomodoroStats } from '../lib/pomodoro.ts';
import { expandScheduleOccurrences, type ScheduleItem } from '../lib/scheduleUtils.ts';

interface DashboardViewProps {
  userName: string;
  modules: ModuleRow[];
  schedules: ScheduleRow[];
  flashcards: FlashcardRow[];
  pomodoroSessions: PomodoroSessionRow[];
  osceAttempts: OsceAttemptRow[];
  pomodoroDisplay: string;
  pomodoroRunning: boolean;
  showOnboarding: boolean;
  onDismissOnboarding: () => void;
  onNavigate: (nav: NavSection) => void;
  onOpenModule: (moduleId: string) => void;
}

export function DashboardView({
  userName,
  modules,
  schedules,
  flashcards,
  pomodoroSessions,
  osceAttempts,
  pomodoroDisplay,
  pomodoroRunning,
  showOnboarding,
  onDismissOnboarding,
  onNavigate,
  onOpenModule,
}: DashboardViewProps) {
  const hour = new Date().getHours();
  const greeting =
    hour < 11 ? 'Selamat pagi' : hour < 15 ? 'Selamat siang' : hour < 18 ? 'Selamat sore' : 'Selamat malam';

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date();
  endOfDay.setHours(23, 59, 59, 999);

  const todayEvents = schedules
    .flatMap((s) =>
      expandScheduleOccurrences(s as unknown as ScheduleItem, startOfDay.getTime(), endOfDay.getTime()),
    )
    .sort((a, b) => a.startMs - b.startMs);

  const dueFlashcardsCount = flashcards.filter((c) => isCardDue(c.due_at)).length;
  const latestModule = modules.find((m) => m.status === 'ready') ?? modules[0];
  const weeklyStats = computeWeeklyPomodoroStats(
    pomodoroSessions.map((p) => ({
      phase: p.phase,
      actual_minutes: p.actual_minutes,
      completed: p.completed,
      started_at: p.started_at,
    })),
  );

  const avgOsce =
    osceAttempts.length > 0
      ? Math.round(
          osceAttempts.reduce((acc, a) => acc + Number(a.score ?? 0), 0) / osceAttempts.length,
        )
      : null;

  return (
    <div className="space-y-8">
      {/* Hero Greeting + Primary Quick Actions */}
      <section className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-2 max-w-xl">
          <p className="text-xs font-medium text-teal-700 dark:text-teal-300">
            Ringkasan Belajar Hari Ini
          </p>
          <h2 className="text-2xl sm:text-3xl font-display font-bold tracking-tight">
            {greeting}, {userName || 'Calon Ners'}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Fokus satu langkah kecil hari ini: baca ulang modul, uji pemahaman lewat soal klinis, atau latih komunikasi OSCE.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('modules')}
            className="flex flex-col items-start gap-2 p-3.5 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white transition-colors text-left cursor-pointer"
          >
            <Upload className="w-4 h-4" aria-hidden="true" />
            <span className="text-xs font-semibold whitespace-nowrap">Unggah Modul</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('quizzes')}
            className="flex flex-col items-start gap-2 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-teal-400 transition-colors text-left cursor-pointer"
          >
            <FileQuestion className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
            <span className="text-xs font-semibold whitespace-nowrap">Latihan Soal</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('osce')}
            className="flex flex-col items-start gap-2 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-teal-400 transition-colors text-left cursor-pointer"
          >
            <ClipboardCheck className="w-4 h-4 text-rose-500" aria-hidden="true" />
            <span className="text-xs font-semibold whitespace-nowrap">Latihan OSCE</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('search')}
            className="flex flex-col items-start gap-2 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-teal-400 transition-colors text-left cursor-pointer"
          >
            <Search className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
            <span className="text-xs font-semibold whitespace-nowrap">Tanya AI</span>
          </button>
        </div>
      </section>

      {/* Onboarding 3 Langkah untuk Pengguna Baru */}
      {showOnboarding && (
        <motion.section
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-teal-50/80 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-900 rounded-2xl p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <h3 className="font-display font-semibold text-base flex items-center gap-2 text-teal-900 dark:text-teal-100">
                <Sparkles className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                Mulai dalam 3 Langkah Mudah
              </h3>
              <p className="text-xs text-teal-800/80 dark:text-teal-200/80">
                Panduan singkat agar Anda langsung merasakan alur belajar NurseMate.
              </p>
            </div>
            <button
              type="button"
              onClick={onDismissOnboarding}
              aria-label="Tutup panduan awal"
              className="p-1.5 rounded-lg text-teal-700 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-900/50 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <button
              type="button"
              onClick={() => onNavigate('modules')}
              className="text-left p-4 rounded-xl bg-white dark:bg-[#111C22] border border-teal-100 dark:border-teal-900/60 hover:border-teal-400 transition-colors cursor-pointer"
            >
              <p className="font-mono text-xs text-teal-600 dark:text-teal-400 font-semibold">01. Unggah Modul</p>
              <p className="text-sm font-semibold mt-1">PDF, DOCX, atau PPTX</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Otomatis jadi ringkasan 1 menit, peta konsep, dan mnemonik.
              </p>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('quizzes')}
              className="text-left p-4 rounded-xl bg-white dark:bg-[#111C22] border border-teal-100 dark:border-teal-900/60 hover:border-teal-400 transition-colors cursor-pointer"
            >
              <p className="font-mono text-xs text-teal-600 dark:text-teal-400 font-semibold">02. Latihan & Flashcard</p>
              <p className="text-sm font-semibold mt-1">Uji UKMPPN / NCLEX</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Jawaban salah otomatis masuk ke jadwal pengulangan SM-2.
              </p>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('osce')}
              className="text-left p-4 rounded-xl bg-white dark:bg-[#111C22] border border-teal-100 dark:border-teal-900/60 hover:border-teal-400 transition-colors cursor-pointer"
            >
              <p className="font-mono text-xs text-teal-600 dark:text-teal-400 font-semibold">03. Simulasi OSCE</p>
              <p className="text-sm font-semibold mt-1">Praktik Bicara Langsung</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Checklist tercentang otomatis saat tindakan disebutkan.
              </p>
            </button>
          </div>
        </motion.section>
      )}

      {/* KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Fokus Minggu Ini</p>
          <p className="text-2xl font-display font-bold mt-1 tabular-nums">
            {weeklyStats.totalFocusMinutes} <span className="text-sm font-normal text-slate-500">menit</span>
          </p>
          <p className="text-xs text-teal-700 dark:text-teal-400 mt-1 tabular-nums">
            {weeklyStats.streakDays} hari beruntun
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('quizzes')}
          className="text-left bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 hover:border-teal-400 rounded-2xl p-5 transition-colors cursor-pointer"
        >
          <p className="text-xs text-slate-500 dark:text-slate-400">Flashcard Jatuh Tempo</p>
          <p className="text-2xl font-display font-bold mt-1 tabular-nums">
            {dueFlashcardsCount} <span className="text-sm font-normal text-slate-500">kartu</span>
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
            {dueFlashcardsCount > 0 ? 'Siap diulang sekarang' : 'Semua sudah terulas'}
          </p>
        </button>

        <div className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <p className="text-xs text-slate-500 dark:text-slate-400">Koleksi Modul</p>
          <p className="text-2xl font-display font-bold mt-1 tabular-nums">
            {modules.length} <span className="text-sm font-normal text-slate-500">modul</span>
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 tabular-nums">
            {modules.filter((m) => m.status === 'ready').length} siap dipelajari
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('osce')}
          className="text-left bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 hover:border-teal-400 rounded-2xl p-5 transition-colors cursor-pointer"
        >
          <p className="text-xs text-slate-500 dark:text-slate-400">Rata-rata OSCE</p>
          <p className="text-2xl font-display font-bold mt-1 tabular-nums">
            {avgOsce !== null ? `${avgOsce}` : '—'}
            {avgOsce !== null && <span className="text-sm font-normal text-slate-500">/100</span>}
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 tabular-nums">
            {osceAttempts.length} percobaan tersimpan
          </p>
        </button>
      </section>

      {/* Main 2-Column Grid */}
      <div className="grid lg:grid-cols-12 gap-6">
        {/* Jadwal Hari Ini */}
        <section className="lg:col-span-7 bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <h3 className="font-display font-semibold text-base flex items-center gap-2">
              <Calendar className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
              Jadwal Hari Ini
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('schedule')}
              className="text-xs font-medium text-teal-700 dark:text-teal-300 hover:underline flex items-center gap-1 cursor-pointer"
            >
              Lihat semua <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {todayEvents.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Belum ada jadwal kuliah, ujian, atau sesi belajar hari ini.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('schedule')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 dark:text-teal-300 hover:underline cursor-pointer"
              >
                Tambah jadwal atau impor KRS
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {todayEvents.map(({ schedule, startMs }) => (
                <div key={`${schedule.id}-${startMs}`} className="py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className={`text-sm font-medium truncate ${schedule.done ? 'line-through text-slate-400' : ''}`}>
                      {schedule.title}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 capitalize">
                      {schedule.kind} · {new Date(startMs).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </div>
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400 shrink-0">
                    {schedule.done ? 'Selesai' : 'Terjadwal'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Pomodoro Mini & Modul Terakhir */}
        <div className="lg:col-span-5 space-y-6">
          <section className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-semibold text-base flex items-center gap-2">
                <Clock className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                Timer Pomodoro
              </h3>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {pomodoroRunning ? 'Sedang berjalan' : 'Siap mulai'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-3xl font-mono font-bold tabular-nums tracking-tight">
                {pomodoroDisplay}
              </span>
              <button
                type="button"
                onClick={() => onNavigate('pomodoro')}
                className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Buka Timer
              </button>
            </div>
          </section>

          <section className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-3">
            <h3 className="font-display font-semibold text-base flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
              Modul Terakhir
            </h3>
            {latestModule ? (
              <div className="space-y-3">
                <div>
                  <p className="text-sm font-semibold truncate">{latestModule.title}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Status: {latestModule.status === 'ready' ? 'Siap dipelajari' : latestModule.status} ·{' '}
                    {new Date(latestModule.created_at).toLocaleDateString('id-ID')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenModule(latestModule.id)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 dark:text-teal-300 hover:underline cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5" />
                  Buka Ringkasan Modul
                </button>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Belum ada modul diunggah. Mulai dengan mengunggah file PDF, DOCX, atau PPTX kuliah Anda.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
