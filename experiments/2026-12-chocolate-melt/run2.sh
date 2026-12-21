#!/bin/bash
# Step 3 of plan.md: MELT 50 (now the default) against 0 at depth 3, six
# processes of 8 games, waited for in this same shell.
cd "$(dirname "$0")/../.."
for f in 0 4 8 12 16 20; do
  node experiments/2026-12-chocolate-melt/versus.js --a '{"MELT":50}' --b '{"MELT":0}' --depth 3 --games 8 --first $f > experiments/2026-12-chocolate-melt/d3_melt50_$f.txt 2>&1 &
done
wait
echo done
