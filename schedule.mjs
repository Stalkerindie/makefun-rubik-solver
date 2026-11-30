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

// --- solve all ---

export function solveCube(s) {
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
  let budget = 17000000;
  let best = null;
  const bestLen = () => best ? best.length : 99;
  function trySolve(v, target, slice) {
    if (budget <= 0) return false;
    const r = S.solveBound(v.cc, target, Math.min(slice, budget));
    budget -= r.nodes;
    if (!r.moves) return false;
    const mv = unview(r.moves, v.R, v.useInv);
    if (!cube.clone().apply(mv).isSolved()) return false;
    if (!best || mv.length < best.length) best = mv;
    return true;
  }
  function probe(target, slice, vs) {
    for (const v of vs) if (trySolve(v, target, slice)) return;
  }
  trySolve(idv, 20, 2000000);
  if (bestLen() > 17) trySolve(idv, 17, 200000);
  if (bestLen() > 17) probe(17, 20000, ordered);
  if (bestLen() > 17) probe(17, 1000000, lbViews.slice(0, 2));
  if (bestLen() > 17) trySolve(idv, 17, 5000000);
  if (bestLen() > 18) trySolve(idv, 18, 6000000);
  if (bestLen() > 18) trySolve(invv, 18, 6000000);
  if (bestLen() > 16) probe(16, 50000, ordered.slice(0, 4));
  if (!best) trySolve(idv, 21, 30000000);
  return best;
}
