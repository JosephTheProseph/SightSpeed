# SightSpeed

Piano sight-reading practice, taught the way touch typing is taught.

The first part is a **speed test**. Pick a difficulty on the slider and you get an excerpt from a well-known classical
piece. Play it on any piano. The microphone follows you through the score, marks every note, and gives you your speed in
notes per minute (NPM) and your accuracy.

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
- Only finished excerpts go into your past scores, which are kept in the browser.

## How it works

| Step | Where |
| --- | --- |
| Microphone, with speech clean-up switched off | `src/audio/microphone.ts` |
| Resampling, which also corrects for a piano that is flat or sharp | `src/audio/resampler.ts`, `pitch.ts` |
| A neural network that says which keys were just struck, 31 times a second | `src/audio/onset-model.ts` |
| Following the player through the score at any speed | `src/core/follower.ts` |
| Deciding which notes were right, missed or wrong | `src/core/marking.ts` |
| The page and the printed score | `src/ui`, `src/main.ts` |

Everything in `src/core` is free of browser code and takes a plain list of heard notes, so a MIDI keyboard or a phone app
can use it as it is.

### How well it hears

Measured on 72 simulated performances of nine pieces: recorded grand piano notes, played back through an imitation of a
laptop microphone in a room. **It has not been measured on a real piano yet.**

| | |
| --- | --- |
| Right notes marked right | 99.1% |
| Skipped notes noticed | 526 of 591 |
| Wrong notes named | 306 of 405 |
| False alarms | 0.2 per 100 notes |

## Excerpts

The scores in `src/excerpts` are built from public domain MusicXML files:

```sh
node tools/build-excerpts.mjs <folder of scores>
```

`tools/excerpts.json` lists which bars to take from which file, and the level of each. Dynamics, fingering, pedalling and
text are stripped, so that a test shows notes, rhythm, slurs and articulation only.

## Credits

| What | From | Licence |
| --- | --- | --- |
| Scores | [PDMX](https://zenodo.org/records/15571083), a collection of public domain MusicXML | Each score is public domain. The collection is CC BY 4.0. |
| Note detection | [Onsets and Frames](https://magenta.tensorflow.org/onsets-frames) by Google Magenta, reduced by `tools/export_model.py` | The code is Apache 2.0. Google states no separate licence for the trained weights, and the recordings it was trained on ([MAESTRO](https://magenta.tensorflow.org/datasets/maestro)) are for non-commercial use. Settle this before charging for the app. |
| Engraving | [Verovio](https://www.verovio.org) | LGPL 3.0 |
| Running the network | [TensorFlow.js](https://www.tensorflow.org/js) | Apache 2.0 |
| Type | [Besley](https://github.com/indestructible-type/Besley) and [Libre Franklin](https://github.com/impallari/Libre-Franklin) | SIL Open Font License 1.1 |
| Sound in `tests/fixtures` | Made from [Salamander Grand Piano](https://sfzinstruments.github.io/pianos/salamander) by Alexander Holm | CC BY 3.0 |
