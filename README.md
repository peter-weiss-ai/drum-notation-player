# Drum notation player

A static web page that turns drum exercises written in a small text notation into SVG sheet music and plays them in the browser.

[![tests](https://github.com/peter-weiss-ai/drum-notation-player/actions/workflows/tests.yml/badge.svg)](https://github.com/peter-weiss-ai/drum-notation-player/actions/workflows/tests.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![Node 22 | 24](https://img.shields.io/badge/node-22%20%7C%2024-339933.svg)](.github/workflows/tests.yml)

![The player: the transport bar above three accent exercises, with the tuplet numbers moved clear of the accent marks](docs/player.png)

## What it does

- Reads exercises written as text, such as `R> L R R / L> R L L / R:t1 L:t1 R:ft L:ft / hh+sn hh+bd` (one bar of 4/4), and draws them on a five-line percussion staff: beams, 8th and 16th-note triplets, sextuplets, 32nds, rests, accents, ghost notes, flams, drags, buzz strokes, sticking and counts.
- Plays them with Web Audio. Snare, toms and hi-hat are CC0 recordings at several stroke strengths, with two takes per level on the snare and toms, picked at random for each stroke; kick, cymbals and the click are synthesized. Accents, ghosts and medium strokes change both the level and the recording used.
- Has a transport with tempo (40 to 200 bpm, applied at the next bar line), a one-bar count-in, a metronome click and looping, and highlights each note on the staff as it sounds.
- Includes a live editor that redraws as you type and points at the line and column of any mistake.
- Ships 34 exercises in 7 sections: single and double strokes, rolls, diddle rudiments, flams and drags, accents, grooves (including 3/4 and 6/8) and fills. They are standard rudiments and basic beats, written out for this project.
- Runs as plain static files with no build step and no dependencies.

## My part

I owned this project end to end: the spec, the design calls and the review. Claude Code wrote most of the code under my direction.

- **Designed the notation:** sticking letters, R and L for the hands and F for the kick foot.
- **Curated the exercises:** I rejected early sets as repetitive; every pattern had to be one a drummer would actually play.
- **Checked every exercise by ear,** and caught accents that were hard to hear (now separate recordings for each stroke strength) and a pattern missing its right-hand part. I also had the cowbell double as a rim click, since many kits have no cowbell.

The repository contains only example exercises and CC0 drum samples.

## Quick start

From the project folder, start any static file server, for example:

```
python3 -m http.server 8000 --bind 127.0.0.1
```

Then open http://127.0.0.1:8000/ and press a play button. The page needs a server because browsers block a page opened from a file from reading `exercises/exercises.json` and the sounds. The notation itself is described in [docs/NOTATION.md](docs/NOTATION.md).

To run the tests with Node (CI uses Node 22 and 24):

```
node --test tests/*.test.js
```

## How it works

```mermaid
flowchart LR
    T["exercises.json<br>text notation"] --> P["notation.js<br>parse onto a 24-tick grid"]
    P --> E["engrave.js<br>SVG staff"]
    P --> S["player.js<br>look-ahead scheduler"]
    C["25 ms timer"] -- "tick(now)" --> S
    S -- "strokes with exact audio-clock times" --> K["kit.js<br>CC0 samples and synth"]
    K --> A["Web Audio output"]
    S -- "note times" --> H["app.js<br>highlights the playing note"]
```

The parser splits every line of text at bar lines (`|`), beat lines (`/`) and spaces, and places every note on a grid of 24 ticks per beat. Anything that would fall off the grid, or a bar with the wrong number of beats, is an error that names the line and column. The engraver lays out each line from those ticks and returns SVG markup as a string, plus the coordinates it used, so tests can check the drawing without a browser. The scheduler holds no timers and no audio: each call to `tick(now)` emits every stroke due before `now + 0.15 s`, stamped with its exact time on the audio clock, and the kit schedules the sound at that time. The page's timer only decides when to look ahead, so a late timer moves no note as long as it fires within that margin. The margin also covers a drag's first grace stroke, which sounds 72 ms before its note.

## Design decisions

- **Integer ticks, 24 to the beat.** 8ths, triplets, 16ths, sextuplets and 32nds all land on whole numbers, so bar lengths are checked exactly and nothing drifts over a long loop. The trade-off: quintuplets, septuplets and other odd groupings can't be written.
- **The engraver returns strings, not DOM nodes.** The same code runs in the page and in a test runner with no browser, and the tests read the layout numbers it returns (accent and tuplet-number positions, sizes). The cost is a fixed width per note length instead of real text measurement or justified lines.
- **Tuplet numbers move out of the way of accents.** They share a row with the accent marks. When an accent sits within 8 px of the centred number, it slides over the nearest unaccented note that clears every accent by 9 px, and moves up a row when no such note exists. This keeps the staff compact at the cost of the number sometimes sitting off centre.
- **A 150 ms look-ahead, and tempo fixed per bar.** 150 ms leaves room for a late timer plus the 72 ms a drag's grace strokes start early; with 100 ms, 1,537 of the 4,000 drags in the jittery-timer test below would start late. A tempo change applies from the first bar line the scheduler has not reached, so a bar never changes speed halfway. The trade-off: a change made within about 150 ms of a bar line lands one bar later. The tests cover both cases.
- **Context decides unmarked dynamics.** In an exercise with accents, unmarked snare notes play as ghost notes and toms and cymbals as normal strokes; with no accents everything is even. This keeps the notation short and matches how such exercises are usually written, but it is a rule the reader has to know (`~` marks a medium stroke when the default is wrong).
- **Only sounds with a confirmed licence are shipped.** The snare, tom and hi-hat recordings are CC0 (see [NOTICE](NOTICE)). Everything else is synthesized, and every voice falls back to its synthesized version if the recordings can't load. The kick is less realistic as a result.
- **The page loads nothing from other hosts.** A Content-Security-Policy in `index.html` allows scripts, styles and fetches only from the page's own origin, and text from the exercises and the editor reaches the page only as text or escaped SVG. A GitHub Pages site shares its origin and storage with every other Pages site on the same account, so the page carries no third-party code. The cost: adding a CDN library or a web font later means editing the policy too.

## How I know it works

46 tests in `tests/` cover the parser, the engraver, the scheduler, the kit, and the page's security policy and CI settings. They use Node's built-in test runner, which is what CI runs on Node 22 and 24 (see [.github/workflows/tests.yml](.github/workflows/tests.yml)):

```
node --test tests/*.test.js
```

On a Mac without Node, `tests/jsc-shim.js` runs the same files with the JavaScriptCore shell that ships with macOS:

```
/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc tests/jsc-shim.js -- tests/*.test.js
```

Selected lines of that output:

```
ok 3 - tuplet numbers sit at least 8 px from accent marks (105 numbers, 16 moved off an accent, closest 11.5 px)
ok 20 - every exercise line sums to whole bars on the 1/24-beat grid (34 exercises, 37 lines)
ok 25 - malformed notation gives a clear error naming the line and column
ok 29 - the page's Content-Security-Policy allows only its own files
ok 38 - a tempo change inside the look-ahead window waits for the bar after
ok 46 - a drag's first grace stroke is queued before it sounds, even with a timer up to 40 ms late (4000 drags, 0 late; 1537 late with a 100 ms look-ahead)
# tests 46
# pass 46
# fail 0
```

What the tests check:

- **Notation:** every line of all 34 exercises is whole bars on the 1/24-beat grid with no gaps or overlaps; each beat size and bracket group gives the right note lengths; 23 malformed inputs each give a `NotationError` with the expected line, column and wording; the examples, error messages and drum-position table in `docs/NOTATION.md` match what the parser and engraver actually do.
- **Engraving:** every exercise produces well-formed SVG with no `NaN`, `undefined` or `Infinity`; every sounding note is drawn exactly once; every tuplet the parser finds is drawn, and none is within 8 px of an accent; beams, flags, ghost brackets, grace notes, buzz marks, counts, repeat signs and label escaping.
- **Scheduling:** with a fake clock ticking every 25 ms, the expected number of strokes arrive in the expected window with and without the count-in, none queued after its time or earlier than the look-ahead; looping, click, swing, stop, tempo changes at the next bar line, and a full pass of every exercise ending on time. A seeded, jittery clock plays ten simulated minutes of drags and checks that every first grace stroke is queued before it has to sound.
- **Kit:** layer and round-robin choice by velocity, every voice sounding with no recordings loaded, grace-note and buzz timing, `stopAll()`, and loading with failed and successful fetches (using a fake Web Audio context).
- **Page and CI:** `index.html` sets a Content-Security-Policy that allows only the page's own origin (plus the inline favicon) and comes before the first script or stylesheet; the page has no inline scripts, styles or event handlers; the workflow has a read-only token, does not leave it in the checkout, and has a time limit.

The page itself (loading and decoding the recordings, starting and stopping playback, the count-in and note highlight, editor errors, phone width, dark mode) was checked in a Chromium-based browser, not by an automated test.

## Limits

- No ties, dotted notes or notes longer than a beat, and only quarter-note time signatures (1/4 to 7/4); 6/8 is written as 2/4 with triplets. Everything is one voice with stems up.
- Lines don't wrap: a long line scrolls sideways inside its card on a phone.
- Timing depends on the page's 25 ms timer firing within the 150 ms look-ahead. If the browser stalls the page for longer than that, the overdue strokes all sound at once when it resumes; the audio clock itself does not drift.
- The note highlight uses `requestAnimationFrame`, which browsers pause in background tabs. The sound keeps going.
- Only the snare, toms and hi-hat are recordings. The kick, cymbals, cowbell and cross-stick are synthesized and sound like it. The tests check timing and which sound is chosen, not the audio output.
- Opening `index.html` straight from disk shows an error instead of the exercises; it needs a web server (see Quick start).
- Checked only in a Chromium-based browser; Safari and Firefox were not tried.

## Where to look first

- [js/notation.js](js/notation.js): the parser, the tick grid and the error messages with line and column.
- [js/engrave.js](js/engrave.js): the SVG engraver; `layoutLines` holds the tuplet-number placement.
- [js/player.js](js/player.js): `createScheduler`, the look-ahead scheduler with count-in, loop and per-bar tempo.
- [tests/scheduler.test.js](tests/scheduler.test.js): the fake clock that drives the scheduler, and the timing checks.
- [exercises/exercises.json](exercises/exercises.json): all 34 exercises, written in the notation.
- [docs/NOTATION.md](docs/NOTATION.md): the notation, with examples.

## License

MIT, see [LICENSE](LICENSE). The recorded sounds are CC0; see [NOTICE](NOTICE).
