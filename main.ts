import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { moveName } from './cube.mjs';
import { initTablesSubPdbPar, getShared } from './solver.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const W = 2;
const workers = [];
for (let w = 0; w < W; w++) {
  const worker = new Worker(new URL('./search-worker.mjs', import.meta.url));
  worker.setMaxListeners(64);
  workers.push(worker);
}
await initTablesSubPdbPar();
const shared = getShared();
for (const w of workers) w.postMessage({ type: 'init', shared });

const ids = readdirSync(I).sort();
const cubes = ids.map((id, idx) => ({ id, idx, s: readFileSync(join(I, id, 'cube.txt'), 'utf8').trim(), best: null }));

let taskSeq = 0;
function runTasks(tasks) {
  return new Promise((resolve, reject) => {
    if (tasks.length === 0) { resolve([]); return; }
    const results = new Array(tasks.length);
    let done = 0;
    const queues = Array.from({ length: W }, () => []);
    const loads = new Array(W).fill(0);
    const order = tasks.map((t, i) => i).sort((a, b) => (tasks[b].stage.budget - tasks[a].stage.budget) || (a - b));
    for (const i of order) {
      let wi = 0;
      for (let w = 1; w < W; w++) {
        if (loads[w] < loads[wi] || (loads[w] === loads[wi] && queues[w].length <= queues[wi].length)) wi = w;
      }
      queues[wi].push({ ...tasks[i], pos: i, taskId: taskSeq++ });
      loads[wi] += tasks[i].stage.budget;
    }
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
used += applyResults(await runTasks(cubes.map((cube) => ({ cube, stage: { view: 'id', target: 17, budget: 10000 } }))));
used += applyResults(await runTasks(cubes.filter((c) => !c.best || c.best.length > 18).map((cube) => ({ cube, stage: { view: 'inv', target: 18, budget: 450000 } }))));


// Pass 2: staged global allocation. Each round spends node budget only on
// cubes that can still gain, cheapest promising stages first.
const gain = (L) => 1 / ((L - 1) * (L - 1)) - 1 / (L * L);
async function runRound(specs, pred) {
  const cands = cubes.filter(pred).sort((a, b) => (gain(b.best.length) - gain(a.best.length)) || (a.idx - b.idx));
  for (let i = 0; i < cands.length; i += W) {
    if (used >= GLOBAL_BUDGET) break;
    const batch = cands.slice(i, i + W).filter(pred);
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
await runRound([{ view: 'lb0', target: 17, budget: 250000 }], eq18);
for (let start = 2; start < 48; start += 8) {
  const probeSpecs = [];
  for (let i = start; i < Math.min(48, start + 8); i++) probeSpecs.push({ view: 'ord' + i, target: 17, budget: 7000 });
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
for (let start = 2; start < 48; start += 8) {
  const probeSpecs = [];
  for (let i = start; i < Math.min(48, start + 8); i++) probeSpecs.push({ view: 'ord' + i, target: 17, budget: 3000 });
  await runRound(probeSpecs, gt17);
}

for (const w of workers) await w.terminate();

for (const c of cubes) {
  mkdirSync(join(O, c.id), { recursive: true });
  writeFileSync(join(O, c.id, 'solution.txt'), c.best.map(moveName).join(' ') + '\n');
}
