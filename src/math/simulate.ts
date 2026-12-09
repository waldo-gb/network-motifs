import type { Motif, SimResult } from '../model/types';
import { breakpoints, inputAt, isPiecewiseConstant } from './input';
import { compileMotif } from './rhs';
import { Dopri5 } from './solver';
import { validate } from './validate';

export const MAX_STEPS = 200_000;

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Max step size per SPEC §2: tEnd/50, and ≤ period/20 for sine input. */
export function maxStep(motif: Motif, tEnd: number): number {
  let hmax = tEnd / 50;
  const s = motif.input.signal;
  if (s.type === 'sine' && motif.input.nodeId != null && s.period > 0) hmax = Math.min(hmax, s.period / 20);
  return hmax;
}

/** Uniform output grid: t_j = j·tEnd/(N−1), t_0 = 0, t_{N−1} = tEnd exactly. */
export function grid(tEnd: number, nPoints: number): Float64Array {
  const N = Math.max(2, Math.floor(nPoints));
  const t = new Float64Array(N);
  for (let j = 0; j < N; j++) t[j] = (j * tEnd) / (N - 1);
  t[N - 1] = tEnd;
  return t;
}

export interface SimulateDebug {
  /** If given, accepted step end times are pushed here (for tests). */
  stepTimes?: number[];
  /**
   * Times at which the exact (solver) state is wanted. On return `samples[i]`
   * holds the state at sampleTimes[i] (node order), from the accepted step
   * that ends there or from DOPRI5 dense output — never from the output grid.
   * Breakpoints (tOn/tOff) are step ends, so samples there are exact. Times
   * outside [0, tEnd] or not reached (failed run) give null.
   */
  sampleTimes?: number[];
  samples?: (number[] | null)[];
}

export function simulate(motif: Motif, debug?: SimulateDebug): SimResult {
  const t0 = now();
  const stats = { steps: 0, rejected: 0, rhsEvals: 0, ms: 0 };
  const errors = validate(motif).filter((i) => i.level === 'error');
  if (errors.length) {
    const y: Record<string, number[]> = {};
    for (const nd of motif.nodes ?? []) y[nd.id] = [];
    return { ok: false, error: errors.map((e) => e.message).join('; '), t: [], y, input: [], stats };
  }

  const { tEnd, nPoints, rtol, atol } = motif.sim;
  const signal = motif.input.signal;
  const model = compileMotif(motif);
  const n = model.n;
  const tg = grid(tEnd, nPoints);
  const N = tg.length;
  const yg: Float64Array[] = Array.from({ length: n }, () => new Float64Array(N));
  for (let i = 0; i < n; i++) yg[i][0] = model.y0[i];
  let j = 1; // next grid index to fill

  const solver = new Dopri5(model.rhs, n);
  const tmp = new Float64Array(n);
  const hmax = maxStep(motif, tEnd);
  const cuts = [0, ...breakpoints(signal, 0, tEnd), tEnd];
  const piecewise = isPiecewiseConstant(signal);
  const stepTimes = debug?.stepTimes;
  const sampleTimes = debug?.sampleTimes ?? [];
  const samples: (number[] | null)[] = sampleTimes.map((s) => (s === 0 ? Array.from(model.y0) : null));
  if (debug) debug.samples = samples;

  let ok = true;
  let error: string | undefined;
  let yCur: ArrayLike<number> = model.y0;

  for (let p = 0; p + 1 < cuts.length; p++) {
    const a = cuts[p];
    const b = cuts[p + 1];
    if (piecewise) model.useConstantInput(inputAt(signal, 0.5 * (a + b)));
    else model.useSignal();
    const st = solver.integrate(
      a,
      yCur,
      b,
      { rtol, atol, hmax, maxSteps: MAX_STEPS - stats.steps - stats.rejected },
      (info) => {
        if (stepTimes) stepTimes.push(info.t);
        for (let q = 0; q < sampleTimes.length; q++) {
          const s = sampleTimes[q];
          if (samples[q] || !(s > info.tOld && s <= info.t)) continue;
          if (s === info.t) samples[q] = Array.from(info.y);
          else {
            info.dense(s, tmp);
            samples[q] = Array.from(tmp);
          }
        }
        while (j < N && tg[j] <= info.t) {
          if (tg[j] === info.t) for (let i = 0; i < n; i++) yg[i][j] = info.y[i];
          else {
            info.dense(tg[j], tmp);
            for (let i = 0; i < n; i++) yg[i][j] = tmp[i];
          }
          j++;
        }
      },
    );
    stats.steps += st.steps;
    stats.rejected += st.rejected;
    stats.rhsEvals += st.rhsEvals;
    if (!st.ok) {
      ok = false;
      error = st.error;
      break;
    }
    yCur = solver.state;
  }
  if (ok) {
    // guard against round-off leaving the final grid point(s) unfilled
    const yEnd = solver.state;
    for (; j < N; j++) for (let i = 0; i < n; i++) yg[i][j] = yEnd[i];
  }

  const len = ok ? N : j;
  const t = Array.from(tg.subarray(0, len));
  const y: Record<string, number[]> = {};
  model.ids.forEach((id, i) => {
    y[id] = Array.from(yg[i].subarray(0, len));
  });
  const input = t.map((s) => inputAt(signal, s));
  stats.ms = now() - t0;
  return ok ? { ok, t, y, input, stats } : { ok, error, t, y, input, stats };
}
