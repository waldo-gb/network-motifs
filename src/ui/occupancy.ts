// Occupancy plot: state fractions of a shared binding site (OCCUPANCY logic) over time.
import { api } from '../api';
import type { SimResult } from '../model/types';
import { h, downloadText } from './dom';
import { store } from './store';
import { rampColor } from './colors';
import { XYPlot, type XYSeries } from './plots';

export interface OccupancyPanel {
  el: HTMLElement;
  /** Re-plot from the latest simulation (null = clear). */
  update(r: SimResult | null): void;
}

export function createOccupancyPanel(): OccupancyPanel {
  const plot = new XYPlot();
  let nodeId: string | null = null;
  let last: SimResult | null = null;

  const sel = h('select', { id: 'occ-node' });
  sel.addEventListener('change', () => {
    nodeId = sel.value || null;
    draw();
  });
  const note = h('div', { class: 'muted small', role: 'status' });
  const csvBtn = btn('CSV', 'Download the state fractions as CSV', () => {
    const d = data();
    if (!d) return;
    const head = ['t', ...d.series.map((s) => csvCell(s.label))].join(',');
    const rows = d.t.map((t, i) => [t, ...d.series.map((s) => (Number.isFinite(s.data[i]) ? s.data[i] : ''))].join(','));
    downloadText([head, ...rows].join('\n') + '\n', `occupancy_${d.label}.csv`, 'text/csv');
  });
  const pngBtn = btn('PNG', 'Download the occupancy plot as PNG', () => {
    const d = data();
    if (d) plot.exportPng(`occupancy_${d.label}.png`, `Occupancy of the ${d.label} binding site`);
  });

  const el = h(
    'section',
    { class: 'card plot-card occ-card', 'aria-label': 'Occupancy' },
    h(
      'div',
      { class: 'card-head' },
      h('h3', { class: 'card-title' }, 'Occupancy'),
      h('label', { class: 'field inline', for: 'occ-node' }, h('span', {}, 'node'), sel),
      h('span', { class: 'spacer' }),
      csvBtn,
      pngBtn,
    ),
    note,
    plot.el,
  );
  el.hidden = true;

  function occNodes() {
    return store.motif.nodes.filter((n) => n.logic === 'OCCUPANCY' && n.kind !== 'input');
  }

  function data(): { label: string; t: number[]; series: XYSeries[] } | null {
    const r = last;
    const n = store.node(nodeId);
    if (!r || !n) return null;
    const occ = r.occupancy?.[n.id];
    if (!occ) return null;
    let states: ReturnType<typeof api.occupancyStates> = [];
    try {
      states = api.occupancyStates(store.motif, n.id);
    } catch {
      return null;
    }
    const k = states.length;
    const series: XYSeries[] = states
      .filter((s) => occ[s.key])
      .map((s, i) => ({
        key: `${n.id}:${s.key}`,
        label: s.label || '∅',
        color: s.key === '' ? '#9A9A9A' : rampColor(k > 2 ? (i - 1) / (k - 2) : 0.5),
        width: s.key === '' ? 1.4 : 2,
        dash: s.key === '' ? [2, 3] : undefined,
        data: occ[s.key],
      }));
    return { label: n.label, t: r.t, series };
  }

  function draw(): void {
    const d = data();
    if (!d || !d.series.length) {
      plot.reset();
      note.textContent = last && !last.ok ? 'No occupancy data (the simulation failed).' : 'No occupancy data for this node.';
      return;
    }
    note.textContent = 'Fraction of the binding site in each state (fractions sum to 1).';
    plot.update({ title: `Occupancy — ${d.label}`, xLabel: 'time', yLabel: 'state fraction', xLog: false, yLog: false }, d.t, d.series);
  }

  return {
    el,
    update(r) {
      last = r;
      const nodes = occNodes();
      el.hidden = nodes.length === 0 || !r;
      if (el.hidden) {
        plot.reset();
        return;
      }
      if (!nodeId || !nodes.some((n) => n.id === nodeId)) nodeId = nodes[0].id;
      sel.replaceChildren(...nodes.map((n) => h('option', { value: n.id, text: n.label })));
      sel.value = nodeId;
      draw();
    },
  };
}

function btn(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = h('button', { type: 'button', class: 'btn small', title, text: label });
  b.addEventListener('click', onClick);
  return b;
}

/** Quote CSV cells and neutralise spreadsheet formula prefixes. */
function csvCell(s: string): string {
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
