import { Eye, EyeOff, Pause, Play, RotateCcw, SkipForward } from 'lucide-react';
import type { Course, PomodoroSessionRow } from '../types/nursemate.ts';
import {
  computeWeeklyPomodoroStats,
  formatTimerSeconds,
  type PomodoroPhase,
  type PomodoroSettings,
} from '../lib/pomodoro.ts';

interface PomodoroViewProps {
  phase: PomodoroPhase;
  remainingSeconds: number;
  running: boolean;
  settings: PomodoroSettings;
  selectedCourseId: string;
  courses: Course[];
  sessions: PomodoroSessionRow[];
  focusMode: boolean;
  onStartPause: () => void;
  onReset: () => void;
  onSkipPhase: () => void;
  onChangePhase: (p: PomodoroPhase) => void;
  onChangeCourse: (id: string) => void;
  onUpdateSettings: (s: PomodoroSettings) => void;
  onToggleFocusMode: () => void;
}

export function PomodoroView({
  phase,
  remainingSeconds,
  running,
  settings,
  selectedCourseId,
  courses,
  sessions,
  focusMode,
  onStartPause,
  onReset,
  onSkipPhase,
  onChangePhase,
  onChangeCourse,
  onUpdateSettings,
  onToggleFocusMode,
}: PomodoroViewProps) {
  const stats = computeWeeklyPomodoroStats(
    sessions.map((s) => ({
      phase: s.phase,
      actual_minutes: s.actual_minutes,
      completed: s.completed,
      started_at: s.started_at,
    })),
  );

  const maxDayMinutes = Math.max(30, ...stats.dailyMinutes.map((d) => d.minutes));

  return (
    <div className="space-y-6">
      <section className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-10 flex flex-col items-center text-center space-y-6">
        <div className="w-full flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-xl">
            {(
              [
                { id: 'focus', label: 'Fokus' },
                { id: 'short_break', label: 'Istirahat Pendek' },
                { id: 'long_break', label: 'Istirahat Panjang' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onChangePhase(p.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                  phase === p.id ? 'bg-white dark:bg-slate-800 shadow-xs font-semibold' : 'text-slate-500'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onToggleFocusMode}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-medium cursor-pointer"
          >
            {focusMode ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            {focusMode ? 'Keluar Mode Fokus' : 'Mode Fokus Penuh'}
          </button>
        </div>

        <div className="py-4 space-y-2">
          <p className="text-xs font-mono text-teal-700 dark:text-teal-300 uppercase tracking-wider">
            {phase === 'focus'
              ? 'Sesi Belajar Fokus'
              : phase === 'short_break'
                ? 'Istirahat Singkat'
                : 'Istirahat Panjang'}
          </p>
          <div className="text-6xl sm:text-7xl font-mono font-bold tabular-nums tracking-tight">
            {formatTimerSeconds(remainingSeconds)}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Timer berbasis waktu nyata — tetap akurat meskipun tab pindah ke latar belakang.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onStartPause}
            className="inline-flex items-center gap-2 px-7 py-3 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold cursor-pointer"
          >
            {running ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            {running ? 'Jeda' : 'Mulai Timer'}
          </button>
          <button
            type="button"
            onClick={onReset}
            aria-label="Reset timer"
            className="p-3 rounded-2xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onSkipPhase}
            aria-label="Lewati ke fase berikutnya"
            className="p-3 rounded-2xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
          >
            <SkipForward className="w-4 h-4" />
          </button>
        </div>

        <div className="w-full max-w-xl grid sm:grid-cols-4 gap-3 pt-4 border-t border-slate-100 dark:border-slate-800 text-left">
          <div className="sm:col-span-2">
            <label className="block text-[11px] text-slate-500 mb-1">Mata Kuliah Dipelajari</label>
            <select
              value={selectedCourseId}
              onChange={(e) => onChangeCourse(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
            >
              <option value="">Belajar Umum</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Fokus (mnt)</label>
            <input
              type="number"
              min={5}
              max={90}
              value={settings.focusMinutes}
              onChange={(e) =>
                onUpdateSettings({ ...settings, focusMinutes: Math.max(5, Number(e.target.value) || 25) })
              }
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Istirahat (mnt)</label>
            <input
              type="number"
              min={1}
              max={30}
              value={settings.shortBreakMinutes}
              onChange={(e) =>
                onUpdateSettings({ ...settings, shortBreakMinutes: Math.max(1, Number(e.target.value) || 5) })
              }
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono"
            />
          </div>
        </div>
      </section>

      {!focusMode && (
        <section className="bg-white dark:bg-[#111C22] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display font-semibold text-base">Statistik Fokus 7 Hari Terakhir</h3>
              <p className="text-xs text-slate-500 font-mono tabular-nums">
                Total: {stats.totalFocusMinutes} menit ({stats.completedFocusSessions} sesi) · Streak: {stats.streakDays} hari
              </p>
            </div>
          </div>

          <div className="flex items-end gap-3 h-32 pt-4">
            {stats.dailyMinutes.map((day) => {
              const pct = Math.max(4, Math.round((day.minutes / maxDayMinutes) * 100));
              return (
                <div key={day.dateKey} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
                  <span className="text-[10px] font-mono tabular-nums text-slate-500">{day.minutes}m</span>
                  <div
                    className={`w-full max-w-[40px] rounded-t-lg ${day.minutes > 0 ? 'bg-teal-600' : 'bg-slate-100 dark:bg-slate-800'}`}
                    style={{ height: `${pct}%` }}
                  />
                  <span className="text-xs text-slate-600 dark:text-slate-400">{day.dayLabel}</span>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
