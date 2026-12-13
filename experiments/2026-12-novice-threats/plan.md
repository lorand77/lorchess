# Plan: Novice that walks into mates (December 2026)

**Question.** Novice now overlooks a mate in one it sees coming half the time
(`missThreat` 0.5, `LorFish.humanPick`), on top of `grab` 0.8 and `missMate`
0.5. That makes it weaker than the temperature of 375 found in
[2026-12-human-novice](../2026-12-human-novice/README.md), which was measured
without it. Which temperature puts it back at the old Novice's strength
(`d1t300`, depth 1 at temperature 300 with no habits)?

**Runs** (`tools/lorfish/levels.js`, from the repository root):

1. `node tools/lorfish/levels.js match d1t300g80m50x50 d1t300 --games 400 --seed 1`
   → `match-t300.txt`. Without `missThreat` this temperature scored +68;
   expectation: lower, maybe near 50%. Further runs pick the temperature from it.
2. `node tools/lorfish/levels.js match d1t360g80m50x50 d1t300 --games 400 --seed 1`
   → `match-t360.txt`. T=300 scored +42, 26 Elo below the +68 it had without
   `missThreat`. Taking the earlier runs (300, 360, 400: +68, +30, −45) down
   by those 26 puts the crossing near 360.
