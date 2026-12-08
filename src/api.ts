// The only module the UI imports from the math side.
import type { MathApi } from './model/types';
import { createEdge, createEmptyMotif, createNode, presets } from './model/defaults';
import { inputAt } from './math/input';
import { equations, texEdgeParam, texLabel, texParam } from './math/latex';
import { simulate } from './math/simulate';
import { sweep } from './math/sweep';
import { fromJSON, sweepToCSV, toCSV, toJSON } from './math/serialize';
import { validate } from './math/validate';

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
  toJSON,
  fromJSON,
  toCSV,
  sweepToCSV,
  texLabel,
  texParam,
  texEdgeParam,
};

export default api;
