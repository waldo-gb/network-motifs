import type { Motif, ParamRef, SweepOptions, SweepResult } from '../model/types';
import { DEFAULT_SWEEP } from '../model/defaults';
import { compileMotif, type CompiledMotif } from './rhs';
import { steadyValue } from './input';
import { Dopri5 } from './solver';
import { validate } from './validate';
import { setParam } from './params';

/** Per-level step budget; levels that do not settle (oscillators) stop here. */
export const SWEEP_STEPS_PER_LEVEL = 5000;
/** Tolerances used for sweeps (tighter than default so that integrator noise
 *  at large step sizes stays below the steady-state threshold). */
export const SWEEP_RTOL = 1e-10;
export const SWEEP_ATOL = 1e-15;

/** Linearly spaced values from min to max (inclusive). */
export function linLevels(min: number, max: number, count: number): number[] {
  const N = Math.max(1, Math.floor(count));
  if (N === 1) return [min];
  const out: number[] = [];
  for (let i = 0; i < N; i++) out.push(min + ((max - min) * i) / (N - 1));
  out[N - 1] = max;
  return out;
}

/** Log-spaced levels from min to max (inclusive). */
export function logLevels(min: number, max: number, count: number): number[] {
  const N = Math.max(1, Math.floor(count));
  if (N === 1) return [min];
  const a = Math.log10(min);
  const b = Math.log10(max);
  const out: number[] = [];
  for (let i = 0; i < N; i++) out.push(Math.pow(10, a + ((b - a) * i) / (N - 1)));
  out[0] = min;
  out[N - 1] = max;
  return out;
}

interface SteadyResult {
  ok: boolean;
  converged: boolean;
  error?: string;
  y: Float64Array;
}

/**
 * Steady-state test (per component, relative).
 *
 * For node i, dY_i/dt = P_i − r_i·Y_i with r_i = α_i + Σ_sinks k·x the
 * effective first-order loss rate, so |f_i|/r_i estimates the distance of Y_i
 * from its (quasi-)steady value. We require that distance to be below
 * SS_RTOL·|Y_i| + SS_ATOL for every component:
 *     |f_i| < r_i·(SS_RTOL·|Y_i| + SS_ATOL).
 * Unlike an absolute test, this resolves tiny steady states (e.g. 1e-7) to
 * ~1e-6 relative accuracy. For a node with r_i = 0 (pure integrator, no
 * natural time scale) r_i = 1 is used. Sweeps integrate with rtol 1e-10 and
 * atol 1e-15 so integrator noise stays below this threshold.
 */
export const SS_RTOL = 1e-8;
export const SS_ATOL = 1e-30; // only needs to be > 0 so f = 0 at y = 0 passes the strict <
function isSteady(y: ArrayLike<number>, f: ArrayLike<number>, r: Float64Array): boolean {
  for (let i = 0; i < y.length; i++) {
    const ri = r[i] > 0 ? r[i] : 1;
    if (!(Math.abs(f[i]) < ri * (SS_RTOL * Math.abs(y[i]) + SS_ATOL))) return false;
  }
  return true;
}

/** Integrate with constant input from y0 until steady state or t > tMax. */
export function runToSteady(
  model: CompiledMotif,
  solver: Dopri5,
  level: number,
  y0: ArrayLike<number>,
  tMax: number,
  rtol: number,
  atol: number,
): SteadyResult {
  model.useConstantInput(level);
  const n = model.n;
  const f0 = new Float64Array(n);
  const r = new Float64Array(n);
  model.rhs(0, Float64Array.from(y0), f0);
  model.lossRates(0, y0, r);
  if (isSteady(y0, f0, r)) return { ok: true, converged: true, y: Float64Array.from(y0) };
  let converged = false;
  const st = solver.integrate(0, y0, tMax, { rtol, atol, hmax: tMax / 50, maxSteps: SWEEP_STEPS_PER_LEVEL }, (info) => {
    model.lossRates(info.t, info.y, r);
    if (isSteady(info.y, info.dydt, r)) {
      converged = true;
      return true;
    }
    return false;
  });
  // Running out of the per-level step budget (e.g. an oscillator) is not an
  // error: the level is simply reported as not converged.
  if (st.maxStepsReached) return { ok: true, converged: false, y: Float64Array.from(solver.state) };
  return { ok: st.ok, converged, error: st.error, y: Float64Array.from(solver.state) };
}

/** The motif with a constant input (what steady-state sweeps integrate). */
export function constantInputMotif(motif: Motif): Motif {
  return { ...motif, input: { ...motif.input, signal: { ...motif.input.signal, type: 'constant' } } };
}

export interface ContinuationResult {
  ids: string[];
  forward: number[][]; // [node][point]
  backward: number[][];
  convergedForward: boolean[];
  convergedBackward: boolean[];
  /** Readable messages for points where the integrator failed (entries are NaN). */
  failures: string[];
  /** Number of (point, direction) runs that failed, out of 2·values.length. */
  failedRuns: number;
  /** Number of (point, direction) runs that diverged (NaN entries, not failures). */
  divergedRuns: number;
}

/** Unconverged states beyond this magnitude are treated as divergent. */
export const DIVERGENCE_LIMIT = 1e12;

function diverged(y: ArrayLike<number>): boolean {
  for (let i = 0; i < y.length; i++) if (!Number.isFinite(y[i]) || Math.abs(y[i]) > DIVERGENCE_LIMIT) return true;
  return false;
}

/**
 * Steady-state continuation core shared by the input-level sweep and the
 * generalized parameter sweep. For every value a deep copy of the motif gets
 * the parameter set and is run with every signal held at its steady value (SPEC §7.1) to steady
 * state. Forward: ascending values, starting from the motif's x0; backward:
 * descending, starting from the forward end state. A failed point gives NaN
 * and the continuation proceeds from the last good state.
 */
export function steadyContinuation(
  motif: Motif,
  ref: ParamRef,
  values: number[],
  tMax: number,
  label = 'value',
): ContinuationResult {
  const L = values.length;
  const models: CompiledMotif[] = [];
  const solvers: Dopri5[] = [];
  for (const v of values) {
    const copy: Motif = structuredClone(motif);
    setParam(copy, ref, v);
    const m = compileMotif(copy, { ...copy.input.signal, type: 'constant', level: steadyValue(copy.input.signal) });
    m.useSteadyInputs(); // legacy I and input nodes at their steady value (SPEC §7.1)
    models.push(m);
    solvers.push(new Dopri5(m.rhs, m.n));
  }
  const n = motif.nodes.length;
  const ids = motif.nodes.map((v) => v.id);
  const rtol = Math.min(motif.sim.rtol, SWEEP_RTOL);
  const atol = Math.min(motif.sim.atol, SWEEP_ATOL);
  const fwd = Array.from({ length: n }, () => new Array<number>(L).fill(NaN));
  const bwd = Array.from({ length: n }, () => new Array<number>(L).fill(NaN));
  const cf = new Array<boolean>(L).fill(false);
  const cb = new Array<boolean>(L).fill(false);
  const failures: string[] = [];
  let failedRuns = 0;
  let divergedRuns = 0;

  const run = (k: number, y: Float64Array, out: number[][], conv: boolean[], dir: string): Float64Array => {
    const m = models[k];
    const r = runToSteady(m, solvers[k], m.input(0), y, tMax, rtol, atol);
    if (!r.converged && diverged(r.y)) {
      // grows without bound (e.g. α = 0 with production, runaway positive
      // feedback): no steady state — NaN, continue from the last good state
      divergedRuns++;
      return y;
    }
    if (!r.ok) {
      failedRuns++;
      failures.push(`${dir} at ${label} = ${values[k].toPrecision(3)}: ${r.error}`);
      return y;
    }
    conv[k] = r.converged;
    for (let i = 0; i < n; i++) out[i][k] = m.isInput[i] ? steadyValue(m.signals[m.slotOf[i]]) : r.y[i];
    return r.y;
  };

  let y: Float64Array = L ? Float64Array.from(models[0].y0) : new Float64Array(n);
  for (let k = 0; k < L; k++) y = run(k, y, fwd, cf, 'forward');
  for (let k = L - 1; k >= 0; k--) y = run(k, y, bwd, cb, 'backward');
  return { ids, forward: fwd, backward: bwd, convergedForward: cf, convergedBackward: cb, failures, failedRuns, divergedRuns };
}

/** Summary of per-point failures, or undefined if none. */
export function failureSummary(failures: string[], total: number): string | undefined {
  if (!failures.length) return undefined;
  return `${failures.length} of ${total} runs failed (NaN entries); first: ${failures[0]}`;
}

/** Combined error/note text for a steady continuation, or undefined. */
export function continuationSummary(c: ContinuationResult, total: number): string | undefined {
  const parts: string[] = [];
  if (c.divergedRuns) parts.push(`${c.divergedRuns} value${c.divergedRuns === 1 ? '' : 's'} diverge (shown as gaps)`);
  const f = failureSummary(c.failures, total);
  if (f) parts.push(f);
  return parts.length ? parts.join('; ') : undefined;
}

/** Input-level dose–response sweep (thin wrapper over steadyContinuation). */
export function sweep(motif: Motif, opts?: Partial<SweepOptions>): SweepResult {
  const o: SweepOptions = { ...DEFAULT_SWEEP, ...stripUndefined(opts ?? {}) };
  const empty = (): SweepResult => ({
    ok: false,
    levels: [],
    forward: {},
    backward: {},
    converged: { forward: [], backward: [] },
  });
  // The sweep always uses a constant input, so validate that version of the motif
  // (signal-specific checks such as the sine period must not block it).
  const errors = validate(constantInputMotif(motif)).filter((i) => i.level === 'error');
  if (errors.length) return { ...empty(), error: errors.map((e) => e.message).join('; ') };
  if (!(o.levelMin > 0) || !(o.levelMax > o.levelMin) || !(o.nLevels >= 2) || !(o.tMax > 0)) {
    return { ...empty(), error: 'sweep options: need 0 < levelMin < levelMax, nLevels ≥ 2, tMax > 0' };
  }
  const levels = logLevels(o.levelMin, o.levelMax, o.nLevels);
  const c = steadyContinuation(motif, { target: 'signal', key: 'level' }, levels, o.tMax, 'level');
  const forward: Record<string, number[]> = {};
  const backward: Record<string, number[]> = {};
  c.ids.forEach((id, i) => {
    forward[id] = c.forward[i];
    backward[id] = c.backward[i];
  });
  const res: SweepResult = {
    ok: c.failedRuns + c.divergedRuns < 2 * levels.length,
    levels,
    forward,
    backward,
    converged: { forward: c.convergedForward, backward: c.convergedBackward },
  };
  const err = continuationSummary(c, 2 * levels.length);
  if (err) res.error = err;
  return res;
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}
