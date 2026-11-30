import { workerData, parentPort } from 'node:worker_threads';
import { buildPdbInto } from './solver.mjs';
buildPdbInto(workerData.sab);
parentPort.postMessage('done');
