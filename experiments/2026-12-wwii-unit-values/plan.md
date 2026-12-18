# Plan: what each WWII Chess unit is worth (December 2026)

**Question.** A WWII Chess army is bought before the game from 47 points at
the prices in `src/shared/rifle10.js` (`COST`): infantry 1, jeep 3, artillery
3, tank 5, heavy tank 9, barricade 1. These are chess prices, carried over
before the units had their own rules: tank damage, artillery that shoots
over pieces, the heavy tank's range of 3, infantry that steps sideways and
shoots two squares, barricades. What is each unit worth now, measured in
infantry?

**Method.** LorFish10 plays itself at depth 2. Each side gets the usual army
(`RANDOM_ARMIES[0]`, placed at random by `randomSetup`), and one side then
loses a unit or gains barricades. Colours alternate, and a game is a draw
after 300 plies. A side's score against the full army gives the Elo the
change costs. Each unit's cost is read against the curve made by taking off
one, two and three infantry. Runner: [match.js](match.js).

**Runs** (from this folder; `<mine>` and `<theirs>` are the two sides' changes):

1. `node match.js <mine> none --games 300 --depth 2 --seed 1`, for `none`
   (a check: it should come out near 50%), `-p`, `-pp`, `-ppp`, `-n`, `-b`,
   `-r`, `-q`, `+**` and `+****`, saved to `d2_<mine>_vs_none.txt`.
   Expectation: a tank and a heavy tank lose nearly every game, so their
   cost runs off the end of the infantry curve. Runs 2 and up trade them
   against infantry to fix them.
   (The barricade runs wrote files named with `*`, which the VMware share
   can't hold; they were lost, and rerun in step 3 with `x` in the name.)
   Result: only the heavy tank matters. Without it a side scores 6% (−483
   Elo). Without a tank, an artillery, a jeep or up to three infantry it
   scores 46–52%, within the noise of the `none` check (48.5%).
2. `node why.js --games 30` → `why-d2.txt`: how those games end. All 30
   ended with an HQ captured, 24 of them by a heavy tank, some by ply 12
   with nearly the whole army still on the board. At depth 2 the game is
   the heavy tank hunting the HQ. Does that hold at depth 3?
3. In parallel:
   - depth 3, 120 games each: `-ppp`, `-n`, `-b`, `-r`, `-q` against `none`
     → `d3_<mine>_vs_none.txt`;
   - depth 2, 300 games each: `+**` and `+****` against `none`, and the
     heavy tank against two tanks, three tanks, and six jeeps and
     artillery (`-q` against `-rr`, `-rrr`, `-nnnbbb`).

   Result: the heavy tank is worth more than three tanks (the side
   without it scores 15% against a side without three tanks, 22.5%
   against two, 17.8% against three jeeps and three artillery).
   Barricades change nothing (49.5% with two, 47.5% with four). At depth
   3 the other units begin to count, about 40–65 Elo each for a tank,
   an artillery, a jeep or three infantry, too close to tell apart in 120
   games; the heavy tank still costs 483.
4. Since one heavy tank outweighs 15 points of other units, and a setup
   may buy as many as it likes: does an army of heavy tanks beat the
   usual one? `match.js` learns to add units (`+qq`) and refuses any army
   the game would refuse. In parallel:
   - `-nnnbbb+qq` (three heavy tanks for the jeeps and artillery) and
     `-ppppppppnnnbbbrr+qqqq` (five heavy tanks and two infantry), both
     47 points, against `none`: 300 games at depth 2, 100 at depth 3;
   - `why.js` at depth 2 (a rerun of step 2, seeded, to save its output)
     and at depth 3 → `why-d2.txt`, `why-d3.txt`.

   Result: three heavy tanks score 72.5% (depth 2) and 75.5% (depth 3),
   five score 95.2% and 90.5%. Buying heavy tanks wins.
5. The user chose to raise the heavy tank's price. `match.js --price P`
   tries it at P points with the budget moved by as much (so the usual
   army still costs the whole budget). Against `none`, in parallel:
   - depth 2, 300 games: at 15 (budget 53) no heavy tank (`-q+rrr`), two
     (`-nnnbb+q`), three (`-ppnnnbbbrr+qq`); at 20 (budget 58) none
     (`-q+rrrr`) and two (`-pppppnnnbb+q`); at 12 (budget 50) two
     (`-nnnb+q`) and three (`-ppppppnnnbbb+qq`);
   - depth 3, 100 games: at 15 none and two, at 20 two.
   → `d<depth>_price<P>_<mine>_vs_none.txt`. The price to pick: the lowest
   at which a second heavy tank no longer beats the usual army at depth 3.
6. 15 it is. A last check at depth 3: three heavy tanks at 15, 100 games.
