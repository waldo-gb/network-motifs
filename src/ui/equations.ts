// Equations card: KaTeX rendering of the model ODEs, symbolic or with numbers.
import katex from 'katex';
import { api } from '../api';
import { h, segmented } from './dom';
import { store } from './store';
import { nodeColor } from './colors';

export interface EquationsPanel {
  el: HTMLElement;
  /** Re-render; `paramsOnly` skips work when showing the symbolic form. */
  render(paramsOnly?: boolean): void;
}

export function createEquationsPanel(): EquationsPanel {
  let mode: 'symbolic' | 'numeric' = 'symbolic';
  const list = h('div', { class: 'eq-list' });
  const toggle = segmented(
    'Equation form',
    [
      { value: 'symbolic', label: 'Symbolic' },
      { value: 'numeric', label: 'With numbers' },
    ],
    mode,
    (v) => {
      mode = v as typeof mode;
      render();
    },
  );
  const el = h(
    'section',
    { class: 'card eq-card' },
    h('div', { class: 'card-head' }, h('h3', { class: 'card-title' }, 'Equations'), toggle),
    list,
  );

  function render(paramsOnly = false): void {
    if (paramsOnly && mode === 'symbolic') return;
    let eqs;
    try {
      eqs = api.equations(store.motif);
    } catch (err) {
      list.replaceChildren(h('div', { class: 'banner error', text: `Could not build equations: ${(err as Error).message}` }));
      return;
    }
    list.replaceChildren(
      ...eqs.map((eq) => {
        const box = h('div', { class: 'eq' });
        katex.render(mode === 'symbolic' ? eq.symbolic : eq.numeric, box, { displayMode: true, throwOnError: false });
        // extra definition lines (e.g. occupancy partition function) under the equation
        for (const d of eq.defs ?? []) {
          const line = h('div', { class: 'eq-def' });
          katex.render(mode === 'symbolic' ? d.symbolic : d.numeric, line, { displayMode: true, throwOnError: false });
          box.append(line);
        }
        return h('div', { class: 'eq-row' }, h('span', { class: 'dot', style: `background:${nodeColor(store.motif, eq.nodeId)}` }), box);
      }),
    );
  }

  return { el, render };
}
