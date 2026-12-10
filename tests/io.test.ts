import { describe, expect, it } from 'vitest';
import { api } from '../src/api';
import { edge, motif, node } from './helpers';

describe('factories', () => {
  it('createNode picks the next free label and a unique id', () => {
    const m = api.createEmptyMotif();
    const labels: string[] = [];
    for (let i = 0; i < 5; i++) {
      const n = api.createNode(m, i * 10, 0);
      m.nodes.push(n);
      labels.push(n.label);
    }
    expect(labels).toEqual(['X', 'Y', 'Z', 'W', 'V']);
    expect(new Set(m.nodes.map((n) => n.id)).size).toBe(5);
    const more: string[] = [];
    for (let i = 0; i < 5; i++) {
      const n = api.createNode(m, 0, 0);
      m.nodes.push(n);
      more.push(n.label);
    }
    expect(more).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(api.validate(m).filter((i) => i.level === 'error')).toEqual([]);
    m.nodes.splice(5);
    // removing Y frees its label; ids never repeat
    const removed = m.nodes.splice(1, 1)[0];
    const n = api.createNode(m, 0, 0);
    expect(n.label).toBe('Y');
    expect(m.nodes.some((v) => v.id === n.id)).toBe(false);
    expect(n.id).not.toBe(m.nodes.at(-1)!.id);
    expect(removed.id).toBe('n2');
  });
  it('createEdge gives unique ids and default params', () => {
    const m = api.createEmptyMotif();
    m.nodes.push(api.createNode(m, 0, 0));
    const e1 = api.createEdge(m, 'n1', 'n1', 'inh');
    m.edges.push(e1);
    const e2 = api.createEdge(m, 'n1', 'n1', 'act');
    expect(e1.id).not.toBe(e2.id);
    expect(e1.sign).toBe('inh');
    expect(e1.kind).toBe('hill');
    expect(e1.K).toBeGreaterThan(0);
  });
});

describe('validate', () => {
  it('allows 12 nodes and flags 13', () => {
    const ids = 'abcdefghijklm'.split('');
    const labels = ['X', 'Y', 'Z', 'W', 'V', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
    const m10 = motif(ids.slice(0, 12).map((id, i) => node(id, labels[i])));
    expect(api.validate(m10).filter((i) => i.level === 'error')).toEqual([]);
    const m = motif(ids.map((id, i) => node(id, labels[i])));
    expect(api.validate(m).some((i) => i.level === 'error' && /Too many nodes: 13 \(maximum is 12\)/.test(i.message))).toBe(true);
  });
  it('flags duplicate edges', () => {
    const m = motif([node('a', 'X'), node('b', 'Y')], [edge('e1', 'a', 'b'), edge('e2', 'a', 'b', { sign: 'inh' })]);
    expect(api.validate(m).some((i) => i.level === 'error' && /Duplicate edge/.test(i.message))).toBe(true);
  });
  it('flags empty motifs, missing nodes and bad params', () => {
    expect(api.validate(motif([])).some((i) => /no nodes/.test(i.message))).toBe(true);
    const m = motif([node('a', 'X', { alpha: -1 })], [edge('e1', 'a', 'zz'), edge('e2', 'a', 'a', { K: 0 })]);
    const msgs = api.validate(m).map((i) => i.message).join('\n');
    expect(msgs).toMatch(/alpha must be between 0 and 1000000 \(got -1\)/);
    expect(msgs).toMatch(/missing node/);
    expect(msgs).toMatch(/K must be between 1e-9 and 1000000/);
  });
  it('accepts reverse edges and self-loops', () => {
    const m = motif([node('a', 'X'), node('b', 'Y')], [edge('e1', 'a', 'b'), edge('e2', 'b', 'a'), edge('e3', 'a', 'a')]);
    expect(api.validate(m).filter((i) => i.level === 'error')).toEqual([]);
  });
});

describe('JSON', () => {
  it('round-trips every preset exactly', () => {
    for (const p of api.presets) {
      const m = p.build();
      expect(api.fromJSON(api.toJSON(m))).toEqual(m);
    }
  });
  it('fills defaults for missing fields', () => {
    const m = api.fromJSON('{"nodes":[{"id":"a"},{"id":"b","beta":3}],"edges":[{"from":"a","to":"b"}]}');
    expect(m.version).toBe(2);
    expect(m.nodes[0].label).toBe('X');
    expect(m.nodes[1].beta).toBe(3);
    expect(m.nodes[1].alpha).toBe(1);
    expect(m.edges[0].sign).toBe('act');
    expect(m.input.nodeId).toBe('a');
    expect(m.outputNodeId).toBe('b');
    expect(m.sim.nPoints).toBe(500);
    expect(api.validate(m).filter((i) => i.level === 'error')).toEqual([]);
  });
  it('rejects garbage with readable messages', () => {
    expect(() => api.fromJSON('not json')).toThrow(/not valid JSON/);
    expect(() => api.fromJSON('[1,2]')).toThrow(/must be a JSON object/);
    expect(() => api.fromJSON('{"nodes": 5}')).toThrow(/"nodes" must be an array/);
    expect(() => api.fromJSON('{"nodes":[{"id":"a","beta":"big"}]}')).toThrow(/nodes\[0\]\.beta must be a finite number/);
    expect(() => api.fromJSON('{"nodes":[{"id":"a","alpha":-2}]}')).toThrow(/alpha must be ≥ 0/);
    expect(() => api.fromJSON('{"nodes":[{"id":"a"}],"edges":[{"from":"a","to":"q"}]}')).toThrow(/unknown node "q"/);
    expect(() => api.fromJSON('{"nodes":[{"id":"a"}],"edges":[{"from":"a","to":"a","sign":"up"}]}')).toThrow(/sign must be one of/);
    expect(() => api.fromJSON('{"version":3,"nodes":[]}')).toThrow(/version/);
    expect(() => api.fromJSON('{"nodes":[{"id":"a"},{"id":"a"}]}')).toThrow(/duplicated/);
    expect(() => api.fromJSON(JSON.stringify({ nodes: [...Array(13).keys()].map((i) => ({ id: `n${i}` })) }))).toThrow(/maximum is 12/);
    expect(() => api.fromJSON('{"nodes":[{"id":"a"}],"edges":[{"from":"a","to":"a"},{"from":"a","to":"a"}]}')).toThrow(/one edge per ordered pair/);
  });
});

describe('CSV', () => {
  it('toCSV: header t,I,<labels>, one row per time point, plain numbers', () => {
    const m = api.presets[0].build();
    m.sim.nPoints = 11;
    const r = api.simulate(m);
    const lines = api.toCSV(m, r).trim().split('\n');
    expect(lines[0]).toBe('t,I,X,Y');
    expect(lines.length).toBe(12);
    expect(lines[1].split(',').map(Number)).toEqual([0, 0, 0, 0]);
    expect(lines[11].split(',').every((c) => /^-?[0-9.e+-]+$/.test(c))).toBe(true);
  });
  it('escapes quotes/commas and neutralizes formula prefixes in text cells', () => {
    const m = api.presets[0].build();
    m.sim.nPoints = 3;
    const r = api.simulate(m);
    m.nodes[0].label = '=HYPERLINK("x")';
    m.nodes[1].label = 'a,b';
    const header = api.toCSV(m, r).split('\n')[0];
    expect(header).toBe(`t,I,"'=HYPERLINK(""x"")","a,b"`);
    for (const lead of ['+', '-', '@']) {
      m.nodes[0].label = `${lead}1`;
      expect(api.toCSV(m, r).split('\n')[0]).toBe(`t,I,'${lead}1,"a,b"`);
    }
  });
  it('sweepToCSV: header I,<label>_fwd,<label>_bwd with the output node first', () => {
    const m = api.presets.find((p) => p.id === 'toggle')!.build(); // output X is first anyway
    m.outputNodeId = 'n2';
    const s = api.sweep(m, { nLevels: 5 });
    const lines = api.sweepToCSV(m, s).trim().split('\n');
    expect(lines[0]).toBe('I,Y_fwd,Y_bwd,X_fwd,X_bwd');
    expect(lines.length).toBe(6);
    const row = lines[1].split(',').map(Number);
    expect(row[0]).toBe(0.01);
    expect(row[1]).toBe(s.forward.n2[0]);
    expect(row[4]).toBe(s.backward.n1[0]);
    m.nodes[1].label = '@cmd';
    expect(api.sweepToCSV(m, s).split('\n')[0]).toBe(`I,'@cmd_fwd,'@cmd_bwd,X_fwd,X_bwd`);
  });
});

describe('validation caps', () => {
  const base = () => api.presets[0].build();
  const errs = (m: ReturnType<typeof base>) => api.validate(m).filter((i) => i.level === 'error').map((i) => i.message).join('\n');
  it('nPoints must be an integer in 2..20000', () => {
    for (const v of [1, 20001, 10.5, NaN]) {
      const m = base();
      m.sim.nPoints = v;
      expect(errs(m)).toMatch(/nPoints must be a whole number from 2 to 20000/);
    }
    for (const v of [2, 20000]) {
      const m = base();
      m.sim.nPoints = v;
      expect(errs(m)).toBe('');
    }
  });
  it('tEnd in [1e-6, 1e5]', () => {
    for (const v of [0, 1e-7, 1.0001e5]) {
      const m = base();
      m.sim.tEnd = v;
      expect(errs(m)).toMatch(/tEnd must be between/);
    }
    const m = base();
    m.sim.tEnd = 1e5;
    expect(errs(m)).toBe('');
  });
  it('rtol in (0, 1e-2], atol > 0', () => {
    const m = base();
    m.sim.rtol = 0.05;
    m.sim.atol = 0;
    expect(errs(m)).toMatch(/rtol must be > 0 and ≤ 0.01/);
    expect(errs(m)).toMatch(/atol must be > 0/);
    m.sim.rtol = 1e-2;
    m.sim.atol = 1e-12;
    expect(errs(m)).toBe('');
  });
  it('Hill n in (0, 20], including the input edge', () => {
    const m = base();
    m.edges[0].n = 20.5;
    expect(errs(m)).toMatch(/n must be between 0.001 and 20/);
    m.edges[0].n = 20;
    m.input.edge.n = 0;
    expect(errs(m)).toMatch(/Input edge: Hill coefficient n/);
  });
  it('sine: tEnd/period ≤ 5000', () => {
    const m = base();
    m.input.signal = { ...m.input.signal, type: 'sine', period: 1e-3 };
    m.sim.tEnd = 10;
    expect(errs(m)).toContain('sine period too short for tEnd (would need too many steps)');
    m.input.signal.period = 10 / 5000;
    expect(errs(m)).toBe('');
    expect(api.simulate({ ...m, input: { ...m.input, signal: { ...m.input.signal, period: 1e-4 } } }).ok).toBe(false);
  });
  it('ids, labels, and input/output references', () => {
    const m = base();
    m.nodes[0].label = 'I';
    expect(errs(m)).toMatch(/reserved for the input/);
    m.nodes[0].label = 'Y';
    expect(errs(m)).toMatch(/labels must be unique/);
    m.nodes[0].label = '1abc';
    expect(errs(m)).toMatch(/must start with a letter/);
    m.nodes[0].label = 'X';
    m.nodes[0].id = '__proto__';
    m.edges[0].from = '__proto__';
    m.input.nodeId = '__proto__';
    expect(errs(m)).toMatch(/reserved name/);
    const m2 = base();
    m2.input.nodeId = '';
    m2.outputNodeId = '';
    expect(errs(m2)).toMatch(/Input node does not exist/);
    expect(errs(m2)).toMatch(/Output node does not exist/);
  });
});

describe('fromJSON strictness', () => {
  const doc = (patch: (d: any) => void) => {
    const d = JSON.parse(api.toJSON(api.presets[0].build()));
    patch(d);
    return JSON.stringify(d);
  };
  it('rejects bad or reserved ids', () => {
    expect(() => api.fromJSON(doc((d) => (d.nodes[0].id = 'a b')))).toThrow(/nodes\[0\]\.id must be 1–32 characters/);
    expect(() => api.fromJSON(doc((d) => (d.nodes[0].id = 'x'.repeat(33))))).toThrow(/nodes\[0\]\.id/);
    for (const r of ['__proto__', 'constructor', 'prototype'])
      expect(() => api.fromJSON(doc((d) => (d.nodes[1].id = r)))).toThrow(/reserved name/);
    expect(() => api.fromJSON(doc((d) => (d.edges[0].id = '<script>')))).toThrow(/edges\[0\]\.id/);
  });
  it('rejects bad labels instead of fixing them', () => {
    expect(() => api.fromJSON(doc((d) => (d.nodes[0].label = 'I')))).toThrow(/reserved for the input signal/);
    expect(() => api.fromJSON(doc((d) => (d.nodes[0].label = 'Y')))).toThrow(/labels must be unique/);
    expect(() => api.fromJSON(doc((d) => (d.nodes[0].label = 'toolong7')))).toThrow(/nodes\[0\]\.label/);
    expect(() => api.fromJSON(doc((d) => (d.nodes[0].label = '=1+1')))).toThrow(/must start with a letter/);
  });
  it('normalizes "" input/output node to null and rejects unknown ids', () => {
    const m = api.fromJSON(doc((d) => ((d.input.nodeId = ''), (d.outputNodeId = ''))));
    expect(m.input.nodeId).toBeNull();
    expect(m.outputNodeId).toBeNull();
    expect(() => api.fromJSON(doc((d) => (d.outputNodeId = 'nope')))).toThrow(/outputNodeId refers to unknown node/);
  });
  it('applies validate() caps', () => {
    expect(() => api.fromJSON(doc((d) => (d.sim.nPoints = 50000)))).toThrow(/nPoints/);
    expect(() => api.fromJSON(doc((d) => (d.edges[0].n = 25)))).toThrow(/n must be between 0.001 and 20/);
  });
  it('missing labels get the next free default label', () => {
    const m = api.fromJSON('{"nodes":[{"id":"a","label":"Y"},{"id":"b"}]}');
    expect(m.nodes.map((n) => n.label)).toEqual(['Y', 'X']);
  });
});

describe('review round 2 fixes', () => {
  it('assigns the next free id to edges without one (no collision with explicit ids)', async () => {
    const { api } = await import('../src/api');
    const m = api.createEmptyMotif();
    const a = api.createNode(m, 0, 0); m.nodes.push(a);
    const b = api.createNode(m, 0, 0); m.nodes.push(b);
    const raw = JSON.parse(api.toJSON(m));
    raw.edges = [
      { id: 'e2', from: a.id, to: b.id, sign: 'act', kind: 'hill', K: 0.5, n: 2, k: 1 },
      { from: b.id, to: a.id, sign: 'inh', kind: 'hill', K: 0.5, n: 2, k: 1 },
    ];
    const back = api.fromJSON(JSON.stringify(raw));
    expect(back.edges.map((e) => e.id)).toEqual(['e2', 'e1']);
  });

  it('label "I" message does not repeat the label', async () => {
    const { api } = await import('../src/api');
    const m = api.createEmptyMotif();
    const a = api.createNode(m, 0, 0); a.label = 'I'; m.nodes.push(a);
    const msg = api.validate(m).map((i) => i.message).join(' ');
    expect(msg).toContain('"I" is reserved');
    expect(msg).not.toContain('"I" "I"');
  });

  it('sweep is not blocked by a short sine period (sweep uses constant input)', async () => {
    const { api } = await import('../src/api');
    const m = api.presets.find((p) => p.id.includes('simple'))!.build();
    m.input.signal = { ...m.input.signal, type: 'sine', period: 1e-4 };
    expect(api.simulate(m).ok).toBe(false);
    expect(api.sweep(m).ok).toBe(true);
  });

  it('sweep resolves tiny steady states (no false hysteresis at low input)', async () => {
    const { api } = await import('../src/api');
    const m = api.presets.find((p) => p.id.includes('simple'))!.build();
    const r = api.sweep(m, { levelMin: 1e-4, levelMax: 1e-1, nLevels: 10 });
    const out = m.outputNodeId!;
    for (let i = 0; i < r.levels.length; i++) {
      const f = r.forward[out][i], b = r.backward[out][i];
      expect(Math.abs(f - b) / Math.max(Math.abs(f), 1e-300)).toBeLessThan(1e-4);
    }
  });
});
