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

const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U,U2,U',D,D2,D',R2,F2,L2,B2
let twistMove, flipMove, sliceMove, cornerMove, edgeMove, sliceEdgeMove, cornerMoveFull;
const sabU8 = (n) => new Uint8Array(new SharedArrayBuffer(n));
const sabI8 = (n) => new Int8Array(new SharedArrayBuffer(n));
const sabU16 = (n) => new Uint16Array(new SharedArrayBuffer(n * 2));
const sabU32 = (n) => new Uint32Array(new SharedArrayBuffer(n * 4));
let pruneTS, pruneFS, pruneCS, pruneES, pruneTF, cornerDist;
let epPerm18, e1Move;
let dist8Bits, dist7Bits, pdbCE1, e1Dist;
export let USE_PDB = true;
export function setUsePdb(v){ USE_PDB = v; }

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
  buildMitm7Hash();
  buildDist8();
  if (!skipPdb) buildPdbCE1();
  { const solvedEp = new Int8Array([0,1,2,3,4,5,6,7,8,9,10,11]); const st = subsetGet(solvedEp, 0, 2, false); e1Dist = sabI8(1320).fill(-1); e1Dist[st]=0; const q=[st]; for(let i=0;i<q.length;i++){ const cur=q[i]; for(let m=0;m<18;m++){ const n=e1Move[cur*18+m]; if(e1Dist[n]===-1){ e1Dist[n]=e1Dist[cur]+1; q.push(n); } } } }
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

function buildPdbCE(sab, moveTable, lo, hi) {
  const total = 40320 * 1320;
  const pdb = sab ? new Uint8Array(sab) : new Uint8Array(total);
  const visited = new Uint32Array(Math.floor((total + 31) / 32));
  const solvedEp = new Int8Array([0,1,2,3,4,5,6,7,8,9,10,11]);
  const start = subsetGet(solvedEp, lo, hi, false);
  pdb[start] = 0;
  visited[start >>> 5] |= (1 << (start & 31));
  const CM1320 = new Uint32Array(40320 * 18);
  for (let i = 0; i < 40320 * 18; i++) CM1320[i] = cornerMoveFull[i] * 1320;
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
  const queue = new Uint32Array(total);
  const qFace = new Int8Array(total);
  let qh = 0, qt = 0;
  queue[qt] = start; qFace[qt] = -1; qt++;
  const PDB = pdb, EM = moveTable, VIS = visited;
  while (qh < qt) {
    const st = queue[qh], lf = qFace[qh]; qh++;
    const d = PDB[st] + 1;
    const e1 = st % 1320;
    const c = (st / 1320) | 0;
    const cb = c * 18, eb = e1 * 18;
    const moves = movesByFace[lf + 1];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const ns = CM1320[cb + m] + EM[eb + m];
      const wi = ns >>> 5;
      const bit = 1 << (ns & 31);
      if (!(VIS[wi] & bit)) { VIS[wi] |= bit; PDB[ns] = d; queue[qt] = ns; qFace[qt] = (m / 3) | 0; qt++; }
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

function exactDist1(t, f, s) {
  const nk = (t * 2048 + f) * 495 + s;
  const len = m7Lookup(nk);
  if (len >= 0) return len;
  const B8 = dist8Bits;
  if (B8[nk >>> 5] & (1 << (nk & 31))) return 8;
  const TM = twistMove, FM = flipMove, SM = sliceMove;
  for (let m = 0; m < 18; m++) {
    const nk2 = (TM[t * 18 + m] * 2048 + FM[f * 18 + m]) * 495 + SM[s * 18 + m];
    if (B8[nk2 >>> 5] & (1 << (nk2 & 31))) return 9;
  }
  for (let m1 = 0; m1 < 18; m1++) {
    const t1 = TM[t * 18 + m1], f1 = FM[f * 18 + m1], s1 = SM[s * 18 + m1];
    for (let m2 = 0; m2 < 18; m2++) {
      const nk2 = (TM[t1 * 18 + m2] * 2048 + FM[f1 * 18 + m2]) * 495 + SM[s1 * 18 + m2];
      if (B8[nk2 >>> 5] & (1 << (nk2 & 31))) return 10;
    }
  }
  for (let m1 = 0; m1 < 18; m1++) {
    const t1 = TM[t * 18 + m1], f1 = FM[f * 18 + m1], s1 = SM[s * 18 + m1];
    for (let m2 = 0; m2 < 18; m2++) {
      const t2 = TM[t1 * 18 + m2], f2 = FM[f1 * 18 + m2], s2 = SM[s1 * 18 + m2];
      for (let m3 = 0; m3 < 18; m3++) {
        const nk2 = (TM[t2 * 18 + m3] * 2048 + FM[f2 * 18 + m3]) * 495 + SM[s2 * 18 + m3];
        if (B8[nk2 >>> 5] & (1 << (nk2 & 31))) return 11;
      }
    }
  }
  return 12;
}

export function lowerBound1(cube) {
  const t = getTwist(cube.co), f = getFlip(cube.eo), s = getSlice(cube.ep);
  return Math.max(pruneTF[t * 2048 + f], pruneTS[t * 495 + s], pruneFS[f * 495 + s]);
}

export function solveBound(cube, maxTotal, nodeBudget, d1only = -1) {
  const TM = twistMove, FM = flipMove, SM = sliceMove, CM = cornerMoveFull;
  const PT = pruneTF, PS = pruneTS, PF = pruneFS;
  const EP18 = epPerm18;
  const B7 = dist7Bits, B8 = dist8Bits;
  const PDB = pdbCE1;
  const cubeEp = cube.ep;
  const twist0 = getTwist(cube.co), flip0 = getFlip(cube.eo), slice0 = getSlice(cube.ep), corner0 = getCorner(cube.cp);
  const e10 = subsetGet(cube.ep, 0, 2, false);
  const lb10 = Math.max(PT[twist0 * 2048 + flip0], PS[twist0 * 495 + slice0], PF[flip0 * 495 + slice0]);
  const budget = new Budget(nodeBudget);
  const path = new Int8Array(24);
  const epA = new Int8Array(12), epB = new Int8Array(12);
  let chunk = [];
  const seen = new Map();
  function evaluateChunk() {
    if (chunk.length === 0) return;
    chunk.sort((a, b) => a.lb2 - b.lb2);
    for (const cand of chunk) {
      const bound2 = maxTotal - cand.g;
      if (cand.lb2 > bound2) continue;
      const key = (cand.corner * 40320 + cand.edge) * 24 + cand.se;
      const prevBound = seen.get(key);
      if (prevBound !== undefined && bound2 <= prevBound) continue;
      seen.set(key, bound2);
      const cap = Math.min(1000000, budget.left);
      if (cap <= 0) throw BUDGET_OUT;
      const p2budget = new Budget(cap);
      const p2 = { moves: [], prevFace: -1 };
      let ok = false;
      try { ok = phase2Search(cand.corner, cand.edge, cand.se, bound2, p2budget, p2); } catch (e) { if (e !== BUDGET_OUT) throw e; }
      budget.left -= (cap - p2budget.left);
      if (ok) {
        const sol = mergeMoves(cand.moves.concat(p2.moves));
        if (sol.length <= maxTotal) throw { found: sol };
      }
    }
    chunk = [];
  }
  function collect(twist, flip, slice, corner, e1, depth, g, prevFace, lb1) {
    if (lb1 > depth) return;
    if (twist === 0 && flip === 0 && slice === 0) {
      let ep = epA, ep2 = epB;
      for (let i = 0; i < 12; i++) ep[i] = cubeEp[i];
      for (let i = 0; i < g; i++) {
        const mb = path[i] * 12;
        for (let to = 0; to < 12; to++) ep2[to] = ep[EP18[mb + to]];
        const tmp = ep; ep = ep2; ep2 = tmp;
      }
      const edge = getEdgeUD(ep), se = getSliceEdge(ep);
      const lb2 = phase2LB(corner, edge, se);
      if (g + lb2 <= maxTotal) {
        chunk.push({ moves: Array.from(path.subarray(0, g)), corner, edge, se, lb2, g });
        if (chunk.length >= 3000) evaluateChunk();
      }
      return;
    }
    if (depth === 0) return;
    const tb = twist * 18, fb = flip * 18, sb = slice * 18, cb = corner * 18, eb = e1 * 18;
    const d1 = depth - 1;
    const g1 = g + 1;
    for (let m = 0; m < 18; m++) {
      const f = (m / 3) | 0;
      if (f === prevFace) continue;
      if (prevFace >= 0 && (f % 3) === (prevFace % 3) && f < prevFace) continue;
      const nt = TM[tb + m], nf = FM[fb + m], ns = SM[sb + m];
      let clb = PT[nt * 2048 + nf];
      if (clb > d1) continue;
      const v2 = PS[nt * 495 + ns];
      if (v2 > d1) continue;
      if (v2 > clb) clb = v2;
      const v3 = PF[nf * 495 + ns];
      if (v3 > d1) continue;
      if (v3 > clb) clb = v3;
      if (d1 <= 8) {
        const nk = (nt * 2048 + nf) * 495 + ns;
        if (d1 === 8) {
          if (!(B8[nk >>> 5] & (1 << (nk & 31)))) continue;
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
      const ne1 = e1Move[eb + m];
      const pd = PDB[nc * 1320 + ne1];
      if (g1 + (clb > pd ? clb : pd) > maxTotal) continue;
      if (--budget.left < 0) throw BUDGET_OUT;
      path[g] = m;
      collect(nt, nf, ns, nc, ne1, d1, g1, f, clb);
    }
  }
  try {
    const d1lo = d1only >= 0 ? d1only : exactDist1(twist0, flip0, slice0);
    const d1hi = d1only >= 0 ? d1only : Math.min(maxTotal, 16);
    for (let d1 = d1lo; d1 <= d1hi; d1++) {
      chunk = [];
      collect(twist0, flip0, slice0, corner0, e10, d1, 0, -1, lb10);
      evaluateChunk();
    }
  } catch (e) {
    if (e && e.found) return { moves: e.found, nodes: nodeBudget - budget.left };
    if (e !== BUDGET_OUT) throw e;
  }
  return { moves: null, nodes: nodeBudget - budget.left };
}

export function pdbAt(cube){ const c=getCorner(cube.cp); const e1=subsetGet(cube.ep,0,2,false); return pdbCE1[c*1320+e1]; }
export function distInfo(cube){ const t=getTwist(cube.co), f=getFlip(cube.eo), s=getSlice(cube.ep); const nk=(t*2048+f)*495+s; return {t,f,s, in8: distLE8(nk), in7: !!(dist7Bits[nk>>>5]&(1<<(nk&31))), m7: m7Lookup(nk)}; }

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
}

