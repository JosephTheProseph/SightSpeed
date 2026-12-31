import type { VerovioOptions } from 'verovio';
import type { VerovioToolkit } from 'verovio/esm';
import type { ScoreStyle } from './styles.ts';

/** Height of a printed staff in pixels at scale 100. */
export const STAFF_AT_FULL_SCALE = 72;

/** Used for every score. A style changes only how the music looks, never what is printed. */
const ALWAYS: VerovioOptions = {
  pageHeight: 60000,
  adjustPageHeight: true,
  breaks: 'auto',
  header: 'none',
  footer: 'none',
  svgViewBox: false,
  svgAdditionalAttribute: ['note@pname'],
  // Only metronome marks need music in the middle of text, and they have a font of their own. See withMetronome.
  smuflTextFont: 'none',
};

let engraver: Promise<VerovioToolkit> | null = null;
const fonts = new Map<string, Promise<void>>();

/** Verovio is most of the download, so it is only fetched once the page is up. */
function loadEngraver(): Promise<VerovioToolkit> {
  engraver ??= Promise.all([import('verovio/wasm'), import('verovio/esm')]).then(async ([wasm, esm]) => {
    const module = await wasm.default();
    // Errors only. It warns about every tightly packed line. (The package has a function for this but no type for it.)
    module.cwrap('enableLog', null, ['number'])(1);
    return new esm.VerovioToolkit(module);
  });
  return engraver;
}

async function loadFont(toolkit: VerovioToolkit, style: ScoreStyle): Promise<void> {
  if (!style.font) return;
  const { font } = style;
  if (!fonts.has(style.id)) fonts.set(style.id, font().then(({ data, metadata }) => void toolkit.registerMusicFont(data, metadata)));
  try {
    await fonts.get(style.id);
  } catch (e) {
    fonts.delete(style.id);
    throw e;
  }
}

export interface Layout {
  /** Staff height and page width in pixels. */
  staff: number;
  width: number;
  options?: VerovioOptions;
}

/**
 * Draws a score as SVG text, or returns null if it is no longer wanted by the time everything it needs has arrived.
 * Nothing else can change the engraver's settings while it draws, so any number of calls may wait at once.
 */
export async function engrave(mei: string, style: ScoreStyle, { staff, width, options }: Layout, wanted: () => boolean = () => true): Promise<string | null> {
  const toolkit = await loadEngraver();
  await loadFont(toolkit, style);
  if (!wanted()) return null;
  const scale = (staff / STAFF_AT_FULL_SCALE) * 100;
  toolkit.resetOptions();
  toolkit.setOptions({ ...ALWAYS, scale, pageWidth: Math.max(600, Math.round((width * 100) / scale)), ...style.options, ...options });
  if (!toolkit.loadData(mei)) throw new Error('This score could not be drawn.');
  return fitted(withMetronome(toolkit.renderToSVG(1)), style);
}

/**
 * Takes the note in a metronome mark from a font made for that, at the size of the words next to it. Music fonts draw it
 * for the size of the staff, and not all of them have it.
 */
function withMetronome(svg: string): string {
  return svg.replace(/(class="tempo">.*?<tspan font-size=")(\d+px)(".*?<tspan font-family=")[^"]+(" font-size=")\d+px/gs, '$1$2$3SightSpeed Metronome$4$2');
}

/** Makes up for what a music font draws at another size than the engraver expects. */
function fitted(svg: string, { digits, restDots }: ScoreStyle): string {
  const sized = digits ? resizeDigits(svg, digits) : svg;
  return restDots ? moveRestDots(sized, restDots) : sized;
}

/** Moves the dot of a semibreve or minim rest (U+E4E3 and U+E4E4) further to the right. */
function moveRestDots(svg: string, by: number): string {
  return svg.replace(/(#E4E[34]-[^<]*(?:<\/use>)?\s*<g [^>]*class="dots">\s*<ellipse cx=")(\d+)/g, (_, rest: string, x: string) => `${rest}${Number(x) + by}`);
}

/** Draws the digits of time signatures (U+E080 to U+E089 in every music font) at another size, around their middle. */
function resizeDigits(svg: string, share: number): string {
  return svg.replace(/class="meterSig">.*?<\/g>/gs, (signature) => {
    const left = Math.min(...[...signature.matchAll(/translate\((\d+)/g)].map((m) => Number(m[1])));
    return signature.replace(/(#E08\d-\S+ transform="translate\()(\d+)(, \d+\) scale\()([\d.]+), [\d.]+/g, (_, use: string, x: string, y: string, size: string) => {
      const scale = Number(size) * share;
      return `${use}${left + (Number(x) - left) * share}${y}${scale}, ${scale}`;
    });
  });
}
