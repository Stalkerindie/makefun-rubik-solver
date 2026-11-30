import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { moveName } from './cube.mjs';
import { initTables, getShared } from './solver.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

await initTables();
const shared = getShared();

const ids = readdirSync(I).sort();
const cubes = ids.map((id) => ({ id, s: readFileSync(join(I, id, 'cube.txt'), 'utf8').trim() }));

const W = 4;
const groups = Array.from({ length: W }, () => []);
cubes.forEach((c, i) => groups[i % W].push(c));

const results = {};
await Promise.all(groups.map((group) => new Promise((resolve, reject) => {
  if (group.length === 0) { resolve(); return; }
  const w = new Worker(new URL('./search-worker.mjs', import.meta.url), {
    workerData: { shared, cubes: group },
  });
  w.on('message', (res) => { Object.assign(results, res); resolve(); });
  w.on('error', reject);
})));

for (const c of cubes) {
  const moves = results[c.id];
  mkdirSync(join(O, c.id), { recursive: true });
  writeFileSync(join(O, c.id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
