import { parentPort } from 'node:worker_threads';
import * as S from './solver.mjs';
import { runStage } from './schedule.mjs';
parentPort.on('message', (msg) => {
  if (msg.type === 'init') {
    S.initFromShared(msg.shared);
    S.setUsePdb(false);
    S.setUseSmall(true);
    S.setUseDist(true);
    S.setUseSubPdb(true);
    S.setOrderChildren(true);
    S.setChunkSize(1);
    return;
  }
  const r = runStage(msg.s, msg.stage);
  parentPort.postMessage({ taskId: msg.taskId, moves: r.moves, nodes: r.nodes });
});
