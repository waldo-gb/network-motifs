// Motif editor: SVG canvas with pointer-event interactions.
//
// Interactions
//  - Palette "Node" chip: drag onto the canvas to create a node (click = add at a free spot).
//  - Palette "Activation"/"Inhibition" chip: drag onto a node (= source); a rubber band then
//    follows the pointer; release on a node (= target; same node = self-loop).
//    Click the chip instead to arm the tool, then drag node→node on the canvas.
//  - Drag nodes to move; click to select; double-click to rename; Delete/Backspace deletes.
//  - Click an edge to select it (inspector opens). Escape cancels/disarms.
import type { MotifNode, NodeId, Sign } from '../model/types';
import { store, MAX_NODES } from './store';
import { h, s } from './dom';
import { nodeColor, nodeDash, INPUT_COLOR } from './colors';
import { NODE_R, END_PAD, edgePath, selfLoopPath, rubberPath, type Pt } from './geometry';
import { createPalette } from './palette';
import { createInspector } from './inspector';

const VB_W = 520;
const VB_H = 400;
const DRAG_THRESHOLD = 4;

type ViewBox = { x: number; y: number; w: number; h: number };

type Drag =
  | { kind: 'move'; id: NodeId; dx: number; dy: number; start: Pt; moved: boolean; pointerId: number }
  | { kind: 'edge'; sign: Sign; source: NodeId | null; pointerId: number; fromChip: boolean }
  | { kind: 'chip-node'; pointerId: number };

export interface Editor {
  el: HTMLElement;
}

export function createEditor(): Editor {
  const svg = s('svg', {
    class: 'canvas',
    role: 'application',
    'aria-label': 'Motif canvas. Drag palette chips here.',
    tabindex: 0,
  });
  const defs = s('defs');
  defs.append(
    marker('m-act', '#3a3f47', 'act'),
    marker('m-act-sel', '#1a73e8', 'act'),
    marker('m-inh', '#3a3f47', 'inh'),
    marker('m-inh-sel', '#1a73e8', 'inh'),
    marker('m-act-rb', '#1a73e8', 'act'),
    marker('m-inh-rb', '#1a73e8', 'inh'),
    marker('m-act-in', INPUT_COLOR, 'act'),
    marker('m-inh-in', INPUT_COLOR, 'inh'),
  );
  const gEdges = s('g', { class: 'edges' });
  const gNodes = s('g', { class: 'nodes' });
  const gOverlay = s('g', { class: 'overlay' });
  const rubber = s('path', { class: 'rubber', d: '' });
  const loopPreview = s('path', { class: 'rubber', d: '' });
  gOverlay.append(rubber, loopPreview);
  const emptyHint = s('text', { class: 'empty-hint', 'text-anchor': 'middle' });
  svg.append(defs, emptyHint, gEdges, gNodes, gOverlay);

  const ghost = h('div', { class: 'drag-ghost', 'aria-hidden': 'true' });
  const renameBox = h('input', {
    class: 'rename-box',
    type: 'text',
    maxlength: 6,
    'aria-label': 'Node label',
    spellcheck: 'false',
    autocomplete: 'off',
  });
  renameBox.hidden = true;
  const inspector = createInspector();
  const toast = h('div', { class: 'canvas-toast', role: 'status', 'aria-live': 'polite' });
  const wrap = h('div', { class: 'canvas-wrap' }, svg, renameBox, toast);

  let vb: ViewBox = { x: 0, y: 0, w: VB_W, h: VB_H };
  let drag: Drag | null = null;
  let hoverTarget: NodeId | null = null;
  let lastClick: { id: NodeId; time: number } | null = null;
  let renaming: NodeId | null = null;
  let toastTimer = 0;

  function showToast(msg: string): void {
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('show'), 2600);
  }

  // ---------- coordinates & hit testing ----------
  function toSvg(clientX: number, clientY: number): Pt {
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  }

  function insideCanvas(clientX: number, clientY: number): boolean {
    const r = svg.getBoundingClientRect();
    return clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
  }

  function nodeAt(p: Pt, slack = 4): MotifNode | undefined {
    // topmost (last drawn) first
    const nodes = store.motif.nodes;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      if (Math.hypot(n.x - p.x, n.y - p.y) <= NODE_R + slack) return n;
    }
    return undefined;
  }

  function nodeAtClient(cx: number, cy: number): MotifNode | undefined {
    if (!insideCanvas(cx, cy)) return undefined;
    return nodeAt(toSvg(cx, cy));
  }

  function clampToView(p: Pt): Pt {
    const m = NODE_R + 6;
    return {
      x: Math.min(vb.x + vb.w - m, Math.max(vb.x + m, p.x)),
      y: Math.min(vb.y + vb.h - m, Math.max(vb.y + m, p.y)),
    };
  }

  function freeSpot(): Pt {
    const cx = vb.x + vb.w / 2;
    const cy = vb.y + vb.h / 2 + 20;
    const cands: Pt[] = [];
    for (let ring = 0; ring < 3; ring++) {
      const rad = 110 + ring * 60;
      for (let k = 0; k < 8; k++) {
        const a = Math.PI + (k * 2 * Math.PI) / 8 + ring * 0.4;
        cands.push({ x: cx + rad * Math.cos(a), y: cy + rad * 0.75 * Math.sin(a) });
      }
    }
    cands.unshift({ x: cx - 150, y: cy }, { x: cx + 150, y: cy }, { x: cx, y: cy - 110 });
    for (const c of cands) {
      const p = clampToView(c);
      if (store.motif.nodes.every((n) => Math.hypot(n.x - p.x, n.y - p.y) > 3 * NODE_R)) return p;
    }
    return { x: cx, y: cy };
  }

  // ---------- rendering ----------
  function computeViewBox(): ViewBox {
    let x0 = 0,
      y0 = 0,
      x1 = VB_W,
      y1 = VB_H;
    for (const n of store.motif.nodes) {
      x0 = Math.min(x0, n.x - NODE_R - 70);
      x1 = Math.max(x1, n.x + NODE_R + 20);
      y0 = Math.min(y0, n.y - NODE_R - 80);
      y1 = Math.max(y1, n.y + NODE_R + 40);
    }
    let w = x1 - x0;
    let hgt = y1 - y0;
    // Match the element's aspect ratio so the whole visible area is usable.
    const cw = svg.clientWidth;
    const ch = svg.clientHeight;
    if (cw > 0 && ch > 0) {
      const aspect = cw / ch;
      if (w / hgt < aspect) {
        const nw = hgt * aspect;
        x0 -= (nw - w) / 2;
        w = nw;
      } else {
        const nh = w / aspect;
        y0 -= (nh - hgt) / 2;
        hgt = nh;
      }
    }
    return { x: x0, y: y0, w, h: hgt };
  }

  function render(): void {
    const m = store.motif;
    if (!drag) {
      vb = computeViewBox();
      svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
    }
    svg.classList.toggle('armed', store.tool !== 'select');
    emptyHint.setAttribute('x', String(vb.x + vb.w / 2));
    emptyHint.setAttribute('y', String(vb.y + vb.h / 2));
    emptyHint.textContent = m.nodes.length ? '' : 'Drag a Node chip here (or click it) to start';

    const sel = store.selection;
    const pos = new Map(m.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
    const pairs = new Set(m.edges.map((e) => `${e.from}>${e.to}`));

    // edges
    gEdges.replaceChildren();
    for (const e of m.edges) {
      const a = pos.get(e.from);
      const b = pos.get(e.to);
      if (!a || !b) continue;
      const selected = sel?.kind === 'edge' && sel.id === e.id;
      const pad = END_PAD[e.sign];
      const d =
        e.from === e.to ? selfLoopPath(a, NODE_R + pad) : edgePath(a, b, NODE_R + pad, pairs.has(`${e.to}>${e.from}`));
      const fromL = store.node(e.from)?.label ?? '?';
      const toL = store.node(e.to)?.label ?? '?';
      const g = s(
        'g',
        { class: `edge ${e.sign}${selected ? ' selected' : ''}${e.kind === 'linear' ? ' linear' : ''}`, 'data-edge': e.id },
        s('title', { text: `${fromL} ${e.sign === 'act' ? '→' : '⊣'} ${toL} (${e.kind})` }),
        s('path', { class: 'hit', d }),
        s('path', {
          class: 'line',
          d,
          'marker-end': `url(#m-${e.sign}${selected ? '-sel' : ''})`,
        }),
      );
      gEdges.append(g);
    }

    // input marker
    const inNode = store.node(m.input.nodeId);
    if (inNode) {
      const sign = m.input.edge.sign;
      const pad = END_PAD[sign];
      const fromLeft = inNode.x - vb.x > NODE_R + 64;
      const start = fromLeft ? { x: inNode.x - NODE_R - 52, y: inNode.y } : { x: inNode.x, y: inNode.y + NODE_R + 52 };
      const end = fromLeft ? { x: inNode.x - NODE_R - pad, y: inNode.y } : { x: inNode.x, y: inNode.y + NODE_R + pad };
      const lbl = fromLeft ? { x: start.x - 10, y: start.y + 5 } : { x: start.x, y: start.y + 16 };
      gEdges.append(
        s(
          'g',
          { class: 'input-marker' },
          s('title', { text: `External input I(t) ${sign === 'act' ? 'activates' : 'inhibits'} ${inNode.label}` }),
          s('path', { d: `M${start.x},${start.y} L${end.x},${end.y}`, 'marker-end': `url(#m-${sign}-in)` }),
          s('text', { x: lbl.x, y: lbl.y, 'text-anchor': 'middle', text: 'I' }),
        ),
      );
    }

    // nodes
    gNodes.replaceChildren();
    for (const n of m.nodes) {
      const color = nodeColor(m, n.id);
      const selected = sel?.kind === 'node' && sel.id === n.id;
      const isOut = m.outputNodeId === n.id;
      const isTarget = hoverTarget === n.id;
      const g = s('g', {
        class: `node${selected ? ' selected' : ''}${isTarget ? ' target' : ''}`,
        'data-node': n.id,
        transform: `translate(${n.x},${n.y})`,
      });
      g.append(s('title', { text: `${n.label}${n.kind === 'input' ? ' (input node)' : n.kind === 'switch' ? ' (switch)' : ''}${isOut ? ' (output)' : ''}${m.input.nodeId === n.id ? ' (receives I)' : ''}` }));
      const kind = n.kind ?? 'species';
      // input nodes: rounded squares; switch nodes: double ring
      const ring = (cls: string, r: number) =>
        kind === 'input'
          ? s('rect', { class: cls, x: -r, y: -r, width: 2 * r, height: 2 * r, rx: 8 + (r - NODE_R) })
          : s('circle', { class: cls, r });
      g.setAttribute('data-kind', kind);
      if (selected) g.append(ring('sel-ring', NODE_R + (isOut ? 11 : 6)));
      if (isOut) g.append(ring('out-ring', NODE_R + 5));
      const dash = nodeDash(m, n.id);
      const dashAttr = dash ? dash.join(' ') : undefined;
      if (kind === 'input') {
        const hs = NODE_R - 2;
        g.append(s('rect', { class: 'body', x: -hs, y: -hs, width: 2 * hs, height: 2 * hs, rx: 8, fill: color, stroke: color, 'stroke-dasharray': dashAttr }));
      } else {
        g.append(s('circle', { class: 'body', r: NODE_R, fill: color, stroke: color, 'stroke-dasharray': dashAttr }));
        if (kind === 'switch') g.append(s('circle', { class: 'inner-ring', r: NODE_R - 5, stroke: color }));
      }
      g.append(s('text', { class: 'label', 'text-anchor': 'middle', dy: '0.35em', text: n.label }));
      if (isOut) g.append(s('text', { class: 'out-label', 'text-anchor': 'middle', y: NODE_R + 20, text: 'output' }));
      gNodes.append(g);
    }

    inspector.render();
    if (renaming) positionRenameBox();
  }

  function marker(id: string, color: string, sign: Sign): SVGMarkerElement {
    if (sign === 'act') {
      return s(
        'marker',
        {
          id,
          viewBox: '0 0 12 10',
          refX: 2,
          refY: 5,
          markerWidth: 12,
          markerHeight: 10,
          orient: 'auto',
          markerUnits: 'userSpaceOnUse',
        },
        s('path', { d: 'M0,0 L12,5 L0,10 z', fill: color }),
      );
    }
    return s(
      'marker',
      {
        id,
        viewBox: '0 0 4 18',
        refX: 2,
        refY: 9,
        markerWidth: 4,
        markerHeight: 18,
        orient: 'auto',
        markerUnits: 'userSpaceOnUse',
      },
      s('rect', { x: 0, y: 0, width: 4, height: 18, fill: color }),
    );
  }

  // ---------- rubber band ----------
  function updateRubber(clientX: number, clientY: number): void {
    const band =
      drag?.kind === 'edge' && drag.source ? { source: drag.source, sign: drag.sign } : pending;
    if (!band) {
      rubber.setAttribute('d', '');
      loopPreview.setAttribute('d', '');
      return;
    }
    const sign = band.sign;
    const src = store.node(band.source);
    if (!src) return;
    const p = toSvg(clientX, clientY);
    const target = nodeAtClient(clientX, clientY);
    const mk = `url(#m-${sign}-rb)`;
    if (target && target.id === src.id) {
      rubber.setAttribute('d', '');
      loopPreview.setAttribute('d', selfLoopPath(src, NODE_R + END_PAD[sign]));
      loopPreview.setAttribute('marker-end', mk);
    } else if (target) {
      loopPreview.setAttribute('d', '');
      rubber.setAttribute('d', edgePath(src, target, NODE_R + END_PAD[sign], false));
      rubber.setAttribute('marker-end', mk);
    } else {
      loopPreview.setAttribute('d', '');
      rubber.setAttribute('d', rubberPath(src, p));
      rubber.setAttribute('marker-end', mk);
    }
    setHoverTarget(target?.id ?? null);
  }

  function setHoverTarget(id: NodeId | null): void {
    if (hoverTarget === id) return;
    hoverTarget = id;
    for (const g of gNodes.querySelectorAll<SVGGElement>('g.node')) {
      g.classList.toggle('target', g.dataset.node === id);
    }
  }

  function endDrag(): void {
    drag = null;
    ghost.remove();
    rubber.setAttribute('d', '');
    loopPreview.setAttribute('d', '');
    setHoverTarget(null);
    svg.classList.remove('dragging');
    render();
  }

  /** Adds an edge, or explains why not (edges into input nodes are refused). */
  function tryAddEdge(from: NodeId, to: NodeId, sign: Sign): void {
    if (!store.addEdge(from, to, sign)) {
      const lbl = store.node(to)?.label ?? '';
      showToast(`${lbl} is an input node: it follows its own signal and cannot be regulated`);
    }
  }

  // ---------- pending edge (after an edge chip was dropped on its source) ----------
  let pending: { source: NodeId; sign: Sign } | null = null;
  const pendingHint = h('div', { class: 'pending-hint', role: 'status', 'aria-live': 'polite' });
  pendingHint.hidden = true;
  wrap.append(pendingHint);

  function startPending(source: NodeId, sign: Sign, clientX: number, clientY: number): void {
    pending = { source, sign };
    const lbl = store.node(source)?.label ?? '';
    pendingHint.textContent = `${sign === 'act' ? 'Activation' : 'Inhibition'} from ${lbl}: click the target node (click ${lbl} again for a self-loop · Esc to cancel)`;
    pendingHint.hidden = false;
    svg.classList.add('pending');
    svg.focus({ preventScroll: true });
    updateRubber(clientX, clientY);
  }

  function cancelPending(): void {
    if (!pending) return;
    pending = null;
    pendingHint.hidden = true;
    svg.classList.remove('pending');
    rubber.setAttribute('d', '');
    loopPreview.setAttribute('d', '');
    setHoverTarget(null);
  }

  window.addEventListener('pointermove', (e) => {
    if (pending) updateRubber(e.clientX, e.clientY);
  });
  // Any press outside the canvas cancels a pending edge.
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (pending && !svg.contains(e.target as Node)) cancelPending();
    },
    true,
  );

  // ---------- palette chips ----------
  function chipActivate(type: 'node' | Sign): void {
    if (type === 'node') {
      const p = freeSpot();
      if (!store.addNode(p.x, p.y)) showToast(`Maximum of ${MAX_NODES} nodes`);
    } else {
      store.setTool(store.tool === type ? 'select' : type);
      if (store.tool !== 'select')
        showToast(`${type === 'act' ? 'Activation' : 'Inhibition'} tool armed: drag from a source node to a target node (Esc to exit)`);
    }
  }

  const palette = createPalette({
    onChipActivate: chipActivate,
    onChipPointerDown(type, ev) {
      if (drag) return;
      const chip = ev.currentTarget as HTMLElement;
      const start = { x: ev.clientX, y: ev.clientY };
      let moved = false;
      capture(chip, ev.pointerId);
      ev.preventDefault();
      drag =
        type === 'node'
          ? { kind: 'chip-node', pointerId: ev.pointerId }
          : { kind: 'edge', sign: type, source: null, pointerId: ev.pointerId, fromChip: true };
      ghost.className = `drag-ghost ${type}`;
      ghost.textContent = type === 'node' ? '' : type === 'act' ? '→' : '⊣';

      const onMove = (e: PointerEvent) => {
        if (e.pointerId !== ev.pointerId || !drag) return;
        if (!moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < DRAG_THRESHOLD) return;
        if (!moved) {
          moved = true;
          document.body.append(ghost);
          svg.classList.add('dragging');
        }
        if (drag.kind === 'edge') {
          // Passing over nodes does not pick the source: only the drop does.
          setHoverTarget(nodeAtClient(e.clientX, e.clientY)?.id ?? null);
        }
        if (ghost.isConnected) {
          ghost.style.left = `${e.clientX}px`;
          ghost.style.top = `${e.clientY}px`;
          ghost.classList.toggle('over', insideCanvas(e.clientX, e.clientY));
        }
      };
      const onUp = (e: PointerEvent) => {
        if (e.pointerId !== ev.pointerId) return;
        chip.removeEventListener('pointermove', onMove);
        chip.removeEventListener('pointerup', onUp);
        chip.removeEventListener('pointercancel', onCancel);
        const d = drag;
        if (!moved) {
          endDrag();
          chipActivate(type);
          return;
        }
        if (d?.kind === 'chip-node') {
          if (insideCanvas(e.clientX, e.clientY)) {
            const p = clampToView(toSvg(e.clientX, e.clientY));
            if (!store.addNode(p.x, p.y)) showToast(`Maximum of ${MAX_NODES} nodes`);
            else svg.focus({ preventScroll: true });
          }
        } else if (d?.kind === 'edge') {
          const src = nodeAtClient(e.clientX, e.clientY);
          endDrag();
          if (src) startPending(src.id, d.sign, e.clientX, e.clientY);
          else showToast('Drop the edge chip onto the source node, then click the target node');
          return;
        }
        endDrag();
      };
      const onCancel = (e: PointerEvent) => {
        if (e.pointerId !== ev.pointerId) return;
        chip.removeEventListener('pointermove', onMove);
        chip.removeEventListener('pointerup', onUp);
        chip.removeEventListener('pointercancel', onCancel);
        endDrag();
      };
      chip.addEventListener('pointermove', onMove);
      chip.addEventListener('pointerup', onUp);
      chip.addEventListener('pointercancel', onCancel);
    },
  });

  // ---------- canvas pointer handling ----------
  svg.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || drag) return;
    if (renaming) commitRename();
    svg.focus({ preventScroll: true });
    const p = toSvg(ev.clientX, ev.clientY);
    if (pending) {
      const target = nodeAt(p);
      const pe = pending;
      cancelPending();
      if (target) tryAddEdge(pe.source, target.id, pe.sign);
      ev.preventDefault();
      return;
    }
    const n = nodeAt(p, 0);
    if (n && store.tool !== 'select') {
      drag = { kind: 'edge', sign: store.tool, source: n.id, pointerId: ev.pointerId, fromChip: false };
      capture(svg, ev.pointerId);
      svg.classList.add('dragging');
      updateRubber(ev.clientX, ev.clientY);
      ev.preventDefault();
      return;
    }
    if (n) {
      drag = { kind: 'move', id: n.id, dx: n.x - p.x, dy: n.y - p.y, start: p, moved: false, pointerId: ev.pointerId };
      capture(svg, ev.pointerId);
      if (!(store.selection?.kind === 'node' && store.selection.id === n.id)) store.select({ kind: 'node', id: n.id });
      ev.preventDefault();
      return;
    }
    const edgeEl = (ev.target as Element).closest?.('[data-edge]') as SVGGElement | null;
    if (edgeEl?.dataset.edge) {
      store.select({ kind: 'edge', id: edgeEl.dataset.edge });
      ev.preventDefault();
      return;
    }
    if (store.selection) store.select(null);
  });

  svg.addEventListener('pointermove', (ev) => {
    if (!drag || drag.pointerId !== ev.pointerId) {
      if (!drag) {
        const n = nodeAt(toSvg(ev.clientX, ev.clientY), 0);
        svg.classList.toggle('over-node', !!n);
      }
      return;
    }
    if (drag.kind === 'move') {
      const p = toSvg(ev.clientX, ev.clientY);
      if (!drag.moved && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) < DRAG_THRESHOLD) return;
      drag.moved = true;
      svg.classList.add('dragging');
      const q = clampToView({ x: p.x + drag.dx, y: p.y + drag.dy });
      store.moveNode(drag.id, q.x, q.y);
    } else if (drag.kind === 'edge' && !drag.fromChip) {
      updateRubber(ev.clientX, ev.clientY);
    }
  });

  svg.addEventListener('pointerup', (ev) => {
    if (!drag || drag.pointerId !== ev.pointerId) return;
    const d = drag;
    if (d.kind === 'move') {
      if (!d.moved) {
        const now = performance.now();
        if (lastClick && lastClick.id === d.id && now - lastClick.time < 450) {
          lastClick = null;
          endDrag();
          startRename(d.id);
          return;
        }
        lastClick = { id: d.id, time: now };
      }
      endDrag();
      return;
    }
    if (d.kind === 'edge' && !d.fromChip) {
      const target = nodeAtClient(ev.clientX, ev.clientY);
      if (d.source && target) tryAddEdge(d.source, target.id, d.sign);
      endDrag();
    }
  });

  svg.addEventListener('pointercancel', () => {
    if (drag && drag.kind !== 'chip-node' && !(drag.kind === 'edge' && drag.fromChip)) endDrag();
  });

  // ---------- rename ----------
  function positionRenameBox(): void {
    const n = store.node(renaming);
    const ctm = svg.getScreenCTM();
    if (!n || !ctm) return;
    const pt = new DOMPoint(n.x, n.y).matrixTransform(ctm);
    const wr = wrap.getBoundingClientRect();
    renameBox.style.left = `${pt.x - wr.left}px`;
    renameBox.style.top = `${pt.y - wr.top}px`;
  }

  function startRename(id: NodeId): void {
    const n = store.node(id);
    if (!n) return;
    renaming = id;
    renameBox.value = n.label;
    renameBox.hidden = false;
    positionRenameBox();
    renameBox.focus();
    renameBox.select();
  }

  function commitRename(): void {
    if (!renaming) return;
    const id = renaming;
    const n = store.node(id);
    if (n && renameBox.value.trim() !== n.label) {
      const err = store.renameNode(id, renameBox.value);
      if (err) {
        showToast(err);
        renameBox.focus();
        renameBox.select();
        return;
      }
    }
    cancelRename();
  }

  function cancelRename(): void {
    renaming = null;
    renameBox.hidden = true;
    svg.focus({ preventScroll: true });
  }

  renameBox.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitRename();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelRename();
    }
    e.stopPropagation();
  });
  renameBox.addEventListener('blur', () => {
    if (!renaming) return;
    const n = store.node(renaming);
    const id = renaming;
    renaming = null;
    if (n && renameBox.value.trim() !== n.label) {
      const err = store.renameNode(id, renameBox.value);
      if (err) showToast(`Rename cancelled: ${err}`);
    }
    renameBox.hidden = true;
  });

  // ---------- keyboard ----------
  let lastAreaEditor = false;
  document.addEventListener(
    'pointerdown',
    (e) => {
      lastAreaEditor = wrap.contains(e.target as Node);
    },
    true,
  );

  document.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement | null;
    const typing = !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (e.key === 'Escape') {
      if (pending) {
        cancelPending();
        return;
      }
      if (drag) endDrag();
      if (store.tool !== 'select') store.setTool('select');
      else if (!typing && store.selection) store.select(null);
      return;
    }
    if (typing) return;
    // Delete only acts when the canvas has focus, or nothing has focus and the editor
    // was the last area the user interacted with — never on buttons, the Analysis panel, etc.
    const inEditor = t === (svg as unknown as HTMLElement) || ((!t || t === document.body) && lastAreaEditor);
    if ((e.key === 'Delete' || e.key === 'Backspace') && store.selection && inEditor) {
      e.preventDefault();
      store.deleteSelection();
    } else if (e.key === 'Enter' && store.selection?.kind === 'node' && (t as Element | null) === svg) {
      e.preventDefault();
      startRename(store.selection.id);
    }
  });

  inspector.onRename = startRename;

  let lastMotif = store.motif;
  store.subscribe((kind) => {
    if (kind === 'structure' && pending && (store.motif !== lastMotif || !store.node(pending.source))) cancelPending();
    lastMotif = store.motif;
    if (kind === 'view' || kind === 'structure') render();
    if (kind === 'structure') palette.update();
  });
  new ResizeObserver(() => {
    if (!drag) render();
    if (renaming) positionRenameBox();
  }).observe(wrap);

  const legend = h(
    'div',
    { class: 'canvas-legend' },
    h('span', {}, h('i', { class: 'lg act' }), 'activation'),
    h('span', {}, h('i', { class: 'lg inh' }), 'inhibition'),
    h('span', {}, h('i', { class: 'lg lin' }), 'linear kind'),
    h('span', { class: 'muted' }, 'Double-click a node to rename · Del to delete · Esc to cancel'),
  );

  const el = h('div', { class: 'editor' }, palette.el, wrap, inspector.el, legend);
  render();
  palette.update();
  return { el };
}

function capture(el: Element, pointerId: number): void {
  try {
    el.setPointerCapture(pointerId);
  } catch {
    /* pointer already released or synthetic */
  }
}
