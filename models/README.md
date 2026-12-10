# Paper models

Motif files you can open with **Load JSON** in the app. Each one is also
available in the Presets menu under "Paper models", where its description is
shown.

## `bessonnard2014_icm.json`

Bessonnard et al. 2014, *Development* 141:3637, "Gata6, Nanog and Erk signaling
control cell fate in the inner cell mass through a tristable regulatory network".

- **What it is:** the exact single-cell model, Eqs S1–S4, with the wild-type
  values from Table S1.
- **Nodes and input:**
  - Nodes: Gata6, Nanog, Fgfr2, and ERK as a Goldbeter–Koshland switch.
  - The input I is the perceived Fgf4 concentration, Fp.
  - Gata6 and Nanog use SUM logic: two weighted synthesis terms multiplied by
    a mutual-repression gate.
- **Steady states:**

  | State | Fp range where it is stable |
  |---|---|
  | ICM-like | 0.0575–0.0663 |
  | Epi-like | below 0.103 |
  | PrE-like | above 0.053 |

  The model is therefore tristable for Fp ≈ 0.0575–0.0663. The paper's Fig. S3
  gives 0.057–0.066.
- **Default run:** at Fp = 0.062, starting from the paper's initial condition,
  the cell settles in the ICM state.
- **Seeing the ICM state:** a steady-state sweep follows only the Epi and PrE
  branches. To see ICM, run a Metrics sweep (final value) of the input level
  over 0.0575–0.066.
- **Not included:** Fgf4 secretion and cell–cell coupling (Eqs S5–S6).
- **Check:** this file was compared with an independent SciPy implementation.
  Trajectories agree to about 6e-8 relative error, and the fixed points match.

## `thompson2022_cobinding.json`

Thompson et al. 2022, *Nat Commun* 13:4257, "Extensive co-binding and rapid
redistribution of NANOG and GATA6 during emergence of divergent lineages".

- **What it is:** a phenomenological model. The paper has no equations. Time
  is in hours.
- **Input:** a doxycycline step at 0.5 h induces GATA6.
- **Epi CRE (OCCUPANCY):** controls NANOG and Sox2.
  - NANOG activates; GATA6 represses.
  - Competition ω = 0.3.
  - The GATA6 + NANOG co-bound state is poised, with activity 0.1.
- **PrE CRE (OCCUPANCY):** controls Pdgfra.
  - GATA6 activates.
  - NANOG is recruited only alongside GATA6 (ω = 200).
- **Behavior** (see the Occupancy plot):

  | Quantity | 0 h | 2 h | 8 h |
  |---|---|---|---|
  | GATA6 + NANOG co-bound at the Epi CRE | 0 | 0.72 | 0.05 |
  | NANOG bound at the Epi CRE | 0.96 | 0.76 | 0.05 |

  - Pdgfra rises to about 3.6.
  - NANOG is transiently co-bound at the PrE CRE: 0.84 at 1 h, 0.07 at 8 h.
- **Deviation from the paper:** GATA6 stays bound at the Epi CRE here. In the
  paper, GATA6 binding at Epi CREs is transient (to about 8 h).

## `kozachkov2023_write_read.json`

Kozachkov, Kastanenka & Krotov 2023, *PNAS* 120:e2219150120, "Building
transformers from neurons and astrocytes".

- **What it is:** a scalar version (one feature neuron) of the write/read
  circuit in the tripartite synapse, Eqs 6–11.
- **Inputs:** Token, Value, Read (r).
- **Nodes:**
  - Pre = φ(Token).
  - Hebb, the Hebbian weight, grows as (1 − r)·Pre·Value.
  - Astro, the astrocyte memory from presynaptic plasticity, grows as
    (1 − r)·Pre.
  - Ca ≈ Astro·Pre.
  - Out = r·Hebb·Pre/Ca + Value.
- **Behavior:**
  - **Write phase:** three tokens are written, and Out follows Value.
  - **Read phase:** Out ≈ Σ v φ(k) / Σ φ(k) ≈ 0.70. This holds for query
    amplitudes that differ by a factor of 4, which shows astrocytic
    normalization.
- **Approximations:**
  - Gates are steep Hill functions.
  - 1/Ca is approximated by K/(K + Ca).
- **Deviation from the paper:** with a single feature neuron, the model shows
  write/read and normalization but not query-selective attention. The skip
  term of Eq. 6 is omitted.
