// Colorblind-friendly node palette (Okabe–Ito), shared by editor and plots.
import type { Motif, NodeId } from '../model/types';

export const NODE_COLORS = ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00'];
export const INPUT_COLOR = '#555555';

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

export function nodeColor(motif: Motif, id: NodeId): string {
  if (!slots.has(id)) syncColorSlots(motif);
  const k = slots.get(id);
  if (k === undefined) return '#888';
  return NODE_COLORS[k];
}
