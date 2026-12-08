import type { Motif, ValidationIssue } from '../model/types';
import { MAX_NODES } from '../model/defaults';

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
};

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
      const v = nd[key];
      if (!isNum(v)) err(`${name}: ${key} must be a finite number.`);
      else if (v < 0) err(`${name}: ${key} must be ≥ 0 (got ${v}).`);
    }
    if (nd.logic !== 'AND' && nd.logic !== 'OR') err(`${name}: logic must be "AND" or "OR".`);
    if (isNum(nd.alpha) && nd.alpha === 0) warn(`${name}: degradation α = 0 — the node may grow without bound.`);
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
  }

  const inp = motif?.input;
  if (!inp) err('Missing input specification.');
  else {
    if (inp.nodeId != null && !ids.has(inp.nodeId)) err('Input node does not exist.');
    checkEdgeParams(inp.edge, 'Input edge', err);
    const s = inp.signal;
    if (!s || !['constant', 'step', 'pulse', 'sine'].includes(s.type)) err('Input signal type must be constant, step, pulse or sine.');
    else {
      if (!isNum(s.level) || s.level < 0) err('Input level must be a finite number ≥ 0.');
      if ((s.type === 'step' || s.type === 'pulse') && !isNum(s.tOn)) err('Input tOn must be a finite number.');
      if (s.type === 'pulse') {
        if (!isNum(s.tOff)) err('Input tOff must be a finite number.');
        else if (isNum(s.tOn) && s.tOff <= s.tOn) warn('Pulse tOff ≤ tOn — the pulse is empty (I = 0 throughout).');
      }
      if (s.type === 'sine') {
        if (!isNum(s.period) || s.period <= 0) err('Sine period must be > 0.');
        else if (isNum(motif?.sim?.tEnd) && motif.sim.tEnd / s.period > LIMITS.sineCyclesMax)
          err('sine period too short for tEnd (would need too many steps)');
      }
    }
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

function checkEdgeParams(
  e: { sign: unknown; kind: unknown; K: unknown; n: unknown; k: unknown } | undefined,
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
  if (!linInh && (!isNum(e.K) || e.K <= 0)) err(`${name}: K must be > 0.`);
  if (e.kind === 'hill' && (!isNum(e.n) || e.n <= 0 || e.n > LIMITS.nMax))
    err(`${name}: Hill coefficient n must be > 0 and ≤ ${LIMITS.nMax}.`);
  if (linInh && (!isNum(e.k) || e.k < 0)) err(`${name}: rate k must be ≥ 0.`);
}
