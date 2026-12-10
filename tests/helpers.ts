import type { EdgeParams, Motif, MotifEdge, MotifNode } from '../src/model/types';
import { createEmptyMotif, defaultNodeExtras } from '../src/model/defaults';

export function node(id: string, label: string, p: Partial<MotifNode> = {}): MotifNode {
  return { id, label, x: 0, y: 0, beta: 1, alpha: 1, basal: 0, x0: 0, logic: 'AND', ...defaultNodeExtras(), ...p };
}
export function edge(id: string, from: string, to: string, p: Partial<EdgeParams> = {}): MotifEdge {
  return { id, from, to, sign: 'act', kind: 'hill', K: 1, n: 2, k: 1, term: 1, ...p };
}
export function motif(nodes: MotifNode[], edges: MotifEdge[] = [], p: Partial<Motif> = {}): Motif {
  const m = createEmptyMotif();
  m.nodes = nodes;
  m.edges = edges;
  m.outputNodeId = nodes.length ? nodes[nodes.length - 1].id : null;
  return { ...m, ...p };
}
/** First time at which y crosses `level` (linear interpolation). */
export function crossing(t: number[], y: number[], level: number): number {
  for (let j = 1; j < t.length; j++) {
    if ((y[j - 1] - level) * (y[j] - level) <= 0 && y[j] !== y[j - 1]) {
      return t[j - 1] + ((level - y[j - 1]) / (y[j] - y[j - 1])) * (t[j] - t[j - 1]);
    }
  }
  return NaN;
}
