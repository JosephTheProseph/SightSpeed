import { describe, expect, test } from 'vitest';
import { axis, forecast, FORECAST_AHEAD, FORECAST_FROM, LATEST, lineOfBestFit } from '../src/core/progress.ts';

const upTo = <T extends number | null>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
/** Quick progress at first, and then none. */
const levellingOff = upTo(3 * LATEST, (i) => Math.min(100, 50 + i));

describe('the line of best fit', () => {
  test('goes through figures that are on a line', () => {
    const fit = lineOfBestFit(upTo(6, (i) => 80 + 3 * i))!;
    expect(fit.slope).toBeCloseTo(3);
    expect(fit.at(0)).toBeCloseTo(80);
    expect(fit.at(10)).toBeCloseTo(110);
    expect(fit.margin(10)).toBeCloseTo(0);
  });

  test('is the least squares one', () => {
    // Worked out by hand: the means are 2 and 4, and the slope is (2·3 + 1·1 + 0 + 1·0 + 2·2) / 10.
    const fit = lineOfBestFit([1, 3, 6, 4, 6])!;
    expect(fit.slope).toBeCloseTo(1.1);
    expect(fit.at(2)).toBeCloseTo(4);
  });

  test('leaves out attempts without a figure, but not their place in the row', () => {
    const fit = lineOfBestFit([10, null, 14, null, null, 20])!;
    expect(fit.slope).toBeCloseTo(2);
    expect(fit.at(1)).toBeCloseTo(12);
  });

  test('goes through every attempt, however many there are, unless only the latest are wanted', () => {
    const all = lineOfBestFit(levellingOff)!;
    expect(all.from).toBe(0);
    expect(all.slope).toBeGreaterThan(0.1);
    // The same as the textbook has it: it goes through the average attempt.
    expect(all.at((levellingOff.length - 1) / 2)).toBeCloseTo(levellingOff.reduce((a, b) => a + b, 0) / levellingOff.length);

    const lately = lineOfBestFit(levellingOff, LATEST)!;
    expect(lately.from).toBe(2 * LATEST);
    expect(lately.slope).toBeCloseTo(0);
  });

  test('takes two figures', () => {
    expect(lineOfBestFit([])).toBeNull();
    expect(lineOfBestFit([5, null])).toBeNull();
    expect(lineOfBestFit([5, 6])!.at(2)).toBeCloseTo(7);
  });
});

describe('the forecast', () => {
  test(`starts at ${FORECAST_FROM} attempts and looks ${FORECAST_AHEAD} ahead along the line`, () => {
    expect(forecast(upTo(FORECAST_FROM - 1, (i) => i))).toEqual([]);
    const ahead = forecast(upTo(FORECAST_FROM, (i) => 60 + 2 * i));
    expect(ahead).toHaveLength(FORECAST_AHEAD);
    expect(ahead[0]).toMatchObject({ attempt: 20 });
    expect(ahead[0]!.likely).toBeCloseTo(100);
    expect(ahead.at(-1)!.likely).toBeCloseTo(118);
  });

  test('goes by the latest attempts, since nobody gets better at the same pace for ever', () => {
    for (const { likely } of forecast(levellingOff)) expect(likely).toBeCloseTo(100);
  });

  test('counts only attempts that have the figure', () => {
    expect(forecast([...upTo(FORECAST_FROM - 1, (i) => i), null, null])).toEqual([]);
  });

  test('never promises more than is possible', () => {
    const last = forecast(upTo(20, (i) => 78 + i), 100).at(-1)!;
    expect(last).toEqual({ attempt: 29, likely: 100, low: 100, high: 100 });
    expect(forecast(upTo(20, (i) => 20 - i)).at(-1)!.likely).toBe(0);
  });

  test('is right about four times out of five', () => {
    // A small generator with a fixed seed, so that this comes out the same every time.
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const bell = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
    let within = 0;
    const [players, ahead] = [400, FORECAST_AHEAD];
    for (let p = 0; p < players; p++) {
      const figures = upTo(FORECAST_FROM + ahead, (i) => 90 + 0.8 * i + 7 * bell());
      forecast(figures.slice(0, FORECAST_FROM)).forEach(({ attempt, low, high }) => (within += figures[attempt]! >= low && figures[attempt]! <= high ? 1 : 0));
    }
    expect(within / (players * ahead)).toBeGreaterThan(0.76);
    expect(within / (players * ahead)).toBeLessThan(0.84);
  });
});

describe('the trend', () => {
  test('is only believed once it stands out from the ups and downs', () => {
    expect(lineOfBestFit([60, 64, 67, 72, 75])!.sure).toBe(true);
    expect(lineOfBestFit([60, 90, 55, 88, 62])!.sure).toBe(false);
    expect(lineOfBestFit([70, 70, 70])!.sure).toBe(false);
    // Any two figures are on a line, which says nothing.
    expect(lineOfBestFit([60, 70])!.sure).toBe(false);
  });
});

describe('an axis', () => {
  test('has a few round figures around all the others', () => {
    expect(axis([83, 131])).toEqual([80, 100, 120, 140]);
    expect(axis([91, 104])).toEqual([90, 95, 100, 105]);
    expect(axis([3, 260])).toEqual([0, 100, 200, 300]);
  });

  test('does not blow up small differences', () => {
    expect(axis([98])).toEqual([90, 95, 100]);
    expect(axis([100, 100])).toEqual([95, 100, 105]);
    expect(axis([0])).toEqual([0, 5, 10]);
  });

  test('stops at the most there can be', () => {
    expect(axis([100, 100], 100)).toEqual([90, 95, 100]);
    expect(axis([96, 100], 100)).toEqual([90, 95, 100]);
    expect(axis([12, 100], 100)).toEqual([0, 20, 40, 60, 80, 100]);
  });
});
