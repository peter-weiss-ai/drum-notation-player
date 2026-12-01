# Demo

A recording turned into notation and a printable practice sheet, then notation typed by hand. Everything here is the
real page. The groove was rendered from the project's own drum samples, not taken from a lesson recording.

[![The page in use: a recording is opened and transcribed into notation, the draft is played back with each note lit as it sounds, one click makes a printable practice sheet, and notation typed by hand is drawn as you type, with a mistake shown by line and column](demo.gif)](https://peter-weiss-ai.github.io/drum-notation-player/)

## What happens

1. **Open a recording.** A video or audio file plays in the page from your computer. Nothing is uploaded.
2. **Transcribe.** The page decodes the sound, finds the tempo (84 bpm here) and writes the kick, snare and hi-hat
   hits as notation on a 16th-note grid, with accents and ghost notes.
3. **Check it by ear.** Play the draft next to the recording; each note lights up as it sounds. Fix anything that's
   off by editing the text.
4. **Print a practice sheet.** One click lays the draft out as a worksheet with a start tempo (about 70% of the
   detected one) and the goal.

Or skip the recording and type notation yourself: the staff redraws as you type, and a mistake names its line and
column.

The GIF was captured in headless Chrome. A headless browser plays no sound, so the playback highlight was stepped
through by script.

## Input and output, side by side

![A recording becomes notation: a 6.8-second groove is transcribed at 84 bpm into draft text, which is drawn as sheet music; below, notation typed by hand, with sticking and toms, drawn the same way](demo.png)

On this groove the draft matches the notation it was rendered from, accents and ghost notes included. A test checks
that against a fresh run ([make_demo.js](make_demo.js)). On 72 synthetic clips the transcriber finds 100% of kick,
94.5% of snare and 99.8% of hi-hat hits; a real lesson, with room sound and other instruments, will do worse
([details and caveats](../README.md#how-well-transcription-works)).

## Try it yourself

**[Open the live page](https://peter-weiss-ai.github.io/drum-notation-player/)**, choose a file, and press
Transcribe. Or run it locally from a clone:

```
python3 -m http.server 8000 --bind 127.0.0.1
```

Then open http://127.0.0.1:8000/.
