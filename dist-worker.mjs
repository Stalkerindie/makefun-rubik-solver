import { workerData, parentPort } from 'node:worker_threads';
const TM = new Uint16Array(workerData.twistMove);
const FM = new Uint16Array(workerData.flipMove);
const SM = new Uint16Array(workerData.sliceMove);
const sortedS = new Uint16Array(workerData.sortedS);
const pairStarts = new Uint32Array(workerData.pairStarts);
const B8 = new Uint32Array(new ArrayBuffer(workerData.dist7.byteLength));
B8.set(new Uint32Array(workerData.dist7));
for (let pair = workerData.p0; pair < workerData.p1; pair++) {
  const s0 = pairStarts[pair], s1 = pairStarts[pair + 1];
  if (s0 === s1) continue;
  const tb = (pair >> 11) * 18, fb = (pair & 2047) * 18;
  for (let m = 0; m < 18; m++) {
    const base = (TM[tb + m] * 2048 + FM[fb + m]) * 495;
    for (let i = s0; i < s1; i++) {
      const nk = base + SM[sortedS[i] + m];
      B8[nk >>> 5] |= (1 << (nk & 31));
    }
  }
}
parentPort.postMessage(B8.buffer, [B8.buffer]);
