# Does LorFish10 shoot barricades, and should it be told to?

Run 2026-12-19. The plan is in [plan.md](plan.md), every command in
[runs.txt](runs.txt), the raw output in the `d2_*.txt` and `d3_*.txt` files.

## Answer

- **LorFish10 already shoots barricades down.** Earlier notes said it never
  does. With the term off, each side shot about 0.6 barricades a game with
  two barricades each, and about 1.1 with four, in 62% and 82% of games.
  A barricade is worth nothing in its evaluation, but the search sees what
  an open line then hits.
- **A term for the shots a barricade blocks doesn't help.** At depth 2 no
  setting scored outside the noise. At depth 3, at the strongest setting
  (100), it broke even with two barricades a side and lost about 50 Elo
  with four.
- **Decision:** `LorFish10.BLOCKED` stays 0. The term (`LorFish10.blocking`)
  stays in the code, off and tested, so these runs can be repeated.

## The term

For each barricade, along each of the eight lines through it: the first
piece behind it, within three squares. If that is a tank (ranks and files,
reach four), a heavy tank (any line, reach three) or infantry (forward,
reach two), and the first piece beyond the barricade, still within reach,
is an enemy unit, the barricade blocks one of that side's shots. The
evaluation takes `BLOCKED` centipawns off the side for each.

## Results

A plays with the term at the value given; B plays with it off. Both sides
get the same army, placed at random, barricades on the front rank. Colours
alternate.

Two barricades a side (`ppppppppnnnbbbrrq**`):

| Run | Games | A's score (95%) | Elo | Barricades shot, A / B |
|---|---|---|---|---|
| d2, off (baseline) | 300 | 47.3% (41.8–52.8) | −19 | 173 / 173 |
| d2, 30 | 300 | 49.5% (43.9–55.1) | −3 | 143 / 169 |
| d2, 60 | 300 | 48.0% (42.4–53.6) | −14 | 142 / 174 |
| d2, 100 | 300 | 52.0% (46.5–57.5) | +14 | 140 / 202 |
| d3, 100 (4 seeds) | 160 | 51.9% (+66 =34 −60) | +13 | 159 / 187 |

Four barricades a side (`ppppppnnnbbbrrq****`):

| Run | Games | A's score (95%) | Elo | Barricades shot, A / B |
|---|---|---|---|---|
| d2, off (baseline) | 300 | 45.2% (39.6–50.7) | −34 | 335 / 311 |
| d2, 30 | 300 | 52.2% (46.6–57.7) | +15 | 315 / 343 |
| d2, 60 | 300 | 48.8% (43.2–54.5) | −8 | 299 / 330 |
| d2, 100 | 300 | 53.7% (48.1–59.2) | +26 | 315 / 406 |
| d3, 100 (4 seeds) | 160 | 42.8% (+53 =31 −76) | −50 | 310 / 365 |

The depth-3 seeds, one by one: two barricades 55.0, 52.5, 50.0, 50.0%;
four barricades 51.2, 32.5, 48.8, 38.8%.

## Reading it

- **The noise is wide.** The baselines are LorFish10 against an identical
  copy, yet they scored 47.3% and 45.2%. Nothing at depth 2 is further from
  50% than that.
- **The term changes who shoots, not how well.** With it on, A shoots a
  few *fewer* barricades and B shoots more. Probably A keeps the
  barricades that block B's shots, so B ends up shooting them, rather than
  A clearing its own lines. The games weren't inspected to confirm it.
- **Depth 3 is where it matters.** That's the depth the Intermediate and
  Advanced levels search around. There, with four barricades, the term cost
  about 50 Elo, and two of the four seeds were clearly worse.

## Limits

- **Self-play only.** People may use barricades differently from LorFish,
  for instance walling in their HQ, and the term might matter more against
  that.
- **Front-rank barricades only.** Every army here was placed as a random
  setup places one. Barricades a person puts elsewhere weren't tested.
- **One term tried.** Other ways to value a barricade, such as counting the
  squares it shuts off, weren't.
