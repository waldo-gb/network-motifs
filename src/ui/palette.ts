// Palette of draggable chips (Node / Activation / Inhibition).
import { h } from './dom';
import { store, MAX_NODES } from './store';

export type ChipType = 'node' | 'act' | 'inh';

export interface Palette {
  el: HTMLElement;
  update(): void;
}

export function createPalette(opts: {
  onChipPointerDown(type: ChipType, ev: PointerEvent): void;
  onChipActivate(type: ChipType): void;
}): Palette {
  const mk = (type: ChipType, glyph: string, label: string, title: string) => {
    const b = h(
      'button',
      { type: 'button', class: `chip chip-${type}`, title, 'data-chip': type },
      h('span', { class: 'glyph', 'aria-hidden': 'true' }, glyph),
      h('span', { class: 'chip-label' }, label),
    );
    b.addEventListener('pointerdown', (ev) => {
      if (b.disabled || ev.button !== 0) return;
      opts.onChipPointerDown(type, ev);
    });
    // Keyboard activation (Enter/Space) produces a click without pointerdown.
    b.addEventListener('click', (ev) => {
      if (ev.detail !== 0) return; // pointer clicks are handled via pointer events
      if (!b.disabled) opts.onChipActivate(type);
    });
    return b;
  };
  const nodeChip = mk('node', '', 'Node', 'Drag onto the canvas to add a node (or click)');
  const actChip = mk('act', '→', 'Activation', 'Drop on the source node, then click the target node — or click to arm the tool and drag node→node');
  const inhChip = mk('inh', '⊣', 'Inhibition', 'Drop on the source node, then click the target node — or click to arm the tool and drag node→node');
  const count = h('span', { class: 'node-count', 'aria-live': 'polite' });
  const el = h('div', { class: 'palette', role: 'toolbar', 'aria-label': 'Palette' }, nodeChip, actChip, inhChip, count);

  function update(): void {
    const n = store.motif.nodes.length;
    nodeChip.disabled = n >= MAX_NODES;
    actChip.disabled = n === 0;
    inhChip.disabled = n === 0;
    count.textContent = `${n}/${MAX_NODES} nodes`;
    actChip.classList.toggle('armed', store.tool === 'act');
    inhChip.classList.toggle('armed', store.tool === 'inh');
    actChip.setAttribute('aria-pressed', String(store.tool === 'act'));
    inhChip.setAttribute('aria-pressed', String(store.tool === 'inh'));
  }
  store.subscribe((k) => {
    if (k === 'view' || k === 'structure') update();
  });
  return { el, update };
}

