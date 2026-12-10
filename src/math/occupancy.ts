// Shared binding-site (thermodynamic) model helpers for logic 'OCCUPANCY' (SPEC §7.2).
import type { EdgeParams, Motif, MotifNode } from '../model/types';

export const MAX_OCC_REGULATORS = 4;

export interface OccRegulator {
  key: string; // edge id, or 'input' for the implicit input edge
  label: string; // source node label ('I' for the input)
  fromId: string | null; // source node id (null for the input)
  edge: EdgeParams;
}

export interface OccState {
  key: string; // sorted regulator keys joined by '+', '' = empty
  mask: number; // bit i = regulators[i] bound
  regulators: string[];
  label: string; // "∅", "NANOG", "GATA6 + NANOG"
  defaultActivity: number;
}

/** Production regulators of a node in occupancy order (sorted by key). Linear-inhibition sinks are excluded. */
export function occRegulators(motif: Motif, node: MotifNode): OccRegulator[] {
  const label = (id: string) => motif.nodes.find((n) => n.id === id)?.label ?? id;
  const regs: OccRegulator[] = [];
  const isSink = (e: EdgeParams) => e.kind === 'linear' && e.sign === 'inh';
  for (const e of motif.edges)
    if (e.to === node.id && !isSink(e)) regs.push({ key: e.id, label: label(e.from), fromId: e.from, edge: e });
  if (motif.input?.nodeId === node.id && !isSink(motif.input.edge))
    regs.push({ key: 'input', label: 'I', fromId: null, edge: motif.input.edge });
  regs.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return regs;
}

const popcount = (m: number) => {
  let c = 0;
  for (; m; m &= m - 1) c++;
  return c;
};

/** Default activity (SPEC §7.2): a bound state is 1 if it has ≥ 1 activator and no inhibitor, else 0;
 *  the empty site is 1 when the node has no activating regulator (so F = 1 with no regulators), else 0. */
export function defaultActivity(regs: OccRegulator[], mask: number): number {
  if (mask === 0) return regs.some((r) => r.edge.sign === 'act') ? 0 : 1;
  let act = false;
  for (let i = 0; i < regs.length; i++)
    if (mask & (1 << i)) {
      if (regs[i].edge.sign === 'inh') return 0;
      act = true;
    }
  return act ? 1 : 0;
}

/** All 2^k binding states, '' first, then by size and key. Empty if more than 4 regulators. */
export function occStates(regs: OccRegulator[]): OccState[] {
  if (regs.length > MAX_OCC_REGULATORS) return [];
  const out: OccState[] = [];
  for (let mask = 0; mask < 1 << regs.length; mask++) {
    const members = regs.filter((_, i) => mask & (1 << i));
    out.push({
      key: members.map((r) => r.key).join('+'),
      mask,
      regulators: members.map((r) => r.key),
      label: members.length ? members.map((r) => r.label).sort().join(' + ') : '∅',
      defaultActivity: defaultActivity(regs, mask),
    });
  }
  out.sort((a, b) => popcount(a.mask) - popcount(b.mask) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return out;
}

/** Pair key "a|b" with a < b. */
export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** All regulator pairs of a node. */
export function occPairs(regs: OccRegulator[]): { key: string; label: string; i: number; j: number }[] {
  const out: { key: string; label: string; i: number; j: number }[] = [];
  for (let i = 0; i < regs.length; i++)
    for (let j = i + 1; j < regs.length; j++)
      out.push({ key: pairKey(regs[i].key, regs[j].key), label: [regs[i].label, regs[j].label].sort().join(' – '), i, j });
  return out;
}

/** Activity of a state: explicit value from node.occupancy.activity, else the default. */
export function stateActivity(node: MotifNode, st: OccState): number {
  const a = node.occupancy?.activity?.[st.key];
  return typeof a === 'number' ? a : st.defaultActivity;
}

/** Cooperativity of a pair (missing = 1). */
export function pairCoop(node: MotifNode, key: string): number {
  const w = node.occupancy?.coop?.[key];
  return typeof w === 'number' ? w : 1;
}

/** Σ log ω over all pairs contained in each state (constant part of the log-weight). */
export function stateLogCoop(node: MotifNode, regs: OccRegulator[], st: OccState): number {
  let c = 0;
  for (const p of occPairs(regs)) if (st.mask & (1 << p.i) && st.mask & (1 << p.j)) c += Math.log(pairCoop(node, p.key));
  return c;
}

/**
 * Fractions w_s/Σw for regulator values x (same order as regs). Uses log-weights
 * (no overflow). Writes into `out` (length = states.length) and returns F = Σ a_s w_s / Σ w_s.
 */
export function occFractions(
  regs: OccRegulator[],
  states: OccState[],
  logCoop: ArrayLike<number>,
  activity: ArrayLike<number>,
  x: ArrayLike<number>,
  out: Float64Array,
): number {
  let m = -Infinity;
  for (let s = 0; s < states.length; s++) {
    let lw = logCoop[s];
    for (let i = 0; i < regs.length; i++)
      if (states[s].mask & (1 << i)) {
        const e = regs[i].edge;
        const xi = x[i] > 0 ? x[i] : 0;
        lw += (e.kind === 'linear' ? 1 : e.n) * Math.log(xi / e.K);
      }
    out[s] = lw;
    if (lw > m) m = lw;
  }
  let den = 0, num = 0;
  for (let s = 0; s < states.length; s++) {
    const w = Math.exp(out[s] - m);
    out[s] = w;
    den += w;
    num += activity[s] * w;
  }
  for (let s = 0; s < states.length; s++) out[s] /= den;
  return num / den;
}
