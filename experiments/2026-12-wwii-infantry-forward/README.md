# Infantry that shoots straight ahead (December 2026)

**Question.** WWII Chess infantry shot only diagonally forward, up to two
squares, as a pawn takes. Now it also shoots straight ahead, up to two
squares, the nearer one empty for the further shot. What is infantry worth
now, and does its price of 1 still fit against a jeep (3), a tank (5) and
the heavy tank (15)? The plan is in [plan.md](plan.md).

**Answer.**
- **The price of 1 fits.**
  - A tank against five infantry is even (49.5%).
  - A jeep is worth a little more than three infantry (40.5% for the side
    without it).
  - Nine infantry are far short of the heavy tank (23.5% for the side
    without it), as 9 points against 15 should be.
- **Taken off on their own, infantry still count for little.** One costs
  nothing measurable, and three or five about 30–60 Elo.
- **The change shows most in how games end.** With the usual army on both
  sides, the heavy tank took the HQ in 11 games of 30, against 19 when
  infantry shot only diagonally. Tanks took it in 6 and artillery in 3.
- **Games run a little longer.** With the usual army on both sides they
  average 214 plies, against 200, and 7 of 30 reached the 300-ply cap,
  against 4.

## Method

As in [2026-12-wwii-unit-values](../2026-12-wwii-unit-values/README.md), with
its runner ([match.js](../2026-12-wwii-unit-values/match.js)):
- LorFish10 plays itself with seed 1; colours alternate and a game is a
  draw at 300 plies.
- Both sides get the usual army placed at random, and each side's army is
  then changed.
- The heavy tank is the slow one, at 15, on a budget of 53.
- Scores are the first side's, with 95% intervals.

## Results

Depth 3, 100 games each (`d3_<mine>_vs_<theirs>.txt`):

| Side A | Side B | A's score | Elo | Games at the cap |
|---|---|---|---:|---:|
| −1 infantry | usual army | 50.0% (42.2–57.8) | 0 | 28 |
| −3 infantry | usual army | 41.5% (33.0–50.0) | −60 | 15 |
| −5 infantry | usual army | 45.5% (37.2–53.8) | −31 | 18 |
| −jeep | −3 infantry | 40.5% (32.6–48.4) | −67 | 22 |
| −tank | −5 infantry | **49.5%** (41.0–58.0) | −3 | 8 |
| −heavy tank | −9 infantry | 23.5% (16.9–30.1) | −205 | 13 |

Depth 2, 300 games: −5 infantry against the usual army scores 49.7%
(44.1–55.2). At that depth infantry still makes no difference.

How games end ([why.js](../2026-12-wwii-unit-values/why.js), the usual army on
both sides, depth 3, 30 games, [why-d3.txt](why-d3.txt)), against the same
count in [2026-12-wwii-slow-heavy-tank](../2026-12-wwii-slow-heavy-tank/README.md)
just before this change:

| | Diagonal only | Straight ahead too |
|---|---:|---:|
| HQ captured | 24 | 21 |
| … by a heavy tank | 19 | 11 |
| … by a tank | 4 | 6 |
| … by artillery | 0 | 3 |
| … by infantry | 1 | 1 |
| 300-ply cap | 4 | 7 |
| Threefold repetition | 2 | 2 |
| Average plies | 200 | 214 |

A depth-3 game took 18–25 s with eight running at once.

## Limitations

- **100 games a run is thin.** Each score is good to about ±8 points, and
  −5 infantry scoring better than −3 is noise.
- **There's no "before" for infantry's worth with the slow heavy tank.**
  The 42.5% for −3 infantry in the first experiment was measured with the
  fast one. So whether infantry itself got stronger is not shown; the
  trades against a jeep and a tank say its price fits now.
- **Thirty games is a small sample for how games end.** Fewer HQ raids by
  the heavy tank fits infantry now shooting what stands before it, but
  thirty games show a trend, not a measurement.
- **LorFish values infantry by chess's pawn terms.** It counts a passed
  pawn by the files beside it, and it doesn't know that an enemy in front
  can now be shot.

## What came of it

Infantry shoots straight ahead as well as diagonally, up to two squares, the
nearer one empty (`src/shared/rifle10.js`). No price changed.
