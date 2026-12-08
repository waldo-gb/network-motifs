// Small floating inspector for the selected node or edge.
import type { EdgeKind, NodeId, Sign } from '../model/types';
import { h, segmented } from './dom';
import { store } from './store';
import { nodeColor } from './colors';

export interface Inspector {
  el: HTMLElement;
  render(): void;
  onRename: (id: NodeId) => void;
}

export function createInspector(): Inspector {
  const el = h('div', { class: 'inspector', role: 'region', 'aria-label': 'Selection inspector' });
  const self: Inspector = { el, render, onRename: () => {} };

  function render(): void {
    const sel = store.selection;
    el.replaceChildren();
    const exists = sel ? (sel.kind === 'edge' ? !!store.edge(sel.id) : !!store.node(sel.id)) : false;
    el.classList.toggle('empty', !exists);
    if (!sel || !exists) {
      el.append(h('span', { class: 'muted small', text: 'Select a node or edge to edit it. Click empty canvas to deselect.' }));
      return;
    }
    if (sel.kind === 'edge') {
      const e = store.edge(sel.id);
      if (!e) return;
      const from = store.node(e.from)!;
      const to = store.node(e.to)!;
      const title = h(
        'div',
        { class: 'insp-title' },
        h('span', { class: 'dot', style: `background:${nodeColor(store.motif, from.id)}` }),
        from.label,
        h('span', { class: 'insp-sign' }, e.sign === 'act' ? ' → ' : ' ⊣ '),
        h('span', { class: 'dot', style: `background:${nodeColor(store.motif, to.id)}` }),
        to.label,
        e.from === e.to ? h('span', { class: 'muted' }, ' (self-loop)') : null,
      );
      el.append(
        title,
        row(
          'Sign',
          segmented<Sign>(
            'Edge sign',
            [
              { value: 'act', label: '→ act', title: 'Activation' },
              { value: 'inh', label: '⊣ inh', title: 'Inhibition' },
            ],
            e.sign,
            (v) => {
              e.sign = v;
              store.emit('structure');
            },
          ),
        ),
        row(
          'Kind',
          segmented<EdgeKind>(
            'Edge kind',
            [
              { value: 'hill', label: 'Hill' },
              { value: 'linear', label: 'Linear' },
            ],
            e.kind,
            (v) => {
              e.kind = v;
              store.emit('structure');
            },
          ),
        ),
        actions(
          btn('Delete edge', 'danger', () => store.deleteEdge(e.id)),
        ),
      );
      return;
    }
    const n = store.node(sel.id);
    if (!n) return;
    const m = store.motif;
    const isIn = m.input.nodeId === n.id;
    const isOut = m.outputNodeId === n.id;
    el.append(
      h(
        'div',
        { class: 'insp-title' },
        h('span', { class: 'dot', style: `background:${nodeColor(m, n.id)}` }),
        `Node ${n.label}`,
      ),
      h(
        'div',
        { class: 'insp-flags' },
        flag('Input', isIn, isIn ? 'This node receives I(t)' : 'Make this the input node', () => store.setInputNode(n.id)),
        flag('Output', isOut, isOut ? 'This is the output node' : 'Make this the output node', () => store.setOutputNode(n.id)),
      ),
      actions(btn('Rename', '', () => self.onRename(n.id)), btn('Delete node', 'danger', () => store.deleteNode(n.id))),
    );
  }

  return self;
}

function row(label: string, control: HTMLElement): HTMLElement {
  return h('div', { class: 'insp-row' }, h('span', { class: 'insp-label' }, label), control);
}

function actions(...b: HTMLElement[]): HTMLElement {
  return h('div', { class: 'insp-actions' }, ...b);
}

function btn(label: string, cls: string, onClick: () => void): HTMLButtonElement {
  const b = h('button', { type: 'button', class: `btn small ${cls}`, text: label });
  b.addEventListener('click', onClick);
  return b;
}

function flag(label: string, on: boolean, title: string, onClick: () => void): HTMLButtonElement {
  const b = h('button', {
    type: 'button',
    class: `btn small flag${on ? ' on' : ''}`,
    'aria-pressed': String(on),
    title,
    text: on ? `✓ ${label}` : `Set as ${label.toLowerCase()}`,
  });
  b.disabled = on;
  b.addEventListener('click', onClick);
  return b;
}
