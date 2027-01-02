# SightSpeed

Piano sight-reading practice, taught the way touch typing is taught. Play it at
**[josephtheproseph.github.io/SightSpeed](https://josephtheproseph.github.io/SightSpeed/)**, in Chrome.

The first part is a **test in two modes**, each with a difficulty slider from beginner to virtuoso:

- **Speed** strings together random phrases of one to five notes from well-known classical pieces, much like the random
  words of a typing test. Everything is a crotchet, set in full bars with a key and a time signature, and what counts is
  notes per minute (NPM) and accuracy. Every other phrase has an interval in it that you often get wrong.
- **Read** puts up an excerpt from one of those pieces as it is printed, with its tempo and dynamics. You get marks for the
  right notes, at the marked speed, as loud or soft as it says. A message tells you when you are far off, and there is a
  metronome.

Play on any piano: a test starts by itself on your first note. The microphone follows you through the score, and each note
lights up as it is heard, green for right, red with the name of the note for wrong, grey for missed. After the last note
the next test is up at once, and your scores light up at the top: green if they beat your last attempt, red if they fell
short of it, and gold once they have gone up three times in a row.

The **Stats** page charts every test you have finished, forecasts the next ten, shows on a keyboard which keys are slow or
often wrong, and lists the intervals that go wrong most often. The weakest two are highlighted in the score.

Lessons, on a page of their own, come next.

## Run it

You need [Node](https://nodejs.org) 22.18 or later.

```sh
npm install
npm run dev      # then open the address it prints, in Chrome
npm test
npm run build    # writes the finished site to dist/
```

The microphone only works on `localhost` or over HTTPS. The sound is processed in the page and never leaves the computer.

The site is on GitHub Pages. Every change to the default branch is built, tested and put up by
`.github/workflows/pages.yml`, in a few minutes. Nothing goes up if a test fails. Whoever has the page open then sees a line
at the top that it has been updated (`src/ui/updates.ts`).

A browser keeps tests and settings for the address they were made at. The site used to be an artifact on claude.ai, so that
page links to this one with everything a player has there packed into the part of the address after the `#`
(`src/luggage.ts`), which is never sent to a server. This one asks before it adds the tests to those it has.

## Accounts

Nobody needs an account. Whoever signs in has their tests saved to [Firebase](https://firebase.google.com) as well, and finds
them again on any computer. The page always goes by the log in the browser, and `src/account/sync.ts` keeps the two the same,
so a lost connection does no harm. Settings stay in the browser. Signing out takes the tests off the computer, once the
account has them all. `public/privacy.html` tells players what is saved.

There is no sign-in as long as `CONFIG` in `src/account/config.ts` is `null`, and never on claude.ai. To set it up:

1. Make a project on <https://console.firebase.google.com>, on the free Spark plan and without Analytics.
2. Under Authentication, Sign-in method, switch on Google. Under Settings, Authorised domains, add the address of the site.
3. Under Firestore Database, make a database in `europe-west2` (London). It can't be moved later. Put
   `firebase/firestore.rules` under Rules. They keep players out of each other's tests.
4. Under Project settings, add a web app, and copy its `apiKey`, `authDomain`, `projectId` and `appId` to `CONFIG`. They are
   not secret. The address of the site also has to be in `SITES`.

For Microsoft accounts, register an app with Microsoft, enter its ID and secret in the Firebase console, and add
`'microsoft'` to `PROVIDERS`.

To try it without a project, run the emulators in one terminal and the page in another:

```sh
cd firebase && npx firebase-tools emulators:start --project demo-sightspeed    # needs a recent Java
npm run dev -- --mode emulator
```

## How it scores you

In both modes:

- The clock starts on your first note and stops on your last, so there is no count-in.
- **Accuracy** is right notes divided by right notes plus mistakes. A skipped note is a mistake, and so is an extra one.
  Playing D where E is printed is one mistake, not two.
- Only finished tests count. They are kept in the browser, and in the player's account if they have one, and compared with the last one in the same mode at the same
  level. The same score again neither adds to a streak nor ends it, but a second 100% counts as going up, since there is
  nothing above it.

In **Speed** mode:

- **NPM** is the number of right notes divided by the minutes between your first note and your last. A chord of three is
  three notes. Every test at a level has the same number of notes per beat, so the figures can be compared.
- Rests don't count. The microphone can't hear whether you kept one, so skipping it is no mistake, and keeping it costs no
  speed: where you go on after a rest later than you usually begin a phrase, up to a beat of that is put down to the rest.
- There is no going back. A note you have moved on from stays as it is.

In **Read** mode, the **total accuracy** is the plain average of three scores: accuracy as above, tempo and dynamics.

- **Tempo** compares how long each bar took with how long it should take. Within 5% is as good as on the dot. Half the
  speed is worth about half, and so is twice the speed.
- **Dynamics** compares the loudness of each passage of about eight notes with what is printed. What matters is the
  difference between loud and soft passages, because nobody knows how far the piano is from the microphone. Some keys also
  reach it louder than others, whoever plays, so what each key adds is worked out from the test itself and left out. A
  passage may be most of a step off, say halfway from *mf* to *f*, without losing anything, and is worth nothing at two
  steps.
- If you stumble you can go back as far as a bar and try again. The clock keeps running, but notes you put right count as
  right.
- Trills and grace notes are optional. They never count for or against you.

## While you play in Read mode

**Too fast!**, **Too slow!**, **Too loud!** or **Too quiet!** comes up in the bar at the top, so that there is something to
go by before the scores are in. This is rare on purpose:

- The tempo has to be 40% off, and the loudness nearly two steps, such as *p* played as *mf*, for two seconds running. The
  tempo goes by the last eight seconds without the longest stop in them, and the loudness by the last eight notes or so.
- If nothing changes, the same is said again after 20 seconds, then after 40, and so on. There are never two messages within
  eight seconds.
- In your first Read test nobody knows yet how loud you sound through the microphone. So only differences between the
  passages count then.

In 120 simulated Read tests, 30 players who followed the tempo and the dynamics got one message in all. All 30 at 60% of
the tempo were told that they were too slow, after 7 to 11 seconds, and most got two messages in a test. Of the 12 tests
that earned less than half marks for dynamics, 10 had a message about them, and of the 73 that earned over 85%, none.

The **metronome** starts to tick at the marked tempo as soon as you switch it on. From then on it ticks whenever the page is
listening, from the moment a score is up until you have finished. It doesn't wait for you or follow you.

The first beat of each bar has an **accent**, a higher and louder tick:

- Until you play, the accent shows how many beats there are in a bar. You may come in on any tick. Your first note puts the
  accent on the first beats of the score, after an upbeat as well.
- If you lose a beat later on, the ticks go on as they were. Once you have kept to them again for a bar, and for at least
  four beats, the accent moves to your first beats.
- It follows the time signature where that changes. In the 7 pieces with a single beat to the bar, every tick is a first beat.

In simulated players who keep time but stop about once in 20 beats, the accent was on the first beat of 90% of the bars as
they played them. If it only went by their first note, that would be 65%. For those who are 10% or more off the marked tempo
it stays regular, because moving it all the time would only confuse them.

The metronome ticks like two wooden sticks, at 2.05 kHz, and the accent is a major third higher, at 2.6 kHz. The microphone
hears that as well, and the note detection would take it for struck keys. So while the metronome is on, it leaves out the
pitches from 1.75 to 2.9 kHz and fills the gap with what sounds just below and above. The notes themselves are lower than
that, and enough of their overtones are left. In the 24 pieces that do go up there, the ticks move to 3.4 and 4.3 kHz and the
gap goes with them.

In 24 simulated tests with 4,173 notes, ticks as loud as the piano and accents half as loud again led to 26 wrong and 78
missed notes, where there were 27 and 87 without a metronome. In 12 of them it was also tried three times as loud: 13 wrong
and 26 missed instead of 17 and 20. An ordinary woodblock click, with nothing left out, led to 87 wrong notes in those 12.

The gap does make mistakes a little harder to hear. In 24 other tests, 236 of 348 wrong notes were named, instead of 251
without a metronome. A wider gap would leave room for a higher accent, but it isn't worth it: up to 3.65 kHz, 25 right notes
were taken for wrong ones instead of 3.

## Background noise

**Excessive background noise detected, play somewhere quieter for best results** pops up in the bar at the top, in both modes,
when there is so much noise that fewer than 85% of your notes would be marked right even if you played every one of them
right. It goes by the noise and not by your score, so mistakes alone never bring it up. It comes about 7 seconds into a
noise, so a cough or a door doesn't count, and goes about 6 seconds after it. If you close it, it stays away until there has
been a quiet minute.

Most noises sound at every pitch and strings only at some. So the quiet pitches around the keys of the piece say how loud the
room is, even while you play. How far your notes stand out from that says how many of them will be heard. Until the sound
check or a first test has told how loud your notes are, only a noise that would drown a loud piano counts.

Music and voices keep to certain pitches too, and do their harm by being taken for wrong notes. Those are much softer than
your notes around them, and when there are many, they bring up the message as well. Your own wrong notes are about as loud as
the right ones. A soft one beside the key you meant is taken for a slip of the finger.

What a noise costs was measured with simulated players who make no mistakes, in 1,059 tests with 14 kinds of noise:

- Voices in a restaurant and a vacuum cleaner leave 85% of the notes when they are about as loud as the piano is at the
  microphone. A washing machine has to be far louder, because it mostly rumbles below the notes.
- Piano music from a loudspeaker does the same when it is still 14 to 19 dB softer than your piano.

In 13 pieces that were not used to set the limits, the message came up like this:

| Notes that the noise left right | Tests with the message |
| --- | --- |
| Less than 70% | 58 of 61 |
| 70 to 85% | 20 of 37 |
| 85 to 95% | 46 of 135 |
| 95% or more | 18 of 196 |

In 144 tests without noise, most of them with mistakes or restarts and some in a hard, echoing room, it never came up. None
of this has been tried in a real room yet.

## What the Stats page shows

Everything on it comes from a log that stays in the browser.

- **Every score of every finished test**, for all levels together or one at a time. A faint line runs from each test to
  the next. The line of best fit, an ordinary least squares line, goes by the last 50 tests, because progress is quick at
  first and then slows down.
- **A forecast** of the next ten tests, once there are 20. It carries the line of best fit on. The shaded range is where
  four out of five tests should end up if things go on as they are. In simulated players whose progress slows down, 78 to
  80% of the next ten tests came out in the range once there were 100 tests or more. With a line through every test it was
  64 to 79%, and the forecast was 5 to 10 notes per minute too high. With 30 to 60 tests it is still a little too hopeful,
  at 70 to 74%.
- **How much each key slows you down**, in your last 30 tests in both modes. The time from one beat to the next is compared
  with your usual one in the same test, and with other beats of the same kind, since the first note of a phrase and the
  notes of a chord take everyone longer. In Read mode, what counts is how late a note comes for the pace you are keeping,
  so a long note is no slower than a short one. A key that was missed or played wrong costs a whole beat. Each key starts
  out with ten uneventful notes, so that one slip on a rare one doesn't put it at the top.
- **How often each key is right**, on the same keyboard. A key counts once it has come up ten times.
- **The ten least accurate intervals** of either kind, over all tests in both modes. *Melodic* ones go from one note to the
  next in the same hand and voice. In a chord that is the top note for the right hand and the bottom one for the left, and
  a rest of more than a crotchet breaks it off. *Harmonic* ones are between neighbouring notes that one hand strikes
  together. Both are named as they are spelled, so an augmented 2nd is not a minor 3rd.

Both lines and the forecast can be switched off.

The three slowest keys are named once there are five tests. In simulated players who take half a beat longer over three
keys, this many of the keys it names are among those three:

| | after 5 tests | 10 tests | 20 tests | 30 tests |
| --- | --- | --- | --- | --- |
| Speed mode | 67% | 84% | 96% | 99% |
| Read mode | 86% | 93% | 97% | 98% |
| Both in turn | 73% | 90% | 98% | 99% |

An interval says something only if the hand was in the right place. So a melodic one counts if its first note was right, and
a harmonic one if at least one of its two notes was. It is right if both were. It is listed once it has come up ten times
and gone wrong at least once. The first one of each list is highlighted in the score in both modes, until it has been
played. If it starts on a note that is tied on, the highlight starts at the last of the tied notes. The highlights can be
switched off.

A second program that reads the pieces in another way, with the names from [music21](https://www.music21.org), finds the
same 51,844 intervals in all the excerpts and 200 Speed tests, under the same names. In 235 simulated takes with known
mistakes, the microphone has 0.5% of the melodic intervals that were played right down as wrong, and 1.5% of the harmonic
ones. The accuracy shown comes within 2 points of the truth for every melodic interval that came up 60 times or more, and is
3 points too high on average for harmonic ones, because a skipped note in a chord isn't always noticed. For octaves it is 9.

"Delete" deletes the scores, the streaks, what is known about keys and intervals, and which pieces came up. It asks first,
and it leaves the settings alone.

## How it works

| Step | Where |
| --- | --- |
| Microphone, with speech clean-up switched off | `src/audio/microphone.ts` |
| Resampling, which also corrects for a piano that is flat or sharp | `src/audio/resampler.ts`, `pitch.ts` |
| A neural network that says which keys were just struck, 31 times a second | `src/audio/onset-model.ts` |
| How far the sound of each key just jumped, which tells a new note from one still ringing | `src/audio/attack.ts` |
| How loud each key was struck | `src/audio/strength.ts` |
| How loud the room is between the notes, and when that is too much | `src/audio/background.ts`, `src/core/noise.ts` |
| Following the player through the score at any speed | `src/core/follower.ts` |
| Deciding which notes were right, missed or wrong | `src/core/marking.ts` |
| One attempt from first note to result, including when it starts and ends | `src/core/take.ts` |
| Comparing it with the marked tempo and dynamics | `src/core/expression.ts` |
| Saying during a test when either is far off | `src/core/coach.ts` |
| The metronome, and where its first beats are | `src/audio/metronome.ts`, `src/core/downbeats.ts` |
| The scores of each mode, and streaks | `src/core/scores.ts` |
| Making up a test for Speed mode | `src/core/speed-test.ts` |
| Cutting phrases from the pieces, and setting them in bars | `src/core/phrases.ts`, `bars.ts` |
| Leaving rests out of the speed | `src/core/rests.ts` |
| Choosing the next piece for Read mode | `src/core/order.ts` |
| What is up next, in either mode | `src/stand.ts` |
| The line of best fit and the forecast | `src/core/progress.ts` |
| Which keys slow a player down or go wrong | `src/core/slow-keys.ts` |
| Which intervals go wrong | `src/core/intervals.ts` |
| What the browser remembers | `src/store.ts` |
| Signing in, and keeping a player's tests in their account | `src/account` |
| Taking it along to another address | `src/luggage.ts`, `src/ui/moving.ts` |
| Noticing that a newer version has gone up | `src/ui/updates.ts` |
| The pages, the printed score and its house styles | `src/ui`, `src/main.ts` |

Everything in `src/core` is free of browser code and takes a plain list of heard notes, so a MIDI keyboard or a phone app
can use it as it is.

### How well it hears

| | Simulated | Real pianos |
| --- | --- | --- |
| Right notes marked right | 99.6% (37,984 of 38,130) | 97.1% (674 of 694) |
| Skipped notes noticed | 89% (4,248 of 4,798) | 6 of 6 |
| Wrong notes named | 69% (2,199 of 3,185) | none were played |
| False alarms | 0.1 per 100 notes | none in 694 notes |

*Simulated* is every excerpt played once with random mistakes on recorded grand piano notes, through an imitation of a
laptop microphone in a room. It gets harder with the level: 96% of skipped notes are noticed at level 1 and 83% at level
10. *Real pianos* is three professional recordings: Bach's Prelude in C (176 of 176 notes) and, from the
[Saarland Music Data](https://zenodo.org/records/13753319), which logs every key pressed, Chopin's Prelude in E minor (296
of 302, played very softly) and his Fantaisie-Impromptu (202 of 216, at over 1,000 NPM). They were recorded with good
microphones. A laptop in a room will do worse: with that imitated, the two Chopin pieces drop to between 91% and 94%.

A wrong note that isn't named still shows up, because the note it replaced is marked as missed.

The six lowest keys, A0 to D1, are more than a laptop's microphone can hear. It catches only their overtones, which hide
among those of the notes above. In simulated takes half of those that were played went down as missed. So one of them counts
as played if anything else in its chord was heard, unless the key beside it was heard instead, or the nearest notes that are
up to an octave higher were missed both before and after it. That way a silent left hand still shows, but a single low note
that is skipped goes unnoticed. They are 54 of the 43,418 notes, in ten of the pieces.

The marker should never move on by itself. In 168 simulated passages where the player stops, holds the last notes and
makes a noise, it did so 16 times. It recognised the first note of every take, usually within a tenth of a second. It never
goes back by more than a bar in Read mode, and not at all in Speed mode, not even to begin again: whatever is played, it
stays where it is or moves on. `npm test` checks both with 150 players who hit wrong keys, jump about and stop at random.

In 40 simulated Speed tests, 99.6% of right notes were marked right, and all ended by themselves, mostly 0.6 seconds after
the last note.

In 192 simulated Read tests, whose players got more or fewer notes right, kept the tempo more or less and made more or less
of the dynamics, the scores were compared with what the same rules make of the keys that were really struck. Nine in ten
came within 2 points for the notes, 0.2 for the tempo, 5 for the dynamics and 2 for the total. In pieces with at least three
steps between soft and loud, players who followed the dynamics got 99% for them (94 to 100), those who made half the
difference 91%, those who played everything alike 69% and those who had loud and soft the wrong way round 22%.

The two recordings of Chopin came to 97% for tempo. With a laptop in a room imitated, the dynamics came to 92% for the
Prelude and 73% for the Fantaisie-Impromptu. How hard the keys were struck, which the piano logged, makes it 87% and 82%.

## House styles

The score can be engraved in eight styles, listed in `src/ui/styles.ts`. Modern is the default. Each is a music font with
its own line weights and spacing. Two of the fonts come with the engraver. The others are handed to it as the page runs,
together with their measurements, which are in `src/assets/music-fonts` and made by `node tools/build-music-fonts.mjs`.
The note in a metronome mark comes from a small font of its own in every style, made by `tools/build_metronome_font.py`,
because music fonts draw it for the size of the staff and Gonville has none.

## Speed tests

Speed mode cuts its phrases from the pieces of a level and sets them in full bars, in `src/core/speed-test.ts`:

- Levels 1 to 3 are in 3/4 or 4/4. From level 4 up there is also 2/2, 5/4 and 6/4, and halfway through a test the time or
  the key changes, or from level 7 up maybe both.
- About one bar in three is a beat short, and a crotchet rest at the end makes up for it. While one hand plays alone, the
  other has rests for the bar or half of it, but never for long.
- Every key that enough pieces are close to comes up as often as any other, so that most tests have a key signature to
  read. From level 4 up they all do, because a test that opens in C goes on to another key. Nearly all pieces at level 1
  are in C. There, phrases are moved to G and F as well.
- A test takes 28 beats at level 1 and four more with each level, not counting the rests. The number of notes per beat goes
  up from 1.2 to 1.8.
- Every other phrase is there to practise an interval that you get wrong. That goes for the three melodic and the three
  harmonic ones that need it most by your last 30 tests in both modes, as far as the pieces of the level have them. A test
  brings up each of them at most twice for that. Every interval starts out with ten right ones, so that one slip on a rare
  one counts for little. In simulated players who miss five intervals 35% of the time and all others 4%, those five came up
  1.5 to 2.5 times as often as by chance, and the accuracy was 2 to 4 points lower.

## Excerpts

There are 235, with at least 20 to each of the ten levels. Some are different passages of the same piece. The levels are
an estimate and have not been checked by a teacher. `scores` holds the MusicXML files they come from. `src/excerpts`, and
the material for Speed mode in `src/phrases`, are built from it in about two minutes:

```sh
node tools/build-excerpts.mjs scores
```

`tools/excerpts.json` lists the title and level of each, and which bars to take from which file. It can also stop part
of the way through a bar (`lastBeats`), supply a missing time signature (`time`) and correct slips in a transcription
(`fix`).

It says which tempo and dynamics to print as well, such as `"tempo": "Andante q=88"` and `"dynamics": "1 p; 5 < 7; 7 f"`.
Few of the files have both, so they were all set by hand. They go by the marks in the file where it has any. The rest,
and most metronome numbers, are a sensible reading of the music and not the composer's own. Fingering, pedalling, pauses
and other text are left out, because the test takes no notice of them. `npm test` checks that each excerpt asks for
exactly the notes that a reader sees on the page, going by the clefs as they are drawn there.

The composers all died before 1956 and the pieces all came out before 1931, so the music itself is free to use. Each file
is marked as public domain by the person who uploaded it. For the simplified arrangements in the lower levels, that rests
on their word that the arrangement is their own. One uploader's turned out to be copied from method books that are still
in copyright, so none of theirs are here. The tags of another file named a pianist of the last century who had arranged the
piece, so Grieg's own piano version took its place. Look at a file's tags and credits, not only at its licence.

## Credits

| What | From | Licence |
| --- | --- | --- |
| Scores | [PDMX](https://zenodo.org/records/15571083), a collection of public domain MusicXML | Each score is public domain. The collection is CC BY 4.0. |
| Note detection | [Onsets and Frames](https://magenta.tensorflow.org/onsets-frames) by Google Magenta, reduced by `tools/export_model.py` | The code is Apache 2.0. Google states no separate licence for the trained weights, and the recordings it was trained on ([MAESTRO](https://magenta.tensorflow.org/datasets/maestro)) are for non-commercial use. Settle this before charging for the app. |
| Engraving | [Verovio](https://www.verovio.org) | LGPL 3.0 |
| Running the network | [TensorFlow.js](https://www.tensorflow.org/js) | Apache 2.0 |
| Accounts | [Firebase](https://github.com/firebase/firebase-js-sdk) | Apache 2.0 |
| Type | [Besley](https://github.com/indestructible-type/Besley) and [Libre Franklin](https://github.com/impallari/Libre-Franklin) | SIL Open Font License 1.1 |
| Music fonts | [Leland](https://github.com/MuseScoreFonts/Leland), [Petaluma](https://github.com/steinbergmedia/petaluma), [Sebastian](https://github.com/fkretlow/sebastian), and Leipzig and Bravura, which come with Verovio | SIL Open Font License 1.1 |
| | [Gonville](https://www.chiark.greenend.org.uk/~sgtatham/gonville/) by Simon Tatham | No restrictions |
| Sound in `tests/fixtures` | Made from [Salamander Grand Piano](https://sfzinstruments.github.io/pianos/salamander) by Alexander Holm | CC BY 3.0 |

The notices that have to travel with the finished page are in `public/licences.txt`, with the licences in full. The page links
to them below the score.
