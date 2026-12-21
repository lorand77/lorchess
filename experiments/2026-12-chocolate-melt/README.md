# Does LorFish need a melt term in Chocolate Chess?

**Yes.** With `LorFish.meltTerm` LorFish beats itself without it by about
60-65%, at every weight tried and at depth 3 as at depth 2. MELT is set to 50.

## What was tried

Chocolate Chess melts a piece left standing for 8 of its owner's moves (12 for
a pawn) one step down. LorFish's search sees a melt only as far as it looks.
`meltTerm` charges a piece with 1, 2 or 3 moves left MELT%, a quarter of that
or a ninth of what its melt costs (plan.md). A played with the term, B
without, from 8-ply openings of `tools/lorfish/openings.txt`, each opening
once with each colour (`versus.js`; every command in runs.txt).

## Results

| A's MELT | depth | games | A: won / drawn / lost | A's score |
|---|---|---|---|---|
| 25 | 2 | 100 | 47 / 31 / 22 | 62.5% |
| 50 | 2 | 100 | 47 / 30 / 23 | 62.0% |
| 100 | 2 | 100 | 46 / 34 / 20 | 63.0% |
| 50 | 3 | 48 | 24 / 14 / 10 | 64.6% |

Raw output: `d2_melt<MELT>_<first opening>.txt`, `d3_melt50_<first opening>.txt`.

- Every setting scores about the same, roughly +90 Elo. The weight matters
  little; having the term matters. 50 is the middle of the range.
- Depth 3 is a small sample (48 games, about ±13% at 95%), but it points the
  same way, so the term isn't only covering for a shallow search.
- The side with the term lets a little less melt: at depth 2, 3,228 melts
  against 3,458 for the side without it, over 300 games.

## What the games look like

Melting is heavy. Each side melts about 11 times a game at depth 2, and games
average 70-85 plies. Most of the melting comes around each side's eighth
move: only one piece can move a turn, so whatever is still on the back rank
melts together (rooks into bishops, the queen into a rook, back-rank bishops
and knights into puddles). That follows from the rules as chosen (8 moves, 12
for pawns), not from LorFish. It is worth a look in play before the timers
are called final.
