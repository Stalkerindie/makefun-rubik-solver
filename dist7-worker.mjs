import { workerData, parentPort } from 'node:worker_threads';
const TM = new Uint16Array(workerData.twistMove);
const FM = new Uint16Array(workerData.flipMove);
const SM = new Uint16Array(workerData.sliceMove);
const ft = new Uint16Array(workerData.ft);
const ff = new Uint16Array(workerData.ff);
const fs = new Uint16Array(workerData.fs);
const fface = new Int8Array(workerData.fface);
const B7 = new Uint32Array(new ArrayBuffer(workerData.dist7.byteLength));
B7.set(new Uint32Array(workerData.dist7));
const CAP = 12000000;
const nt = new Uint16Array(CAP), nf = new Uint16Array(CAP), ns = new Uint16Array(CAP), nface = new Int8Array(CAP);
let nn = 0;
const MOVES_BY_LF = [];
for (let lf = -1; lf < 6; lf++) {
  const list = [];
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lf) continue;
    if (lf >= 0 && (face % 3) === (lf % 3) && face < lf) continue;
    list.push(m);
  }
  MOVES_BY_LF.push(list);
}
for (let i = workerData.start; i < workerData.end; i++) {
  const tb = ft[i] * 18, fb = ff[i] * 18, sb = fs[i] * 18;
  const moves = MOVES_BY_LF[fface[i] + 1];
  for (let j = 0; j < moves.length; j++) {
    const m = moves[j];
    const ntt = TM[tb + m], nff = FM[fb + m], nss = SM[sb + m];
    const nk = (ntt * 2048 + nff) * 495 + nss;
    const wi = nk >>> 5, bit = 1 << (nk & 31);
    if (B7[wi] & bit) continue;
    B7[wi] |= bit;
    nt[nn] = ntt; nf[nn] = nff; ns[nn] = nss; nface[nn] = (m / 3) | 0; nn++;
  }
}
parentPort.postMessage({ b7: B7.buffer, nt: nt.buffer, nf: nf.buffer, ns: ns.buffer, nface: nface.buffer, nn }, [B7.buffer, nt.buffer, nf.buffer, ns.buffer, nface.buffer]);
