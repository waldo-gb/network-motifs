// CONTRACT between the math engine and the UI. See docs/SPEC.md.
// Owned by the manager: do not change shapes without coordinating.

export type NodeId = string;
export type EdgeId = string;

export type Sign = 'act' | 'inh';
export type EdgeKind = 'hill' | 'linear';
export type Logic = 'AND' | 'OR' | 'SUM' | 'OCCUPANCY';
/** species: normal ODE variable. input: clamped to its own signal(t), not integrated, no incoming edges.
 *  switch: covalent-modification (Goldbeter–Koshland) activity fraction in [0,1]. See SPEC §7. */
export type NodeKind = 'species' | 'input' | 'switch';

/** Goldbeter–Koshland switch parameters (kind 'switch'):
 *  dY/dt = basal + beta·F·(1−Y)/(Ka+1−Y) − vi·Y/(Ki+Y) − alpha·Y   (total = 1) */
export interface SwitchParams {
  Ka: number;           // Michaelis constant of activation (relative to total)
  vi: number;           // max inactivation rate
  Ki: number;           // Michaelis constant of inactivation
}

/** Shared binding-site (thermodynamic) model (logic 'OCCUPANCY').
 *  Regulator keys: edge id, or 'input' for the implicit input edge.
 *  A state is a set of bound regulators; state key = sorted regulator keys joined by '+', '' = empty site.
 *  Statistical weight w_s = Π_{e∈s} (x_e/K_e)^{n_e} · Π_{pairs {a,b}⊆s} coop[a|b].
 *  F = Σ_s activity[s]·w_s / Σ_s w_s. At most 4 regulators (16 states). */
export interface OccupancyParams {
  coop: Record<string, number>;      // key "a|b" (a<b lexicographically); missing = 1 (independent)
  activity: Record<string, number>;  // per state key in [0,1]; missing = default from signs (see SPEC §7)
}

export interface MotifNode {
  id: NodeId;
  label: string;        // short display label, e.g. "X"
  x: number;            // canvas position (UI only)
  y: number;
  beta: number;         // max production rate
  alpha: number;        // degradation rate
  basal: number;        // leak production
  x0: number;           // initial condition
  logic: Logic;
  kind: NodeKind;
  signal: InputSignal;            // kind 'input' only: the node's value is signal(t)
  switchParams: SwitchParams;     // kind 'switch' only
  termWeights: number[];          // logic 'SUM': weight of term groups 1..4 (length 4)
  occupancy: OccupancyParams;     // logic 'OCCUPANCY'
}

export interface EdgeParams {
  sign: Sign;
  kind: EdgeKind;
  K: number;            // Hill threshold / linear scale (act: x/K)
  n: number;            // Hill coefficient (hill only)
  k: number;            // mass-action rate (linear inh only)
  term: number;         // logic 'SUM' only: 0 = gate (multiplies the whole sum), 1..4 = term group (factors in a group multiply)
}

export interface MotifEdge extends EdgeParams {
  id: EdgeId;
  from: NodeId;
  to: NodeId;           // from === to allowed (self-loop)
}

export type SignalType = 'constant' | 'step' | 'pulse' | 'sine' | 'square' | 'steps';

export interface InputSignal {
  type: SignalType;
  level: number;
  tOn: number;
  tOff: number;
  period: number;
  duty: number;         // square: fraction of each period at `level` (0..1); square starts high at tOn, `low` before tOn and in off-phases
  low: number;          // square: off value
  steps: { t: number; value: number }[];  // steps: value of the last step with step.t ≤ t; 0 before the first step; sorted by t
}

export interface InputSpec {
  nodeId: NodeId | null;   // node regulated by I(t)
  edge: EdgeParams;        // implicit edge I -> input node
  signal: InputSignal;
}

export interface SimSettings {
  tEnd: number;
  nPoints: number;
  rtol: number;
  atol: number;
}

export interface Motif {
  version: 2;           // fromJSON also accepts version 1 files and fills the new fields with defaults
  nodes: MotifNode[];
  edges: MotifEdge[];
  input: InputSpec;
  outputNodeId: NodeId | null;
  sim: SimSettings;
}

export interface SimResult {
  ok: boolean;
  error?: string;
  t: number[];                  // uniform grid (partial if !ok)
  y: Record<NodeId, number[]>;  // per node, same length as t
  input: number[];              // I(t) on the grid (input nodes' values are in y)
  occupancy: Record<NodeId, Record<string, number[]>>; // OCCUPANCY nodes: fraction of each state (key as in OccupancyParams) on the grid
  stats: { steps: number; rejected: number; rhsEvals: number; ms: number };
}

export interface SweepOptions {
  levelMin: number;     // default 1e-2
  levelMax: number;     // default 1e2
  nLevels: number;      // default 40
  tMax: number;         // max integration time per level, default 1e4
}

export interface SweepResult {
  ok: boolean;
  error?: string;
  levels: number[];
  forward: Record<NodeId, number[]>;   // steady states, low -> high
  backward: Record<NodeId, number[]>;  // steady states, aligned to `levels` (index i = levels[i])
  converged: { forward: boolean[]; backward: boolean[] };
}

export interface EquationLatex {
  nodeId: NodeId;
  symbolic: string;     // e.g. \frac{dY}{dt} = b_Y + \beta_Y \frac{X^{n_{XY}}}{...} - \alpha_Y Y
  numeric: string;      // same with current numeric values substituted
  defs?: { symbolic: string; numeric: string }[]; // extra definition lines (e.g. occupancy partition function), rendered under the equation
}

export interface Preset {
  id: string;
  name: string;
  description: string;
  build: () => Motif;
}

export interface ValidationIssue {
  level: 'error' | 'warning';
  message: string;
}

// ---------- generalized parameter sweep ----------

/** Identifies one sweepable parameter of a motif. */
export type ParamRef =
  | { target: 'node'; nodeId: NodeId; key: 'beta' | 'alpha' | 'basal' | 'x0' }
  | { target: 'edge'; edgeId: EdgeId; key: 'K' | 'n' | 'k' }
  | { target: 'inputEdge'; key: 'K' | 'n' | 'k' }
  | { target: 'signal'; key: 'level' | 'tOn' | 'tOff' | 'period' | 'duty' | 'low' }
  | { target: 'nodeSignal'; nodeId: NodeId; key: 'level' | 'tOn' | 'tOff' | 'period' | 'duty' | 'low' }
  | { target: 'switch'; nodeId: NodeId; key: 'Ka' | 'vi' | 'Ki' }
  | { target: 'termWeight'; nodeId: NodeId; term: number }
  | { target: 'coop'; nodeId: NodeId; pair: string }
  | { target: 'activity'; nodeId: NodeId; state: string };

export interface ParamInfo {
  ref: ParamRef;
  id: string;              // stable string key for <select> values, e.g. "node:n2:beta", "signal:level"
  name: string;            // plain text, e.g. "β Y", "K X→Y", "input level"
  tex: string;             // same symbol as in the equations, e.g. \beta_{Y}, K_{XY}
  group: string;           // UI grouping, e.g. "Node Y", "Edge X→Y", "Input"
  value: number;           // current value
  scale: 'log' | 'linear'; // natural sweep scale
  defaultMin: number;      // default sweep range (see SPEC §6)
  defaultMax: number;
  hardMin: number;         // allowed range for any sweep value (validation limits)
  hardMax: number;
  steadyApplicable: boolean; // false for parameters irrelevant to a constant-input steady state (tOn, tOff, period, x0 — use metrics.final to probe basins instead)
}

export type ParamSweepMode = 'steady' | 'metrics' | 'overlay';

export interface ParamSweepOptions {
  param: ParamRef;
  mode: ParamSweepMode;
  min: number;
  max: number;
  nPoints: number;         // steady/metrics: 2..200 (default 40); overlay: 2..12 (default 6)
  scale: 'log' | 'linear';
  tMax?: number;           // steady mode: max integration time per point (default 1e4)
}

/** Time-course summary metrics for one node, one entry per swept value. */
export interface NodeMetrics {
  final: number[];         // y(tEnd)
  peak: number[];          // max_t y
  tPeak: number[];         // first time y ≥ peak·(1 − 1e-6) (well-defined on flat plateaus)
  trough: number[];        // min_t y over t ≥ tRef
  t50: number[];           // response time: first t ≥ tRef where y crosses midway between y(tRef) and the reference value y(tTarget), minus tRef; NaN if never
  overshoot: number[];     // (peak − y(tTarget)) / max(|y(tTarget)|, 1e-12), ≥ 0  (peak taken over [tRef, tTarget])
}

export interface ParamSweepResult {
  ok: boolean;
  error?: string;
  mode: ParamSweepMode;
  param: ParamInfo;        // info of the swept parameter (value = original value)
  values: number[];        // swept values, ascending
  // mode 'steady' (inputs held constant at their steady value, SPEC §7.1; forward = ascending continuation, backward = descending, aligned to values)
  forward?: Record<NodeId, number[]>;
  backward?: Record<NodeId, number[]>;
  converged?: { forward: boolean[]; backward: boolean[] };
  // mode 'metrics'
  metrics?: Record<NodeId, NodeMetrics>;
  tRef?: number;           // reference time used for t50/trough (tOn for step/pulse, else 0); y(tRef) is the exact state, not interpolated
  tTarget?: number;        // time of the reference 'response' value for t50/overshoot: tOff for pulse (in-pulse plateau), else tEnd
  // mode 'overlay' (one full time course per value)
  runs?: SimResult[];
}

/** Everything the UI needs from the math side. Implemented in src/api.ts. */
export interface MathApi {
  // construction
  createEmptyMotif(): Motif;
  createNode(motif: Motif, x: number, y: number): MotifNode;      // picks next free label/id, default params
  createEdge(motif: Motif, from: NodeId, to: NodeId, sign: Sign): MotifEdge; // default params
  presets: Preset[];
  validate(motif: Motif): ValidationIssue[];                       // e.g. >10 nodes, duplicate edge, no nodes, bad params

  // math
  inputAt(signal: InputSignal, t: number): number;
  equations(motif: Motif): EquationLatex[];                        // one per node, in node order
  simulate(motif: Motif): SimResult;
  sweep(motif: Motif, opts?: Partial<SweepOptions>): SweepResult;  // input-level steady sweep (kept for compatibility)

  // generalized parameter sweep
  listParams(motif: Motif): ParamInfo[];                           // every parameter that currently applies (n only for hill edges, k only for linear inh, tOff only for pulse, period only for sine, input params only with an input node)
  getParam(motif: Motif, ref: ParamRef): number;
  setParam(motif: Motif, ref: ParamRef, value: number): void;      // mutates in place
  paramSweep(motif: Motif, opts: ParamSweepOptions): ParamSweepResult; // never mutates motif

  // io
  toJSON(motif: Motif): string;
  fromJSON(text: string): Motif;                                   // throws Error with readable message
  toCSV(motif: Motif, result: SimResult): string;                  // header: t,I,<labels...>
  sweepToCSV(motif: Motif, result: SweepResult): string;
  paramSweepToCSV(motif: Motif, result: ParamSweepResult): string; // steady: <param>,<label>_fwd,<label>_bwd...; metrics: <param>,<label>_<metric>...; overlay: t,<label>@<value>... ; escaped           // header: I,<label>_fwd,<label>_bwd,... ; cells escaped vs formula injection

  // occupancy helpers
  occupancyStates(motif: Motif, nodeId: NodeId): { key: string; label: string; regulators: string[]; defaultActivity: number }[]; // all 2^k states, '' first
  occupancyPairs(motif: Motif, nodeId: NodeId): { key: string; label: string }[];  // all regulator pairs "a|b"

  // LaTeX helpers so UI parameter labels match the equations exactly
  texLabel(label: string): string;                                 // escaped node label, e.g. "X" or "\mathrm{X1}"
  texParam(sym: 'beta' | 'alpha' | 'basal' | 'x0', label: string): string;      // e.g. \beta_{Y}
  texEdgeParam(sym: 'K' | 'n' | 'k', fromLabel: string, toLabel: string): string; // e.g. K_{XY}; fromLabel 'I' for input edge
}
