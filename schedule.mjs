import { Cube } from './cube.mjs';
import * as S from './solver.mjs';

const FACES = 'URFDLB';
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [[f('U',9),f('R',1),f('F',3)],[f('U',7),f('F',1),f('L',3)],[f('U',1),f('L',1),f('B',3)],[f('U',3),f('B',1),f('R',3)],[f('D',3),f('F',9),f('R',7)],[f('D',1),f('L',9),f('F',7)],[f('D',7),f('B',9),f('L',7)],[f('D',9),f('R',9),f('B',7)]];
const EDGE_FACELET = [[f('U',6),f('R',2)],[f('U',8),f('F',2)],[f('U',4),f('L',2)],[f('U',2),f('B',2)],[f('D',6),f('R',8)],[f('D',2),f('F',8)],[f('D',4),f('L',8)],[f('D',8),f('B',8)],[f('F',6),f('R',4)],[f('F',4),f('L',6)],[f('B',6),f('L',4)],[f('B',4),f('R',6)]];
const CPOS = [[1,1,1],[-1,1,1],[-1,1,-1],[1,1,-1],[1,-1,1],[-1,-1,1],[-1,-1,-1],[1,-1,-1]];
const EPOS = [[1,1,0],[0,1,1],[-1,1,0],[0,1,-1],[1,-1,0],[0,-1,1],[-1,-1,0],[0,-1,-1],[1,0,1],[-1,0,1],[-1,0,-1],[1,0,-1]];
const NOR = { U:[0,1,0], R:[1,0,0], F:[0,0,1], D:[0,-1,0], L:[-1,0,0], B:[0,0,-1] };
const faceOfVec = (v) => { for (const fc of FACES) { const n = NOR[fc]; if (n[0]===v[0]&&n[1]===v[1]&&n[2]===v[2]) return fc; } throw new Error('vec'); };
const geom = new Array(54);
for (let i=0;i<6;i++) geom[9*i+4] = { pos: NOR[FACES[i]], nor: NOR[FACES[i]] };
CORNER_FACELET.forEach((fl,i)=>fl.forEach(idx=>geom[idx]={pos:CPOS[i],nor:NOR[FACES[(idx/9)|0]]}));
EDGE_FACELET.forEach((fl,i)=>fl.forEach(idx=>geom[idx]={pos:EPOS[i],nor:NOR[FACES[(idx/9)|0]]}));
const gkey = (p,n)=>p.join(',')+'|'+n.join(',');
const idxByKey = new Map(geom.map((g,i)=>[gkey(g.pos,g.nor),i]));
function detSign(perm){ let inv=0; for(let i=0;i<3;i++)for(let j=i+1;j<3;j++) if(perm[i]>perm[j]) inv++; return inv%2?-1:1; }
const rotations = [];
for (const perm of [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]) for (let mask=0;mask<8;mask++){ const sign=[0,1,2].map(i=>(mask>>i&1)?-1:1); if(detSign(perm)*sign[0]*sign[1]*sign[2]===1) rotations.push({perm,sign}); }
const applyR = (R,v)=>[0,1,2].map(i=>R.sign[i]*v[R.perm[i]]);
function transform(s,R){ const t=new Array(54); for(let i=0;i<54;i++){ const j=idxByKey.get(gkey(applyR(R,geom[i].pos),applyR(R,geom[i].nor))); t[j]=faceOfVec(applyR(R,NOR[s[i]])); } return t.join(''); }
function faceMap(R){ const m={}; for(const fc of FACES) m[fc]=faceOfVec(applyR(R,NOR[fc])); return m; }
function invCube(c){ const inv=new Cube(); for(let i=0;i<8;i++){inv.cp[c.cp[i]]=i;inv.co[c.cp[i]]=(3-c.co[i])%3;} for(let i=0;i<12;i++){inv.ep[c.ep[i]]=i;inv.eo[c.ep[i]]=c.eo[i];} return inv; }
function invMoves(moves){ return moves.slice().reverse().map(m=>{ const p=m%3; return m-p+(p===1?1:(p===0?2:0)); }); }
function unview(moves, R, useInv){
  let mv = useInv ? invMoves(moves) : moves.slice();
  const fm = faceMap(R);
  const invFm = {};
  for (const fc of FACES) invFm[fm[fc]] = fc;
  mv = mv.map(m=>FACES.indexOf(invFm[FACES[(m/3)|0]])*3+(m%3));
  return mv;
}

// Views related by a UD-axis-preserving rotation have isomorphic two-phase
// searches (the phase-1 subgroup and the phase-2 move set are invariant), so
// only one representative per orbit needs to be searched.
const UD_ROTATIONS = rotations.filter((R) => R.perm[1] === 1);
function orbitKey(rotIdx, useInv) {
  const R = rotations[rotIdx];
  let best = null;
  for (const Sr of UD_ROTATIONS) {
    const perm = [0, 1, 2].map((i) => R.perm[Sr.perm[i]]);
    const sign = [0, 1, 2].map((i) => Sr.sign[i] * R.sign[Sr.perm[i]]);
    const k = perm.join('') + ':' + sign.join(',');
    if (best === null || k < best) best = k;
  }
  return best + '|' + (useInv ? 1 : 0);
}

const viewsCache = new Map();
export function makeViews(s) {
  const hit = viewsCache.get(s);
  if (hit) return hit;
  const cube = Cube.fromFacelets(s);
  const views = [];
  for (const R of rotations) {
    const tc = Cube.fromFacelets(transform(s, R));
    for (const useInv of [false, true]) {
      const cc = useInv ? invCube(tc) : tc;
      views.push({ cc, R, useInv, lb: S.lowerBound1(cc) });
    }
  }
  const lbViews = views.slice().sort((a, b) => a.lb - b.lb);
  const isId = (v) => v.R.perm[0] === 0 && v.R.perm[1] === 1 && v.R.perm[2] === 2 && v.R.sign[0] === 1 && v.R.sign[1] === 1 && v.R.sign[2] === 1;
  const idv = views.find(v => !v.useInv && isId(v));
  const invv = views.find(v => v.useInv && isId(v));
  const ordered = [idv, invv, ...lbViews.filter(v => v !== idv && v !== invv)];
  const seenOrbits = new Set();
  const reps = [];
  views.forEach((v, i) => {
    const k = orbitKey((i / 2) | 0, i % 2 === 1);
    if (!seenOrbits.has(k)) { seenOrbits.add(k); reps.push({ v, i, exact: S.exactDist1Of(v.cc) }); }
  });
  const minExact = Math.min(...reps.map((r) => r.exact));
  reps.sort((a, b) => ((a.exact === minExact ? 1 : 0) - (b.exact === minExact ? 1 : 0)) || (a.exact - b.exact) || (a.v.lb - b.v.lb) || (a.i - b.i));
  const repViews = reps.map((r) => r.v);
  const out = { cube, views, lbViews, idv, invv, ordered, repViews };
  viewsCache.set(s, out);
  return out;
}

function pickView(vs, name) {
  if (name === 'id') return vs.idv;
  if (name === 'inv') return vs.invv;
  if (name.startsWith('lb')) return vs.lbViews[Number(name.slice(2))];
  if (name.startsWith('ord')) return vs.ordered[Number(name.slice(3))];
  if (name.startsWith('rep')) return vs.repViews[Number(name.slice(3))];
  if (name.startsWith('v')) return vs.views[Number(name.slice(1))];
  throw new Error(name);
}

// One deterministic stage: returns {moves|null, nodes}. moves are in original orientation.
export function runStage(s, stage) {
  const vs = makeViews(s);
  const v = pickView(vs, stage.view);
  const r = S.solveBound(v.cc, stage.target, stage.budget, stage.d1only ?? -1, null, stage.slack ?? 0);
  if (!r.moves) return { moves: null, nodes: r.nodes };
  const mv = unview(r.moves, v.R, v.useInv);
  if (!vs.cube.clone().apply(mv).isSolved()) return { moves: null, nodes: r.nodes };
  return { moves: mv, nodes: r.nodes };
}
