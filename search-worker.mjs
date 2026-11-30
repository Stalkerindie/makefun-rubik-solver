import { workerData, parentPort } from 'node:worker_threads';
import { Cube } from './cube.mjs';
import * as S from './solver.mjs';
import { solveCube } from './schedule.mjs';
S.initFromShared(workerData.shared);
const results = {};
for (const item of workerData.cubes) {
  results[item.id] = solveCube(item.s);
}
parentPort.postMessage(results);
