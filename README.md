# SightSpeed

Piano sight-reading practice, taught the way touch typing is taught.

The first part is a **speed test**. Pick a difficulty on the slider and you get an excerpt from a well-known classical
piece. Play it on any piano: the test starts by itself on your first note. The microphone follows you through the score,
and each note lights up as it is heard, green for right, red with the name of the note for wrong, grey for missed. At the
end you get your speed in notes per minute (NPM) and your accuracy, and ten seconds later the next piece is up.

## Run it

You need [Node](https://nodejs.org) 22.18 or later.

```sh
npm install
npm run dev      # then open the address it prints, in Chrome
npm test
npm run build    # writes the finished site to dist/
```

The microphone only works on `localhost` or over HTTPS. The sound is processed in the page and never leaves the computer.

## How it scores you

- The clock starts on your first note and stops on your last, so there is no count-in and no set tempo.
- **NPM** is the number of right notes divided by the minutes between those two notes. A chord of three is three notes.
- **Accuracy** is right notes divided by right notes plus mistakes. A skipped note is a mistake, and so is an extra one.
  Playing D where E is printed is one mistake, not two.
- Trills and grace notes are optional. They never count for or against you.
- If you stumble you can go back and try the passage again. The clock keeps running, but notes you put right count as
  right. Going back to the very first note starts the test afresh.
- Only finished excerpts go into your past scores, which are kept in the browser.

## How it works

| Step | Where |
| --- | --- |
| Microphone, with speech clean-up switched off | `src/audio/microphone.ts` |
| Resampling, which also corrects for a piano that is flat or sharp | `src/audio/resampler.ts`, `pitch.ts` |
| A neural network that says which keys were just struck, 31 times a second | `src/audio/onset-model.ts` |
| How far the sound of each key just jumped, which tells a new note from one still ringing | `src/audio/attack.ts` |
| Following the player through the score at any speed | `src/core/follower.ts` |
| Deciding which notes were right, missed or wrong | `src/core/marking.ts` |
| One attempt from first note to result, including when it starts and ends | `src/core/take.ts` |
| Choosing the next piece | `src/core/order.ts` |
| The page, the printed score and its house styles | `src/ui`, `src/main.ts` |

Everything in `src/core` is free of browser code and takes a plain list of heard notes, so a MIDI keyboard or a phone app
can use it as it is.

### How well it hears

| | Simulated | Real pianos |
| --- | --- | --- |
| Right notes marked right | 99.6% (38,030 of 38,181) | 97.1% (674 of 694) |
| Skipped notes noticed | 88% (4,258 of 4,815) | 6 of 6 |
| Wrong notes named | 69% (2,199 of 3,188) | none were played |
| False alarms | 0.1 per 100 notes | none in 694 notes |

*Simulated* is every excerpt played once with random mistakes on recorded grand piano notes, through an imitation of a
laptop microphone in a room. It gets harder with the level: 96% of skipped notes are noticed at level 1 and 83% at level
10. *Real pianos* is three professional recordings: Bach's Prelude in C (176 of 176 notes) and, from the
[Saarland Music Data](https://zenodo.org/records/13753319), which logs every key pressed, Chopin's Prelude in E minor (296
of 302, played very softly) and his Fantaisie-Impromptu (202 of 216, at over 1,000 NPM). They were recorded with good
microphones. A laptop in a room will do worse: with that imitated, the two Chopin pieces drop to between 91% and 94%.

A wrong note that isn't named still shows up, because the note it replaced is marked as missed.

The marker should never move on by itself. In 168 simulated passages where the player stops, holds the last notes and
makes a noise, it did so 16 times. It recognised the first note of every take, usually within a tenth of a second.

## House styles

The score can be engraved in eight styles, listed in `src/ui/styles.ts`. Each is a music font with its own line weights
and spacing. Two of the fonts come with the engraver. The others are handed to it as the page runs, together with their
measurements, which are in `src/assets/music-fonts` and made by `node tools/build-music-fonts.mjs`.

## Excerpts

There are 235, with at least 20 to each of the ten levels. Some are different passages of the same piece. The levels are
an estimate and have not been checked by a teacher. `scores` holds the MusicXML files they come from, and `src/excerpts`
is built from it in about two minutes:

```sh
node tools/build-excerpts.mjs scores
```

`tools/excerpts.json` lists the title and level of each, and which bars to take from which file. It can also stop part
of the way through a bar (`lastBeats`), supply a missing time signature (`time`) and correct slips in a transcription
(`fix`). Dynamics, fingering, pedalling, pauses and text are always left out, so that a test shows notes, rhythm, slurs
and articulation only. `npm test` checks that each excerpt asks for exactly the notes that a reader sees on the page.

The composers all died before 1956 and the pieces all came out before 1931, so the music itself is free to use. Each file
is marked as public domain by the person who uploaded it. For the simplified arrangements in the lower levels, that rests
on their word that the arrangement is their own. One uploader's turned out to be copied from method books that are still
in copyright, so none of theirs are here.

## Credits

| What | From | Licence |
| --- | --- | --- |
| Scores | [PDMX](https://zenodo.org/records/15571083), a collection of public domain MusicXML | Each score is public domain. The collection is CC BY 4.0. |
| Note detection | [Onsets and Frames](https://magenta.tensorflow.org/onsets-frames) by Google Magenta, reduced by `tools/export_model.py` | The code is Apache 2.0. Google states no separate licence for the trained weights, and the recordings it was trained on ([MAESTRO](https://magenta.tensorflow.org/datasets/maestro)) are for non-commercial use. Settle this before charging for the app. |
| Engraving | [Verovio](https://www.verovio.org) | LGPL 3.0 |
| Running the network | [TensorFlow.js](https://www.tensorflow.org/js) | Apache 2.0 |
| Type | [Besley](https://github.com/indestructible-type/Besley) and [Libre Franklin](https://github.com/impallari/Libre-Franklin) | SIL Open Font License 1.1 |
| Music fonts | [Leland](https://github.com/MuseScoreFonts/Leland), [Petaluma](https://github.com/steinbergmedia/petaluma), [Sebastian](https://github.com/fkretlow/sebastian), and Leipzig and Bravura, which come with Verovio | SIL Open Font License 1.1 |
| | [Gonville](https://www.chiark.greenend.org.uk/~sgtatham/gonville/) by Simon Tatham | No restrictions |
| Sound in `tests/fixtures` | Made from [Salamander Grand Piano](https://sfzinstruments.github.io/pianos/salamander) by Alexander Holm | CC BY 3.0 |

The notices that have to travel with the finished page are in `public/licences.txt`.
