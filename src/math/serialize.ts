// JSON (de)serialization with validation, and CSV export.
import type { EdgeParams, InputSignal, Motif, MotifEdge, MotifNode, ParamSweepResult, SimResult, SweepResult } from '../model/types';
import { idProblem, labelProblem, validate } from './validate';
import { createEmptyMotif, DEFAULT_EDGE_PARAMS, DEFAULT_NODE_PARAMS, DEFAULT_SIGNAL, DEFAULT_SIM, MAX_NODES, NODE_LABELS } from '../model/defaults';

export function toJSON(motif: Motif): string {
  return JSON.stringify(motif, null, 2);
}

class ParseError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function fail(path: string, msg: string): never {
  throw new ParseError(`Invalid motif file: ${path} ${msg}.`);
}

function num(o: Obj, key: string, path: string, def: number, check?: (v: number) => string | null): number {
  const v = o[key];
  if (v === undefined || v === null) return def;
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${path}.${key}`, `must be a finite number (got ${JSON.stringify(v)})`);
  const c = check?.(v);
  if (c) fail(`${path}.${key}`, c);
  return v;
}
const nonNeg = (v: number) => (v < 0 ? `must be ≥ 0 (got ${v})` : null);
const pos = (v: number) => (v <= 0 ? `must be > 0 (got ${v})` : null);

function oneOf<T extends string>(o: Obj, key: string, path: string, allowed: readonly T[], def: T): T {
  const v = o[key];
  if (v === undefined || v === null) return def;
  if (typeof v !== 'string' || !allowed.includes(v as T))
    fail(`${path}.${key}`, `must be one of ${allowed.map((a) => `"${a}"`).join(', ')} (got ${JSON.stringify(v)})`);
  return v as T;
}

function str(o: Obj, key: string, path: string, def?: string): string {
  const v = o[key];
  if (v === undefined || v === null) {
    if (def === undefined) fail(`${path}.${key}`, 'is required');
    return def;
  }
  if (typeof v !== 'string' && typeof v !== 'number') fail(`${path}.${key}`, `must be a string (got ${JSON.stringify(v)})`);
  return String(v);
}

function edgeParams(o: Obj, path: string, defSign: 'act' | 'inh' = 'act'): EdgeParams {
  return {
    sign: oneOf(o, 'sign', path, ['act', 'inh'] as const, defSign),
    kind: oneOf(o, 'kind', path, ['hill', 'linear'] as const, DEFAULT_EDGE_PARAMS.kind),
    K: num(o, 'K', path, DEFAULT_EDGE_PARAMS.K, pos),
    n: num(o, 'n', path, DEFAULT_EDGE_PARAMS.n, pos),
    k: num(o, 'k', path, DEFAULT_EDGE_PARAMS.k, nonNeg),
  };
}

/** Parse and validate a motif JSON document. Missing optional fields get defaults. Throws Error with a readable message. */
export function fromJSON(text: string): Motif {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`Could not read motif file: not valid JSON (${(e as Error).message}).`);
  }
  try {
    return parseMotif(raw);
  } catch (e) {
    if (e instanceof ParseError) throw new Error(e.message);
    throw new Error(`Invalid motif file: ${(e as Error).message}`);
  }
}

function parseMotif(raw: unknown): Motif {
  if (!isObj(raw)) fail('top level', 'must be a JSON object with "nodes" and "edges"');
  if (raw.version !== undefined && raw.version !== 1) fail('version', `is not supported (got ${JSON.stringify(raw.version)}, expected 1)`);
  if (!Array.isArray(raw.nodes)) fail('"nodes"', 'must be an array');
  if (raw.nodes.length > MAX_NODES) fail('"nodes"', `has ${raw.nodes.length} entries (maximum is ${MAX_NODES})`);
  const base = createEmptyMotif();

  const nodes: MotifNode[] = raw.nodes.map((v, i) => {
    const p = `nodes[${i}]`;
    if (!isObj(v)) fail(p, 'must be an object');
    const id = str(v, 'id', p);
    const ip = idProblem(id);
    if (ip) fail(`${p}.id`, ip);
    const label = v.label === undefined || v.label === null ? '' : str(v, 'label', p);
    if (label !== '') {
      const lp = labelProblem(label);
      if (lp) fail(`${p}.label`, `${JSON.stringify(label)} ${lp}`);
    }
    return {
      id,
      label,
      x: num(v, 'x', p, 100 + 120 * i),
      y: num(v, 'y', p, 200),
      beta: num(v, 'beta', p, DEFAULT_NODE_PARAMS.beta, nonNeg),
      alpha: num(v, 'alpha', p, DEFAULT_NODE_PARAMS.alpha, nonNeg),
      basal: num(v, 'basal', p, DEFAULT_NODE_PARAMS.basal, nonNeg),
      x0: num(v, 'x0', p, DEFAULT_NODE_PARAMS.x0, nonNeg),
      logic: oneOf(v, 'logic', p, ['AND', 'OR'] as const, DEFAULT_NODE_PARAMS.logic),
    };
  });
  const ids = new Set<string>();
  const labels = new Set<string>();
  nodes.forEach((nd, i) => {
    if (ids.has(nd.id)) fail(`nodes[${i}].id`, `"${nd.id}" is duplicated`);
    ids.add(nd.id);
    if (nd.label) {
      if (labels.has(nd.label)) fail(`nodes[${i}].label`, `"${nd.label}" is used by more than one node (labels must be unique)`);
      labels.add(nd.label);
    }
  });
  // missing labels: next free default label
  for (const nd of nodes) {
    if (nd.label) continue;
    nd.label = NODE_LABELS.find((l) => !labels.has(l)) ?? `S${nodes.indexOf(nd) + 1}`;
    labels.add(nd.label);
  }

  const rawEdges = raw.edges ?? [];
  if (!Array.isArray(rawEdges)) fail('"edges"', 'must be an array');
  const pairs = new Set<string>();
  const edges: MotifEdge[] = rawEdges.map((v, i) => {
    const p = `edges[${i}]`;
    if (!isObj(v)) fail(p, 'must be an object');
    const from = str(v, 'from', p);
    const to = str(v, 'to', p);
    if (!ids.has(from)) fail(`${p}.from`, `refers to unknown node "${from}"`);
    if (!ids.has(to)) fail(`${p}.to`, `refers to unknown node "${to}"`);
    const key = `${from}\u0000${to}`;
    if (pairs.has(key)) fail(p, `duplicates an earlier edge ${from}→${to} (only one edge per ordered pair)`);
    pairs.add(key);
    const hasId = v.id !== undefined && v.id !== null;
    const id = hasId ? str(v, 'id', p) : '';
    if (hasId) {
      const ip = idProblem(id);
      if (ip) fail(`${p}.id`, ip);
    }
    return { id, from, to, ...edgeParams(v, p) };
  });
  // Edges without an id get the next free e<k>, never colliding with explicit ids.
  {
    const used = new Set(edges.map((e) => e.id).filter(Boolean));
    let k = 1;
    for (const e of edges) {
      if (e.id) continue;
      while (used.has(`e${k}`)) k++;
      e.id = `e${k}`;
      used.add(e.id);
    }
  }

  let input = base.input;
  if (raw.input !== undefined && raw.input !== null) {
    if (!isObj(raw.input)) fail('input', 'must be an object');
    const ri = raw.input;
    let nodeId: string | null = nodes[0]?.id ?? null;
    if ('nodeId' in ri) {
      if (ri.nodeId === null || ri.nodeId === '') nodeId = null;
      else {
        nodeId = str(ri, 'nodeId', 'input');
        if (!ids.has(nodeId)) fail('input.nodeId', `refers to unknown node "${nodeId}"`);
      }
    }
    let edge = base.input.edge;
    if (ri.edge !== undefined && ri.edge !== null) {
      if (!isObj(ri.edge)) fail('input.edge', 'must be an object');
      edge = edgeParams(ri.edge, 'input.edge');
    }
    let signal: InputSignal = { ...DEFAULT_SIGNAL };
    if (ri.signal !== undefined && ri.signal !== null) {
      const rs = ri.signal;
      if (!isObj(rs)) fail('input.signal', 'must be an object');
      signal = {
        type: oneOf(rs, 'type', 'input.signal', ['constant', 'step', 'pulse', 'sine'] as const, DEFAULT_SIGNAL.type),
        level: num(rs, 'level', 'input.signal', DEFAULT_SIGNAL.level, nonNeg),
        tOn: num(rs, 'tOn', 'input.signal', DEFAULT_SIGNAL.tOn),
        tOff: num(rs, 'tOff', 'input.signal', DEFAULT_SIGNAL.tOff),
        period: num(rs, 'period', 'input.signal', DEFAULT_SIGNAL.period, pos),
      };
    }
    input = { nodeId, edge, signal };
  } else {
    input = { ...base.input, nodeId: nodes[0]?.id ?? null };
  }

  let outputNodeId: string | null = nodes.length ? nodes[nodes.length - 1].id : null;
  if ('outputNodeId' in raw) {
    if (raw.outputNodeId === null || raw.outputNodeId === '') outputNodeId = null;
    else {
      outputNodeId = str(raw, 'outputNodeId', 'top level');
      if (!ids.has(outputNodeId)) fail('outputNodeId', `refers to unknown node "${outputNodeId}"`);
    }
  }

  let sim = { ...DEFAULT_SIM };
  if (raw.sim !== undefined && raw.sim !== null) {
    if (!isObj(raw.sim)) fail('sim', 'must be an object');
    const rs = raw.sim;
    sim = {
      tEnd: num(rs, 'tEnd', 'sim', DEFAULT_SIM.tEnd, pos),
      nPoints: num(rs, 'nPoints', 'sim', DEFAULT_SIM.nPoints, (v) => (v < 2 || !Number.isInteger(v) ? `must be an integer ≥ 2 (got ${v})` : null)),
      rtol: num(rs, 'rtol', 'sim', DEFAULT_SIM.rtol, pos),
      atol: num(rs, 'atol', 'sim', DEFAULT_SIM.atol, pos),
    };
  }

  const motif: Motif = { version: 1, nodes, edges, input, outputNodeId, sim };
  const errors = validate(motif).filter((i) => i.level === 'error');
  if (errors.length) throw new ParseError(`Invalid motif file: ${errors.map((e) => e.message).join(' ')}`);
  return motif;
}

/** Text cell: neutralize spreadsheet formulas (leading = + - @) and quote if needed. */
function csvText(s: string): string {
  let v = String(s);
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}
/** Numeric cell: plain number (empty if missing). */
function csvNum(v: number | undefined): string {
  return v === undefined || v === null ? '' : String(v);
}

/** CSV of a time course. Header: t,I,<labels...> (node order). */
export function toCSV(motif: Motif, result: SimResult): string {
  const nodes = motif.nodes.filter((n) => result.y[n.id]);
  const header = ['t', 'I', ...nodes.map((n) => n.label)].map(csvText).join(',');
  const lines = [header];
  for (let j = 0; j < result.t.length; j++) {
    const row = [result.t[j], result.input[j], ...nodes.map((n) => result.y[n.id][j])];
    lines.push(row.map(csvNum).join(','));
  }
  return lines.join('\n') + '\n';
}

/** CSV of a dose–response sweep. Header: I,<label>_fwd,<label>_bwd,... (output node first). */
export function sweepToCSV(motif: Motif, result: SweepResult): string {
  const nodes = motif.nodes.filter((n) => result.forward[n.id] && result.backward[n.id]);
  const out = nodes.findIndex((n) => n.id === motif.outputNodeId);
  if (out > 0) nodes.unshift(...nodes.splice(out, 1));
  const header = ['I', ...nodes.flatMap((n) => [`${n.label}_fwd`, `${n.label}_bwd`])].map(csvText).join(',');
  const lines = [header];
  result.levels.forEach((L, k) => {
    lines.push([L, ...nodes.flatMap((n) => [result.forward[n.id][k], result.backward[n.id][k]])].map(csvNum).join(','));
  });
  return lines.join('\n') + '\n';
}

/** Nodes in CSV order: output node first, then the rest in node order. */
function outputFirst(motif: Motif) {
  const nodes = [...motif.nodes];
  const out = nodes.findIndex((n) => n.id === motif.outputNodeId);
  if (out > 0) nodes.unshift(...nodes.splice(out, 1));
  return nodes;
}

const METRICS = ['final', 'peak', 'tPeak', 'trough', 't50', 'overshoot'] as const;

/** Compact, unambiguous text for a swept value in a column name. */
function valueTag(v: number): string {
  return String(Number(v.toPrecision(6)));
}

/**
 * CSV of a parameter sweep (output node first).
 *  steady:  <param>,<label>_fwd,<label>_bwd,...
 *  metrics: <param>,<label>_<metric>,...   (metrics: final, peak, tPeak, trough, t50, overshoot)
 *  overlay: t,<label>@<value>,...          (one column per node and swept value)
 */
export function paramSweepToCSV(motif: Motif, result: ParamSweepResult): string {
  const pname = result.param?.name || 'value';
  const lines: string[] = [];
  if (result.mode === 'steady') {
    const nodes = outputFirst(motif).filter((n) => result.forward?.[n.id] && result.backward?.[n.id]);
    lines.push([pname, ...nodes.flatMap((n) => [`${n.label}_fwd`, `${n.label}_bwd`])].map(csvText).join(','));
    result.values.forEach((v, k) =>
      lines.push([v, ...nodes.flatMap((n) => [result.forward![n.id][k], result.backward![n.id][k]])].map(csvNum).join(',')),
    );
  } else if (result.mode === 'metrics') {
    const nodes = outputFirst(motif).filter((n) => result.metrics?.[n.id]);
    lines.push([pname, ...nodes.flatMap((n) => METRICS.map((m) => `${n.label}_${m}`))].map(csvText).join(','));
    result.values.forEach((v, k) =>
      lines.push([v, ...nodes.flatMap((n) => METRICS.map((m) => result.metrics![n.id][m][k]))].map(csvNum).join(',')),
    );
  } else {
    const runs = result.runs ?? [];
    const nodes = outputFirst(motif).filter((n) => runs.some((r) => r.y[n.id]));
    lines.push(['t', ...nodes.flatMap((n) => result.values.map((v) => `${n.label}@${valueTag(v)}`))].map(csvText).join(','));
    let longest: number[] = [];
    for (const r of runs) if (r.t.length > longest.length) longest = r.t;
    longest.forEach((t, j) =>
      lines.push([t, ...nodes.flatMap((n) => runs.map((r) => r.y[n.id]?.[j]))].map(csvNum).join(',')),
    );
  }
  return lines.join('\n') + '\n';
}
