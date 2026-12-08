// uPlot wrappers for the time-course and dose–response plots.
import uPlot from 'uplot';
import type { Motif, SimResult, SweepResult } from '../model/types';
import { h, fmt } from './dom';
import { nodeColor, INPUT_COLOR } from './colors';
import { exportPlotPng, type LegendItem } from './export';

const AXIS_STROKE = '#4a4f57';
const GRID = { stroke: '#e6e8eb', width: 1 };
const TICKS = { stroke: '#c9ccd1', width: 1 };
const FONT = '11px system-ui, -apple-system, "Segoe UI", sans-serif';
const LABEL_FONT = '600 11px system-ui, -apple-system, "Segoe UI", sans-serif';

interface SeriesSpec {
  key: string;
  label: string;
  color: string;
  width: number;
  dash?: number[];
  scale?: string;
  points?: boolean;
}

function axis(label: string, extra: Partial<uPlot.Axis> = {}): uPlot.Axis {
  return { label, stroke: AXIS_STROKE, grid: GRID, ticks: TICKS, font: FONT, labelFont: LABEL_FONT, labelSize: 22, ...extra };
}

/** Pads y-ranges so flat lines are visible and keeps 0 in view for non-negative data. */
function yRange(_u: uPlot, min: number | null, max: number | null): uPlot.Range.MinMax {
  if (min === null || max === null || !Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  let lo = Math.min(0, min);
  let hi = max;
  if (hi - lo < 1e-12) hi = lo + Math.max(1, Math.abs(lo));
  hi += (hi - lo) * 0.05;
  if (lo < 0) lo -= (hi - lo) * 0.05;
  return [lo, hi];
}

/** Shared plumbing: build/rebuild a uPlot when the series set changes; resize with container. */
abstract class BasePlot {
  readonly el: HTMLElement;
  protected u: uPlot | null = null;
  protected specs: SeriesSpec[] = [];
  private sig = '';
  private hidden = new Set<string>();
  private ro: ResizeObserver;

  constructor(
    protected height: number,
    protected title: string,
  ) {
    this.el = h('div', { class: 'plot' });
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.el);
  }

  protected abstract options(): Omit<uPlot.Options, 'width' | 'height' | 'series'> & { xSeries: uPlot.Series };

  protected setData(specs: SeriesSpec[], data: uPlot.AlignedData): void {
    const sig = specs.map((s) => `${s.key}:${s.label}:${s.color}:${s.width}:${s.dash ?? ''}:${s.scale ?? ''}:${s.points ?? ''}`).join('|');
    if (!this.u || sig !== this.sig) {
      this.sig = sig;
      this.specs = specs;
      this.u?.destroy();
      const base = this.options();
      const { xSeries, ...rest } = base;
      const opts: uPlot.Options = {
        ...rest,
        width: this.width(),
        height: this.height,
        series: [
          xSeries,
          ...specs.map((s) => ({
            label: s.label,
            stroke: s.color,
            width: s.width,
            dash: s.dash,
            scale: s.scale ?? 'y',
            show: !this.hidden.has(s.key),
            points: s.points ? { show: true, size: 4, width: 1 } : { show: false },
            spanGaps: false,
          })),
        ],
        hooks: {
          setSeries: [
            (u: uPlot, idx: number | null) => {
              if (idx === null || idx === 0) return;
              const spec = this.specs[idx - 1];
              if (!spec) return;
              if (u.series[idx].show) this.hidden.delete(spec.key);
              else this.hidden.add(spec.key);
            },
          ],
        },
      };
      this.u = new uPlot(opts, data, this.el);
    } else {
      this.u.setData(data);
    }
  }

  protected clear(): void {
    this.u?.destroy();
    this.u = null;
    this.sig = '';
  }

  private width(): number {
    return Math.max(240, Math.floor(this.el.clientWidth || this.el.parentElement?.clientWidth || 600));
  }

  resize(): void {
    if (!this.u) return;
    const w = this.width();
    if (Math.abs(w - this.u.width) > 1) this.u.setSize({ width: w, height: this.height });
  }

  exportPng(filename: string, title = this.title): boolean {
    if (!this.u) return false;
    const legend: LegendItem[] = this.specs
      .filter((_, i) => this.u!.series[i + 1].show)
      .map((s) => ({ label: s.label, color: s.color, dash: s.dash, width: s.width }));
    exportPlotPng(this.u, title, legend, filename);
    return true;
  }

  get hasPlot(): boolean {
    return !!this.u;
  }
}

function sanitize(a: number[] | undefined, n: number): (number | null)[] {
  const out: (number | null)[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const v = a?.[i];
    out[i] = v === undefined || !Number.isFinite(v) ? null : v;
  }
  return out;
}

export class TimeCoursePlot extends BasePlot {
  private withInput = true;

  constructor() {
    super(300, 'Time course');
  }

  protected options() {
    return {
      xSeries: { label: 't' } as uPlot.Series,
      scales: { x: { time: false }, y: { range: yRange }, I: { range: yRange } },
      axes: this.withInput
        ? [axis('time'), axis('concentration'), axis('input I(t)', { side: 1, scale: 'I', grid: { show: false } })]
        : [axis('time'), axis('concentration')],
      legend: { live: true },
      cursor: { drag: { x: true, y: false } },
    };
  }

  update(m: Motif, r: SimResult): void {
    const n = r.t.length;
    this.withInput = !!m.input.nodeId;
    const specs: SeriesSpec[] = m.nodes.map((nd) => ({
      key: nd.id,
      label: nd.id === m.outputNodeId ? `${nd.label} (output)` : nd.label,
      color: nodeColor(m, nd.id),
      width: nd.id === m.outputNodeId ? 3 : 1.6,
    }));
    const cols = [r.t.slice(), ...m.nodes.map((nd) => sanitize(r.y[nd.id], n))];
    // I(t) only matters (and is only plotted) when some node receives it.
    if (m.input.nodeId) {
      specs.push({ key: '__I', label: 'I(t)', color: INPUT_COLOR, width: 1.4, dash: [6, 4], scale: 'I' });
      cols.push(sanitize(r.input, n));
    }
    const data = cols as uPlot.AlignedData;
    this.setData(specs, data);
  }
}

function yRangeLog(_u: uPlot, min: number | null, max: number | null): uPlot.Range.MinMax {
  if (min === null || max === null || !(min > 0) || !(max > 0)) return [0.1, 10];
  return uPlot.rangeLog(min, max, 10, true) as uPlot.Range.MinMax;
}

/** Log scale cannot show non-positive values: drop them (null = gap). */
function positiveOnly(a: (number | null)[]): (number | null)[] {
  return a.map((v) => (v !== null && v > 0 ? v : null));
}

export class DoseResponsePlot extends BasePlot {
  showAll = false;
  private logY = false;

  constructor() {
    super(280, 'Dose–response');
  }

  protected options() {
    return {
      xSeries: { label: 'level' } as uPlot.Series,
      scales: {
        x: { time: false, distr: 3 as const },
        y: this.logY ? { distr: 3 as const, log: 10 as const, range: yRangeLog } : { range: yRange },
      },
      axes: [axis('input level (constant I)'), this.logY
          ? axis('steady state (log)', {
              size: 58,
              // label decades only (uPlot also emits 2..9 × 10^k minor splits on log scales)
              values: (_u: uPlot, splits: number[]) =>
                splits.map((v) => (Math.abs(Math.log10(v) - Math.round(Math.log10(v))) < 1e-9 ? fmt(v, 2) : '')),
            })
          : axis('steady state')],
      legend: { live: true },
      cursor: { drag: { x: false, y: false } },
    };
  }

  setLogY(on: boolean): void {
    if (on === this.logY) return;
    this.logY = on;
    this.clear(); // scale distribution changes require a fresh chart
  }

  update(m: Motif, r: SweepResult): void {
    const n = r.levels.length;
    const tf = this.logY ? positiveOnly : (a: (number | null)[]) => a;
    const ids = this.showAll ? m.nodes.map((nd) => nd.id) : m.outputNodeId ? [m.outputNodeId] : [];
    const specs: SeriesSpec[] = [];
    const data: (number | null)[][] = [];
    for (const id of ids) {
      const nd = m.nodes.find((x) => x.id === id);
      if (!nd || !r.forward[id]) continue;
      const color = nodeColor(m, id);
      const w = id === m.outputNodeId ? 2.5 : 1.5;
      specs.push({ key: `${id}:f`, label: `${nd.label} forward`, color, width: w, points: true });
      specs.push({ key: `${id}:b`, label: `${nd.label} backward`, color, width: w, dash: [7, 5], points: true });
      data.push(tf(sanitize(r.forward[id], n)), tf(sanitize(r.backward[id], n)));
    }
    this.setData(specs, [r.levels.slice(), ...data] as uPlot.AlignedData);
  }

  reset(): void {
    this.clear();
  }
}
