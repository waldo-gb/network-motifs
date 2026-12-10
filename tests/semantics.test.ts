// SPEC §7 semantics: input/switch kinds, SUM, OCCUPANCY, square/steps signals.
import { describe, expect, it } from 'vitest';
import katex from 'katex';
import { api } from '../src/api';
import { defaultSignal } from '../src/model/defaults';
import { inputAt, rawBreakpoints } from '../src/math/input';
import { simulate } from '../src/math/simulate';
import { sweep } from '../src/math/sweep';
import type { InputSignal } from '../src/model/types';
import { edge, motif, node } from './helpers';

const sig = (p: Partial<InputSignal>): InputSignal => ({ ...defaultSignal(), ...p });
const inNode = (id: string, label: string, s: Partial<InputSignal>) => node(id, label, { kind: 'input', signal: sig(s) });
const last = (a: number[]) => a[a.length - 1];
const render = (s: string) => katex.renderToString(s, { throwOnError: true, displayMode: true });

describe('input nodes', () => {
  it('report y = signal(t) and drive downstream nodes', () => {
    const m = motif(
      [inNode('x', 'X', { type: 'pulse', level: 2, tOn: 1, tOff: 3 }), node('y', 'Y')],
      [edge('e1', 'x', 'y', { kind: 'linear', K: 1 })],
      { input: { ...motif([]).input, nodeId: null } },
    );
    m.sim.tEnd = 6;
    m.sim.nPoints = 601;
    const r = api.simulate(m);
    expect(r.ok).toBe(true);
    r.t.forEach((t, j) => expect(r.y.x[j]).toBe(inputAt(m.nodes[0].signal, t)));
    // y' = X − y: analytic solution
    const exact = (t: number) => (t < 1 ? 0 : t < 3 ? 2 * (1 - Math.exp(-(t - 1))) : 2 * (1 - Math.exp(-2)) * Math.exp(-(t - 3)));
    r.t.forEach((t, j) => expect(Math.abs(r.y.y[j] - exact(t))).toBeLessThan(1e-6));
  });

  it('validation refuses incoming edges into an input node', () => {
    const m = motif([inNode('x', 'X', { type: 'constant', level: 1 }), node('y', 'Y')], [edge('e1', 'y', 'x')]);
    const issues = api.validate(m).filter((i) => i.level === 'error');
    expect(issues.some((i) => /Input node X cannot have incoming edges/.test(i.message))).toBe(true);
    expect(api.simulate(m).ok).toBe(false);
  });

  it('steady sweeps hold input-node signals at their steady value', () => {
    const m = motif(
      [inNode('x', 'X', { type: 'steps', steps: [{ t: 1, value: 5 }, { t: 2, value: 3 }] }), node('y', 'Y')],
      [edge('e1', 'x', 'y', { kind: 'linear', K: 1 })],
    );
    const s = sweep(m, { nLevels: 3 });
    expect(s.forward.x).toEqual([3, 3, 3]);
    for (const v of s.forward.y) expect(v).toBeCloseTo(3, 6);
  });

  it('CSV exports input-node columns', () => {
    const m = api.presets.find((p) => p.id === 'kozachkov2023')!.build();
    const csv = api.toCSV(m, api.simulate(m));
    const [head, ...rows] = csv.trim().split('\n');
    expect(head.split(',')).toEqual(['t', 'I', 'Token', 'Value', 'Read', 'Pre', 'Hebb', 'Astro', 'Ca', 'Out']);
    const at = rows.find((l) => l.startsWith('5,'))!.split(',');
    expect(Number(at[2])).toBe(3);
    expect(Number(at[3])).toBe(1);
  });
});

describe('square and steps signals', () => {
  it('every edge of all signals is an integrator step boundary', () => {
    const sq = sig({ type: 'square', level: 2, low: 0.5, tOn: 0.7, period: 1.3, duty: 0.3 });
    const st = sig({ type: 'steps', steps: [{ t: 0.25, value: 1 }, { t: 2.2, value: 4 }, { t: 7.77, value: 0 }] });
    const m = motif(
      [inNode('a', 'A', sq), inNode('b', 'B', st), node('y', 'Y')],
      [edge('e1', 'a', 'y', { kind: 'linear' }), edge('e2', 'b', 'y', { kind: 'linear' })],
    );
    m.input.signal = sig({ type: 'pulse', level: 1, tOn: 3.3, tOff: 4.1 });
    m.sim.tEnd = 10;
    const stepTimes: number[] = [];
    const r = simulate(m, { stepTimes });
    expect(r.ok).toBe(true);
    const edges = [...rawBreakpoints(sq, 0, 10), ...rawBreakpoints(st, 0, 10), 3.3, 4.1];
    expect(edges.length).toBeGreaterThan(15);
    for (const e of edges) expect(stepTimes.some((t) => Math.abs(t - e) <= 1e-12 * 10)).toBe(true);
    // square shape
    expect(inputAt(sq, 0.5)).toBe(0.5);
    expect(inputAt(sq, 0.8)).toBe(2);
    expect(inputAt(sq, 0.7 + 0.5)).toBe(0.5);
    expect(inputAt(sq, 0.7 + 1.3 + 0.1)).toBe(2);
    expect(inputAt(st, 0.1)).toBe(0);
    expect(inputAt(st, 2.2)).toBe(4);
  });

  it('a steps-driven node matches the analytic piecewise solution', () => {
    const m = motif([inNode('x', 'X', { type: 'steps', steps: [{ t: 1, value: 2 }, { t: 2.5, value: 0.5 }] }), node('y', 'Y')], [
      edge('e1', 'x', 'y', { kind: 'linear', K: 1 }),
    ]);
    m.sim.tEnd = 5;
    const r = api.simulate(m);
    const y25 = 2 * (1 - Math.exp(-1.5));
    const exact = (t: number) => (t < 1 ? 0 : t < 2.5 ? 2 * (1 - Math.exp(-(t - 1))) : 0.5 + (y25 - 0.5) * Math.exp(-(t - 2.5)));
    r.t.forEach((t, j) => expect(Math.abs(r.y.y[j] - exact(t))).toBeLessThan(1e-6));
  });

  it('validation checks square and steps parameters', () => {
    const bad = (s: Partial<InputSignal>) => {
      const m = motif([inNode('x', 'X', s), node('y', 'Y')], [edge('e1', 'x', 'y')]);
      return api.validate(m).filter((i) => i.level === 'error').length;
    };
    expect(bad({ type: 'square', duty: 1.5 })).toBeGreaterThan(0);
    expect(bad({ type: 'square', low: -1 })).toBeGreaterThan(0);
    expect(bad({ type: 'steps', steps: [{ t: 2, value: 1 }, { t: 1, value: 1 }] })).toBeGreaterThan(0);
    expect(bad({ type: 'square', duty: 0.4, low: 0.2 })).toBe(0);
  });
});

describe('SUM logic', () => {
  it('steady state equals β(w1 f1 + w2 f2)·gate/α', () => {
    const m = motif(
      [inNode('x', 'X', { type: 'constant', level: 2 }), inNode('y', 'Y', { type: 'constant', level: 3 }), node('z', 'Z', { logic: 'SUM', termWeights: [2, 0.5, 7, 7] }), node('w', 'W')],
      [
        edge('e1', 'x', 'z', { K: 1, n: 2, term: 1 }),
        edge('e2', 'y', 'z', { kind: 'linear', K: 1, term: 2 }),
        edge('e3', 'x', 'w', { kind: 'linear', K: 1 }),
        edge('e4', 'w', 'z', { sign: 'inh', K: 4, n: 1, term: 0 }),
      ],
    );
    m.sim.tEnd = 60;
    const expected = (2 * 0.8 + 0.5 * 3) * (4 / 6);
    expect(last(api.simulate(m).y.z)).toBeCloseTo(expected, 6);
    const eq = api.equations(m).find((e) => e.nodeId === 'z')!;
    expect(eq.symbolic).toContain('w_{1,');
    expect(() => render(eq.symbolic)).not.toThrow();
    expect(() => render(eq.numeric)).not.toThrow();
    // only used groups are sweepable
    const tw = api.listParams(m).filter((p) => p.ref.target === 'termWeight').map((p) => p.id);
    expect(tw).toEqual(['termWeight:z:1', 'termWeight:z:2']);
  });

  it('no term groups → sum is 1 (gates only)', () => {
    const m = motif([inNode('x', 'X', { type: 'constant', level: 1 }), node('z', 'Z', { logic: 'SUM' })], [edge('e1', 'x', 'z', { sign: 'inh', K: 1, n: 1, term: 0 })]);
    m.sim.tEnd = 60;
    expect(last(api.simulate(m).y.z)).toBeCloseTo(0.5, 8);
  });
});

describe('OCCUPANCY logic', () => {
  const build = () => {
    const m = motif(
      [inNode('x', 'X', { type: 'constant', level: 1 }), inNode('y', 'Y', { type: 'constant', level: 2 }), node('z', 'Z', { logic: 'OCCUPANCY' })],
      [edge('e1', 'x', 'z', { K: 1, n: 1 }), edge('e2', 'y', 'z', { sign: 'inh', K: 2, n: 2 })],
    );
    m.sim.tEnd = 60;
    m.nodes[2].occupancy = { coop: { 'e1|e2': 3 }, activity: { 'e1+e2': 0.5 } };
    return m;
  };
  it('state fractions sum to 1 and match a hand calculation', () => {
    const m = build();
    const states = api.occupancyStates(m, 'z');
    expect(states.map((s) => s.label)).toEqual(['∅', 'X', 'Y', 'X + Y']);
    expect(states.map((s) => s.defaultActivity)).toEqual([0, 1, 0, 0]);
    expect(api.occupancyPairs(m, 'z')).toEqual([{ key: 'e1|e2', label: 'X – Y' }]);
    const r = api.simulate(m);
    const occ = r.occupancy.z;
    const want: Record<string, number> = { '': 1 / 6, e1: 1 / 6, e2: 1 / 6, 'e1+e2': 3 / 6 };
    for (const [k, v] of Object.entries(want)) expect(last(occ[k])).toBeCloseTo(v, 12);
    for (let j = 0; j < r.t.length; j++) expect(Object.values(occ).reduce((s, a) => s + a[j], 0)).toBeCloseTo(1, 12);
    expect(last(r.y.z)).toBeCloseTo((1 + 0.5 * 3) / 6, 8);
  });
  it('coop/activity params are listed, settable, and the LaTeX defs render', () => {
    const m = build();
    const ids = api.listParams(m).map((p) => p.id);
    expect(ids).toContain('coop:z:e1|e2');
    expect(ids).toContain('activity:z:e1+e2');
    api.setParam(m, { target: 'coop', nodeId: 'z', pair: 'e1|e2' }, 1);
    api.setParam(m, { target: 'activity', nodeId: 'z', state: 'e1+e2' }, 1);
    expect(last(api.simulate(m).y.z)).toBeCloseTo(2 / 4, 8);
    expect(api.getParam(m, { target: 'activity', nodeId: 'z', state: '' })).toBe(0);
    const eq = api.equations(m).find((e) => e.nodeId === 'z')!;
    expect(eq.symbolic).toContain('\\Theta_{');
    expect(eq.defs?.length).toBeGreaterThan(0);
    for (const d of eq.defs!) {
      expect(() => render(d.symbolic)).not.toThrow();
      expect(() => render(d.numeric)).not.toThrow();
    }
  });
  it('more than 4 regulators is a validation error', () => {
    const ins = ['a', 'b', 'c', 'd', 'e'].map((id) => inNode(id, id.toUpperCase(), { type: 'constant', level: 1 }));
    const m = motif([...ins, node('z', 'Z', { logic: 'OCCUPANCY' })], ins.map((n, i) => edge(`e${i}`, n.id, 'z')));
    expect(api.validate(m).some((i) => i.level === 'error')).toBe(true);
  });
});

describe('switch kind (Goldbeter–Koshland)', () => {
  it('steady state equals the analytic GK root', () => {
    const Ka = 0.1, vi = 1, Ki = 0.1, beta = 2;
    const m = motif(
      [inNode('x', 'X', { type: 'constant', level: 0.7 }), node('s', 'S', { kind: 'switch', alpha: 0, beta, switchParams: { Ka, vi, Ki } })],
      [edge('e1', 'x', 's', { kind: 'linear', K: 1 })],
    );
    m.sim.tEnd = 200;
    const v = beta * 0.7;
    const g = (s: number) => (v * (1 - s)) / (Ka + 1 - s) - (vi * s) / (Ki + s);
    let lo = 0, hi = 1;
    for (let k = 0; k < 200; k++) {
      const mid = (lo + hi) / 2;
      if (g(mid) > 0) lo = mid;
      else hi = mid;
    }
    const r = api.simulate(m);
    expect(last(r.y.s)).toBeCloseTo(lo, 6);
    const s = sweep(m, { nLevels: 2 });
    expect(s.forward.s[0]).toBeCloseTo(lo, 7);
    const eq = api.equations(m).find((e) => e.nodeId === 's')!;
    expect(eq.symbolic).toContain('K_{a,');
    expect(() => render(eq.symbolic)).not.toThrow();
    expect(api.listParams(m).filter((p) => p.ref.target === 'switch').map((p) => p.id)).toEqual(['switch:s:Ka', 'switch:s:vi', 'switch:s:Ki']);
  });
});

describe('parameter catalogue for new kinds', () => {
  it('input-node signal params and limits', () => {
    const m = motif([inNode('x', 'X', { type: 'square', level: 2, tOn: 1, period: 2, duty: 0.4, low: 0.1 }), node('y', 'Y')], [edge('e1', 'x', 'y')]);
    const ps = api.listParams(m).filter((p) => p.ref.target === 'nodeSignal');
    expect(ps.map((p) => p.id)).toEqual(['nodeSignal:x:level', 'nodeSignal:x:tOn', 'nodeSignal:x:period', 'nodeSignal:x:duty', 'nodeSignal:x:low']);
    const duty = ps.find((p) => p.id.endsWith('duty'))!;
    expect([duty.hardMin, duty.hardMax, duty.scale]).toEqual([0, 1, 'linear']);
    expect(api.listParams(m).some((p) => p.id === 'node:x:beta')).toBe(false);
    api.setParam(m, duty.ref, 0.25);
    expect(m.nodes[0].signal.duty).toBe(0.25);
    const ps2 = api.paramSweep(m, { param: ps[0].ref, mode: 'steady', nPoints: 3, min: 0.5, max: 2, scale: 'linear' });
    expect(ps2.mode).toBe('steady');
  });
});

describe('v3 fixes', () => {
  it('M1: OCCUPANCY empty site is active when the node has no activating regulator', () => {
    const rep = motif([inNode('x', 'X', { type: 'constant', level: 1 }), node('z', 'Z', { logic: 'OCCUPANCY' })], [edge('e1', 'x', 'z', { sign: 'inh', K: 1, n: 1 })]);
    rep.sim.tEnd = 60;
    expect(api.occupancyStates(rep, 'z').map((s) => s.defaultActivity)).toEqual([1, 0]);
    expect(last(api.simulate(rep).y.z)).toBeCloseTo(0.5, 8); // F = 1/(1 + X/K)
    const none = motif([node('z', 'Z', { logic: 'OCCUPANCY' })]);
    none.input.nodeId = null;
    none.sim.tEnd = 60;
    expect(last(api.simulate(none).y.z)).toBeCloseTo(1, 8); // F = 1
    const eq = api.equations(none)[0];
    for (const d of eq.defs!) expect(() => render(d.numeric)).not.toThrow();
  });

  it('M2: steady sweeps use the steady value of the legacy input (steps: last value; square: time average)', () => {
    const m = motif([node('y', 'Y')]);
    m.input.nodeId = 'y';
    m.input.edge = { ...m.input.edge, kind: 'linear', K: 1 };
    m.input.signal = sig({ type: 'steps', level: 7, steps: [{ t: 1, value: 3 }] });
    const ref = { target: 'node' as const, nodeId: 'y', key: 'beta' as const };
    const r = api.paramSweep(m, { param: ref, mode: 'steady', min: 1, max: 2, nPoints: 2, scale: 'linear' });
    expect(r.forward!.y[0]).toBeCloseTo(3, 6);
    expect(r.forward!.y[1]).toBeCloseTo(6, 6);
    m.input.signal = sig({ type: 'square', level: 4, low: 1, duty: 0.25, period: 2 });
    const r2 = api.paramSweep(m, { param: ref, mode: 'steady', min: 1, max: 2, nPoints: 2, scale: 'linear' });
    expect(r2.forward!.y[0]).toBeCloseTo(0.25 * 4 + 0.75 * 1, 6);
    // the legacy input-level sweep is unchanged for the other signal types
    m.input.signal = sig({ type: 'pulse', level: 7, tOn: 1, tOff: 2 });
    const r3 = api.paramSweep(m, { param: ref, mode: 'steady', min: 1, max: 2, nPoints: 2, scale: 'linear' });
    expect(r3.forward!.y[0]).toBeCloseTo(7, 6);
  });

  it('M3: a square wave at the validation limit (tEnd 1e5, period 20) simulates; overload gives a clear message', () => {
    const m = motif([inNode('q', 'Q', { type: 'square', level: 2, period: 20, duty: 0.5 }), node('y', 'Y')], [edge('e1', 'q', 'y', { K: 1, n: 2 })]);
    m.sim.tEnd = 1e5;
    expect(api.validate(m)).toEqual([]);
    const r = api.simulate(m);
    expect(r.ok, r.error).toBe(true);
    expect(last(r.y.y)).toBeGreaterThan(0);
    m.nodes[1].alpha = 100;
    m.nodes[1].beta = 100;
    const bad = api.simulate(m);
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatch(/Too many signal switches/);
  });

  it('M4: switch with basal > 0 warns', () => {
    const m = motif([node('s', 'S', { kind: 'switch', alpha: 0, basal: 0.1 })]);
    expect(api.validate(m).some((i) => i.level === 'warning' && /basal > 0 on a switch/.test(i.message))).toBe(true);
  });

  it('numeric occupancy defs use \\cdot; symbolic Θ shows every a_s', () => {
    const m = motif(
      [inNode('x', 'X', { type: 'constant', level: 1 }), inNode('y', 'Y', { type: 'constant', level: 2 }), node('z', 'Z', { logic: 'OCCUPANCY' })],
      [edge('e1', 'x', 'z', { K: 1, n: 1 }), edge('e2', 'y', 'z', { sign: 'inh', K: 2, n: 2 })],
    );
    m.nodes[2].occupancy = { coop: { 'e1|e2': 3 }, activity: { 'e1+e2': 0.5 } };
    const eq = api.equations(m).find((e) => e.nodeId === 'z')!;
    const theta = eq.defs![1];
    expect(theta.numeric).toContain('0.5 \\cdot 3 \\cdot q_{');
    expect((theta.symbolic.match(/(?<![a-z])a\^\{/g) ?? []).length).toBe(4);
  });
});
