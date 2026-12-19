# Plan: does LorFish10 play barricades better if it is told what they block?

## Question

Earlier notes (docs/design.md, experiments/2026-12-wwii-unit-values) said
LorFish10 never shoots a barricade down, because a barricade is worth
nothing in its evaluation. Is that so, and does a term that counts a
barricade against the side whose shot it blocks make LorFish10 stronger?

## The term

`LorFish10.BLOCKED` (centipawns, 0 = off) and `LorFish10.blocking(squares, x)`
in src/shared/lorfish10.js. For each barricade, along each of the eight
lines through it: the first piece behind it, within three squares. If that
is a tank (ranks and files, reach four), a heavy tank (any line, reach three)
or infantry (forward lines only, reach two), and the first piece beyond the
barricade, still within the shooter's reach, is an enemy unit, the
barricade blocks one shot of that side. The evaluation takes
`BLOCKED` off for each blocked shot, so a barricade standing in a side's
way is worth shooting down.

## Runs

`versus.js` (this folder): LorFish10 with `--a`'s settings against
LorFish10 with `--b`'s (default: the current ones). Both sides get the
same army, placed as Rifle10.randomSetup places one (barricades on the
front rank); colours alternate; 300 plies is a draw; seeded. It also counts
the barricades each side shoots down.

1. Depth 2, 300 games each, with two barricades a side (the random setups'
   fifth army, `ppppppppnnnbbbrrq**`) and with four (`ppppppnnnbbbrrq****`,
   53 points too): the term off against itself (a baseline: how often
   barricades are shot now, and how far from 50% the noise goes), and at
   30, 60 and 100.
2. Depth 3, 160 games per army (four seeds of 40, run in parallel), at
   whichever setting looks best at depth 2.

Every run is listed in `runs.txt` (output file, then arguments) and was
started from the repository root with a shell loop, one process a line:

    while read out rest; do node experiments/2026-12-wwii-barricade-shots/versus.js $rest > experiments/2026-12-wwii-barricade-shots/$out & done < experiments/2026-12-wwii-barricade-shots/runs.txt

(The depth-3 lines were fed in through `grep "^d3_" runs.txt |`, which runs
the loop in a subshell: the processes ran to the end, but the shell's `wait`
returned at once, so their finish was watched for separately.)

## Decision rule

Adopt a non-zero `BLOCKED` only if it scores clearly above 50% (the 95%
interval above 50%) at depth 3 on the armies with barricades, or above 50%
at both depths and both armies. Otherwise leave it at 0 and record that
LorFish already shoots barricades.
