# Rubik Solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Stalkerindie/makefun-rubik-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Stalkerindie/makefun-rubik-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A deterministic two-phase Rubik's cube solver written from scratch in plain JavaScript for Node 22. It reads 54-letter facelet strings in Kociemba order (U, R, F, D, L, B) and writes near-optimal half-turn-metric solutions.

## How it works

- Cubie representation with integer coordinates: twist, flip and slice coordinates for phase 1; corner, UD-edge and slice-edge permutations for phase 2.
- Move tables, pruning tables, an exact phase-1 distance table up to depth 8, and a corner-plus-edge-subset pattern database are generated at startup into typed arrays.
- Phase 1 is enumerated by increasing depth with canonical move pruning; phase-2 candidates are evaluated in chunks sorted by their phase-2 lower bound, and phase 2 is solved optimally inside the subgroup.
- Every cube is tried in 48 views (24 rotations times inverse), ranked by a cheap phase-1 lower bound, under a deterministic node budget — the program never reads the clock, so repeated runs are byte-identical.
- Cubes are distributed over four worker threads that share the generated tables through SharedArrayBuffer; table generation itself overlaps the pattern-database build in a separate worker.

## Run it

```sh
MAKEFUN_INPUT_DIR=/input MAKEFUN_OUTPUT_DIR=/output node --experimental-strip-types main.ts
```

## Layout

- `main.ts` — entry point: builds tables, fans cubes out to workers, writes solutions
- `cube.mjs` — cubie cube representation and facelet conversion
- `solver.mjs` — coordinates, generated tables, two-phase search
- `schedule.mjs` — per-cube view ranking and deterministic budget schedule
- `search-worker.mjs` — worker that solves its share of cubes
- `pdb-worker.mjs` — worker that builds the pattern database in parallel
