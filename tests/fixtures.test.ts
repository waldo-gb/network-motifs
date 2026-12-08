// Writes tests/fixtures/<preset>.json for cross-checking against SciPy solve_ivp.
// Only runs when DUMP_FIXTURES=1, e.g.:  DUMP_FIXTURES=1 npx vitest run tests/fixtures.test.ts
import { describe, expect, it } from 'vitest';
import { api } from '../src/api';
import { describeModel } from '../src/math/rhs';
import { breakpoints } from '../src/math/input';

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

describe('fixtures', () => {
  it.skipIf(env.DUMP_FIXTURES !== '1')('writes one JSON fixture per preset', async () => {
    const fsName = 'node:fs';
    const fs = (await import(/* @vite-ignore */ fsName)) as {
      mkdirSync: (p: string, o: object) => void;
      writeFileSync: (p: string, d: string) => void;
    };
    const dir = new URL('./fixtures/', import.meta.url);
    fs.mkdirSync(dir.pathname, { recursive: true });
    for (const p of api.presets) {
      const motif = p.build();
      const r = api.simulate(motif);
      expect(r.ok).toBe(true);
      const byLabel: Record<string, number[]> = {};
      for (const nd of motif.nodes) byLabel[nd.label] = r.y[nd.id];
      const fixture = {
        preset: p.id,
        name: p.name,
        equations: Object.fromEntries(api.equations(motif).map((e) => [e.nodeId, e.symbolic])),
        model: {
          nodes: describeModel(motif),
          input: { ...motif.input, nodeLabel: motif.nodes.find((n) => n.id === motif.input.nodeId)?.label ?? null },
          breakpoints: breakpoints(motif.input.signal, 0, motif.sim.tEnd),
          sim: motif.sim,
        },
        motif,
        result: { t: r.t, input: r.input, y: byLabel, stats: r.stats },
      };
      fs.writeFileSync(new URL(`${p.id}.json`, dir).pathname, JSON.stringify(fixture));
    }
  });
});
