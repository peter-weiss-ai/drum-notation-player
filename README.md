# Drum notation player

A web page for drum practice: it turns exercises written in a small text notation into sheet music and plays them in the browser, from plain files with no server code.

[![tests](https://github.com/peter-weiss-ai/drum-notation-player/actions/workflows/tests.yml/badge.svg)](https://github.com/peter-weiss-ai/drum-notation-player/actions/workflows/tests.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![Node 22 | 24](https://img.shields.io/badge/node-22%20%7C%2024-339933.svg)](.github/workflows/tests.yml)

**[▶ Try it live](https://peter-weiss-ai.github.io/drum-notation-player/)**: pick an exercise and press Play; it runs in the browser with nothing to install.

[![The player: play, tempo, count-in, click and loop controls above three accent exercises, with sticking and counts under the notes and the triplet and sextuplet numbers moved clear of the accent marks](docs/player.png)](https://peter-weiss-ai.github.io/drum-notation-player/)

## What it does

- Reads exercises written as text, such as `R> L R R / L> R L L / R:t1 L:t1 R:ft L:ft / hh+sn hh+bd` (one bar of 4/4), and draws them on a five-line percussion staff: beams, 8th and 16th-note triplets, sextuplets, 32nds, rests, accents, ghost notes, flams, drags, buzz strokes, sticking and counts.
- Plays them with Web Audio. Snare, toms and hi-hat are CC0 (public domain) recordings at several stroke strengths, with two takes per level on the snare and toms, picked at random for each stroke; kick, cymbals and the click are synthesized. Accents, ghosts and medium strokes change both the level and the recording used.
- Has playback controls for tempo (40 to 200 bpm, applied at the next bar line), a one-bar count-in, a metronome click and looping, and highlights each note on the staff as it sounds.
- Includes a live editor that redraws as you type and points at the line and column of any mistake.
- Ships 34 exercises in 7 sections: single and double strokes, rolls, diddle rudiments, flams and drags, accents, grooves (including 3/4 and 6/8) and fills. They are standard rudiments and basic beats, written out for this project.
- Has a practice view for a lesson recording on your own computer, printable worksheets, and a Claude Code skill that writes exercises from a description (see [Practice, worksheets and the skill](#practice-worksheets-and-the-skill)).
- Runs as plain static files with no build step and no dependencies.

## Practice, worksheets and the skill

[![The practice view: a recording opened from the computer at 75% speed with an A-B loop from 0:05.7 to 0:08.5 shaded on the loop bar, beside the editor with a groove written from it](docs/practice.png)](https://peter-weiss-ai.github.io/drum-notation-player/)

- **Practice view.** Choose a video or audio file of a lesson you have the rights to use. It plays in the page from your computer (nothing is uploaded) at 50% to 100% speed, with the pitch kept by the browser, and Set A and Set B loop a short passage. Once a file is open, the editor sits beside it, so you can write what you hear and play it back against the recording. The demo above uses a drum pattern synthesized for it, not a real recording.
- **Worksheets.** `worksheet.html` lays exercises out for printing: a title you can edit, then each exercise with its staff, sticking, counts, a short tip, and a start and goal tempo with a blank for today's best. Open it from a section's "Worksheet" link, from "Print as a worksheet" under the editor (lines such as `## Ghost notes (84 bpm)` split the editor's text into separate exercises), or as `worksheet.html?set=<name>` for a file in `worksheets/`. About six one-line exercises fit on a page; [worksheets/example.json](worksheets/example.json) is a sample.
- **Claude Code skill.** [skill/SKILL.md](skill/SKILL.md) turns an idea in plain words ("a two-bar groove with ghost notes on the e of 2"), or a transcript or description of a lesson that you paste, into exercises in this notation. It saves them to `worksheets/<name>.json`, checks them with the page's own parser (`skill/check.js`, which runs under Node or the JavaScriptCore shell in macOS), and opens the worksheet only once the check passes. Claude doesn't watch or listen to the video: it works from what you tell it, and you check the result by ear in the practice view. Files in `worksheets/` other than the example are ignored by git, so lesson material stays on your computer. To use it, from the project folder: `mkdir -p .claude/skills/drum-worksheet && cp skill/SKILL.md .claude/skills/drum-worksheet/`, then start Claude Code there.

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
- **The page loads nothing from other hosts.** A Content-Security-Policy in `index.html` and `worksheet.html` allows scripts, styles and fetches only from the page's own origin, and text from the exercises, the editor and worksheet files reaches the page only as text or escaped SVG. The one addition is `media-src blob:` on the player page, which lets the practice view play the file you choose from memory; a `blob:` address can't name another host. A GitHub Pages site shares its origin and storage with every other Pages site on the same account, so the page carries no third-party code. The cost: adding a CDN library or a web font later means editing the policy too.
- **The practice view only plays your own files.** It takes a file from your computer and fetches no media from anywhere, so there is nothing to download from or scrape, and no account or upload. The trade-off: you need a copy of the lesson on your computer.

## How I know it works

60 tests in `tests/` cover the parser, the engraver, the scheduler, the kit, the practice view's speed and loop rules, worksheets and the skill's checks, and the pages' security policy and CI settings. They use Node's built-in test runner, which is what CI runs on Node 22 and 24 (see [.github/workflows/tests.yml](.github/workflows/tests.yml)):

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
ok 29 - each page's Content-Security-Policy allows only its own files (and, for the practice view, a file the user opens)
ok 37 - at half speed with a frame every 16 ms, a 2.5 s loop overshoots B by at most one frame (11 loops in 60 s)
ok 45 - a tempo change inside the look-ahead window waits for the bar after
ok 53 - a drag's first grace stroke is queued before it sounds, even with a timer up to 40 ms late (4000 drags, 0 late; 1537 late with a 100 ms look-ahead)
ok 58 - one staff size fits the widest line on the paper (every exercise section, the example and a long line)
ok 60 - the skill's example worksheet passes the same checks, and the skill runs the checker before opening
# tests 60
# pass 60
# fail 0
```

What the tests check:

- **Notation:** every line of all 34 exercises is whole bars on the 1/24-beat grid with no gaps or overlaps; each beat size and bracket group gives the right note lengths; 23 malformed inputs each give a `NotationError` with the expected line, column and wording; the examples, error messages and drum-position table in `docs/NOTATION.md` match what the parser and engraver actually do.
- **Engraving:** every exercise produces well-formed SVG with no `NaN`, `undefined` or `Infinity`; every sounding note is drawn exactly once; every tuplet the parser finds is drawn, and none is within 8 px of an accent; beams, flags, ghost brackets, grace notes, buzz marks, counts, repeat signs and label escaping.
- **Scheduling:** with a fake clock ticking every 25 ms, the expected number of strokes arrive in the expected window with and without the count-in, none queued after its time or earlier than the look-ahead; looping, click, swing, stop, tempo changes at the next bar line, and a full pass of every exercise ending on time. A seeded, jittery clock plays ten simulated minutes of drags and checks that every first grace stroke is queued before it has to sound.
- **Kit:** layer and round-robin choice by velocity, every voice sounding with no recordings loaded, grace-note and buzz timing, `stopAll()`, and loading with failed and successful fetches (using a fake Web Audio context).
- **Practice view:** speed stays from 50% to 100% on 5% steps; loop points stay inside the recording, B before A swaps them, and no loop is shorter than 0.2 s whatever order they are set in; playback jumps back to A at B only while looping is on; a simulated minute at half speed overshoots B by at most one frame.
- **Worksheets and the skill:** the example worksheet and every section of the exercises pass the checks; 15 malformed worksheet files are each refused with a reason, and a notation mistake names the exercise, line and column; items are numbered with start and goal tempos; one staff size fits the widest line on the paper; the editor's text splits at `##` headings; the JSON example in `skill/SKILL.md` passes the same checks and the skill runs the checker before it opens a worksheet.
- **Pages and CI:** `index.html` and `worksheet.html` set a Content-Security-Policy that allows only the page's own origin (plus the inline favicon, and on the player page `blob:` media for the practice view) and comes before the first script or stylesheet; the pages have no inline scripts, styles or event handlers; the workflow has a read-only token, does not leave it in the checkout, and has a time limit.

The page itself (loading and decoding the recordings, starting and stopping playback, the count-in and note highlight, editor errors, phone width, dark mode) was checked in a Chromium-based browser, not by an automated test. For the practice view and worksheets, opening a file, the speed and A-B controls, and printing (the example worksheet prints on one page) were checked in headless Chrome with a generated test file; the loop timing itself is covered only by the simulated test above.

## Limits

- No ties, dotted notes or notes longer than a beat, and only quarter-note time signatures (1/4 to 7/4); 6/8 is written as 2/4 with triplets. Everything is one voice with stems up.
- Lines don't wrap: a long line scrolls sideways inside its card on a phone.
- Timing depends on the page's 25 ms timer firing within the 150 ms look-ahead. If the browser stalls the page for longer than that, the overdue strokes all sound at once when it resumes; the audio clock itself does not drift.
- The note highlight uses `requestAnimationFrame`, which browsers pause in background tabs. The sound keeps going.
- Only the snare, toms and hi-hat are recordings. The kick, cymbals, cowbell and cross-stick are synthesized and sound like it. The tests check timing and which sound is chosen, not the audio output.
- Opening `index.html` straight from disk shows an error instead of the exercises; it needs a web server (see Quick start).
- The practice view plays what the browser can decode (usually MP4, M4A, MP3 and WAV). The jump from B back to A is checked once per frame, so it can run about 16 ms past B, and up to about 250 ms in a background tab, where the browser slows the checks.
- The skill can't hear anything: exercises from a lesson are only as good as the description or transcript you give it, so check them against the recording.
- A worksheet holds at most 12 exercises; more than about six one-line exercises run onto a second page. The editor plays all its text as one exercise, so a `time:` setting for a later `##` exercise shows an error there, though the worksheet prints it.
- Checked only in a Chromium-based browser; Safari and Firefox were not tried.

## Where to look first

- [js/notation.js](js/notation.js): the parser, the tick grid and the error messages with line and column.
- [js/engrave.js](js/engrave.js): the SVG engraver; `layoutLines` holds the tuplet-number placement.
- [js/player.js](js/player.js): `createScheduler`, the look-ahead scheduler with count-in, loop and per-bar tempo.
- [tests/scheduler.test.js](tests/scheduler.test.js): the fake clock that drives the scheduler, and the timing checks.
- [js/practice.js](js/practice.js) and [js/worksheet.js](js/worksheet.js): the practice view's speed and loop rules, and the worksheet layout and checks.
- [skill/SKILL.md](skill/SKILL.md): the Claude Code skill that writes worksheets from a description.
- [exercises/exercises.json](exercises/exercises.json): all 34 exercises, written in the notation.
- [docs/NOTATION.md](docs/NOTATION.md): the notation, with examples.

## Credits

Designed by me, built with Claude Code. The repository contains only example exercises and CC0 drum samples (see [NOTICE](NOTICE)).

More projects: [github.com/peter-weiss-ai](https://github.com/peter-weiss-ai).

## License

MIT, see [LICENSE](LICENSE). The recorded sounds are CC0; see [NOTICE](NOTICE).
