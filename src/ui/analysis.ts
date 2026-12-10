// Analysis panel: orchestrates params, equations, time course, parameter sweep, exports.
import { api } from '../api';
import type { SimResult } from '../model/types';
import { h, downloadText } from './dom';
import { store } from './store';
import { createParamsPanel } from './params';
import { createEquationsPanel } from './equations';
import { TimeCoursePlot } from './plots';
import { createSweepPanel } from './sweep';
import { createOccupancyPanel } from './occupancy';

export function createAnalysis(): HTMLElement {
  const params = createParamsPanel();
  const equations = createEquationsPanel();
  const tc = new TimeCoursePlot();
  const occ = createOccupancyPanel();

  let lastSim: SimResult | null = null;

  // ---------- header / status ----------
  const status = h('span', { class: 'status-pill' });
  const refinalizeBtn = h('button', { type: 'button', class: 'btn primary small', text: 'Re-finalize' });
  refinalizeBtn.addEventListener('click', () => store.finalize());
  const staleBanner = h(
    'div',
    { class: 'banner warn stale-banner', role: 'status' },
    h('span', {}, 'The motif topology changed since it was finalized. Analysis is paused.'),
    refinalizeBtn,
  );
  const header = h('header', { class: 'pane-head' }, h('h2', {}, 'Analysis'), status);

  // ---------- time course card ----------
  const simBanner = h('div', { class: 'banner error', role: 'alert' });
  const simStats = h('span', { class: 'muted small stats' });
  const csvBtn = smallBtn('CSV', 'Download the time course as CSV', () => {
    if (lastSim) downloadText(api.toCSV(store.motif, lastSim), 'timecourse.csv', 'text/csv');
  });
  const tcPngBtn = smallBtn('PNG', 'Download the time-course plot as PNG', () => tc.exportPng('timecourse.png', `Time course — ${motifTitle()}`));
  const tcCard = h(
    'section',
    { class: 'card plot-card' },
    h('div', { class: 'card-head' }, h('h3', { class: 'card-title' }, 'Time course'), simStats, h('span', { class: 'spacer' }), csvBtn, tcPngBtn),
    simBanner,
    tc.el,
    h('div', { class: 'muted small hint', text: 'Click legend entries to hide/show series · drag horizontally to zoom, double-click to reset.' }),
  );

  // ---------- parameter sweep card ----------
  const sweep = createSweepPanel(() => active());

  // ---------- layout ----------
  const controlsCol = h('div', { class: 'controls-col', role: 'region', 'aria-label': 'Model parameters' }, params.el);
  const resultsCol = h('div', { class: 'results-col', role: 'region', 'aria-label': 'Results' }, tcCard, occ.el, equations.el, sweep.el);
  const body = h('div', { class: 'analysis-body' }, controlsCol, resultsCol);
  const placeholder = h(
    'div',
    { class: 'placeholder' },
    h('div', { class: 'ph-icon', 'aria-hidden': 'true' }, '∿'),
    h('p', {}, 'Build a motif on the left, then press ', h('strong', {}, 'Finalize'), ' to open the analysis.'),
    h('p', { class: 'muted' }, 'Or pick one of the presets to start from a classic network motif.'),
  );
  const el = h('section', { class: 'pane analysis', 'aria-label': 'Analysis' }, header, staleBanner, placeholder, body);

  // ---------- simulation scheduling (coalesced with rAF) ----------
  let simRaf = 0;
  let eqParamsOnly = true;
  function scheduleSim(paramsOnly: boolean): void {
    eqParamsOnly = eqParamsOnly && paramsOnly;
    if (simRaf) return;
    simRaf = requestAnimationFrame(() => {
      simRaf = 0;
      const po = eqParamsOnly;
      eqParamsOnly = true;
      if (!active()) return;
      runSim();
      equations.render(po);
    });
  }

  function runSim(): void {
    let r: SimResult;
    try {
      r = api.simulate(store.motif);
    } catch (err) {
      r = { ok: false, error: (err as Error).message, t: [], y: {}, input: [], occupancy: {}, stats: { steps: 0, rejected: 0, rhsEvals: 0, ms: 0 } };
    }
    lastSim = r;
    simBanner.hidden = r.ok;
    simBanner.textContent = r.ok ? '' : `Simulation stopped: ${r.error ?? 'unknown error'}${r.t.length ? ' (showing partial data)' : ''}`;
    simStats.textContent = `${r.stats.steps} steps · ${r.stats.rejected} rejected · ${r.stats.ms.toFixed(1)} ms`;
    tc.update(store.motif, r);
    occ.update(r);
  }

  // ---------- state handling ----------
  function active(): boolean {
    return store.finalized && !store.stale;
  }

  function motifTitle(): string {
    const m = store.motif;
    const nodes = m.nodes.map((n) => n.label).join(', ');
    return `${m.nodes.length} node${m.nodes.length === 1 ? '' : 's'} (${nodes}), ${m.edges.length} edge${m.edges.length === 1 ? '' : 's'}`;
  }

  let built = false;
  function syncState(rebuild: boolean): void {
    const fin = store.finalized;
    const stale = store.stale;
    placeholder.hidden = fin;
    body.hidden = !fin;
    staleBanner.hidden = !(fin && stale);
    body.classList.toggle('paused', fin && stale);
    controlsCol.inert = fin && stale;
    resultsCol.classList.toggle('dim', fin && stale);
    status.textContent = !fin ? 'not finalized' : stale ? 'stale' : 'live';
    status.className = `status-pill ${!fin ? 'off' : stale ? 'stale' : 'live'}`;
    if (!fin) {
      built = false;
      lastSim = null;
      occ.update(null);
      return;
    }
    if (stale) return;
    if (rebuild || !built) {
      built = true;
      params.rebuild();
      equations.render();
      scheduleSim(false);
    }
  }

  store.subscribe((kind) => {
    if (kind === 'analysis') {
      // (re-)finalize: fresh sweep state
      syncState(true);
      sweep.reset();
    } else if (kind === 'structure') {
      const wasBuilt = built;
      syncState(true);
      if (wasBuilt && active()) sweep.onStructure();
    } else if (kind === 'params') {
      if (!active()) return;
      params.refresh();
      scheduleSim(true);
      sweep.onParams();
    }
  });

  syncState(false);
  return el;
}

function smallBtn(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = h('button', { type: 'button', class: 'btn small', title, text: label });
  b.addEventListener('click', onClick);
  return b;
}
