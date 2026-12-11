import { defaultSignal } from '../src/model/defaults';
import { describe, expect, it } from 'vitest';
import { api } from '../src/api';
import type { Motif } from '../src/model/types';
import { crossing, edge, motif, node } from './helpers';

const preset = (id: string): Motif => api.presets.find((p) => p.id === id)!.build();

describe('presets', () => {
  it('has the 7 presets of SPEC §5 plus the 3 paper models, all valid and simulating without error', () => {
    expect(api.presets.map((p) => p.id)).toEqual(['simple', 'nar', 'par', 'c1ffl', 'i1ffl', 'repressilator', 'toggle', 'bessonnard2014', 'thompson2022', 'kozachkov2023', 'kozachkov2023two', 'astroswitch']);
    for (const p of api.presets) {
      const m = p.build();
      expect(api.validate(m).filter((i) => i.level === 'error')).toEqual([]);
      const r = api.simulate(m);
      expect(r.ok, p.id).toBe(true);
      expect(p.build()).not.toBe(m); // fresh object each time
    }
  });

  it('repressilator oscillates (several peaks of substantial amplitude)', () => {
    const m = preset('repressilator');
    m.sim.tEnd = 100;
    m.sim.nPoints = 2000;
    const r = api.simulate(m);
    for (const nd of m.nodes) {
      const y = r.y[nd.id];
      const late = r.t.map((t, i) => [t, y[i]] as const).filter(([t]) => t > 20).map(([, v]) => v);
      let peaks = 0;
      for (let i = 1; i + 1 < late.length; i++) if (late[i] > late[i - 1] && late[i] >= late[i + 1]) peaks++;
      expect(peaks).toBeGreaterThanOrEqual(4);
      expect(Math.max(...late) - Math.min(...late)).toBeGreaterThan(5);
    }
  });

  it('toggle switch shows hysteresis: forward ≠ backward sweep', () => {
    const m = preset('toggle');
    const s = api.sweep(m);
    expect(s.ok).toBe(true);
    const out = m.outputNodeId!;
    const gap = s.levels.map((_, i) => Math.abs(s.forward[out][i] - s.backward[out][i]));
    expect(Math.max(...gap)).toBeGreaterThan(2);
    // both ends agree (monostable there)
    expect(gap[0]).toBeLessThan(1e-4);
    expect(gap.at(-1)!).toBeLessThan(1e-4);
    expect(s.converged.forward.every(Boolean)).toBe(true);
    expect(s.converged.backward.every(Boolean)).toBe(true);
  });

  it('monostable motifs give identical forward and backward sweeps', () => {
    const m = preset('c1ffl');
    const s = api.sweep(m, { nLevels: 15 });
    for (const nd of m.nodes)
      for (let i = 0; i < 15; i++) expect(s.forward[nd.id][i]).toBeCloseTo(s.backward[nd.id][i], 5);
    expect(s.levels[0]).toBe(1e-2);
    expect(s.levels.at(-1)).toBe(1e2);
  });

  it('I1-FFL output rises then falls under a step', () => {
    const m = preset('i1ffl');
    expect(m.input.signal.type).toBe('step');
    const r = api.simulate(m);
    const z = r.y[m.outputNodeId!];
    const peak = Math.max(...z);
    const iPeak = z.indexOf(peak);
    expect(r.t[iPeak]).toBeGreaterThan(m.input.signal.tOn);
    expect(peak).toBeGreaterThan(3 * z.at(-1)!);
  });

  it('C1-FFL (AND) delays the ON response compared with direct regulation', () => {
    const m = preset('c1ffl');
    m.input.signal = { ...m.input.signal, type: 'step' };
    const ffl = api.simulate(m);
    const direct = structuredClone(m);
    direct.edges = direct.edges.filter((e) => !(e.from === 'n2' && e.to === 'n3'));
    const sim = api.simulate(direct);
    const z = 'n3';
    const tf = crossing(ffl.t, ffl.y[z], ffl.y[z].at(-1)! / 2);
    const td = crossing(sim.t, sim.y[z], sim.y[z].at(-1)! / 2);
    expect(tf - td).toBeGreaterThan(1);
    // OFF: no delay — after tOff both decay together
    const p = preset('c1ffl');
    const rp = api.simulate(p);
    const tOff = p.input.signal.tOff;
    const zOff = rp.y[z][rp.t.findIndex((t) => t >= tOff)];
    const tHalfOff = crossing(rp.t.filter((t) => t >= tOff), rp.y[z].filter((_, i) => rp.t[i] >= tOff), zOff / 2) - tOff;
    expect(tHalfOff).toBeLessThan(1.5);
  });

  it('negative autoregulation reaches half steady state faster than simple regulation (matched steady state)', () => {
    const build = (nar: boolean, beta: number) => {
      const m = motif(
        [node('y', 'Y', { beta, alpha: 1 })],
        nar ? [edge('e1', 'y', 'y', { sign: 'inh', K: 0.1, n: 2 })] : [],
      );
      m.input.nodeId = 'y';
      m.input.edge = { sign: 'act', kind: 'hill', K: 1, n: 1, k: 1, term: 1 };
      m.input.signal = { ...defaultSignal(), type: 'constant', level: 1, tOn: 0, tOff: 0, period: 1 };
      m.sim.tEnd = 30;
      m.sim.nPoints = 3000;
      return m;
    };
    const rn = api.simulate(build(true, 10));
    const ssN = rn.y.y.at(-1)!;
    const rs = api.simulate(build(false, (ssN * 1) / 0.5)); // β·f(I) = α·Y*, f(1) = 1/2
    const ssS = rs.y.y.at(-1)!;
    expect(ssS).toBeCloseTo(ssN, 6);
    const tN = crossing(rn.t, rn.y.y, ssN / 2);
    const tS = crossing(rs.t, rs.y.y, ssS / 2);
    expect(tS).toBeCloseTo(Math.LN2, 2);
    expect(tN).toBeLessThan(tS / 2);
  });

  it('NAR preset is faster than its simple-regulation counterpart', () => {
    const nar = preset('nar');
    const r1 = api.simulate(nar);
    const simple = structuredClone(nar);
    simple.edges = simple.edges.filter((e) => e.from !== e.to);
    // match steady state by scaling β
    const ss = r1.y.n2.at(-1)!;
    const r0 = api.simulate(simple);
    simple.nodes[1].beta *= ss / r0.y.n2.at(-1)!;
    const r2 = api.simulate(simple);
    expect(r2.y.n2.at(-1)!).toBeCloseTo(ss, 5);
    const tOn = nar.input.signal.tOn;
    expect(crossing(r1.t, r1.y.n2, ss / 2) - tOn).toBeLessThan(crossing(r2.t, r2.y.n2, ss / 2) - tOn);
  });

  it('positive autoregulation preset converges to a steady state without error', () => {
    const r = api.simulate(preset('par'));
    expect(r.ok).toBe(true);
  });

  it('sweep returns aligned arrays for all nodes and rejects invalid options', () => {
    const m = preset('simple');
    const s = api.sweep(m, { nLevels: 7, levelMin: 0.1, levelMax: 10 });
    expect(s.levels.length).toBe(7);
    for (const nd of m.nodes) {
      expect(s.forward[nd.id].length).toBe(7);
      expect(s.backward[nd.id].length).toBe(7);
    }
    // monotone increasing dose response for simple regulation
    const y = s.forward[m.outputNodeId!];
    for (let i = 1; i < 7; i++) expect(y[i]).toBeGreaterThan(y[i - 1]);
    expect(api.sweep(m, { levelMin: -1 }).ok).toBe(false);
  });

  it('steady-state criterion is relative: tiny steady states are accurate', () => {
    // simple preset: X* = β_X·f(I)/α_X, Y* = β_Y·f(X*)/α_Y, both Hill n=2
    const m = preset('simple');
    const s = api.sweep(m);
    const h = (x: number, K: number) => (x / K) ** 2 / (1 + (x / K) ** 2);
    s.levels.forEach((I, i) => {
      const X = (1 * h(I, 0.5)) / 2;
      const Y = (1 * h(X, 0.3)) / 1;
      expect(Math.abs(s.forward.n1[i] - X) / X).toBeLessThan(1e-4);
      expect(Math.abs(s.forward.n2[i] - Y) / Y).toBeLessThan(1e-4);
    });
    expect(s.forward.n2[0]).toBeLessThan(1e-6); // I = 0.01 gives Y* ≈ 4.4e-7
    // with basal: Y* = (b + β·f(I))/α
    const m2 = motif([node('y', 'Y', { beta: 2, basal: 1e-6, alpha: 3 })]);
    m2.input.nodeId = 'y';
    const s2 = api.sweep(m2, { nLevels: 10 });
    s2.levels.forEach((I, i) => {
      const Y = (1e-6 + 2 * h(I, 0.5)) / 3;
      expect(Math.abs(s2.forward.y[i] - Y) / Y).toBeLessThan(1e-4);
    });
  });

  it('forward and backward sweeps agree to < 1e-4 relative on every monostable preset', () => {
    for (const id of ['simple', 'nar', 'par', 'c1ffl', 'i1ffl']) {
      const m = preset(id);
      const s = api.sweep(m);
      expect(s.converged.forward.every(Boolean), id).toBe(true);
      expect(s.converged.backward.every(Boolean), id).toBe(true);
      for (const nd of m.nodes)
        s.levels.forEach((_, i) => {
          const a = s.forward[nd.id][i], b = s.backward[nd.id][i];
          expect(Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-300), `${id} ${nd.label} ${i}`).toBeLessThan(1e-4);
        });
    }
  });

  it('repressilator sweep (never converges) still finishes quickly', () => {
    const t0 = performance.now();
    const s = api.sweep(preset('repressilator'));
    expect(s.ok).toBe(true);
    expect(performance.now() - t0).toBeLessThan(1500);
  });

  it('oscillators are reported as not converged without failing', () => {
    const s = api.sweep(preset('repressilator'), { nLevels: 3 });
    expect(s.ok).toBe(true);
    expect(s.converged.forward.some(Boolean)).toBe(false);
  });
});
