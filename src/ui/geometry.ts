// Pure geometry for the motif canvas (edge paths, endpoints, self-loops).

export const NODE_R = 24;
/** Distance from node center at which an edge path ends, per sign (marker extends past it). */
export const END_PAD = { act: 10, inh: 5 } as const;

export interface Pt {
  x: number;
  y: number;
}

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Pt, k: number): Pt => ({ x: a.x * k, y: a.y * k });
const len = (a: Pt): number => Math.hypot(a.x, a.y);
const unit = (a: Pt): Pt => {
  const l = len(a);
  return l < 1e-9 ? { x: 1, y: 0 } : mul(a, 1 / l);
};
const f = (v: number): string => v.toFixed(1);

/** Path between two distinct nodes; curved (quadratic) when `curved`. */
export function edgePath(a: Pt, b: Pt, endDist: number, curved: boolean): string {
  const d = sub(b, a);
  const dist = len(d);
  if (!curved) {
    const u = unit(d);
    const p0 = add(a, mul(u, NODE_R));
    const p1 = sub(b, mul(u, Math.min(endDist, Math.max(0, dist - NODE_R))));
    return `M${f(p0.x)},${f(p0.y)} L${f(p1.x)},${f(p1.y)}`;
  }
  // Perpendicular offset to the left of the travel direction: the reverse edge
  // bends to the other side automatically.
  const u = unit(d);
  const perp = { x: u.y, y: -u.x };
  const off = Math.min(70, Math.max(24, dist * 0.22));
  const c = add(add(a, mul(d, 0.5)), mul(perp, off));
  const p0 = add(a, mul(unit(sub(c, a)), NODE_R));
  const p1 = add(b, mul(unit(sub(c, b)), endDist));
  return `M${f(p0.x)},${f(p0.y)} Q${f(c.x)},${f(c.y)} ${f(p1.x)},${f(p1.y)}`;
}

/** Self-loop drawn above the node. */
export function selfLoopPath(c: Pt, endDist: number): string {
  const R = NODE_R;
  const a0 = (-125 * Math.PI) / 180;
  const a1 = (-55 * Math.PI) / 180;
  const p0 = { x: c.x + R * Math.cos(a0), y: c.y + R * Math.sin(a0) };
  const c1 = { x: c.x - 1.5 * R, y: c.y - 2.9 * R };
  const c2 = { x: c.x + 1.5 * R, y: c.y - 2.9 * R };
  // End point: move from the boundary point toward c2 by the marker pad.
  const pb = { x: c.x + R * Math.cos(a1), y: c.y + R * Math.sin(a1) };
  const p1 = add(pb, mul(unit(sub(c2, pb)), endDist - R));
  return `M${f(p0.x)},${f(p0.y)} C${f(c1.x)},${f(c1.y)} ${f(c2.x)},${f(c2.y)} ${f(p1.x)},${f(p1.y)}`;
}

/** Rubber-band line from a node boundary toward a free point. */
export function rubberPath(a: Pt, p: Pt): string {
  const d = sub(p, a);
  if (len(d) <= NODE_R) return '';
  const p0 = add(a, mul(unit(d), NODE_R));
  return `M${f(p0.x)},${f(p0.y)} L${f(p.x)},${f(p.y)}`;
}
