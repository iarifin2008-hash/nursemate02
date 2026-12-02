export type ScheduleKind = 'kuliah' | 'praktikum' | 'ujian' | 'osce' | 'tugas' | 'belajar';

export interface ScheduleItem {
  id: string;
  title: string;
  kind: ScheduleKind;
  starts_at: string;
  ends_at?: string | null;
  repeat_weekly: boolean;
  remind_minutes: number[];
  notes?: string | null;
  done: boolean;
  course_id?: string | null;
}

export interface DueReminder {
  key: string;
  scheduleId: string;
  title: string;
  kind: ScheduleKind;
  minutesBefore: number;
  occurrenceStart: string;
}

/**
 * Mengurai input string pengingat seperti "1440, 60, 15" menjadi array angka menit unik terurut menurun.
 */
export function parseReminderMinutes(input: string | number[]): number[] {
  const rawList = Array.isArray(input)
    ? input
    : input
        .split(/[\s,;]+/)
        .map((s) => Number(s.trim()));

  const valid = rawList.filter((n) => Number.isFinite(n) && n >= 0 && n <= 10080);
  const unique = Array.from(new Set(valid.map((n) => Math.round(n))));
  unique.sort((a, b) => b - a);
  return unique;
}

/**
 * Menghasilkan kemunculan jadwal (termasuk repeat_weekly) dalam rentang [rangeStartMs, rangeEndMs].
 */
export function expandScheduleOccurrences(
  schedule: ScheduleItem,
  rangeStartMs: number,
  rangeEndMs: number,
): { schedule: ScheduleItem; startMs: number; endMs: number }[] {
  const baseStart = Date.parse(schedule.starts_at);
  if (Number.isNaN(baseStart)) return [];
  const baseEnd = schedule.ends_at ? Date.parse(schedule.ends_at) : baseStart + 60 * 60 * 1000;
  const duration = Number.isNaN(baseEnd) ? 60 * 60 * 1000 : Math.max(15 * 60 * 1000, baseEnd - baseStart);

  if (!schedule.repeat_weekly) {
    if (baseStart <= rangeEndMs && baseStart + duration >= rangeStartMs) {
      return [{ schedule, startMs: baseStart, endMs: baseStart + duration }];
    }
    return [];
  }

  const weekMs = 7 * 24 * 60 * 60 * 1000;
  const occurrences: { schedule: ScheduleItem; startMs: number; endMs: number }[] = [];
  let current = baseStart;

  if (current < rangeStartMs) {
    const weeksBehind = Math.floor((rangeStartMs - current) / weekMs);
    current += weeksBehind * weekMs;
  }

  let guard = 0;
  while (current <= rangeEndMs && guard < 104) {
    if (current + duration >= rangeStartMs) {
      occurrences.push({ schedule, startMs: current, endMs: current + duration });
    }
    current += weekMs;
    guard++;
  }

  return occurrences;
}

/**
 * Menemukan pengingat yang jatuh tempo pada waktu nowMs (dalam jendela toleransi 90 detik).
 */
export function findDueReminders(
  schedules: ScheduleItem[],
  nowMs: number = Date.now(),
  alreadyNotifiedKeys: Set<string> = new Set(),
): DueReminder[] {
  const due: DueReminder[] = [];
  const windowEnd = nowMs + 7 * 24 * 60 * 60 * 1000;

  for (const s of schedules) {
    if (s.done) continue;
    const occs = expandScheduleOccurrences(s, nowMs - 60 * 1000, windowEnd);
    for (const occ of occs) {
      for (const mins of s.remind_minutes ?? []) {
        const triggerMs = occ.startMs - mins * 60 * 1000;
        if (nowMs >= triggerMs && nowMs <= triggerMs + 90 * 1000 && nowMs <= occ.startMs + 60 * 1000) {
          const key = `${s.id}:${occ.startMs}:${mins}`;
          if (!alreadyNotifiedKeys.has(key)) {
            due.push({
              key,
              scheduleId: s.id,
              title: s.title,
              kind: s.kind,
              minutesBefore: mins,
              occurrenceStart: new Date(occ.startMs).toISOString(),
            });
          }
        }
      }
    }
  }
  return due;
}

function formatIcsDate(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function escapeIcsText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

/**
 * Mengekspor daftar jadwal ke format file iCalendar (.ics).
 */
export function generateIcsCalendar(schedules: ScheduleItem[]): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//NurseMate//Jadwal Belajar Keperawatan//ID',
    'CALSCALE:GREGORIAN',
  ];

  for (const s of schedules) {
    const start = new Date(s.starts_at);
    if (Number.isNaN(start.getTime())) continue;
    const end = s.ends_at ? new Date(s.ends_at) : new Date(start.getTime() + 60 * 60 * 1000);
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:nursemate-${s.id}@nursemate.app`);
    lines.push(`DTSTAMP:${formatIcsDate(new Date())}`);
    lines.push(`DTSTART:${formatIcsDate(start)}`);
    lines.push(`DTEND:${formatIcsDate(end)}`);
    lines.push(`SUMMARY:${escapeIcsText(`[${s.kind.toUpperCase()}] ${s.title}`)}`);
    if (s.notes) lines.push(`DESCRIPTION:${escapeIcsText(s.notes)}`);
    if (s.repeat_weekly) lines.push('RRULE:FREQ=WEEKLY');
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
