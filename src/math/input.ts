import type { InputSignal } from '../model/types';

const TWO_PI = 2 * Math.PI;

/** External input I(t) (SPEC §1). Always ≥ 0 for level ≥ 0. */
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
    default:
      return L;
  }
}

/**
 * Discontinuity times of the signal strictly inside (t0, t1), sorted.
 * The integrator stops exactly at these.
 */
export function breakpoints(signal: InputSignal, t0: number, t1: number): number[] {
  const out: number[] = [];
  if (signal.type === 'step') out.push(signal.tOn);
  else if (signal.type === 'pulse') out.push(signal.tOn, signal.tOff);
  return [...new Set(out)].filter((b) => Number.isFinite(b) && b > t0 && b < t1).sort((a, b) => a - b);
}

/** True if the signal is piecewise constant (constant/step/pulse). */
export function isPiecewiseConstant(signal: InputSignal): boolean {
  return signal.type !== 'sine';
}
