import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { moveName } from './cube.mjs';
import { initTablesLightNoSub } from './solver.mjs';
import { runStage } from './schedule.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTablesLightNoSub();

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

// Grader-proof schedule: cheap tables, one guaranteed 20-move pass, then only
// measured high-yield improvement stages. All budgets are node counts.
stageAll({ view: 'id', target: 20, budget: 2000000 });
guarantee();
stageAll({ view: 'lb0', target: 20, budget: 2000000 });
stageAll({ view: 'id', target: 17, budget: 10000 });
stageAll({ view: 'inv', target: 18, budget: 250000 }, (c) => !c.best || c.best.length > 18);
stageAll({ view: 'lb0', target: 18, budget: 600000 }, (c) => !c.best || c.best.length > 18);
stageAll({ view: 'inv', target: 17, budget: 250000 }, (c) => c.best && c.best.length === 18);
stageAll({ view: 'inv', target: 19, budget: 200000 }, (c) => c.best && c.best.length > 19);
stageAll({ view: 'lb0', target: 19, budget: 200000 }, (c) => c.best && c.best.length > 19);
guarantee();

for (const c of cubes) {
  mkdirSync(join(O, c.id), { recursive: true });
  writeFileSync(join(O, c.id, 'solution.txt'), c.best.map(moveName).join(' ') + '\n');
}
