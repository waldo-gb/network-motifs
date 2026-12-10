import type { Motif, SimResult } from '../model/types';
import { inputAt, mergedBreakpoints } from './input';
import { compileMotif } from './rhs';
import { occFractions, occRegulators, occStates, stateActivity, stateLogCoop } from './occupancy';
import { Dopri5 } from './solver';
import { validate } from './validate';

export const MAX_STEPS = 200_000;
/** Extra step budget per signal breakpoint (see simulate). */
export const STEPS_PER_PIECE = 100;

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Max step size per SPEC §2: tEnd/50, and ≤ period/20 for any sine input (legacy I or input node). */
export function maxStep(motif: Motif, tEnd: number): number {
  let hmax = tEnd / 50;
  const s = motif.input.signal;
  if (s.type === 'sine' && motif.input.nodeId != null && s.period > 0) hmax = Math.min(hmax, s.period / 20);
  for (const nd of motif.nodes)
    if (nd.kind === 'input' && nd.signal?.type === 'sine' && nd.signal.period > 0) hmax = Math.min(hmax, nd.signal.period / 20);
  return hmax;
}

/** Fractions of every binding state of each OCCUPANCY node on the grid (keys as in OccupancyParams). */
export function occupancyOnGrid(
  motif: Motif,
  t: number[],
  y: Record<string, number[]>,
  input: number[],
): Record<string, Record<string, number[]>> {
  const out: Record<string, Record<string, number[]>> = {};
  for (const nd of motif.nodes) {
    if (nd.logic !== 'OCCUPANCY' || nd.kind === 'input') continue;
    const regs = occRegulators(motif, nd);
    const states = occStates(regs);
    if (!states.length) continue;
    const logC = states.map((st) => stateLogCoop(nd, regs, st));
    const act = states.map((st) => stateActivity(nd, st));
    const series = states.map(() => new Array<number>(t.length));
    const x = new Float64Array(regs.length);
    const fr = new Float64Array(states.length);
    for (let j = 0; j < t.length; j++) {
      regs.forEach((r, i) => {
        x[i] = r.fromId === null ? input[j] : y[r.fromId][j];
      });
      occFractions(regs, states, logC, act, x, fr);
      for (let s = 0; s < states.length; s++) series[s][j] = fr[s];
    }
    const rec: Record<string, number[]> = {};
    states.forEach((st, s) => {
      rec[st.key] = series[s];
    });
    out[nd.id] = rec;
  }
  return out;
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

const fmtT = (t: number) => String(parseFloat(t.toPrecision(4)));

export function simulate(motif: Motif, debug?: SimulateDebug): SimResult {
  const t0 = now();
  const stats = { steps: 0, rejected: 0, rhsEvals: 0, ms: 0 };
  const errors = validate(motif).filter((i) => i.level === 'error');
  if (errors.length) {
    const y: Record<string, number[]> = {};
    for (const nd of motif.nodes ?? []) y[nd.id] = [];
    return { ok: false, error: errors.map((e) => e.message).join('; '), t: [], y, input: [], occupancy: {}, stats };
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
  const cuts = [0, ...mergedBreakpoints(model.signals, 0, tEnd), tEnd];
  const stepTimes = debug?.stepTimes;
  const sampleTimes = debug?.sampleTimes ?? [];
  const samples: (number[] | null)[] = sampleTimes.map((s) => (s === 0 ? Array.from(model.y0) : null));
  if (debug) debug.samples = samples;

  let ok = true;
  let error: string | undefined;
  let yCur: ArrayLike<number> = model.y0;
  // Each piece restarts the integrator at a discontinuity (Hairer's hinit, as in v1). Error control,
  // not the restart, dominates the cost per piece (carrying the last step size over saved < 5 %),
  // so the step budget grows with the number of pieces instead; v1 results are unchanged (the budget only matters when it is exhausted).
  const nPieces = cuts.length - 1;
  const budget = MAX_STEPS + STEPS_PER_PIECE * (nPieces - 1);

  for (let p = 0; p + 1 < cuts.length; p++) {
    const a = cuts[p];
    const b = cuts[p + 1];
    model.setPiece(a, b);
    const st = solver.integrate(
      a,
      yCur,
      b,
      { rtol, atol, hmax, maxSteps: budget - stats.steps - stats.rejected },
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
      error =
        st.maxStepsReached && nPieces > 1000
          ? `Too many signal switches: ${nPieces - 1} input breakpoints need more than ${budget} integration steps (stopped at t=${fmtT(st.t)}). Use a longer square-wave period, fewer steps or a shorter tEnd (or faster/stiff rates may be the cause).`
          : st.error;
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
  // input nodes: value = signal(t) (their state-vector entry is not integrated)
  motif.nodes.forEach((nd, i) => {
    if (!model.isInput[i]) return;
    y[nd.id] = t.map((s) => inputAt(nd.signal, s));
    samples.forEach((smp, q) => {
      if (smp) smp[i] = inputAt(nd.signal, sampleTimes[q]);
    });
  });
  const occupancy = occupancyOnGrid(motif, t, y, input);
  stats.ms = now() - t0;
  return ok ? { ok, t, y, input, occupancy, stats } : { ok, error, t, y, input, occupancy, stats };
}
