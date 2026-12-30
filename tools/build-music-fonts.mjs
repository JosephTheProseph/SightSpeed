// Cuts the data that comes with each music font down to what the engraver reads: where stems join noteheads.
//
//   node tools/build-music-fonts.mjs
//
// The fonts themselves are used as they come from npm. Gonville comes without such data, so gonville.json was measured
// from its outlines.
import { readFileSync, writeFileSync } from 'node:fs';

const KEEP = ['fontName', 'fontVersion', 'engravingDefaults', 'glyphsWithAnchors'];

for (const font of ['leland', 'petaluma', 'sebastian']) {
  const all = JSON.parse(readFileSync(`node_modules/@vexflow-fonts/${font}/metadata.json`, 'utf8'));
  const kept = JSON.stringify(Object.fromEntries(KEEP.map((k) => [k, all[k]])));
  writeFileSync(`src/assets/music-fonts/${font}.json`, `${kept}\n`);
  console.log(font, kept.length);
}
