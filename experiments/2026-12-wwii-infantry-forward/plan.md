# Plan: infantry that shoots straight ahead (December 2026)

**Question.** WWII Chess infantry shot only diagonally forward, up to two
squares, as a pawn takes. In [2026-12-wwii-unit-values](../2026-12-wwii-unit-values/README.md)
three infantry were worth about 50 Elo at depth 3 (−3 infantry: 42.5%), and
one was worth nothing measurable. Now it also shoots straight ahead, up to two
squares, the nearer one empty for the further shot. What is infantry worth
now, and does its price of 1 still fit against a jeep (3), a tank (5) and
the heavy tank (15)?

**Runs** (from this folder, with the earlier experiment's runner,
`node ../2026-12-wwii-unit-values/match.js <mine> <theirs> --seed 1`, the
heavy tank slow and at 15, budget 53), in parallel:

- Depth 3, 100 games each:
  - infantry taken off, against the usual army: `-p`, `-ppp`, `-ppppp`;
  - a jeep against three infantry (`-n` vs `-ppp`);
  - a tank against five (`-r` vs `-ppppp`);
  - the heavy tank against nine (`-q` vs `-ppppppppp`), all but one of the
    army's infantry.
  The first two trades are even if the prices are right. The last is 15
  points against 9: it asks whether a whole infantry line now outweighs
  the heavy tank.
- Depth 2, 300 games: `-ppppp` against the usual army.
- `node ../2026-12-wwii-unit-values/why.js --games 30 --depth 3` →
  `why-d3.txt`: how games end now, and how many infantry finish them.

Files: `d<depth>_<mine>_vs_<theirs>.txt`.
