# A slow heavy tank (December 2026)

**Question.** [2026-12-wwii-unit-values](../2026-12-wwii-unit-values/README.md)
found that the heavy tank decided WWII Chess by raiding the HQ. Its price
went from 9 to 15 (budget 53). Now it is also slow: it moves at most two
squares (`HEAVY_MOVE`) but still shoots three (`HEAVY_RANGE`). Is it still
worth more than its price, and can the price come back down? The plan is in
[plan.md](plan.md).

**Answer.**
- **Its own weight is down.** A side without its heavy tank scores 14%
  (−315 Elo), against 5.8% (−483) when it was fast. Three tanks in its place
  now come close to even: 43%, against 30% when fast.
- **Buying several still pays, so the price stays at 15.** At 9 and at 12,
  armies of heavy tanks still beat the usual army by 68–88%. At 15, two and
  three score 58.5% and 50%, about even.
- **It still ends most games.** A heavy tank took the HQ in 21 of 30 games,
  against 23 when fast. The games run longer, too.

## Method

As in [2026-12-wwii-unit-values](../2026-12-wwii-unit-values/README.md), with
its runner ([match.js](../2026-12-wwii-unit-values/match.js)):
- LorFish10 plays itself with seed 1; colours alternate and a game is a
  draw at 300 plies.
- Both sides get the usual army placed at random, and one side's army is
  then changed.
- `--price P` charges P for the heavy tank and moves the budget by as much.
- Scores are the changed side's against the usual army, with 95% intervals.

## Results

Depth 3, 100 games each (`d3_price<P>_<change>_vs_none.txt`). The "fast"
column repeats the earlier experiment's score, where it was run:

| Price (budget) | Change | Slow | Elo | Fast |
|---|---|---|---:|---|
| 15 (53) | no heavy tank (`-q`) | 14.0% (8.4–19.6) | −315 | 5.8% (at 9) |
| 15 (53) | three tanks for it (`-q+rrr`) | 43.0% (35.7–50.3) | −49 | 30.0% |
| 15 (53) | two heavy tanks (`-nnnbb+q`) | 58.5% (49.7–67.3) | +60 | 51.5% |
| 15 (53) | three heavy tanks (`-ppnnnbbbrr+qq`) | **50.0%** (41.1–58.9) | 0 | 45.0% |
| 12 (50) | two heavy tanks (`-nnnb+q`) | 69.5% (61.8–77.2) | +143 | |
| 12 (50) | three heavy tanks (`-ppppppnnnbbb+qq`) | 72.0% (63.8–80.2) | +164 | |
| 9 (47) | three heavy tanks (`-nnnbbb+qq`) | 68.0% (59.7–76.3) | +131 | 75.5% |
| 9 (47) | five heavy tanks (`-ppppppppnnnbbbrr+qqqq`) | 88.0% (82.8–93.2) | +346 | 90.5% |

At depth 2, 300 games, two heavy tanks at 15 score 62.3% (56.9–67.7),
against 61.7% when fast: at that depth LorFish still plays little but them.

How games end ([why.js](../2026-12-wwii-unit-values/why.js), the usual army on
both sides, depth 3, 30 games, [why-d3.txt](why-d3.txt)):
- **24** ended with an HQ captured: **21** by a heavy tank, against 23 when
  fast.
- **6** were draws: 4 at the 300-ply cap and 2 by threefold repetition.
- The winner was ahead on material at the end in 21 of 24.

A depth-3 game took 17–28 s with ten running at once.

## Limitations

- **100 games a run is thin.** Each score is good to about ±9 points, so
  58.5% for two heavy tanks at 15 can't be told apart from even.
- **The gap between "fast" and "slow" is partly noise.** The earlier runs
  had the same seed and armies, but the games went differently once the
  rule changed.
- **It's LorFish against LorFish, not people.** LorFish still values the
  heavy tank at 800, a chess queen.
- **No price above 15 was tried slow.**

## What came of it

The heavy tank moves at most two squares and shoots three (`HEAVY_MOVE` in
`src/shared/rifle10.js`). It still costs 15, on a budget of 53.
