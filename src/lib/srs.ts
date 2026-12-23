export type SM2Rating = 1 | 2 | 3 | 4;

export interface SM2Result {
  easeFactor: number;
  interval: number;
  repetitions: number;
  nextReviewDate: Date;
}

// The sync API and database reject values outside these limits.
const MIN_EASE_FACTOR = 1.3;
const MAX_EASE_FACTOR = 3.5;
const MAX_INTERVAL_DAYS = 36500;

const HARD_INTERVAL_MULTIPLIER = 1.2;
const EASY_INTERVAL_BONUS = 1.3;

/** Maps Again, Hard, Good and Easy to SM-2's 0-5 recall quality. */
const SM2_QUALITY: Record<SM2Rating, number> = { 1: 1, 2: 3, 3: 4, 4: 5 };

const roundToTwo = (value: number): number =>
  Math.round((value + Number.EPSILON) * 100) / 100;

const addDays = (baseDate: Date, days: number): Date => {
  const next = new Date(baseDate);
  next.setDate(next.getDate() + days);
  return next;
};

const nextEaseFactor = (rating: SM2Rating, ease: number): number => {
  const missed = 5 - SM2_QUALITY[rating];
  const delta = 0.1 - missed * (0.08 + missed * 0.02);
  return Math.min(
    MAX_EASE_FACTOR,
    Math.max(MIN_EASE_FACTOR, roundToTwo(ease + delta)),
  );
};

/**
 * Next interval in days for a recalled ayah. `step` is the learning step this
 * review completes: 1 day, then 6 days, then growth by ease.
 */
const nextInterval = (
  rating: SM2Rating,
  ease: number,
  interval: number,
  step: number,
): number => {
  if (step <= 1) {
    return 1;
  }

  const hard = Math.round(interval * HARD_INTERVAL_MULTIPLIER);
  if (rating === 2) {
    return hard;
  }

  // Low ease can round Good down to Hard's interval, so keep them apart.
  const good = step === 2 ? 6 : Math.max(hard + 1, Math.round(interval * ease));
  return rating === 4 ? Math.round(good * EASY_INTERVAL_BONUS) : good;
};

/**
 * Schedules the next review of an ayah.
 *
 * Set `isRetry` when the ayah was already rated earlier in the same session.
 * The first rating decides the schedule, so a retry never lengthens the
 * interval or changes ease; it can only restart the ayah at 1 day on Again.
 */
export function calculateSM2(
  rating: SM2Rating,
  ease: number,
  interval: number,
  reps: number,
  isRetry = false,
): SM2Result {
  if (!Number.isInteger(rating) || rating < 1 || rating > 4) {
    throw new Error("Invalid SM-2 rating. Expected a value between 1 and 4.");
  }

  const currentEase = Number.isFinite(ease) ? ease : 2.5;
  const currentInterval = Number.isFinite(interval)
    ? Math.max(0, Math.floor(interval))
    : 0;
  const currentReps = Number.isFinite(reps) ? Math.max(0, Math.floor(reps)) : 0;

  let days: number;
  let repetitions: number;

  if (rating === 1) {
    days = 1;
    repetitions = 0;
  } else if (isRetry) {
    days = Math.max(1, currentInterval);
    repetitions = Math.max(1, currentReps);
  } else {
    // Hard repeats the current step instead of moving on to the next one.
    repetitions = rating === 2 ? Math.max(1, currentReps) : currentReps + 1;
    days = nextInterval(rating, currentEase, currentInterval, repetitions);
  }

  days = Math.min(MAX_INTERVAL_DAYS, days);

  return {
    easeFactor: isRetry ? currentEase : nextEaseFactor(rating, currentEase),
    interval: days,
    repetitions,
    nextReviewDate: addDays(new Date(), days),
  };
}
