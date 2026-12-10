// The only module the UI imports from the math side.
import type { MathApi } from './model/types';
import { createEdge, createEmptyMotif, createNode, presets } from './model/defaults';
import { inputAt } from './math/input';
import { equations, texEdgeParam, texLabel, texParam } from './math/latex';
import { simulate } from './math/simulate';
import { sweep } from './math/sweep';
import { fromJSON, paramSweepToCSV, sweepToCSV, toCSV, toJSON } from './math/serialize';
import { getParam, listParams, setParam } from './math/params';
import { paramSweep } from './math/paramSweep';
import { validate } from './math/validate';
import { occPairs, occRegulators, occStates } from './math/occupancy';
import type { Motif } from './model/types';

function occNode(motif: Motif, nodeId: string) {
  const nd = motif.nodes.find((n) => n.id === nodeId);
  if (!nd) throw new Error(`Node "${nodeId}" does not exist.`);
  return nd;
}

export const api: MathApi = {
  createEmptyMotif,
  createNode,
  createEdge,
  presets,
  validate,
  inputAt,
  equations,
  simulate: (motif) => simulate(motif),
  sweep: (motif, opts) => sweep(motif, opts),
  listParams,
  getParam,
  setParam,
  paramSweep,
  toJSON,
  fromJSON,
  toCSV,
  sweepToCSV,
  paramSweepToCSV,
  texLabel,
  texParam,
  texEdgeParam,
  occupancyStates: (motif, nodeId) =>
    occStates(occRegulators(motif, occNode(motif, nodeId))).map(({ key, label, regulators, defaultActivity }) => ({
      key,
      label,
      regulators,
      defaultActivity,
    })),
  occupancyPairs: (motif, nodeId) => occPairs(occRegulators(motif, occNode(motif, nodeId))).map(({ key, label }) => ({ key, label })),
};

export default api;
