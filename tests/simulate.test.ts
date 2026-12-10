import { defaultSignal } from '../src/model/defaults';
import { describe, expect, it } from 'vitest';
import { simulate } from '../src/math/simulate';
import { inputAt } from '../src/math/input';
import { hillAct, linearAct } from '../src/math/regulation';
import { edge, motif, node } from './helpers';

const maxAbs = (a: number[], f: (i: number) => number) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - f(i))), 0);

describe('analytic solutions', () => {
  it('dY/dt = β − αY', () => {
    const m = motif([node('y', 'Y', { beta: 3, alpha: 0.7, x0: 0.2 })]);
    m.sim.tEnd = 15;
    const r = simulate(m);
    expect(r.ok).toBe(true);
    const ss = 3 / 0.7;
    expect(maxAbs(r.y.y, (i) => ss + (0.2 - ss) * Math.exp(-0.7 * r.t[i]))).toBeLessThan(1e-6);
  });
  it('dY/dt = b + β − αY (with basal)', () => {
    const m = motif([node('y', 'Y', { beta: 2, basal: 0.5, alpha: 2, x0: 3 })]);
    m.sim.tEnd = 5;
    const r = simulate(m);
    const ss = 2.5 / 2;
    expect(maxAbs(r.y.y, (i) => ss + (3 - ss) * Math.exp(-2 * r.t[i]))).toBeLessThan(1e-6);
  });
  it('linear-inhibition sink: dY/dt = β − (α + k·X)·Y with constant X', () => {
    const m = motif(
      [node('x', 'X', { beta: 2, alpha: 1, x0: 2 }), node('y', 'Y', { beta: 1, alpha: 1 })],
      [edge('e1', 'x', 'y', { sign: 'inh', kind: 'linear', k: 0.5, term: 1 })],
    );
    const r = simulate(m);
    expect(maxAbs(r.y.x, () => 2)).toBeLessThan(1e-9);
    expect(maxAbs(r.y.y, (i) => 0.5 * (1 - Math.exp(-2 * r.t[i])))).toBeLessThan(1e-6);
  });
  it('simple regulation steady state Y* = (b + β·f(I))/α', () => {
    for (const kind of ['hill', 'linear'] as const) {
      const m = motif([node('y', 'Y', { beta: 2, basal: 0.1, alpha: 0.5 })]);
      m.input.nodeId = 'y';
      m.input.edge = { sign: 'act', kind, K: 0.8, n: 2.5, k: 1, term: 1 };
      m.input.signal = { ...defaultSignal(), type: 'constant', level: 1.3, tOn: 0, tOff: 0, period: 1 };
      m.sim.tEnd = 80;
      const r = simulate(m);
      const f = kind === 'hill' ? hillAct(1.3, 0.8, 2.5) : linearAct(1.3, 0.8);
      expect(r.y.y.at(-1)!).toBeCloseTo((0.1 + 2 * f) / 0.5, 7);
    }
  });
});

describe('time grid', () => {
  it('has nPoints points, t[0] = 0, t[end] = tEnd', () => {
    for (const [tEnd, nPoints] of [[20, 500], [0.3, 2], [17.1, 3], [100, 777], [1e-3, 10]]) {
      const m = motif([node('y', 'Y')]);
      m.sim.tEnd = tEnd;
      m.sim.nPoints = nPoints;
      const r = simulate(m);
      expect(r.ok).toBe(true);
      expect(r.t.length).toBe(nPoints);
      expect(r.y.y.length).toBe(nPoints);
      expect(r.input.length).toBe(nPoints);
      expect(r.t[0]).toBe(0);
      expect(r.t.at(-1)).toBe(tEnd);
      for (let j = 1; j < r.t.length; j++) expect(r.t[j]).toBeGreaterThan(r.t[j - 1]);
    }
  });
});

describe('discontinuous inputs', () => {
  // dY/dt = I(t) − Y  (input via linear activation with K = 1)
  const mk = (type: 'step' | 'pulse') => {
    const m = motif([node('y', 'Y', { beta: 1, alpha: 1 })]);
    m.input.nodeId = 'y';
    m.input.edge = { sign: 'act', kind: 'linear', K: 1, n: 1, k: 1, term: 1 };
    m.input.signal = { ...defaultSignal(), type, level: 2, tOn: 1.3737, tOff: 4.123, period: 1 };
    m.sim.tEnd = 10;
    m.sim.nPoints = 1001;
    return m;
  };
  const stepExact = (t: number, tOn: number) => (t < tOn ? 0 : 2 * (1 - Math.exp(-(t - tOn))));

  it('step: integrator stops exactly at tOn and matches the exact solution', () => {
    const stepTimes: number[] = [];
    const r = simulate(mk('step'), { stepTimes });
    expect(r.ok).toBe(true);
    expect(stepTimes).toContain(1.3737);
    expect(maxAbs(r.y.y, (i) => stepExact(r.t[i], 1.3737))).toBeLessThan(1e-6);
    // continuous solution, derivative jumps from 0 to 2 at tOn
    const j = r.t.findIndex((t) => t > 1.3737);
    const dt = r.t[1] - r.t[0];
    expect(Math.abs(r.y.y[j] - r.y.y[j - 1])).toBeLessThan(2 * dt * 1.01);
    const left = (r.y.y[j - 1] - r.y.y[j - 2]) / dt;
    const right = (r.y.y[j + 1] - r.y.y[j]) / dt;
    expect(left).toBeCloseTo(0, 6);
    expect(right).toBeGreaterThan(1.9);
    expect(r.input[j - 1]).toBe(0);
    expect(r.input[j]).toBe(2);
  });
  it('pulse: stops exactly at tOn and tOff', () => {
    const stepTimes: number[] = [];
    const r = simulate(mk('pulse'), { stepTimes });
    expect(stepTimes).toContain(1.3737);
    expect(stepTimes).toContain(4.123);
    const exact = (t: number) => {
      if (t < 1.3737) return 0;
      if (t < 4.123) return stepExact(t, 1.3737);
      return stepExact(4.123, 1.3737) * Math.exp(-(t - 4.123));
    };
    expect(maxAbs(r.y.y, (i) => exact(r.t[i]))).toBeLessThan(1e-6);
  });
  it('sine input respects hmax ≤ period/20 and matches the exact solution', () => {
    const m = mk('step');
    m.input.signal = { ...defaultSignal(), type: 'sine', level: 2, tOn: 0, tOff: 0, period: 3 };
    const stepTimes: number[] = [];
    const r = simulate(m, { stepTimes });
    let prev = 0;
    for (const t of stepTimes) {
      expect(t - prev).toBeLessThanOrEqual(3 / 20 + 1e-12);
      prev = t;
    }
    // dY/dt = 1 + sin(ωt) − Y, Y(0) = 0
    const w = (2 * Math.PI) / 3;
    const exact = (t: number) =>
      1 - Math.exp(-t) + (Math.sin(w * t) - w * Math.cos(w * t) + w * Math.exp(-t)) / (1 + w * w);
    expect(maxAbs(r.y.y, (i) => exact(r.t[i]))).toBeLessThan(1e-6);
    expect(r.input[10]).toBeCloseTo(inputAt(m.input.signal, r.t[10]), 15);
  });
});

describe('guardrails', () => {
  it('returns ok:false with a readable error for invalid models', () => {
    const r = simulate(motif([]));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/no nodes/);
  });
  it('reports step-size problems with a stiffness hint and partial data', () => {
    // finite-time blow-up: dY/dt = Y²/K (linear self-activation with huge β, no saturation)
    const m = motif([node('y', 'Y', { beta: 1e6, alpha: 0, x0: 1 })], [edge('e', 'y', 'y', { kind: 'linear', K: 1 })]);
    m.sim.tEnd = 10;
    const r = simulate(m);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/possibly stiff/);
    expect(r.t.length).toBe(r.y.y.length);
    expect(r.t.length).toBeLessThan(500);
  });
});
