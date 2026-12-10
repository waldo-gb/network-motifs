import { describe, expect, it } from 'vitest';
import katex from 'katex';
import { api } from '../src/api';
import { fmtNum } from '../src/math/latex';
import { edge, motif, node } from './helpers';

const render = (s: string) => katex.renderToString(s, { throwOnError: true, displayMode: true });

describe('LaTeX', () => {
  it('every preset renders in KaTeX, symbolic and numeric', () => {
    for (const p of api.presets) {
      const m = p.build();
      const eqs = api.equations(m);
      expect(eqs.map((e) => e.nodeId)).toEqual(m.nodes.map((n) => n.id));
      for (const e of eqs) {
        expect(() => render(e.symbolic), `${p.id} ${e.symbolic}`).not.toThrow();
        expect(() => render(e.numeric), `${p.id} ${e.numeric}`).not.toThrow();
      }
    }
  });
  it('symbolic form uses the SPEC parameter symbols', () => {
    const m = api.presets.find((p) => p.id === 'nar')!.build();
    const [x, y] = api.equations(m);
    expect(x.symbolic).toContain('K_{IX}');
    expect(x.symbolic).toContain('I^{n_{IX}}');
    expect(y.symbolic).toContain('\\frac{dY}{dt} = b_{Y} + \\beta_{Y}');
    expect(y.symbolic).toContain('\\frac{K_{YY}^{n_{YY}}}{K_{YY}^{n_{YY}} + Y^{n_{YY}}}');
    expect(y.symbolic).toContain('\\frac{X^{n_{XY}}}{K_{XY}^{n_{XY}} + X^{n_{XY}}}');
    expect(y.symbolic).toContain('- \\alpha_{Y} \\, Y');
  });
  it('linear inhibition appears as the sink −k_{XY} X Y', () => {
    const m = motif([node('a', 'X'), node('b', 'Y', { beta: 2 })], [edge('e1', 'a', 'b', { sign: 'inh', kind: 'linear', k: 0.25, term: 1 })]);
    const [, y] = api.equations(m);
    expect(y.symbolic).toContain('- k_{XY} \\, X \\, Y');
    expect(y.numeric).toContain('- 0.25 \\, X \\, Y');
    expect(y.symbolic).not.toMatch(/K_\{XY\}/);
    render(y.symbolic);
    render(y.numeric);
  });
  it('OR logic averages activators', () => {
    const m = motif(
      [node('a', 'X'), node('b', 'Y'), node('c', 'Z', { logic: 'OR' })],
      [edge('e1', 'a', 'c'), edge('e2', 'b', 'c', { kind: 'linear' }), edge('e3', 'c', 'c', { sign: 'inh' })],
    );
    const z = api.equations(m)[2];
    expect(z.symbolic).toContain('\\frac{1}{2}\\left(');
    expect(z.symbolic).toContain('\\frac{Y}{K_{YZ}}');
    render(z.symbolic);
    render(z.numeric);
  });
  it('numeric values are compact and valid, including extreme magnitudes', () => {
    expect(fmtNum(0.5)).toBe('0.5');
    expect(fmtNum(1 / 3)).toBe('0.3333');
    expect(fmtNum(1.202)).toBe('1.202');
    expect(fmtNum(1)).toBe('1');
    expect(fmtNum(0.5)).toBe('0.5');
    expect(fmtNum(0.85600001)).toBe('0.856');
    expect(fmtNum(2.80049)).toBe('2.8');
    expect(fmtNum(12346)).toBe('1.235 \\times 10^{4}');
    expect(fmtNum(1234.4)).toBe('1234');
    expect(fmtNum(2e-5)).toBe('2 \\times 10^{-5}');
    expect(fmtNum(1e6)).toBe('10^{6}');
    expect(fmtNum(9.99996e7)).toBe('10^{8}');
    expect(fmtNum(9.996e7)).toBe('9.996 \\times 10^{7}');
    const m = motif([node('a', 'X', { beta: 1e-7, alpha: 3e5, basal: 1e-9 }), node('b', 'Y')], [edge('e1', 'a', 'b', { K: 2.5e-6, n: 1.5 })]);
    for (const e of api.equations(m)) render(e.numeric);
    expect(api.equations(m)[1].numeric).toContain('\\left(2.5 \\times 10^{-6}\\right)^{1.5}');
  });
  it('odd user labels still produce valid LaTeX', () => {
    const labels = ['A_1', 'λ', 'long name', '#$%&{}^~\\', 'Ab12'];
    const m = motif(labels.map((l, i) => node(`n${i}`, l)), [
      edge('e1', 'n0', 'n1'),
      edge('e2', 'n2', 'n3', { sign: 'inh' }),
      edge('e3', 'n3', 'n4', { sign: 'inh', kind: 'linear' }),
      edge('e4', 'n4', 'n0', { kind: 'linear' }),
    ]);
    m.input.nodeId = 'n0';
    for (const e of api.equations(m)) {
      render(e.symbolic);
      render(e.numeric);
    }
  });
});

describe('LaTeX helpers match equations()', () => {
  const noErrorNodes = (tex: string) => {
    const html = katex.renderToString(tex, { throwOnError: false });
    expect(html).not.toContain('katex-error');
  };
  it('texParam / texEdgeParam are substrings of the symbolic equations', () => {
    for (const p of api.presets) {
      const m = p.build();
      const eqs = api.equations(m).map((e) => ({ ...e, symbolic: [e.symbolic, ...(e.defs ?? []).map((d) => d.symbolic)].join(' ') }));
      const lab = (id: string) => m.nodes.find((n) => n.id === id)!.label;
      m.nodes.forEach((nd, i) => {
        if (nd.kind === 'input') return;
        for (const sym of ['beta', 'alpha', 'basal'] as const) expect(eqs[i].symbolic).toContain(api.texParam(sym, nd.label));
        expect(eqs[i].symbolic).toContain(`\\frac{d${api.texLabel(nd.label)}}{dt}`);
        noErrorNodes(api.texParam('x0', nd.label));
      });
      for (const e of m.edges) {
        const eq = eqs[m.nodes.findIndex((n) => n.id === e.to)].symbolic;
        const syms = e.kind === 'linear' ? (e.sign === 'inh' ? ['k'] : ['K']) : ['K', 'n'];
        for (const s of syms as ('K' | 'n' | 'k')[]) {
          const t = api.texEdgeParam(s, lab(e.from), lab(e.to));
          expect(eq).toContain(t);
          noErrorNodes(t);
        }
      }
      if (m.input.nodeId) {
        const eq = eqs[m.nodes.findIndex((n) => n.id === m.input.nodeId)].symbolic;
        const t = api.texEdgeParam('K', 'I', lab(m.input.nodeId));
        expect(eq).toContain(t);
        expect(eq).toContain(api.texEdgeParam('n', 'I', lab(m.input.nodeId)));
      }
    }
    expect(api.texEdgeParam('K', 'X', 'Y')).toBe('K_{XY}');
    expect(api.texEdgeParam('n', 'I', 'X')).toBe('n_{IX}');
    expect(api.texParam('beta', 'Y')).toBe('\\beta_{Y}');
  });
  it('multi-character labels use \\mathrm and comma-separated subscripts', () => {
    expect(api.texLabel('X')).toBe('X');
    expect(api.texLabel('X1')).toBe('\\mathrm{X1}');
    expect(api.texEdgeParam('K', 'Lac', 'Y')).toBe('K_{\\mathrm{Lac},Y}');
    const m = motif([node('a', 'Lac'), node('b', 'Y')], [edge('e1', 'a', 'b')]);
    const eq = api.equations(m)[1].symbolic;
    expect(eq).toContain(api.texEdgeParam('K', 'Lac', 'Y'));
    for (const t of [eq, api.equations(m)[1].numeric, api.texParam('x0', 'Lac'), api.texParam('alpha', 'Lac')]) noErrorNodes(t);
  });
});
