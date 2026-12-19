# What each WWII Chess unit is worth (December 2026)

**Question.** A WWII Chess army is bought from 47 points at chess prices
(`COST` in `src/shared/rifle10.js`): infantry 1, jeep 3, artillery 3, tank 5,
heavy tank 9, barricade 1. The units have had their own rules since then:
tank damage, artillery that shoots over pieces, the heavy tank's range of 3,
infantry that steps sideways and shoots two squares, and barricades. What is
each unit worth now? The plan, and the order the runs were made in, are in
[plan.md](plan.md).

**Answer.** The prices are wrong in one place that matters: the heavy tank.
One heavy tank outweighs three tanks (15 points), and the game turns on it.
In 30 games at each depth, 24 (depth 2) and 22 (depth 3) ended with a heavy
tank taking the HQ. With no cap on how many a setup may buy, five heavy
tanks and two infantry (47 points) beat the usual army 95% of the time at
depth 2 and 90.5% at depth 3. Buying heavy tanks is the winning strategy.

Next to that, everything else is small:

- At depth 3, a tank, an artillery, a jeep and three infantry each cost
  about 40 to 65 Elo. That puts each near three infantry, but 120 games
  can't tell them apart.
- At depth 2 they cost nothing measurable: the heavy tank decides the game
  before the rest of the army takes part.
- Barricades change nothing either way.

At 15 points (budget 53), two or three heavy tanks no longer beat the usual
army at depth 3, so the heavy tank now costs 15 (see "Price").

## Method

LorFish10 plays itself ([match.js](match.js)). Both sides get the usual army
(`RANDOM_ARMIES[0]`), placed at random by `randomSetup`. One side's army is
then changed: units taken off at random, or units or barricades put on. Any
army the game would refuse (over 47 points, say) is not played. Colours
alternate, a game is a draw at 300 plies, and every run uses seed 1. The
score is the changed side's; the range in brackets is a 95% interval.

## Results

A unit taken off one side, against the usual army (`d<depth>_<change>_vs_none.txt`):

| Change | Depth 2, 300 games | Elo | Depth 3, 120 games | Elo |
|---|---|---:|---|---:|
| none (check) | 48.5% (42.9–54.1) | −10 | | |
| −1 infantry | 52.2% (46.6–57.8) | +15 | | |
| −2 infantry | 48.2% (42.6–53.7) | −13 | | |
| −3 infantry | 50.2% (44.6–55.8) | +1 | 42.5% (34.7–50.3) | −53 |
| −jeep | 46.5% (40.9–52.1) | −24 | 40.8% (32.8–48.9) | −64 |
| −artillery | 45.7% (40.2–51.1) | −30 | 42.5% (34.5–50.5) | −53 |
| −tank | 47.0% (41.4–52.6) | −21 | 44.2% (36.0–52.3) | −41 |
| −heavy tank | **5.8%** (3.3–8.4) | **−483** | **5.8%** (2.5–9.1) | **−483** |
| +2 barricades | 49.5% (43.9–55.1) | −3 | | |
| +4 barricades | 47.5% (42.0–53.0) | −17 | | |

The heavy tank against other units, both sides short (depth 2, 300 games):

| Side without the heavy tank, against a side without | Score | Elo |
|---|---|---:|
| two tanks (10 points) | 22.5% (17.9–27.1) | −215 |
| three jeeps and three artillery (18 points) | 17.8% (13.6–22.1) | −265 |
| three tanks (15 points) | 15.0% (11.0–19.0) | −301 |

Armies of heavy tanks, all 47 points, against the usual army:

| Army | Depth 2, 300 games | Elo | Depth 3, 100 games | Elo |
|---|---|---:|---|---:|
| 3 heavy tanks, 10 infantry, 2 tanks (`-nnnbbb+qq`) | 72.5% (67.5–77.5) | +168 | 75.5% (67.7–83.3) | +196 |
| 5 heavy tanks, 2 infantry (`-ppppppppnnnbbbrr+qqqq`) | **95.2%** (92.8–97.6) | **+518** | **90.5%** (85.0–96.0) | **+392** |

How the games end ([why.js](why.js), the usual army on both sides, 30 games
each, in [why-d2.txt](why-d2.txt) and [why-d3.txt](why-d3.txt)):

- **Depth 2:**
  - All 30 games ended with an HQ captured, 24 of them by a heavy tank.
  - Several ended by ply 28, one at ply 12, with nearly both armies still on
    the board.
  - The winner was ahead on material at the end in 23 of 30.
- **Depth 3:**
  - Games ran longer, mostly 120 to 230 plies.
  - 26 ended with an HQ captured, 22 of those by a heavy tank. 3 reached the
    300-ply cap and 1 ended by threefold repetition.
  - The winner was ahead on material in 25 of 26.

A depth-3 game took about 15 s with ten running at once, a depth-2 game about 2 s.

## Why the heavy tank

- It moves and shoots like a queen, up to 3 squares, so it threatens the HQ
  from many squares at once.
- Its armour means a light shot only damages it. To kill it outright takes a
  tank, an artillery or another heavy tank.
- There is no check, so an HQ that stands where a heavy tank can reach it is
  simply taken.

Two heavy tanks against one HQ is a double threat a short search can't parry.

## Price

`match.js --price P` charges P for the heavy tank and moves the budget by
as much, so the usual army still costs the whole budget. Every army below
spends the whole budget. Scores are against the usual army
(`d<depth>_price<P>_<change>_vs_none.txt`):

| Price (budget) | Heavy tanks | Depth 2, 300 games | Depth 3, 100 games |
|---|---|---|---|
| 12 (50) | 2 (`-nnnb+q`) | 57.7% (52.1–63.2) | |
| 12 (50) | 3 (`-ppppppnnnbbb+qq`) | 85.2% (81.2–89.2) | |
| 15 (53) | 0 (`-q+rrr`) | 26.3% (21.4–31.2) | 30.0% (22.8–37.2) |
| 15 (53) | 2 (`-nnnbb+q`) | 61.7% (56.2–67.1) | **51.5%** (42.6–60.4) |
| 15 (53) | 3 (`-ppnnnbbbrr+qq`) | 71.7% (66.6–76.7) | **45.0%** (36.1–53.9) |
| 20 (58) | 0 (`-q+rrrr`) | 31.5% (26.3–36.7) | |
| 20 (58) | 2 (`-pppppnnnbb+q`) | 66.5% (61.2–71.8) | 53.0% (43.8–62.2) |

- **Depth 3, at 15:** a second or a third heavy tank is about an even
  trade, against 75.5% and 90.5% at 9.
- **Depth 2:** no price tried makes them even. LorFish there plays little
  but the heavy tank, so whatever it gives up for one costs it nothing.
- **The first heavy tank:** still worth more than three tanks, at either
  depth. Every army has one, so this unbalances nothing.

## Limitations

- **LorFish isn't a strong player.** At depth 2 it plays the heavy tank
  well and hardly uses the rest of its army; people may value the units
  differently. Depth 3 moves the other units toward mattering, so their
  costs here are lower bounds.
- **LorFish values units at chess prices.** Its evaluation (p100, n300,
  b330, r500, q800) shapes what it trades and what it guards.
- **Barricades are understated.** LorFish never shoots one (wrong, as
  experiments/2026-12-wwii-barricade-shots found later: it does), so their worth
  as cover the enemy has to clear is not tested.
- **The smaller units can't be told apart.** 120 games at depth 3 don't
  separate a jeep, an artillery, a tank and three infantry. That takes
  roughly a thousand games each, about a day of computing at depth 3.
- **No human games.**

The first two barricade runs wrote files with `*` in the name, which the
VMware share can't hold. They were lost and run again with `x` in the name
(`d2_+xx_vs_none.txt`, `d2_+xxxx_vs_none.txt`). Two ghost entries
(`d2_+**_vs_none.tx`, `d2_+****_vs_none.tx`) may still show here until the
share forgets them. Delete them from the Windows side if they stay.

## Not done

- Fine prices for the jeep, artillery, tank and infantry.
- LorFish10 still values the heavy tank at a chess queen's 800 against a
  tank's 500, though it is worth more than three tanks; it may trade it too
  readily.

## What came of it

The heavy tank costs 15 and the budget is 53 (`COST` and `BUDGET` in
`src/shared/rifle10.js`). The usual army still costs exactly the budget.
The random army with two heavy tanks became `ppppppppppbrrqq`: three jeeps
and two artillery for the second heavy tank.
