// Dormand–Prince RK5(4) (DOPRI5) with PI step-size control and 4th-order dense
// output, following Hairer, Nørsett & Wanner, "Solving ODEs I" (dopri5.f).
import type { Rhs } from './rhs';

// Butcher tableau
const C2 = 1 / 5, C3 = 3 / 10, C4 = 4 / 5, C5 = 8 / 9;
const A21 = 1 / 5;
const A31 = 3 / 40, A32 = 9 / 40;
const A41 = 44 / 45, A42 = -56 / 15, A43 = 32 / 9;
const A51 = 19372 / 6561, A52 = -25360 / 2187, A53 = 64448 / 6561, A54 = -212 / 729;
const A61 = 9017 / 3168, A62 = -355 / 33, A63 = 46732 / 5247, A64 = 49 / 176, A65 = -5103 / 18656;
const A71 = 35 / 384, A73 = 500 / 1113, A74 = 125 / 192, A75 = -2187 / 6784, A76 = 11 / 84;
// Error coefficients (5th − 4th order)
const E1 = 71 / 57600, E3 = -71 / 16695, E4 = 71 / 1920, E5 = -17253 / 339200, E6 = 22 / 525, E7 = -1 / 40;
// Dense output
const D1 = -12715105075 / 11282082432, D3 = 87487479700 / 32700410799, D4 = -10690763975 / 1880347072,
  D5 = 701980252875 / 199316789632, D6 = -1453857185 / 822651844, D7 = 69997945 / 29380423;

// Step control (dopri5.f defaults)
const SAFE = 0.9;
// Step-ratio bounds as in dopri5.f: 0.2 ≤ hnew/h ≤ 10, i.e. the divisor
// fac = h/hnew is clamped to [1/FAC2, 1/FAC1] = [0.1, 5].
const FAC1 = 0.2; // lower bound on hnew/h
const FAC2 = 10.0; // upper bound on hnew/h
const BETA = 0.04;
const EXPO1 = 0.2 - BETA * 0.75;
const FACC1 = 1 / FAC1;
const FACC2 = 1 / FAC2;

export const STIFF_HINT = 'possibly stiff — try smaller n or larger rates';

export interface SolverOptions {
  rtol: number;
  atol: number;
  hmax: number;
  maxSteps: number; // remaining step budget for this call
  h0?: number; // initial step guess (0/undefined → automatic)
}

export interface StepInfo {
  tOld: number;
  t: number;
  h: number;
  y: Float64Array; // state at t (read-only; reused buffer)
  dydt: Float64Array; // f(t, y) (FSAL)
  /** Dense output at time s ∈ [tOld, t], written into out. */
  dense: (s: number, out: Float64Array) => void;
}

export interface SolveStatus {
  ok: boolean;
  error?: string;
  t: number; // time reached
  steps: number;
  rejected: number;
  rhsEvals: number;
  lastH: number;
  stopped: boolean; // onStep requested stop
  maxStepsReached: boolean;
}

/**
 * Reusable DOPRI5 integrator for a fixed dimension. All work arrays are
 * allocated once; integrate() does not allocate per step.
 */
export class Dopri5 {
  readonly n: number;
  private rhs: Rhs;
  private k1: Float64Array; private k2: Float64Array; private k3: Float64Array;
  private k4: Float64Array; private k5: Float64Array; private k6: Float64Array;
  private k7: Float64Array;
  private y: Float64Array; private y1: Float64Array; private ysti: Float64Array;
  private r1: Float64Array; private r2: Float64Array; private r3: Float64Array;
  private r4: Float64Array; private r5: Float64Array;
  private denseT0 = 0;
  private denseH = 1;
  private info: StepInfo;

  constructor(rhs: Rhs, n: number) {
    this.n = n;
    this.rhs = rhs;
    const mk = () => new Float64Array(n);
    this.k1 = mk(); this.k2 = mk(); this.k3 = mk(); this.k4 = mk();
    this.k5 = mk(); this.k6 = mk(); this.k7 = mk();
    this.y = mk(); this.y1 = mk(); this.ysti = mk();
    this.r1 = mk(); this.r2 = mk(); this.r3 = mk(); this.r4 = mk(); this.r5 = mk();
    const dense = (s: number, out: Float64Array) => {
      const th = (s - this.denseT0) / this.denseH;
      const th1 = 1 - th;
      const { r1, r2, r3, r4, r5 } = this;
      for (let i = 0; i < this.n; i++) {
        out[i] = r1[i] + th * (r2[i] + th1 * (r3[i] + th * (r4[i] + th1 * r5[i])));
      }
    };
    this.info = { tOld: 0, t: 0, h: 0, y: this.y, dydt: this.k1, dense };
  }

  private norm(e: Float64Array, a: Float64Array, b: Float64Array, rtol: number, atol: number): number {
    let s = 0;
    for (let i = 0; i < this.n; i++) {
      const sk = atol + rtol * Math.max(Math.abs(a[i]), Math.abs(b[i]));
      const q = e[i] / sk;
      s += q * q;
    }
    return this.n > 0 ? Math.sqrt(s / this.n) : 0;
  }

  /** Hairer's initial step heuristic (hinit). */
  private initialStep(t: number, y: Float64Array, f0: Float64Array, hmax: number, rtol: number, atol: number): number {
    const n = this.n;
    let dnf = 0, dny = 0;
    for (let i = 0; i < n; i++) {
      const sk = atol + rtol * Math.abs(y[i]);
      dnf += (f0[i] / sk) ** 2;
      dny += (y[i] / sk) ** 2;
    }
    let h = dnf <= 1e-10 || dny <= 1e-10 ? 1e-6 : Math.sqrt(dny / dnf) * 0.01;
    h = Math.min(h, hmax);
    const y1 = this.ysti, f1 = this.k2;
    for (let i = 0; i < n; i++) y1[i] = y[i] + h * f0[i];
    this.rhs(t + h, y1, f1);
    let der2 = 0;
    for (let i = 0; i < n; i++) {
      const sk = atol + rtol * Math.abs(y[i]);
      der2 += ((f1[i] - f0[i]) / sk) ** 2;
    }
    der2 = Math.sqrt(der2) / h;
    const der12 = Math.max(Math.abs(der2), Math.sqrt(dnf));
    const h1 = der12 <= 1e-15 ? Math.max(1e-6, h * 1e-3) : Math.pow(0.01 / der12, 1 / 5);
    h = Math.min(100 * h, h1, hmax);
    // Floor well above the underflow test (0.1·h ≤ |t|·eps): restarting at a late breakpoint with
    // y ≈ 0 and a large f0 otherwise gives h ≈ 1e-12 and an immediate "step size underflow".
    h = Math.max(h, Math.min(1e3 * 2.220446049250313e-16 * Math.max(Math.abs(t), 1), hmax));
    return Number.isFinite(h) && h > 0 ? h : Math.min(1e-6, hmax);
  }

  /**
   * Integrate from (t0, y0) to t1, landing exactly on t1. y0 is copied.
   * onStep is called after every accepted step; return true to stop early.
   * On return the final state is available via `state`.
   */
  integrate(
    t0: number,
    y0: ArrayLike<number>,
    t1: number,
    opts: SolverOptions,
    onStep?: (s: StepInfo) => boolean | void,
  ): SolveStatus {
    const n = this.n;
    const { rtol, atol, maxSteps } = opts;
    const hmax = Math.min(opts.hmax, t1 - t0);
    const { k1, k2, k3, k4, k5, k6, k7, y, y1, ysti } = this;
    const rhs = this.rhs;
    for (let i = 0; i < n; i++) y[i] = y0[i];
    const st: SolveStatus = { ok: true, t: t0, steps: 0, rejected: 0, rhsEvals: 0, lastH: 0, stopped: false, maxStepsReached: false };
    if (!(t1 > t0)) return st;
    for (let i = 0; i < n; i++) if (!Number.isFinite(y[i])) {
      st.ok = false;
      st.error = `non-finite initial value at t=${fmtT(t0)}`;
      return st;
    }

    rhs(t0, y, k1);
    st.rhsEvals++;
    let h = opts.h0 && opts.h0 > 0 ? Math.min(opts.h0, hmax) : this.initialStep(t0, y, k1, hmax, rtol, atol);
    if (!opts.h0) st.rhsEvals++;
    let t = t0;
    let facold = 1e-4;
    let rejectLast = false;
    let last = false;
    let nonFiniteSeen = false;

    for (;;) {
      if (st.steps + st.rejected >= maxSteps) {
        st.ok = false;
        st.maxStepsReached = true;
        st.error = `maximum number of steps exceeded at t=${fmtT(t)} (${STIFF_HINT})`;
        st.t = t;
        break;
      }
      if (0.1 * h <= Math.max(Math.abs(t), 1) * 2.220446049250313e-16 || !(h > 0)) {
        st.ok = false;
        st.error = nonFiniteSeen
          ? `non-finite values (NaN/Infinity) near t=${fmtT(t)} — ${STIFF_HINT}`
          : `step size underflow at t=${fmtT(t)} (${STIFF_HINT})`;
        st.t = t;
        break;
      }
      if (t + 1.01 * h - t1 > 0) {
        h = t1 - t;
        last = true;
      } else last = false;

      // stages
      for (let i = 0; i < n; i++) y1[i] = y[i] + h * A21 * k1[i];
      rhs(t + C2 * h, y1, k2);
      for (let i = 0; i < n; i++) y1[i] = y[i] + h * (A31 * k1[i] + A32 * k2[i]);
      rhs(t + C3 * h, y1, k3);
      for (let i = 0; i < n; i++) y1[i] = y[i] + h * (A41 * k1[i] + A42 * k2[i] + A43 * k3[i]);
      rhs(t + C4 * h, y1, k4);
      for (let i = 0; i < n; i++) y1[i] = y[i] + h * (A51 * k1[i] + A52 * k2[i] + A53 * k3[i] + A54 * k4[i]);
      rhs(t + C5 * h, y1, k5);
      for (let i = 0; i < n; i++)
        ysti[i] = y[i] + h * (A61 * k1[i] + A62 * k2[i] + A63 * k3[i] + A64 * k4[i] + A65 * k5[i]);
      const tph = last ? t1 : t + h;
      rhs(tph, ysti, k6);
      for (let i = 0; i < n; i++)
        y1[i] = y[i] + h * (A71 * k1[i] + A73 * k3[i] + A74 * k4[i] + A75 * k5[i] + A76 * k6[i]);
      rhs(tph, y1, k7);
      st.rhsEvals += 6;
      // error estimate (reuse k2 as buffer)
      for (let i = 0; i < n; i++)
        k2[i] = h * (E1 * k1[i] + E3 * k3[i] + E4 * k4[i] + E5 * k5[i] + E6 * k6[i] + E7 * k7[i]);
      const err = this.norm(k2, y, y1, rtol, atol);

      if (!Number.isFinite(err)) {
        // NaN/Inf produced: shrink hard and retry
        nonFiniteSeen = true;
        st.rejected++;
        h *= 0.1;
        rejectLast = true;
        continue;
      }

      const fac11 = Math.pow(err, EXPO1);
      let fac = fac11 / Math.pow(facold, BETA);
      fac = Math.max(FACC2, Math.min(FACC1, fac / SAFE));
      let hnew = h / fac;

      if (err <= 1) {
        facold = Math.max(err, 1e-4);
        st.steps++;
        // dense output coefficients
        const { r1, r2, r3, r4, r5 } = this;
        for (let i = 0; i < n; i++) {
          const ydiff = y1[i] - y[i];
          const bspl = h * k1[i] - ydiff;
          r1[i] = y[i];
          r2[i] = ydiff;
          r3[i] = bspl;
          r4[i] = ydiff - h * k7[i] - bspl;
          r5[i] = h * (D1 * k1[i] + D3 * k3[i] + D4 * k4[i] + D5 * k5[i] + D6 * k6[i] + D7 * k7[i]);
        }
        this.denseT0 = t;
        this.denseH = h;
        // FSAL
        for (let i = 0; i < n; i++) {
          k1[i] = k7[i];
          y[i] = y1[i];
        }
        const tOld = t;
        t = tph;
        let finite = true;
        for (let i = 0; i < n; i++) if (!Number.isFinite(y[i])) finite = false;
        if (!finite) {
          st.ok = false;
          st.error = `non-finite values (NaN/Infinity) at t=${fmtT(t)} — ${STIFF_HINT}`;
          st.t = tOld;
          break;
        }
        if (Math.abs(hnew) > hmax) hnew = hmax;
        if (rejectLast) hnew = Math.min(hnew, h);
        rejectLast = false;
        st.lastH = h;
        if (onStep) {
          const info = this.info;
          info.tOld = tOld;
          info.t = t;
          info.h = h;
          if (onStep(info)) {
            st.stopped = true;
            break;
          }
        }
        if (last) break;
        h = hnew;
      } else {
        hnew = h / Math.min(FACC1, fac11 / SAFE);
        rejectLast = true;
        st.rejected++;
        h = hnew;
      }
    }
    if (st.ok) st.t = t;
    return st;
  }

  /** State after the last integrate() call. */
  get state(): Float64Array {
    return this.y;
  }
}

function fmtT(t: number): string {
  return Number(t.toPrecision(6)).toString();
}
