import type { Motif, SweepOptions, SweepResult } from '../model/types';
import { DEFAULT_SWEEP } from '../model/defaults';
import { compileMotif, type CompiledMotif } from './rhs';
import { Dopri5 } from './solver';
import { validate } from './validate';

/** Per-level step budget; levels that do not settle (oscillators) stop here. */
export const SWEEP_STEPS_PER_LEVEL = 5000;
/** Tolerances used for sweeps (tighter than default so that integrator noise
 *  at large step sizes stays below the steady-state threshold). */
export const SWEEP_RTOL = 1e-10;
export const SWEEP_ATOL = 1e-15;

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
  const constMotif: Motif = { ...motif, input: { ...motif.input, signal: { ...motif.input.signal, type: 'constant' } } };
  const errors = validate(constMotif).filter((i) => i.level === 'error');
  if (errors.length) return { ...empty(), error: errors.map((e) => e.message).join('; ') };
  if (!(o.levelMin > 0) || !(o.levelMax > o.levelMin) || !(o.nLevels >= 2) || !(o.tMax > 0)) {
    return { ...empty(), error: 'sweep options: need 0 < levelMin < levelMax, nLevels ≥ 2, tMax > 0' };
  }

  const levels = logLevels(o.levelMin, o.levelMax, o.nLevels);
  const L = levels.length;
  const model = compileMotif(motif, { ...motif.input.signal, type: 'constant' });
  const n = model.n;
  const solver = new Dopri5(model.rhs, n);
  const rtol = Math.min(motif.sim.rtol, SWEEP_RTOL);
  const atol = Math.min(motif.sim.atol, SWEEP_ATOL);
  const fwd = Array.from({ length: n }, () => new Array<number>(L).fill(NaN));
  const bwd = Array.from({ length: n }, () => new Array<number>(L).fill(NaN));
  const cf = new Array<boolean>(L).fill(false);
  const cb = new Array<boolean>(L).fill(false);
  let ok = true;
  let error: string | undefined;

  // forward: low -> high, starting from the motif's initial condition
  let y: Float64Array = Float64Array.from(model.y0);
  for (let k = 0; k < L && ok; k++) {
    const r = runToSteady(model, solver, levels[k], y, o.tMax, rtol, atol);
    if (!r.ok) {
      ok = false;
      error = `forward sweep at level ${levels[k].toPrecision(3)}: ${r.error}`;
      break;
    }
    y = r.y;
    cf[k] = r.converged;
    for (let i = 0; i < n; i++) fwd[i][k] = y[i];
  }
  // backward: high -> low, continuing from the forward end state
  for (let k = L - 1; k >= 0 && ok; k--) {
    const r = runToSteady(model, solver, levels[k], y, o.tMax, rtol, atol);
    if (!r.ok) {
      ok = false;
      error = `backward sweep at level ${levels[k].toPrecision(3)}: ${r.error}`;
      break;
    }
    y = r.y;
    cb[k] = r.converged;
    for (let i = 0; i < n; i++) bwd[i][k] = y[i];
  }

  const forward: Record<string, number[]> = {};
  const backward: Record<string, number[]> = {};
  model.ids.forEach((id, i) => {
    forward[id] = fwd[i];
    backward[id] = bwd[i];
  });
  const res: SweepResult = { ok, levels, forward, backward, converged: { forward: cf, backward: cb } };
  if (error) res.error = error;
  return res;
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}
