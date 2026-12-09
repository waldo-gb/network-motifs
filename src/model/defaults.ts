// Default parameters, factory functions and presets.
import type {
  EdgeParams,
  InputSignal,
  Motif,
  MotifEdge,
  MotifNode,
  NodeId,
  Preset,
  Sign,
  SimSettings,
  SweepOptions,
} from './types';

export const MAX_NODES = 10;
/** Default labels in order of use ("I" is reserved for the input). */
export const NODE_LABELS = ['X', 'Y', 'Z', 'W', 'V', 'A', 'B', 'C', 'D', 'E'];

export const DEFAULT_NODE_PARAMS = {
  beta: 1,
  alpha: 1,
  basal: 0,
  x0: 0,
  logic: 'AND' as const,
};

export const DEFAULT_EDGE_PARAMS: Omit<EdgeParams, 'sign'> = {
  kind: 'hill',
  K: 0.5,
  n: 2,
  k: 1,
};

export const DEFAULT_SIGNAL: InputSignal = {
  type: 'constant',
  level: 1,
  tOn: 5,
  tOff: 15,
  period: 10,
};

export const DEFAULT_SIM: SimSettings = {
  tEnd: 20,
  nPoints: 500,
  rtol: 1e-6,
  atol: 1e-9,
};

export const DEFAULT_SWEEP: SweepOptions = {
  levelMin: 1e-2,
  levelMax: 1e2,
  nLevels: 40,
  tMax: 1e4,
};

export function defaultEdgeParams(sign: Sign = 'act'): EdgeParams {
  return { sign, ...DEFAULT_EDGE_PARAMS };
}

export function createEmptyMotif(): Motif {
  return {
    version: 1,
    nodes: [],
    edges: [],
    input: {
      nodeId: null,
      edge: { sign: 'act', kind: 'hill', K: 0.5, n: 2, k: 1 },
      signal: { ...DEFAULT_SIGNAL },
    },
    outputNodeId: null,
    sim: { ...DEFAULT_SIM },
  };
}

function nextId(prefix: string, used: Iterable<string>): string {
  let max = 0;
  const re = new RegExp(`^${prefix}(\\d+)$`);
  for (const id of used) {
    const m = re.exec(id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}${max + 1}`;
}

function nextLabel(motif: Motif): string {
  const used = new Set(motif.nodes.map((n) => n.label));
  for (const l of NODE_LABELS) if (!used.has(l)) return l;
  for (let i = 1; ; i++) if (!used.has(`S${i}`)) return `S${i}`;
}

/** Returns a new node with the next free id/label. Does NOT add it to the motif. */
export function createNode(motif: Motif, x: number, y: number): MotifNode {
  return {
    id: nextId('n', motif.nodes.map((n) => n.id)),
    label: nextLabel(motif),
    x,
    y,
    ...DEFAULT_NODE_PARAMS,
  };
}

/** Returns a new edge with default params. Does NOT add it to the motif. */
export function createEdge(motif: Motif, from: NodeId, to: NodeId, sign: Sign): MotifEdge {
  return {
    id: nextId('e', motif.edges.map((e) => e.id)),
    from,
    to,
    ...defaultEdgeParams(sign),
  };
}

// ---------------------------------------------------------------- presets

interface NodeSpec {
  label: string;
  x: number;
  y: number;
  beta?: number;
  alpha?: number;
  basal?: number;
  x0?: number;
  logic?: 'AND' | 'OR';
}
interface EdgeSpec {
  from: string; // label
  to: string;
  sign: Sign;
  kind?: 'hill' | 'linear';
  K?: number;
  n?: number;
  k?: number;
}

function build(
  nodes: NodeSpec[],
  edges: EdgeSpec[],
  opts: {
    input: string | null;
    inputEdge?: Partial<EdgeParams>;
    signal?: Partial<InputSignal>;
    output: string | null;
    tEnd: number;
  },
): Motif {
  const m = createEmptyMotif();
  const byLabel = new Map<string, string>();
  nodes.forEach((s, i) => {
    const id = `n${i + 1}`;
    byLabel.set(s.label, id);
    m.nodes.push({
      id,
      label: s.label,
      x: s.x,
      y: s.y,
      beta: s.beta ?? 1,
      alpha: s.alpha ?? 1,
      basal: s.basal ?? 0,
      x0: s.x0 ?? 0,
      logic: s.logic ?? 'AND',
    });
  });
  edges.forEach((e, i) => {
    m.edges.push({
      id: `e${i + 1}`,
      from: byLabel.get(e.from)!,
      to: byLabel.get(e.to)!,
      sign: e.sign,
      kind: e.kind ?? 'hill',
      K: e.K ?? 0.5,
      n: e.n ?? 2,
      k: e.k ?? 1,
    });
  });
  m.input.nodeId = opts.input ? byLabel.get(opts.input)! : null;
  m.input.edge = { sign: 'act', kind: 'hill', K: 0.5, n: 2, k: 1, ...opts.inputEdge };
  m.input.signal = { ...DEFAULT_SIGNAL, ...opts.signal };
  m.outputNodeId = opts.output ? byLabel.get(opts.output)! : null;
  m.sim = { ...DEFAULT_SIM, tEnd: opts.tEnd };
  return m;
}

export const presets: Preset[] = [
  {
    id: 'simple',
    name: 'Simple regulation (X → Y)',
    description:
      'X activates Y. After the input step, Y approaches its steady state β·f(X)/α with response time ln2/α.',
    build: () =>
      build(
        [
          { label: 'X', x: 150, y: 200, beta: 1, alpha: 2 },
          { label: 'Y', x: 350, y: 200, beta: 1, alpha: 1 },
        ],
        [{ from: 'X', to: 'Y', sign: 'act', K: 0.3, n: 2 }],
        { input: 'X', output: 'Y', signal: { type: 'step', level: 1, tOn: 2 }, tEnd: 12 },
      ),
  },
  {
    id: 'nar',
    name: 'Negative autoregulation (X → Y, Y ⊣ Y)',
    description:
      'Y represses its own production. Compared with simple regulation at the same steady state, Y responds faster (shorter rise time).',
    build: () =>
      build(
        [
          { label: 'X', x: 150, y: 200, beta: 1, alpha: 2 },
          { label: 'Y', x: 350, y: 200, beta: 5, alpha: 1 },
        ],
        [
          { from: 'X', to: 'Y', sign: 'act', K: 0.3, n: 2 },
          { from: 'Y', to: 'Y', sign: 'inh', K: 0.2, n: 2 },
        ],
        { input: 'X', output: 'Y', signal: { type: 'step', level: 1, tOn: 2 }, tEnd: 12 },
      ),
  },
  {
    id: 'par',
    name: 'Positive autoregulation (X → Y, Y → Y, n=4)',
    description:
      'Y activates its own production (OR logic, cooperative n=4). The response is slow at first and then accelerates (sigmoidal rise, delayed response).',
    build: () =>
      build(
        [
          { label: 'X', x: 150, y: 200, beta: 1, alpha: 2 },
          { label: 'Y', x: 350, y: 200, beta: 2, alpha: 1, logic: 'OR' },
        ],
        [
          { from: 'X', to: 'Y', sign: 'act', K: 0.3, n: 2 },
          { from: 'Y', to: 'Y', sign: 'act', K: 1, n: 4 },
        ],
        { input: 'X', output: 'Y', signal: { type: 'step', level: 1, tOn: 2 }, tEnd: 15 },
      ),
  },
  {
    id: 'c1ffl',
    name: 'Coherent FFL type 1 (AND)',
    description:
      'X→Y, X→Z, Y→Z with AND logic at Z. Z turns on only after Y accumulates (delay at ON), but turns off immediately when X falls (no delay at OFF): a sign-sensitive delay that filters brief input pulses.',
    build: () =>
      build(
        [
          { label: 'X', x: 120, y: 200, beta: 5, alpha: 5 },
          { label: 'Y', x: 280, y: 90, beta: 1, alpha: 1 },
          { label: 'Z', x: 420, y: 200, beta: 1, alpha: 1, logic: 'AND' },
        ],
        [
          { from: 'X', to: 'Y', sign: 'act', K: 0.3, n: 2 },
          { from: 'X', to: 'Z', sign: 'act', K: 0.3, n: 2 },
          { from: 'Y', to: 'Z', sign: 'act', K: 0.6, n: 4 },
        ],
        {
          input: 'X',
          output: 'Z',
          inputEdge: { K: 0.3, n: 2 },
          signal: { type: 'pulse', level: 1, tOn: 2, tOff: 12 },
          tEnd: 20,
        },
      ),
  },
  {
    id: 'i1ffl',
    name: 'Incoherent FFL type 1 (pulse generator)',
    description:
      'X→Y, X→Z, Y⊣Z with AND logic at Z. After an input step Z rises quickly, then is repressed as Y accumulates: a pulse that also accelerates the response.',
    build: () =>
      build(
        [
          { label: 'X', x: 120, y: 200, beta: 5, alpha: 5 },
          { label: 'Y', x: 280, y: 90, beta: 1, alpha: 0.5 },
          { label: 'Z', x: 420, y: 200, beta: 3, alpha: 3, logic: 'AND' },
        ],
        [
          { from: 'X', to: 'Y', sign: 'act', K: 0.3, n: 2 },
          { from: 'X', to: 'Z', sign: 'act', K: 0.3, n: 2 },
          { from: 'Y', to: 'Z', sign: 'inh', K: 0.5, n: 2 },
        ],
        {
          input: 'X',
          output: 'Z',
          inputEdge: { K: 0.3, n: 2 },
          signal: { type: 'step', level: 1, tOn: 2 },
          tEnd: 15,
        },
      ),
  },
  {
    id: 'repressilator',
    name: 'Repressilator (X ⊣ Y ⊣ Z ⊣ X, n=3)',
    description:
      'Three repressors in a cycle (Elowitz & Leibler). With strong cooperative repression the symmetric steady state is unstable and the system oscillates. No external input.',
    build: () =>
      build(
        [
          { label: 'X', x: 260, y: 80, beta: 20, alpha: 1, x0: 2 },
          { label: 'Y', x: 400, y: 300, beta: 20, alpha: 1, x0: 0.5 },
          { label: 'Z', x: 120, y: 300, beta: 20, alpha: 1, x0: 0 },
        ],
        [
          { from: 'X', to: 'Y', sign: 'inh', K: 1, n: 3 },
          { from: 'Y', to: 'Z', sign: 'inh', K: 1, n: 3 },
          { from: 'Z', to: 'X', sign: 'inh', K: 1, n: 3 },
        ],
        { input: null, output: 'X', signal: { type: 'constant', level: 1 }, tEnd: 60 },
      ),
  },
  {
    id: 'toggle',
    name: 'Toggle switch (X ⊣ Y, Y ⊣ X, n=2)',
    description:
      'Mutual repression (Gardner, Cantor & Collins) gives bistability. The input activates X; raising it flips the switch from Y-high to X-high, and the switch flips back only at a much lower input (hysteresis — compare the forward and backward dose–response curves).',
    build: () =>
      build(
        [
          { label: 'X', x: 150, y: 200, beta: 10, alpha: 1, x0: 0 },
          { label: 'Y', x: 350, y: 200, beta: 4, alpha: 1, x0: 4 },
        ],
        [
          { from: 'X', to: 'Y', sign: 'inh', K: 1, n: 2 },
          { from: 'Y', to: 'X', sign: 'inh', K: 1, n: 2 },
        ],
        {
          input: 'X',
          output: 'X',
          inputEdge: { sign: 'act', kind: 'hill', K: 1, n: 2 },
          signal: { type: 'step', level: 10, tOn: 10 },
          tEnd: 30,
        },
      ),
  },
];
