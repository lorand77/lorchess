# A more human Novice (December 2026)

**Question.** Novice (depth 1, temperature 300) plays unlike a 200-rated
person in two ways: it never misses a mate in one it sees, and it leaves a free
piece about as often as it takes it. A new bot adds two habits on top of Novice
(`LorFish.humanPick`, `src/shared/lorfish.js`): take a free piece (a knight or
more, scoring at least 75% of its value above the best non-capture) 80% of the
time, and overlook a mate 50% of the time. Its spec in `tools/lorfish/levels.js`
is `d1t300g80m50`. Does it play at about Novice's strength, and does it make
the mistakes it was meant to? The plan is in [plan.md](plan.md).

**Answer.** It has the habits, but at Novice's temperature it is stronger
than Novice, not equal: taking free pieces gains more than overlooking mates
loses. Made sloppier (temperature 400) it is a little weaker instead. At 360
it is still a little stronger (+30 Elo, 54.4%); the three runs put the match
with Novice at about temperature 375.

## Strength

400 games each against Novice, from the usual level openings, seed 1:

| | Result | Score | Elo gap |
|---|---|---:|---|
| d1t300g80m50 vs novice | +197 =83 −120 | 59.6% (55.4–63.9) | **+68** (+37 to +99) |
| d1t360g80m50 vs novice | +169 =97 −134 | 54.4% (50.1–58.6) | **+30** (+1 to +60) |
| d1t400g80m50 vs novice | +130 =88 −182 | 43.5% (39.2–47.8) | **−45** (−76 to −15) |

Average 167 to 174 plies; 61 to 67 games a run stopped at the 300-ply cap
(counted as draws). Results in [match-g80m50.txt](match-g80m50.txt),
[match-t360.txt](match-t360.txt) and [match-t400.txt](match-t400.txt). After
300 and 400, a straight line put the crossing at 360; 360 came out +30, so
between 360 and 400 the line crosses zero at about 375. Each gap is good to
about ±30, so 360 and 375 are both within noise of Novice for practical
purposes. (The 360 run took twice as long a game as the others, 102 s: the
machine was busier, which doesn't change the games.)
Head-to-head games between two LorFish settings tend to stretch the gap
between them (see [2026-10-ai-ratings](../2026-10-ai-ratings/README.md)), so
against people or Stockfish the gap may be smaller.

## Mistakes

1,500 positions from a sloppy depth-1 bot, judged by a depth-2 search, seed 1
([profile.txt](profile.txt)); 1,375 were usable:

| Level | Avg loss (cp) | Loses ≥100 | Loses ≥300 | Allows a mate in 1 | Misses a mate in 1 | Takes a free piece |
|---|---:|---:|---:|---:|---:|---:|
| novice | 156 | 49.7% | 15.1% | 0.4% | 1 of 5 | 12 of 39 (31%) |
| d1t300g80m50 | 142 | 45.2% | 12.7% | 0.4% | 2 of 5 | 33 of 39 (85%) |

- **Free pieces:** the habit works as meant. Novice took 31% of free pieces,
  the new bot 85%.
- **Mates in one:** only 5 positions had one, too few to say anything.
  The unit tests check the habit directly (`humanPick` in
  `test/unit/lorfish.test.js`: a mate in one played about half the time at
  `missMate` 0.5).
- Otherwise its moves lose less on average, which matches its higher score.

## Limitations

- Three temperatures were tried; 375 is an interpolation, not a measurement.
- Head-to-head against Novice only; no Stockfish anchor, so no rating.
- A first profile at judge depth 3 was stopped by a 25-minute limit, and a
  second run at depth 2 was stopped by hand and restarted; only the finished
  run is kept.

## Not done

- A match at `d1t375g80m50` to confirm it scores about 50% against Novice.
- A profile with enough mate-in-one positions to measure `missMate` in play.

## What came of it

Novice in `src/shared/aiLevels.js` became `d1t375g80m50` (temperature 375,
grab 0.8, missMate 0.5), the label still ~200.
