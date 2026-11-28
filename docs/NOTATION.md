# The notation

Exercises are plain text. One line of text is one line of music; the player draws it as a five-line percussion staff and plays it.

```
R L R L / R R L L / R L R R L L / R L R L R L R L
```

- `|` separates bars. A `|` at the very start or end of a line is allowed and ignored.
- `/` separates beats. Every bar must have as many beats as the time signature says (4 unless set otherwise).
- Spaces separate notes.
- `#` starts a comment that runs to the end of the line.

## Notes

| You write | Meaning |
|---|---|
| `R` `L` | right or left hand on the snare |
| `F` | the kick foot (bass drum) |
| `R:t1` `L:ft` | a hand on another drum |
| `hh+bd` | several drums at once, with no sticking printed |
| `R:hh+bd` | several drums at once, with the sticking printed |
| `-` | a rest |

Drum names:

| Name | Drum | Drawn as |
|---|---|---|
| `cr` | crash | x on a ledger line above the staff |
| `hh` | hi-hat | x above the top line |
| `cb` | cowbell, or a rim click | triangle above the top line |
| `rd` | ride | x on the top line |
| `t1` | high tom | top space |
| `t2` | mid tom | second line from the top |
| `sn` | snare | second space from the top (the third space up) |
| `cs` | cross-stick | x in the second space from the top, where the snare goes |
| `ft` | floor tom | second space from the bottom |
| `bd` | bass drum | bottom space |
| `hf` | hi-hat with the foot | x below the staff |

## Marks

Marks go right after the note, in any order: `R>`, `L:t1>`, `sn>^`.

| Mark | Meaning | Drawn as |
|---|---|---|
| `>` | accent | `>` above the staff |
| `~` | medium stroke | (playback only) |
| `_` | ghost note | note head in brackets |
| `z` | buzz stroke (snare only) | `z` on the stem |
| `^` | flam: one grace note | small slashed note before it |
| `^^` | drag (ruff): two grace notes | two small beamed notes before it |

How loud an unmarked note plays depends on the exercise. If nothing in the exercise is accented, every note is even. If anything is accented, unmarked snare notes play as ghost notes and unmarked toms and cymbals play a normal medium stroke. The kick, cross-stick, crash and hi-hat foot keep their own levels.

## Rhythm

Each beat is divided evenly among the notes in it. Time is counted on a grid of 24 ticks per beat, so only divisions that land on that grid are allowed.

| Notes in a beat | Each note is | Ticks |
|---|---|---|
| 1 | a quarter note | 24 |
| 2 | 8th notes | 12 |
| 3 | 8th-note triplet (a 3 is printed) | 8 |
| 4 | 16th notes | 6 |
| 6 | 16th-note sextuplet (a 6 is printed) | 4 |
| 8 | 32nd notes | 3 |

Brackets split one slot of a beat into 2, 3, 4 or 6 smaller notes:

```
(R L) R L L        # two 32nds, then three 16ths
(R L R) L          # a 16th-note triplet, then an 8th
hh+bd (hh hh+sn)   # an 8th, then two 16ths
(R L) R L          # in a triplet beat: two fast notes, then two triplet 8ths
```

The shortest note allowed is 1/12 of a beat (2 ticks). Brackets cannot be nested, and a bar line or beat line cannot sit inside them.

## Settings

Settings go at the top, before the first line of music.

```
time: 3/4      # beats per bar, 1/4 to 7/4 (default 4/4)
swing: on      # swung 16ths: the e and a of each beat move to the last third of their 8th
```

## Several lines

An exercise can have several lines. They are drawn as separate staff lines and played one after another. Repeat signs go at the start of the first line and the end of the last, and the whole exercise loops.

```
hh+bd hh / hh+sn hh / hh+bd hh / hh+sn hh | hh+bd hh / hh+sn hh / hh+bd hh+bd / hh+sn hh
hh+bd hh / hh+sn hh / hh+bd hh / hh+sn hh | R L R L / R:t1 L:t1 R:t1 L:t1 / R:ft L:ft R:ft L:ft / cr+bd
```

## Errors

Anything the parser can't read stops with a message that names the line and column, counting comment lines and blank lines:

```
Line 2, column 7: unknown drum "sx" in "R:sx". Drums: cr, hh, cb, rd, t1, t2, sn, cs, ft, bd, hf
Line 1, column 1: 5 notes in one beat would fall off the 1/24-beat grid. Use 1, 2, 3, 4, 6 or 8 per beat, or put two or three notes in a ( ) group
Line 1, column 1: this bar has 3 beats but the time is 4/4, so every bar needs 4 (separate beats with /)
```

The editor on the page shows the same message with a caret under the column.

## Examples

Flam taps, with every flam accented:

```
R>^ R L>^ L / R>^ R L>^ L / R>^ R L>^ L / R>^ R L>^ L
```

A bar of sextuplets down the toms that ends on a crash with the kick:

```
R L R L R L / R:t1 L:t1 R:t1 L:t1 R:t1 L:t1 / R:ft L:ft R:ft L:ft R:ft L:ft / R:cr+bd
```

A ride pattern in 3/4 with the hi-hat foot on 2 and 3:

```
time: 3/4
rd+bd / rd+hf - rd / rd+hf - rd
```

## Limits

- No notes longer than one beat, no ties and no dotted notes. Longer sounds are written as a note followed by rests.
- Only quarter-note time signatures (1/4 to 7/4); 6/8 is written as 2/4 with triplets.
- One voice: everything hangs from stems pointing up, so hands and feet share the beams.
