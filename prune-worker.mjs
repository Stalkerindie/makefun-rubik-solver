import { workerData, parentPort } from 'node:worker_threads';
import { buildPrunePdb } from './solver.mjs';
parentPort.postMessage(buildPrunePdb(workerData));
