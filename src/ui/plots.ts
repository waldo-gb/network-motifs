// uPlot wrappers for the time-course and parameter-sweep plots.
import uPlot from 'uplot';
import type { Motif, SimResult } from '../model/types';
import { h, fmt } from './dom';
import { nodeColor, nodeDash, PLOT_INPUT_COLOR, PLOT_INPUT_DASH } from './colors';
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
        legend: {
          ...(rest.legend ?? {}),
          // show each series' dash pattern in the legend marker (dotted for short dashes)
          markers: {
            width: 2,
            dash: (u: uPlot, i: number) => {
              const d = u.series[i]?.dash;
              return !d || !d.length ? 'solid' : d[0] <= 2 ? 'dotted' : 'dashed';
            },
          },
        },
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
      this.styleMarkers();
    } else {
      this.u.setData(data);
    }
  }

  /** Legend markers as line swatches with the series' real dash pattern (solid, dash-dot, dashed, dotted). */
  private styleMarkers(): void {
    const rows = this.u?.root.querySelectorAll<HTMLElement>('.u-legend tr.u-series');
    rows?.forEach((row, i) => {
      const spec = i > 0 ? this.specs[i - 1] : undefined;
      const mk = row.querySelector<HTMLElement>('.u-marker');
      if (!spec || !mk) return;
      const da = spec.dash?.length ? ` stroke-dasharray="${spec.dash.join(' ')}"` : '';
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="10"><line x1="0" y1="5" x2="22" y2="5" stroke="${spec.color}" stroke-width="2.4"${da}/></svg>`;
      mk.style.border = '0';
      mk.style.width = '22px';
      mk.style.backgroundColor = 'transparent';
      mk.style.backgroundImage = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
      mk.style.backgroundRepeat = 'no-repeat';
      mk.style.backgroundPosition = 'center';
    });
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
      label: `${nd.label}${nd.kind === 'input' ? ' (input)' : ''}${nd.id === m.outputNodeId ? ' (output)' : ''}`,
      color: nodeColor(m, nd.id),
      dash: nodeDash(m, nd.id),
      width: nd.id === m.outputNodeId ? 3 : 1.6,
    }));
    const cols = [r.t.slice(), ...m.nodes.map((nd) => sanitize(r.y[nd.id], n))];
    // I(t) only matters (and is only plotted) when some node receives it.
    if (m.input.nodeId) {
      specs.push({ key: '__I', label: 'I(t)', color: PLOT_INPUT_COLOR, width: 1.6, dash: PLOT_INPUT_DASH, scale: 'I' });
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

function logAxisValues(_u: uPlot, splits: number[]): string[] {
  // label decades only (uPlot also emits 2..9 × 10^k minor splits on log scales)
  return splits.map((v) => (v > 0 && Math.abs(Math.log10(v) - Math.round(Math.log10(v))) < 1e-9 ? fmt(v, 2) : ''));
}

function xRangeLin(_u: uPlot, min: number | null, max: number | null): uPlot.Range.MinMax {
  if (min === null || max === null || !Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (max - min < 1e-12) return [min - 0.5, max + 0.5];
  return [min, max];
}

export interface XYConfig {
  title: string;
  xLabel: string;
  yLabel: string;
  xLog: boolean;
  yLog: boolean;
}

export interface XYSeries {
  key: string;
  label: string;
  color: string;
  width: number;
  dash?: number[];
  points?: boolean;
  data: number[];
}

/** Generic x–y line plot with optional log axes (used by the parameter-sweep panel). */
export class XYPlot extends BasePlot {
  private cfg: XYConfig = { title: '', xLabel: 'x', yLabel: 'y', xLog: false, yLog: false };
  private cfgSig = '';

  constructor() {
    super(290, 'Parameter sweep');
  }

  protected options() {
    const c = this.cfg;
    return {
      xSeries: { label: c.xLabel } as uPlot.Series,
      scales: {
        x: c.xLog ? { time: false, distr: 3 as const, log: 10 as const } : { time: false, range: xRangeLin },
        y: c.yLog ? { distr: 3 as const, log: 10 as const, range: yRangeLog } : { range: yRange },
      },
      axes: [
        axis(c.xLabel, c.xLog ? { values: logAxisValues } : {}),
        axis(c.yLog ? `${c.yLabel} (log)` : c.yLabel, c.yLog ? { size: 58, values: logAxisValues } : { size: 52 }),
      ],
      legend: { live: true },
      cursor: { drag: { x: true, y: false } },
    };
  }

  update(cfg: XYConfig, x: number[], series: XYSeries[]): void {
    const sig = `${cfg.xLabel}|${cfg.yLabel}|${cfg.xLog}|${cfg.yLog}`;
    if (sig !== this.cfgSig) {
      this.cfgSig = sig;
      this.clear(); // scale/axis changes require a fresh chart
    }
    this.cfg = cfg;
    this.title = cfg.title;
    const n = x.length;
    const tf = cfg.yLog ? positiveOnly : (a: (number | null)[]) => a;
    let xs: (number | null)[] = x.slice();
    if (cfg.xLog) xs = positiveOnly(xs);
    this.setData(
      series.map(({ data: _d, ...s }) => s),
      [xs, ...series.map((s) => tf(sanitize(s.data, n)))] as uPlot.AlignedData,
    );
  }

  reset(): void {
    this.clear();
    this.cfgSig = '';
  }
}
