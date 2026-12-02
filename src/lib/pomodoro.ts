export type PomodoroPhase = 'focus' | 'short_break' | 'long_break';

export interface PomodoroSettings {
  focusMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  sessionsBeforeLongBreak: number;
}

export const DEFAULT_POMODORO_SETTINGS: PomodoroSettings = {
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  sessionsBeforeLongBreak: 4,
};

export function getPhaseDurationSeconds(
  phase: PomodoroPhase,
  settings: PomodoroSettings = DEFAULT_POMODORO_SETTINGS,
): number {
  const mins =
    phase === 'focus'
      ? settings.focusMinutes
      : phase === 'short_break'
        ? settings.shortBreakMinutes
        : settings.longBreakMinutes;
  return Math.max(1, Math.round(mins * 60));
}

/**
 * Menghitung sisa detik berbasis selisih Date.now() agar akurat meskipun tab browser berada di latar belakang.
 */
export function computeRemainingSeconds(
  targetEndMs: number | null,
  pausedRemainingSeconds: number,
  nowMs: number = Date.now(),
): number {
  if (targetEndMs === null) {
    return Math.max(0, Math.round(pausedRemainingSeconds));
  }
  const diff = Math.ceil((targetEndMs - nowMs) / 1000);
  return Math.max(0, diff);
}

export function formatTimerSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function getNextPomodoroPhase(
  currentPhase: PomodoroPhase,
  completedFocusCount: number,
  sessionsBeforeLongBreak: number = 4,
): PomodoroPhase {
  if (currentPhase !== 'focus') return 'focus';
  const nextCount = completedFocusCount + 1;
  if (nextCount > 0 && nextCount % Math.max(1, sessionsBeforeLongBreak) === 0) {
    return 'long_break';
  }
  return 'short_break';
}

export interface PomodoroSessionRecord {
  phase: PomodoroPhase;
  actual_minutes: number | null;
  completed: boolean;
  started_at: string;
}

export function computeWeeklyPomodoroStats(
  sessions: PomodoroSessionRecord[],
  nowMs: number = Date.now(),
): {
  totalFocusMinutes: number;
  completedFocusSessions: number;
  streakDays: number;
  dailyMinutes: { dayLabel: string; dateKey: string; minutes: number }[];
} {
  const today = new Date(nowMs);
  today.setHours(0, 0, 0, 0);

  const dayMap = new Map<string, number>();
  const dayNames = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
  const dailyMinutes: { dayLabel: string; dateKey: string; minutes: number }[] = [];

  for (let i = 6; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86400000);
    const key = toLocalDateKey(d);
    dayMap.set(key, 0);
    dailyMinutes.push({
      dayLabel: dayNames[d.getDay()],
      dateKey: key,
      minutes: 0,
    });
  }

  const activeDays = new Set<string>();
  let totalFocusMinutes = 0;
  let completedFocusSessions = 0;

  for (const s of sessions) {
    if (s.phase !== 'focus' || !s.completed) continue;
    const mins = Math.max(0, Number(s.actual_minutes ?? 0));
    const d = new Date(s.started_at);
    if (Number.isNaN(d.getTime())) continue;
    const key = toLocalDateKey(d);
    activeDays.add(key);

    if (dayMap.has(key)) {
      totalFocusMinutes += mins;
      completedFocusSessions += 1;
      dayMap.set(key, (dayMap.get(key) ?? 0) + mins);
    }
  }

  for (const item of dailyMinutes) {
    item.minutes = dayMap.get(item.dateKey) ?? 0;
  }

  let streakDays = 0;
  let cursor = new Date(today);
  if (!activeDays.has(toLocalDateKey(cursor))) {
    cursor = new Date(today.getTime() - 86400000);
  }
  while (activeDays.has(toLocalDateKey(cursor))) {
    streakDays += 1;
    cursor = new Date(cursor.getTime() - 86400000);
  }

  return { totalFocusMinutes, completedFocusSessions, streakDays, dailyMinutes };
}

function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
