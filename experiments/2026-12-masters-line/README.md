# White plays what won most, Black plays what most people played

One game built from real ones: at each move White takes the move that won
most often in that position, Black the move played most. The games are the
masters database of Lichess's opening explorer, about 3 million, read on
24 December 2026. (Its ordinary-player database now needs a login token;
`line.js --db lichess` uses one from `LICHESS_TOKEN`. Not tried.)

**The best line comes from asking that White's move was played in at least
10% of the games that reached the position.** It runs into
[Rozum - Popov, 2024](https://explorer.lichess.ovh/masters/pgn/eOeuS7pF),
which White won:

    1.Nf3 Nf6 2.g3 g6 3.b3 Bg7 4.Bb2 O-O 5.Bg2 d6 6.d4 Nbd7 7.O-O e5
    8.dxe5 Ng4 9.Qd2 Ngxe5 10.Nxe5 Nxe5 11.c4 Rb8 12.Nc3 Be6 13.h3 a6 ...

## What "won most often" is taken to mean

| White's move | Starts | White's win rate by move 8 | Ends in |
|---|---|---|---|
| best win rate, 10% of the position's games or more | 1.Nf3 Nf6 2.g3 g6 3.b3 | 44.3% (402 games) | a White win |
| best win rate, any number of games (or 10) | 1.Na3 d5 2.f4 | 100% (1 game) | a White win |
| best win rate, 100 games or more | 1.g3 d5 2.f4 | 40.2% (97 games) | a draw |
| best win rate, 1,000 games or more (or 10,000) | 1.g3 d5 2.Bg2 Nf6 3.Nf3 | 23.9% (205 games) | a draw |
| most wins in total | 1.e4 c5 2.Nf3 d6 3.d4 | 16.6% (16,740 games) | a draw |

Fixed minimums drop to a tenth when no move reaches them. A draw is not a win.

- With no minimum the answer is noise: 1.Na3 "wins" 45%, of 20 games, and
  from move 2 the line only repeats one game (Trent - Chiaretti, 2004).
- Most wins in total is close to most played, so White gets the main line of
  the Najdorf, where strong players mostly draw.
- A fixed minimum is too loose early and too strict later: it soon leaves
  White one move to choose from, however badly that move has done.

## A better game to look at

`mates.js` looks for real White wins that keep to one of the lines (minimums
of 5, 10, 15, 20 and 30%). It found 220 and replayed the 90 that kept to a
line longest: none ends in mate. The pick is Korotylev - Grischuk, Russian
Championship 2004 (2596 against 2704, `games/pphANvfm.pgn`). It keeps to the
30% line up to 13.Bc2. Stockfish has White at -0.9 at worst (move 23) and
+8.5 at the end. Karpov - Shirov 1999 (rapid) is the steadiest win: White is
never worse. In Jussupow - Hjartarson 1993 White was at -1.6 on the way.

## What it does not show

That these are the best moves. A win rate also measures who played the move
and against whom, and the highest of several rates is partly luck. In the 10%
line the numbers mean something up to move 8; move 10 rests on 13 games, and
from move 14 it follows a single game. No engine has checked that line.

## Files

`line.js` (its header has the options), one output per run (`share10.txt`,
`wins.txt`, `min1.txt` to `min10000.txt`), and `explorer-masters.json`, every
answer the explorer gave `line.js`, so a rerun gives the same lines without the network. `mates.js`
and `mates.txt` are the search for a better game; `check.js` is the Stockfish
check, its output beside each game in `games/`.
