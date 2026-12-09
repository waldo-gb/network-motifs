// Generalized parameter sweep (SPEC §6.2): steady state, time-course metrics, overlay.
import type { Motif, NodeMetrics, ParamInfo, ParamSweepOptions, ParamSweepResult, SimResult } from '../model/types';
import { DEFAULT_SWEEP } from '../model/defaults';
import { paramId, paramInfo, setParam } from './params';
import { simulate, type SimulateDebug } from './simulate';
import { constantInputMotif, continuationSummary, failureSummary, linLevels, logLevels, steadyContinuation } from './sweep';
import { validate } from './validate';

export const PARAM_SWEEP_POINTS = {
  steady: { min: 2, max: 200, default: 40 },
  metrics: { min: 2, max: 200, default: 40 },
  overlay: { min: 2, max: 12, default: 6 },
} as const;

export const METRIC_KEYS = ['final', 'peak', 'tPeak', 'trough', 't50', 'overshoot'] as const;

/**
 * Relative size below which |final − y(tRef)| counts as "no response"
 * (t50 is then NaN rather than an artefact of round-off).
 */
export const NO_RESPONSE_RTOL = 1e-9;

/** Reference time for t50/trough: tOn for step/pulse, else 0. */
export function referenceTime(motif: Motif): number {
  const s = motif.input.signal;
  return s.type === 'step' || s.type === 'pulse' ? s.tOn : 0;
}

/** Time of the reference "response" value: tOff for pulse (in-pulse plateau), else tEnd; ≤ tEnd. */
export function targetTime(motif: Motif): number {
  const s = motif.input.signal;
  const tEnd = motif.sim.tEnd;
  return s.type === 'pulse' ? Math.min(s.tOff, tEnd) : tEnd;
}

export interface Metrics {
  final: number;
  peak: number;
  tPeak: number;
  trough: number;
  t50: number;
  overshoot: number;
}

/** Relative tolerance defining tPeak: first time y ≥ peak − PEAK_RTOL·|peak|. */
export const PEAK_RTOL = 1e-6;

/**
 * Metrics of one node's time course (definitions: types.ts NodeMetrics).
 * t, y: uniform output grid. yRef = exact state at tRef, yTarget = exact state
 * at tTarget (both from the solver, not grid interpolation; null if unknown).
 */
export function computeMetrics(
  t: number[],
  y: number[],
  tRef: number,
  yRef: number | null,
  tTarget: number,
  yTarget: number | null,
): Metrics {
  const N = t.length;
  const nan: Metrics = { final: NaN, peak: NaN, tPeak: NaN, trough: NaN, t50: NaN, overshoot: NaN };
  if (N === 0) return nan;
  const final = y[N - 1];
  let peak = -Infinity;
  for (let j = 0; j < N; j++) if (y[j] > peak) peak = y[j];
  const thr = peak - PEAK_RTOL * Math.abs(peak);
  let tPeak = NaN;
  for (let j = 0; j < N; j++)
    if (y[j] >= thr) {
      tPeak = t[j];
      break;
    }
  const out: Metrics = { ...nan, final, peak, tPeak };
  if (yRef === null || !(tRef <= t[N - 1])) return out;

  // trough over t ≥ tRef (including the exact state at tRef)
  let trough = yRef;
  for (let j = 0; j < N; j++) if (t[j] > tRef && y[j] < trough) trough = y[j];
  out.trough = trough;

  if (yTarget === null || !(tTarget > tRef)) return out;
  // overshoot: peak over [tRef, tTarget] relative to y(tTarget)
  let pk = Math.max(yRef, yTarget);
  for (let j = 0; j < N; j++) if (t[j] > tRef && t[j] < tTarget && y[j] > pk) pk = y[j];
  out.overshoot = Math.max(0, (pk - yTarget) / Math.max(Math.abs(yTarget), 1e-12));

  // t50: first crossing of the midpoint between y(tRef) and y(tTarget), after tRef
  if (Math.abs(yTarget - yRef) > NO_RESPONSE_RTOL * Math.max(Math.abs(yTarget), Math.abs(yRef))) {
    const mid = 0.5 * (yRef + yTarget);
    let ta = tRef, ya = yRef;
    for (let j = 0; j < N; j++) {
      if (t[j] <= tRef) continue;
      const tb = t[j], yb = y[j];
      if ((ya - mid) * (yb - mid) <= 0 && yb !== ya) {
        out.t50 = ta + ((mid - ya) / (yb - ya)) * (tb - ta) - tRef;
        break;
      }
      ta = tb;
      ya = yb;
    }
  }
  return out;
}

function placeholderInfo(opts: ParamSweepOptions): ParamInfo {
  let id = 'unknown';
  try {
    id = paramId(opts.param);
  } catch {
    /* keep 'unknown' */
  }
  return {
    ref: opts.param,
    id,
    name: id,
    tex: '',
    group: '',
    value: NaN,
    scale: 'linear',
    defaultMin: NaN,
    defaultMax: NaN,
    hardMin: NaN,
    hardMax: NaN,
    steadyApplicable: false,
  };
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Sweeps one parameter. Never mutates `motif`. */
export function paramSweep(motif: Motif, opts: ParamSweepOptions): ParamSweepResult {
  if (!opts || typeof opts !== 'object' || !opts.param || typeof opts.param !== 'object') {
    return {
      ok: false,
      error: 'No parameter selected for the sweep.',
      mode: opts?.mode ?? 'steady',
      param: placeholderInfo({ param: null } as unknown as ParamSweepOptions),
      values: [],
    };
  }
  const mode = opts.mode;
  const fail = (error: string, param?: ParamInfo): ParamSweepResult => ({
    ok: false,
    error,
    mode,
    param: param ?? placeholderInfo(opts),
    values: [],
  });
  if (mode !== 'steady' && mode !== 'metrics' && mode !== 'overlay')
    return fail(`Unknown sweep mode ${JSON.stringify(mode)} (use steady, metrics or overlay).`);

  let info: ParamInfo;
  try {
    info = paramInfo(motif, opts.param);
  } catch (e) {
    return fail((e as Error).message);
  }

  // model validity (steady: constant-input version, like the dose–response sweep)
  const base = mode === 'steady' ? constantInputMotif(motif) : motif;
  const errors = validate(base).filter((i) => i.level === 'error');
  if (errors.length) return fail(errors.map((e) => e.message).join('; '), info);

  // options
  const bounds = PARAM_SWEEP_POINTS[mode];
  const { min, max, nPoints, scale } = opts;
  if (!Number.isInteger(nPoints) || nPoints < bounds.min || nPoints > bounds.max)
    return fail(`Number of points must be a whole number from ${bounds.min} to ${bounds.max} for ${mode} mode.`, info);
  if (!isNum(min) || !isNum(max)) return fail('Sweep min and max must be finite numbers.', info);
  if (!(min < max)) return fail(`Sweep min (${min}) must be less than max (${max}).`, info);
  if (min < info.hardMin || max > info.hardMax)
    return fail(`Sweep range for ${info.name} must lie within [${info.hardMin}, ${info.hardMax}].`, info);
  if (scale !== 'log' && scale !== 'linear') return fail('Sweep scale must be "log" or "linear".', info);
  if (scale === 'log' && !(min > 0)) return fail('A log-scale sweep needs min > 0.', info);
  if (mode === 'steady' && !info.steadyApplicable)
    return fail(`${info.name} does not affect the constant-input steady state; use the metrics or overlay mode instead.`, info);
  const tMax = opts.tMax ?? DEFAULT_SWEEP.tMax;
  if (!isNum(tMax) || tMax <= 0) return fail('tMax must be a positive number.', info);

  const values = scale === 'log' ? logLevels(min, max, nPoints) : linLevels(min, max, nPoints);
  const ids = motif.nodes.map((n) => n.id);

  if (mode === 'steady') {
    const c = steadyContinuation(motif, opts.param, values, tMax, info.name);
    const forward: Record<string, number[]> = {};
    const backward: Record<string, number[]> = {};
    ids.forEach((id, i) => {
      forward[id] = c.forward[i];
      backward[id] = c.backward[i];
    });
    const res: ParamSweepResult = {
      ok: c.failedRuns + c.divergedRuns < 2 * values.length,
      mode,
      param: info,
      values,
      forward,
      backward,
      converged: { forward: c.convergedForward, backward: c.convergedBackward },
    };
    const err = continuationSummary(c, 2 * values.length);
    if (err) res.error = err;
    return res;
  }

  // metrics / overlay: one ordinary simulation per value on a deep copy
  const runs: SimResult[] = [];
  const samples: (number[] | null)[][] = [];
  const tRefs: number[] = [];
  const tTargets: number[] = [];
  const failures: string[] = [];
  for (const v of values) {
    const copy: Motif = structuredClone(motif);
    setParam(copy, opts.param, v);
    // tRef/tTarget per point (they move when tOn/tOff is the swept parameter)
    const tRef = referenceTime(copy);
    const tTarget = targetTime(copy);
    const debug: SimulateDebug = { sampleTimes: [tRef, tTarget] };
    const r = simulate(copy, mode === 'metrics' ? debug : undefined);
    if (!r.ok) failures.push(`${info.name} = ${v.toPrecision(3)}: ${r.error}`);
    runs.push(r);
    samples.push(debug.samples ?? [null, null]);
    tRefs.push(tRef);
    tTargets.push(tTarget);
  }
  const allFailed = failures.length === values.length;
  const error = failureSummary(failures, values.length);

  if (mode === 'overlay') {
    const res: ParamSweepResult = { ok: !allFailed, mode, param: info, values, runs };
    if (error) res.error = error;
    return res;
  }

  const metrics: Record<string, NodeMetrics> = {};
  for (const id of ids) metrics[id] = { final: [], peak: [], tPeak: [], trough: [], t50: [], overshoot: [] };
  runs.forEach((r, p) => {
    const [sRef, sTarget] = samples[p];
    ids.forEach((id, i) => {
      const m = r.ok
        ? computeMetrics(r.t, r.y[id], tRefs[p], sRef ? sRef[i] : null, tTargets[p], sTarget ? sTarget[i] : null)
        : null;
      for (const k of METRIC_KEYS) metrics[id][k].push(m ? m[k] : NaN);
    });
  });
  const res: ParamSweepResult = {
    ok: !allFailed,
    mode,
    param: info,
    values,
    metrics,
    tRef: referenceTime(motif),
    tTarget: targetTime(motif),
  };
  if (error) res.error = error;
  return res;
}
