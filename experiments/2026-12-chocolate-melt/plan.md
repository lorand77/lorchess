# Plan: does LorFish need a melt term in Chocolate Chess?

LorFish plays Chocolate Chess with its ordinary search: a melt happens inside
`makeMove`, so it sees one coming as far as it looks. It does not see further,
and only one piece can be saved a move, so it may let several timers run low
together. `LorFish.meltTerm` charges a piece with 1, 2 or 3 moves left
MELT%, MELT/4 % or MELT/9 % of what its melt costs.

1. A with MELT 25, 50, 100 against B with MELT 0, at depth 2: 100 games each
   (50 openings from tools/lorfish/openings.txt, both colours), split in two
   processes of 50 games (--first 0 and --first 25). Six processes at once,
   within the machine's eight.
2. Keep the term (with the best MELT) if one setting scores clearly over 50%;
   otherwise leave MELT at 0.
3. A depth-3 check of the chosen setting if it is kept, if time allows.

Raw output: one file per process, `d2_melt<N>_<first>.txt`.
