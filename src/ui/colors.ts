// Colorblind-friendly node palette (Okabe–Ito), shared by editor and plots.
import type { Motif, NodeId } from '../model/types';

// First 5: Okabe–Ito (unchanged from v1). Next 5: Okabe–Ito sky blue, Tol wine, near-black,
// brown, Tol indigo. Checked with CIEDE2000 on white: min pairwise ΔE ≈ 22 (normal vision) and
// ≥ 10.9 under simulated protan/deutan/tritan (Machado 2009, severity 1).
// Slots 6–10 are additionally drawn dash-dot, and slots 11–12 (Tol olive, Tol purple) short-dashed, in plots (see nodeDash).
export const NODE_COLORS = [
  '#0072B2',
  '#D55E00',
  '#009E73',
  '#CC79A7',
  '#E69F00',
  '#56B4E9',
  '#882255',
  '#1A1A1A',
  '#6F4E37',
  '#332288',
  '#999933',
  '#AA4499',
];
/** Input marker color in the editor. */
export const INPUT_COLOR = '#555555';
/** I(t) in plots: light gray + dotted, so it is not confused with the near-black/brown node colors. */
export const PLOT_INPUT_COLOR = '#9A9A9A';
export const PLOT_INPUT_DASH = [2, 3];

/** Dash pattern for color slots 6–10 (same pattern for every one of them). */
export const SLOT_DASH = [8, 3, 2, 3];
/** Dash pattern for color slots 11–12 (Tol olive and purple). */
export const SLOT_DASH_2 = [5, 2];
/** Pattern used for the "backward" steady-state curve: dashed for solid nodes, dotted for dash-dot nodes. */
export function backwardDash(base: number[] | undefined): number[] {
  return base ? [2, 3] : [7, 5];
}

// Stable color slots: a node keeps its color while it exists, even if others are deleted.
const slots = new Map<NodeId, number>();

export function syncColorSlots(motif: Motif): void {
  const ids = new Set(motif.nodes.map((n) => n.id));
  for (const id of [...slots.keys()]) if (!ids.has(id)) slots.delete(id);
  for (const n of motif.nodes) {
    if (slots.has(n.id)) continue;
    const used = new Set(slots.values());
    let k = 0;
    while (used.has(k) && k < NODE_COLORS.length) k++;
    slots.set(n.id, k % NODE_COLORS.length);
  }
}

export function resetColorSlots(): void {
  slots.clear();
}

/** Long dashes for input-kind nodes (any slot; their color still identifies them). */
export const INPUT_NODE_DASH = [10, 4];

/** Line style of a node in plots: input nodes long-dashed; other nodes solid for the first
 *  5 color slots and dash-dot (SLOT_DASH) for slots 6–10. */
export function nodeDash(motif: Motif, id: NodeId): number[] | undefined {
  if (motif.nodes.find((n) => n.id === id)?.kind === 'input') return INPUT_NODE_DASH;
  if (!slots.has(id)) syncColorSlots(motif);
  const k = slots.get(id);
  return k === undefined || k < 5 ? undefined : k >= 10 ? SLOT_DASH_2 : SLOT_DASH;
}

export function nodeColor(motif: Motif, id: NodeId): string {
  if (!slots.has(id)) syncColorSlots(motif);
  const k = slots.get(id);
  if (k === undefined) return '#888';
  return NODE_COLORS[k];
}

/** Sequential ramp (viridis-like, truncated before yellow for contrast on white). f in [0,1]. */
const RAMP = ['#440154', '#3b528b', '#21918c', '#2fa86b', '#7ab532', '#b8a300'];
export function rampColor(f: number): string {
  const x = Math.min(1, Math.max(0, f)) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(x));
  const u = x - i;
  const a = hex(RAMP[i]);
  const b = hex(RAMP[i + 1]);
  const c = a.map((v, k) => Math.round(v + (b[k] - v) * u));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
function hex(s: string): number[] {
  return [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
}
