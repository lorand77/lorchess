# LorFish10's values for the WWII units (December 2026)

**Question.** LorFish10 (`src/shared/lorfish10.js`) valued the heavy tank as
a chess queen: 800, against a tank's 500. In self-play
([2026-12-wwii-slow-heavy-tank](../2026-12-wwii-slow-heavy-tank/README.md))
the slow heavy tank came out near three tanks. Do values closer to the
measurements make LorFish10 play better? The plan is in [plan.md](plan.md).

**Answer.**
- **Yes for the heavy tank's value.** At 1400, LorFish10 beat itself at 800
  by 58 Elo at depth 2 and 78 at depth 3, both clear of the noise. 1400 is
  now the value.
- **No for the danger zone.** Counting an enemy heavy tank as near the king
  within five squares rather than four changed nothing measurable, so it
  stays four.
- **Each depth now clearly beats the one below.** With the new value, depth
  4 beat depth 3 27/30, where it had scored 11.5/20 before.
- **The top level is about 20% slower.** A depth-4 move takes 0.88 s on
  average rather than 0.72 s, the slowest about 3 s.

## Method

[versus.js](versus.js) plays LorFish10 with changed settings (A) against
LorFish10 as it was (B):
- Both sides get the usual army placed at random; colours alternate, and a
  game is a draw at 300 plies.
- Each run is seeded; the seed is 1 unless the file name gives another.
- `--bdepth` lets B search to another depth than A's.

The rules are those of `c1101cd`: the heavy tank is slow and costs 15, and
infantry shoots straight ahead.

## Results

Candidate settings against the old ones (`d<depth>_<name>_vs_current.txt`;
all eight ran at once):

| A's change | Depth 2, 300 games | Elo | Depth 3, 100 games | Elo |
|---|---|---:|---|---:|
| heavy tank 1100 | 54.2% (48.6–59.7) | +29 | 58.0% (50.2–65.8) | +56 |
| **heavy tank 1400** | **58.3%** (52.9–63.8) | **+58** | **61.0%** (53.3–68.7) | **+78** |
| heavy tank near the king within 5 | 53.7% (48.1–59.2) | +26 | 47.5% (39.5–55.5) | −17 |
| both 1400 and 5 | 60.8% (55.4–66.3) | +76 | 57.5% (49.4–65.6) | +53 |

Deeper against shallower search, with 1400 on both sides:

| Match | Games | Score | Before (design doc) |
|---|---:|---|---|
| depth 2 vs 1 ([d2_vs_d1.txt](d2_vs_d1.txt)) | 40 | 38/40 | 10.5/12 |
| depth 3 vs 2 (`d3_vs_d2_seed1–3.txt`) | 60 | 52.5/60 (15.5, 19, 18) | 15/16 |
| depth 4 vs 3 (`d4_vs_d3_seed1–5.txt`) | 30 | **27/30** (4, 6, 6, 5.5, 5.5) | 11.5/20 |

Time a move at depth 4 ([speed.js](speed.js), 4 games of up to 120 plies,
seed 1, one process at a time on an idle machine):

| Engine | Heavy tank | Average | Median | 90% | Slowest |
|---|---|---:|---:|---:|---:|
| `a8334b4`, before today's WWII changes | 800 | 0.717 s | 0.531 s | 1.549 s | 3.560 s |
| `49842b9`, the heavy tank at 15 points | 800 | 0.712 s | 0.546 s | 1.514 s | 3.721 s |
| `38a730d`, the slow heavy tank | 1400 | 0.820 s | 0.582 s | 1.788 s | 3.489 s |
| now ([speed-d4-q800.txt](speed-d4-q800.txt)) | 800 | 0.736 s | 0.576 s | 1.610 s | 4.006 s |
| now ([speed-d4.txt](speed-d4.txt)) | 1400 | 0.879 s | 0.739 s | 1.790 s | 2.972 s |

The older engines were run from `git show <rev>:src/shared/rifle10.js`, with
today's LorFish10; their output is above, not in files. The design doc's
earlier 0.22 s a move came from a different measurement. On equal terms the
time was about 0.72 s before today's changes, and the value adds about 20%.

## Limitations

- **Self-play only.** A value that beats the old one in self-play needn't be
  right against people.
- **The danger-zone result is noise either way** (−17 to +26). It isn't a
  finding that four is better than five.
- **The depth matches are short**, at 30–60 games, though their margins are
  wide.
- **Other values weren't tuned.** Infantry, jeep, artillery and tank kept
  chess's values, as did the passed-pawn rule, which doesn't know infantry
  can now shoot the enemy in front of it.

## What came of it

`pieceValues.q` is 1400 in `src/shared/lorfish10.js`. `NEAR_REACH` became a
setting, at four squares for both artillery and the heavy tank as before.
