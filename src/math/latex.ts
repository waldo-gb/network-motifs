// Symbolic and numeric LaTeX (KaTeX-compatible) for the node equations (SPEC §1).
import type { EdgeParams, EquationLatex, InputSignal, Motif, MotifNode } from '../model/types';
import { occPairs, occRegulators, occStates, pairCoop, stateActivity } from './occupancy';

/** Compact number formatting (up to 4 significant figures, trailing zeros trimmed) as LaTeX. */
export function fmtNum(v: number): string {
  if (Number.isNaN(v)) return '\\text{NaN}';
  if (!Number.isFinite(v)) return v > 0 ? '\\infty' : '-\\infty';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e-3 && a < 1e4) return String(parseFloat(v.toPrecision(4)));
  let e = Math.floor(Math.log10(a));
  let m = parseFloat((v / Math.pow(10, e)).toPrecision(4));
  if (Math.abs(m) >= 10) {
    m /= 10;
    e += 1;
    m = parseFloat(m.toPrecision(4));
  }
  if (m === 1) return `10^{${e}}`;
  if (m === -1) return `-10^{${e}}`;
  return `${m} \\times 10^{${e}}`;
}

/** Number safe to use as the base of a power. */
function numBase(v: number): string {
  const s = fmtNum(v);
  return /\\times|\^|^-|\\/.test(s) ? `\\left(${s}\\right)` : s;
}

const TEXT_ESC: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '{': '\\{',
  '}': '\\}',
  $: '\\$',
  '&': '\\&',
  '#': '\\#',
  _: '\\_',
  '%': '\\%',
  '^': '\\textasciicircum{}',
  '~': '\\textasciitilde{}',
};

/** LaTeX for a node label used as a variable. */
export function texLabel(label: string): string {
  const l = String(label ?? '').trim() || '?';
  if (/^[A-Za-z]$/.test(l)) return l;
  if (/^[A-Za-z0-9]+$/.test(l)) return `\\mathrm{${l}}`;
  return `\\text{${l.replace(/[\\{}$&#_%^~]/g, (c) => TEXT_ESC[c])}}`;
}

function isSimple(label: string): boolean {
  return /^[A-Za-z]$/.test(String(label ?? '').trim());
}

/** Subscript for an edge parameter, e.g. "XY" or "\mathrm{AB},Y". */
function pairSub(from: string, to: string): string {
  return isSimple(from) && isSimple(to) ? `${from.trim()}${to.trim()}` : `${texLabel(from)},${texLabel(to)}`;
}

/** Symbol of a node parameter, exactly as used in equations(): \beta_{Y}, \alpha_{Y}, b_{Y}, Y_{0}. */
export function texParam(sym: 'beta' | 'alpha' | 'basal' | 'x0', label: string): string {
  const L = texLabel(label);
  switch (sym) {
    case 'beta':
      return `\\beta_{${L}}`;
    case 'alpha':
      return `\\alpha_{${L}}`;
    case 'basal':
      return `b_{${L}}`;
    case 'x0':
      return `${L}_{0}`;
  }
}

/** Symbol of an edge parameter, exactly as used in equations(): K_{XY}, n_{XY}, k_{XY}. Use 'I' as fromLabel for the input edge. */
export function texEdgeParam(sym: 'K' | 'n' | 'k', fromLabel: string, toLabel: string): string {
  return `${sym}_{${pairSub(fromLabel, toLabel)}}`;
}

interface Reg {
  src: string; // raw label ('I' for input)
  p: EdgeParams;
}

function powSym(x: string, n: string): string {
  return `${x}^{${n}}`;
}
function powNum(x: string, n: number): string {
  return n === 1 ? x : `${x}^{${fmtNum(n)}}`;
}

function factorTex(r: Reg, target: string, numeric: boolean): string {
  const x = r.src === 'I' ? 'I' : texLabel(r.src);
  const K = texEdgeParam('K', r.src, target);
  const nn = texEdgeParam('n', r.src, target);
  const { kind, sign } = r.p;
  if (kind === 'linear') {
    // linear activation only (linear inh is a sink)
    return `\\frac{${x}}{${numeric ? fmtNum(r.p.K) : K}}`;
  }
  let xn: string, Kn: string;
  if (numeric) {
    xn = powNum(x, r.p.n);
    Kn = powNum(numBase(r.p.K), r.p.n);
  } else {
    xn = powSym(x, nn);
    Kn = powSym(K, nn);
  }
  return sign === 'act' ? `\\frac{${xn}}{${Kn} + ${xn}}` : `\\frac{${Kn}}{${Kn} + ${xn}}`;
}

// ---------------------------------------------------------------- v3 symbols

type SignalKey = 'level' | 'tOn' | 'tOff' | 'period' | 'duty' | 'low';

/** Symbol of a signal parameter. nodeLabel null = legacy input I(t). */
export function texSignalParam(key: SignalKey, nodeLabel: string | null): string {
  if (nodeLabel === null) {
    return {
      level: 'I_{\\max}',
      tOn: 't_{\\mathrm{on}}',
      tOff: 't_{\\mathrm{off}}',
      period: 'T_{I}',
      duty: 'd_{I}',
      low: '\\ell_{I}',
    }[key];
  }
  const L = texLabel(nodeLabel);
  return {
    level: `L_{${L}}`,
    tOn: `t_{\\mathrm{on},${L}}`,
    tOff: `t_{\\mathrm{off},${L}}`,
    period: `T_{${L}}`,
    duty: `d_{${L}}`,
    low: `\\ell_{${L}}`,
  }[key];
}

/** Goldbeter–Koshland switch symbols: K_{a,Y}, v_{i,Y}, K_{i,Y}. */
export function texSwitchParam(key: 'Ka' | 'vi' | 'Ki', label: string): string {
  const L = texLabel(label);
  return key === 'Ka' ? `K_{a,${L}}` : key === 'Ki' ? `K_{i,${L}}` : `v_{i,${L}}`;
}

/** SUM term weight symbol w_{g,Y}. */
export function texTermWeight(g: number, label: string): string {
  return `w_{${g},${texLabel(label)}}`;
}

const regTex = (l: string) => (l === 'I' ? 'I' : texLabel(l));

/** Cooperativity of a regulator pair at a node: \omega^{Y}_{A,B} (labels sorted). */
export function texCoop(nodeLabel: string, labelA: string, labelB: string): string {
  const [a, b] = [labelA, labelB].sort();
  return `\\omega^{${texLabel(nodeLabel)}}_{${regTex(a)},${regTex(b)}}`;
}

/** Activity of a binding state at a node: a^{Y}_{A,B} (labels sorted), a^{Y}_{\varnothing} for the empty site. */
export function texActivity(nodeLabel: string, labels: string[]): string {
  const sub = labels.length ? [...labels].sort().map(regTex).join(',') : '\\varnothing';
  return `a^{${texLabel(nodeLabel)}}_{${sub}}`;
}

/** Occupancy weight symbol of a regulator: q_{XY}. */
function texQ(src: string, target: string): string {
  return `q_{${pairSub(src, target)}}`;
}

function signalTex(sig: InputSignal, nodeLabel: string, numeric: boolean): string {
  const P = (k: SignalKey) => (numeric ? fmtNum(sig[k]) : texSignalParam(k, nodeLabel));
  const Y = `${texLabel(nodeLabel)}(t)`;
  const cases = (rows: [string, string][]) => `\\begin{cases} ${rows.map(([v, c]) => `${v}, & ${c}`).join(' \\\\ ')} \\end{cases}`;
  switch (sig.type) {
    case 'constant':
      return `${Y} = ${P('level')}`;
    case 'step':
      return `${Y} = ${cases([
        ['0', `t < ${P('tOn')}`],
        [P('level'), `t \\ge ${P('tOn')}`],
      ])}`;
    case 'pulse':
      return `${Y} = ${cases([
        [P('level'), `${P('tOn')} \\le t < ${P('tOff')}`],
        ['0', '\\text{otherwise}'],
      ])}`;
    case 'sine':
      return `${Y} = ${P('level')} \\, \\frac{1 + \\sin(2\\pi t / ${P('period')})}{2}`;
    case 'square': {
      const T = P('period');
      return `${Y} = ${cases([
        [P('level'), `t \\ge ${P('tOn')} \\text{ and } (t - ${P('tOn')}) \\bmod ${T} < ${P('duty')} \\, ${T}`],
        [P('low'), '\\text{otherwise}'],
      ])}`;
    }
    case 'steps': {
      const st = sig.steps ?? [];
      if (!numeric) return `${Y} = v_{k} \\text{ for } t_{k} \\le t < t_{k+1} \\quad (${st.length} \\text{ step${st.length === 1 ? '' : 's'}; } 0 \\text{ before } t_{1})`;
      if (!st.length) return `${Y} = 0`;
      if (st.length > 8) return `${Y} = \\text{piecewise constant, ${st.length} steps from } t = ${fmtNum(st[0].t)}`;
      const rows: [string, string][] = [];
      if (st[0].t > 0) rows.push(['0', `t < ${fmtNum(st[0].t)}`]);
      st.forEach((p, i) => {
        const next = st[i + 1];
        rows.push([fmtNum(p.value), next ? `${fmtNum(p.t)} \\le t < ${fmtNum(next.t)}` : `t \\ge ${fmtNum(p.t)}`]);
      });
      return `${Y} = ${cases(rows)}`;
    }
  }
}

function occupancyDefs(motif: Motif, node: MotifNode, numeric: boolean): string[] {
  const regs = occRegulators(motif, node);
  const states = occStates(regs);
  const t = node.label;
  const Th = `\\Theta_{${texLabel(t)}}`;
  if (!regs.length) return [`${Th} = ${numeric ? fmtNum(states.length ? stateActivity(node, states[0]) : 1) : texActivity(t, [])}`];
  const qDefs = regs.map((r) => {
    const x = regTex(r.label);
    const lin = r.edge.kind === 'linear';
    let rhs: string;
    if (numeric) {
      const frac = `\\frac{${x}}{${fmtNum(r.edge.K)}}`;
      rhs = lin || r.edge.n === 1 ? frac : `\\left(${frac}\\right)^{${fmtNum(r.edge.n)}}`;
    } else {
      const frac = `\\frac{${x}}{${texEdgeParam('K', r.label, t)}}`;
      rhs = lin ? frac : `\\left(${frac}\\right)^{${texEdgeParam('n', r.label, t)}}`;
    }
    return `${texQ(r.label, t)} = ${rhs}`;
  });
  const lines = [qDefs.join(', \\quad ')];
  if (states.length > 8 || !states.length) {
    lines.push(
      `${Th} = \\frac{\\sum_{s} a_{s} w_{s}}{\\sum_{s} w_{s}}, \\quad w_{s} = \\prod_{e \\in s} q_{e} \\prod_{\\{e, e'\\} \\subseteq s} \\omega_{e e'} \\quad (${states.length} \\text{ states})`,
    );
    return lines;
  }
  const pairs = occPairs(regs);
  const weight = (mask: number) => {
    if (!mask) return '1';
    const f: string[] = [];
    for (const p of pairs)
      if (mask & (1 << p.i) && mask & (1 << p.j)) {
        const w = pairCoop(node, p.key);
        if (!numeric) f.push(texCoop(t, regs[p.i].label, regs[p.j].label));
        else if (w !== 1) f.push(fmtNum(w));
      }
    regs.forEach((r, i) => {
      if (mask & (1 << i)) f.push(texQ(r.label, t));
    });
    return f.join(numeric ? ' \\cdot ' : ' \\, ');
  };
  const num: string[] = [];
  const den: string[] = [];
  for (const st of states) {
    const w = weight(st.mask);
    den.push(w);
    // symbolic: every state's a_s is shown (all are editable); numeric: zero-activity states drop out
    const a = stateActivity(node, st);
    if (numeric && a === 0) continue;
    const labels = st.mask ? regs.filter((_, i) => st.mask & (1 << i)).map((r) => r.label) : [];
    const coef = numeric ? (a === 1 ? '' : fmtNum(a)) : texActivity(t, labels);
    num.push(coef ? (w === '1' ? coef : `${coef} ${numeric ? '\\cdot' : '\\,'} ${w}`) : w);
  }
  lines.push(`${Th} = \\frac{${num.length ? num.join(' + ') : '0'}}{${den.join(' + ')}}`);
  return lines;
}

function sumF(node: MotifNode, regs: Reg[], numeric: boolean): string {
  const t = node.label;
  const prod = regs.filter((r) => !(r.p.kind === 'linear' && r.p.sign === 'inh'));
  const term = (r: Reg) => Math.max(0, Math.min(4, Math.round(r.p.term ?? 1)));
  const groups: string[] = [];
  for (let g = 1; g <= 4; g++) {
    const fs = prod.filter((r) => term(r) === g).map((r) => factorTex(r, t, numeric));
    if (!fs.length) continue;
    const w = numeric ? fmtNum(node.termWeights?.[g - 1] ?? 1) : texTermWeight(g, t);
    groups.push(`${w} \\, ${fs.join(' \\, ')}`);
  }
  const gates = prod.filter((r) => term(r) === 0).map((r) => factorTex(r, t, numeric));
  const S = groups.length > 1 || (groups.length === 1 && gates.length) ? `\\left(${groups.join(' + ')}\\right)` : groups.join('');
  return [S, ...gates].filter(Boolean).join(' \\cdot ');
}

function nodeEquation(motif: Motif, node: MotifNode, numeric: boolean): string {
  if (node.kind === 'input') return signalTex(node.signal, node.label, numeric);
  return speciesEquation(motif, node, numeric);
}

function speciesEquation(motif: Motif, node: MotifNode, numeric: boolean): string {
  const label = (id: string) => motif.nodes.find((v) => v.id === id)?.label ?? id;
  const regs: Reg[] = [];
  if (motif.input?.nodeId === node.id) regs.push({ src: 'I', p: motif.input.edge });
  for (const e of motif.edges) if (e.to === node.id) regs.push({ src: label(e.from), p: e });

  const Y = texLabel(node.label);
  const t = node.label;
  const acts = regs.filter((r) => r.p.sign === 'act');
  const inhs = regs.filter((r) => r.p.sign === 'inh' && r.p.kind === 'hill');
  const sinks = regs.filter((r) => r.p.sign === 'inh' && r.p.kind === 'linear');

  // production function F
  let F: string;
  if (node.logic === 'OCCUPANCY') F = `\\Theta_{${Y}}`;
  else if (node.logic === 'SUM') F = sumF(node, regs, numeric);
  else {
    const parts: string[] = [];
    if (acts.length === 1 || (acts.length > 1 && node.logic === 'AND')) {
      for (const r of acts) parts.push(factorTex(r, t, numeric));
    } else if (acts.length > 1) {
      parts.push(`\\frac{1}{${acts.length}}\\left(${acts.map((r) => factorTex(r, t, numeric)).join(' + ')}\\right)`);
    }
    for (const r of inhs) parts.push(factorTex(r, t, numeric));
    F = parts.join(' \\cdot ');
  }
  if (node.kind === 'switch') {
    const sat = numeric
      ? `\\frac{1 - ${Y}}{${fmtNum(node.switchParams.Ka)} + 1 - ${Y}}`
      : `\\frac{1 - ${Y}}{${texSwitchParam('Ka', t)} + 1 - ${Y}}`;
    F = F ? `${F} \\, ${sat}` : sat;
  }

  const terms: string[] = [];
  if (numeric) {
    if (node.basal !== 0) terms.push(fmtNum(node.basal));
    terms.push(F ? `${fmtNum(node.beta)} \\cdot ${F}` : fmtNum(node.beta));
  } else {
    const beta = texParam('beta', t);
    terms.push(texParam('basal', t));
    terms.push(F ? `${beta} \\, ${F}` : beta);
  }
  let rhs = terms.join(' + ');
  if (node.kind === 'switch') {
    const sp = node.switchParams;
    rhs += numeric
      ? ` - ${fmtNum(sp.vi)} \\, \\frac{${Y}}{${fmtNum(sp.Ki)} + ${Y}}`
      : ` - ${texSwitchParam('vi', t)} \\, \\frac{${Y}}{${texSwitchParam('Ki', t)} + ${Y}}`;
    if (!numeric || node.alpha !== 0) rhs += numeric ? ` - ${fmtNum(node.alpha)} \\, ${Y}` : ` - ${texParam('alpha', t)} \\, ${Y}`;
  } else rhs += numeric ? ` - ${fmtNum(node.alpha)} \\, ${Y}` : ` - ${texParam('alpha', t)} \\, ${Y}`;
  for (const r of sinks) {
    const x = r.src === 'I' ? 'I' : texLabel(r.src);
    const k = numeric ? fmtNum(r.p.k) : texEdgeParam('k', r.src, t);
    rhs += ` - ${k} \\, ${x} \\, ${Y}`;
  }
  return `\\frac{d${Y}}{dt} = ${rhs}`;
}

export function equations(motif: Motif): EquationLatex[] {
  return motif.nodes.map((nd) => {
    const eq: EquationLatex = {
      nodeId: nd.id,
      symbolic: nodeEquation(motif, nd, false),
      numeric: nodeEquation(motif, nd, true),
    };
    if (nd.logic === 'OCCUPANCY' && nd.kind !== 'input') {
      const sy = occupancyDefs(motif, nd, false);
      const nu = occupancyDefs(motif, nd, true);
      eq.defs = sy.map((symbolic, i) => ({ symbolic, numeric: nu[i] }));
    }
    return eq;
  });
}
