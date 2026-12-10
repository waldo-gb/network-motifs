import type { InputSignal } from '../model/types';

const TWO_PI = 2 * Math.PI;

/** Value of a `steps` signal: value of the last step with step.t ≤ t; 0 before the first step. */
function stepsAt(steps: { t: number; value: number }[], t: number): number {
  let v = 0;
  for (let i = 0; i < steps.length; i++) {
    if (steps[i].t <= t) v = steps[i].value;
    else break;
  }
  return v;
}

/** Signal value I(t) (SPEC §1, §7.3). Always ≥ 0 for valid (non-negative) parameters. */
export function inputAt(signal: InputSignal, t: number): number {
  const L = signal.level;
  switch (signal.type) {
    case 'constant':
      return L;
    case 'step':
      return t >= signal.tOn ? L : 0;
    case 'pulse':
      return t >= signal.tOn && t < signal.tOff ? L : 0;
    case 'sine':
      return (L * (1 + Math.sin((TWO_PI * t) / signal.period))) / 2;
    case 'square': {
      if (t < signal.tOn) return signal.low;
      const P = signal.period;
      const u = t - signal.tOn;
      const ph = u - P * Math.floor(u / P);
      return ph < signal.duty * P ? L : signal.low;
    }
    case 'steps':
      return stepsAt(signal.steps ?? [], t);
    default:
      return L;
  }
}

/**
 * Value used when the signal is held constant for steady-state sweeps (SPEC §7.1):
 * `level` for constant/step/pulse/sine, the time average duty·level + (1−duty)·low for
 * `square`, the last step's value for `steps`. Used for the legacy I and for input nodes.
 */
export function steadyValue(signal: InputSignal): number {
  if (signal.type === 'steps') {
    const s = signal.steps ?? [];
    return s.length ? s[s.length - 1].value : 0;
  }
  if (signal.type === 'square') return signal.duty * signal.level + (1 - signal.duty) * signal.low;
  return signal.level;
}

/** Raw discontinuity times of one signal strictly inside (t0, t1) (unsorted, may repeat). */
export function rawBreakpoints(signal: InputSignal, t0: number, t1: number, out: number[] = []): number[] {
  const push = (b: number) => {
    if (Number.isFinite(b) && b > t0 && b < t1) out.push(b);
  };
  switch (signal.type) {
    case 'step':
      push(signal.tOn);
      break;
    case 'pulse':
      push(signal.tOn);
      push(signal.tOff);
      break;
    case 'square': {
      const P = signal.period;
      push(signal.tOn);
      if (!(P > 0)) break;
      const d = signal.duty;
      const k0 = Math.max(0, Math.floor((t0 - signal.tOn) / P));
      for (let k = k0; signal.tOn + k * P < t1; k++) {
        push(signal.tOn + k * P);
        if (d > 0 && d < 1) push(signal.tOn + (k + d) * P);
      }
      break;
    }
    case 'steps':
      for (const s of signal.steps ?? []) push(s.t);
      break;
  }
  return out;
}

/**
 * Sorted, de-duplicated breakpoints of several signals in (t0, t1). Points closer
 * than 1e-10·max(1, t1) are merged (avoids zero-length pieces).
 */
export function mergedBreakpoints(signals: InputSignal[], t0: number, t1: number): number[] {
  const all: number[] = [];
  for (const s of signals) rawBreakpoints(s, t0, t1, all);
  all.sort((a, b) => a - b);
  const tol = 1e-10 * Math.max(1, Math.abs(t1));
  const out: number[] = [];
  for (const b of all) if (!out.length || b - out[out.length - 1] > tol) out.push(b);
  // also keep a gap from the ends
  while (out.length && out[out.length - 1] > t1 - tol) out.pop();
  while (out.length && out[0] < t0 + tol) out.shift();
  return out;
}

/** Discontinuity times of one signal strictly inside (t0, t1), sorted. */
export function breakpoints(signal: InputSignal, t0: number, t1: number): number[] {
  return mergedBreakpoints([signal], t0, t1);
}

/** True if the signal is piecewise constant (everything except sine). */
export function isPiecewiseConstant(signal: InputSignal): boolean {
  return signal.type !== 'sine';
}
