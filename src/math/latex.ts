// Symbolic and numeric LaTeX (KaTeX-compatible) for the node equations (SPEC §1).
import type { EdgeParams, EquationLatex, Motif, MotifNode } from '../model/types';

/** Compact number formatting (~3 significant figures) as LaTeX. */
export function fmtNum(v: number): string {
  if (Number.isNaN(v)) return '\\text{NaN}';
  if (!Number.isFinite(v)) return v > 0 ? '\\infty' : '-\\infty';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e-3 && a < 1e4) return String(parseFloat(v.toPrecision(3)));
  let e = Math.floor(Math.log10(a));
  let m = parseFloat((v / Math.pow(10, e)).toPrecision(3));
  if (Math.abs(m) >= 10) {
    m /= 10;
    e += 1;
    m = parseFloat(m.toPrecision(3));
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

function nodeEquation(motif: Motif, node: MotifNode, numeric: boolean): string {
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
  const parts: string[] = [];
  if (acts.length === 1 || (acts.length > 1 && node.logic === 'AND')) {
    for (const r of acts) parts.push(factorTex(r, t, numeric));
  } else if (acts.length > 1) {
    parts.push(`\\frac{1}{${acts.length}}\\left(${acts.map((r) => factorTex(r, t, numeric)).join(' + ')}\\right)`);
  }
  for (const r of inhs) parts.push(factorTex(r, t, numeric));
  const F = parts.join(' \\cdot ');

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
  rhs += numeric ? ` - ${fmtNum(node.alpha)} \\, ${Y}` : ` - ${texParam('alpha', t)} \\, ${Y}`;
  for (const r of sinks) {
    const x = r.src === 'I' ? 'I' : texLabel(r.src);
    const k = numeric ? fmtNum(r.p.k) : texEdgeParam('k', r.src, t);
    rhs += ` - ${k} \\, ${x} \\, ${Y}`;
  }
  return `\\frac{d${Y}}{dt} = ${rhs}`;
}

export function equations(motif: Motif): EquationLatex[] {
  return motif.nodes.map((nd) => ({
    nodeId: nd.id,
    symbolic: nodeEquation(motif, nd, false),
    numeric: nodeEquation(motif, nd, true),
  }));
}
