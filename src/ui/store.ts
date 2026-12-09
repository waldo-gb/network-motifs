// Central app state with a minimal subscribe/emit mechanism.
//
// Change kinds:
//  - 'view'      selection / tool / node positions (editor-only redraw)
//  - 'structure' nodes, edges, labels, sign/kind, input/output node, motif replaced
//  - 'params'    numeric parameter values, signal, sim settings
//  - 'analysis'  finalize state changed
import type { EdgeId, Motif, MotifEdge, MotifNode, NodeId, Sign } from '../model/types';
import { api } from '../api';
import { resetColorSlots, syncColorSlots } from './colors';

export type ChangeKind = 'view' | 'structure' | 'params' | 'analysis';
export type Selection = { kind: 'node'; id: NodeId } | { kind: 'edge'; id: EdgeId } | null;
export type Tool = 'select' | 'act' | 'inh';

type Listener = (kind: ChangeKind) => void;

export { MAX_NODES } from '../model/defaults';
import { MAX_NODES } from '../model/defaults';

/** Topology signature: which nodes and directed edges exist. */
function topoSignature(m: Motif): string {
  const nodes = m.nodes.map((n) => n.id).sort().join(',');
  const edges = m.edges.map((e) => `${e.from}>${e.to}`).sort().join(',');
  return `${nodes}|${edges}`;
}

class Store {
  motif: Motif;
  selection: Selection = null;
  tool: Tool = 'select';
  finalized = false;
  private finalizedSig: string | null = null;
  /** Input/output follow first/last node until the user picks them explicitly. */
  inputAuto = true;
  outputAuto = true;
  private listeners = new Set<Listener>();

  constructor() {
    this.motif = api.createEmptyMotif();
    syncColorSlots(this.motif);
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(kind: ChangeKind): void {
    if (kind === 'structure') syncColorSlots(this.motif);
    for (const fn of [...this.listeners]) fn(kind);
  }

  get stale(): boolean {
    return this.finalized && this.finalizedSig !== topoSignature(this.motif);
  }

  // ---------- finalize ----------
  canFinalize(): boolean {
    return this.motif.nodes.length > 0 && !api.validate(this.motif).some((i) => i.level === 'error');
  }

  finalize(): void {
    if (!this.canFinalize()) return;
    this.finalized = true;
    this.finalizedSig = topoSignature(this.motif);
    this.emit('analysis');
  }

  unfinalize(): void {
    this.finalized = false;
    this.finalizedSig = null;
    this.emit('analysis');
  }

  // ---------- whole-motif ops ----------
  replaceMotif(m: Motif, autoFinalize: boolean): void {
    this.motif = m;
    this.selection = null;
    this.inputAuto = false;
    this.outputAuto = false;
    resetColorSlots();
    this.emit('structure');
    if (autoFinalize && this.canFinalize()) this.finalize();
    else if (this.finalized) this.emit('analysis');
  }

  clear(): void {
    this.motif = api.createEmptyMotif();
    this.selection = null;
    this.inputAuto = true;
    this.outputAuto = true;
    resetColorSlots();
    this.finalized = false;
    this.finalizedSig = null;
    this.emit('structure');
    this.emit('analysis');
  }

  // ---------- nodes ----------
  node(id: NodeId | null | undefined): MotifNode | undefined {
    return id ? this.motif.nodes.find((n) => n.id === id) : undefined;
  }

  edge(id: EdgeId | null | undefined): MotifEdge | undefined {
    return id ? this.motif.edges.find((e) => e.id === id) : undefined;
  }

  addNode(x: number, y: number): MotifNode | null {
    if (this.motif.nodes.length >= MAX_NODES) return null;
    const n = api.createNode(this.motif, x, y);
    n.x = x;
    n.y = y;
    this.motif.nodes.push(n);
    this.applyAutoIO();
    this.selection = { kind: 'node', id: n.id };
    this.emit('structure');
    return n;
  }

  private applyAutoIO(): void {
    const nodes = this.motif.nodes;
    const ids = new Set(nodes.map((n) => n.id));
    // A deleted input/output node falls back to the default (first/last node).
    if (this.motif.input.nodeId && !ids.has(this.motif.input.nodeId)) this.inputAuto = true;
    if (this.motif.outputNodeId && !ids.has(this.motif.outputNodeId)) this.outputAuto = true;
    if (this.inputAuto) this.motif.input.nodeId = nodes[0]?.id ?? null;
    if (this.outputAuto) this.motif.outputNodeId = nodes[nodes.length - 1]?.id ?? null;
  }

  moveNode(id: NodeId, x: number, y: number): void {
    const n = this.node(id);
    if (!n) return;
    n.x = x;
    n.y = y;
    this.emit('view');
  }

  renameNode(id: NodeId, label: string): string | null {
    const n = this.node(id);
    if (!n) return 'Node not found';
    const t = label.trim();
    if (!/^[A-Za-z][A-Za-z0-9]{0,5}$/.test(t))
      return 'Label must start with a letter; letters/digits only, max 6 characters';
    if (this.motif.nodes.some((o) => o.id !== id && o.label === t)) return `Label "${t}" is already used`;
    if (t === 'I') return '"I" is reserved for the input signal';
    n.label = t;
    this.emit('structure');
    return null;
  }

  deleteNode(id: NodeId): void {
    const m = this.motif;
    m.nodes = m.nodes.filter((n) => n.id !== id);
    m.edges = m.edges.filter((e) => e.from !== id && e.to !== id);
    this.applyAutoIO();
    const sel = this.selection;
    if (sel && (sel.kind === 'node' ? sel.id === id : !this.edge(sel.id))) this.selection = null;
    this.emit('structure');
  }

  setInputNode(id: NodeId | null): void {
    this.motif.input.nodeId = id;
    this.inputAuto = false;
    this.emit('structure');
  }

  setOutputNode(id: NodeId | null): void {
    this.motif.outputNodeId = id;
    this.outputAuto = false;
    this.emit('structure');
  }

  // ---------- edges ----------
  /** Creates edge from→to; if it already exists, updates its sign. Returns the edge. */
  addEdge(from: NodeId, to: NodeId, sign: Sign): MotifEdge {
    const existing = this.motif.edges.find((e) => e.from === from && e.to === to);
    if (existing) {
      existing.sign = sign;
      this.selection = { kind: 'edge', id: existing.id };
      this.emit('structure');
      return existing;
    }
    const e = api.createEdge(this.motif, from, to, sign);
    this.motif.edges.push(e);
    this.selection = { kind: 'edge', id: e.id };
    this.emit('structure');
    return e;
  }

  deleteEdge(id: EdgeId): void {
    this.motif.edges = this.motif.edges.filter((e) => e.id !== id);
    if (this.selection?.id === id) this.selection = null;
    this.emit('structure');
  }

  deleteSelection(): void {
    const sel = this.selection;
    if (!sel) return;
    if (sel.kind === 'node') this.deleteNode(sel.id);
    else this.deleteEdge(sel.id);
  }

  select(sel: Selection): void {
    this.selection = sel;
    this.emit('view');
  }

  setTool(t: Tool): void {
    this.tool = t;
    this.emit('view');
  }
}

export const store = new Store();
