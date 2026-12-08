import { describe, expect, it } from 'vitest';
import { api } from '../src/api';
import type { Motif } from '../src/model/types';
import { edge, motif, node } from './helpers';

/** Dense 5-node motif: ring of activations + inhibitions + self-loops + a linear sink. */
function fiveNode(): Motif {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const nodes = ids.map((id, i) => node(id, 'XYZWV'[i], { beta: 2 + i, alpha: 1 + 0.2 * i, basal: 0.05, logic: i % 2 ? 'OR' : 'AND' }));
  const edges = [
    ...ids.map((id, i) => edge(`r${i}`, id, ids[(i + 1) % 5], { K: 0.8, n: 2 + (i % 3) })),
    ...ids.map((id, i) => edge(`s${i}`, id, ids[(i + 2) % 5], { sign: 'inh', K: 1.5, n: 1.5 })),
    ...ids.map((id, i) => edge(`a${i}`, id, id, { sign: i % 2 ? 'act' : 'inh', K: 1, n: 2 })),
    edge('lin', 'a', 'e', { sign: 'inh', kind: 'linear', k: 0.3 }),
  ];
  const m = motif(nodes, edges);
  m.input.nodeId = 'a';
  m.input.signal = { type: 'pulse', level: 2, tOn: 10, tOff: 60, period: 10 };
  m.sim.tEnd = 100;
  m.sim.nPoints = 500;
  return m;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

describe('performance', () => {
  it('simulate(): 5 nodes, 500 points, tEnd 100 well under 20 ms', () => {
    const m = fiveNode();
    for (let i = 0; i < 5; i++) api.simulate(m); // warm-up (JIT)
    const times: number[] = [];
    let steps = 0;
    for (let i = 0; i < 30; i++) {
      const t0 = performance.now();
      const r = api.simulate(m);
      times.push(performance.now() - t0);
      expect(r.ok).toBe(true);
      steps = r.stats.steps;
    }
    const med = median(times);
    console.log(`[perf] simulate 5-node: median ${med.toFixed(2)} ms, max ${Math.max(...times).toFixed(2)} ms, ${steps} steps`);
    expect(med).toBeLessThan(20);
  });
  it('sweep(): 40 levels under ~500 ms', () => {
    const m = fiveNode();
    m.input.signal.type = 'constant';
    api.sweep(m, { nLevels: 5 }); // warm-up
    const t0 = performance.now();
    const s = api.sweep(m);
    const ms = performance.now() - t0;
    const toggle = api.presets.find((p) => p.id === 'toggle')!.build();
    const t1 = performance.now();
    api.sweep(toggle);
    const msT = performance.now() - t1;
    const rep = api.presets.find((p) => p.id === 'repressilator')!.build();
    const t2 = performance.now();
    api.sweep(rep);
    const msR = performance.now() - t2;
    console.log(
      `[perf] sweep 40 levels: 5-node ${ms.toFixed(1)} ms (converged ${s.converged.forward.filter(Boolean).length + s.converged.backward.filter(Boolean).length}/80), toggle ${msT.toFixed(1)} ms, repressilator (never converges) ${msR.toFixed(1)} ms`,
    );
    expect(s.ok).toBe(true);
    expect(ms).toBeLessThan(500);
  });
});
