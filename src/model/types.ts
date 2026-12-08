// CONTRACT between the math engine and the UI. See docs/SPEC.md.
// Owned by the manager: do not change shapes without coordinating.

export type NodeId = string;
export type EdgeId = string;

export type Sign = 'act' | 'inh';
export type EdgeKind = 'hill' | 'linear';
export type Logic = 'AND' | 'OR';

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
}

export interface EdgeParams {
  sign: Sign;
  kind: EdgeKind;
  K: number;            // Hill threshold / linear scale (act: x/K)
  n: number;            // Hill coefficient (hill only)
  k: number;            // mass-action rate (linear inh only)
}

export interface MotifEdge extends EdgeParams {
  id: EdgeId;
  from: NodeId;
  to: NodeId;           // from === to allowed (self-loop)
}

export type SignalType = 'constant' | 'step' | 'pulse' | 'sine';

export interface InputSignal {
  type: SignalType;
  level: number;
  tOn: number;
  tOff: number;
  period: number;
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
  version: 1;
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
  input: number[];              // I(t) on the grid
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

/** Everything the UI needs from the math side. Implemented in src/api.ts. */
export interface MathApi {
  // construction
  createEmptyMotif(): Motif;
  createNode(motif: Motif, x: number, y: number): MotifNode;      // picks next free label/id, default params
  createEdge(motif: Motif, from: NodeId, to: NodeId, sign: Sign): MotifEdge; // default params
  presets: Preset[];
  validate(motif: Motif): ValidationIssue[];                       // e.g. >5 nodes, duplicate edge, no nodes, bad params

  // math
  inputAt(signal: InputSignal, t: number): number;
  equations(motif: Motif): EquationLatex[];                        // one per node, in node order
  simulate(motif: Motif): SimResult;
  sweep(motif: Motif, opts?: Partial<SweepOptions>): SweepResult;

  // io
  toJSON(motif: Motif): string;
  fromJSON(text: string): Motif;                                   // throws Error with readable message
  toCSV(motif: Motif, result: SimResult): string;                  // header: t,I,<labels...>
  sweepToCSV(motif: Motif, result: SweepResult): string;           // header: I,<label>_fwd,<label>_bwd,... ; cells escaped vs formula injection

  // LaTeX helpers so UI parameter labels match the equations exactly
  texLabel(label: string): string;                                 // escaped node label, e.g. "X" or "\mathrm{X1}"
  texParam(sym: 'beta' | 'alpha' | 'basal' | 'x0', label: string): string;      // e.g. \beta_{Y}
  texEdgeParam(sym: 'K' | 'n' | 'k', fromLabel: string, toLabel: string): string; // e.g. K_{XY}; fromLabel 'I' for input edge
}
