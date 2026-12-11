// Default parameters, factory functions and presets.
import type {
  EdgeParams,
  InputSignal,
  Logic,
  NodeKind,
  OccupancyParams,
  SwitchParams,
  Motif,
  MotifEdge,
  MotifNode,
  NodeId,
  Preset,
  Sign,
  SimSettings,
  SweepOptions,
} from './types';

export const MAX_NODES = 12;
/** Default labels in order of use ("I" is reserved for the input). */
export const NODE_LABELS = ['X', 'Y', 'Z', 'W', 'V', 'A', 'B', 'C', 'D', 'E', 'F', 'G'];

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
  term: 1,
};

export const DEFAULT_SIGNAL: InputSignal = {
  type: 'constant',
  level: 1,
  tOn: 5,
  tOff: 15,
  period: 10,
  duty: 0.5,
  low: 0,
  steps: [],
};

/** Goldbeter–Koshland switch defaults (SPEC §7.1). A switch node also uses α = 0, x0 = 0 by default. */
export const DEFAULT_SWITCH: SwitchParams = { Ka: 0.1, vi: 1, Ki: 0.1 };
export const DEFAULT_TERM_WEIGHTS = [1, 1, 1, 1];

export function defaultSignal(): InputSignal {
  return { ...DEFAULT_SIGNAL, steps: [] };
}

/** The v2 per-node fields with their defaults (kind species, SUM weights 1, empty occupancy). */
export function defaultNodeExtras(): {
  kind: NodeKind;
  signal: InputSignal;
  switchParams: SwitchParams;
  termWeights: number[];
  occupancy: OccupancyParams;
} {
  return {
    kind: 'species',
    signal: defaultSignal(),
    switchParams: { ...DEFAULT_SWITCH },
    termWeights: [...DEFAULT_TERM_WEIGHTS],
    occupancy: { coop: {}, activity: {} },
  };
}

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
    version: 2,
    nodes: [],
    edges: [],
    input: {
      nodeId: null,
      edge: { sign: 'act', kind: 'hill', K: 0.5, n: 2, k: 1, term: 1 },
      signal: defaultSignal(),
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
    ...defaultNodeExtras(),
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
  logic?: Logic;
  kind?: NodeKind;
  signal?: Partial<InputSignal>;
  switchParams?: Partial<SwitchParams>;
  termWeights?: number[];
  occupancy?: Partial<OccupancyParams>;
}
interface EdgeSpec {
  from: string; // label
  to: string;
  sign: Sign;
  kind?: 'hill' | 'linear';
  K?: number;
  n?: number;
  k?: number;
  term?: number;
}

export function build(
  nodes: NodeSpec[],
  edges: EdgeSpec[],
  opts: {
    input: string | null;
    inputEdge?: Partial<EdgeParams>;
    nPoints?: number;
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
      kind: s.kind ?? 'species',
      signal: { ...defaultSignal(), ...s.signal },
      switchParams: { ...DEFAULT_SWITCH, ...s.switchParams },
      termWeights: s.termWeights ? [...s.termWeights] : [...DEFAULT_TERM_WEIGHTS],
      occupancy: { coop: { ...s.occupancy?.coop }, activity: { ...s.occupancy?.activity } },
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
      term: e.term ?? 1,
    });
  });
  m.input.nodeId = opts.input ? byLabel.get(opts.input)! : null;
  m.input.edge = { sign: 'act', kind: 'hill', K: 0.5, n: 2, k: 1, term: 1, ...opts.inputEdge };
  m.input.signal = { ...defaultSignal(), ...opts.signal };
  m.outputNodeId = opts.output ? byLabel.get(opts.output)! : null;
  m.sim = { ...DEFAULT_SIM, tEnd: opts.tEnd, nPoints: opts.nPoints ?? DEFAULT_SIM.nPoints };
  return m;
}

// ---------------------------------------------------------------- paper models (SPEC §7.5)

const BESSONNARD_DESCRIPTION =
  'Exact single-cell model of Bessonnard et al. 2014 (Development 141:3637), Eqs S1–S4 with the wild-type values of Table S1. ' +
  'The input I is the perceived Fgf4 concentration Fp (constant). G and N use SUM logic: two weighted synthesis terms (vsg1, vsg2 / vsn1, vsn2) ' +
  'times a mutual-repression gate; Fgfr2 is the sum of a Nanog-repressed and a Gata6-activated term; ERK is a Goldbeter–Koshland switch ' +
  '(va·FR·Fp/(Kd+Fp)·(1−ERK)/(Ka+1−ERK) − vi·ERK/(Ki+ERK)). Stable states vs Fp: ICM-like (Gata6 and Nanog) for ' +
  '0.0575–0.0663, Epi-like (Nanog only) for Fp < 0.103, PrE-like (Gata6 only) for Fp > 0.053, so the cell is tristable for ' +
  'Fp ≈ 0.0575–0.0663 (paper Fig. S3: 0.057–0.066). From the paper’s initial condition (G = N = 0, FR = 2.8, ERK = 0.25) it settles in the ICM ' +
  'state at the default Fp = 0.062. A steady sweep of the input level only follows the Epi and PrE branches (Epi→PrE at ≈ 0.104, PrE→Epi at ' +
  '≈ 0.054) and never reaches ICM; to see ICM, run a Metrics sweep (final values) of the input level over ≈ 0.0575–0.066 from these initial ' +
  'conditions, or simulate at an Fp in that window. Set x0 of Gata6 or Nanog high to select the PrE or Epi basin. ' +
  'Deviation from the paper: one isolated cell with a fixed Fp; Fgf4 secretion (Eq. S5) and cell–cell coupling (Eq. S6) are omitted.';

export function bessonnard2014(): Motif {
  return build(
    [
      { label: 'Gata6', x: 140, y: 120, beta: 1, alpha: 1, logic: 'SUM', termWeights: [1.202, 1, 1, 1] },
      { label: 'Nanog', x: 420, y: 120, beta: 1, alpha: 1, logic: 'SUM', termWeights: [0.856, 1, 1, 1] },
      { label: 'Fgfr2', x: 140, y: 330, beta: 1, alpha: 1, x0: 2.8, logic: 'SUM', termWeights: [2.8, 2.8, 1, 1] },
      {
        label: 'ERK',
        x: 420,
        y: 330,
        kind: 'switch',
        beta: 20,
        alpha: 0,
        x0: 0.25,
        logic: 'AND',
        switchParams: { Ka: 0.7, vi: 3.3, Ki: 0.7 },
      },
    ],
    [
      { from: 'ERK', to: 'Gata6', sign: 'act', K: 0.28, n: 3, term: 1 },
      { from: 'Gata6', to: 'Gata6', sign: 'act', K: 0.55, n: 4, term: 2 },
      { from: 'Nanog', to: 'Gata6', sign: 'inh', K: 2, n: 4, term: 0 },
      { from: 'ERK', to: 'Nanog', sign: 'inh', K: 0.28, n: 3, term: 1 },
      { from: 'Nanog', to: 'Nanog', sign: 'act', K: 0.55, n: 4, term: 2 },
      { from: 'Gata6', to: 'Nanog', sign: 'inh', K: 2, n: 4, term: 0 },
      { from: 'Nanog', to: 'Fgfr2', sign: 'inh', K: 0.5, n: 1, term: 1 },
      { from: 'Gata6', to: 'Fgfr2', sign: 'act', K: 0.5, n: 1, term: 2 },
      { from: 'Fgfr2', to: 'ERK', sign: 'act', kind: 'linear', K: 1, term: 1 },
    ],
    {
      input: 'ERK',
      inputEdge: { sign: 'act', kind: 'hill', K: 2, n: 1, term: 1 },
      signal: { type: 'constant', level: 0.062 },
      output: 'Nanog',
      tEnd: 100,
    },
  );
}

const THOMPSON_DESCRIPTION =
  'Phenomenological model of Thompson et al. 2022 (Nat Commun 13:4257), time in hours. A Dox step (input I at t = 0.5 h) induces GATA6. ' +
  'NANOG and its Epi target Sox2 are controlled by an OCCUPANCY "Epi CRE" bound by NANOG (activator) and GATA6 (repressor) with ' +
  'competition ω < 1; the GATA6+NANOG co-bound state is poised (activity 0.1). Pdgfra is controlled by a "PrE CRE" where GATA6 activates ' +
  'and NANOG binds weakly on its own but is recruited by GATA6 (ω ≫ 1); NANOG alone cannot activate it. Expected (see the Occupancy plot): ' +
  'a high GATA6+NANOG co-bound fraction at the Epi CRE at ~2 h that falls by ~8 h, NANOG lost from the Epi CRE by ~8 h, Nanog and Sox2 ' +
  'falling, Pdgfra rising, and a transient NANOG co-occupancy at the PrE CRE that fades as NANOG protein falls. ' +
  'Deviation: GATA6 stays bound at the Epi CRE here (GATA6-only state), whereas in the paper GATA6 binding at Epi CREs is transient (to ~8 h); ' +
  'making it NANOG-dependent (ω > 1) would stop the competition that evicts NANOG, so it is left out.';

/** Thompson 2022 NANOG/GATA6 co-binding (phenomenological; edges e1..: see ids below). */
export function thompson2022(): Motif {
  const m = build(
    [
      { label: 'GATA6', x: 120, y: 200, beta: 3, alpha: 1 },
      { label: 'NANOG', x: 330, y: 90, beta: 2, alpha: 0.4, x0: 4.79, logic: 'OCCUPANCY' },
      { label: 'Sox2', x: 540, y: 90, beta: 1, alpha: 0.2, x0: 4.79, logic: 'OCCUPANCY' },
      { label: 'Pdgfra', x: 430, y: 320, beta: 2, alpha: 0.5, logic: 'OCCUPANCY' },
    ],
    [
      { from: 'NANOG', to: 'NANOG', sign: 'act', K: 1, n: 2 }, // e1 Epi CRE of Nanog
      { from: 'GATA6', to: 'NANOG', sign: 'inh', K: 0.3, n: 2 }, // e2
      { from: 'NANOG', to: 'Sox2', sign: 'act', K: 1, n: 2 }, // e3 Epi CRE of Sox2
      { from: 'GATA6', to: 'Sox2', sign: 'inh', K: 0.3, n: 2 }, // e4
      { from: 'GATA6', to: 'Pdgfra', sign: 'act', K: 1, n: 2 }, // e5 PrE CRE
      { from: 'NANOG', to: 'Pdgfra', sign: 'act', K: 20, n: 2 }, // e6
    ],
    {
      input: 'GATA6',
      inputEdge: { sign: 'act', kind: 'hill', K: 0.5, n: 1 },
      signal: { type: 'step', level: 10, tOn: 0.5 },
      output: 'Pdgfra',
      tEnd: 48,
      nPoints: 961,
    },
  );
  const [, nanog, sox2, pdgfra] = m.nodes;
  nanog.occupancy = { coop: { 'e1|e2': 0.3 }, activity: { 'e1+e2': 0.1 } };
  sox2.occupancy = { coop: { 'e3|e4': 0.3 }, activity: { 'e3+e4': 0.1 } };
  pdgfra.occupancy = { coop: { 'e5|e6': 200 }, activity: { e6: 0 } };
  return m;
}

const KOZACHKOV_DESCRIPTION =
  'Scalar (d = 1, one hidden neuron) version of the neuron–astrocyte write/read circuit of Kozachkov et al. 2023 (PNAS 120:e2219150120, Eqs 6–11). ' +
  'Inputs: Token (key while writing, query while reading), Value, Read (r: 0 = write, 1 = read). Pre = φ(Token) (Hill, fast). ' +
  'While writing, the Hebbian weight Hebb integrates (1−r)·Pre·Value and the astrocyte memory Astro integrates (1−r)·Pre (presynaptic plasticity); ' +
  'Ca ≈ Astro·Pre is the fast astrocyte-process response. Out (SUM, fast) = w1·r·Hebb·Pre/Ca + w2·Value. ' +
  'Three tokens (keys 1, 3, 0.5; values 0.2, 1, 0.6) are written, then two queries of different amplitude are read: Out ≈ Σ v φ(k) / Σ φ(k) ≈ 0.70 for both ' +
  '(astrocytic normalization). Approximations: (1−r) is a Hill repression by Read (K = 0.01, n = 4); 1/Ca is a Hill repression with K = 10⁻³ ' +
  '(≈ K/Ca), compensated by w1 = 1000; r on the read term is a Hill activation by Read; the (1−r) factor on the Value term is omitted because Value = 0 ' +
  'while reading; Hebb and Astro decay slowly (α = 10⁻³, same rate, so their ratio is unaffected). ' +
  'Deviation: with a single feature neuron this shows write/read and astrocytic normalization, not query-selective attention, and the skip term (+ x) of Eq. 6 is omitted.';

export function kozachkov2023(): Motif {
  return build(
    [
      { label: 'Token', x: 80, y: 80, kind: 'input', signal: { type: 'steps', steps: [
        { t: 1, value: 1 }, { t: 3, value: 0 }, { t: 4, value: 3 }, { t: 6, value: 0 }, { t: 7, value: 0.5 }, { t: 9, value: 0 },
        { t: 12, value: 2 }, { t: 14, value: 0 }, { t: 16, value: 0.5 }, { t: 18, value: 0 },
      ] } },
      { label: 'Value', x: 80, y: 220, kind: 'input', signal: { type: 'steps', steps: [
        { t: 1, value: 0.2 }, { t: 4, value: 1 }, { t: 7, value: 0.6 }, { t: 10, value: 0 },
      ] } },
      { label: 'Read', x: 80, y: 360, kind: 'input', signal: { type: 'steps', steps: [{ t: 10.5, value: 1 }] } },
      { label: 'Pre', x: 250, y: 80, beta: 10, alpha: 10 },
      { label: 'Hebb', x: 420, y: 220, beta: 1, alpha: 1e-3 },
      { label: 'Astro', x: 250, y: 360, beta: 1, alpha: 1e-3 },
      { label: 'Ca', x: 420, y: 360, beta: 200, alpha: 200 },
      { label: 'Out', x: 590, y: 220, beta: 20, alpha: 20, logic: 'SUM', termWeights: [1000, 1, 1, 1] },
    ],
    [
      { from: 'Token', to: 'Pre', sign: 'act', K: 1, n: 2 },
      { from: 'Read', to: 'Hebb', sign: 'inh', K: 0.01, n: 4 },
      { from: 'Pre', to: 'Hebb', sign: 'act', kind: 'linear', K: 1 },
      { from: 'Value', to: 'Hebb', sign: 'act', kind: 'linear', K: 1 },
      { from: 'Read', to: 'Astro', sign: 'inh', K: 0.01, n: 4 },
      { from: 'Pre', to: 'Astro', sign: 'act', kind: 'linear', K: 1 },
      { from: 'Astro', to: 'Ca', sign: 'act', kind: 'linear', K: 1 },
      { from: 'Pre', to: 'Ca', sign: 'act', kind: 'linear', K: 1 },
      { from: 'Read', to: 'Out', sign: 'act', K: 0.01, n: 4, term: 1 },
      { from: 'Hebb', to: 'Out', sign: 'act', kind: 'linear', K: 1, term: 1 },
      { from: 'Pre', to: 'Out', sign: 'act', kind: 'linear', K: 1, term: 1 },
      { from: 'Ca', to: 'Out', sign: 'inh', K: 1e-3, n: 1, term: 1 },
      { from: 'Value', to: 'Out', sign: 'act', kind: 'linear', K: 1, term: 2 },
    ],
    { input: null, output: 'Out', tEnd: 20, nPoints: 2001 },
  );
}

const KOZACHKOV2_DESCRIPTION =
  'Two-feature-neuron (d = 2) version of the neuron–astrocyte write/read circuit of Kozachkov et al. 2023 (PNAS 120:e2219150120). ' +
  'Keys and queries are 2-component vectors (TokenA, TokenB); feature neuron Pre1 = φ(TokenA), Pre2 = φ(TokenB), φ(x) = x²/(1+x²). ' +
  'While writing (Read = 0) each feature j has its own Hebbian weight Hebbj += Prej·Value and astrocyte memory Astroj += Prej. ' +
  'Ca (SUM) = Astro1·Pre1 + Astro2·Pre2 is the astrocyte calcium for the current query. While reading, Out (SUM, gated by Read and by 1/Ca) = ' +
  '(Hebb1·Pre1 + Hebb2·Pre2)/(Astro1·Pre1 + Astro2·Pre2) = Σ v φ(k)·φ(q) / Σ φ(k)·φ(q), linear attention. ' +
  'Keys (3,0), (0,3), (1,1) store values 0.2, 1, 0.6. Queries: A-like (3,0) → 0.343, B-like (0,3) → 0.857, weak A-like (1,0) → 0.343 (normalization), ' +
  'mixed (1,1) → 0.600. Approximations as in the 1-neuron model (Hill switches for r and 1−r, 1/Ca ≈ K/(K+Ca) with K = 10⁻³ and w = 1000); ' +
  'Out is silent while writing (the Value pass-through and the skip term of Eq. 6 are omitted).';

export function kozachkov2023two(): Motif {
  const st = (pts: [number, number][]) => ({ type: 'steps' as const, steps: pts.map(([t, value]) => ({ t, value })) });
  return build(
    [
      { label: 'TokenA', x: 70, y: 60, kind: 'input', signal: st([[1, 3], [3, 0], [7, 1], [9, 0], [12, 3], [14, 0], [20, 1], [22, 0], [24, 1], [26, 0]]) },
      { label: 'TokenB', x: 70, y: 400, kind: 'input', signal: st([[4, 3], [6, 0], [7, 1], [9, 0], [16, 3], [18, 0], [24, 1], [26, 0]]) },
      { label: 'Value', x: 70, y: 175, kind: 'input', signal: st([[1, 0.2], [4, 1], [7, 0.6], [10, 0]]) },
      { label: 'Read', x: 70, y: 290, kind: 'input', signal: st([[10.5, 1]]) },
      { label: 'Pre1', x: 220, y: 60, beta: 10, alpha: 10 },
      { label: 'Pre2', x: 220, y: 400, beta: 10, alpha: 10 },
      { label: 'Hebb1', x: 390, y: 110, beta: 1, alpha: 1e-3 },
      { label: 'Hebb2', x: 390, y: 350, beta: 1, alpha: 1e-3 },
      { label: 'Astro1', x: 330, y: 200, beta: 1, alpha: 1e-3 },
      { label: 'Astro2', x: 330, y: 270, beta: 1, alpha: 1e-3 },
      { label: 'Ca', x: 480, y: 235, beta: 200, alpha: 200, logic: 'SUM', termWeights: [1, 1, 1, 1] },
      { label: 'Out', x: 620, y: 235, beta: 20, alpha: 20, logic: 'SUM', termWeights: [1000, 1000, 1, 1] },
    ],
    [
      { from: 'TokenA', to: 'Pre1', sign: 'act', K: 1, n: 2 },
      { from: 'TokenB', to: 'Pre2', sign: 'act', K: 1, n: 2 },
      { from: 'Read', to: 'Hebb1', sign: 'inh', K: 0.01, n: 4 },
      { from: 'Pre1', to: 'Hebb1', sign: 'act', kind: 'linear', K: 1 },
      { from: 'Value', to: 'Hebb1', sign: 'act', kind: 'linear', K: 1 },
      { from: 'Read', to: 'Hebb2', sign: 'inh', K: 0.01, n: 4 },
      { from: 'Pre2', to: 'Hebb2', sign: 'act', kind: 'linear', K: 1 },
      { from: 'Value', to: 'Hebb2', sign: 'act', kind: 'linear', K: 1 },
      { from: 'Read', to: 'Astro1', sign: 'inh', K: 0.01, n: 4 },
      { from: 'Pre1', to: 'Astro1', sign: 'act', kind: 'linear', K: 1 },
      { from: 'Read', to: 'Astro2', sign: 'inh', K: 0.01, n: 4 },
      { from: 'Pre2', to: 'Astro2', sign: 'act', kind: 'linear', K: 1 },
      { from: 'Astro1', to: 'Ca', sign: 'act', kind: 'linear', K: 1, term: 1 },
      { from: 'Pre1', to: 'Ca', sign: 'act', kind: 'linear', K: 1, term: 1 },
      { from: 'Astro2', to: 'Ca', sign: 'act', kind: 'linear', K: 1, term: 2 },
      { from: 'Pre2', to: 'Ca', sign: 'act', kind: 'linear', K: 1, term: 2 },
      { from: 'Read', to: 'Out', sign: 'act', K: 0.01, n: 4, term: 0 },
      { from: 'Ca', to: 'Out', sign: 'inh', K: 1e-3, n: 1, term: 0 },
      { from: 'Hebb1', to: 'Out', sign: 'act', kind: 'linear', K: 1, term: 1 },
      { from: 'Pre1', to: 'Out', sign: 'act', kind: 'linear', K: 1, term: 1 },
      { from: 'Hebb2', to: 'Out', sign: 'act', kind: 'linear', K: 1, term: 2 },
      { from: 'Pre2', to: 'Out', sign: 'act', kind: 'linear', K: 1, term: 2 },
    ],
    { input: null, output: 'Out', tEnd: 28, nPoints: 2801 },
  );
}

const ASTRO_SWITCH_DESCRIPTION =
  'Neuron–astrocyte memory switch (4 nodes), simplified from Kozachkov et al. 2023 (PNAS 120:e2219150120). ' +
  'Pre → Post, Pre → Astro and Astro ⊣ Post form an incoherent feed-forward loop; the neuromodulator NM ⊣ Astro is the write/read switch (the paper\'s r). ' +
  'Write (NM = 0): Astro adds up presynaptic activity and Post adapts (pulse, then decay). ' +
  'Read (NM = 1 from t = 12): Astro is frozen and Post ≈ 10·Pre/(2 + Astro) relays probes with a gain set by what was written ' +
  '(about 1 after writing vs 5 unwritten). Probes: Pre = 1 at t = 14–18 and 20–24, Pre = 2 at t = 26–30. ' +
  'Control: set NM to 0 throughout and the probes keep writing. Limits: probe strength is not normalized, and only total use is stored.';

export function astroSwitch(): Motif {
  const st = (pts: [number, number][]) => ({ type: 'steps' as const, steps: pts.map(([t, value]) => ({ t, value })) });
  return build(
    [
      { label: 'Pre', x: 100, y: 120, kind: 'input', signal: st([[1, 1], [5, 0], [7, 1], [11, 0], [14, 1], [18, 0], [20, 1], [24, 0], [26, 2], [30, 0]]) },
      { label: 'NM', x: 100, y: 320, kind: 'input', signal: st([[12, 1]]) },
      { label: 'Astro', x: 300, y: 320, beta: 1, alpha: 1e-3 },
      { label: 'Post', x: 480, y: 120, beta: 100, alpha: 20 },
    ],
    [
      { from: 'Pre', to: 'Post', sign: 'act', kind: 'linear', K: 1 },
      { from: 'Pre', to: 'Astro', sign: 'act', kind: 'linear', K: 1 },
      { from: 'Astro', to: 'Post', sign: 'inh', K: 2, n: 1 },
      { from: 'NM', to: 'Astro', sign: 'inh', K: 0.1, n: 4 },
    ],
    { input: null, output: 'Post', tEnd: 32, nPoints: 3201 },
  );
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
  {
    id: 'bessonnard2014',
    name: 'Bessonnard 2014 ICM model (Gata6/Nanog/Fgfr2/ERK)',
    description: BESSONNARD_DESCRIPTION,
    build: () => bessonnard2014(),
  },
  {
    id: 'thompson2022',
    name: 'Thompson 2022 NANOG/GATA6 co-binding (hours)',
    description: THOMPSON_DESCRIPTION,
    build: () => thompson2022(),
  },
  {
    id: 'kozachkov2023',
    name: 'Kozachkov 2023 neuron–astrocyte write/read',
    description: KOZACHKOV_DESCRIPTION,
    build: () => kozachkov2023(),
  },
  {
    id: 'kozachkov2023two',
    name: 'Kozachkov 2023 write/read, 2 feature neurons (attention)',
    description: KOZACHKOV2_DESCRIPTION,
    build: () => kozachkov2023two(),
  },
  {
    id: 'astroswitch',
    name: 'Neuron–astrocyte memory switch (4 nodes, write/read)',
    description: ASTRO_SWITCH_DESCRIPTION,
    build: () => astroSwitch(),
  },
];
