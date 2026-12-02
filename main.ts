import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { moveName } from './cube.mjs';
import { initTablesDist7Only } from './solver.mjs';
import { runStage } from './schedule.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTablesDist7Only();

const ids = readdirSync(I).sort();
const cubes = ids.map((id, idx) => ({ id, idx, s: readFileSync(join(I, id, 'cube.txt'), 'utf8').trim(), best: null }));

function runTasks(tasks) {
  const results = new Array(tasks.length);
  const order = tasks.map((t, i) => i).sort((a, b) => (tasks[b].stage.budget - tasks[a].stage.budget) || (a - b));
  for (const i of order) {
    const t = tasks[i];
    const r = runStage(t.cube.s, t.stage);
    results[i] = { cube: t.cube, stage: t.stage, moves: r.moves, nodes: r.nodes };
  }
  return results;
}

function applyResults(results) {
  let used = 0;
  for (const r of results) {
    used += r.nodes;
    if (r.moves && (!r.cube.best || r.moves.length < r.cube.best.length)) r.cube.best = r.moves;
  }
  return used;
}

function stageAll(stage, pred = () => true) {
  return applyResults(runTasks(cubes.filter(pred).map((cube) => ({ cube, stage }))));
}

function stageEach(specs, pred = () => true) {
  let used = 0;
  for (const cube of cubes.filter(pred)) {
    for (const stage of specs) {
      if (!pred(cube)) break;
      used += applyResults(runTasks([{ cube, stage }]));
    }
  }
  return used;
}

function ordSpecs(target, budget, start = 2, end = 32) {
  const specs = [];
  for (let i = start; i < end; i++) specs.push({ view: 'ord' + i, target, budget });
  return specs;
}

function guarantee() {
  for (const stage of [
    { view: 'id', target: 22, budget: 200000 },
    { view: 'lb0', target: 22, budget: 2000000 },
    { view: 'id', target: 20, budget: 6000000 },
    { view: 'inv', target: 20, budget: 6000000 },
    { view: 'id', target: 21, budget: 6000000 },
    { view: 'inv', target: 21, budget: 6000000 },
    { view: 'id', target: 22, budget: 20000000 },
  ]) {
    if (cubes.every((c) => c.best)) break;
    stageAll(stage, (c) => !c.best);
  }
}

// Single-process dist7 schedule: measured stages only, deterministic node
// budgets. The lb5 probe sits between two lb0 depths for unsolved cubes.
stageAll({ view: 'id', target: 17, budget: 5000 });
stageAll({ view: 'inv', target: 18, budget: 410000 }, (c) => !c.best || c.best.length > 18);
stageAll({ view: 'lb0', target: 17, budget: 230000 }, (c) => c.best && c.best.length === 18);
stageEach(ordSpecs(17, 7000), (c) => c.best && c.best.length === 18);
stageEach(ordSpecs(18, 13000), (c) => !c.best);
stageAll({ view: 'lb0', target: 18, budget: 900000 }, (c) => !c.best);
stageAll({ view: 'lb5', target: 18, budget: 500000 }, (c) => !c.best);
stageAll({ view: 'lb0', target: 18, budget: 2000000 }, (c) => !c.best);
stageAll({ view: 'lb0', target: 20, budget: 250000 }, (c) => !c.best);
guarantee();

// d1=14 orbit stage: one representative per UD-symmetry orbit (the most
// expensive minimum-exactDist1 orbit last), hard per-representative and
// per-cube node budgets, only for cubes still at 18 moves.
let orbitLeft = 3600000;
for (const cube of cubes) {
  if (!cube.best || cube.best.length !== 18 || orbitLeft <= 0) continue;
  let left = Math.min(1800000, orbitLeft);
  for (let i = 0; i < 6; i++) {
    if (cube.best.length < 18 || left <= 0) break;
    const cap = Math.min(900000, left);
    const used = applyResults(runTasks([{ cube, stage: { view: 'rep' + i, target: 17, budget: cap, d1only: 14 } }]));
    left -= used;
    orbitLeft -= used;
  }
}

for (const c of cubes) {
  mkdirSync(join(O, c.id), { recursive: true });
  writeFileSync(join(O, c.id, 'solution.txt'), c.best.map(moveName).join(' ') + '\n');
}
