"""Cuts the notes of metronome marks out of the music font Bravura and makes a small text font of them.

    pip install fonttools brotli
    python tools/build_metronome_font.py bravura.woff2

Music fonts draw these notes for the size of the staff, each in its own way, and Gonville has none. Here they are as large
as looks right at the size of the words around them, and they stand on the same line. The licence of Bravura does not allow
an altered copy to go by the same name.
"""
import sys

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

OUT = 'src/assets/music-fonts/metronome.woff2'
# Whole, half, quarter, eighth and sixteenth note, and the dot.
DOT = 0xECB7
NOTES = [0xECA2, 0xECA3, 0xECA5, 0xECA7, 0xECA9, DOT]
# Height of a quarter note in ems. The digits of a text font are about 0.68 high.
HEIGHT = 0.92
# How far a note reaches below the line, as round letters do.
OVERSHOOT = 0.015
# Room between a note and its dot.
GAP = 0.07

source = TTFont(sys.argv[1])
em, glyphs, names = source['head'].unitsPerEm, source.getGlyphSet(), source.getBestCmap()


def bounds(code):
    pen = BoundsPen(glyphs)
    glyphs[names[code]].draw(pen)
    return pen.bounds


low, high = bounds(0xECA5)[1], bounds(0xECA5)[3]
scale = HEIGHT * em / (high - low)
rise = -OVERSHOOT * em - low * scale

shapes, widths, cmap = {}, {'.notdef': (em // 2, 0)}, {}
empty = T2CharStringPen(em // 2, glyphs)
shapes['.notdef'] = empty.getCharString()
for code in NOTES:
    name = f'uni{code:04X}'
    left = GAP * em if code == DOT else 0
    width = round(left + glyphs[names[code]].width * scale)
    pen = T2CharStringPen(width, glyphs)
    glyphs[names[code]].draw(TransformPen(pen, (scale, 0, 0, scale, left, rise)))
    shapes[name] = pen.getCharString()
    widths[name] = (width, round(left + bounds(code)[0] * scale))
    cmap[code] = name

font = FontBuilder(em, isTTF=False)
font.setupGlyphOrder(list(shapes))
font.setupCharacterMap(cmap)
font.setupCFF('SightSpeedMetronome', {}, shapes, {})
font.setupHorizontalMetrics(widths)
font.setupHorizontalHeader(ascent=round(0.9 * em), descent=-round(0.22 * em))
font.setupNameTable({
    'copyright': str(source['name'].getDebugName(0)).splitlines()[0],
    'familyName': 'SightSpeed Metronome',
    'styleName': 'Regular',
    'description': 'Metronome notes from Bravura, resized',
    'licenseDescription': 'SIL Open Font License, Version 1.1',
    'licenseInfoURL': 'https://openfontlicense.org',
})
font.setupOS2(sTypoAscender=round(0.9 * em), sTypoDescender=-round(0.22 * em), usWinAscent=round(0.9 * em), usWinDescent=round(0.22 * em))
font.setupPost()
font.font.flavor = 'woff2'
font.save(OUT)
print(OUT, {f'{c:04X}': [round(x / em, 2) for x in bounds(c)] for c in NOTES}, 'scale', round(scale, 3))
