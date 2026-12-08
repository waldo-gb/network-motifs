// Compiles a Motif into a fast allocation-free right-hand side rhs(t, y, out).
import type { InputSignal, Motif } from '../model/types';
import { inputAt } from './input';

export type Rhs = (t: number, y: Float64Array, dydt: Float64Array) => void;

const HILL_ACT = 0;
const HILL_INH = 1;
const LIN_ACT = 2;

export interface CompiledMotif {
  n: number;
  ids: string[];
  labels: string[];
  y0: Float64Array;
  rhs: Rhs;
  /** Current input value used by rhs at time t (respects input mode). */
  input: (t: number) => number;
  /** Effective first-order loss rate of each node at state y: α_i + Σ_sinks k·x (≥ 0). */
  lossRates: (t: number, y: ArrayLike<number>, out: Float64Array) => void;
  /** Use the signal I(t) as given (continuous evaluation). */
  useSignal: () => void;
  /** Freeze the input at a constant value (piecewise integration / sweeps). */
  useConstantInput: (value: number) => void;
}

/** Index of the input pseudo-node in source arrays. */
export const SRC_INPUT = -1;

export interface Factor {
  src: number; // node index, or SRC_INPUT
  type: number; // HILL_ACT | HILL_INH | LIN_ACT
  K: number;
  n: number;
}
export interface Sink {
  src: number;
  k: number;
}

/**
 * Groups every regulation (including the input edge) by target node:
 * activating production factors, Hill-repression factors, and linear sinks.
 */
export function collectRegulators(motif: Motif): { acts: Factor[][]; inhs: Factor[][]; sinks: Sink[][] } {
  const index = new Map(motif.nodes.map((v, i) => [v.id, i]));
  const acts: Factor[][] = motif.nodes.map(() => []);
  const inhs: Factor[][] = motif.nodes.map(() => []);
  const sinks: Sink[][] = motif.nodes.map(() => []);
  const add = (src: number, to: number, e: { sign: string; kind: string; K: number; n: number; k: number }) => {
    if (e.kind === 'linear') {
      if (e.sign === 'inh') sinks[to].push({ src, k: e.k });
      else acts[to].push({ src, type: LIN_ACT, K: e.K, n: 1 });
    } else if (e.sign === 'inh') inhs[to].push({ src, type: HILL_INH, K: e.K, n: e.n });
    else acts[to].push({ src, type: HILL_ACT, K: e.K, n: e.n });
  };
  for (const e of motif.edges) {
    const s = index.get(e.from);
    const t = index.get(e.to);
    if (s !== undefined && t !== undefined) add(s, t, e);
  }
  const inNode = motif.input.nodeId != null ? index.get(motif.input.nodeId) : undefined;
  if (inNode !== undefined) add(SRC_INPUT, inNode, motif.input.edge);
  return { acts, inhs, sinks };
}

/** Plain-JSON description of the compiled model (for fixtures / debugging). */
export function describeModel(motif: Motif) {
  const { acts, inhs, sinks } = collectRegulators(motif);
  const name = (i: number) => (i === SRC_INPUT ? 'I' : motif.nodes[i].label);
  const typeName = ['hill_act', 'hill_inh', 'linear_act'];
  return motif.nodes.map((v, i) => ({
    id: v.id,
    label: v.label,
    beta: v.beta,
    alpha: v.alpha,
    basal: v.basal,
    x0: v.x0,
    logic: v.logic,
    activators: acts[i].map((f) => ({ from: name(f.src), type: typeName[f.type], K: f.K, n: f.n })),
    repressors: inhs[i].map((f) => ({ from: name(f.src), type: typeName[f.type], K: f.K, n: f.n })),
    linearSinks: sinks[i].map((s) => ({ from: name(s.src), k: s.k })),
  }));
}

export function compileMotif(motif: Motif, signalOverride?: InputSignal): CompiledMotif {
  const nodes = motif.nodes;
  const n = nodes.length;
  const ids = nodes.map((v) => v.id);
  const signal = signalOverride ?? motif.input.signal;

  const { acts, inhs, sinks } = collectRegulators(motif);

  // Flatten: per node, factors ordered [acts..., inhs...]
  const fStart = new Int32Array(n + 1);
  const nAct = new Int32Array(n);
  const sStart = new Int32Array(n + 1);
  const fl: Factor[] = [];
  const sl: Sink[] = [];
  for (let i = 0; i < n; i++) {
    fStart[i] = fl.length;
    nAct[i] = acts[i].length;
    fl.push(...acts[i], ...inhs[i]);
    sStart[i] = sl.length;
    sl.push(...sinks[i]);
  }
  fStart[n] = fl.length;
  sStart[n] = sl.length;
  const fSrc = Int32Array.from(fl.map((f) => f.src));
  const fType = Int32Array.from(fl.map((f) => f.type));
  const fK = Float64Array.from(fl.map((f) => f.K));
  const fN = Float64Array.from(fl.map((f) => f.n));
  const sSrc = Int32Array.from(sl.map((s) => s.src));
  const sK = Float64Array.from(sl.map((s) => s.k));

  const beta = Float64Array.from(nodes.map((v) => v.beta));
  const alpha = Float64Array.from(nodes.map((v) => v.alpha));
  const basal = Float64Array.from(nodes.map((v) => v.basal));
  const isOr = Uint8Array.from(nodes.map((v) => (v.logic === 'OR' ? 1 : 0)));
  const y0 = Float64Array.from(nodes.map((v) => v.x0));

  let constMode = false;
  let constValue = 0;
  const input = (t: number) => (constMode ? constValue : inputAt(signal, t));

  const rhs: Rhs = (t, y, dydt) => {
    const I = constMode ? constValue : inputAt(signal, t);
    for (let i = 0; i < n; i++) {
      const f0 = fStart[i];
      const f1 = fStart[i + 1];
      const fa = f0 + nAct[i];
      let F = 1;
      if (f1 > f0) {
        // activators
        let A = isOr[i] ? 0 : 1;
        for (let j = f0; j < fa; j++) {
          const s = fSrc[j];
          let x = s < 0 ? I : y[s];
          if (!(x > 0)) x = 0;
          let v: number;
          if (fType[j] === LIN_ACT) v = x / fK[j];
          else {
            const r = Math.pow(x / fK[j], fN[j]);
            v = r === Infinity ? 1 : r / (1 + r);
          }
          if (isOr[i]) A += v;
          else A *= v;
        }
        if (fa > f0 && isOr[i]) A /= fa - f0;
        // Hill repressors
        let R = 1;
        for (let j = fa; j < f1; j++) {
          const s = fSrc[j];
          let x = s < 0 ? I : y[s];
          if (!(x > 0)) x = 0;
          R /= 1 + Math.pow(x / fK[j], fN[j]);
        }
        F = (fa > f0 ? A : 1) * R;
      }
      const yi = y[i];
      let d = basal[i] + beta[i] * F - alpha[i] * yi;
      for (let j = sStart[i]; j < sStart[i + 1]; j++) {
        const s = sSrc[j];
        let x = s < 0 ? I : y[s];
        if (!(x > 0)) x = 0;
        d -= sK[j] * x * yi;
      }
      dydt[i] = d;
    }
  };

  const lossRates = (t: number, y: ArrayLike<number>, out: Float64Array) => {
    const I = constMode ? constValue : inputAt(signal, t);
    for (let i = 0; i < n; i++) {
      let r = alpha[i];
      for (let j = sStart[i]; j < sStart[i + 1]; j++) {
        const s = sSrc[j];
        const x = s < 0 ? I : y[s];
        if (x > 0) r += sK[j] * x;
      }
      out[i] = r;
    }
  };

  return {
    n,
    ids,
    lossRates,
    labels: nodes.map((v) => v.label),
    y0,
    rhs,
    input,
    useSignal: () => {
      constMode = false;
    },
    useConstantInput: (v: number) => {
      constMode = true;
      constValue = v;
    },
  };
}
