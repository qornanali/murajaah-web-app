import { describe, expect, it } from "vitest";

import { calculateSM2, type SM2Rating } from "@/lib/srs";

const AGAIN = 1;
const HARD = 2;
const GOOD = 3;
const EASY = 4;

const intervalsFor = (ease: number, interval: number) =>
  ([AGAIN, HARD, GOOD, EASY] as SM2Rating[]).map(
    (rating) => calculateSM2(rating, ease, interval, 3).interval,
  );

describe("calculateSM2", () => {
  it("schedules an established ayah according to its rating", () => {
    expect(intervalsFor(2.5, 60)).toEqual([1, 72, 150, 195]);
  });

  it("always orders intervals Again < Hard < Good < Easy", () => {
    for (let ease = 1.3; ease <= 3.5; ease += 0.1) {
      for (let interval = 6; interval <= 365; interval += 1) {
        const [again, hard, good, easy] = intervalsFor(ease, interval);
        const label = `ease ${ease.toFixed(1)}, interval ${interval}`;
        expect(again, label).toBeLessThan(hard);
        expect(hard, label).toBeLessThan(good);
        expect(good, label).toBeLessThan(easy);
      }
    }
  });

  it("raises ease for Easy, keeps it for Good, lowers it for Hard and Again", () => {
    const ease = (rating: SM2Rating) =>
      calculateSM2(rating, 2.5, 60, 3).easeFactor;
    expect(ease(EASY)).toBe(2.6);
    expect(ease(GOOD)).toBe(2.5);
    expect(ease(HARD)).toBe(2.36);
    expect(ease(AGAIN)).toBe(1.96);
  });

  it("stays within the limits the server accepts", () => {
    expect(calculateSM2(AGAIN, 1.3, 60, 3).easeFactor).toBe(1.3);
    expect(calculateSM2(EASY, 3.5, 60, 3).easeFactor).toBe(3.5);
    expect(calculateSM2(EASY, 3.5, 30000, 3).interval).toBe(36500);
  });

  it("introduces a new ayah at 1 day, then 6 days", () => {
    const first = calculateSM2(GOOD, 2.5, 0, 0);
    expect(first).toMatchObject({ interval: 1, repetitions: 1 });
    const second = calculateSM2(
      GOOD,
      first.easeFactor,
      first.interval,
      first.repetitions,
    );
    expect(second).toMatchObject({ interval: 6, repetitions: 2 });
  });

  it("repeats the current learning step when a new ayah is Hard", () => {
    const first = calculateSM2(HARD, 2.5, 0, 0);
    expect(first).toMatchObject({ interval: 1, repetitions: 1 });
    expect(calculateSM2(HARD, first.easeFactor, 1, 1)).toMatchObject({
      interval: 1,
      repetitions: 1,
    });
  });

  it("dates the next review by the interval", () => {
    const expected = new Date();
    expected.setDate(expected.getDate() + 72);
    const { nextReviewDate } = calculateSM2(HARD, 2.5, 60, 3);
    expect(nextReviewDate.toDateString()).toBe(expected.toDateString());
  });

  describe("retry in the same session", () => {
    it.each([HARD, GOOD, EASY] as SM2Rating[])(
      "keeps the schedule for passing rating %i",
      (rating) => {
        expect(calculateSM2(rating, 2.36, 72, 3, true)).toMatchObject({
          easeFactor: 2.36,
          interval: 72,
          repetitions: 3,
        });
      },
    );

    it("restarts at 1 day on Again without lowering ease twice", () => {
      expect(calculateSM2(AGAIN, 2.36, 72, 3, true)).toMatchObject({
        easeFactor: 2.36,
        interval: 1,
        repetitions: 0,
      });
    });

    it("counts a forgotten ayah as started again once recalled", () => {
      expect(calculateSM2(GOOD, 1.96, 1, 0, true)).toMatchObject({
        easeFactor: 1.96,
        interval: 1,
        repetitions: 1,
      });
    });
  });
});
