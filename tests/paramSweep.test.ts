import { defaultSignal } from '../src/model/defaults';
import { describe, expect, it } from 'vitest';
import katex from 'katex';
import { api } from '../src/api';
import type { Motif, ParamRef, ParamSweepOptions } from '../src/model/types';
import { computeMetrics } from '../src/math/paramSweep';
import { edge, motif, node } from './helpers';

const preset = (id: string): Motif => api.presets.find((p) => p.id === id)!.build();
const opts = (param: ParamRef, mode: ParamSweepOptions['mode'], min: number, max: number, nPoints: number, scale: 'log' | 'linear' = 'log'): ParamSweepOptions => ({
  param,
  mode,
  min,
  max,
  nPoints,
  scale,
});
const hill = (x: number, K: number, n: number) => (x / K) ** n / (1 + (x / K) ** n);

describe('listParams / getParam / setParam', () => {
  it('every parameter round-trips, has a valid range, and its tex renders', () => {
    for (const p of api.presets) {
      const m = p.build();
      const list = api.listParams(m);
      expect(new Set(list.map((x) => x.id)).size).toBe(list.length);
      for (const info of list) {
        expect(api.getParam(m, info.ref)).toBe(info.value);
        expect(info.value).toBeGreaterThanOrEqual(info.hardMin);
        expect(info.value).toBeLessThanOrEqual(info.hardMax);
        expect(info.defaultMin).toBeLessThan(info.defaultMax);
        expect(info.defaultMin).toBeGreaterThanOrEqual(info.hardMin);
        expect(info.defaultMax).toBeLessThanOrEqual(info.hardMax);
        if (info.scale === 'log') expect(info.defaultMin).toBeGreaterThan(0);
        const copy = structuredClone(m);
        const v = (info.defaultMin + info.defaultMax) / 2;
        api.setParam(copy, info.ref, v);
        expect(api.getParam(copy, info.ref)).toBe(v);
        // the new value passes validation (hard range == validation limits)
        api.setParam(copy, info.ref, info.hardMax);
        expect(api.validate(copy).filter((i) => i.level === 'error'), info.id).toEqual([]);
        api.setParam(copy, info.ref, info.hardMin);
        expect(api.validate(copy).filter((i) => i.level === 'error'), info.id).toEqual([]);
        const html = katex.renderToString(info.tex, { throwOnError: false });
        expect(html, info.tex).not.toContain('katex-error');
      }
    }
  });
  it('tex matches equations() and only applicable parameters are listed', () => {
    const m = preset('nar'); // X→Y hill, Y⊣Y hill, input step on X
    const list = api.listParams(m);
    const ids = list.map((x) => x.id);
    expect(ids).toContain('signal:level');
    expect(ids).toContain('signal:tOn');
    expect(ids).not.toContain('signal:tOff');
    expect(ids).not.toContain('signal:period');
    expect(ids).toContain('inputEdge:n');
    expect(ids).not.toContain('inputEdge:k');
    expect(ids).not.toContain('edge:e1:k');
    const eqY = api.equations(m)[1].symbolic;
    for (const id of ['node:n2:beta', 'node:n2:alpha', 'node:n2:basal', 'edge:e1:K', 'edge:e2:n'])
      expect(eqY).toContain(list.find((x) => x.id === id)!.tex);
    expect(list.find((x) => x.id === 'inputEdge:K')!.tex).toBe('K_{IX}');
    // linear inh edge has only k; no input node → no input params
    const m2 = motif([node('a', 'X'), node('b', 'Y')], [edge('e1', 'a', 'b', { sign: 'inh', kind: 'linear' })]);
    m2.input.nodeId = null;
    const ids2 = api.listParams(m2).map((x) => x.id);
    expect(ids2.filter((i) => i.startsWith('edge'))).toEqual(['edge:e1:k']);
    expect(ids2.some((i) => i.startsWith('signal') || i.startsWith('inputEdge'))).toBe(false);
  });
  it('default ranges follow SPEC §6.2', () => {
    const m = preset('c1ffl'); // pulse tOn=2, tOff=12, tEnd=20
    m.nodes[0].basal = 0;
    const get = (id: string) => api.listParams(m).find((x) => x.id === id)!;
    expect(get('node:n1:beta')).toMatchObject({ scale: 'log', defaultMin: 0.5, defaultMax: 50, hardMin: 0, steadyApplicable: true });
    expect(get('node:n1:basal')).toMatchObject({ scale: 'log', defaultMin: 1e-3, defaultMax: 10 });
    m.nodes[0].basal = 0.5;
    expect(get('node:n1:basal')).toMatchObject({ scale: 'log', defaultMin: 1e-3, defaultMax: 5 });
    expect(get('edge:e1:n')).toMatchObject({ scale: 'linear', defaultMin: 1, defaultMax: 6, hardMin: 1e-3, hardMax: 20 });
    expect(get('node:n1:x0')).toMatchObject({ scale: 'linear', defaultMin: 0, defaultMax: 10, steadyApplicable: false });
    expect(get('signal:tOff')).toMatchObject({ scale: 'linear', defaultMin: 0, defaultMax: 20, hardMax: 20, steadyApplicable: false });
    m.input.signal.type = 'sine';
    m.input.signal.period = 10;
    expect(get('signal:period')).toMatchObject({ scale: 'log', defaultMin: 1, defaultMax: 100, hardMin: 20 / 5000 });
  });
  it('throws readable errors for refs that no longer exist', () => {
    const m = preset('simple');
    expect(() => api.getParam(m, { target: 'node', nodeId: 'gone', key: 'beta' })).toThrow(/node "gone".*no longer exists/);
    expect(() => api.setParam(m, { target: 'edge', edgeId: 'e9', key: 'K' }, 1)).toThrow(/edge "e9".*no longer exists/);
    expect(() => api.getParam(m, { target: 'node', nodeId: 'n1', key: 'zzz' } as unknown as ParamRef)).toThrow(/Unknown parameter/);
  });
});

describe('paramSweep — steady', () => {
  it('sweeping signal.level equals api.sweep', () => {
    for (const id of ['toggle', 'simple', 'i1ffl']) {
      const m = preset(id);
      const a = api.sweep(m);
      const b = api.paramSweep(m, opts({ target: 'signal', key: 'level' }, 'steady', 1e-2, 1e2, 40));
      expect(b.ok).toBe(true);
      expect(b.values).toEqual(a.levels);
      expect(b.forward).toEqual(a.forward);
      expect(b.backward).toEqual(a.backward);
      expect(b.converged).toEqual(a.converged);
    }
  });
  it('β_Y sweep on simple regulation matches Y* = (b + β·f(X*))/α', () => {
    const m = preset('simple');
    m.nodes[1].basal = 0.05;
    const r = api.paramSweep(m, opts({ target: 'node', nodeId: 'n2', key: 'beta' }, 'steady', 0.01, 100, 25));
    expect(r.ok).toBe(true);
    const X = (1 * hill(1, 0.5, 2)) / 2; // level 1
    const f = hill(X, 0.3, 2);
    r.values.forEach((beta, i) => {
      const Y = (0.05 + beta * f) / 1;
      expect(Math.abs(r.forward!.n2[i] - Y) / Y).toBeLessThan(1e-6);
      expect(Math.abs(r.backward!.n2[i] - Y) / Y).toBeLessThan(1e-6);
    });
    expect(r.param.value).toBe(1);
  });
  it('toggle switch: β_X sweep shows hysteresis', () => {
    const m = preset('toggle');
    const r = api.paramSweep(m, opts({ target: 'node', nodeId: 'n1', key: 'beta' }, 'steady', 0.5, 50, 40));
    expect(r.ok).toBe(true);
    const gap = r.values.map((_, i) => Math.abs(r.forward!.n1[i] - r.backward!.n1[i]));
    expect(Math.max(...gap)).toBeGreaterThan(1);
    expect(gap[0]).toBeLessThan(1e-4);
    expect(gap.at(-1)!).toBeLessThan(1e-4);
    expect(r.converged!.forward.every(Boolean) && r.converged!.backward.every(Boolean)).toBe(true);
  });
  it('rejects bad options with readable messages', () => {
    const m = preset('simple');
    const beta = { target: 'node', nodeId: 'n2', key: 'beta' } as const;
    const cases: [ParamSweepOptions, RegExp][] = [
      [opts(beta, 'steady', 2, 1, 10), /min \(2\) must be less than max/],
      [opts(beta, 'steady', 0, 1, 10), /log-scale sweep needs min > 0/],
      [opts(beta, 'steady', 1, 1e7, 10), /must lie within \[0, 1000000\]/],
      [opts(beta, 'steady', 1, 2, 201), /from 2 to 200/],
      [opts(beta, 'overlay', 1, 2, 13), /from 2 to 12/],
      [opts(beta, 'metrics', 1, 2, 1.5), /whole number/],
      [opts({ target: 'signal', key: 'tOn' }, 'steady', 0, 5, 5, 'linear'), /does not affect the constant-input steady state/],
      [opts({ target: 'signal', key: 'tOn' }, 'metrics', 0, 50, 5, 'linear'), /within \[0, 12\]/],
      [opts({ target: 'signal', key: 'tOff' }, 'metrics', 0, 5, 5, 'linear'), /does not apply/],
      [opts({ target: 'node', nodeId: 'zz', key: 'beta' }, 'metrics', 1, 2, 5), /no longer exists/],
      [{ ...opts(beta, 'steady', 1, 2, 5), tMax: -1 }, /tMax/],
    ];
    for (const [o, re] of cases) {
      const r = api.paramSweep(m, o);
      expect(r.ok, String(re)).toBe(false);
      expect(r.error).toMatch(re);
    }
  });
});

describe('paramSweep — metrics and overlay', () => {
  it('computeMetrics on a hand-made curve', () => {
    const t = [0, 1, 2, 3, 4];
    const m = computeMetrics(t, [1, 1, 3, 2, 2], 1, 1, 4, 2);
    expect(m).toEqual({ final: 2, peak: 3, tPeak: 2, trough: 1, t50: 0.25, overshoot: 0.5 });
    expect(computeMetrics(t, [1, 1, 1, 1, 1], 0, 1, 4, 1).t50).toBeNaN();
    // exact y(tRef) is used, not the grid: a dip between grid points still counts
    expect(computeMetrics(t, [1, 1, 3, 2, 2], 1.5, 0, 4, 2).trough).toBe(0);
    // target before tRef → no t50/overshoot
    const e = computeMetrics(t, [1, 1, 3, 2, 2], 3, 2, 2, 3);
    expect(e.t50).toBeNaN();
    expect(e.overshoot).toBeNaN();
  });
  it('simple regulation with a step: t50 of Y ≈ ln2/α_Y', () => {
    // fast X (α_X = 200) so Y sees an almost instantaneous step
    const m = motif(
      [node('x', 'X', { beta: 200, alpha: 200 }), node('y', 'Y', { beta: 1, alpha: 1 })],
      [edge('e1', 'x', 'y', { K: 0.5, n: 1 })],
    );
    m.input.nodeId = 'x';
    m.input.edge = { sign: 'act', kind: 'hill', K: 1, n: 1, k: 1, term: 1 };
    m.input.signal = { ...defaultSignal(), type: 'step', level: 1, tOn: 1, tOff: 0, period: 1 };
    m.sim.tEnd = 20;
    m.sim.nPoints = 1001;
    const r = api.paramSweep(m, opts({ target: 'node', nodeId: 'y', key: 'alpha' }, 'metrics', 0.5, 3, 6));
    expect(r.ok).toBe(true);
    expect(r.tRef).toBe(1);
    const dt = 20 / 1000;
    r.values.forEach((a, i) => {
      // X lag ≈ 1/200 shifts the response by ~0.005; linear interpolation error ≪ dt
      expect(Math.abs(r.metrics!.y.t50[i] - Math.LN2 / a)).toBeLessThan(0.01 + dt / 4);
      expect(r.metrics!.y.overshoot[i]).toBeLessThan(1e-6);
      expect(r.metrics!.y.trough[i]).toBe(0);
    });
  });
  it('I1-FFL: Z overshoots (peak > final)', () => {
    const m = preset('i1ffl');
    const r = api.paramSweep(m, opts({ target: 'edge', edgeId: 'e3', key: 'K' }, 'metrics', 0.05, 1, 8));
    expect(r.ok).toBe(true);
    const z = r.metrics!.n3;
    for (let i = 0; i < 8; i++) {
      expect(z.overshoot[i]).toBeGreaterThan(0);
      expect(z.peak[i]).toBeGreaterThan(z.final[i]);
      expect(z.tPeak[i]).toBeGreaterThan(m.input.signal.tOn);
    }
  });
  it('overlay returns one run per value on the simulation grid', () => {
    const m = preset('nar');
    const r = api.paramSweep(m, opts({ target: 'node', nodeId: 'n2', key: 'alpha' }, 'overlay', 0.5, 5, 6));
    expect(r.ok).toBe(true);
    expect(r.runs!.length).toBe(6);
    for (const run of r.runs!) {
      expect(run.ok).toBe(true);
      expect(run.t.length).toBe(m.sim.nPoints);
      expect(run.t[0]).toBe(0);
      expect(run.t.at(-1)).toBe(m.sim.tEnd);
      expect(run.y.n2.length).toBe(m.sim.nPoints);
    }
    // different α → different curves; values ascending
    expect(r.runs![0].y.n2.at(-1)).not.toBeCloseTo(r.runs![5].y.n2.at(-1)!, 3);
    for (let i = 1; i < 6; i++) expect(r.values[i]).toBeGreaterThan(r.values[i - 1]);
  });
  it('never mutates the user motif (all modes)', () => {
    const m = preset('toggle');
    const snap = structuredClone(m);
    api.paramSweep(m, opts({ target: 'node', nodeId: 'n1', key: 'beta' }, 'steady', 1, 20, 5));
    api.paramSweep(m, opts({ target: 'inputEdge', key: 'K' }, 'metrics', 0.1, 10, 5));
    api.paramSweep(m, opts({ target: 'signal', key: 'tOn' }, 'overlay', 0, 20, 4, 'linear'));
    expect(m).toEqual(snap);
  });
  it('per-point failures give NaN and a summary, not a failed sweep', () => {
    // linear self-activation blows up for large β
    const m = motif([node('y', 'Y', { beta: 1, alpha: 1, x0: 1 })], [edge('e', 'y', 'y', { kind: 'linear', K: 1 })]);
    m.sim.tEnd = 10;
    const r = api.paramSweep(m, opts({ target: 'node', nodeId: 'y', key: 'beta' }, 'metrics', 0.1, 1e4, 5));
    expect(r.ok).toBe(true);
    expect(r.error).toMatch(/of 5 runs failed/);
    expect(r.metrics!.y.final[0]).toBeCloseTo(1 * Math.exp(-0.9 * 10), 5);
    expect(r.metrics!.y.final[4]).toBeNaN();
    const all = api.paramSweep(m, opts({ target: 'node', nodeId: 'y', key: 'beta' }, 'metrics', 1e3, 1e4, 3));
    expect(all.ok).toBe(false);
  });
});

describe('metrics fix round (exact tRef/tTarget, pulses, tPeak, divergence)', () => {
  it('trough at the step is the exact state (≈ 0), not grid interpolation', () => {
    const i1 = preset('i1ffl');
    i1.nodes[1].alpha = 0.25;
    const r = api.paramSweep(i1, opts({ target: 'node', nodeId: 'n2', key: 'alpha' }, 'metrics', 0.25, 1, 4));
    expect(r.ok).toBe(true);
    for (const v of r.metrics!.n3.trough) expect(Math.abs(v)).toBeLessThan(1e-9);
    const c1 = preset('c1ffl');
    c1.input.signal.type = 'step';
    const r2 = api.paramSweep(c1, opts({ target: 'node', nodeId: 'n1', key: 'beta' }, 'metrics', 1, 10, 4));
    for (const id of ['n1', 'n2', 'n3']) for (const v of r2.metrics![id].trough) expect(Math.abs(v)).toBeLessThan(1e-9);
    expect(r2.tRef).toBe(2);
    expect(r2.tTarget).toBe(20);
  });

  it('pulse input: overshoot and t50 are measured against y(tOff)', () => {
    const m = preset('i1ffl');
    m.input.signal = { ...m.input.signal, type: 'pulse', tOn: 2, tOff: 8 };
    m.sim.nPoints = 301;
    const r = api.paramSweep(m, opts({ target: 'node', nodeId: 'n3', key: 'beta' }, 'metrics', 1, 5, 3));
    expect(r.ok).toBe(true);
    expect(r.tTarget).toBe(8);
    const dt = m.sim.tEnd / (m.sim.nPoints - 1);
    r.values.forEach((beta, i) => {
      const o = r.metrics!.n3.overshoot[i];
      expect(Number.isFinite(o)).toBe(true);
      expect(o).toBeGreaterThan(0.5);
      expect(o).toBeLessThan(20);
      // fine-grid reference for t50
      const fine = structuredClone(m);
      fine.nodes[2].beta = beta;
      fine.sim.nPoints = 15001;
      const f = api.simulate(fine);
      const at = (s: number) => f.y.n3[Math.round((s / fine.sim.tEnd) * (fine.sim.nPoints - 1))];
      const mid = (at(2) + at(8)) / 2;
      let tRefT50 = NaN;
      for (let j = 1; j < f.t.length; j++)
        if (f.t[j] > 2 && (f.y.n3[j - 1] - mid) * (f.y.n3[j] - mid) <= 0) {
          tRefT50 = f.t[j] - 2;
          break;
        }
      expect(Math.abs(r.metrics!.n3.t50[i] - tRefT50)).toBeLessThan(dt);
      // overshoot reference from the fine grid over [tOn, tOff]
      const pk = Math.max(...f.y.n3.filter((_, j) => f.t[j] >= 2 && f.t[j] <= 8));
      const oRef = (pk - at(8)) / at(8);
      expect(Math.abs(o - oRef) / oRef).toBeLessThan(1e-2);
    });
  });

  it('tPeak on a monotone plateau is near the plateau onset', () => {
    const m = preset('simple');
    m.sim.tEnd = 60;
    const r = api.paramSweep(m, opts({ target: 'node', nodeId: 'n2', key: 'beta' }, 'metrics', 0.5, 2, 3));
    for (let i = 0; i < 3; i++) {
      const tp = r.metrics!.n2.tPeak[i];
      expect(tp).toBeGreaterThan(10);
      expect(tp).toBeLessThan(25);
    }
  });

  it('diverging steady points become NaN with a note (paramSweep and api.sweep)', () => {
    const m = motif([node('y', 'Y', { beta: 1e6, alpha: 1 })]);
    m.input.nodeId = 'y';
    const r = api.paramSweep(m, { ...opts({ target: 'node', nodeId: 'y', key: 'alpha' }, 'steady', 0, 1, 3, 'linear'), tMax: 1e7 });
    expect(r.ok, r.error).toBe(true);
    expect(r.forward!.y[0]).toBeNaN();
    expect(r.backward!.y[0]).toBeNaN();
    expect(r.forward!.y[2]).toBeCloseTo(1e6 * 0.8, 0); // β·f(level=1, K=0.5, n=2)/α
    expect(r.error).toMatch(/2 values diverge \(shown as gaps\)/);
    m.nodes[0].alpha = 0;
    const s = api.sweep(m, { nLevels: 3, levelMin: 1, levelMax: 100, tMax: 1e7 });
    expect(s.forward.y.every(Number.isNaN)).toBe(true);
    expect(s.ok).toBe(false); // every run diverged
    expect(s.error).toMatch(/6 values diverge \(shown as gaps\)/);
  });

  it('a null or missing parameter gives a readable error', () => {
    const m = preset('simple');
    for (const param of [null, undefined]) {
      const r = api.paramSweep(m, { ...opts({ target: 'signal', key: 'level' }, 'metrics', 1, 2, 3), param: param as unknown as ParamRef });
      expect(r.ok).toBe(false);
      expect(r.error).toMatch(/No parameter selected/);
    }
  });
});

describe('paramSweepToCSV', () => {
  const m = preset('i1ffl'); // output Z (n3)
  const beta = { target: 'node', nodeId: 'n1', key: 'beta' } as const;
  it('steady', () => {
    const r = api.paramSweep(m, opts(beta, 'steady', 1, 10, 4));
    const lines = api.paramSweepToCSV(m, r).trim().split('\n');
    expect(lines[0]).toBe('β X,Z_fwd,Z_bwd,X_fwd,X_bwd,Y_fwd,Y_bwd');
    expect(lines.length).toBe(5);
    expect(lines[1].split(',').map(Number)).toEqual([1, r.forward!.n3[0], r.backward!.n3[0], r.forward!.n1[0], r.backward!.n1[0], r.forward!.n2[0], r.backward!.n2[0]]);
  });
  it('metrics', () => {
    const r = api.paramSweep(m, opts(beta, 'metrics', 1, 10, 3));
    const lines = api.paramSweepToCSV(m, r).trim().split('\n');
    expect(lines[0].split(',').slice(0, 7)).toEqual(['β X', 'Z_final', 'Z_peak', 'Z_tPeak', 'Z_trough', 'Z_t50', 'Z_overshoot']);
    expect(lines[0].split(',').length).toBe(1 + 3 * 6);
    expect(lines.length).toBe(4);
    expect(Number(lines[3].split(',')[2])).toBe(r.metrics!.n3.peak[2]);
  });
  it('overlay, with escaping of the parameter name and labels', () => {
    const r = api.paramSweep(m, opts(beta, 'overlay', 1, 10, 2));
    const lines = api.paramSweepToCSV(m, r).trim().split('\n');
    expect(lines[0]).toBe('t,Z@1,Z@10,X@1,X@10,Y@1,Y@10');
    expect(lines.length).toBe(1 + m.sim.nPoints);
    expect(Number(lines.at(-1)!.split(',')[0])).toBe(m.sim.tEnd);
    const odd = structuredClone(m);
    odd.nodes[2].label = '=Z,1';
    const r2 = { ...r, param: { ...r.param, name: '+cmd"x' } };
    const header = api.paramSweepToCSV(odd, { ...r2, mode: 'steady', forward: { n3: [1, 2] }, backward: { n3: [1, 2] } }).split('\n')[0];
    expect(header).toBe(`"'+cmd""x","'=Z,1_fwd","'=Z,1_bwd"`);
  });
});

describe('10-node performance', () => {
  const big = (): Motif => {
    const labels = ['X', 'Y', 'Z', 'W', 'V', 'A', 'B', 'C', 'D', 'E'];
    const ids = labels.map((_, i) => `n${i + 1}`);
    const nodes = labels.map((l, i) => node(ids[i], l, { beta: 2 + (i % 3), alpha: 1 + 0.1 * i, basal: 0.02, logic: i % 2 ? 'OR' : 'AND' }));
    const edges = [
      ...ids.map((id, i) => edge(`a${i}`, id, ids[(i + 1) % 10], { K: 0.8, n: 2 })),
      ...ids.map((id, i) => edge(`b${i}`, id, ids[(i + 3) % 10], { sign: 'inh', K: 1.5, n: 1.5 })),
      ...ids.map((id, i) => edge(`c${i}`, id, id, { sign: i % 2 ? 'act' : 'inh', K: 1, n: 2 })),
      ...ids.map((id, i) => edge(`d${i}`, id, ids[(i + 5) % 10], i % 3 ? { K: 2, n: 3 } : { sign: 'inh', kind: 'linear', k: 0.1, term: 1 })),
    ];
    const m = motif(nodes, edges);
    m.input.nodeId = 'n1';
    m.input.signal = { ...defaultSignal(), type: 'step', level: 2, tOn: 10, tOff: 60, period: 10 };
    m.sim.tEnd = 100;
    m.sim.nPoints = 500;
    return m;
  };
  it('simulate < 5 ms and a 40-point steady sweep < 300 ms with 10 nodes / 40 edges', () => {
    const m = big();
    expect(m.edges.length).toBe(40);
    expect(api.validate(m).filter((i) => i.level === 'error')).toEqual([]);
    for (let i = 0; i < 5; i++) api.simulate(m);
    const times: number[] = [];
    for (let i = 0; i < 30; i++) {
      const t0 = performance.now();
      expect(api.simulate(m).ok).toBe(true);
      times.push(performance.now() - t0);
    }
    const med = times.sort((a, b) => a - b)[15];
    const t1 = performance.now();
    const s = api.paramSweep(m, opts({ target: 'edge', edgeId: 'a0', key: 'K' }, 'steady', 0.08, 8, 40));
    const msS = performance.now() - t1;
    const t2 = performance.now();
    const mt = api.paramSweep(m, opts({ target: 'signal', key: 'level' }, 'metrics', 0.1, 10, 40));
    const msM = performance.now() - t2;
    const conv = s.converged!.forward.filter(Boolean).length + s.converged!.backward.filter(Boolean).length;
    console.log(`[perf] 10 nodes/40 edges: simulate median ${med.toFixed(2)} ms; steady sweep 40 pts ${msS.toFixed(1)} ms (${conv}/80 converged); metrics sweep 40 pts ${msM.toFixed(1)} ms`);
    expect(s.ok && mt.ok).toBe(true);
    expect(med).toBeLessThan(5);
    expect(msS).toBeLessThan(300);
  });
});
