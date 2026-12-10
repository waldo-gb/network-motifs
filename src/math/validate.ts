import type { InputSignal, Motif, ValidationIssue } from '../model/types';
import { MAX_NODES } from '../model/defaults';
import { MAX_OCC_REGULATORS, occRegulators } from './occupancy';

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export const ID_RE = /^[A-Za-z0-9_-]{1,32}$/;
export const RESERVED_IDS = new Set(['__proto__', 'constructor', 'prototype']);
export const LABEL_RE = /^[A-Za-z][A-Za-z0-9]{0,5}$/;
export const LIMITS = {
  nPointsMin: 2,
  nPointsMax: 20000,
  tEndMin: 1e-6,
  tEndMax: 1e5,
  rtolMax: 1e-2,
  nMax: 20,
  sineCyclesMax: 5000,
  maxSteps: 1000,
};

export const SIGNAL_TYPES = ['constant', 'step', 'pulse', 'sine', 'square', 'steps'] as const;
export const LOGICS = ['AND', 'OR', 'SUM', 'OCCUPANCY'] as const;
export const NODE_KINDS = ['species', 'input', 'switch'] as const;

/**
 * Inclusive value ranges for every numeric model parameter. validate() and the
 * parameter sweep (listParams hardMin/hardMax) both use this table.
 * Signal times are additionally limited to [0, tEnd] when swept.
 * Sine period also needs tEnd/period ≤ LIMITS.sineCyclesMax.
 */
export const PARAM_LIMITS = {
  beta: [0, 1e6],
  alpha: [0, 1e6],
  basal: [0, 1e6],
  x0: [0, 1e6],
  K: [1e-9, 1e6],
  n: [1e-3, LIMITS.nMax],
  k: [0, 1e6],
  level: [0, 1e6],
  tOn: [0, LIMITS.tEndMax],
  tOff: [0, LIMITS.tEndMax],
  period: [0, 1e6], // lower bound is really tEnd / sineCyclesMax (and > 0)
  duty: [0, 1],
  low: [0, 1e6],
  Ka: [1e-9, 1e6],
  Ki: [1e-9, 1e6],
  vi: [0, 1e6],
  termWeight: [0, 1e6],
  coop: [1e-6, 1e6],
  activity: [0, 1],
} as const satisfies Record<string, readonly [number, number]>;
export type LimitedParam = keyof typeof PARAM_LIMITS;

/** Problem with a parameter value, or null if it is within PARAM_LIMITS. */
export function rangeProblem(key: LimitedParam, v: unknown): string | null {
  const [lo, hi] = PARAM_LIMITS[key];
  if (!isNum(v)) return `must be a finite number`;
  if (v < lo || v > hi) return `must be between ${lo} and ${hi} (got ${v})`;
  return null;
}

/** Problem with an id, or null if it is acceptable. */
export function idProblem(id: unknown): string | null {
  if (typeof id !== 'string' || !ID_RE.test(id)) return 'must be 1–32 characters from A–Z, a–z, 0–9, "_" or "-"';
  if (RESERVED_IDS.has(id)) return `"${id}" is a reserved name`;
  return null;
}

/** Problem with a node label, or null if it is acceptable (editor rule). */
export function labelProblem(label: unknown): string | null {
  if (typeof label !== 'string' || !LABEL_RE.test(label))
    return 'must start with a letter and contain 1–6 letters or digits';
  if (label === 'I') return 'is reserved for the input signal';
  return null;
}

/** Structural and parameter checks. Errors block simulation; warnings do not. */
export function validate(motif: Motif): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  const err = (message: string) => out.push({ level: 'error', message });
  const warn = (message: string) => out.push({ level: 'warning', message });

  const nodes = Array.isArray(motif?.nodes) ? motif.nodes : [];
  const edges = Array.isArray(motif?.edges) ? motif.edges : [];
  if (nodes.length === 0) err('The motif has no nodes — add at least one node.');
  if (nodes.length > MAX_NODES) err(`Too many nodes: ${nodes.length} (maximum is ${MAX_NODES}).`);

  const ids = new Set<string>();
  const labels = new Map<string, number>();
  for (const nd of nodes) {
    const ip = idProblem(nd.id);
    if (ip) err(`Node id ${JSON.stringify(nd.id)} ${ip}.`);
    if (ids.has(nd.id)) err(`Duplicate node id "${nd.id}".`);
    ids.add(nd.id);
    labels.set(nd.label, (labels.get(nd.label) ?? 0) + 1);
    const name = `Node ${nd.label || nd.id}`;
    const lp = labelProblem(nd.label);
    if (lp) err(`Node label ${JSON.stringify(nd.label)} ${lp}.`);
    for (const key of ['beta', 'alpha', 'basal', 'x0'] as const) {
      const p = rangeProblem(key, nd[key]);
      if (p) err(`${name}: ${key} ${p}.`);
    }
    if (!(LOGICS as readonly string[]).includes(nd.logic)) err(`${name}: logic must be AND, OR, SUM or OCCUPANCY.`);
    const kind = nd.kind ?? 'species';
    if (!(NODE_KINDS as readonly string[]).includes(kind)) err(`${name}: kind must be species, input or switch.`);
    if (kind === 'species' && isNum(nd.alpha) && nd.alpha === 0 && !hasSink(motif, nd.id))
      warn(`${name}: degradation α = 0 — the node may grow without bound.`);
    if (kind === 'input') checkSignal(nd.signal, `Input node ${nd.label}`, motif?.sim?.tEnd, err, warn);
    if (kind === 'switch') {
      const sp = nd.switchParams;
      if (!sp) err(`${name}: missing switch parameters.`);
      else
        for (const key of ['Ka', 'vi', 'Ki'] as const) {
          const p = rangeProblem(key, sp[key]);
          if (p) err(`${name}: switch ${key} ${p}.`);
        }
      if (isNum(nd.x0) && nd.x0 > 1) err(`${name}: x0 of a switch (activity fraction) must be between 0 and 1.`);
      if (isNum(nd.basal) && nd.basal > 0)
        warn(`${name}: basal > 0 on a switch is not limited by (1−Y), so the activity fraction can rise above 1.`);
    }
    if (!Array.isArray(nd.termWeights) || nd.termWeights.length !== 4) err(`${name}: termWeights must be a list of 4 numbers.`);
    else
      nd.termWeights.forEach((w, g) => {
        const p = rangeProblem('termWeight', w);
        if (p) err(`${name}: term weight w${g + 1} ${p}.`);
      });
    if (nd.occupancy) {
      for (const [k, v] of Object.entries(nd.occupancy.coop ?? {})) {
        const p = rangeProblem('coop', v);
        if (p) err(`${name}: cooperativity ω[${k}] ${p}.`);
      }
      for (const [k, v] of Object.entries(nd.occupancy.activity ?? {})) {
        const p = rangeProblem('activity', v);
        if (p) err(`${name}: activity of state "${k || '∅'}" ${p}.`);
      }
    }
  }
  for (const [l, c] of labels) if (c > 1) err(`Label "${l}" is used by ${c} nodes — labels must be unique.`);

  const label = (id: string) => nodes.find((v) => v.id === id)?.label ?? id;
  const pairs = new Set<string>();
  const edgeIds = new Set<string>();
  for (const e of edges) {
    const ep = idProblem(e.id);
    if (ep) err(`Edge id ${JSON.stringify(e.id)} ${ep}.`);
    if (edgeIds.has(e.id)) err(`Duplicate edge id "${e.id}".`);
    edgeIds.add(e.id);
    const name = `Edge ${label(e.from)}→${label(e.to)}`;
    if (!ids.has(e.from) || !ids.has(e.to)) {
      err(`Edge ${e.id} refers to a missing node.`);
      continue;
    }
    const key = `${e.from}\u0000${e.to}`;
    if (pairs.has(key)) err(`Duplicate edge ${label(e.from)}→${label(e.to)} (only one edge per ordered pair).`);
    pairs.add(key);
    checkEdgeParams(e, name, err);
    const target = nodes.find((v) => v.id === e.to);
    if (target?.kind === 'input')
      err(`Input node ${target.label} cannot have incoming edges (${name}) — its value is its own signal.`);
  }
  for (const nd of nodes) {
    if (nd.logic !== 'OCCUPANCY' || nd.kind === 'input') continue;
    const k = occRegulators(motif, nd).length;
    if (k > MAX_OCC_REGULATORS)
      err(`Node ${nd.label}: OCCUPANCY logic supports at most ${MAX_OCC_REGULATORS} regulators (has ${k}).`);
  }

  const inp = motif?.input;
  if (!inp) err('Missing input specification.');
  else {
    if (inp.nodeId != null && !ids.has(inp.nodeId)) err('Input node does not exist.');
    checkEdgeParams(inp.edge, 'Input edge', err);
    const tgt = nodes.find((v) => v.id === inp.nodeId);
    if (tgt?.kind === 'input') err(`The input I cannot target input node ${tgt.label} — input nodes have no incoming edges.`);
    checkSignal(inp.signal, 'Input', motif?.sim?.tEnd, err, warn);
  }
  if (motif?.outputNodeId != null && !ids.has(motif.outputNodeId)) err('Output node does not exist.');

  const sim = motif?.sim;
  if (!sim) err('Missing simulation settings.');
  else {
    if (!isNum(sim.tEnd) || sim.tEnd < LIMITS.tEndMin || sim.tEnd > LIMITS.tEndMax)
      err(`Simulation end time tEnd must be between ${LIMITS.tEndMin} and ${LIMITS.tEndMax}.`);
    if (!isNum(sim.nPoints) || !Number.isInteger(sim.nPoints) || sim.nPoints < LIMITS.nPointsMin || sim.nPoints > LIMITS.nPointsMax)
      err(`nPoints must be a whole number from ${LIMITS.nPointsMin} to ${LIMITS.nPointsMax}.`);
    if (!isNum(sim.rtol) || sim.rtol <= 0 || sim.rtol > LIMITS.rtolMax) err(`rtol must be > 0 and ≤ ${LIMITS.rtolMax}.`);
    if (!isNum(sim.atol) || sim.atol <= 0) err('atol must be > 0.');
  }
  return out;
}

function hasSink(motif: Motif, id: string): boolean {
  return (
    motif.edges.some((e) => e.to === id && e.kind === 'linear' && e.sign === 'inh') ||
    (motif.input?.nodeId === id && motif.input.edge.kind === 'linear' && motif.input.edge.sign === 'inh')
  );
}

/** Checks one input signal. `prefix` is "Input" for the legacy I(t), "Input node X" otherwise. */
export function checkSignal(
  s: InputSignal | undefined,
  prefix: string,
  tEnd: number | undefined,
  err: (m: string) => void,
  warn: (m: string) => void,
) {
  if (!s || !(SIGNAL_TYPES as readonly string[]).includes(s.type)) {
    err(`${prefix} signal type must be constant, step, pulse, sine, square or steps.`);
    return;
  }
  const legacy = prefix === 'Input';
  if (s.type !== 'steps') {
    const lp = rangeProblem('level', s.level);
    if (lp) err(`${prefix} level ${lp}.`);
  }
  if (s.type === 'step' || s.type === 'pulse' || s.type === 'square') {
    const p = rangeProblem('tOn', s.tOn);
    if (p) err(`${prefix} tOn ${p}.`);
  }
  if (s.type === 'pulse') {
    const p = rangeProblem('tOff', s.tOff);
    if (p) err(`${prefix} tOff ${p}.`);
    else if (isNum(s.tOn) && s.tOff <= s.tOn) warn(`${legacy ? 'Pulse' : `${prefix}: pulse`} tOff ≤ tOn — the pulse is empty (I = 0 throughout).`);
  }
  if (s.type === 'sine' || s.type === 'square') {
    const what = s.type === 'sine' ? 'Sine' : 'Square';
    const pp = rangeProblem('period', s.period);
    if (pp || !(s.period > 0)) err(`${legacy ? '' : `${prefix}: `}${what} period ${pp ?? 'must be > 0'}.`);
    else if (isNum(tEnd) && tEnd / s.period > LIMITS.sineCyclesMax)
      err(`${legacy ? '' : `${prefix}: `}${s.type} period too short for tEnd (would need too many steps)`);
  }
  if (s.type === 'square') {
    const pd = rangeProblem('duty', s.duty);
    if (pd) err(`${prefix} duty ${pd}.`);
    const pl = rangeProblem('low', s.low);
    if (pl) err(`${prefix} low ${pl}.`);
  }
  if (s.type === 'steps') {
    const st = s.steps;
    if (!Array.isArray(st)) {
      err(`${prefix} steps must be a list of {t, value}.`);
      return;
    }
    if (st.length > LIMITS.maxSteps) err(`${prefix} has ${st.length} steps (maximum is ${LIMITS.maxSteps}).`);
    st.forEach((p, i) => {
      const pt = rangeProblem('tOn', p?.t);
      if (pt) err(`${prefix} step ${i + 1}: t ${pt}.`);
      const pv = rangeProblem('level', p?.value);
      if (pv) err(`${prefix} step ${i + 1}: value ${pv}.`);
      if (i > 0 && isNum(p?.t) && isNum(st[i - 1]?.t) && p.t < st[i - 1].t) err(`${prefix} steps must be sorted by time (step ${i + 1}).`);
    });
  }
}

function checkEdgeParams(
  e: { sign: unknown; kind: unknown; K: unknown; n: unknown; k: unknown; term?: unknown } | undefined,
  name: string,
  err: (m: string) => void,
) {
  if (!e) {
    err(`${name}: missing parameters.`);
    return;
  }
  if (e.sign !== 'act' && e.sign !== 'inh') err(`${name}: sign must be "act" or "inh".`);
  if (e.kind !== 'hill' && e.kind !== 'linear') err(`${name}: kind must be "hill" or "linear".`);
  const linInh = e.kind === 'linear' && e.sign === 'inh';
  const pK = linInh ? null : rangeProblem('K', e.K);
  if (pK) err(`${name}: K ${pK}.`);
  const pn = e.kind === 'hill' ? rangeProblem('n', e.n) : null;
  if (pn) err(`${name}: Hill coefficient n ${pn}.`);
  const pk = linInh ? rangeProblem('k', e.k) : null;
  if (pk) err(`${name}: rate k ${pk}.`);
  if (e.term !== undefined && !(Number.isInteger(e.term) && (e.term as number) >= 0 && (e.term as number) <= 4))
    err(`${name}: term must be 0 (gate) or a group 1–4.`);
}
