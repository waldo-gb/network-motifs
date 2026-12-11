# Network Motif Explorer

A lightweight, in-browser tool for exploring small gene-regulatory network motifs
(up to 12 nodes). Draw a motif with activation arrows and inhibition bars, press
**Finalize**, and the app generates the differential equations, simulates them,
and lets you tune every parameter with sliders while the plots and equations
update live, in the spirit of Berkeley Madonna or COPASI, scoped to motifs.

Everything runs client-side (Vite + TypeScript, no backend, no UI framework).

## Quick start

Requires Node.js 20.19+ or 22.12+ (for Vite 8).

```bash
npm install
npm run dev        # open http://localhost:5173
```

Other scripts:

```bash
npm test           # unit tests (vitest)
npm run build      # typecheck + production build into dist/
```

## Features

- **Motif editor**
  - Drag the **Node** chip onto the canvas (up to 12 nodes).
  - Drop an **Activation →** or **Inhibition ⊣** chip on the source node, then
    click the target. Click the source again for a self-loop (autoregulation).
  - Or click a chip to arm it, then drag from node to node.
  - Drag nodes to move them, double-click to rename, and press Delete to remove.
  - Click an edge to flip its sign or switch between Hill and linear.
  - Choose any node as the **input** (driven by the external signal I(t)) and
    any node as the **output**.
- **Generated equations** rendered with KaTeX, shown either symbolically or
  with the current numbers substituted.
- **Live parameters**: a slider and number box for every parameter, an AND/OR
  logic toggle per node, and a Hill/linear toggle per edge.
- **Input signals**: constant (default), step, pulse, or sine.
- **Time-course plot** of every species plus I(t), re-simulated on every change.
- **Parameter sweep** of any parameter: pick it from a dropdown, or press the
  sweep button next to its slider. The range defaults to around the current
  value and can be edited, on a log or linear scale. Three modes:
  - **Steady state:** the steady state is computed as the parameter is swept up
    and then back down. Where the two curves differ, the motif is bistable
    (hysteresis).
  - **Metrics:** for each value, the final value, peak, time of peak, trough,
    response time t50 and overshoot of the time course. For pulse inputs, t50
    and overshoot are measured against the value at the end of the pulse.
  - **Overlay:** several time courses drawn together in a colour ramp, with the
    current value as a reference curve.
- **Node types**:
  - **species**: an ordinary ODE variable.
  - **input**: an extra external signal, drawn as a rounded square.
  - **switch**: a Goldbeter–Koshland covalent-modification switch that keeps
    its value between 0 and 1.
- **Logic per node**:
  - AND and OR.
  - **SUM**: weighted terms that are added together, each term a product of
    regulators, with gate regulators multiplying the whole sum.
  - **OCCUPANCY**: a shared binding site. Each regulator binds with its own K
    and n, a cooperativity ω applies when two are bound together, and each
    bound state has its own activity. An Occupancy plot shows each state's
    fraction over time.
- **Input signals**: constant, step, pulse, sine, square wave, or a sequence of
  steps.
- **Colour-blind-friendly palette**: ten colours, and nodes 6–10 are drawn with
  dash-dot lines.
- **Paper models** in [`models/`](models/README.md), also in the Presets menu:
  - Bessonnard 2014: exact ICM tristability model.
  - Thompson 2022: NANOG/GATA6 co-binding.
  - Kozachkov 2023: neuron–astrocyte write/read, with 1 feature neuron (normalization) and 2 feature neurons (query-selective attention, 12 nodes).
  - A 4-node neuron–astrocyte memory switch: an incoherent feed-forward loop whose
    astrocyte memory is gated by a neuromodulator (write, then read out as synaptic gain).
- **Presets**:
  - simple regulation
  - negative and positive autoregulation
  - coherent FFL type 1 (AND)
  - incoherent FFL type 1
  - repressilator
  - toggle switch
- **Import/export**: save and load motifs as JSON; export CSV (time course and
  sweeps) and PNG (both plots).

## Model

For each node Y:

$$
\frac{dY}{dt} = b_Y + \beta_Y\, F_Y - \alpha_Y\, Y - \sum_{\text{linear } X \dashv Y} k_{XY}\, X\, Y
$$

Each regulator X of Y contributes a factor (negative x is clamped to 0):

| Edge | Term |
|---|---|
| Hill activation | $X^{n}/(K^{n}+X^{n})$ |
| Hill inhibition | $K^{n}/(K^{n}+X^{n})$ |
| Linear activation | $X/K$ |
| Linear inhibition | mass-action removal $-k\,X\,Y$ (not part of $F$) |

These factors combine according to the node's logic:
- **AND:** $F$ is the product of all factors.
- **OR:** $F$ is the mean of the activating factors times the product of the
  Hill inhibition factors.
- A node with no regulators has $F = 1$.

The input signal I(t) acts on the input node through its own edge, exactly like
any other regulator.

**Numerics**:
- Adaptive Dormand–Prince RK5(4) (DOPRI5) with dense output; integration stops
  exactly at step and pulse switching times.
- Steady-state sweeps use forward and backward continuation with a relative
  convergence test per species. Runaway points are shown as gaps.
- The solver was checked against an independent SciPy implementation
  (`solve_ivp`, Radau). Maximum relative error was about 4e-7 across all presets
  and randomized motifs.

The full specification is in [docs/SPEC.md](docs/SPEC.md).

## Project layout

```
src/model/types.ts     data model and the MathApi contract between math and UI
src/model/defaults.ts  default parameters and presets
src/math/              regulation terms, RHS compiler, DOPRI5 solver,
                       simulation, sweep, LaTeX, JSON/CSV I/O, validation
src/api.ts             the MathApi implementation the UI calls
src/ui/                editor (SVG), palette, inspector, toolbar,
                       parameter controls, equations, plots, export
tests/                 vitest unit tests
docs/SPEC.md           specification
docs/AGENT_LOG.md      log of how the app was built by a team of Claude agents
```

## How it was built

The app was built by a team of Claude agents:
- a manager that wrote the spec and contract;
- a math agent;
- a frontend agent;
- an independent reviewer that audited the code and cross-checked the math
  against SciPy.

The full exchange, including every design decision put to the user, is in
[docs/AGENT_LOG.md](docs/AGENT_LOG.md).

## License

[MIT](LICENSE)
