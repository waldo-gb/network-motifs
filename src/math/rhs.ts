// Compiles a Motif into a fast allocation-free right-hand side rhs(t, y, out).
import type { EdgeParams, InputSignal, Motif } from '../model/types';
import { inputAt, isPiecewiseConstant, steadyValue } from './input';
import { occRegulators, occStates, stateActivity, stateLogCoop } from './occupancy';

export type Rhs = (t: number, y: Float64Array, dydt: Float64Array) => void;

const HILL_ACT = 0;
const HILL_INH = 1;
const LIN_ACT = 2;

const LOGIC_AND = 0;
const LOGIC_OR = 1;
const LOGIC_SUM = 2;
const LOGIC_OCC = 3;

const KIND_SPECIES = 0;
const KIND_INPUT = 1;
const KIND_SWITCH = 2;

export interface CompiledMotif {
  n: number;
  ids: string[];
  labels: string[];
  y0: Float64Array;
  rhs: Rhs;
  /** 1 for input nodes (not integrated: dY/dt = 0 in the state vector, value = signal(t)). */
  isInput: Uint8Array;
  /** Signals by slot: slot 0 = legacy I(t) (motif.input.signal), then one per input node. */
  signals: InputSignal[];
  /** Slot of each input node (−1 for other nodes). */
  slotOf: Int32Array;
  /** Current legacy input value used by rhs at time t (respects input mode). */
  input: (t: number) => number;
  /** Effective first-order loss rate of each node at state y (≥ 0), see sweep.ts. */
  lossRates: (t: number, y: ArrayLike<number>, out: Float64Array) => void;
  /** Evaluate every signal continuously at t. */
  useSignal: () => void;
  /** Freeze the legacy input I at a constant value (other signals unchanged). */
  useConstantInput: (value: number) => void;
  /** Piecewise integration on (a, b): piecewise-constant signals frozen at their value inside the piece. */
  setPiece: (a: number, b: number) => void;
  /** Steady-state mode (SPEC §7.1): every signal frozen at its steady value (legacy I and input nodes alike). */
  useSteadyInputs: () => void;
}

/** Index of the legacy input pseudo-node in source arrays (slot 0). */
export const SRC_INPUT = -1;

export interface Factor {
  src: number; // node index ≥ 0, or −(slot+1) for a signal source
  type: number; // HILL_ACT | HILL_INH | LIN_ACT
  K: number;
  n: number;
  term: number; // SUM group (0 = gate)
}
export interface Sink {
  src: number;
  k: number;
}

/** Slot per node: input nodes get slots 1, 2, ... in node order (slot 0 = legacy input). */
export function inputSlots(motif: Motif): Int32Array {
  const slotOf = new Int32Array(motif.nodes.length).fill(-1);
  let q = 1;
  motif.nodes.forEach((v, i) => {
    if (v.kind === 'input') slotOf[i] = q++;
  });
  return slotOf;
}

const clampTerm = (t: unknown) => {
  const v = typeof t === 'number' && Number.isFinite(t) ? Math.round(t) : 1;
  return Math.max(0, Math.min(4, v));
};

/**
 * Groups every regulation (including the input edge) by target node:
 * activating production factors, Hill-repression factors, and linear sinks.
 * Sources that are input nodes are encoded as −(slot+1); the legacy input as −1.
 */
export function collectRegulators(motif: Motif): { acts: Factor[][]; inhs: Factor[][]; sinks: Sink[][] } {
  const index = new Map(motif.nodes.map((v, i) => [v.id, i]));
  const slotOf = inputSlots(motif);
  const acts: Factor[][] = motif.nodes.map(() => []);
  const inhs: Factor[][] = motif.nodes.map(() => []);
  const sinks: Sink[][] = motif.nodes.map(() => []);
  const add = (src: number, to: number, e: EdgeParams) => {
    const term = clampTerm(e.term);
    if (e.kind === 'linear') {
      if (e.sign === 'inh') sinks[to].push({ src, k: e.k });
      else acts[to].push({ src, type: LIN_ACT, K: e.K, n: 1, term });
    } else if (e.sign === 'inh') inhs[to].push({ src, type: HILL_INH, K: e.K, n: e.n, term });
    else acts[to].push({ src, type: HILL_ACT, K: e.K, n: e.n, term });
  };
  const srcOf = (i: number) => (slotOf[i] >= 0 ? -(slotOf[i] + 1) : i);
  for (const e of motif.edges) {
    const s = index.get(e.from);
    const t = index.get(e.to);
    if (s !== undefined && t !== undefined) add(srcOf(s), t, e);
  }
  const inNode = motif.input.nodeId != null ? index.get(motif.input.nodeId) : undefined;
  if (inNode !== undefined) add(SRC_INPUT, inNode, motif.input.edge);
  return { acts, inhs, sinks };
}

/** Plain-JSON description of the compiled model (for fixtures / debugging). */
export function describeModel(motif: Motif) {
  const { acts, inhs, sinks } = collectRegulators(motif);
  const slotOf = inputSlots(motif);
  const name = (i: number) => {
    if (i >= 0) return motif.nodes[i].label;
    if (i === SRC_INPUT) return 'I';
    const node = motif.nodes.findIndex((_, k) => slotOf[k] === -i - 1);
    return motif.nodes[node].label;
  };
  const typeName = ['hill_act', 'hill_inh', 'linear_act'];
  return motif.nodes.map((v, i) => ({
    id: v.id,
    label: v.label,
    kind: v.kind,
    beta: v.beta,
    alpha: v.alpha,
    basal: v.basal,
    x0: v.x0,
    logic: v.logic,
    switchParams: v.kind === 'switch' ? v.switchParams : undefined,
    termWeights: v.logic === 'SUM' ? v.termWeights : undefined,
    occupancy: v.logic === 'OCCUPANCY' ? v.occupancy : undefined,
    signal: v.kind === 'input' ? v.signal : undefined,
    activators: acts[i].map((f) => ({ from: name(f.src), type: typeName[f.type], K: f.K, n: f.n, term: f.term })),
    repressors: inhs[i].map((f) => ({ from: name(f.src), type: typeName[f.type], K: f.K, n: f.n, term: f.term })),
    linearSinks: sinks[i].map((s) => ({ from: name(s.src), k: s.k })),
  }));
}

export function compileMotif(motif: Motif, signalOverride?: InputSignal): CompiledMotif {
  const nodes = motif.nodes;
  const n = nodes.length;
  const ids = nodes.map((v) => v.id);
  const index = new Map(ids.map((id, i) => [id, i]));
  const slotOf = inputSlots(motif);
  const signals: InputSignal[] = [signalOverride ?? motif.input.signal];
  nodes.forEach((v, i) => {
    if (slotOf[i] >= 0) signals[slotOf[i]] = v.signal;
  });
  const nSlots = signals.length;
  const sv = new Float64Array(nSlots); // current signal values
  const frozen = new Uint8Array(nSlots);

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
  const fTerm = Int32Array.from(fl.map((f) => f.term));
  const sSrc = Int32Array.from(sl.map((s) => s.src));
  const sK = Float64Array.from(sl.map((s) => s.k));

  const beta = Float64Array.from(nodes.map((v) => v.beta));
  const alpha = Float64Array.from(nodes.map((v) => v.alpha));
  const basal = Float64Array.from(nodes.map((v) => v.basal));
  const logic = Int32Array.from(
    nodes.map((v) => (v.logic === 'OR' ? LOGIC_OR : v.logic === 'SUM' ? LOGIC_SUM : v.logic === 'OCCUPANCY' ? LOGIC_OCC : LOGIC_AND)),
  );
  const kind = Int32Array.from(nodes.map((v) => (v.kind === 'input' ? KIND_INPUT : v.kind === 'switch' ? KIND_SWITCH : KIND_SPECIES)));
  const isInput = Uint8Array.from(kind, (k) => (k === KIND_INPUT ? 1 : 0));
  const Ka = Float64Array.from(nodes.map((v) => v.switchParams?.Ka ?? 0.1));
  const vi = Float64Array.from(nodes.map((v) => v.switchParams?.vi ?? 1));
  const Ki = Float64Array.from(nodes.map((v) => v.switchParams?.Ki ?? 0.1));
  const y0 = Float64Array.from(nodes.map((v) => v.x0));

  // SUM: weights (4 per node) and which groups are used
  const tw = new Float64Array(4 * n);
  const usedGroups = new Int32Array(n); // bit g (1..4)
  nodes.forEach((v, i) => {
    for (let g = 0; g < 4; g++) tw[4 * i + g] = v.termWeights?.[g] ?? 1;
    for (let j = fStart[i]; j < fStart[i + 1]; j++) if (fTerm[j] > 0) usedGroups[i] |= 1 << fTerm[j];
  });
  const gp = new Float64Array(5);

  // OCCUPANCY: regulators (source, K, effective n) and states (mask, log-coop, activity)
  const oRegStart = new Int32Array(n + 1);
  const oStStart = new Int32Array(n + 1);
  const oSrc: number[] = [], oK: number[] = [], oN: number[] = [];
  const oMask: number[] = [], oLogC: number[] = [], oAct: number[] = [];
  let maxStates = 1;
  nodes.forEach((v, i) => {
    oRegStart[i] = oSrc.length;
    oStStart[i] = oMask.length;
    if (logic[i] !== LOGIC_OCC) return;
    const regs = occRegulators(motif, v);
    const states = occStates(regs);
    for (const r of regs) {
      let src = SRC_INPUT;
      if (r.fromId !== null) {
        const k = index.get(r.fromId)!;
        src = slotOf[k] >= 0 ? -(slotOf[k] + 1) : k;
      }
      oSrc.push(src);
      oK.push(r.edge.K);
      oN.push(r.edge.kind === 'linear' ? 1 : r.edge.n);
    }
    for (const st of states) {
      oMask.push(st.mask);
      oLogC.push(stateLogCoop(v, regs, st));
      oAct.push(stateActivity(v, st));
    }
    maxStates = Math.max(maxStates, states.length);
  });
  oRegStart[n] = oSrc.length;
  oStStart[n] = oMask.length;
  const occSrc = Int32Array.from(oSrc), occK = Float64Array.from(oK), occN = Float64Array.from(oN);
  const occMask = Int32Array.from(oMask), occLogC = Float64Array.from(oLogC), occAct = Float64Array.from(oAct);
  const lx = new Float64Array(8);
  const lw = new Float64Array(maxStates);

  const refresh = (t: number) => {
    for (let q = 0; q < nSlots; q++) if (!frozen[q]) sv[q] = inputAt(signals[q], t);
  };

  const rhs: Rhs = (t, y, dydt) => {
    refresh(t);
    for (let i = 0; i < n; i++) {
      const ki = kind[i];
      if (ki === KIND_INPUT) {
        dydt[i] = 0;
        continue;
      }
      const f0 = fStart[i];
      const f1 = fStart[i + 1];
      const fa = f0 + nAct[i];
      const lg = logic[i];
      let F = 1;
      if (lg === LOGIC_OCC) {
        const r0 = oRegStart[i], r1 = oRegStart[i + 1];
        for (let j = r0; j < r1; j++) {
          const s = occSrc[j];
          let x = s < 0 ? sv[-s - 1] : y[s];
          if (!(x > 0)) x = 0;
          lx[j - r0] = occN[j] * Math.log(x / occK[j]);
        }
        const s0 = oStStart[i], s1 = oStStart[i + 1];
        let m = -Infinity;
        for (let s = s0; s < s1; s++) {
          let w = occLogC[s];
          const mask = occMask[s];
          for (let b = 0; b < r1 - r0; b++) if (mask & (1 << b)) w += lx[b];
          lw[s - s0] = w;
          if (w > m) m = w;
        }
        let num = 0, den = 0;
        for (let s = s0; s < s1; s++) {
          const w = Math.exp(lw[s - s0] - m);
          den += w;
          num += occAct[s] * w;
        }
        F = s1 > s0 ? num / den : 1;
      } else if (lg === LOGIC_SUM) {
        gp[0] = gp[1] = gp[2] = gp[3] = gp[4] = 1;
        for (let j = f0; j < f1; j++) {
          const s = fSrc[j];
          let x = s < 0 ? sv[-s - 1] : y[s];
          if (!(x > 0)) x = 0;
          let v: number;
          if (fType[j] === LIN_ACT) v = x / fK[j];
          else {
            const r = Math.pow(x / fK[j], fN[j]);
            v = fType[j] === HILL_INH ? 1 / (1 + r) : r === Infinity ? 1 : r / (1 + r);
          }
          gp[fTerm[j]] *= v;
        }
        const used = usedGroups[i];
        let S = 1;
        if (used) {
          S = 0;
          for (let g = 1; g <= 4; g++) if (used & (1 << g)) S += tw[4 * i + g - 1] * gp[g];
        }
        F = S * gp[0];
      } else if (f1 > f0) {
        const isOr = lg === LOGIC_OR;
        // activators
        let A = isOr ? 0 : 1;
        for (let j = f0; j < fa; j++) {
          const s = fSrc[j];
          let x = s < 0 ? sv[-s - 1] : y[s];
          if (!(x > 0)) x = 0;
          let v: number;
          if (fType[j] === LIN_ACT) v = x / fK[j];
          else {
            const r = Math.pow(x / fK[j], fN[j]);
            v = r === Infinity ? 1 : r / (1 + r);
          }
          if (isOr) A += v;
          else A *= v;
        }
        if (fa > f0 && isOr) A /= fa - f0;
        // Hill repressors
        let R = 1;
        for (let j = fa; j < f1; j++) {
          const s = fSrc[j];
          let x = s < 0 ? sv[-s - 1] : y[s];
          if (!(x > 0)) x = 0;
          R /= 1 + Math.pow(x / fK[j], fN[j]);
        }
        F = (fa > f0 ? A : 1) * R;
      }
      const yi = y[i];
      let d: number;
      if (ki === KIND_SWITCH) {
        const Y = yi < 0 ? 0 : yi > 1 ? 1 : yi;
        const free = 1 - Y;
        d = basal[i] + (beta[i] * F * free) / (Ka[i] + free) - (vi[i] * Y) / (Ki[i] + Y) - alpha[i] * yi;
      } else d = basal[i] + beta[i] * F - alpha[i] * yi;
      for (let j = sStart[i]; j < sStart[i + 1]; j++) {
        const s = sSrc[j];
        let x = s < 0 ? sv[-s - 1] : y[s];
        if (!(x > 0)) x = 0;
        d -= sK[j] * x * yi;
      }
      dydt[i] = d;
    }
  };

  const lossRates = (t: number, y: ArrayLike<number>, out: Float64Array) => {
    refresh(t);
    for (let i = 0; i < n; i++) {
      if (kind[i] === KIND_INPUT) {
        out[i] = 1;
        continue;
      }
      let r = alpha[i];
      if (kind[i] === KIND_SWITCH) {
        const Y = y[i] < 0 ? 0 : y[i] > 1 ? 1 : y[i];
        r += vi[i] / (Ki[i] + Y);
      }
      for (let j = sStart[i]; j < sStart[i + 1]; j++) {
        const s = sSrc[j];
        const x = s < 0 ? sv[-s - 1] : y[s];
        if (x > 0) r += sK[j] * x;
      }
      out[i] = r;
    }
  };

  return {
    n,
    ids,
    labels: nodes.map((v) => v.label),
    y0,
    rhs,
    isInput,
    signals,
    slotOf,
    lossRates,
    input: (t: number) => (frozen[0] ? sv[0] : inputAt(signals[0], t)),
    useSignal: () => {
      frozen.fill(0);
    },
    useConstantInput: (v: number) => {
      frozen[0] = 1;
      sv[0] = v;
    },
    setPiece: (a: number, b: number) => {
      const mid = 0.5 * (a + b);
      for (let q = 0; q < nSlots; q++) {
        if (isPiecewiseConstant(signals[q])) {
          frozen[q] = 1;
          sv[q] = inputAt(signals[q], mid);
        } else frozen[q] = 0;
      }
    },
    useSteadyInputs: () => {
      for (let q = 0; q < nSlots; q++) {
        frozen[q] = 1;
        sv[q] = steadyValue(signals[q]);
      }
    },
  };
}
