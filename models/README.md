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

## `kozachkov2023_attention_2neuron.json`

The same paper, with two feature neurons, so a query selects which memories it
retrieves. It has 12 nodes.

- **Inputs:**
  - TokenA and TokenB: the two components of the key while writing, and of the
    query while reading.
  - Value.
  - Read: 0 = write, 1 = read.
- **Feature neurons:** Pre1 = φ(TokenA) and Pre2 = φ(TokenB), with
  φ(x) = x²/(1+x²).
- **Memory:** each feature j has its own Hebbian weight Hebbj and astrocyte
  memory Astroj.
- **Read-out:**
  - Ca = Astro1·Pre1 + Astro2·Pre2.
  - Out = (Hebb1·Pre1 + Hebb2·Pre2)/Ca = Σ v φ(k)·φ(q) / Σ φ(k)·φ(q), which is
    linear attention.
- **Behavior:** keys (3,0), (0,3) and (1,1) store the values 0.2, 1 and 0.6.

  | Query | Out | Meaning |
  |---|---|---|
  | (3,0) | 0.343 | Recalls mostly the A-like key's value |
  | (0,3) | 0.857 | Recalls mostly the B-like key's value |
  | (1,0) | 0.343 | Same as (3,0): the astrocyte normalizes query strength |
  | (1,1) | 0.600 | An equal blend |

- **Approximations:** the same as the 1-neuron model.
- **Deviations from the paper:**
  - Out is silent while writing; the Value pass-through is omitted.
  - The skip term of Eq. 6 is omitted.

## `astrocyte_memory_switch.json`

A 4-node neuron–astrocyte memory switch, simplified from Kozachkov et al. 2023.
It is listed with the classic motifs in the Presets menu.

- **Nodes:**
  - Pre (input): presynaptic rate.
  - NM (input): neuromodulator, 0 = write and 1 = read.
  - Astro: astrocyte memory, β = 1, α = 0.001.
  - Post: output, β = 100, α = 20.
- **Edges:**
  - Pre → Post, Pre → Astro and Astro ⊣ Post (K = 2, n = 1) form an IFFL.
  - NM ⊣ Astro (K = 0.1, n = 4) is the write/read switch.
- **Equations:**
  - dAstro/dt = Pre·0.1⁴/(0.1⁴+NM⁴) − 0.001·Astro.
  - dPost/dt = 100·Pre·2/(2+Astro) − 20·Post, so Post ≈ 10·Pre/(2+Astro).
- **Behavior (simulated):**
  - **Write burst 1:** Post peaks at 4.56, then falls to 1.69 as Astro reaches 3.99.
  - **Write burst 2:** Post peaks at 1.61, then falls to 1.01 as Astro reaches 7.96.
  - **Read probes:** Pre = 1 gives Post ≈ 1.00–1.01 and stays flat. Pre = 2 gives Post ≈ 2.03.
  - **Astro while reading:** falls from 7.95 to 7.81 between t = 12 and 30.
- **Control:** with NM = 0 throughout, the probes keep writing:
  - probe 1: 0.98 → 0.72;
  - probe 2: 0.71 → 0.56;
  - probe 3: 1.09 → 0.78.
- **Limits:**
  - Probe strength is not normalized.
  - Only total synaptic use is stored.
