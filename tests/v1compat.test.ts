// v2 engine must reproduce v1 results bit-for-bit (reference digests recorded with the v1 engine).
import { describe, expect, it } from 'vitest';
import { api } from '../src/api';
import ref from './fixtures/v1_reference.json';

type Digest = { n: number; s: number; w: number; first: number; last: number };
const digest = (a: number[]): Digest => {
  let s = 0, w = 0;
  a.forEach((v, j) => {
    s += v;
    w += (j + 1) * v;
  });
  return { n: a.length, s, w, first: a[0], last: a[a.length - 1] };
};
const R = ref as unknown as Record<string, { motif: unknown; sim: Record<string, Digest>; input: Digest; sweep: Record<string, { f: Digest; b: Digest }> }>;

describe('v1 compatibility', () => {
  for (const id of Object.keys(R)) {
    it(`${id}: v1 JSON loads and the preset reproduces v1 simulations and sweeps exactly`, () => {
      const fromFile = api.fromJSON(JSON.stringify(R[id].motif));
      expect(fromFile.version).toBe(2);
      expect(fromFile.nodes.every((n) => n.kind === 'species' && n.termWeights.join() === '1,1,1,1')).toBe(true);
      expect(fromFile.edges.every((e) => e.term === 1)).toBe(true);
      const preset = api.presets.find((p) => p.id === id)!.build();
      expect(fromFile).toEqual(preset);
      for (const m of [fromFile, preset]) {
        const r = api.simulate(m);
        for (const [nid, d] of Object.entries(R[id].sim)) expect(digest(r.y[nid])).toEqual(d);
        expect(digest(r.input)).toEqual(R[id].input);
      }
      const sw = api.sweep(preset, { nLevels: 12 });
      for (const [nid, d] of Object.entries(R[id].sweep)) {
        expect(digest(sw.forward[nid])).toEqual(d.f);
        expect(digest(sw.backward[nid])).toEqual(d.b);
      }
    });
  }
});
