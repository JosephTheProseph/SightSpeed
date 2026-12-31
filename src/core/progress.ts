/** A straight line through a player's figures, one attempt after another. */
export interface Fit {
  /** The first attempt it takes into account. */
  from: number;
  /** Where the line is at an attempt, counting from 0. */
  at: (attempt: number) => number;
  /** How much it changes from one attempt to the next. */
  slope: number;
  /** Whether that is a real change, as far as anyone can tell, and not just the ups and downs of single attempts. */
  sure: boolean;
  /** Four out of five figures at an attempt are expected to be no further from the line than this. */
  margin: (attempt: number) => number;
}

/** A forecast takes at least this many attempts, and looks this many ahead. */
export const FORECAST_FROM = 20;
export const FORECAST_AHEAD = 10;
/** Players get better quickly at first and then more slowly, so a forecast goes by no more than this many of the latest attempts. */
export const LATEST = 50;

/** Four out of five results of a bell curve are within this many standard deviations. */
const FOUR_IN_FIVE = 1.2816;

/** The line of best fit through all the figures, or only the `latest` few, by least squares. Attempts without a figure are left out. Null if there are fewer than two. */
export function lineOfBestFit(figures: readonly (number | null)[], latest = Infinity): Fit | null {
  const from = Math.max(0, figures.length - latest);
  const points = figures.flatMap((y, x) => (y == null || x < from ? [] : [{ x, y }]));
  const n = points.length;
  if (n < 2) return null;
  const middle = points.reduce((sum, p) => sum + p.x, 0) / n;
  const mean = points.reduce((sum, p) => sum + p.y, 0) / n;
  const width = points.reduce((sum, p) => sum + (p.x - middle) ** 2, 0);
  const slope = points.reduce((sum, p) => sum + (p.x - middle) * (p.y - mean), 0) / width;
  const at = (x: number) => mean + slope * (x - middle);
  const free = n - 2;
  const spread = free ? Math.sqrt(points.reduce((sum, p) => sum + (p.y - at(p.x)) ** 2, 0) / free) : 0;
  // With few results the spread itself is uncertain, which calls for a little more than the bell curve says.
  const reach = free ? FOUR_IN_FIVE + (FOUR_IN_FIVE ** 3 + FOUR_IN_FIVE) / (4 * free) : 0;
  return { from, at, slope, sure: free > 0 && Math.abs(slope) * Math.sqrt(width) > reach * spread, margin: (x) => reach * spread * Math.sqrt(1 + 1 / n + (x - middle) ** 2 / width) };
}

export interface Prediction {
  attempt: number;
  likely: number;
  low: number;
  high: number;
}

/** What to expect of the next attempts if things go on as they have so far. None until there is enough to go by. */
export function forecast(figures: readonly (number | null)[], most = Infinity): Prediction[] {
  const fit = lineOfBestFit(figures, LATEST);
  if (!fit || figures.filter((y) => y != null).length < FORECAST_FROM) return [];
  const within = (y: number) => Math.min(most, Math.max(0, y));
  return Array.from({ length: FORECAST_AHEAD }, (_, i) => {
    const attempt = figures.length + i;
    const [likely, margin] = [fit.at(attempt), fit.margin(attempt)];
    return { attempt, likely: within(likely), low: within(likely - margin), high: within(likely + margin) };
  });
}

const STEPS = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
const MOST_STEPS = 5;

/** The figures to print along an axis: round ones, evenly spaced, from below the lowest to above the highest. */
export function axis(figures: readonly number[], most = Infinity): number[] {
  const [lowest, highest] = [Math.min(...figures), Math.max(...figures)];
  const step = STEPS.find((s) => Math.ceil(highest / s) - Math.floor(lowest / s) <= MOST_STEPS) ?? STEPS.at(-1)!;
  let [from, to] = [Math.floor(lowest / step), Math.ceil(highest / step)];
  // Leave some room around figures that are all much the same.
  if (to - from < 2 && from > 0) from--;
  while (to - from < 2) to++;
  if (to * step > most) [from, to] = [Math.max(0, from - 1), most / step];
  return Array.from({ length: to - from + 1 }, (_, i) => (from + i) * step);
}
