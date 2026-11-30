import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { moveName } from './cube.mjs';
import { initTablesSubPdb, getShared } from './solver.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTablesSubPdb();
const shared = getShared();

const ids = readdirSync(I).sort();
const cubes = ids.map((id, idx) => ({ id, idx, s: readFileSync(join(I, id, 'cube.txt'), 'utf8').trim(), best: null }));

const W = 2;
const workers = [];
for (let w = 0; w < W; w++) {
  workers.push(new Worker(new URL('./search-worker.mjs', import.meta.url), { workerData: { shared } }));
}

let taskSeq = 0;
function runTasks(tasks) {
  return new Promise((resolve, reject) => {
    if (tasks.length === 0) { resolve([]); return; }
    const results = new Array(tasks.length);
    let done = 0;
    const queues = Array.from({ length: W }, () => []);
    tasks.forEach((t, i) => queues[i % W].push({ ...t, pos: i, taskId: taskSeq++ }));
    const sendNext = (wi) => {
      const q = queues[wi];
      if (q.length === 0) return;
      const t = q.shift();
      const onMsg = (msg) => {
        if (msg.taskId !== t.taskId) return;
        workers[wi].off('message', onMsg);
        results[t.pos] = { cube: t.cube, stage: t.stage, moves: msg.moves, nodes: msg.nodes };
        done++;
        if (done === tasks.length) resolve(results);
        else sendNext(wi);
      };
      workers[wi].on('message', onMsg);
      workers[wi].postMessage({ taskId: t.taskId, s: t.cube.s, stage: t.stage });
    };
    workers.forEach((w) => w.on('error', reject));
    for (let wi = 0; wi < W; wi++) sendNext(wi);
  });
}

function applyResults(results) {
  let used = 0;
  for (const r of results) {
    used += r.nodes;
    if (r.moves && (!r.cube.best || r.moves.length < r.cube.best.length)) r.cube.best = r.moves;
  }
  return used;
}

const GLOBAL_BUDGET = 26000000;
let used = 0;

// Pass 1: cheap attempts, then guarantee a solution for every cube.
used += applyResults(await runTasks(cubes.map((cube) => ({ cube, stage: { view: 'id', target: 17, budget: 20000 } }))));
used += applyResults(await runTasks(cubes.filter((c) => !c.best || c.best.length > 18).map((cube) => ({ cube, stage: { view: 'inv', target: 18, budget: 600000 } }))));
used += applyResults(await runTasks(cubes.filter((c) => !c.best).map((cube) => ({ cube, stage: { view: 'lb0', target: 18, budget: 200000 } }))));


// Pass 2: staged global allocation. Each round spends node budget only on
// cubes that can still gain, cheapest promising stages first.
const gain = (L) => 1 / ((L - 1) * (L - 1)) - 1 / (L * L);
async function runRound(specs, pred) {
  const cands = cubes.filter(pred).sort((a, b) => (gain(b.best.length) - gain(a.best.length)) || (a.idx - b.idx));
  for (let i = 0; i < cands.length; i += W) {
    if (used >= GLOBAL_BUDGET) break;
    const batch = cands.slice(i, i + W);
    const tasks = [];
    for (const cube of batch) {
      for (const sp of specs) tasks.push({ cube, stage: { view: sp.view, target: sp.target ?? cube.best.length - 1, budget: sp.budget } });
    }
    if (tasks.length) used += applyResults(await runTasks(tasks));
  }
}

const gt17 = (c) => c.best && c.best.length > 17;
const gt18 = (c) => c.best && c.best.length > 18;
const eq17 = (c) => c.best && c.best.length === 17;

const eq18 = (c) => c.best && c.best.length === 18;
await runRound([{ view: 'lb0', target: 17, budget: 700000 }], eq18);
for (let start = 2; start < 48; start += 8) {
  const probeSpecs = [];
  for (let i = start; i < Math.min(48, start + 8); i++) probeSpecs.push({ view: 'ord' + i, target: 17, budget: 20000 });
  await runRound(probeSpecs, eq18);
}
used += applyResults(await runTasks(cubes.filter((c) => !c.best).map((cube) => ({ cube, stage: { view: 'lb0', target: 18, budget: 6000000 } }))));
for (const stage of [
  { view: 'id', target: 20, budget: 2000000 },
  { view: 'inv', target: 20, budget: 2000000 },
  { view: 'id', target: 21, budget: 6000000 },
  { view: 'inv', target: 21, budget: 6000000 },
  { view: 'id', target: 22, budget: 20000000 },
]) {
  const missing = cubes.filter((c) => !c.best);
  if (missing.length === 0) break;
  used += applyResults(await runTasks(missing.map((cube) => ({ cube, stage }))));
}
await runRound([{ view: 'lb0', target: 18, budget: 6000000 }], gt18);
await runRound([{ view: 'lb1', target: 18, budget: 6000000 }], gt18);
await runRound([{ view: 'id', target: 17, budget: 3000000 }], gt17);
await runRound([{ view: 'id', target: 17, budget: 8000000 }], gt17);
await runRound([{ view: 'inv', target: 17, budget: 5000000 }, { view: 'lb0', target: 17, budget: 3000000 }, { view: 'lb1', target: 17, budget: 3000000 }], gt17);

for (const w of workers) await w.terminate();

for (const c of cubes) {
  mkdirSync(join(O, c.id), { recursive: true });
  writeFileSync(join(O, c.id, 'solution.txt'), c.best.map(moveName).join(' ') + '\n');
}
