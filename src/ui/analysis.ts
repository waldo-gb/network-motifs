// Analysis panel: orchestrates params, equations, time course, dose–response, exports.
import { api } from '../api';
import type { SimResult, SweepResult } from '../model/types';
import { h, fmt, downloadText, segmented } from './dom';
import { store } from './store';
import { createParamsPanel } from './params';
import { createEquationsPanel } from './equations';
import { TimeCoursePlot, DoseResponsePlot } from './plots';
import { numberField } from './controls';

export function createAnalysis(): HTMLElement {
  const params = createParamsPanel();
  const equations = createEquationsPanel();
  const tc = new TimeCoursePlot();
  const dr = new DoseResponsePlot();

  let lastSim: SimResult | null = null;
  let lastSweep: SweepResult | null = null;
  let sweepOutdated = false;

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

  // ---------- dose-response card ----------
  const sweepOpts = { levelMin: 1e-2, levelMax: 1e2, nLevels: 40 };
  const runBtn = h('button', { type: 'button', class: 'btn primary small', text: 'Run sweep' });
  const autoBox = h('input', { type: 'checkbox', id: 'sweep-auto' });
  const allBox = h('input', { type: 'checkbox', id: 'sweep-all' });
  const yScaleSeg = segmented<'lin' | 'log'>(
    'Dose–response y-axis scale',
    [
      { value: 'lin', label: 'linear' },
      { value: 'log', label: 'log', title: 'Log y-axis (non-positive values are not shown)' },
    ],
    'lin',
    (v) => {
      dr.setLogY(v === 'log');
      if (lastSweep) renderSweep();
    },
  );
  const drNote = h('div', { class: 'dr-note', role: 'status', 'aria-live': 'polite' });
  const drPngBtn = smallBtn('PNG', 'Download the dose–response plot as PNG', () =>
    dr.exportPng('dose_response.png', `Dose–response — ${motifTitle()}`),
  );
  const drCsvBtn = smallBtn('CSV', 'Download the dose–response data as CSV', () => {
    if (lastSweep) downloadText(api.sweepToCSV(store.motif, lastSweep), 'dose_response.csv', 'text/csv');
  });
  const DR_EMPTY = 'Press “Run sweep” to compute forward and backward steady states of the output node over a log grid of constant input levels.';
  const drEmpty = h('div', { class: 'plot-empty', text: DR_EMPTY });
  const drCard = h(
    'section',
    { class: 'card plot-card' },
    h('div', { class: 'card-head' }, h('h3', { class: 'card-title' }, 'Dose–response'), h('span', { class: 'spacer' }), drCsvBtn, drPngBtn),
    h(
      'div',
      { class: 'sweep-controls' },
      numberField({ label: 'min', get: () => sweepOpts.levelMin, set: (v) => (sweepOpts.levelMin = v), min: 1e-9 }).el,
      numberField({ label: 'max', get: () => sweepOpts.levelMax, set: (v) => (sweepOpts.levelMax = v), min: 1e-9 }).el,
      numberField({ label: 'levels', get: () => sweepOpts.nLevels, set: (v) => (sweepOpts.nLevels = v), min: 2, max: 400, integer: true }).el,
      h('label', { class: 'check', for: 'sweep-all' }, allBox, 'all nodes'),
      h('span', { class: 'check' }, 'y axis', yScaleSeg),
      h('label', { class: 'check', for: 'sweep-auto', title: 'Re-run automatically (debounced) after parameter changes' }, autoBox, 'auto'),
      runBtn,
    ),
    drNote,
    drEmpty,
    dr.el,
  );

  // ---------- layout ----------
  const controlsCol = h('div', { class: 'controls-col', role: 'region', 'aria-label': 'Model parameters' }, params.el);
  const resultsCol = h('div', { class: 'results-col', role: 'region', 'aria-label': 'Results' }, tcCard, equations.el, drCard);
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
      r = { ok: false, error: (err as Error).message, t: [], y: {}, input: [], stats: { steps: 0, rejected: 0, rhsEvals: 0, ms: 0 } };
    }
    lastSim = r;
    simBanner.hidden = r.ok;
    simBanner.textContent = r.ok ? '' : `Simulation stopped: ${r.error ?? 'unknown error'}${r.t.length ? ' (showing partial data)' : ''}`;
    simStats.textContent = `${r.stats.steps} steps · ${r.stats.rejected} rejected · ${r.stats.ms.toFixed(1)} ms`;
    tc.update(store.motif, r);
  }

  // ---------- sweep ----------
  let sweepTimer = 0;
  let sweeping = false;
  function sweepBlocked(): string | null {
    if (!store.motif.input.nodeId) return 'No input node: the dose–response sweep varies I, so select an input node first.';
    if (!store.motif.outputNodeId) return 'No output node selected.';
    return null;
  }

  function updateSweepAvailability(): void {
    const why = sweepBlocked();
    runBtn.disabled = sweeping || !!why;
    runBtn.title = why ?? 'Compute forward and backward steady-state sweeps';
    drEmpty.textContent = why ?? DR_EMPTY;
  }

  function runSweep(): void {
    if (!active() || sweeping || sweepBlocked()) return;
    sweeping = true;
    runBtn.disabled = true;
    runBtn.textContent = 'Running…';
    drNote.className = 'dr-note';
    drNote.textContent = 'Computing steady states…';
    // let the browser paint the busy state before the (synchronous) sweep
    setTimeout(() => {
      try {
        const lo = Math.min(sweepOpts.levelMin, sweepOpts.levelMax);
        const hi = Math.max(sweepOpts.levelMin, sweepOpts.levelMax);
        const t0 = performance.now();
        const r = api.sweep(store.motif, { levelMin: lo, levelMax: hi, nLevels: sweepOpts.nLevels });
        const ms = performance.now() - t0;
        lastSweep = r;
        sweepOutdated = false;
        renderSweep(ms);
      } catch (err) {
        drNote.className = 'dr-note error';
        drNote.textContent = `Sweep failed: ${(err as Error).message}`;
      } finally {
        sweeping = false;
        runBtn.textContent = 'Run sweep';
        updateSweepAvailability();
      }
    }, 30);
  }

  function renderSweep(ms?: number): void {
    const r = lastSweep;
    if (!r) {
      dr.reset();
      drEmpty.hidden = false;
      drNote.textContent = '';
      drNote.className = 'dr-note';
      return;
    }
    drEmpty.hidden = true;
    dr.showAll = allBox.checked;
    dr.update(store.motif, r);
    const notes: string[] = [];
    let cls = 'dr-note';
    if (!r.ok) {
      notes.push(`Sweep error: ${r.error ?? 'unknown'}.`);
      cls += ' error';
    }
    const out = store.motif.outputNodeId;
    if (out && r.forward[out] && r.backward[out]) {
      const f = r.forward[out];
      const b = r.backward[out];
      let maxDiff = 0;
      let scale = 0;
      let at = -1;
      for (let i = 0; i < Math.min(f.length, b.length); i++) {
        if (!Number.isFinite(f[i]) || !Number.isFinite(b[i])) continue;
        const d = Math.abs(f[i] - b[i]);
        scale = Math.max(scale, Math.abs(f[i]), Math.abs(b[i]));
        if (d > maxDiff) {
          maxDiff = d;
          at = i;
        }
      }
      if (at >= 0 && maxDiff > 1e-3 * (1 + scale)) {
        notes.push(
          `Hysteresis: forward and backward sweeps differ (max Δ = ${fmt(maxDiff)} at I = ${fmt(r.levels[at])}) — the output appears bistable/history-dependent.`,
        );
        cls += ' hysteresis';
      } else notes.push('Forward and backward sweeps agree (no hysteresis detected).');
    } else if (!out) notes.push('No output node selected.');
    const nf = r.converged.forward.filter((c) => !c).length + r.converged.backward.filter((c) => !c).length;
    if (nf)
      notes.push(
        `${nf} sweep point(s) did not reach steady state (oscillating?); the last value is shown${autoBox.checked ? ' — auto re-run is paused for this motif' : ''}.`,
      );
    if (ms !== undefined) notes.push(`(${ms.toFixed(0)} ms)`);
    if (sweepOutdated) notes.unshift('Parameters changed since this sweep — press Run sweep to update.');
    drNote.className = cls;
    drNote.textContent = notes.join(' ');
    lastSweepMs = ms ?? lastSweepMs;
  }
  let lastSweepMs = 0;

  function onParamsChangedForSweep(): void {
    if (!lastSweep) return;
    const unconverged = lastSweep.converged.forward.some((c) => !c) || lastSweep.converged.backward.some((c) => !c);
    if (autoBox.checked && !unconverged) {
      clearTimeout(sweepTimer);
      sweepTimer = window.setTimeout(runSweep, Math.max(150, Math.min(1500, lastSweepMs * 2)));
    } else if (!sweepOutdated) {
      sweepOutdated = true;
      renderSweep();
    }
  }

  runBtn.addEventListener('click', runSweep);
  allBox.addEventListener('change', () => renderSweep());
  autoBox.addEventListener('change', () => {
    if (autoBox.checked && (sweepOutdated || !lastSweep)) runSweep();
  });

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
    updateSweepAvailability();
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
      lastSweep = null;
      renderSweep();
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
      lastSweep = null;
      sweepOutdated = false;
      renderSweep();
      syncState(true);
    } else if (kind === 'structure') {
      const wasBuilt = built;
      syncState(true);
      if (wasBuilt && active()) {
        if (lastSweep) renderSweep();
        onParamsChangedForSweep();
      }
    } else if (kind === 'params') {
      if (!active()) return;
      params.refresh();
      scheduleSim(true);
      onParamsChangedForSweep();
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
