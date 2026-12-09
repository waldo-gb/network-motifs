// Parameter-sweep panel (SPEC §6.2): steady state / metrics / overlay vs any parameter.
import { api } from '../api';
import type { NodeMetrics, ParamInfo, ParamRef, ParamSweepMode, ParamSweepResult } from '../model/types';
import { h, fmt, downloadText, segmented } from './dom';
import { store } from './store';
import { nodeColor, nodeDash, backwardDash, rampColor } from './colors';
import { XYPlot, type XYSeries } from './plots';
import { sweepBus, refKey } from './sweepbus';

type Metric = keyof NodeMetrics;
const METRICS: { value: Metric; label: string; title: string; y: string }[] = [
  { value: 'final', label: 'final', title: 'y(t_end)', y: 'final value y(t_end)' },
  { value: 'peak', label: 'peak', title: 'max_t y', y: 'peak value' },
  { value: 'tPeak', label: 't_peak', title: 'time of the maximum', y: 'time of peak' },
  { value: 'trough', label: 'trough', title: 'min y for t ≥ t_ref', y: 'trough value' },
  { value: 't50', label: 't50', title: 'response time: first crossing of the midpoint between y(t_ref) and the final value, minus t_ref', y: 'response time t50' },
  { value: 'overshoot', label: 'overshoot', title: '(peak − final) / |final|', y: 'relative overshoot' },
];
const MODE_LABEL: Record<ParamSweepMode, string> = { steady: 'Steady state', metrics: 'Metrics', overlay: 'Overlay' };

export interface SweepPanel {
  el: HTMLElement;
  /** Topology/labels/kinds changed (or re-finalized). */
  onStructure(): void;
  /** Parameter values changed. */
  onParams(): void;
  /** Analysis (re)opened or closed. */
  reset(): void;
}

export function createSweepPanel(isActive: () => boolean): SweepPanel {
  const plot = new XYPlot();

  // ---------- state ----------
  let params: ParamInfo[] = [];
  let paramId: string | null = null;
  let mode: ParamSweepMode = 'steady';
  const range = { min: 1, max: 10, scale: 'log' as 'log' | 'linear' };
  let nSteady = 40; // steady + metrics
  let nOverlay = 6;
  let metric: Metric = 'final';
  let allNodes = false;
  let overlayNode: string | null = null; // null = output node
  let yLog = false;
  let result: ParamSweepResult | null = null;
  let refRun: { value: number; t: number[]; y: number[] } | null = null;
  /** Why no reference curve is drawn in overlay mode (null = drawn or not applicable). */
  let refMissing: string | null = null;
  let rerunPending = false;
  let outdated = false;
  let running = false;
  let lastMs = 0;
  let autoTimer = 0;

  // ---------- controls ----------
  const paramSel = h('select', { id: 'sweep-param', class: 'sweep-param' });
  paramSel.addEventListener('change', () => selectParam(paramSel.value, true));

  const modeSeg = segmented<ParamSweepMode>(
    'Sweep mode',
    (['steady', 'metrics', 'overlay'] as const).map((m) => ({
      value: m,
      label: MODE_LABEL[m],
      title:
        m === 'steady'
          ? 'Forward/backward steady-state continuation (constant input at the current level)'
          : m === 'metrics'
            ? 'Run the time course for each value and summarize it'
            : 'Overlay full time courses for a few values',
    })),
    mode,
    (v) => setMode(v),
  );
  const modeButtons = Array.from(modeSeg.querySelectorAll('button'));

  const minIn = num('sweep-min', 'min');
  const maxIn = num('sweep-max', 'max');
  const nIn = num('sweep-n', 'points');
  nIn.step = '1';
  minIn.addEventListener('change', () => readRange());
  maxIn.addEventListener('change', () => readRange());
  nIn.addEventListener('change', () => readRange());

  let xScaleSeg = mkXScale();
  const xScaleSlot = h('span', { class: 'check' }, 'x', xScaleSeg);
  function mkXScale(): HTMLDivElement {
    return segmented<'log' | 'linear'>(
      'Sweep x scale',
      [
        { value: 'linear', label: 'lin' },
        { value: 'log', label: 'log' },
      ],
      range.scale,
      (v) => {
        range.scale = v;
        markOutdated();
      },
    );
  }
  function syncXScale(): void {
    const s = mkXScale();
    xScaleSeg.replaceWith(s);
    xScaleSeg = s;
  }

  const ySeg = segmented<'lin' | 'log'>(
    'Sweep y scale',
    [
      { value: 'lin', label: 'lin' },
      { value: 'log', label: 'log', title: 'Log y-axis (non-positive values are not shown)' },
    ],
    'lin',
    (v) => {
      yLog = v === 'log';
      render();
    },
  );

  const metricSel = h('select', { id: 'sweep-metric' }, ...METRICS.map((m) => h('option', { value: m.value, text: m.label, title: m.title })));
  metricSel.addEventListener('change', () => {
    metric = metricSel.value as Metric;
    render();
  });
  const metricField = h('label', { class: 'field inline', for: 'sweep-metric' }, h('span', {}, 'metric'), metricSel);

  const allBox = h('input', { type: 'checkbox', id: 'sweep-all' });
  allBox.addEventListener('change', () => {
    allNodes = allBox.checked;
    render();
  });
  const allField = h('label', { class: 'check', for: 'sweep-all' }, allBox, 'all nodes');

  const nodeSel = h('select', { id: 'sweep-node' });
  nodeSel.addEventListener('change', () => {
    overlayNode = nodeSel.value || null;
    render();
  });
  const nodeField = h('label', { class: 'field inline', for: 'sweep-node' }, h('span', {}, 'node'), nodeSel);

  const autoBox = h('input', { type: 'checkbox', id: 'sweep-auto' });
  autoBox.addEventListener('change', () => {
    if (autoBox.checked && (outdated || !result)) run();
  });
  const runBtn = h('button', { type: 'button', class: 'btn primary small', text: 'Run' });
  runBtn.addEventListener('click', run);

  const note = h('div', { class: 'dr-note', role: 'status', 'aria-live': 'polite' });
  const selNote = h('div', { class: 'muted small sel-note', role: 'status', 'aria-live': 'polite' });
  const blockNote = h('div', { class: 'small sel-note block-note', role: 'status' });
  const EMPTY = 'Pick a parameter and a mode, then press Run.';
  const empty = h('div', { class: 'plot-empty', text: EMPTY });

  const csvBtn = smallBtn('CSV', 'Download the sweep data as CSV', () => {
    if (result) downloadText(api.paramSweepToCSV(store.motif, result), `sweep_${fileSafe(result.param.id)}_${result.mode}.csv`, 'text/csv');
  });
  const pngBtn = smallBtn('PNG', 'Download the sweep plot as PNG', () => {
    if (result) plot.exportPng(`sweep_${fileSafe(result.param.id)}_${result.mode}.png`);
  });

  const el = h(
    'section',
    { class: 'card plot-card sweep-card', id: 'sweep-panel', tabindex: -1, 'aria-label': 'Parameter sweep' },
    h('div', { class: 'card-head' }, h('h3', { class: 'card-title' }, 'Parameter sweep'), h('span', { class: 'spacer' }), csvBtn, pngBtn),
    h(
      'div',
      { class: 'sweep-controls' },
      h('label', { class: 'field inline grow', for: 'sweep-param' }, h('span', {}, 'parameter'), paramSel),
      modeSeg,
    ),
    h(
      'div',
      { class: 'sweep-controls' },
      field(minIn, 'min'),
      field(maxIn, 'max'),
      field(nIn, 'points'),
      xScaleSlot,
      h('label', { class: 'check', for: 'sweep-auto', title: 'Re-run automatically (debounced) after parameter changes' }, autoBox, 'auto'),
      runBtn,
    ),
    h('div', { class: 'sweep-controls' }, metricField, allField, nodeField, h('span', { class: 'check' }, 'y', ySeg)),
    selNote,
    blockNote,
    note,
    empty,
    plot.el,
  );

  // ---------- parameter list / selection ----------
  function info(): ParamInfo | undefined {
    return params.find((p) => p.id === paramId);
  }

  function defaultParam(): ParamInfo | undefined {
    const m = store.motif;
    if (m.input.nodeId) {
      const lvl = params.find((p) => p.ref.target === 'signal' && p.ref.key === 'level');
      if (lvl) return lvl;
    }
    const first = m.nodes[0];
    return (
      (first && params.find((p) => p.ref.target === 'node' && p.ref.nodeId === first.id && p.ref.key === 'beta')) || params[0]
    );
  }

  function refreshList(): void {
    try {
      params = store.motif.nodes.length ? api.listParams(store.motif) : [];
    } catch {
      params = [];
    }
    const groups = new Map<string, ParamInfo[]>();
    for (const p of params) {
      if (!groups.has(p.group)) groups.set(p.group, []);
      groups.get(p.group)!.push(p);
    }
    paramSel.replaceChildren(
      ...[...groups].map(([g, ps]) =>
        h('optgroup', { label: g }, ...ps.map((p) => h('option', { value: p.id, text: `${p.name} = ${fmt(p.value)}` }))),
      ),
    );
    if (paramId) paramSel.value = paramId;
  }

  /** Update only the "= value" texts (cheap; called on every slider move). */
  function refreshValues(): void {
    let fresh: ParamInfo[];
    try {
      fresh = api.listParams(store.motif);
    } catch {
      return;
    }
    if (fresh.length !== params.length || fresh.some((p, i) => p.id !== params[i].id)) {
      refreshList();
      return;
    }
    params = fresh;
    const opts = paramSel.querySelectorAll('option');
    opts.forEach((o, i) => {
      const p = params[i];
      if (p && o.value === p.id) o.textContent = `${p.name} = ${fmt(p.value)}`;
    });
  }

  function selectParam(id: string, resetRange: boolean): void {
    const p = params.find((q) => q.id === id);
    if (!p) return;
    const changed = id !== paramId;
    paramId = id;
    paramSel.value = id;
    if (resetRange || changed) {
      // defaults are clamped to the allowed sweep range (e.g. tOn/tOff ≤ tEnd even if the
      // current value exceeds it)
      range.min = Math.min(Math.max(p.defaultMin, p.hardMin), p.hardMax);
      range.max = Math.min(Math.max(p.defaultMax, p.hardMin), p.hardMax);
      range.scale = p.scale;
      syncXScale();
    }
    if (!p.steadyApplicable && mode === 'steady') {
      mode = 'metrics';
      setModeButtons();
      selNote.textContent = `Steady state does not apply to ${p.name} (it does not affect a constant-input steady state); switched to Metrics.`;
    } else if (changed) selNote.textContent = '';
    updateControls();
    if (changed) {
      result = null;
      outdated = false;
      render();
    } else markOutdated();
  }

  function ensureSelection(): void {
    if (paramId && params.some((p) => p.id === paramId)) return;
    const old = paramId ? params.find((p) => p.id === paramId) : undefined;
    const d = defaultParam();
    const prevName = paramSel.dataset.name;
    paramId = null;
    if (d) {
      selectParam(d.id, true);
      if (prevName && !old) selNote.textContent = `“${prevName}” no longer exists; switched to ${d.name}.`;
    } else {
      result = null;
      render();
    }
  }

  // ---------- controls state ----------
  function nPoints(): number {
    return mode === 'overlay' ? nOverlay : nSteady;
  }

  function setModeButtons(): void {
    modeButtons.forEach((b, i) => {
      const m = (['steady', 'metrics', 'overlay'] as const)[i];
      b.classList.toggle('on', m === mode);
      b.setAttribute('aria-pressed', String(m === mode));
    });
  }

  function setMode(m: ParamSweepMode): void {
    const p = info();
    if (m === 'steady' && p && !p.steadyApplicable) {
      setModeButtons();
      return;
    }
    mode = m;
    setModeButtons();
    selNote.textContent = '';
    result = null;
    outdated = false;
    updateControls();
    render();
  }

  function updateControls(): void {
    const p = info();
    paramSel.dataset.name = p?.name ?? '';
    const steadyOk = !!p?.steadyApplicable;
    modeButtons[0].disabled = !steadyOk;
    modeButtons[0].title = steadyOk
      ? 'Forward/backward steady-state continuation (constant input at the current level)'
      : `Not available for ${p?.name ?? 'this parameter'}: it does not affect a constant-input steady state. Use Metrics (final value) instead.`;
    minIn.value = fmt(range.min, 4);
    maxIn.value = fmt(range.max, 4);
    nIn.value = String(nPoints());
    nIn.min = '2';
    nIn.max = mode === 'overlay' ? '12' : '200';
    metricField.hidden = mode !== 'metrics';
    allField.hidden = mode === 'overlay';
    nodeField.hidden = mode !== 'overlay';
    const m = store.motif;
    nodeSel.replaceChildren(
      h('option', { value: '', text: `output${m.outputNodeId ? ` (${store.node(m.outputNodeId)?.label})` : ''}` }),
      ...m.nodes.map((n) => h('option', { value: n.id, text: n.label })),
    );
    if (overlayNode && !store.node(overlayNode)) overlayNode = null;
    nodeSel.value = overlayNode ?? '';
    const why = blocked();
    runBtn.disabled = running || !!why;
    runBtn.title = why ?? 'Run the sweep';
    minIn.classList.toggle('invalid', !!why && /min|Range/.test(why));
    maxIn.classList.toggle('invalid', !!why && /max|Range/.test(why));
    blockNote.textContent = why && result ? why : '';
    if (!result) empty.textContent = why ?? EMPTY;
  }

  function readRange(): void {
    const a = Number(minIn.value);
    const b = Number(maxIn.value);
    const n = Math.round(Number(nIn.value));
    if (Number.isFinite(a)) range.min = a;
    if (Number.isFinite(b)) range.max = b;
    if (Number.isFinite(n)) {
      const lim = mode === 'overlay' ? 12 : 200;
      const v = Math.min(lim, Math.max(2, n));
      if (mode === 'overlay') nOverlay = v;
      else nSteady = v;
    }
    updateControls();
    markOutdated();
  }

  function blocked(): string | null {
    const p = info();
    if (!p) return store.motif.nodes.length ? 'No parameter selected.' : 'No nodes.';
    if (!(range.max > range.min)) return 'max must be greater than min.';
    if (range.scale === 'log' && !(range.min > 0)) return 'A log-scale sweep needs min > 0 (or switch x to lin).';
    if (range.min < p.hardMin || range.max > p.hardMax)
      return `Range must lie within [${fmt(p.hardMin)}, ${fmt(p.hardMax)}] for ${p.name}${p.ref.target === 'signal' && (p.ref.key === 'tOn' || p.ref.key === 'tOff') ? ' (times are limited to t_end)' : ''}.`;
    if (mode !== 'overlay' && !allNodes && !store.motif.outputNodeId) return 'No output node: tick “all nodes” or choose an output node.';
    if (mode === 'overlay' && !overlayNode && !store.motif.outputNodeId) return 'No output node: choose a node to overlay.';
    return null;
  }

  // ---------- running ----------
  function run(): void {
    const p = info();
    if (!isActive() || !p) return;
    if (running) {
      // an auto/explicit re-run arrived mid-run: run again with the latest parameters afterwards
      rerunPending = true;
      return;
    }
    const why = blocked();
    if (why) {
      // never fail silently: the reason is shown (blockNote / empty state) and the old result is marked stale
      updateControls();
      markOutdated();
      return;
    }
    running = true;
    runBtn.textContent = 'Running…';
    runBtn.disabled = true;
    note.className = 'dr-note';
    note.textContent = mode === 'steady' ? 'Computing steady states…' : mode === 'metrics' ? 'Simulating each value…' : 'Simulating time courses…';
    setTimeout(() => {
      try {
        const t0 = performance.now();
        const r = api.paramSweep(store.motif, { param: p.ref, mode, min: range.min, max: range.max, nPoints: nPoints(), scale: range.scale });
        lastMs = performance.now() - t0;
        result = r;
        outdated = false;
        refRun = null;
        refMissing = null;
        if (mode === 'overlay') {
          if (p.value >= range.min && p.value <= range.max) {
            // the current value as a highlighted reference curve
            const node = overlayNode ?? store.motif.outputNodeId;
            const s = api.simulate(store.motif);
            const expected = r.runs?.reduce((mx, q) => Math.max(mx, q.t.length), 0) ?? 0;
            if (node && s.ok && s.t.length && s.t.length === expected && s.y[node]?.length === s.t.length)
              refRun = { value: p.value, t: s.t, y: s.y[node] };
            else
              refMissing = `The reference simulation at the current value (${fmt(p.value)}) failed${s.error ? `: ${s.error}` : ''}, so no reference curve is drawn.`;
          } else refMissing = `The current value (${fmt(p.value)}) is outside the range, so no reference curve is drawn.`;
        }
        render();
      } catch (err) {
        note.className = 'dr-note error';
        note.textContent = `Sweep failed: ${(err as Error).message}`;
      } finally {
        running = false;
        runBtn.textContent = 'Run';
        updateControls();
        if (rerunPending) {
          rerunPending = false;
          run();
        }
      }
    }, 30);
  }

  function markOutdated(): void {
    if (!result) return;
    outdated = true;
    renderNote();
  }

  function autoRerun(): void {
    if (!result) return;
    const unconverged = !!result.converged && (result.converged.forward.some((c) => !c) || result.converged.backward.some((c) => !c));
    if (autoBox.checked && !unconverged && lastMs < 2000) {
      clearTimeout(autoTimer);
      autoTimer = window.setTimeout(run, Math.max(150, Math.min(1500, lastMs * 2)));
    } else markOutdated();
  }

  // ---------- rendering ----------
  function render(): void {
    const r = result;
    if (!r || !isActive()) {
      plot.reset();
      empty.hidden = false;
      empty.textContent = blocked() ?? EMPTY;
      note.textContent = '';
      note.className = 'dr-note';
      return;
    }
    empty.hidden = true;
    const m = store.motif;
    const pname = r.param.name;
    const title = `${MODE_LABEL[r.mode]} vs ${pname}`;
    const series: XYSeries[] = [];
    const nodesFor = () => (allNodes ? m.nodes.map((n) => n.id) : m.outputNodeId ? [m.outputNodeId] : []);
    if (r.mode === 'steady') {
      for (const id of nodesFor()) {
        const nd = store.node(id);
        if (!nd || !r.forward?.[id]) continue;
        const color = nodeColor(m, id);
        const w = id === m.outputNodeId ? 2.5 : 1.5;
        const dash = nodeDash(m, id);
        series.push({ key: `${id}:f`, label: `${nd.label} forward`, color, width: w, dash, points: true, data: r.forward[id] });
        series.push({ key: `${id}:b`, label: `${nd.label} backward`, color, width: w, dash: backwardDash(dash), points: true, data: r.backward?.[id] ?? [] });
      }
      plot.update({ title, xLabel: pname, yLabel: 'steady state', xLog: range.scale === 'log' && r.values[0] > 0, yLog }, r.values, series);
    } else if (r.mode === 'metrics') {
      const meta = METRICS.find((x) => x.value === metric)!;
      for (const id of nodesFor()) {
        const nd = store.node(id);
        const mt = r.metrics?.[id];
        if (!nd || !mt) continue;
        series.push({
          key: `${id}:${metric}`,
          label: `${nd.label} ${meta.label}`,
          color: nodeColor(m, id),
          dash: nodeDash(m, id),
          width: id === m.outputNodeId ? 2.5 : 1.5,
          points: true,
          data: mt[metric],
        });
      }
      plot.update({ title: `${meta.label} vs ${pname}`, xLabel: pname, yLabel: meta.y, xLog: range.scale === 'log' && r.values[0] > 0, yLog }, r.values, series);
    } else {
      const node = overlayNode ?? m.outputNodeId;
      const nd = store.node(node);
      const runs = r.runs ?? [];
      let t: number[] = [];
      for (const s of runs) if (s.t.length > t.length) t = s.t;
      const k = runs.length;
      runs.forEach((s, i) => {
        series.push({
          key: `v:${fmt(r.values[i], 6)}`, // keyed by value so hidden series stay hidden across re-runs
          label: `${pname} = ${fmt(r.values[i])}`,
          color: rampColor(k > 1 ? i / (k - 1) : 0),
          width: 1.6,
          data: node ? (s.y[node] ?? []) : [],
        });
      });
      if (refRun && refRun.t.length === t.length) {
        series.push({ key: 'ref', label: `current ${pname} = ${fmt(refRun.value)}`, color: '#111111', width: 3, dash: [8, 4], data: refRun.y });
      }
      plot.update({ title: `${nd?.label ?? '?'}(t) for several ${pname}`, xLabel: 'time', yLabel: nd ? `${nd.label}(t)` : 'concentration', xLog: false, yLog }, t, series);
    }
    renderNote();
  }

  function renderNote(): void {
    const r = result;
    if (!r) return;
    const notes: string[] = [];
    let cls = 'dr-note';
    if (r.error) {
      notes.push(r.ok ? `Warning: ${r.error}` : `Sweep error: ${r.error}`);
      cls += r.ok ? ' warn' : ' error';
    }
    const m = store.motif;
    if (r.mode === 'steady' && r.forward && r.backward) {
      const out = m.outputNodeId;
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
            `Hysteresis: forward and backward sweeps differ (max Δ = ${fmt(maxDiff)} at ${r.param.name} = ${fmt(r.values[at])}) — the output appears bistable/history-dependent.`,
          );
          cls += ' hysteresis';
        } else notes.push('Forward and backward sweeps agree (no hysteresis detected).');
      }
      if (r.converged) {
        const nf = r.converged.forward.filter((c) => !c).length + r.converged.backward.filter((c) => !c).length;
        if (nf)
          notes.push(
            `${nf} point(s) did not reach steady state (oscillating?); the last value is shown${autoBox.checked ? ' — auto re-run paused' : ''}.`,
          );
      }
    } else if (r.mode === 'metrics' && r.metrics) {
      const ids = allNodes ? m.nodes.map((n) => n.id) : m.outputNodeId ? [m.outputNodeId] : [];
      const nan = ids.reduce((acc, id) => acc + (r.metrics?.[id]?.[metric].filter((v) => !Number.isFinite(v)).length ?? 0), 0);
      if (nan) notes.push(`${nan} undefined value(s) shown as gaps${metric === 't50' ? ' (the response never crossed its midpoint)' : ''}.`);
      const pulse = store.motif.input.signal.type === 'pulse';
      if (r.tRef !== undefined || r.tTarget !== undefined)
        notes.push(
          `t_ref = ${fmt(r.tRef ?? 0)}; t50/overshoot measured vs y(${pulse ? 't_off' : 't_end'})${
            r.param.ref.target === 'signal' && (r.param.ref.key === 'tOff' || r.param.ref.key === 'tOn')
              ? ' (times vary with the swept value)'
              : ` at t = ${fmt(r.tTarget ?? store.motif.sim.tEnd)}`
          }.`,
        );
    } else if (r.mode === 'overlay' && !refRun && refMissing) {
      notes.push(refMissing);
    }
    notes.push(`(${lastMs.toFixed(0)} ms)`);
    if (outdated) notes.unshift('Parameters changed since this sweep — press Run to update.');
    note.className = cls;
    note.textContent = notes.join(' ');
  }

  // ---------- bus: slider sweep buttons ----------
  sweepBus.register((ref: ParamRef) => {
    if (!isActive()) return;
    refreshList();
    const key = refKey(ref);
    const p = params.find((q) => refKey(q.ref) === key);
    if (!p) return;
    selectParam(p.id, true);
    // selecting the same parameter again still resets the range (per spec)
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.focus({ preventScroll: true });
  });

  return {
    el,
    onStructure() {
      refreshList();
      ensureSelection();
      updateControls();
      if (result) {
        render();
        autoRerun();
      }
    },
    onParams() {
      refreshValues();
      updateControls();
      autoRerun();
    },
    reset() {
      result = null;
      outdated = false;
      refRun = null;
      refMissing = null;
      selNote.textContent = '';
      // new/re-finalized motif: start from the default parameter and its default range
      paramId = null;
      paramSel.dataset.name = '';
      refreshList();
      ensureSelection();
      updateControls();
      render();
    },
  };
}

function num(id: string, label: string): HTMLInputElement {
  return h('input', { type: 'number', id, step: 'any', 'aria-label': label });
}

function field(input: HTMLInputElement, label: string): HTMLElement {
  return h('label', { class: 'field', for: input.id }, h('span', {}, label), input);
}

function smallBtn(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = h('button', { type: 'button', class: 'btn small', title, text: label });
  b.addEventListener('click', onClick);
  return b;
}

function fileSafe(s: string): string {
  return s.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'param';
}
