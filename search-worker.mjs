import { workerData, parentPort } from 'node:worker_threads';
import * as S from './solver.mjs';
import { runStage } from './schedule.mjs';
S.initFromShared(workerData.shared);
S.setUsePdb(false);
S.setUseSmall(true);
S.setUseDist(true);
S.setUseSubPdb(true);
S.setOrderChildren(false);
S.setChunkSize(3000);
parentPort.on('message', (task) => {
  const r = runStage(task.s, task.stage);
  parentPort.postMessage({ taskId: task.taskId, moves: r.moves, nodes: r.nodes });
});
