#!/bin/bash
# Step 1 of plan.md: six processes, waited for in this same shell.
cd "$(dirname "$0")/../.."
for m in 25 50 100; do
  for f in 0 25; do
    node experiments/2026-12-chocolate-melt/versus.js --a "{\"MELT\":$m}" --games 50 --first $f > experiments/2026-12-chocolate-melt/d2_melt${m}_$f.txt 2>&1 &
  done
done
wait
echo done
