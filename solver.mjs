// Two-phase (Kociemba) solver written from scratch for rubiks-cube-solver-01.
// Phase 1 coordinates: twist, flip, UD-slice. Phase 2: corner perm, UD-edge
// perm, slice-edge perm. Move/pruning tables, an exact phase-1 distance
// bitset (distance <= 8), a distance<=7 hash, and a (corner, edge-subset)
// pattern database are generated at startup into typed arrays. Search is a
// deterministic node-budgeted enumeration (no clock reads).
import { Cube } from './cube.mjs';

const C = [];
for (let n = 0; n <= 12; n++) { C.push([]); for (let k = 0; k <= 12; k++) C[n].push(k > n ? 0 : (k === 0 || k === n ? 1 : C[n - 1][k - 1] + C[n - 1][k])); }
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function getTwist(co) { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; }
function setTwist(co, t) { let s = 0; for (let i = 0; i < 7; i++) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; } co[7] = (3 - (s % 3)) % 3; }
function getFlip(eo) { let f = 0; for (let i = 10; i >= 0; i--) f = f * 2 + eo[i]; return f; }
function setFlip(eo, f) { let s = 0; for (let i = 0; i < 11; i++) { eo[i] = f % 2; s += eo[i]; f = (f / 2) | 0; } eo[11] = s % 2; }
function getSlice(ep) { let idx = 0, k = 4; for (let i = 0; i < 12; i++) if (ep[i] >= 8) { idx += C[11 - i][k]; k--; } return idx; }
function setSlice(ep, idx) {
  const pos = [];
  let k = 4;
  for (let i = 0; i < 12; i++) { const c = C[11 - i][k]; if (idx >= c) { idx -= c; pos.push(i); k--; } }
  let si = 8, oi = 0;
  for (let i = 0; i < 12; i++) ep[i] = pos.includes(i) ? si++ : oi++;
}
function permCoord(p) {
  let idx = 0;
  for (let i = 0; i < p.length; i++) { let c = 0; for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) c++; idx = idx * (p.length - i) + c; }
  return idx;
}
function setPerm(p, idx, base) {
  const n = p.length, avail = [];
  for (let i = 0; i < n; i++) avail.push(base + i);
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const c = (idx / f) | 0; idx -= c * f; p[i] = avail.splice(c, 1)[0]; }
}
const getCorner = (cp) => permCoord(cp);
const getEdgeUD = (ep) => permCoord(ep.slice(0, 8));
const getSliceEdge = (ep) => permCoord([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8]);
function perm8(ep) { let idx = 0; for (let i = 0; i < 8; i++) { let c = 0; const v = ep[i]; for (let j = i + 1; j < 8; j++) if (ep[j] < v) c++; idx = idx * (8 - i) + c; } return idx; }
function perm4se(ep) { let idx = 0; for (let i = 0; i < 4; i++) { let c = 0; const v = ep[8 + i]; for (let j = i + 1; j < 4; j++) if (ep[8 + j] < v) c++; idx = idx * (4 - i) + c; } return idx; }

const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U,U2,U',D,D2,D',R2,F2,L2,B2
const MOVES_BY_FACE = [];
for (let lf = -1; lf < 6; lf++) {
  const arr = [];
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lf) continue;
    if (lf >= 0 && (face % 3) === (lf % 3) && face < lf) continue;
    arr.push(m);
  }
  MOVES_BY_FACE.push(arr);
}
let twistMove, flipMove, sliceMove, cornerMove, edgeMove, sliceEdgeMove, cornerMoveFull;
const sabU8 = (n) => new Uint8Array(new SharedArrayBuffer(n));
const sabI8 = (n) => new Int8Array(new SharedArrayBuffer(n));
const sabU16 = (n) => new Uint16Array(new SharedArrayBuffer(n * 2));
const sabU32 = (n) => new Uint32Array(new SharedArrayBuffer(n * 4));
let pruneTS, pruneFS, pruneCS, pruneES, pruneTF, cornerDist;
let epPerm18, e1Move, subMove01, subMove23;
let dist8Bits, dist7Bits, pdbCE1, e1Dist, pdb01, pdb23;
export let USE_PDB = true;
export let USE_DIST = true;
export let USE_SMALL = false;
export function setUsePdb(v){ USE_PDB = v; }
export function setUseDist(v){ USE_DIST = v; }
export function setUseSmall(v){ USE_SMALL = v; }
export let CHUNK_SIZE = 3000;
export function setChunkSize(v){ CHUNK_SIZE = v; }
export let ORDER_CHILDREN = false;
export function setOrderChildren(v){ ORDER_CHILDREN = v; }
export let USE_SUBPDB = false;
export function setUseSubPdb(v){ USE_SUBPDB = v; }
export let USE_DIST8 = true;
export function setUseDist8(v){ USE_DIST8 = v; }

function bfsPrune(sizeA, sizeB, moveA, moveB, moves) {
  const dist = sabI8(sizeA * sizeB).fill(-1);
  dist[0] = 0;
  const qa = new Int32Array(sizeA * sizeB);
  const qb = new Int32Array(sizeA * sizeB);
  let qh = 0, qt = 0;
  qa[qt] = 0; qb[qt] = 0; qt++;
  const nm = moves.length;
  while (qh < qt) {
    const a = qa[qh], b = qb[qh]; qh++;
    const d = dist[a * sizeB + b] + 1;
    const ab = a * nm, bb = b * nm;
    for (let mi = 0; mi < nm; mi++) {
      const na = moveA[ab + mi], nb = moveB[bb + mi];
      const nidx = na * sizeB + nb;
      if (dist[nidx] === -1) { dist[nidx] = d; qa[qt] = na; qb[qt] = nb; qt++; }
    }
  }
  return dist;
}

// subset coordinate: positions+permutation of cubies start..end
export function subsetGet(perm, start, end, fromEnd) {
  const n = perm.length;
  const idxs = [];
  for (let i = 0; i < n; i++) if (perm[i] >= start && perm[i] <= end) idxs.push(i);
  const k = end - start + 1;
  let comb = 0;
  if (fromEnd) { let kk = k; for (let i = 0; i < n; i++) if (perm[i] >= start && perm[i] <= end) { comb += C[n - 1 - i][kk]; kk--; } }
  else { let kk = k; for (let i = 0; i < n; i++) if (perm[i] >= start && perm[i] <= end) { comb += C[n - 1 - i][kk]; kk--; } }
  const sub = idxs.map((i) => perm[i] - start);
  return comb * FACT[k] + permCoord(sub);
}
export function subsetSet(perm, start, end, idx) {
  const n = perm.length;
  const k = end - start + 1;
  let comb = (idx / FACT[k]) | 0;
  const pr = idx - comb * FACT[k];
  const pos = [];
  let kk = k;
  for (let i = 0; i < n; i++) { const c = C[n - 1 - i][kk]; if (comb >= c) { comb -= c; pos.push(i); kk--; } }
  const sub = new Array(k);
  setPerm(sub, pr, 0);
  let oi = 0;
  const rest = [];
  for (let v = 0; v < n; v++) if (v < start || v > end) rest.push(v);
  for (let i = 0; i < n; i++) {
    const pi = pos.indexOf(i);
    perm[i] = pi >= 0 ? start + sub[pi] : rest[oi++];
  }
}

export function buildMoveTablesOnly() {
  // move source tables from the identity cube
  const cpSrc = [], epSrc = [], coDelta = [], eoDelta = [];
  for (let m = 0; m < 18; m++) {
    const c = new Cube().turn(m);
    cpSrc.push(c.cp.slice()); epSrc.push(c.ep.slice());
    coDelta.push(c.co.slice()); eoDelta.push(c.eo.slice());
  }
  twistMove = sabU16(2187 * 18);
  flipMove = sabU16(2048 * 18);
  sliceMove = sabU16(495 * 18);
  cornerMove = sabU16(40320 * 10);
  edgeMove = sabU16(40320 * 10);
  sliceEdgeMove = sabU8(24 * 10);
  cornerMoveFull = sabU16(40320 * 18);
  const co = new Array(8), eo = new Array(12), ep = new Array(12);
  const nco = new Array(8), neo = new Array(12), nep = new Array(12);
  for (let t = 0; t < 2187; t++) {
    setTwist(co, t);
    for (let m = 0; m < 18; m++) {
      const src = cpSrc[m], dl = coDelta[m];
      for (let i = 0; i < 8; i++) nco[i] = (co[src[i]] + dl[i]) % 3;
      twistMove[t * 18 + m] = getTwist(nco);
    }
  }
  for (let f = 0; f < 2048; f++) {
    setFlip(eo, f);
    for (let m = 0; m < 18; m++) {
      const src = epSrc[m], dl = eoDelta[m];
      for (let i = 0; i < 12; i++) neo[i] = eo[src[i]] ^ dl[i];
      flipMove[f * 18 + m] = getFlip(neo);
    }
  }
  for (let s = 0; s < 495; s++) {
    setSlice(ep, s);
    for (let m = 0; m < 18; m++) {
      const src = epSrc[m];
      for (let i = 0; i < 12; i++) nep[i] = ep[src[i]];
      sliceMove[s * 18 + m] = getSlice(nep);
    }
  }
  const cp8 = new Array(8), ncp = new Array(8);
  for (let p = 0; p < 40320; p++) {
    setPerm(cp8, p, 0);
    for (let m = 0; m < 18; m++) {
      const src = cpSrc[m];
      for (let i = 0; i < 8; i++) ncp[i] = cp8[src[i]];
      cornerMoveFull[p * 18 + m] = permCoord(ncp);
    }
    for (let mi = 0; mi < 10; mi++) cornerMove[p * 10 + mi] = cornerMoveFull[p * 18 + P2MOVES[mi]];
  }
  const ep8 = new Array(8), nep8 = new Array(8);
  for (let p = 0; p < 40320; p++) {
    setPerm(ep8, p, 0);
    for (let mi = 0; mi < 10; mi++) {
      const src = epSrc[P2MOVES[mi]];
      for (let i = 0; i < 8; i++) nep8[i] = ep8[src[i]];
      edgeMove[p * 10 + mi] = permCoord(nep8);
    }
  }
  const ep4 = new Array(4), nep4 = new Array(4);
  for (let p = 0; p < 24; p++) {
    setPerm(ep4, p, 0);
    for (let mi = 0; mi < 10; mi++) {
      const src = epSrc[P2MOVES[mi]];
      for (let i = 0; i < 4; i++) nep4[i] = ep4[src[8 + i] - 8];
      sliceEdgeMove[p * 10 + mi] = permCoord(nep4);
    }
  }
  epPerm18 = sabI8(18 * 12);
  for (let m = 0; m < 18; m++) for (let i = 0; i < 12; i++) epPerm18[m * 12 + i] = epSrc[m][i];
  // e1 subset move table (edges 0..2)
  e1Move = sabU16(1320 * 18);
  const ep12 = new Array(12), nep12 = new Array(12);
  for (let s = 0; s < 1320; s++) {
    subsetSet(ep12, 0, 2, s);
    for (let m = 0; m < 18; m++) {
      const src = epSrc[m];
      for (let i = 0; i < 12; i++) nep12[i] = ep12[src[i]];
      e1Move[s * 18 + m] = subsetGet(nep12, 0, 2, false);
    }
  }
  subMove01 = sabU16(132 * 18);
  subMove23 = sabU16(132 * 18);
  for (let s = 0; s < 132; s++) {
    subsetSet(ep12, 0, 1, s);
    for (let m = 0; m < 18; m++) {
      const src = epSrc[m];
      for (let i = 0; i < 12; i++) nep12[i] = ep12[src[i]];
      subMove01[s * 18 + m] = subsetGet(nep12, 0, 1, false);
    }
    subsetSet(ep12, 2, 3, s);
    for (let m = 0; m < 18; m++) {
      const src = epSrc[m];
      for (let i = 0; i < 12; i++) nep12[i] = ep12[src[i]];
      subMove23[s * 18 + m] = subsetGet(nep12, 2, 3, false);
    }
  }
}

export function initTablesSync(skipPdb = false) {
  buildMoveTablesOnly();
  const all18 = [...Array(18).keys()];
  pruneTF = bfsPrune(2187, 2048, twistMove, flipMove, all18);
  pruneTS = bfsPrune(2187, 495, twistMove, sliceMove, all18);
  pruneFS = bfsPrune(2048, 495, flipMove, sliceMove, all18);
  pruneCS = bfsPrune(40320, 24, cornerMove, sliceEdgeMove, P2MOVES);
  pruneES = bfsPrune(40320, 24, edgeMove, sliceEdgeMove, P2MOVES);
  cornerDist = sabI8(40320).fill(-1);
  cornerDist[0] = 0;
  { const q = new Int32Array(40320); let qh = 0, qt = 0; q[qt++] = 0;
    while (qh < qt) { const cur = q[qh++]; const d = cornerDist[cur] + 1;
      for (let m = 0; m < 18; m++) { const n = cornerMoveFull[cur * 18 + m]; if (cornerDist[n] === -1) { cornerDist[n] = d; q[qt++] = n; } } } }
  buildDistFast();
  if (!skipPdb) {
    const sab = new SharedArrayBuffer(40320 * 1320);
    pdbCE1 = buildPdbCE(sab, e1Move, 0, 2);
  }
  { const solvedEp = new Int8Array([0,1,2,3,4,5,6,7,8,9,10,11]); const st = subsetGet(solvedEp, 0, 2, false); e1Dist = sabI8(1320).fill(-1); e1Dist[st]=0; const q=[st]; for(let i=0;i<q.length;i++){ const cur=q[i]; for(let m=0;m<18;m++){ const n=e1Move[cur*18+m]; if(e1Dist[n]===-1){ e1Dist[n]=e1Dist[cur]+1; q.push(n); } } } }
}

export function initTablesSubPdb() {
  initTablesSync(true);
  pdbCE1 = sabU8(0);
  const sab01 = new SharedArrayBuffer(40320 * 132);
  const sab23 = new SharedArrayBuffer(40320 * 132);
  pdb01 = buildPdbCE(sab01, subMove01, 0, 1, 132);
  pdb23 = buildPdbCE(sab23, subMove23, 2, 3, 132);
  USE_PDB = false; USE_SMALL = true; USE_DIST = true; USE_SUBPDB = true;
}

export function initTablesLight() {
  buildMoveTablesOnly();
  const all18 = [...Array(18).keys()];
  pruneTF = bfsPrune(2187, 2048, twistMove, flipMove, all18);
  pruneTS = bfsPrune(2187, 495, twistMove, sliceMove, all18);
  pruneFS = bfsPrune(2048, 495, flipMove, sliceMove, all18);
  pruneCS = bfsPrune(40320, 24, cornerMove, sliceEdgeMove, P2MOVES);
  pruneES = bfsPrune(40320, 24, edgeMove, sliceEdgeMove, P2MOVES);
  cornerDist = sabI8(40320).fill(-1);
  cornerDist[0] = 0;
  { const q = new Int32Array(40320); let qh = 0, qt = 0; q[qt++] = 0;
    while (qh < qt) { const cur = q[qh++]; const d = cornerDist[cur] + 1;
      for (let m = 0; m < 18; m++) { const n = cornerMoveFull[cur * 18 + m]; if (cornerDist[n] === -1) { cornerDist[n] = d; q[qt++] = n; } } } }
  { const solvedEp = new Int8Array([0,1,2,3,4,5,6,7,8,9,10,11]); const st = subsetGet(solvedEp, 0, 2, false); e1Dist = sabI8(1320).fill(-1); e1Dist[st]=0; const q=[st]; for(let i=0;i<q.length;i++){ const cur=q[i]; for(let m=0;m<18;m++){ const n=e1Move[cur*18+m]; if(e1Dist[n]===-1){ e1Dist[n]=e1Dist[cur]+1; q.push(n); } } } }
  pdbCE1 = sabU8(0);
  const sab01 = new SharedArrayBuffer(40320 * 132);
  const sab23 = new SharedArrayBuffer(40320 * 132);
  pdb01 = buildPdbCE(sab01, subMove01, 0, 1, 132);
  pdb23 = buildPdbCE(sab23, subMove23, 2, 3, 132);
  dist7Bits = sabU32(0); dist8Bits = sabU32(0);
  m7Key = sabU32(0); m7Len = sabU8(0); m7Used = sabU8(0);
  USE_PDB = false; USE_SMALL = true; USE_DIST = false; USE_SUBPDB = true;
  ORDER_CHILDREN = true; CHUNK_SIZE = 1;
}

export function initTablesLightNoSub() {
  buildMoveTablesOnly();
  const all18 = [...Array(18).keys()];
  pruneTF = bfsPrune(2187, 2048, twistMove, flipMove, all18);
  pruneTS = bfsPrune(2187, 495, twistMove, sliceMove, all18);
  pruneFS = bfsPrune(2048, 495, flipMove, sliceMove, all18);
  pruneCS = bfsPrune(40320, 24, cornerMove, sliceEdgeMove, P2MOVES);
  pruneES = bfsPrune(40320, 24, edgeMove, sliceEdgeMove, P2MOVES);
  cornerDist = sabI8(40320).fill(-1);
  cornerDist[0] = 0;
  { const q = new Int32Array(40320); let qh = 0, qt = 0; q[qt++] = 0;
    while (qh < qt) { const cur = q[qh++]; const d = cornerDist[cur] + 1;
      for (let m = 0; m < 18; m++) { const n = cornerMoveFull[cur * 18 + m]; if (cornerDist[n] === -1) { cornerDist[n] = d; q[qt++] = n; } } } }
  { const solvedEp = new Int8Array([0,1,2,3,4,5,6,7,8,9,10,11]); const st = subsetGet(solvedEp, 0, 2, false); e1Dist = sabI8(1320).fill(-1); e1Dist[st]=0; const q=[st]; for(let i=0;i<q.length;i++){ const cur=q[i]; for(let m=0;m<18;m++){ const n=e1Move[cur*18+m]; if(e1Dist[n]===-1){ e1Dist[n]=e1Dist[cur]+1; q.push(n); } } } }
  pdbCE1 = sabU8(0); pdb01 = sabU8(0); pdb23 = sabU8(0);
  dist7Bits = sabU32(0); dist8Bits = sabU32(0);
  m7Key = sabU32(0); m7Len = sabU8(0); m7Used = sabU8(0);
  USE_PDB = false; USE_SMALL = true; USE_DIST = false; USE_SUBPDB = false;
  ORDER_CHILDREN = true; CHUNK_SIZE = 1;
}

export function initTablesDist7Only() {
  buildMoveTablesOnly();
  const all18 = [...Array(18).keys()];
  pruneTF = bfsPrune(2187, 2048, twistMove, flipMove, all18);
  pruneTS = bfsPrune(2187, 495, twistMove, sliceMove, all18);
  pruneFS = bfsPrune(2048, 495, flipMove, sliceMove, all18);
  pruneCS = bfsPrune(40320, 24, cornerMove, sliceEdgeMove, P2MOVES);
  pruneES = bfsPrune(40320, 24, edgeMove, sliceEdgeMove, P2MOVES);
  cornerDist = sabI8(40320).fill(-1);
  cornerDist[0] = 0;
  { const q = new Int32Array(40320); let qh = 0, qt = 0; q[qt++] = 0;
    while (qh < qt) { const cur = q[qh++]; const d = cornerDist[cur] + 1;
      for (let m = 0; m < 18; m++) { const n = cornerMoveFull[cur * 18 + m]; if (cornerDist[n] === -1) { cornerDist[n] = d; q[qt++] = n; } } } }
  { const solvedEp = new Int8Array([0,1,2,3,4,5,6,7,8,9,10,11]); const st = subsetGet(solvedEp, 0, 2, false); e1Dist = sabI8(1320).fill(-1); e1Dist[st]=0; const q=[st]; for(let i=0;i<q.length;i++){ const cur=q[i]; for(let m=0;m<18;m++){ const n=e1Move[cur*18+m]; if(e1Dist[n]===-1){ e1Dist[n]=e1Dist[cur]+1; q.push(n); } } } }
  pdbCE1 = sabU8(0);
  const sab01 = new SharedArrayBuffer(40320 * 132);
  const sab23 = new SharedArrayBuffer(40320 * 132);
  pdb01 = buildPdbCE(sab01, subMove01, 0, 1, 132);
  pdb23 = buildPdbCE(sab23, subMove23, 2, 3, 132);
  buildDist7Fast();
  dist8Bits = sabU32(0);
  USE_PDB = false; USE_SMALL = true; USE_DIST = true; USE_SUBPDB = true;
  ORDER_CHILDREN = true; CHUNK_SIZE = 1;
}

export function buildPrunePdb(g) {
  twistMove = new Uint16Array(g.twistMove); flipMove = new Uint16Array(g.flipMove); sliceMove = new Uint16Array(g.sliceMove);
  cornerMove = new Uint16Array(g.cornerMove); edgeMove = new Uint16Array(g.edgeMove); sliceEdgeMove = new Uint8Array(g.sliceEdgeMove);
  cornerMoveFull = new Uint16Array(g.cornerMoveFull); e1Move = new Uint16Array(g.e1Move);
  subMove01 = new Uint16Array(g.subMove01); subMove23 = new Uint16Array(g.subMove23);
  const all18 = [...Array(18).keys()];
  pruneTF = bfsPrune(2187, 2048, twistMove, flipMove, all18);
  pruneTS = bfsPrune(2187, 495, twistMove, sliceMove, all18);
  pruneFS = bfsPrune(2048, 495, flipMove, sliceMove, all18);
  pruneCS = bfsPrune(40320, 24, cornerMove, sliceEdgeMove, P2MOVES);
  pruneES = bfsPrune(40320, 24, edgeMove, sliceEdgeMove, P2MOVES);
  cornerDist = sabI8(40320).fill(-1);
  cornerDist[0] = 0;
  { const q = new Int32Array(40320); let qh = 0, qt = 0; q[qt++] = 0;
    while (qh < qt) { const cur = q[qh++]; const d = cornerDist[cur] + 1;
      for (let m = 0; m < 18; m++) { const n = cornerMoveFull[cur * 18 + m]; if (cornerDist[n] === -1) { cornerDist[n] = d; q[qt++] = n; } } } }
  { const solvedEp = new Int8Array([0,1,2,3,4,5,6,7,8,9,10,11]); const st = subsetGet(solvedEp, 0, 2, false); e1Dist = sabI8(1320).fill(-1); e1Dist[st]=0; const q=[st]; for(let i=0;i<q.length;i++){ const cur=q[i]; for(let m=0;m<18;m++){ const n=e1Move[cur*18+m]; if(e1Dist[n]===-1){ e1Dist[n]=e1Dist[cur]+1; q.push(n); } } } }
  const sab01 = new SharedArrayBuffer(40320 * 132);
  const sab23 = new SharedArrayBuffer(40320 * 132);
  pdb01 = buildPdbCE(sab01, subMove01, 0, 1, 132);
  pdb23 = buildPdbCE(sab23, subMove23, 2, 3, 132);
  return { pruneTF: pruneTF.buffer, pruneTS: pruneTS.buffer, pruneFS: pruneFS.buffer, pruneCS: pruneCS.buffer, pruneES: pruneES.buffer, cornerDist: cornerDist.buffer, e1Dist: e1Dist.buffer, pdb01: pdb01.buffer, pdb23: pdb23.buffer };
}

export async function initTablesSubPdbPar() {
  buildMoveTablesOnly();
  const { Worker } = await import('node:worker_threads');
  const pw = new Worker(new URL('./prune-worker.mjs', import.meta.url), {
    workerData: { twistMove: twistMove.buffer, flipMove: flipMove.buffer, sliceMove: sliceMove.buffer, cornerMove: cornerMove.buffer, edgeMove: edgeMove.buffer, sliceEdgeMove: sliceEdgeMove.buffer, cornerMoveFull: cornerMoveFull.buffer, e1Move: e1Move.buffer, subMove01: subMove01.buffer, subMove23: subMove23.buffer },
  });
  const pdone = new Promise((res, rej) => { pw.on('message', res); pw.on('error', rej); });
  const { ft, ff, fs, fface, fn } = buildDist7To6();
  const ftS = sabU16(fn); ftS.set(ft.subarray(0, fn));
  const ffS = sabU16(fn); ffS.set(ff.subarray(0, fn));
  const fsS = sabU16(fn); fsS.set(fs.subarray(0, fn));
  const ffaceS = sabI8(fn); ffaceS.set(fface.subarray(0, fn));
  const fmid = fn >> 1;
  const mk7 = (start, end) => new Worker(new URL('./dist7-worker.mjs', import.meta.url), {
    workerData: { twistMove: twistMove.buffer, flipMove: flipMove.buffer, sliceMove: sliceMove.buffer, ft: ftS.buffer, ff: ffS.buffer, fs: fsS.buffer, fface: ffaceS.buffer, dist7: dist7Bits.buffer, start, end },
  });
  const dw1 = mk7(0, fmid), dw2 = mk7(fmid, fn);
  const d7done = Promise.all([dw1, dw2].map((w) => new Promise((res, rej) => { w.on('message', res); w.on('error', rej); })));
  const [r1, r2] = await d7done;
  await dw1.terminate(); await dw2.terminate();
  dist7Bits.set(new Uint32Array(r1.b7));
  const l7t = new Uint16Array(22000000), l7f = new Uint16Array(22000000), l7s = new Uint16Array(22000000), l7face = new Int8Array(22000000);
  let l7n = 0;
  { const nt = new Uint16Array(r1.nt), nf = new Uint16Array(r1.nf), ns = new Uint16Array(r1.ns), nface = new Int8Array(r1.nface);
    for (let i = 0; i < r1.nn; i++) { l7t[l7n] = nt[i]; l7f[l7n] = nf[i]; l7s[l7n] = ns[i]; l7face[l7n] = nface[i]; l7n++; } }
  { const nt = new Uint16Array(r2.nt), nf = new Uint16Array(r2.nf), ns = new Uint16Array(r2.ns), nface = new Int8Array(r2.nface);
    for (let i = 0; i < r2.nn; i++) {
      const nk = (nt[i] * 2048 + nf[i]) * 495 + ns[i];
      const wi = nk >>> 5, bit = 1 << (nk & 31);
      if (dist7Bits[wi] & bit) continue;
      dist7Bits[wi] |= bit;
      l7t[l7n] = nt[i]; l7f[l7n] = nf[i]; l7s[l7n] = ns[i]; l7face[l7n] = nface[i]; l7n++;
    } }
  const PAIRS = 2187 * 2048;
  const pairStartsS = sabU32(PAIRS + 1);
  for (let i = 0; i < l7n; i++) pairStartsS[l7t[i] * 2048 + l7f[i] + 1]++;
  for (let p = 0; p < PAIRS; p++) pairStartsS[p + 1] += pairStartsS[p];
  const sortedSS = sabU16(l7n);
  const cursor = new Uint32Array(PAIRS);
  for (let p = 0; p < PAIRS; p++) cursor[p] = pairStartsS[p];
  for (let i = 0; i < l7n; i++) sortedSS[cursor[l7t[i] * 2048 + l7f[i]]++] = l7s[i] * 18;
  const bounds = [0];
  for (let k = 1; k < 3; k++) {
    let pm = bounds[k - 1];
    while (pairStartsS[pm] < Math.floor(l7n * k / 3)) pm++;
    bounds.push(pm);
  }
  bounds.push(PAIRS);
  const mk = (p0, p1) => new Worker(new URL('./dist-worker.mjs', import.meta.url), {
    workerData: { twistMove: twistMove.buffer, flipMove: flipMove.buffer, sliceMove: sliceMove.buffer, sortedS: sortedSS.buffer, pairStarts: pairStartsS.buffer, dist7: dist7Bits.buffer, p0, p1 },
  });
  const ws = [mk(bounds[0], bounds[1]), mk(bounds[1], bounds[2]), mk(bounds[2], bounds[3])];
  const done = Promise.all(ws.map((w) => new Promise((res, rej) => { w.on('message', res); w.on('error', rej); })));
  const bs = await done;
  dist8Bits = sabU32(dist7Bits.length);
  dist8Bits.set(new Uint32Array(bs[0]));
  for (let k = 1; k < 3; k++) {
    const Bk = new Uint32Array(bs[k]);
    for (let i = 0; i < Bk.length; i++) dist8Bits[i] |= Bk[i];
  }
  for (const w of ws) await w.terminate();
  const pr = await pdone;
  await pw.terminate();
  pruneTF = new Uint8Array(pr.pruneTF); pruneTS = new Uint8Array(pr.pruneTS); pruneFS = new Uint8Array(pr.pruneFS);
  pruneCS = new Uint8Array(pr.pruneCS); pruneES = new Uint8Array(pr.pruneES);
  cornerDist = new Int8Array(pr.cornerDist); e1Dist = new Int8Array(pr.e1Dist);
  pdb01 = new Uint8Array(pr.pdb01); pdb23 = new Uint8Array(pr.pdb23);
  pdbCE1 = sabU8(0);
  USE_PDB = false; USE_SMALL = true; USE_DIST = true; USE_SUBPDB = true;
}

export function initTablesPdbCE1() {
  initTablesSync(true);
  const sab = new SharedArrayBuffer(40320 * 1320);
  pdbCE1 = buildPdbCE(sab, e1Move, 0, 2);
  pdb01 = sabU8(0); pdb23 = sabU8(0);
  USE_PDB = true; USE_SMALL = true; USE_DIST = true; USE_SUBPDB = false;
}

function buildDist7Fast() {
  m7Key = sabU32(M7_CAP);
  m7Len = sabU8(M7_CAP);
  m7Used = sabU8(M7_CAP);
  dist7Bits = sabU32(Math.floor((2187 * 2048 * 495 + 31) / 32));
  dist7Bits[0] = 1;
  m7Insert(0, 0);
  const CAP = 22000000;
  let ft = new Uint16Array(CAP), ff = new Uint16Array(CAP), fs = new Uint16Array(CAP), fface = new Int8Array(CAP);
  let nt = new Uint16Array(CAP), nf = new Uint16Array(CAP), ns = new Uint16Array(CAP), nface = new Int8Array(CAP);
  let fn = 1;
  ft[0] = 0; ff[0] = 0; fs[0] = 0; fface[0] = -1;
  let l7t = null, l7f = null, l7s = null, l7n = 0, l7face = null;
  const TM = twistMove, FM = flipMove, SM = sliceMove, B7 = dist7Bits;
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
  for (let d = 0; d < 7; d++) {
    let nn = 0;
    for (let i = 0; i < fn; i++) {
      const tb = ft[i] * 18, fb = ff[i] * 18, sb = fs[i] * 18;
      const moves = MOVES_BY_LF[fface[i] + 1];
      for (let j = 0; j < moves.length; j++) {
        const m = moves[j];
        const face = (m / 3) | 0;
        const ntt = TM[tb + m], nff = FM[fb + m], nss = SM[sb + m];
        const nk = (ntt * 2048 + nff) * 495 + nss;
        const wi = nk >>> 5, bit = 1 << (nk & 31);
        if (B7[wi] & bit) continue;
        B7[wi] |= bit;
        if (d < 6) m7Insert(nk, d + 1);
        nt[nn] = ntt; nf[nn] = nff; ns[nn] = nss; nface[nn] = face; nn++;
      }
    }
    const tt = ft; ft = nt; nt = tt;
    const tf = ff; ff = nf; nf = tf;
    const ts = fs; fs = ns; ns = ts;
    const tfa = fface; fface = nface; nface = tfa;
    fn = nn;
    if (d === 6) { l7t = ft; l7f = ff; l7s = fs; l7n = fn; l7face = fface; }
  }
  return { l7t, l7f, l7s, l7n, l7face };
}

function buildDist7To6() {
  m7Key = sabU32(M7_CAP);
  m7Len = sabU8(M7_CAP);
  m7Used = sabU8(M7_CAP);
  dist7Bits = sabU32(Math.floor((2187 * 2048 * 495 + 31) / 32));
  dist7Bits[0] = 1;
  m7Insert(0, 0);
  const CAP = 22000000;
  let ft = new Uint16Array(CAP), ff = new Uint16Array(CAP), fs = new Uint16Array(CAP), fface = new Int8Array(CAP);
  let nt = new Uint16Array(CAP), nf = new Uint16Array(CAP), ns = new Uint16Array(CAP), nface = new Int8Array(CAP);
  let fn = 1;
  ft[0] = 0; ff[0] = 0; fs[0] = 0; fface[0] = -1;
  const TM = twistMove, FM = flipMove, SM = sliceMove, B7 = dist7Bits;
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
  for (let d = 0; d < 6; d++) {
    let nn = 0;
    for (let i = 0; i < fn; i++) {
      const tb = ft[i] * 18, fb = ff[i] * 18, sb = fs[i] * 18;
      const moves = MOVES_BY_LF[fface[i] + 1];
      for (let j = 0; j < moves.length; j++) {
        const m = moves[j];
        const ntt = TM[tb + m], nff = FM[fb + m], nss = SM[sb + m];
        const nk = (ntt * 2048 + nff) * 495 + nss;
        const wi = nk >>> 5, bit = 1 << (nk & 31);
        if (B7[wi] & bit) continue;
        B7[wi] |= bit;
        m7Insert(nk, d + 1);
        nt[nn] = ntt; nf[nn] = nff; ns[nn] = nss; nface[nn] = (m / 3) | 0; nn++;
      }
    }
    const tt = ft; ft = nt; nt = tt;
    const tf = ff; ff = nf; nf = tf;
    const ts = fs; fs = ns; ns = ts;
    const tfa = fface; fface = nface; nface = tfa;
    fn = nn;
  }
  return { ft, ff, fs, fface, fn };
}

function buildDistFast() {
  const { l7t, l7f, l7s, l7n, l7face } = buildDist7Fast();
  dist8Bits = sabU32(dist7Bits.length);
  dist8Bits.set(dist7Bits);
  const B8 = dist8Bits;
  const TM = twistMove, FM = flipMove, SM = sliceMove;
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
  for (let i = 0; i < l7n; i++) {
    const tb = l7t[i] * 18, fb = l7f[i] * 18, sb = l7s[i] * 18;
    const moves = MOVES_BY_LF[l7face[i] + 1];
    for (let j = 0; j < moves.length; j++) {
      const m = moves[j];
      const nk = (TM[tb + m] * 2048 + FM[fb + m]) * 495 + SM[sb + m];
      B8[nk >>> 5] |= (1 << (nk & 31));
    }
  }
}

function buildDist8() {
  dist8Bits = sabU32(dist7Bits.length); dist8Bits.set(dist7Bits);
  const QCAP = 130000000;
  const queue = new Uint32Array(QCAP);
  const qFace = new Int8Array(QCAP);
  let qt = 0;
  // seed frontier: coords at distance exactly 7 (from m7 hash entries with len 7); face unknown -> use -1 (all moves allowed, still exact for dist<=8)
  for (let i = 0; i < M7_CAP; i++) {
    if (m7Used[i] && m7Len[i] === 7) { queue[qt] = m7Key[i]; qFace[qt] = -1; qt++; }
  }
  for (let i = 0; i < qt; i++) {
    const k = queue[i];
    const sl = k % 495;
    const tmp = (k / 495) | 0;
    const f = tmp % 2048;
    const t = (tmp / 2048) | 0;
    const tb = t * 18, fb = f * 18, sb = sl * 18;
    for (let m = 0; m < 18; m++) {
      const nk = (twistMove[tb + m] * 2048 + flipMove[fb + m]) * 495 + sliceMove[sb + m];
      dist8Bits[nk >>> 5] |= (1 << (nk & 31));
    }
  }
}

// distance<=7 hash: coord -> exact phase-1 distance
const M7_CAP = 1 << 25;
const M7_MASK = M7_CAP - 1;
let m7Key, m7Len, m7Used;
function m7Insert(k, len) {
  let idx = (k * 2654435761) & M7_MASK;
  for (;;) {
    if (!m7Used[idx]) { m7Used[idx] = 1; m7Key[idx] = k; m7Len[idx] = len; return true; }
    if (m7Key[idx] === k) return false;
    idx = (idx + 1) & M7_MASK;
  }
}
function m7Lookup(k) {
  let idx = (k * 2654435761) & M7_MASK;
  for (;;) {
    if (!m7Used[idx]) return -1;
    if (m7Key[idx] === k) return m7Len[idx];
    idx = (idx + 1) & M7_MASK;
  }
}
function buildMitm7Hash() {
  m7Key = sabU32(M7_CAP);
  m7Len = sabU8(M7_CAP);
  m7Used = sabU8(M7_CAP);
  dist7Bits = sabU32(Math.floor((2187 * 2048 * 495 + 31) / 32));
  dist7Bits[0] = 1;
  m7Insert(0, 0);
  const queue = new Uint32Array(16000000);
  const qFace = new Int8Array(16000000);
  const qDist = new Uint8Array(16000000);
  let qh = 0, qt = 0;
  queue[qt] = 0; qFace[qt] = -1; qDist[qt] = 0; qt++;
  while (qh < qt) {
    const k = queue[qh], lf = qFace[qh], d = qDist[qh]; qh++;
    if (d === 7) continue;
    const sl = k % 495;
    const tmp = (k / 495) | 0;
    const f = tmp % 2048;
    const t = (tmp / 2048) | 0;
    const tb = t * 18, fb = f * 18, sb = sl * 18;
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === lf) continue;
      if (lf >= 0 && (face % 3) === (lf % 3) && face < lf) continue;
      const nk = (twistMove[tb + m] * 2048 + flipMove[fb + m]) * 495 + sliceMove[sb + m];
      if (m7Insert(nk, d + 1)) { dist7Bits[nk >>> 5] |= (1 << (nk & 31)); queue[qt] = nk; qFace[qt] = face; qDist[qt] = d + 1; qt++; }
    }
  }
}

const D8_CAP = 1 << 25;
const D8_MASK = D8_CAP - 1;
const d8Key = new Uint32Array(D8_CAP);
const d8Val = new Uint8Array(D8_CAP);
const d8Used = new Uint8Array(D8_CAP);
function distLE8(k) {
  let idx = (k * 2654435761) & D8_MASK;
  let probes = 0;
  for (;;) {
    if (!d8Used[idx]) break;
    if (d8Key[idx] === k) return d8Val[idx] === 1;
    idx = (idx + 1) & D8_MASK;
    if (++probes > 4096) { idx = -1; break; }
  }
  const B7 = dist7Bits, B8 = dist8Bits;
  let ok = (B7[k >>> 5] & (1 << (k & 31))) !== 0;
  if (!ok) {
    const sl = k % 495;
    const tmp = (k / 495) | 0;
    const f = tmp % 2048;
    const t = (tmp / 2048) | 0;
    const tb = t * 18, fb = f * 18, sb = sl * 18;
    for (let m = 0; m < 18; m++) {
      const nk = (twistMove[tb + m] * 2048 + flipMove[fb + m]) * 495 + sliceMove[sb + m];
      if (B7[nk >>> 5] & (1 << (nk & 31))) { ok = true; break; }
    }
  }
  if (idx >= 0) { d8Used[idx] = 1; d8Key[idx] = k; d8Val[idx] = ok ? 1 : 0; }
  return ok;
}

function buildPdbCE(sab, moveTable, lo, hi, size = 1320) {
  const total = 40320 * size;
  const pdb = sab ? new Uint8Array(sab) : new Uint8Array(total);
  const visited = new Uint32Array(Math.floor((total + 31) / 32));
  const solvedEp = new Int8Array([0,1,2,3,4,5,6,7,8,9,10,11]);
  const start = subsetGet(solvedEp, lo, hi, false);
  pdb[start] = 0;
  visited[start >>> 5] |= (1 << (start & 31));
  const CM1320 = new Uint32Array(40320 * 18);
  for (let i = 0; i < 40320 * 18; i++) CM1320[i] = cornerMoveFull[i] * size;
  const movesByFace = [];
  for (let lf = -1; lf < 6; lf++) {
    const arr = [];
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === lf) continue;
      if (lf >= 0 && (face % 3) === (lf % 3) && face < lf) continue;
      arr.push(m);
    }
    movesByFace.push(arr);
  }
  const qc = new Uint32Array(total);
  const qe = new Uint16Array(total);
  const qd = new Uint8Array(total);
  const qFace = new Int8Array(total);
  let qh = 0, qt = 0;
  qc[qt] = (start / size) | 0; qe[qt] = start % size; qd[qt] = 0; qFace[qt] = -1; qt++;
  const PDB = pdb, EM = moveTable, VIS = visited, CMF = cornerMoveFull;
  while (qh < qt) {
    const c = qc[qh], e1 = qe[qh], lf = qFace[qh]; const d = qd[qh] + 1; qh++;
    const cb = c * 18, eb = e1 * 18;
    const moves = movesByFace[lf + 1];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const ne = EM[eb + m];
      const ns = CM1320[cb + m] + ne;
      const wi = ns >>> 5;
      const bit = 1 << (ns & 31);
      if (!(VIS[wi] & bit)) { VIS[wi] |= bit; PDB[ns] = d; qc[qt] = CMF[cb + m]; qe[qt] = ne; qd[qt] = d; qFace[qt] = (m / 3) | 0; qt++; }
    }
  }
  return pdb;
}
function buildPdbCE1(sab) { pdbCE1 = buildPdbCE(sab, e1Move, 0, 2); }

const faceOf = (m) => (m / 3) | 0;
function moveAllowed(m, prevFace) {
  if (prevFace < 0) return true;
  const f = faceOf(m);
  if (f === prevFace) return false;
  if ((f % 3) === (prevFace % 3) && f < prevFace) return false;
  return true;
}

class Budget { constructor(n) { this.left = n; } }
const BUDGET_OUT = { budget: true };

function phase2LB(corner, edge, sliceEdge) {
  return Math.max(pruneCS[corner * 24 + sliceEdge], pruneES[edge * 24 + sliceEdge]);
}

const _p2scratch = [];
for (let d = 0; d < 24; d++) _p2scratch.push(new Int32Array(10 * 5));
function phase2Search(corner, edge, sliceEdge, bound, budget, out) {
  const lb = phase2LB(corner, edge, sliceEdge);
  if (lb > bound) return false;
  if (corner === 0 && edge === 0 && sliceEdge === 0) return true;
  if (bound === 0) return false;
  const scr = _p2scratch[bound];
  let n = 0;
  const cb = corner * 10, eb = edge * 10, sb = sliceEdge * 10;
  for (let mi = 0; mi < 10; mi++) {
    const m = P2MOVES[mi];
    if (!moveAllowed(m, out.prevFace)) continue;
    const nc = cornerMove[cb + mi], ne = edgeMove[eb + mi], ns = sliceEdgeMove[sb + mi];
    const nlb = phase2LB(nc, ne, ns);
    if (nlb > bound - 1) continue;
    const o = n * 5;
    scr[o] = nlb; scr[o + 1] = mi; scr[o + 2] = nc; scr[o + 3] = ne; scr[o + 4] = ns;
    n++;
  }
  for (let i = 1; i < n; i++) {
    const o = i * 5;
    const s0 = scr[o], s1 = scr[o + 1], s2 = scr[o + 2], s3 = scr[o + 3], s4 = scr[o + 4];
    let j = i - 1;
    while (j >= 0 && scr[j * 5] > s0) {
      const jo = j * 5, no = jo + 5;
      scr[no] = scr[jo]; scr[no + 1] = scr[jo + 1]; scr[no + 2] = scr[jo + 2]; scr[no + 3] = scr[jo + 3]; scr[no + 4] = scr[jo + 4];
      j--;
    }
    const no = (j + 1) * 5;
    scr[no] = s0; scr[no + 1] = s1; scr[no + 2] = s2; scr[no + 3] = s3; scr[no + 4] = s4;
  }
  for (let i = 0; i < n; i++) {
    const o = i * 5;
    const mi = scr[o + 1];
    if (--budget.left < 0) throw BUDGET_OUT;
    const pf = out.prevFace;
    out.prevFace = faceOf(P2MOVES[mi]);
    out.moves.push(P2MOVES[mi]);
    if (phase2Search(scr[o + 2], scr[o + 3], scr[o + 4], bound - 1, budget, out)) return true;
    out.moves.pop();
    out.prevFace = pf;
  }
  return false;
}

function mergeMoves(moves) {
  const out = [];
  for (const m of moves) {
    const f = faceOf(m), p = m % 3;
    if (out.length && faceOf(out[out.length - 1]) === f) {
      const lp = out[out.length - 1] % 3;
      const np = (lp + p + 2) % 4;
      out.pop();
      if (np !== 3) out.push(f * 3 + ((np + 2) % 4 === 0 ? 0 : (np === 1 ? 1 : 2)));
      // recompute properly below
      if (np === 3) { /* cancelled */ }
    } else out.push(m);
  }
  // The loop above is only a safety net; recompute with exact arithmetic:
  const res = [];
  for (const m of moves) {
    const f = faceOf(m);
    const turns = (m % 3) + 1; // 1,2,3 quarter turns clockwise (3 = CCW)
    if (res.length && faceOf(res[res.length - 1]) === f) {
      const lt = (res[res.length - 1] % 3) + 1;
      const nt = (lt + turns) % 4;
      res.pop();
      if (nt !== 0) res.push(f * 3 + (nt - 1));
    } else res.push(m);
  }
  return res;
}


// dist<=8 test without a depth-8 bitset: a coord is within 8 iff it is in
// dist7Bits or any of its 18 neighbors is. Direct-mapped cache (per worker).
const DLE8_CAP = 1 << 22;
const DLE8_MASK = DLE8_CAP - 1;
const dle8Key = new Uint32Array(DLE8_CAP);
const dle8Val = new Int8Array(DLE8_CAP);
const DLE9_CAP = 1 << 22, DLE9_MASK = DLE9_CAP - 1;
const dle9Key = new Uint32Array(DLE9_CAP);
const dle9Val = new Int8Array(DLE9_CAP);
function distLE9tf(t, f, s) {
  const nk = (t * 2048 + f) * 495 + s;
  const idx = (nk * 2654435761) & DLE9_MASK;
  if (dle9Key[idx] === nk + 1) return dle9Val[idx] === 1;
  let ok = distLE8tf(t, f, s);
  if (!ok) {
    const tb = t * 18, fb = f * 18, sb = s * 18;
    for (let m = 0; m < 18; m++) {
      if (distLE8tf(twistMove[tb + m], flipMove[fb + m], sliceMove[sb + m])) { ok = true; break; }
    }
  }
  dle9Key[idx] = nk + 1; dle9Val[idx] = ok ? 1 : 0;
  return ok;
}
function distLE8tf(t, f, s) {
  const nk = (t * 2048 + f) * 495 + s;
  const idx = (nk * 2654435761) & DLE8_MASK;
  if (dle8Key[idx] === nk + 1) return dle8Val[idx] === 1;
  const B7 = dist7Bits;
  let ok = (B7[nk >>> 5] & (1 << (nk & 31))) !== 0;
  if (!ok) {
    const TM = twistMove, FM = flipMove, SM = sliceMove;
    const tb = t * 18, fb = f * 18, sb = s * 18;
    for (let m = 0; m < 18; m++) {
      const nk2 = (TM[tb + m] * 2048 + FM[fb + m]) * 495 + SM[sb + m];
      if (B7[nk2 >>> 5] & (1 << (nk2 & 31))) { ok = true; break; }
    }
  }
  dle8Key[idx] = nk + 1;
  dle8Val[idx] = ok ? 1 : 0;
  return ok;
}

const exact1Cache = new Map();
function canReach1(t, f, s, depth, prevFace) {
  if (t === 0 && f === 0 && s === 0) return true;
  if (depth === 0) return false;
  if (depth === 7) {
    const nk = (t * 2048 + f) * 495 + s;
    return (dist7Bits[nk >>> 5] & (1 << (nk & 31))) !== 0;
  }
  if (depth === 8) return distLE8tf(t, f, s);
  if (depth < 7) {
    const nk = (t * 2048 + f) * 495 + s;
    const len = m7Lookup(nk);
    return len >= 0 && len <= depth;
  }
  const lb = Math.max(pruneTF[t * 2048 + f], pruneTS[t * 495 + s], pruneFS[f * 495 + s]);
  if (lb > depth) return false;
  const moves = MOVES_BY_FACE[prevFace + 1];
  const tb = t * 18, fb = f * 18, sb = s * 18;
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    if (canReach1(twistMove[tb + m], flipMove[fb + m], sliceMove[sb + m], depth - 1, (m / 3) | 0)) return true;
  }
  return false;
}

function exactDist1(t, f, s) {
  const nk = (t * 2048 + f) * 495 + s;
  const cached = exact1Cache.get(nk);
  if (cached !== undefined) return cached;
  const len = m7Lookup(nk);
  let result;
  if (len >= 0) result = len;
  else if (dist7Bits[nk >>> 5] & (1 << (nk & 31))) result = 7;
  else {
    const lb = Math.max(pruneTF[t * 2048 + f], pruneTS[t * 495 + s], pruneFS[f * 495 + s], 8);
    result = 12;
    for (let d = lb; d <= 12; d++) {
      if (canReach1(t, f, s, d, -1)) { result = d; break; }
    }
  }
  exact1Cache.set(nk, result);
  return result;
}

export function exactDist1Of(cube) {
  const t = getTwist(cube.co), f = getFlip(cube.eo), s = getSlice(cube.ep);
  return exactDist1(t, f, s);
}
export function lowerBound1(cube) {
  const t = getTwist(cube.co), f = getFlip(cube.eo), s = getSlice(cube.ep);
  return Math.max(pruneTF[t * 2048 + f], pruneTS[t * 495 + s], pruneFS[f * 495 + s]);
}

function phase2SearchEff(corner, edge, sliceEdge, effBound, budget, out, lastMove) {
  if (corner === 0 && edge === 0 && sliceEdge === 0) return true;
  const lb = phase2LB(corner, edge, sliceEdge);
  if (lb > effBound + 2) return false;
  const cb = corner * 10, eb = edge * 10, sb = sliceEdge * 10;
  const lastFace = lastMove >= 0 ? (lastMove / 3) | 0 : -1;
  const lastTurns = lastMove >= 0 ? (lastMove % 3) + 1 : 0;
  const cand = [];
  for (let mi = 0; mi < 10; mi++) {
    const m = P2MOVES[mi];
    const f = (m / 3) | 0;
    let saving = 0;
    if (f === lastFace) saving = ((lastTurns + (m % 3) + 1) % 4 === 0) ? 2 : 1;
    const childBound = effBound + saving - 1;
    if (childBound < 0) continue;
    const nc = cornerMove[cb + mi], ne = edgeMove[eb + mi], ns = sliceEdgeMove[sb + mi];
    const nlb = phase2LB(nc, ne, ns);
    if (nlb > childBound) continue;
    cand.push({ mi, nc, ne, ns, nlb, childBound, saving });
  }
  cand.sort((a, b) => (a.nlb - b.nlb) || (b.saving - a.saving));
  for (const c of cand) {
    if (--budget.left < 0) throw BUDGET_OUT;
    out.prevFace = faceOf(P2MOVES[c.mi]);
    out.moves.push(P2MOVES[c.mi]);
    if (phase2Search(c.nc, c.ne, c.ns, c.childBound, budget, out)) return true;
    out.moves.pop();
    out.prevFace = -1;
  }
  return false;
}

// Global phase-2 memoization: a phase-2 state (corner, edge, sliceEdge)
// fully determines its phase-2 solutions, so results are reusable across
// stages, views and cubes within a worker. Failures record the largest
// bound proven unsolvable; successes keep their move list.
const P2C_CAP = 1 << 21, P2C_MASK = P2C_CAP - 1;
const p2cKey = new Float64Array(P2C_CAP);
const p2cFail = new Int8Array(P2C_CAP);
const p2cMoves = new Map();

export function solveBound(cube, maxTotal, nodeBudget, d1only = -1, stats = null, slack = 0) {
  const TM = twistMove, FM = flipMove, SM = sliceMove, CM = cornerMoveFull;
  const PT = pruneTF, PS = pruneTS, PF = pruneFS;
  const EP18 = epPerm18;
  const B7 = dist7Bits, B8 = dist8Bits;
  const PDB = USE_PDB ? pdbCE1 : null;
  const SM01 = subMove01, SM23 = subMove23, P01 = pdb01, P23 = pdb23, CD = cornerDist, E1D = e1Dist, EM1 = e1Move;
  const SUB = USE_SUBPDB;
  const cubeEp = cube.ep;
  const twist0 = getTwist(cube.co), flip0 = getFlip(cube.eo), slice0 = getSlice(cube.ep), corner0 = getCorner(cube.cp);
  const e10 = subsetGet(cube.ep, 0, 2, false);
  const s010 = subsetGet(cube.ep, 0, 1, false);
  const s230 = subsetGet(cube.ep, 2, 3, false);
  const lb10 = Math.max(PT[twist0 * 2048 + flip0], PS[twist0 * 495 + slice0], PF[flip0 * 495 + slice0]);
  const budget = new Budget(nodeBudget);
  const path = new Int8Array(24);
  const childScratch = [];
  for (let d = 0; d < 24; d++) childScratch.push(new Int32Array(18 * 10));
  const epA = new Int8Array(12), epB = new Int8Array(12);
  let chunk = [];
  let candCount = 0;
  const candInfo = stats ? [] : null;
  if (stats) stats.cands = candInfo;
  const SEEN_CAP = 1 << 21, SEEN_MASK = SEEN_CAP - 1;
  const seenKey = new Float64Array(SEEN_CAP);
  const seenBound = new Int8Array(SEEN_CAP);
  function evaluateChunk() {
    if (chunk.length === 0) return;
    chunk.sort((a, b) => a.lb2 - b.lb2);
    for (const cand of chunk) {
      const bound2 = maxTotal - cand.g;
      if (cand.lb2 > bound2 + slack) continue;
      const lastMove = cand.moves.length ? cand.moves[cand.moves.length - 1] : -1;
      const key = ((cand.corner * 40320 + cand.edge) * 24 + cand.se) * 19 + (slack > 0 ? lastMove + 1 : 0);
      const sidx = (key * 2654435761) & SEEN_MASK;
      if (seenKey[sidx] === key + 1 && bound2 <= seenBound[sidx]) continue;
      seenKey[sidx] = key + 1; seenBound[sidx] = bound2;
      const gidx = (key * 2654435761) & P2C_MASK;
      if (slack === 0 && p2cKey[gidx] === key + 1) {
        if (p2cFail[gidx] - 1 >= bound2) continue;
        const cm = p2cMoves.get(key);
        if (cm && cm.length <= bound2) {
          const sol = mergeMoves(cand.moves.concat(cm));
          if (sol.length <= maxTotal) throw { found: sol };
        }
      }
      const cap = Math.min(200000, budget.left);
      if (cap <= 0) throw BUDGET_OUT;
      const p2budget = new Budget(cap);
      const p2 = { moves: [], prevFace: -1 };
      let ok = false;
      let exhausted = false;
      try { ok = slack > 0 ? phase2SearchEff(cand.corner, cand.edge, cand.se, bound2, p2budget, p2, lastMove) : phase2Search(cand.corner, cand.edge, cand.se, bound2, p2budget, p2); } catch (e) { if (e !== BUDGET_OUT) throw e; exhausted = true; }
      budget.left -= (cap - p2budget.left);
      if (slack === 0) {
        if (p2cKey[gidx] !== key + 1) { p2cKey[gidx] = key + 1; p2cFail[gidx] = 0; }
        if (ok) p2cMoves.set(key, p2.moves.slice());
        else if (!exhausted && bound2 + 1 > p2cFail[gidx]) p2cFail[gidx] = bound2 + 1;
      }
      if (ok) {
        const sol = mergeMoves(cand.moves.concat(p2.moves));
        if (sol.length <= maxTotal) throw { found: sol };
      }
    }
    chunk = [];
  }
  function collect(twist, flip, slice, corner, e1, s01, s23, depth, g, prevFace, lb1) {
    if (lb1 > depth) return;
    if (twist === 0 && flip === 0 && slice === 0) {
      let ep = epA, ep2 = epB;
      for (let i = 0; i < 12; i++) ep[i] = cubeEp[i];
      for (let i = 0; i < g; i++) {
        const mb = path[i] * 12;
        for (let to = 0; to < 12; to++) ep2[to] = ep[EP18[mb + to]];
        const tmp = ep; ep = ep2; ep2 = tmp;
      }
      const edge = perm8(ep), se = perm4se(ep);
      const lb2 = phase2LB(corner, edge, se);
      if (g + lb2 <= maxTotal + slack) {
        chunk.push({ moves: Array.from(path.subarray(0, g)), corner, edge, se, lb2, g }); candCount++;
        if (candInfo) candInfo.push({ g, lb2, last: g > 0 ? path[g - 1] : -1, corner, edge, se });
        if (chunk.length >= CHUNK_SIZE) evaluateChunk();
      }
      return;
    }
    if (depth === 0) return;
    const tb = twist * 18, fb = flip * 18, sb = slice * 18, cb = corner * 18, eb = e1 * 18, s01b = s01 * 18, s23b = s23 * 18;
    const d1 = depth - 1;
    const g1 = g + 1;
    const scr = childScratch[g];
    let nch = 0;
    const moves = MOVES_BY_FACE[prevFace + 1];
    for (let mi = 0; mi < moves.length; mi++) {
      const m = moves[mi];
      const f = (m / 3) | 0;
      const nt = TM[tb + m], nf = FM[fb + m], ns = SM[sb + m];
      let clb = PT[(nt << 11) + nf];
      if (clb > d1) continue;
      const v2 = PS[nt * 495 + ns];
      if (v2 > d1) continue;
      if (v2 > clb) clb = v2;
      const v3 = PF[nf * 495 + ns];
      if (v3 > d1) continue;
      if (v3 > clb) clb = v3;
      if (USE_DIST && d1 === 9) {
        if (!distLE9tf(nt, nf, ns)) continue;
      }
      if (USE_DIST && d1 <= 8) {
        const nk = (nt * 2048 + nf) * 495 + ns;
        if (d1 === 8) {
          if (!distLE8tf(nt, nf, ns)) continue;
        } else if (d1 === 7) {
          if (!(B7[nk >>> 5] & (1 << (nk & 31)))) continue;
          if (clb < 7) clb = 7;
        } else {
          const len = m7Lookup(nk);
          if (len < 0 || len > d1) continue;
          if (len > clb) clb = len;
        }
      }
      const nc = CM[cb + m];
      const ns01 = SM01[s01b + m];
      const ns23 = SM23[s23b + m];
      let pd;
      let ne1 = e1;
      if (SUB) {
        const p01 = P01[nc * 132 + ns01];
        const p23 = P23[nc * 132 + ns23];
        pd = p01 > p23 ? p01 : p23;
      } else {
        ne1 = EM1[eb + m];
        pd = PDB ? PDB[nc * 1320 + ne1] : (USE_SMALL ? Math.max(CD[nc], E1D[ne1]) : 0);
      }
      if (g1 + (clb > pd ? clb : pd) > maxTotal + slack) continue;
      if (!ORDER_CHILDREN) {
        if (--budget.left < 0) throw BUDGET_OUT;
        path[g] = m;
        collect(nt, nf, ns, nc, ne1, ns01, ns23, d1, g1, f, clb);
      } else {
        const h = clb > pd ? clb : pd;
        const o = nch * 10;
        scr[o] = h * 128 + pd * 8 + clb; scr[o + 1] = m; scr[o + 2] = nt; scr[o + 3] = nf; scr[o + 4] = ns; scr[o + 5] = nc; scr[o + 6] = ne1; scr[o + 7] = clb; scr[o + 8] = ns01; scr[o + 9] = ns23;
        nch++;
      }
    }
    if (ORDER_CHILDREN) {
      for (let i = 1; i < nch; i++) {
        const o = i * 10;
        const s0 = scr[o], s1 = scr[o + 1], s2 = scr[o + 2], s3 = scr[o + 3], s4 = scr[o + 4], s5 = scr[o + 5], s6 = scr[o + 6], s7 = scr[o + 7], s8 = scr[o + 8], s9 = scr[o + 9];
        let j = i - 1;
        while (j >= 0 && scr[j * 10] > s0) {
          const jo = j * 10, no = jo + 10;
          scr[no] = scr[jo]; scr[no + 1] = scr[jo + 1]; scr[no + 2] = scr[jo + 2]; scr[no + 3] = scr[jo + 3]; scr[no + 4] = scr[jo + 4]; scr[no + 5] = scr[jo + 5]; scr[no + 6] = scr[jo + 6]; scr[no + 7] = scr[jo + 7]; scr[no + 8] = scr[jo + 8]; scr[no + 9] = scr[jo + 9];
          j--;
        }
        const no = (j + 1) * 10;
        scr[no] = s0; scr[no + 1] = s1; scr[no + 2] = s2; scr[no + 3] = s3; scr[no + 4] = s4; scr[no + 5] = s5; scr[no + 6] = s6; scr[no + 7] = s7; scr[no + 8] = s8; scr[no + 9] = s9;
      }
      for (let i = 0; i < nch; i++) {
        const o = i * 10;
        if (--budget.left < 0) throw BUDGET_OUT;
        path[g] = scr[o + 1];
        collect(scr[o + 2], scr[o + 3], scr[o + 4], scr[o + 5], scr[o + 6], scr[o + 8], scr[o + 9], d1, g1, (scr[o + 1] / 3) | 0, scr[o + 7]);
      }
    }
  }
  try {
    const d1lo = d1only >= 0 ? d1only : (USE_DIST ? exactDist1(twist0, flip0, slice0) : lb10);
    const d1hi = d1only >= 0 ? d1only : Math.min(maxTotal, 16);
    for (let d1 = d1lo; d1 <= d1hi; d1++) {
      chunk = []; candCount = 0;
      const before = budget.left;
      collect(twist0, flip0, slice0, corner0, e10, s010, s230, d1, 0, -1, lb10);
      evaluateChunk();
      if (stats) stats.push({ d1, nodes: before - budget.left, cand: candCount });
    }
  } catch (e) {
    if (e && e.found) return { moves: e.found, nodes: nodeBudget - budget.left };
    if (e !== BUDGET_OUT) throw e;
  }
  return { moves: null, nodes: nodeBudget - budget.left };
}

export function solveBoundDFS(cube, maxTotal, nodeBudget, stats = null) {
  const TM = twistMove, FM = flipMove, SM = sliceMove, CM = cornerMoveFull;
  const PT = pruneTF, PS = pruneTS, PF = pruneFS;
  const EP18 = epPerm18;
  const B7 = dist7Bits, B8 = dist8Bits;
  const PDB = USE_PDB ? pdbCE1 : null;
  const cubeEp = cube.ep;
  const twist0 = getTwist(cube.co), flip0 = getFlip(cube.eo), slice0 = getSlice(cube.ep), corner0 = getCorner(cube.cp);
  const e10 = subsetGet(cube.ep, 0, 2, false);
  const lb10 = Math.max(PT[twist0 * 2048 + flip0], PS[twist0 * 495 + slice0], PF[flip0 * 495 + slice0]);
  const budget = new Budget(nodeBudget);
  const path = new Int8Array(24);
  const childScratch = [];
  for (let d = 0; d < 24; d++) childScratch.push(new Int32Array(18 * 8));
  const epA = new Int8Array(12), epB = new Int8Array(12);
  const seen = new Map();
  let leaves = 0, cand = 0, p2calls = 0;
  function tryPhase2(corner, g) {
    let ep = epA, ep2 = epB;
    for (let i = 0; i < 12; i++) ep[i] = cubeEp[i];
    for (let i = 0; i < g; i++) {
      const mb = path[i] * 12;
      for (let to = 0; to < 12; to++) ep2[to] = ep[EP18[mb + to]];
      const tmp = ep; ep = ep2; ep2 = tmp;
    }
    const edge = perm8(ep), se = perm4se(ep);
    const lb2 = phase2LB(corner, edge, se);
    const bound2 = maxTotal - g;
    if (lb2 > bound2) return;
    cand++;
    const key = (corner * 40320 + edge) * 24 + se;
    const prevBound = seen.get(key);
    if (prevBound !== undefined && bound2 <= prevBound) return;
    seen.set(key, bound2);
    const cap = Math.min(200000, budget.left);
    if (cap <= 0) throw BUDGET_OUT;
    p2calls++;
    const p2budget = new Budget(cap);
    const p2 = { moves: [], prevFace: -1 };
    let ok = false;
    try { ok = phase2Search(corner, edge, se, bound2, p2budget, p2); } catch (e) { if (e !== BUDGET_OUT) throw e; }
    budget.left -= (cap - p2budget.left);
    if (ok) {
      const sol = mergeMoves(Array.from(path.subarray(0, g)).concat(p2.moves));
      if (sol.length <= maxTotal) throw { found: sol };
    }
  }
  function dfs(twist, flip, slice, corner, e1, g, prevFace, lb1) {
    if (twist === 0 && flip === 0 && slice === 0) { leaves++; tryPhase2(corner, g); return; }
    if (g >= maxTotal) return;
    const rem = maxTotal - g;
    if (lb1 > rem) return;
    const tb = twist * 18, fb = flip * 18, sb = slice * 18, cb = corner * 18, eb = e1 * 18;
    const g1 = g + 1;
    const rem1 = rem - 1;
    const scr = childScratch[g];
    let nch = 0;
    for (let m = 0; m < 18; m++) {
      const f = (m / 3) | 0;
      if (f === prevFace) continue;
      if (prevFace >= 0 && (f % 3) === (prevFace % 3) && f < prevFace) continue;
      const nt = TM[tb + m], nf = FM[fb + m], ns = SM[sb + m];
      let clb = PT[nt * 2048 + nf];
      if (clb > rem1) continue;
      const v2 = PS[nt * 495 + ns];
      if (v2 > rem1) continue;
      if (v2 > clb) clb = v2;
      const v3 = PF[nf * 495 + ns];
      if (v3 > rem1) continue;
      if (v3 > clb) clb = v3;
      if (USE_DIST && rem1 <= 8) {
        const nk = (nt * 2048 + nf) * 495 + ns;
        if (rem1 === 8) {
          if (!distLE8tf(nt, nf, ns)) continue;
        } else if (rem1 === 7) {
          if (!(B7[nk >>> 5] & (1 << (nk & 31)))) continue;
          if (clb < 7) clb = 7;
        } else {
          const len = m7Lookup(nk);
          if (len < 0 || len > rem1) continue;
          if (len > clb) clb = len;
        }
      }
      const nc = CM[cb + m];
      const ne1 = e1Move[eb + m];
      const pd = PDB ? PDB[nc * 1320 + ne1] : (USE_SMALL ? Math.max(cornerDist[nc], e1Dist[ne1]) : 0);
      const h = clb > pd ? clb : pd;
      if (g1 + h > maxTotal) continue;
      const o = nch * 8;
      scr[o] = h * 128 + pd * 8 + clb; scr[o + 1] = m; scr[o + 2] = nt; scr[o + 3] = nf; scr[o + 4] = ns; scr[o + 5] = nc; scr[o + 6] = ne1; scr[o + 7] = clb;
      nch++;
    }
    for (let i = 1; i < nch; i++) {
      const o = i * 8;
      const s0 = scr[o], s1 = scr[o + 1], s2 = scr[o + 2], s3 = scr[o + 3], s4 = scr[o + 4], s5 = scr[o + 5], s6 = scr[o + 6], s7 = scr[o + 7];
      let j = i - 1;
      while (j >= 0 && scr[j * 8] > s0) {
        const jo = j * 8, no = jo + 8;
        scr[no] = scr[jo]; scr[no + 1] = scr[jo + 1]; scr[no + 2] = scr[jo + 2]; scr[no + 3] = scr[jo + 3]; scr[no + 4] = scr[jo + 4]; scr[no + 5] = scr[jo + 5]; scr[no + 6] = scr[jo + 6]; scr[no + 7] = scr[jo + 7];
        j--;
      }
      const no = (j + 1) * 8;
      scr[no] = s0; scr[no + 1] = s1; scr[no + 2] = s2; scr[no + 3] = s3; scr[no + 4] = s4; scr[no + 5] = s5; scr[no + 6] = s6; scr[no + 7] = s7;
    }
    for (let i = 0; i < nch; i++) {
      const o = i * 8;
      if (--budget.left < 0) throw BUDGET_OUT;
      path[g] = scr[o + 1];
      dfs(scr[o + 2], scr[o + 3], scr[o + 4], scr[o + 5], scr[o + 6], g1, (scr[o + 1] / 3) | 0, scr[o + 7]);
    }
  }
  try {
    dfs(twist0, flip0, slice0, corner0, e10, 0, -1, lb10);
  } catch (e) {
    if (stats) stats.push({ leaves, cand, p2calls });
    if (e && e.found) return { moves: e.found, nodes: nodeBudget - budget.left };
    if (e !== BUDGET_OUT) throw e;
  }
  if (stats) stats.push({ leaves, cand, p2calls });
  return { moves: null, nodes: nodeBudget - budget.left };
}

export function pdbAt(cube){ const c=getCorner(cube.cp); const e1=subsetGet(cube.ep,0,2,false); return pdbCE1[c*1320+e1]; }
export function distInfo(cube){ const t=getTwist(cube.co), f=getFlip(cube.eo), s=getSlice(cube.ep); const nk=(t*2048+f)*495+s; return {t,f,s, in8: distLE8(nk), in7: !!(dist7Bits[nk>>>5]&(1<<(nk&31))), m7: m7Lookup(nk)}; }
export function rootHeuristics(cube){
  const t=getTwist(cube.co), f=getFlip(cube.eo), s=getSlice(cube.ep), c=getCorner(cube.cp);
  const s01=subsetGet(cube.ep,0,1,false), s23=subsetGet(cube.ep,2,3,false);
  return {
    lb1: Math.max(pruneTF[t*2048+f], pruneTS[t*495+s], pruneFS[f*495+s]),
    exact1: exactDist1(t,f,s),
    pd01: pdb01[c*132+s01],
    pd23: pdb23[c*132+s23],
    cornerDist: cornerDist[c],
  };
}

export function buildPdbInto(sab) {
  buildMoveTablesOnly();
  buildPdbCE1(sab);
}
export async function initTables() {
  const { Worker } = await import('node:worker_threads');
  const sab = new SharedArrayBuffer(40320 * 1320);
  const w = new Worker(new URL('./pdb-worker.mjs', import.meta.url), { workerData: { sab } });
  const done = new Promise((res, rej) => { w.on('message', res); w.on('error', rej); });
  initTablesSync(true);
  await done;
  pdbCE1 = new Uint8Array(sab);
  await w.terminate();
}

export function getShared() {
  return {
    twistMove: twistMove.buffer, flipMove: flipMove.buffer, sliceMove: sliceMove.buffer,
    cornerMove: cornerMove.buffer, edgeMove: edgeMove.buffer, sliceEdgeMove: sliceEdgeMove.buffer,
    cornerMoveFull: cornerMoveFull.buffer, pruneTF: pruneTF.buffer, pruneTS: pruneTS.buffer,
    pruneFS: pruneFS.buffer, pruneCS: pruneCS.buffer, pruneES: pruneES.buffer,
    cornerDist: cornerDist.buffer, epPerm18: epPerm18.buffer, e1Move: e1Move.buffer,
    dist7Bits: dist7Bits.buffer, dist8Bits: dist8Bits.buffer, pdbCE1: pdbCE1.buffer,
    e1Dist: e1Dist.buffer, m7Key: m7Key.buffer, m7Len: m7Len.buffer, m7Used: m7Used.buffer,
    subMove01: subMove01.buffer, subMove23: subMove23.buffer, pdb01: pdb01.buffer, pdb23: pdb23.buffer,
  };
}
export function initFromShared(g) {
  twistMove = new Uint16Array(g.twistMove); flipMove = new Uint16Array(g.flipMove);
  sliceMove = new Uint16Array(g.sliceMove); cornerMove = new Uint16Array(g.cornerMove);
  edgeMove = new Uint16Array(g.edgeMove); sliceEdgeMove = new Uint8Array(g.sliceEdgeMove);
  cornerMoveFull = new Uint16Array(g.cornerMoveFull); pruneTF = new Uint8Array(g.pruneTF);
  pruneTS = new Uint8Array(g.pruneTS); pruneFS = new Uint8Array(g.pruneFS);
  pruneCS = new Uint8Array(g.pruneCS); pruneES = new Uint8Array(g.pruneES);
  cornerDist = new Int8Array(g.cornerDist); epPerm18 = new Int8Array(g.epPerm18);
  e1Move = new Uint16Array(g.e1Move); dist7Bits = new Uint32Array(g.dist7Bits);
  dist8Bits = new Uint32Array(g.dist8Bits); pdbCE1 = new Uint8Array(g.pdbCE1);
  e1Dist = new Int8Array(g.e1Dist); m7Key = new Uint32Array(g.m7Key); m7Len = new Uint8Array(g.m7Len); m7Used = new Uint8Array(g.m7Used);
  subMove01 = new Uint16Array(g.subMove01); subMove23 = new Uint16Array(g.subMove23); pdb01 = new Uint8Array(g.pdb01); pdb23 = new Uint8Array(g.pdb23);
}

