# Plan: a slow heavy tank (December 2026)

**Question.** [2026-12-wwii-unit-values](../2026-12-wwii-unit-values/README.md)
found that the heavy tank decided WWII Chess by raiding the HQ. It was priced
up from 9 to 15 (budget 53), which made extra heavy tanks an even trade at
depth 3. Now it is also slow: it moves at most two squares (`HEAVY_MOVE`)
but still shoots three (`HEAVY_RANGE`). Is it still worth more than its
price, and can the price come back down?

**Runs** (from this folder, with the earlier experiment's runner,
`node ../2026-12-wwii-unit-values/match.js <mine> none --price P --seed 1`),
in parallel:

- At 15 (budget 53), depth 3, 100 games each:
  - `-q`: the heavy tank's own worth (it cost 483 Elo when it was fast);
  - `-q+rrr`: three tanks in its place (30% when fast);
  - `-nnnbb+q`: two heavy tanks (51.5% when fast);
  - `-ppnnnbbbrr+qq`: three heavy tanks (45% when fast).
- At 9 (budget 47), depth 3, 100 games each: three heavy tanks
  (`-nnnbbb+qq`, 75.5% when fast) and five (`-ppppppppnnnbbbrr+qqqq`,
  90.5% when fast).
- At 12 (budget 50), depth 3, 100 games each: two (`-nnnb+q`) and three
  (`-ppppppnnnbbb+qq`).
- At 15, depth 2, 300 games: two heavy tanks (`-nnnbb+q`, 61.7% when fast).
- `node ../2026-12-wwii-unit-values/why.js --games 30 --depth 3` →
  `why-d3.txt`: how games end now (22 of 30 by a heavy tank when fast).

Files: `d<depth>_price<P>_<mine>_vs_none.txt`.

**Expectation.** The heavy tank still matters most, but less. The price to
keep is the lowest at which armies of heavy tanks score about 50% at depth 3.
