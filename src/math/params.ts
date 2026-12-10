// Parameter catalogue for the generalized sweep (SPEC §6.2, §7).
import type { InputSignal, Motif, MotifNode, ParamInfo, ParamRef } from '../model/types';
import { texActivity, texCoop, texEdgeParam, texParam, texSignalParam, texSwitchParam, texTermWeight } from './latex';
import { occPairs, occRegulators, occStates, pairCoop, stateActivity } from './occupancy';
import { LIMITS, PARAM_LIMITS } from './validate';

type LimitKey = keyof typeof PARAM_LIMITS;
type SignalKey = 'level' | 'tOn' | 'tOff' | 'period' | 'duty' | 'low';

const NODE_NAMES = { beta: 'β', alpha: 'α', basal: 'basal', x0: 'x0' } as const;
const SIGNAL_NAMES: Record<SignalKey, string> = {
  level: 'level',
  tOn: 'tOn',
  tOff: 'tOff',
  period: 'period',
  duty: 'duty',
  low: 'low',
};

/** Stable string key for a ParamRef. */
export function paramId(ref: ParamRef): string {
  switch (ref.target) {
    case 'node':
      return `node:${ref.nodeId}:${ref.key}`;
    case 'edge':
      return `edge:${ref.edgeId}:${ref.key}`;
    case 'inputEdge':
      return `inputEdge:${ref.key}`;
    case 'signal':
      return `signal:${ref.key}`;
    case 'nodeSignal':
      return `nodeSignal:${ref.nodeId}:${ref.key}`;
    case 'switch':
      return `switch:${ref.nodeId}:${ref.key}`;
    case 'termWeight':
      return `termWeight:${ref.nodeId}:${ref.term}`;
    case 'coop':
      return `coop:${ref.nodeId}:${ref.pair}`;
    case 'activity':
      return `activity:${ref.nodeId}:${ref.state}`;
    default:
      throw new Error(`Unknown parameter ${JSON.stringify(ref)}.`);
  }
}

function findNode(motif: Motif, nodeId: string): MotifNode {
  const nd = motif.nodes.find((n) => n.id === nodeId);
  if (!nd) throw new Error(`Parameter refers to node "${nodeId}", which no longer exists.`);
  return nd;
}
function findEdge(motif: Motif, edgeId: string) {
  const e = motif.edges.find((x) => x.id === edgeId);
  if (!e) throw new Error(`Parameter refers to edge "${edgeId}", which no longer exists.`);
  return e;
}
const NODE_KEYS = new Set(['beta', 'alpha', 'basal', 'x0']);
const EDGE_KEYS = new Set(['K', 'n', 'k']);
const SIGNAL_KEYS = new Set(['level', 'tOn', 'tOff', 'period', 'duty', 'low']);
const SWITCH_KEYS = new Set(['Ka', 'vi', 'Ki']);

function checkKey(ref: ParamRef) {
  if (!ref || typeof ref !== 'object') throw new Error(`Unknown parameter ${JSON.stringify(ref)}.`);
  let ok: boolean;
  switch (ref.target) {
    case 'node':
      ok = NODE_KEYS.has(ref.key);
      break;
    case 'edge':
    case 'inputEdge':
      ok = EDGE_KEYS.has(ref.key);
      break;
    case 'signal':
    case 'nodeSignal':
      ok = SIGNAL_KEYS.has(ref.key);
      break;
    case 'switch':
      ok = SWITCH_KEYS.has(ref.key);
      break;
    case 'termWeight':
      ok = Number.isInteger(ref.term) && ref.term >= 1 && ref.term <= 4;
      break;
    case 'coop':
      ok = typeof ref.pair === 'string';
      break;
    case 'activity':
      ok = typeof ref.state === 'string';
      break;
    default:
      ok = false;
  }
  if (!ok) throw new Error(`Unknown parameter ${JSON.stringify(ref)}.`);
}

function occPair(motif: Motif, node: MotifNode, pair: string) {
  const regs = occRegulators(motif, node);
  const p = occPairs(regs).find((x) => x.key === pair);
  if (!p) throw new Error(`Parameter refers to regulator pair "${pair}" of node ${node.label}, which no longer exists.`);
  return { regs, p };
}
function occState(motif: Motif, node: MotifNode, state: string) {
  const regs = occRegulators(motif, node);
  const st = occStates(regs).find((x) => x.key === state);
  if (!st) throw new Error(`Parameter refers to binding state "${state}" of node ${node.label}, which no longer exists.`);
  return { regs, st };
}

/** Writes record[key] = value without ever touching the prototype chain. */
function setRecord(rec: Record<string, number>, key: string, value: number) {
  Object.defineProperty(rec, key, { value, enumerable: true, writable: true, configurable: true });
}

export function getParam(motif: Motif, ref: ParamRef): number {
  checkKey(ref);
  switch (ref.target) {
    case 'node':
      return findNode(motif, ref.nodeId)[ref.key];
    case 'edge':
      return findEdge(motif, ref.edgeId)[ref.key];
    case 'inputEdge':
      return motif.input.edge[ref.key];
    case 'signal':
      return motif.input.signal[ref.key];
    case 'nodeSignal':
      return findNode(motif, ref.nodeId).signal[ref.key];
    case 'switch':
      return findNode(motif, ref.nodeId).switchParams[ref.key];
    case 'termWeight':
      return findNode(motif, ref.nodeId).termWeights[ref.term - 1];
    case 'coop': {
      const nd = findNode(motif, ref.nodeId);
      occPair(motif, nd, ref.pair);
      return pairCoop(nd, ref.pair);
    }
    case 'activity': {
      const nd = findNode(motif, ref.nodeId);
      return stateActivity(nd, occState(motif, nd, ref.state).st);
    }
  }
}

/** Sets a parameter in place. Throws a readable Error if the ref no longer exists. */
export function setParam(motif: Motif, ref: ParamRef, value: number): void {
  checkKey(ref);
  switch (ref.target) {
    case 'node':
      findNode(motif, ref.nodeId)[ref.key] = value;
      return;
    case 'edge':
      findEdge(motif, ref.edgeId)[ref.key] = value;
      return;
    case 'inputEdge':
      motif.input.edge[ref.key] = value;
      return;
    case 'signal':
      motif.input.signal[ref.key] = value;
      return;
    case 'nodeSignal':
      findNode(motif, ref.nodeId).signal[ref.key] = value;
      return;
    case 'switch':
      findNode(motif, ref.nodeId).switchParams[ref.key] = value;
      return;
    case 'termWeight':
      findNode(motif, ref.nodeId).termWeights[ref.term - 1] = value;
      return;
    case 'coop': {
      const nd = findNode(motif, ref.nodeId);
      occPair(motif, nd, ref.pair);
      nd.occupancy ??= { coop: {}, activity: {} };
      setRecord(nd.occupancy.coop, ref.pair, value);
      return;
    }
    case 'activity': {
      const nd = findNode(motif, ref.nodeId);
      occState(motif, nd, ref.state);
      nd.occupancy ??= { coop: {}, activity: {} };
      setRecord(nd.occupancy.activity, ref.state, value);
      return;
    }
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function limitKey(ref: ParamRef): LimitKey {
  switch (ref.target) {
    case 'termWeight':
      return 'termWeight';
    case 'coop':
      return 'coop';
    case 'activity':
      return 'activity';
    default:
      return ref.key as LimitKey;
  }
}

/** Hard range for a parameter (validation limits; times also ≤ tEnd; period ≥ tEnd/5000; switch x0 ≤ 1). */
function hardRange(motif: Motif, ref: ParamRef): [number, number] {
  const key = limitKey(ref);
  let [lo, hi] = PARAM_LIMITS[key] as readonly [number, number];
  if (key === 'tOn' || key === 'tOff') hi = Math.min(hi, motif.sim.tEnd);
  if (key === 'period') lo = Math.max(lo, motif.sim.tEnd / LIMITS.sineCyclesMax);
  if (ref.target === 'node' && ref.key === 'x0' && findNode(motif, ref.nodeId).kind === 'switch') hi = Math.min(hi, 1);
  return [lo, hi];
}

/** Default sweep range and scale per SPEC §6.2, clamped to the hard range. */
function defaultRange(key: LimitKey, value: number, hard: [number, number]): { scale: 'log' | 'linear'; min: number; max: number } {
  let scale: 'log' | 'linear';
  let min: number, max: number;
  switch (key) {
    case 'n':
      scale = 'linear';
      min = 1;
      max = 6;
      break;
    case 'x0':
    case 'tOn':
    case 'tOff':
      scale = 'linear';
      min = 0;
      max = Math.max(2 * value, 10);
      break;
    case 'duty':
    case 'activity':
      scale = 'linear';
      min = 0;
      max = 1;
      break;
    case 'low':
      scale = 'linear';
      min = 0;
      max = Math.max(2 * value, 1);
      break;
    case 'basal':
      scale = 'log';
      min = 1e-3;
      max = value > 0 ? Math.max(10 * value, 1) : 10;
      break;
    default:
      scale = 'log';
      if (value > 0) {
        min = 0.1 * value;
        max = 10 * value;
      } else {
        min = 1e-3;
        max = 10;
      }
  }
  const lo = scale === 'log' ? Math.max(hard[0], Number.MIN_VALUE) : hard[0];
  min = clamp(min, lo, hard[1]);
  max = clamp(max, lo, hard[1]);
  if (!(max > min)) {
    // degenerate after clamping (e.g. tEnd tiny): span the hard range
    min = lo;
    max = hard[1];
  }
  return { scale, min, max };
}

function info(motif: Motif, ref: ParamRef, name: string, tex: string, group: string): ParamInfo {
  const value = getParam(motif, ref);
  const hard = hardRange(motif, ref);
  const d = defaultRange(limitKey(ref), value, hard);
  const steadyApplicable =
    !((ref.target === 'signal' || ref.target === 'nodeSignal') && ref.key !== 'level') && !(ref.target === 'node' && ref.key === 'x0');
  return {
    ref,
    id: paramId(ref),
    name,
    tex,
    group,
    value,
    scale: d.scale,
    defaultMin: d.min,
    defaultMax: d.max,
    hardMin: hard[0],
    hardMax: hard[1],
    steadyApplicable,
  };
}

/** Signal parameters that matter for a signal type. */
export function signalKeys(s: InputSignal): SignalKey[] {
  const keys: SignalKey[] = [];
  if (s.type !== 'steps') keys.push('level');
  if (s.type === 'step' || s.type === 'pulse' || s.type === 'square') keys.push('tOn');
  if (s.type === 'pulse') keys.push('tOff');
  if (s.type === 'sine' || s.type === 'square') keys.push('period');
  if (s.type === 'square') keys.push('duty', 'low');
  return keys;
}

const isSink = (e: { kind: string; sign: string }) => e.kind === 'linear' && e.sign === 'inh';

/** SUM groups (1..4) that have at least one production edge into the node. */
export function usedTermGroups(motif: Motif, node: MotifNode): number[] {
  const g = new Set<number>();
  for (const e of motif.edges) if (e.to === node.id && !isSink(e) && e.term >= 1) g.add(e.term);
  if (motif.input.nodeId === node.id && !isSink(motif.input.edge) && motif.input.edge.term >= 1) g.add(motif.input.edge.term);
  return [...g].filter((x) => x >= 1 && x <= 4).sort();
}

/** Every parameter that currently applies to the motif, grouped by node, edge, input. */
export function listParams(motif: Motif): ParamInfo[] {
  const out: ParamInfo[] = [];
  const label = (id: string) => motif.nodes.find((n) => n.id === id)?.label ?? id;
  for (const nd of motif.nodes) {
    const L = nd.label;
    if (nd.kind === 'input') {
      for (const key of signalKeys(nd.signal))
        out.push(info(motif, { target: 'nodeSignal', nodeId: nd.id, key }, `${L} ${SIGNAL_NAMES[key]}`, texSignalParam(key, L), `Input ${L}`));
      continue;
    }
    const group = `Node ${L}`;
    for (const key of ['beta', 'alpha', 'basal', 'x0'] as const)
      out.push(info(motif, { target: 'node', nodeId: nd.id, key }, `${NODE_NAMES[key]} ${L}`, texParam(key, L), group));
    if (nd.kind === 'switch')
      for (const key of ['Ka', 'vi', 'Ki'] as const)
        out.push(info(motif, { target: 'switch', nodeId: nd.id, key }, `${key} ${L}`, texSwitchParam(key, L), group));
    if (nd.logic === 'SUM')
      for (const term of usedTermGroups(motif, nd))
        out.push(info(motif, { target: 'termWeight', nodeId: nd.id, term }, `w${term} ${L}`, texTermWeight(term, L), group));
    if (nd.logic === 'OCCUPANCY') {
      const regs = occRegulators(motif, nd);
      const states = occStates(regs);
      if (states.length) {
        for (const p of occPairs(regs))
          out.push(info(motif, { target: 'coop', nodeId: nd.id, pair: p.key }, `ω ${p.label} @${L}`, texCoop(L, regs[p.i].label, regs[p.j].label), group));
        for (const st of states) {
          const labels = regs.filter((_, i) => st.mask & (1 << i)).map((r) => r.label);
          out.push(info(motif, { target: 'activity', nodeId: nd.id, state: st.key }, `activity ${st.label} @${L}`, texActivity(L, labels), group));
        }
      }
    }
  }
  const edgeKeys = (kind: string, sign: string): ('K' | 'n' | 'k')[] =>
    kind === 'linear' ? (sign === 'inh' ? ['k'] : ['K']) : ['K', 'n'];
  for (const e of motif.edges) {
    const a = label(e.from), b = label(e.to);
    for (const key of edgeKeys(e.kind, e.sign))
      out.push(info(motif, { target: 'edge', edgeId: e.id, key }, `${key} ${a}→${b}`, texEdgeParam(key, a, b), `Edge ${a}→${b}`));
  }
  const inNode = motif.input.nodeId != null ? motif.nodes.find((n) => n.id === motif.input.nodeId) : undefined;
  if (inNode) {
    for (const key of signalKeys(motif.input.signal))
      out.push(info(motif, { target: 'signal', key }, `input ${SIGNAL_NAMES[key]}`, texSignalParam(key, null), 'Input'));
    const ie = motif.input.edge;
    for (const key of edgeKeys(ie.kind, ie.sign))
      out.push(info(motif, { target: 'inputEdge', key }, `${key} I→${inNode.label}`, texEdgeParam(key, 'I', inNode.label), 'Input'));
  }
  return out;
}

/** ParamInfo for a ref, or throws a readable Error if it does not apply. */
export function paramInfo(motif: Motif, ref: ParamRef): ParamInfo {
  getParam(motif, ref); // throws for missing node/edge
  const id = paramId(ref);
  const p = listParams(motif).find((x) => x.id === id);
  if (!p)
    throw new Error(
      `Parameter ${id} does not apply to this motif (e.g. n of a linear edge, tOff of a non-pulse input, or input parameters without an input node).`,
    );
  return p;
}
