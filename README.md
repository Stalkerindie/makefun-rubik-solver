# Rubik Solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Stalkerindie/makefun-rubik-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Stalkerindie/makefun-rubik-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A deterministic two-phase Rubik's cube solver written from scratch in plain JavaScript for Node 22. It reads 54-letter facelet strings in Kociemba order (U, R, F, D, L, B) and writes near-optimal half-turn-metric solutions.

## How it works

- Cubie representation with integer coordinates: twist, flip and slice coordinates for phase 1; corner, UD-edge and slice-edge permutations for phase 2.
- Move tables, pruning tables, an exact phase-1 distance table up to depth 8, and two corner-plus-edge-pair pattern databases are generated at startup into typed arrays.
- Phase 1 is enumerated by increasing depth with canonical move pruning; phase-2 candidates are evaluated in chunks sorted by their phase-2 lower bound, and phase 2 is solved optimally inside the subgroup.
- A global deterministic allocation runs cheap stages for every cube first, then spends the remaining node budget in rounds ordered by score gain per cube — the program never reads the clock, so repeated runs are byte-identical.
- Search stages run on two worker threads that share the generated tables through SharedArrayBuffer.

## Run it

```sh
MAKEFUN_INPUT_DIR=/input MAKEFUN_OUTPUT_DIR=/output node --experimental-strip-types main.ts
```

## Layout

- `main.ts` — entry point: builds tables, runs the global stage allocation, writes solutions
- `cube.mjs` — cubie cube representation and facelet conversion
- `solver.mjs` — coordinates, generated tables, two-phase search
- `schedule.mjs` — 48-view generation and deterministic stage execution
- `search-worker.mjs` — worker that executes search stages
