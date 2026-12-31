import type { VerovioOptions } from 'verovio';
import gonville from '@vexflow-fonts/gonville/gonville.woff2?url';
import leland from '@vexflow-fonts/leland/leland.woff2?url';
import petaluma from '@vexflow-fonts/petaluma/petaluma.woff2?url';
import sebastian from '@vexflow-fonts/sebastian/sebastian.woff2?url';

export interface ScoreStyle {
  id: string;
  name: string;
  /** What sets it apart, in a few words. */
  about: string;
  /** Line weights are in units of half the space between two staff lines. */
  options: VerovioOptions;
  /** Fetches its music font, if the engraver doesn't come with it. */
  font?: () => Promise<{ data: ArrayBuffer; metadata: object }>;
  /** How much bigger than the size the player has chosen. */
  size?: number;
  /** Size of the time signature's digits, for a font that draws them taller than half the staff. */
  digits?: number;
  /** How much further to the right to print the dot of a long rest, for a font that draws those wide. */
  restDots?: number;
}

const font = (url: string, metadata: () => Promise<{ default: object }>) => async () => {
  const [response, about] = await Promise.all([fetch(url), metadata()]);
  if (!response.ok) throw new Error('This style could not be downloaded.');
  return { data: await response.arrayBuffer(), metadata: about.default };
};

/** The first one is the default. Colours for paper and ink are in style.css, under the style's id. */
export const STYLES: readonly ScoreStyle[] = [
  {
    id: 'modern',
    name: 'Modern',
    about: 'Firm lines and bold signs',
    options: { font: 'Bravura', staffLineWidth: 0.26, stemWidth: 0.24, barLineWidth: 0.32, ledgerLineThickness: 0.32, ledgerLineExtension: 0.8, slurMidpointThickness: 0.5 },
  },
  {
    id: 'urtext',
    name: 'Urtext',
    about: 'Slim lines, like a scholarly edition',
    options: { font: 'Leipzig' },
  },
  {
    id: 'concert',
    name: 'Concert',
    about: 'Round, heavy noteheads',
    options: { font: 'Leland', staffLineWidth: 0.2, stemWidth: 0.2, barLineWidth: 0.36, ledgerLineThickness: 0.32, ledgerLineExtension: 0.7, slurEndpointThickness: 0.08, slurMidpointThickness: 0.42 },
    font: font(leland, () => import('../assets/music-fonts/leland.json')),
  },
  {
    id: 'airy',
    name: 'Airy',
    about: 'Hairlines, with room between the notes',
    options: { font: 'Gonville', staffLineWidth: 0.12, stemWidth: 0.15, barLineWidth: 0.2, ledgerLineThickness: 0.2, spacingLinear: 0.3, spacingNonLinear: 0.6, slurMidpointThickness: 0.45, slurEndpointThickness: 0.06 },
    font: font(gonville, () => import('../assets/music-fonts/gonville.json')),
  },
  {
    id: 'vintage',
    name: 'Vintage',
    about: 'An old, closely set album on cream paper',
    options: { font: 'Sebastian', staffLineWidth: 0.2, stemWidth: 0.26, barLineWidth: 0.32, ledgerLineThickness: 0.34, ledgerLineExtension: 0.8, slurMidpointThickness: 0.75, spacingLinear: 0.22 },
    font: font(sebastian, () => import('../assets/music-fonts/sebastian.json')),
  },
  {
    id: 'handwritten',
    name: 'Handwritten',
    about: 'Pen and ink, like a jazz fake book',
    options: { font: 'Petaluma', staffLineWidth: 0.24, stemWidth: 0.28, barLineWidth: 0.34, ledgerLineThickness: 0.32, ledgerLineExtension: 0.8, slurMidpointThickness: 0.5 },
    font: font(petaluma, () => import('../assets/music-fonts/petaluma.json')),
    digits: 0.66,
    restDots: 150,
  },
  {
    id: 'large',
    name: 'Large print',
    about: 'Big and heavy, to read from further away',
    options: { font: 'Bravura', staffLineWidth: 0.3, stemWidth: 0.36, barLineWidth: 0.5, ledgerLineThickness: 0.5, ledgerLineExtension: 0.9, spacingLinear: 0.3, spacingNonLinear: 0.6 },
    size: 1.3,
  },
  {
    id: 'pocket',
    name: 'Pocket score',
    about: 'Small and tight, with more bars on a line',
    options: { font: 'Leipzig', staffLineWidth: 0.18, stemWidth: 0.22, spacingLinear: 0.18, spacingNonLinear: 0.55, measureMinWidth: 8 },
    size: 0.75,
  },
];

export const styleCalled = (id: string): ScoreStyle => STYLES.find((s) => s.id === id) ?? STYLES[0]!;

/** A few notes that show what a style looks like. */
export const SAMPLE = `<mei xmlns="http://www.music-encoding.org/ns/mei"><music><body><mdiv><score>
<scoreDef><staffGrp><staffDef n="1" lines="5"><clef shape="G" line="2"/><keySig sig="1f"/><meterSig count="3" unit="4"/></staffDef></staffGrp></scoreDef>
<section><measure n="1"><staff n="1"><layer n="1"><note xml:id="a" dur="4" oct="4" pname="a"/><beam><note dur="8" oct="5" pname="c"/><note dur="8" oct="4" pname="b"><accid accid="n"/></note><note dur="8" oct="5" pname="d"/><note xml:id="b" dur="8" oct="5" pname="f"/></beam></layer></staff><slur startid="#a" endid="#b" curvedir="above"/></measure>
<measure n="2" right="end"><staff n="1"><layer n="1"><chord dur="2"><note oct="4" pname="f"/><note oct="4" pname="a"/><note oct="5" pname="c"/></chord><rest dur="4"/></layer></staff></measure></section>
</score></mdiv></body></music></mei>`;
