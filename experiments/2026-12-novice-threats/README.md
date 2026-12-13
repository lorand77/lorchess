# Novice that walks into mates (December 2026)

**Question.** Novice now has a third beginner's habit (`LorFish.humanPick`,
`src/shared/lorfish.js`): half the time (`missThreat` 0.5) it overlooks a mate
in one it sees coming, and judges each move that allows one by the board it
leaves. Before, a mate the search saw coming was always dodged. The habit
makes Novice weaker than the temperature of 375 found in
[2026-12-human-novice](../2026-12-human-novice/README.md), which was measured
without it. Which temperature puts it back at the old Novice's strength
(`d1t300`: depth 1, temperature 300, no habits)? The plan is in
[plan.md](plan.md).

**Answer.** About 335. Walking into mates cost about 26 Elo at temperature
300 (+42 against the old Novice, against +68 without the habit). At 360 it
lost by 27, so a line between the two crosses zero near 335.

## Strength

400 games each against the old Novice (`d1t300`), from the usual level
openings, seed 1:

| | Result | Score | Elo gap |
|---|---|---:|---|
| d1t300g80m50x50 vs d1t300 | +194 =60 −146 | 56.0% (51.5–60.5) | **+42** (+11 to +74) |
| d1t360g80m50x50 vs d1t300 | +145 =79 −176 | 46.1% (41.8–50.5) | **−27** (−58 to +3) |

Average 154 and 159 plies; 49 and 62 games stopped at the 300-ply cap
(counted as draws). Results in [match-t300.txt](match-t300.txt) and
[match-t360.txt](match-t360.txt). Each gap is good to about ±30.
Head-to-head games between two LorFish settings tend to stretch the gap
between them (see [2026-10-ai-ratings](../2026-10-ai-ratings/README.md)).

## Limitations

- 335 is an interpolation between two runs, not a measurement.
- Head-to-head against the old Novice only; no Stockfish anchor.
- How often the habit fires in play wasn't counted. The unit test
  (`humanPick` in `test/unit/lorfish.test.js`) checks it on one position.

## Not done

- A match at `d1t335g80m50x50` to confirm it scores about 50%.

## What came of it

Novice in `src/shared/aiLevels.js` became `d1t335g80m50x50` (temperature 335,
grab 0.8, missMate 0.5, missThreat 0.5), the label still ~200.
