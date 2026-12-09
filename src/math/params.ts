// Parameter catalogue for the generalized sweep (SPEC §6.2).
import type { Motif, ParamInfo, ParamRef } from '../model/types';
import { texEdgeParam, texParam } from './latex';
import { LIMITS, PARAM_LIMITS } from './validate';

const NODE_NAMES = { beta: 'β', alpha: 'α', basal: 'basal', x0: 'x0' } as const;
const SIGNAL_TEX = {
  level: 'I_{\\max}',
  tOn: 't_{\\mathrm{on}}',
  tOff: 't_{\\mathrm{off}}',
  period: 'T_{I}',
} as const;
const SIGNAL_NAMES = { level: 'input level', tOn: 'input tOn', tOff: 'input tOff', period: 'input period' } as const;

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
  }
}

function findNode(motif: Motif, nodeId: string) {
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
const SIGNAL_KEYS = new Set(['level', 'tOn', 'tOff', 'period']);

function checkKey(ref: ParamRef) {
  const ok =
    ref.target === 'node'
      ? NODE_KEYS.has(ref.key)
      : ref.target === 'edge' || ref.target === 'inputEdge'
        ? EDGE_KEYS.has(ref.key)
        : ref.target === 'signal'
          ? SIGNAL_KEYS.has(ref.key)
          : false;
  if (!ok) throw new Error(`Unknown parameter ${JSON.stringify(ref)}.`);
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
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Hard range for a parameter (validation limits; times also ≤ tEnd; period ≥ tEnd/5000). */
function hardRange(motif: Motif, key: keyof typeof PARAM_LIMITS): [number, number] {
  let [lo, hi] = PARAM_LIMITS[key] as readonly [number, number];
  if (key === 'tOn' || key === 'tOff') hi = Math.min(hi, motif.sim.tEnd);
  if (key === 'period') lo = Math.max(lo, motif.sim.tEnd / LIMITS.sineCyclesMax);
  return [lo, hi];
}

/** Default sweep range and scale per SPEC §6.2, clamped to the hard range. */
function defaultRange(
  key: keyof typeof PARAM_LIMITS,
  value: number,
  hard: [number, number],
): { scale: 'log' | 'linear'; min: number; max: number } {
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
  const key = ref.key as keyof typeof PARAM_LIMITS;
  const value = getParam(motif, ref);
  const hard = hardRange(motif, key);
  const d = defaultRange(key, value, hard);
  const steadyApplicable = !(ref.target === 'signal' && ref.key !== 'level') && !(ref.target === 'node' && ref.key === 'x0');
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

/** Every parameter that currently applies to the motif, grouped by node, edge, input. */
export function listParams(motif: Motif): ParamInfo[] {
  const out: ParamInfo[] = [];
  const label = (id: string) => motif.nodes.find((n) => n.id === id)?.label ?? id;
  for (const nd of motif.nodes) {
    for (const key of ['beta', 'alpha', 'basal', 'x0'] as const) {
      out.push(info(motif, { target: 'node', nodeId: nd.id, key }, `${NODE_NAMES[key]} ${nd.label}`, texParam(key, nd.label), `Node ${nd.label}`));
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
    const s = motif.input.signal;
    const keys: ('level' | 'tOn' | 'tOff' | 'period')[] = ['level'];
    if (s.type === 'step' || s.type === 'pulse') keys.push('tOn');
    if (s.type === 'pulse') keys.push('tOff');
    if (s.type === 'sine') keys.push('period');
    for (const key of keys) out.push(info(motif, { target: 'signal', key }, SIGNAL_NAMES[key], SIGNAL_TEX[key], 'Input'));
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
  if (!p) throw new Error(`Parameter ${id} does not apply to this motif (e.g. n of a linear edge, tOff of a non-pulse input, or input parameters without an input node).`);
  return p;
}
