import { describe, expect, it } from 'vitest';
import { combine, hillAct, hillInh, linearAct } from '../src/math/regulation';
import { compileMotif } from '../src/math/rhs';
import { edge, motif, node } from './helpers';

describe('regulation functions', () => {
  it('Hill functions equal 1/2 at x = K, for integer and fractional n', () => {
    for (const n of [0.5, 1, 1.7, 2, 4, 8]) {
      for (const K of [0.01, 1, 37]) {
        expect(hillAct(K, K, n)).toBeCloseTo(0.5, 14);
        expect(hillInh(K, K, n)).toBeCloseTo(0.5, 14);
      }
    }
  });
  it('Hill functions at x = 0 and negative x (clamped) for fractional n', () => {
    for (const n of [0.3, 1.5, 2.5]) {
      expect(hillAct(0, 1, n)).toBe(0);
      expect(hillInh(0, 1, n)).toBe(1);
      expect(hillAct(-0.5, 1, n)).toBe(0);
      expect(hillInh(-0.5, 1, n)).toBe(1);
      expect(Number.isNaN(hillAct(-1e-12, 1, n))).toBe(false);
    }
  });
  it('Hill functions are stable for huge x', () => {
    expect(hillAct(1e200, 1e-10, 8)).toBe(1);
    expect(hillInh(1e200, 1e-10, 8)).toBe(0);
  });
  it('matches the textbook formula', () => {
    const x = 0.7, K = 0.4, n = 2.3;
    expect(hillAct(x, K, n)).toBeCloseTo(x ** n / (K ** n + x ** n), 14);
    expect(hillInh(x, K, n)).toBeCloseTo(K ** n / (K ** n + x ** n), 14);
    expect(linearAct(x, K)).toBeCloseTo(x / K, 14);
  });
  it('AND multiplies, OR averages activators then multiplies repressors', () => {
    expect(combine('AND', [0.2, 0.5], [0.8])).toBeCloseTo(0.2 * 0.5 * 0.8, 14);
    expect(combine('OR', [0.2, 0.5], [0.8])).toBeCloseTo(((0.2 + 0.5) / 2) * 0.8, 14);
    expect(combine('OR', [], [0.8, 0.5])).toBeCloseTo(0.4, 14);
    expect(combine('AND', [], [])).toBe(1);
  });
});

describe('compiled RHS', () => {
  const X = node('x', 'X'), Y = node('y', 'Y'), W = node('w', 'W');
  const base = (logic: 'AND' | 'OR') =>
    motif(
      [X, Y, W, node('z', 'Z', { beta: 2, alpha: 0.5, basal: 0.1, logic })],
      [
        edge('e1', 'x', 'z', { K: 1, n: 2 }),
        edge('e2', 'y', 'z', { kind: 'linear', K: 4 }),
        edge('e3', 'w', 'z', { sign: 'inh', K: 0.5, n: 1.5 }),
      ],
    );
  const y = Float64Array.from([2, 1, 0.3, 0.6]);
  const a1 = 4 / 5, a2 = 1 / 4, r = 1 / (1 + (0.3 / 0.5) ** 1.5);

  it('AND logic', () => {
    const c = compileMotif(base('AND'));
    const out = new Float64Array(4);
    c.rhs(0, y, out);
    expect(out[3]).toBeCloseTo(0.1 + 2 * a1 * a2 * r - 0.5 * 0.6, 13);
    // nodes without regulators are constitutive (F = 1)
    expect(out[0]).toBeCloseTo(1 - 2, 14);
  });
  it('OR logic', () => {
    const c = compileMotif(base('OR'));
    const out = new Float64Array(4);
    c.rhs(0, y, out);
    expect(out[3]).toBeCloseTo(0.1 + 2 * ((a1 + a2) / 2) * r - 0.5 * 0.6, 13);
  });
  it('linear inhibition is a mass-action sink, not a production factor', () => {
    const m = motif([X, node('y', 'Y', { beta: 3, alpha: 1 })], [edge('e1', 'x', 'y', { sign: 'inh', kind: 'linear', k: 0.7, term: 1 })]);
    const c = compileMotif(m);
    const out = new Float64Array(2);
    c.rhs(0, Float64Array.from([2, 0.5]), out);
    expect(out[1]).toBeCloseTo(3 * 1 - 1 * 0.5 - 0.7 * 2 * 0.5, 14);
  });
  it('self-loop uses the node itself as regulator', () => {
    const m = motif([node('y', 'Y', { beta: 2 })], [edge('e1', 'y', 'y', { sign: 'inh', K: 0.5, n: 2 })]);
    const out = new Float64Array(1);
    compileMotif(m).rhs(0, Float64Array.from([1]), out);
    expect(out[0]).toBeCloseTo(2 * (1 / (1 + 4)) - 1, 14);
  });
  it('the input edge is just another regulator in the input node logic', () => {
    const m = motif([X, node('y', 'Y', { logic: 'OR' })], [edge('e1', 'x', 'y', { K: 1, n: 1 })]);
    m.input.nodeId = 'y';
    m.input.edge = { sign: 'act', kind: 'hill', K: 2, n: 1, k: 1, term: 1 };
    m.input.signal = { ...m.input.signal, type: 'constant', level: 2 };
    const out = new Float64Array(2);
    compileMotif(m).rhs(0, Float64Array.from([1, 0]), out);
    expect(out[1]).toBeCloseTo((0.5 + 0.5) / 2, 14);
    m.input.nodeId = null; // no input term at all
    compileMotif(m).rhs(0, Float64Array.from([1, 0]), out);
    expect(out[1]).toBeCloseTo(0.5, 14);
  });
});
