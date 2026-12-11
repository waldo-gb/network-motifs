// Paper models (SPEC §7.5): models/*.json are the presets, and they show the published behavior.
// Regenerate the JSON files with:  DUMP_MODELS=1 npx vitest run tests/papers.test.ts
import { describe, expect, it } from 'vitest';
import katex from 'katex';
import { api } from '../src/api';
import type { Motif } from '../src/model/types';

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const FILES: Record<string, string> = {
  bessonnard2014: 'bessonnard2014_icm.json',
  thompson2022: 'thompson2022_cobinding.json',
  kozachkov2023: 'kozachkov2023_write_read.json',
  kozachkov2023two: 'kozachkov2023_attention_2neuron.json',
  astroswitch: 'astrocyte_memory_switch.json',
};
const preset = (id: string) => api.presets.find((p) => p.id === id)!.build();
const fsMod = async () =>
  (await import(/* @vite-ignore */ 'node:fs' as string)) as {
    readFileSync: (p: string, e: string) => string;
    writeFileSync: (p: string, d: string) => void;
    mkdirSync: (p: string, o: object) => void;
  };
const modelPath = (f: string) => new URL(`../models/${f}`, import.meta.url).pathname;
const last = (a: number[]) => a[a.length - 1];
const idx = (r: { t: number[] }, t: number) => r.t.findIndex((x) => x >= t - 1e-9);

describe('paper model files', () => {
  it.skipIf(env.DUMP_MODELS !== '1')('writes models/*.json', async () => {
    const fs = await fsMod();
    fs.mkdirSync(new URL('../models/', import.meta.url).pathname, { recursive: true });
    for (const [id, f] of Object.entries(FILES)) fs.writeFileSync(modelPath(f), api.toJSON(preset(id)) + '\n');
  });

  for (const [id, f] of Object.entries(FILES)) {
    it(`${f} loads, equals the ${id} preset, validates cleanly and renders`, async () => {
      const fs = await fsMod();
      const m = api.fromJSON(fs.readFileSync(modelPath(f), 'utf8'));
      expect(m).toEqual(preset(id));
      expect(api.validate(m)).toEqual([]);
      for (const e of api.equations(m))
        for (const s of [e.symbolic, e.numeric, ...(e.defs ?? []).flatMap((d) => [d.symbolic, d.numeric])])
          expect(() => katex.renderToString(s, { throwOnError: true, displayMode: true })).not.toThrow();
    });
  }
});

describe('Bessonnard 2014', () => {
  const runAt = (fp: number, x0: number[]) => {
    const m: Motif = preset('bessonnard2014');
    m.input.signal.level = fp;
    m.sim.tEnd = 2000;
    m.nodes.forEach((n, i) => (n.x0 = x0[i]));
    const r = api.simulate(m);
    expect(r.ok).toBe(true);
    return { G: last(r.y.n1), N: last(r.y.n2) };
  };
  const PAPER = [0, 0, 2.8, 0.25], EPI = [0, 1.8, 0.5, 0.1], PRE = [1.8, 0, 3, 0.5];

  it('matches an independent SciPy (LSODA, rtol 1e-11) solution at Fp = 0.062', () => {
    // reference values from scratchpad bess_check.py; engine max abs error ≤ 2e-6 over t ∈ [0, 100]
    const r = api.simulate(preset('bessonnard2014'));
    expect(last(r.y.n1)).toBeCloseTo(1.2799563153, 5);
    expect(last(r.y.n2)).toBeCloseTo(1.2488346182, 5);
  });

  it('is tristable at Fp = 0.062 (ICM, Epi-like, PrE-like) and monostable outside the window', () => {
    const icm = runAt(0.062, PAPER), epi = runAt(0.062, EPI), pre = runAt(0.062, PRE);
    expect(icm.G).toBeGreaterThan(1);
    expect(icm.N).toBeGreaterThan(1);
    expect(epi.G).toBeLessThan(0.05);
    expect(epi.N).toBeGreaterThan(1.7);
    expect(pre.G).toBeGreaterThan(1.8);
    expect(pre.N).toBeLessThan(0.2);
    for (const ic of [PAPER, EPI, PRE]) expect(runAt(0.04, ic).N).toBeGreaterThan(1.7); // Epi only
    for (const ic of [PAPER, EPI, PRE]) expect(runAt(0.12, ic).G).toBeGreaterThan(2); // PrE only
  });
});

describe('Thompson 2022', () => {
  const m = preset('thompson2022');
  const r = api.simulate(m);
  const at = (t: number) => idx(r, t);
  const epi = r.occupancy.n2, pre = r.occupancy.n4;
  const nanogAtEpi = (j: number) => epi.e1[j] + epi['e1+e2'][j];

  it('co-bound GATA6+NANOG at the Epi CRE is high at 2 h and gone by 8 h; NANOG is evicted', () => {
    expect(epi['e1+e2'][at(0)]).toBeLessThan(0.01);
    expect(epi['e1+e2'][at(2)]).toBeGreaterThan(0.6);
    expect(epi['e1+e2'][at(8)]).toBeLessThan(0.1);
    expect(nanogAtEpi(at(0))).toBeGreaterThan(0.9);
    expect(nanogAtEpi(at(8))).toBeLessThan(0.1);
  });
  it('Nanog and Sox2 fall, Pdgfra rises', () => {
    expect(r.y.n2[at(8)]).toBeLessThan(0.15 * r.y.n2[0]);
    expect(r.y.n3[at(24)]).toBeLessThan(0.05 * r.y.n3[0]);
    expect(r.y.n4[0]).toBeLessThan(0.01);
    expect(r.y.n4[at(8)]).toBeGreaterThan(3);
  });
  it('NANOG co-occupancy at the PrE CRE is transient', () => {
    const co = pre['e5+e6'];
    expect(co[at(0)]).toBeLessThan(0.01);
    expect(Math.max(...co)).toBeGreaterThan(0.7);
    expect(co[at(12)]).toBeLessThan(0.05);
  });
});

describe('Kozachkov 2023', () => {
  const m = preset('kozachkov2023');
  const r = api.simulate(m);
  const y = (lbl: string) => r.y[m.nodes.find((n) => n.label === lbl)!.id];
  const v = (lbl: string, t: number) => y(lbl)[idx(r, t)];
  const phi = (k: number) => (k * k) / (1 + k * k);
  const expected = (0.2 * phi(1) + 1 * phi(3) + 0.6 * phi(0.5)) / (phi(1) + phi(3) + phi(0.5));

  it('Out follows Value while writing', () => {
    for (const [t, val] of [[2.5, 0.2], [5.5, 1], [8.5, 0.6]]) expect(v('Out', t)).toBeCloseTo(val, 3);
  });
  it('Hebb and Astro grow only while writing', () => {
    expect(v('Hebb', 9.9)).toBeGreaterThan(2);
    expect(v('Astro', 9.9)).toBeGreaterThan(3);
    expect(Math.abs(v('Hebb', 19.9) - v('Hebb', 10.6)) / v('Hebb', 10.6)).toBeLessThan(0.01);
    expect(Math.abs(v('Astro', 19.9) - v('Astro', 10.6)) / v('Astro', 10.6)).toBeLessThan(0.01);
  });
  it('reading gives Σvφ(k)/Σφ(k) within 2 %, independent of query amplitude', () => {
    const q1 = v('Out', 13.9), q2 = v('Out', 17.9);
    expect(Math.abs(q1 - expected) / expected).toBeLessThan(0.02);
    expect(Math.abs(q2 - expected) / expected).toBeLessThan(0.02);
    expect(v('Pre', 13.9) / v('Pre', 17.9)).toBeGreaterThan(3); // queries differ 4× in hidden activity
  });
});

describe('Kozachkov 2023, 2 feature neurons', () => {
  const m = preset('kozachkov2023two');
  const r = api.simulate(m);
  const v = (lbl: string, t: number) => r.y[m.nodes.find((n) => n.label === lbl)!.id][idx(r, t)];
  const phi = (k: number) => (k * k) / (1 + k * k);
  // keys (3,0) (0,3) (1,1) with values 0.2, 1, 0.6, each written for 2 time units
  const keys: [number, number, number][] = [[3, 0, 0.2], [0, 3, 1], [1, 1, 0.6]];
  const attend = (qa: number, qb: number) => {
    let num = 0, den = 0;
    for (const [a, b, val] of keys) {
      const s = phi(a) * phi(qa) + phi(b) * phi(qb);
      num += val * s;
      den += s;
    }
    return num / den;
  };
  it('reads Σvφ(k)·φ(q)/Σφ(k)·φ(q) within 2 % for each query', () => {
    for (const [t, qa, qb] of [[13.9, 3, 0], [17.9, 0, 3], [21.9, 1, 0], [25.9, 1, 1]]) {
      const want = attend(qa, qb);
      expect(Math.abs(v('Out', t) - want) / want).toBeLessThan(0.02);
    }
  });
  it('is query-selective and amplitude-normalized', () => {
    expect(v('Out', 17.9) - v('Out', 13.9)).toBeGreaterThan(0.4);
    expect(Math.abs(v('Out', 21.9) - v('Out', 13.9))).toBeLessThan(0.01);
  });
  it('memories stop changing while reading', () => {
    for (const l of ['Hebb1', 'Hebb2', 'Astro1', 'Astro2'])
      expect(Math.abs(v(l, 27.9) - v(l, 10.6)) / v(l, 10.6)).toBeLessThan(0.02);
  });
});

describe('Neuron–astrocyte memory switch (4 nodes)', () => {
  const run = (control: boolean) => {
    const m = preset('astroswitch');
    if (control) m.nodes.find((n) => n.label === 'NM')!.signal.steps = [];
    const r = api.simulate(m);
    const id = (l: string) => m.nodes.find((n) => n.label === l)!.id;
    const v = (l: string, t: number) => r.y[id(l)][idx(r, t)];
    const peak = (a: number, b: number) => Math.max(...r.t.map((t, i) => (t >= a && t <= b ? r.y[id('Post')][i] : 0)));
    return { v, peak };
  };
  const read = run(false), ctl = run(true);
  const report = {
    burst1: [read.peak(1, 5), read.v('Post', 4.99), read.v('Astro', 5)],
    burst2: [read.peak(7, 11), read.v('Post', 10.99), read.v('Astro', 11)],
    probes: [[14.3, 17.99], [20.3, 23.99], [26.3, 29.99]].map(([a, b]) => [read.v('Post', a), read.v('Post', b)]),
    astro12_30: [read.v('Astro', 12), read.v('Astro', 30)],
    control: [[14.3, 17.99], [20.3, 23.99], [26.3, 29.99]].map(([a, b]) => [ctl.v('Post', a), ctl.v('Post', b)]),
  };
  if (env.REPORT === '1') console.log(JSON.stringify(report));
  it('writes: an IFFL pulse that adapts, cumulative across bursts', () => {
    expect(report.burst1[0]).toBeGreaterThan(4.3);
    expect(report.burst1[1]).toBeCloseTo(10 / 6, 1);
    expect(report.burst2[1]).toBeCloseTo(1.0, 1);
    expect(report.burst2[2]).toBeCloseTo(8, 1);
  });
  it('reads: flat probes with gain set by the memory, without overwriting it', () => {
    for (const [s, e] of report.probes.slice(0, 2)) {
      expect(s).toBeCloseTo(1.0, 1);
      expect(Math.abs(e - s)).toBeLessThan(0.01);
    }
    expect(report.probes[2][1]).toBeCloseTo(2.0, 1);
    expect(report.astro12_30[1] / report.astro12_30[0]).toBeGreaterThan(0.97);
  });
  it('control (NM = 0): probes keep writing', () => {
    expect(report.control[0][1]).toBeCloseTo(0.72, 1);
    expect(report.control[1][1]).toBeCloseTo(0.56, 1);
    expect(report.control[2][1]).toBeCloseTo(0.78, 1);
  });
});
