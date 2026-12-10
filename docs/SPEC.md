# Network Motif Explorer — Specification

Lightweight single-page app (Vite + TypeScript, no backend, no UI framework).
Libraries: `uplot` (plots), `katex` (math). Everything runs in the browser.

## 1. Model

Up to **5 nodes** (species). Edges are directed regulations `from → to`, with a
`sign` (`act` = activation arrow, `inh` = inhibition bar) and a `kind`
(`hill` or `linear`). Self-loops are allowed (autoregulation). At most one edge
per ordered pair (from, to).

Each node `Y` has: `beta` (max production), `alpha` (degradation rate),
`basal` (leak production), `x0` (initial condition), `logic` (`AND` | `OR`).

### External input

`I(t)` is an external signal that regulates the designated **input node**
through an implicit edge (`model.input.edge`, same fields as a normal edge minus
from/to). The input edge participates in the input node's logic like any other
regulator. Default input node = first node; default output node = last node.
The **output node** is only a designation (highlighted in plots, used by the
dose-response sweep); it adds no variable.

Input signal shapes (`model.input.signal`), all with `level` ≥ 0:
- `constant`: I(t) = level  (**default**)
- `step`:     I(t) = 0 for t < tOn, level for t ≥ tOn
- `pulse`:    I(t) = level for tOn ≤ t < tOff, else 0
- `sine`:     I(t) = level · (1 + sin(2π t / period)) / 2   (stays ≥ 0)

### Regulation functions (per edge e with regulator concentration x ≥ 0)

Negative x is clamped to 0 before evaluating (prevents NaN for fractional n).

| kind   | sign | term | role |
|--------|------|------|------|
| hill   | act  | a_e(x) = xⁿ / (Kⁿ + xⁿ) | production factor |
| hill   | inh  | r_e(x) = Kⁿ / (Kⁿ + xⁿ) = 1/(1+(x/K)ⁿ) | production factor |
| linear | act  | l_e(x) = x / K | production factor (unbounded) |
| linear | inh  | mass-action removal: −k_e · x · Y | separate sink term, NOT in F |

### Node equation

```
dY/dt = basal_Y + beta_Y · F_Y − alpha_Y · Y − Σ_{linear inh e→Y} k_e · x_e · Y
```

Let A = set of activating production factors (hill act + linear act) into Y,
R = set of hill-inhibition factors into Y (input edge included if it targets Y).

- **AND**: F = Π_{A} a · Π_{R} r
- **OR**:  F = (1/|A|) · Σ_{A} a · Π_{R} r   if |A| > 0;  F = Π_{R} r if |A| = 0
- No production regulators at all (A and R empty): F = 1 (constitutive).

Parameter symbols (LaTeX): `\beta_{Y}`, `\alpha_{Y}`, `b_{Y}` (basal),
`K_{XY}`, `n_{XY}`, `k_{XY}` for edge X→Y; for the input edge use `I` as the
source label (e.g. `K_{IX}`). Node labels are user-editable short strings
(default X, Y, Z, W, V).

## 2. Numerics

- Integrator: Dormand–Prince RK5(4) (DOPRI5) with adaptive step, rtol 1e-6,
  atol 1e-9 (defaults, configurable), `hmax` = tEnd/50, and for `sine`
  input hmax ≤ period/20.
- Discontinuities: integrate piecewise, stopping exactly at `tOn` / `tOff`.
- Output on a uniform grid of `nPoints` (default 500) via dense output
  (DOPRI5 continuous extension) or by stepping exactly to grid points.
- Guardrails: max 200 000 steps; if the step size underflows or values become
  non-finite, stop and return `{ ok: false, error }` with partial data.
  Fallback for stiffness is NOT required in v1, but the error message should
  say "possibly stiff — try smaller n or larger rates".
- **Dose–response sweep**: for each input level on a log grid
  (default 1e-2 … 1e2, 40 points, constant input), run to steady state
  (stop when max |dY/dt| < 1e-8·(1+max|Y|) or t > tMax). Do a forward sweep
  (low→high, each run starting from the previous steady state) and a backward
  sweep (high→low) to reveal hysteresis/bistability. Return both curves for the
  output node (and all nodes).

## 3. Architecture / file ownership

```
src/model/types.ts      CONTRACT — owned by manager; do not change shape without asking
src/model/defaults.ts   math agent: factory fns, defaults, presets
src/math/*.ts           math agent: rhs builder, latex, solver, simulate, sweep, serialize
src/api.ts              math agent implements the API declared in types.ts (MathApi)
tests/*.test.ts         math agent: vitest unit tests
src/ui/*.ts, src/main.ts, index.html, src/styles.css   frontend agent
```

The UI imports math only through `src/api.ts`.

## 4. UI

Layout (desktop, ≥ 1200 px): left = **Motif editor** (SVG canvas + palette);
right = **Analysis** (equations, parameter sliders, time-course plot,
dose–response plot). Analysis panel is empty/disabled until **Finalize**.

Editor:
- Palette with draggable chips: **Node**, **Activation →**, **Inhibition ⊣**.
- Drag Node chip onto canvas → creates node (max 5; chip disabled at 5).
- Drag Activation/Inhibition chip onto a node = source, then drag to the target
  node (rubber-band line follows cursor) — or select the edge tool and drag
  node→node. Dropping on the same node makes a self-loop (rendered as a loop).
- Edges render as arrowhead (act) or flat bar (inh). Curved when a reverse edge
  exists so both are visible.
- Nodes draggable to reposition. Click to select; Delete/Backspace removes node
  or edge. Double-click a node to rename. Click an edge to toggle sign/kind in
  a small inspector.
- Input marker (I → node) and output marker on nodes; selectors in a toolbar
  to reassign input/output to any node.
- Presets dropdown, Save JSON, Load JSON, Clear.
- **Finalize** builds the model and opens analysis. Editing the topology after
  finalizing marks analysis stale ("Re-finalize" button); parameter values are
  preserved for edges/nodes that still exist.

Analysis:
- Equations rendered with KaTeX, toggle "symbolic / with numbers". The numeric
  form updates live when sliders move.
- Parameter panel grouped by node and edge: slider + numeric input per
  parameter (log-scale sliders for K, β, α, k, level; linear for n 1–8 and x0).
  Per-node AND/OR toggle, per-edge kind toggle (hill/linear).
- Input panel: signal type (constant default), level, tOn, tOff, period;
  input node + output node selectors.
- Simulation settings: tEnd, nPoints.
- Time-course plot (uPlot): all nodes + I(t) (dashed), output node emphasized,
  legend toggles series. Re-simulates on every input change, throttled with
  requestAnimationFrame.
- Dose-response plot: output steady state vs input level (log x), forward and
  backward curves; computed on button press (or debounced live if fast).
- Export: CSV of time course, PNG of each plot.

## 5. Presets (math agent defines, frontend lists)

- Simple regulation (X → Y)
- Negative autoregulation (X → Y, Y ⊣ Y)
- Positive autoregulation (X → Y, Y → Y, n=4)
- Coherent FFL type 1, AND (X→Y, X→Z, Y→Z, Z AND) — sign-sensitive delay
- Incoherent FFL type 1 (X→Y, X→Z, Y⊣Z) — pulse generator
- Repressilator (3 nodes, cyclic ⊣, n=3) — oscillator
- Toggle switch (X ⊣ Y, Y ⊣ X, n=2) — bistable

## 6. v2 changes

### 6.1 Up to 10 nodes
`MAX_NODES = 10`. Default labels in order: X, Y, Z, W, V, A, B, C, D, E
(next free; "I" stays reserved). A 10-color colorblind-aware palette whose first
5 colors are the current Okabe–Ito ones. Editor, equations, parameter panel
(collapsible groups per node/edge) and plots must stay usable at 10 nodes and
dense edge sets.

### 6.2 Generalized parameter sweep (replaces the input-only dose–response panel)
Any applicable parameter (`api.listParams`) can be swept. Default parameter is
the input level when an input exists, otherwise the first node's β.

**Range defaults** (editable min/max/points, log/linear toggle):
- log-scale params (β, α, K, k, level, period): 0.1× – 10× the current value;
  if the current value is 0 (e.g. basal), use slider bounds 1e-3 – 1e1 (log).
- n: linear 1 – 6 (clamped to the hard range (0, 20]).
- x0, tOn, tOff: linear 0 – max(2·value, 10), within [0, tEnd] for times.
- basal: log 1e-3 – max(10·value, 1).
Every swept value must lie in [hardMin, hardMax] (the validation limits);
paramSweep returns ok:false with a readable message otherwise.

**Modes** (user-selectable):
1. `steady` — steady state vs parameter, constant input at `signal.level`,
   forward (ascending) and backward (descending) continuation exactly like the
   existing sweep, same per-component relative convergence test, step budget
   per point, `converged` flags. Only for `steadyApplicable` params.
2. `metrics` — for each value run the normal time course (current signal type
   and sim settings) and compute per node: final, peak, tPeak, trough, t50,
   overshoot (definitions in types.ts `NodeMetrics`). `tRef` = tOn for
   step/pulse, else 0. Metric values come from the uniform output grid
   (t50 linearly interpolated between grid points).
3. `overlay` — full time courses for 2–12 values (default 6), overlaid.

Each sweep point works on a deep copy of the motif with the parameter set; the
user's motif is never mutated. Failures at one point (`ok:false` from
simulate) give NaN entries for that point and a summary error/warning string,
not a failed sweep, unless every point fails.

**UI**: the bottom-right "Parameter sweep" panel has a parameter dropdown
(grouped, showing current value), a mode switch (Steady state / Metrics /
Overlay), min/max/points, log/linear, Run, and an optional auto re-run when
fast. Every parameter slider gets a small sweep button that selects that
parameter in the panel and scrolls to it.
- Steady: forward solid / backward dashed vs parameter for the output node
  (optionally all nodes); hysteresis note; unconverged-point note.
- Metrics: metric dropdown (final, peak, t50, …) and node choice (output or all),
  plotted vs parameter.
- Overlay: one curve per value for the chosen node (output default), a
  sequential color ramp with a legend showing the values; current parameter
  value highlighted if within range.
- Log/linear y-axis toggle; CSV (`api.paramSweepToCSV`) and PNG export.

## 7. v3: richer node/edge semantics (paper models)

Motivation: exact Bessonnard et al. 2014 (Development 141:3637) ICM model;
shared enhancer occupancy (Thompson et al. 2022, Nat Commun 13:4257);
neuron–astrocyte write/read (Kozachkov et al. 2023, PNAS 120:e2219150120).
Motif.version becomes 2; version-1 files load with defaults for every new field
(kind 'species', term 1, termWeights [1,1,1,1], empty occupancy, default signal
fields). All existing behavior and tests must be unchanged for v1 motifs.

### 7.1 Node kinds
- `species` (default): ODE as in §1.
- `input`: value = signal(t) from `node.signal` (all signal types). Not
  integrated, no incoming edges (validation error), may have any outgoing
  edges (any sign/kind/term). Counts toward the 10-node limit. Plotted dashed.
  In steady-state sweeps its signal is held constant at its "steady value":
  `level` for constant/step/pulse/sine, the time average duty·level +
  (1−duty)·low for `square`, last step's value for `steps`. The legacy I(t)
  uses the same rule.
  The legacy implicit input I(t) (`motif.input`) keeps working unchanged.
- `switch` (Goldbeter–Koshland covalent modification, activity fraction 0..1):
  `dY/dt = b + β·F·(1−Y)/(Ka+1−Y) − vi·Y/(Ki+Y) − α·Y` with F from the node's
  logic. Defaults Ka = Ki = 0.1, vi = 1, α = 0, x0 = 0. Clamp (1−Y) and Y to
  [0,1] inside the rate terms for robustness.

### 7.2 New logic
- `SUM`: `F = (Σ_{g=1..4} w_g · Π_{e: term=g} f_e) · Π_{e: term=0} f_e`.
  Empty groups contribute 0; if no edge has term ≥ 1 the sum is 1. f_e are the
  usual per-edge factors (Hill act/inh, linear act). Linear-inhibition edges
  remain mass-action sinks regardless of term.
- `OCCUPANCY`: shared binding site (see types.ts `OccupancyParams`). Each
  regulator e (Hill or linear edges; for linear use n = 1) binds with weight
  (x_e/K_e)^{n_e}; pairwise cooperativity ω (coop, default 1; ω < 1 =
  competition/eviction, ω > 1 = recruitment). Default activity of a state:
  1 if it contains ≥ 1 activator and no inhibitor; 0 otherwise. The empty site
  defaults to 0 if the node has any activating regulator, else 1 (a
  repressor-only site acts like a constitutive promoter; no regulators → F = 1).
  F = Σ a_s w_s / Σ w_s. Validation: ≤ 4 regulators, activities in [0,1],
  ω in [1e-6, 1e6]. Linear-inhibition sinks still apply separately.
  SimResult.occupancy gives each state's fraction w_s/Σw on the grid.

### 7.3 New signal types
- `square`: `low` before tOn; from tOn, period `period`, high (`level`) for the
  first `duty`·period of each cycle, `low` otherwise. Breakpoints at every edge
  (handle many breakpoints efficiently; validation: tEnd/period ≤ 5000).
- `steps`: piecewise constant from a list of (t, value); breakpoints at each t.
All breakpoints of all input signals (legacy I and every input node) are hit
exactly by the integrator.

### 7.4 UI
- Node inspector: kind (Species / Input / Switch); for Input: signal editor
  (same as the input panel, including square duty/low and a small table editor
  for steps). Input nodes drawn as rounded squares; switch nodes with a double
  ring. Incoming edges to input nodes are refused in the editor.
- Logic selector per node: AND / OR / SUM / OCCUPANCY.
  - SUM: each incoming edge shows a term selector (gate, 1–4) and the node card
    shows sliders for w1..w4 (only for used groups).
  - OCCUPANCY: node card lists ω per regulator pair and activity per state
    (labels like "∅", "NANOG", "GATA6 + NANOG"), using api.occupancyStates /
    occupancyPairs.
- Equations: render EquationLatex.defs lines under the node's equation.
- Time course: input nodes dashed. New "Occupancy" plot (below the time course,
  shown when any OCCUPANCY node exists): node selector, one line per state
  fraction (0..1).
- Parameter sweep: all new parameters available via listParams (sweep buttons
  included).

### 7.5 Paper models (JSON in `models/`, also offered as presets)
1. `bessonnard2014_icm.json` — exact single-cell model (Eqs S1–S4, Table S1
   wild type), Fp = legacy input I (constant), nodes Gata6, Nanog, Fgfr2, ERK
   (switch). x0: G = N = 0, FR = 2.8, ERK = 0.25. Must reproduce tristability
   (ICM, Epi, PrE steady states) over an intermediate Fp range (Fig. S3).
2. `thompson2022_cobinding.json` — Dox-induced GATA6 (legacy input step)
   driving GATA6; NANOG gene with an OCCUPANCY Epi CRE (NANOG act, GATA6 inh,
   ω < 1, co-bound state poised/low activity); Epi target (e.g. Sox2) on the
   same CRE logic; PrE target (e.g. Pdgfra) with an OCCUPANCY PrE CRE (GATA6
   act, NANOG, ω > 1 so evicted NANOG is recruited). Hours as time unit.
   Expected: transient co-bound state at the Epi CRE, then NANOG eviction and
   Epi repression; PrE activation; transient NANOG co-occupancy at the PrE CRE.
3. `kozachkov2023_write_read.json` — 8 nodes: inputs Token (key during write,
   query during read; `steps`), Value (`steps`), Read (r: 0 = write, 1 = read;
   `steps` or `square`); Pre (hidden neuron h = φ(token), Hill), Hebb weight H
   (dH/dt ∝ (1−r)·Pre·Value), Astro memory G (dG/dt ∝ (1−r)·Pre, presynaptic
   plasticity), Ca (astrocyte process p ∝ G·Pre, fast), Out (SUM:
   r·H·Pre/Ca + (1−r)·Value, fast). Expected: H, G grow only while writing;
   while reading, Out ≈ Σ v_t φ(k_t) / Σ φ(k_t), largely independent of the
   query amplitude (astrocytic normalization).

Numeric LaTeX shows up to 4 significant figures with trailing zeros trimmed.

## 8. v4: 12 nodes and the 2-feature-neuron Kozachkov model

- `MAX_NODES = 12`; labels continue F, G. Colour slots 11–12 are Tol olive
  `#999933` and Tol purple `#AA4499`, drawn short-dashed `[5, 2]` in plots.
- `models/kozachkov2023_attention_2neuron.json` (preset `kozachkov2023two`), 12 nodes:
  - inputs TokenA, TokenB (2-component key/query), Value, Read;
  - Pre1 = φ(TokenA), Pre2 = φ(TokenB);
  - Hebb1, Hebb2, Astro1, Astro2;
  - Ca (SUM) = Astro1·Pre1 + Astro2·Pre2;
  - Out (SUM, gated by Read and 1/Ca) = (Hebb1·Pre1 + Hebb2·Pre2)/Ca.
- Keys (3,0), (0,3), (1,1) store 0.2, 1, 0.6. Reads:

  | Query | Out |
  |---|---|
  | (3,0) | 0.343 |
  | (0,3) | 0.857 |
  | (1,0) | 0.343 |
  | (1,1) | 0.600 |

- Out is silent while writing.
