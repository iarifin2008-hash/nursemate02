export interface Sm2CardState {
  ease: number;
  intervalDays: number;
  reps: number;
}

export interface Sm2ReviewResult extends Sm2CardState {
  dueAt: string;
}

/**
 * Menghitung jadwal pengulangan berikutnya menggunakan algoritma SM-2 sederhana.
 * quality: 0..5 (0-2 = lupa/ulang, 3 = sulit, 4 = baik, 5 = mudah)
 */
export function calculateSm2(
  card: Sm2CardState,
  quality: number,
  now: number = Date.now(),
): Sm2ReviewResult {
  const q = Math.max(0, Math.min(5, Math.round(quality)));
  let ease = Number(card.ease ?? 2.5);
  let intervalDays = Number(card.intervalDays ?? 0);
  let reps = Number(card.reps ?? 0);

  if (q < 3) {
    reps = 0;
    intervalDays = 1;
  } else {
    if (reps === 0) {
      intervalDays = 1;
    } else if (reps === 1) {
      intervalDays = 6;
    } else {
      intervalDays = Math.max(1, Math.round(intervalDays * ease));
    }
    reps += 1;
  }

  ease = ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  if (ease < 1.3) ease = 1.3;
  ease = Number(ease.toFixed(2));

  const dueAt = new Date(now + intervalDays * 24 * 60 * 60 * 1000).toISOString();
  return { ease, intervalDays, reps, dueAt };
}

export function isCardDue(dueAt: string, now: number = Date.now()): boolean {
  const ts = Date.parse(dueAt);
  if (Number.isNaN(ts)) return true;
  return ts <= now;
}
