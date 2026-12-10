// Shared building blocks for parameter UIs (Analysis parameter cards and the editor inspector).
import { api } from '../api';
import type { EdgeParams, Logic, Motif, MotifNode, NodeKind, ParamInfo, ParamRef } from '../model/types';
import { h, fmt, segmented } from './dom';
import { paramControl, type Control, type Scale } from './controls';
import { refKey } from './sweepbus';
import { store } from './store';
import type { PcFactory } from './signal';

/** Map refKey → ParamInfo for the current motif (labels, TeX and hard limits come from the math side). */
export function paramInfoMap(m: Motif): Map<string, ParamInfo> {
  const map = new Map<string, ParamInfo>();
  try {
    for (const p of api.listParams(m)) map.set(refKey(p.ref), p);
  } catch {
    /* motif temporarily invalid: fall back to local labels */
  }
  return map;
}

/** A control factory bound to an info map; every control gets the sweep button for its ParamRef. */
export function makePc(info: Map<string, ParamInfo>): PcFactory {
  return (ref: ParamRef, fb, get, set, scale: Scale): Control => {
    const p = info.get(refKey(ref));
    const zeroOk = scale.kind === 'linear' ? scale.min <= 0 : !!scale.zero;
    return paramControl({
      tex: p?.tex ?? fb.tex,
      name: fb.name,
      title: fb.title,
      get,
      set,
      scale,
      lower: p ? p.hardMin : 0,
      strict: p ? p.hardMin === 0 && !zeroOk : !zeroOk,
      upper: p?.hardMax,
      sweep: ref,
    });
  };
}

/** Nodes that regulate `id` through an edge (the node may not become an input node then). */
export function incomingCount(m: Motif, id: string): number {
  return m.edges.filter((e) => e.to === id).length;
}

/** Species values replaced when a node becomes a switch, restored when it becomes a species again. */
const stashed = new WeakMap<MotifNode, { x0: number; alpha: number }>();
/** Note shown next to the kind selector after the last kind change (keyed by node). */
const kindNotes = new WeakMap<MotifNode, string>();

/** Apply a kind change with the SPEC §7.1 defaults. Input keeps all species params untouched. */
export function setNodeKind(n: MotifNode, kind: NodeKind): void {
  const prev = n.kind ?? 'species';
  if (prev === kind) return;
  kindNotes.delete(n);
  if (kind === 'switch') {
    const changes: string[] = [];
    if (!stashed.has(n)) stashed.set(n, { x0: n.x0, alpha: n.alpha });
    const x0 = Math.min(1, Math.max(0, n.x0));
    if (x0 !== n.x0) changes.push(`x0 ${fmt(n.x0, 3)} → ${fmt(x0, 3)}`);
    if (n.alpha !== 0) changes.push(`α ${fmt(n.alpha, 3)} → 0`);
    n.x0 = x0;
    n.alpha = 0;
    if (changes.length) kindNotes.set(n, `Switch defaults: ${changes.join(', ')} (activity lives in [0, 1]).`);
  } else if (prev === 'switch') {
    const s = stashed.get(n);
    if (s) {
      n.x0 = s.x0;
      n.alpha = s.alpha;
      stashed.delete(n);
      kindNotes.set(n, `Restored x0 = ${fmt(s.x0, 3)}, α = ${fmt(s.alpha, 3)}.`);
    }
  }
  n.kind = kind;
}

export function kindSelector(n: MotifNode, onChange: () => void): HTMLElement {
  const m = store.motif;
  const seg = segmented<NodeKind>(
    `Kind of ${n.label}`,
    [
      { value: 'species', label: 'Species', title: 'Ordinary species (ODE variable)' },
      { value: 'input', label: 'Input', title: 'Clamped to its own signal(t); no incoming edges' },
      { value: 'switch', label: 'Switch', title: 'Goldbeter–Koshland covalent-modification switch, activity in [0, 1]' },
    ],
    n.kind ?? 'species',
    (v) => {
      setNodeKind(n, v);
      onChange();
    },
  );
  const inBtn = seg.querySelectorAll('button')[1];
  const inc = incomingCount(m, n.id);
  const legacy = m.input.nodeId === n.id;
  if (n.kind !== 'input' && (inc > 0 || legacy)) {
    inBtn.disabled = true;
    inBtn.title = legacy
      ? `${n.label} receives the legacy input I(t); choose another input node first`
      : `${n.label} has ${inc} incoming edge${inc === 1 ? '' : 's'}; input nodes cannot be regulated — delete them first`;
  }
  const note = kindNotes.get(n);
  if (!note) return seg;
  return h('span', { class: 'kind-wrap' }, seg, h('span', { class: 'muted small kind-note', role: 'status', text: note }));
}

export function logicSelector(n: MotifNode, onChange: () => void): HTMLElement {
  return segmented<Logic>(
    `Logic of ${n.label}`,
    [
      { value: 'AND', label: 'AND', title: 'Product of regulation factors' },
      { value: 'OR', label: 'OR', title: 'Average of activators × product of repressors' },
      { value: 'SUM', label: 'SUM', title: 'Weighted sum of term groups (w1..w4) × gate factors' },
      { value: 'OCCUPANCY', label: 'OCC', title: 'Shared binding site: states weighted thermodynamically (≤ 4 regulators)' },
    ],
    n.logic,
    (v) => {
      n.logic = v;
      onChange();
    },
  );
}

/** Term selector for SUM logic: gate (0) or group 1..4. */
export function termSelector(e: EdgeParams, label: string, onChange: () => void): HTMLElement {
  if (typeof e.term !== 'number') e.term = 1;
  const seg = segmented<string>(
    `SUM term of ${label}`,
    [
      { value: '0', label: 'Gate', title: 'Multiplies the whole sum' },
      { value: '1', label: '1' },
      { value: '2', label: '2' },
      { value: '3', label: '3' },
      { value: '4', label: '4' },
    ],
    String(e.term),
    (v) => {
      e.term = Number(v);
      onChange();
    },
  );
  seg.classList.add('term-seg');
  return seg;
}
