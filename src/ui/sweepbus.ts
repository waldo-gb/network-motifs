// Tiny event bus so parameter controls can ask the sweep panel to select a parameter.
import type { ParamRef } from '../model/types';

type Handler = (ref: ParamRef) => void;
let handler: Handler | null = null;

export const sweepBus = {
  register(h: Handler): void {
    handler = h;
  },
  request(ref: ParamRef): void {
    handler?.(ref);
  },
};

/** Stable comparison key for a ParamRef (independent of the math side's id format). */
export function refKey(r: ParamRef): string {
  switch (r.target) {
    case 'node':
      return `node:${r.nodeId}:${r.key}`;
    case 'edge':
      return `edge:${r.edgeId}:${r.key}`;
    case 'inputEdge':
      return `inputEdge:${r.key}`;
    case 'signal':
      return `signal:${r.key}`;
    case 'nodeSignal':
      return `nodeSignal:${r.nodeId}:${r.key}`;
    case 'switch':
      return `switch:${r.nodeId}:${r.key}`;
    case 'termWeight':
      return `termWeight:${r.nodeId}:${r.term}`;
    case 'coop':
      return `coop:${r.nodeId}:${r.pair}`;
    case 'activity':
      return `activity:${r.nodeId}:${r.state}`;
  }
}
