# Plan: LorFish10's values for the WWII units (December 2026)

**Question.** LorFish10 (`src/shared/lorfish10.js`) values the heavy tank as
a chess queen: 800, against a tank's 500. In self-play
([2026-12-wwii-slow-heavy-tank](../2026-12-wwii-slow-heavy-tank/README.md))
the slow heavy tank came out near three tanks, and a side without it scored
14%. And it counts an enemy heavy tank as near its king within four
squares, though one now moves two and shoots three, five in all. Do values
closer to those measurements make LorFish10 play better?

**Method.** [versus.js](versus.js): LorFish10 with changed settings (A)
against LorFish10 as it is (B). Both sides get the usual army placed at
random; colours alternate, a game is a draw at 300 plies, seed 1. A score
above 50% means the change plays better.

`NEAR_REACH` (how near enemy artillery and heavy tanks count, `{ b: 4,
q: 4 }`) became a setting for this, with the old reach, so B plays as before.

**Runs** (`runs.txt`: depth, games, name, A's changes), each to
`d<depth>_<name>_vs_current.txt`, all eight in parallel:

| Name | A's changes |
|---|---|
| q1400 | heavy tank 1400 |
| q1100 | heavy tank 1100 |
| reach5 | an enemy heavy tank counts near the king within five squares |
| q1400-reach5 | both |

Each 300 games at depth 2 and 100 at depth 3. (A first try passed
`runs.txt` through `xargs`, which strips the JSON's quotes; every run
failed at once, and was started again with a shell loop.)

Expectation: a higher heavy-tank value helps, as LorFish stops trading
its heavy tank for a tank and a little more.

Result: 1400 wins at both depths (+58, +78); reach 5 is noise (+26,
−17). 1400 becomes the default; the reach stays four.

**Then**, with 1400 as the default:

2. Deeper against shallower, as the design doc's earlier checks
   (`versus.js --bdepth`): depth 2 against 1 (40 games), 3 against 2 (3
   seeds × 20), 4 against 3 (5 seeds × 6), all nine at once.
3. [speed.js](speed.js): a depth-4 move's time, one process at a time, at
   1400 and at 800 (`--q`), and with the engine as it was at `a8334b4`,
   `49842b9` and `38a730d`, to find where any slowdown came from.
