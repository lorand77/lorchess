# Plan: a more human Novice (December 2026)

**Question.** Novice (depth 1, temperature 300) plays unlike a 200-rated
person in two ways: it never misses a mate in one, and it leaves a free piece
about as often as it takes it. A new bot adds two habits on top of Novice
(`LorFish.humanPick`): take a free piece (a knight or more) 80% of the time,
and overlook a mate 50% of the time. Does it play at about Novice's strength,
and does it make the mistakes it was meant to?

**Runs** (`tools/lorfish/levels.js`, from the repository root):

1. `node tools/lorfish/levels.js match d1t300g80m50 novice --games 400 --seed 1`
   → `match-g80m50.txt`. Expectation: a score near 50%.
2. `node tools/lorfish/levels.js profile novice d1t300g80m50 --positions 1500 --judge 3 --seed 1`
   → `profile.txt`: misses of a mate in one, free pieces taken, and the rest.
3. `node tools/lorfish/levels.js match d1t400g80m50 novice --games 400 --seed 1`
   → `match-t400.txt`. The first bot scored 59.6% (+68); a sloppier pick
   (temperature 400 instead of 300) should bring it near 50%.
4. `node tools/lorfish/levels.js match d1t360g80m50 novice --games 400 --seed 1`
   → `match-t360.txt`. Temperatures 300 and 400 scored +68 and −45; a straight
   line between them crosses zero near 360.
