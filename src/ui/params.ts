// Controls column of the Analysis panel: input signal, simulation settings,
// per-node and per-edge parameters.
import type { EdgeKind, EdgeParams, Logic, MotifEdge, MotifNode, ParamRef, Sign, SignalType } from '../model/types';
import { h, segmented } from './dom';
import { store } from './store';
import { nodeColor, INPUT_COLOR } from './colors';
import { paramControl, numberField, type Control } from './controls';
import { nodeSelect } from './toolbar';
import { api } from '../api';

/** Validation limits (SPEC §6, math-side table). */
const HARD_MAX = 1e6;

const LOG = (zero = false) => ({ kind: 'log' as const, min: 1e-3, max: 1e3, zero });

export interface ParamsPanel {
  el: HTMLElement;
  /** Rebuild all controls from the current motif (structure change). */
  rebuild(): void;
  /** Re-sync control values (params changed elsewhere). */
  refresh(): void;
}

export function createParamsPanel(): ParamsPanel {
  const el = h('div', { class: 'params' });
  let controls: Control[] = [];
  let selects: { update(): void }[] = [];

  const changed = () => store.emit('params');
  const structural = () => store.emit('structure');

  // Collapsible cards; open/closed state survives rebuilds (keyed by node/edge id).
  const openState = new Map<string, boolean>();
  let groupDetails: { key: string; d: HTMLDetailsElement; group: 'node' | 'edge' }[] = [];

  function card(key: string, defaultOpen: boolean, title: Node | string, cls = '', ...body: (Node | null)[]): HTMLElement {
    const d = h('details', { class: `card collapsible ${cls}` });
    d.open = openState.get(key) ?? defaultOpen;
    d.addEventListener('toggle', () => openState.set(key, d.open));
    d.append(h('summary', { class: 'card-title' }, title), h('div', { class: 'card-body' }, ...body));
    if (cls === 'node-card' || cls === 'edge-card') groupDetails.push({ key, d, group: cls === 'node-card' ? 'node' : 'edge' });
    return d;
  }

  function groupHeader(label: string, group: 'node' | 'edge', count: number): HTMLElement {
    const mk = (text: string, open: boolean) => {
      const b = h('button', { type: 'button', class: 'linkish', text, 'aria-label': `${text} ${label.toLowerCase()}` });
      b.addEventListener('click', () => {
        for (const g of groupDetails) if (g.group === group) g.d.open = open;
      });
      return b;
    };
    return h(
      'div',
      { class: 'group-head' },
      h('h2', { class: 'group-title' }, `${label} (${count})`),
      count ? mk('expand all', true) : null,
      count ? mk('collapse all', false) : null,
    );
  }

  function ctl(c: Control): HTMLElement {
    controls.push(c);
    return c.el;
  }

  function edgeParamControls(e: EdgeParams, src: string, dst: string, ref: (key: 'K' | 'n' | 'k') => ParamRef): HTMLElement[] {
    const out: HTMLElement[] = [];
    if (e.kind === 'hill' || e.sign === 'act') {
      out.push(
        ctl(
          paramControl({
            tex: api.texEdgeParam('K', src, dst),
            name: `K ${src}→${dst}`,
            title: e.kind === 'hill' ? 'Activation/repression threshold' : 'Linear scale (production ∝ x/K)',
            get: () => e.K,
            set: (v) => {
              e.K = v;
              changed();
            },
            scale: LOG(),
            lower: 1e-9,
            upper: HARD_MAX,
            sweep: ref('K'),
          }),
        ),
      );
    }
    if (e.kind === 'hill') {
      out.push(
        ctl(
          paramControl({
            tex: api.texEdgeParam('n', src, dst),
            name: `n ${src}→${dst}`,
            title: 'Hill coefficient (cooperativity)',
            get: () => e.n,
            set: (v) => {
              e.n = v;
              changed();
            },
            scale: { kind: 'linear', min: 0.5, max: 8, step: 0.1 },
            lower: 1e-3,
            upper: 20,
            sweep: ref('n'),
          }),
        ),
      );
    }
    if (e.kind === 'linear' && e.sign === 'inh') {
      out.push(
        ctl(
          paramControl({
            tex: api.texEdgeParam('k', src, dst),
            name: `k ${src}→${dst}`,
            title: 'Mass-action removal rate',
            get: () => e.k,
            set: (v) => {
              e.k = v;
              changed();
            },
            scale: LOG(true),
            upper: HARD_MAX,
            sweep: ref('k'),
          }),
        ),
      );
    }
    return out;
  }

  function edgeToggles(e: EdgeParams): HTMLElement {
    return h(
      'div',
      { class: 'toggles' },
      segmented<Sign>(
        'Sign',
        [
          { value: 'act', label: '→ act', title: 'Activation' },
          { value: 'inh', label: '⊣ inh', title: 'Inhibition' },
        ],
        e.sign,
        (v) => {
          e.sign = v;
          structural();
        },
      ),
      segmented<EdgeKind>(
        'Kind',
        [
          { value: 'hill', label: 'Hill' },
          { value: 'linear', label: 'Linear' },
        ],
        e.kind,
        (v) => {
          e.kind = v;
          structural();
        },
      ),
    );
  }

  function nodeCard(n: MotifNode): HTMLElement {
    const m = store.motif;
    const L = n.label;
    const tags = [m.input.nodeId === n.id ? 'input' : '', m.outputNodeId === n.id ? 'output' : ''].filter(Boolean);
    const nref = (key: 'beta' | 'alpha' | 'basal' | 'x0'): ParamRef => ({ target: 'node', nodeId: n.id, key });
    return card(
      `node:${n.id}`,
      m.nodes.length <= 3,
      h('span', {}, h('span', { class: 'dot', style: `background:${nodeColor(m, n.id)}` }), `Node ${L}`, ...tags.map((t) => h('span', { class: `tag ${t}` }, t))),
      'node-card',
      h(
        'div',
        { class: 'toggles' },
        h('span', { class: 'muted small' }, 'Logic'),
        segmented<Logic>(
          `Logic of ${L}`,
          [
            { value: 'AND', label: 'AND', title: 'Product of regulation terms' },
            { value: 'OR', label: 'OR', title: 'Average of activators × product of repressors' },
          ],
          n.logic,
          (v) => {
            n.logic = v;
            changed();
          },
        ),
      ),
      ctl(paramControl({ tex: api.texParam('beta', L), name: `beta ${L}`, title: 'Maximal production rate', get: () => n.beta, set: (v) => ((n.beta = v), changed()), scale: LOG(true), upper: HARD_MAX, sweep: nref('beta') })),
      ctl(paramControl({ tex: api.texParam('alpha', L), name: `alpha ${L}`, title: 'Degradation / dilution rate', get: () => n.alpha, set: (v) => ((n.alpha = v), changed()), scale: LOG(true), upper: HARD_MAX, sweep: nref('alpha') })),
      ctl(paramControl({ tex: api.texParam('basal', L), name: `basal ${L}`, title: 'Basal (leak) production; leftmost slider position = 0', get: () => n.basal, set: (v) => ((n.basal = v), changed()), scale: LOG(true), upper: HARD_MAX, sweep: nref('basal') })),
      ctl(
        paramControl({
          tex: api.texParam('x0', L),
          name: `initial ${L}`,
          title: 'Initial condition',
          get: () => n.x0,
          set: (v) => ((n.x0 = v), changed()),
          scale: { kind: 'linear', min: 0, max: () => Math.max(10, Math.ceil(n.x0 * 1.5)), step: 0.01 },
          upper: HARD_MAX,
          sweep: nref('x0'),
        }),
      ),
    );
  }

  function edgeCard(e: MotifEdge): HTMLElement {
    const m = store.motif;
    const a = store.node(e.from)!;
    const b = store.node(e.to)!;
    return card(
      `edge:${e.id}`,
      m.edges.length <= 3,
      h(
        'span',
        {},
        h('span', { class: 'dot', style: `background:${nodeColor(m, a.id)}` }),
        a.label,
        h('span', { class: 'edge-glyph' }, e.sign === 'act' ? ' → ' : ' ⊣ '),
        h('span', { class: 'dot', style: `background:${nodeColor(m, b.id)}` }),
        b.label,
        e.from === e.to ? h('span', { class: 'muted small' }, ' self-loop') : null,
      ),
      'edge-card',
      edgeToggles(e),
      ...edgeParamControls(e, a.label, b.label, (key) => ({ target: 'edge', edgeId: e.id, key })),
    );
  }

  function inputCard(): HTMLElement {
    const m = store.motif;
    const sig = m.input.signal;
    const fields = h('div', { class: 'signal-fields' });
    const tMax = () => Math.max(1, m.sim.tEnd);
    const renderFields = () => {
      // drop old controls belonging to this block
      const keep = new Set(Array.from(fields.children));
      controls = controls.filter((c) => !keep.has(c.el));
      fields.replaceChildren(
        ctl(paramControl({ tex: 'I_{\\max}', name: 'input level', title: 'Input amplitude (leftmost = 0)', get: () => sig.level, set: (v) => ((sig.level = v), changed()), scale: LOG(true), upper: HARD_MAX, sweep: { target: 'signal', key: 'level' } })),
      );
      if (sig.type === 'step' || sig.type === 'pulse')
        fields.append(ctl(paramControl({ tex: 't_{\\mathrm{on}}', name: 'input on time', get: () => sig.tOn, set: (v) => ((sig.tOn = v), changed()), scale: { kind: 'linear', min: 0, max: tMax, step: 0.01 }, upper: 1e5, sweep: { target: 'signal', key: 'tOn' } })));
      if (sig.type === 'pulse')
        fields.append(ctl(paramControl({ tex: 't_{\\mathrm{off}}', name: 'input off time', get: () => sig.tOff, set: (v) => ((sig.tOff = v), changed()), scale: { kind: 'linear', min: 0, max: tMax, step: 0.01 }, upper: 1e5, sweep: { target: 'signal', key: 'tOff' } })));
      if (sig.type === 'sine')
        fields.append(ctl(paramControl({ tex: 'T_{I}', name: 'input period', title: 'Period of the sine input', get: () => sig.period, set: (v) => ((sig.period = v), changed()), scale: LOG(), strict: true, upper: 1e6, sweep: { target: 'signal', key: 'period' } })));
    };
    renderFields();
    const inSel = nodeSelect('Input node', () => m.input.nodeId, (id) => store.setInputNode(id));
    const outSel = nodeSelect('Output node', () => m.outputNodeId, (id) => store.setOutputNode(id));
    selects.push(inSel, outSel);
    const inNode = store.node(m.input.nodeId);
    const eqHint: Record<SignalType, string> = {
      constant: 'I(t) = level',
      step: 'I(t) = level for t ≥ t_on, else 0',
      pulse: 'I(t) = level for t_on ≤ t < t_off, else 0',
      sine: 'I(t) = level·(1 + sin 2πt/T)/2',
    };
    const hint = h('div', { class: 'muted small', text: eqHint[sig.type] });
    return card(
      'input',
      true,
      'Input signal I(t)',
      'input-card',
      h('div', { class: 'row2' }, inSel.el, outSel.el),
      h(
        'div',
        { class: 'toggles' },
        segmented<SignalType>(
          'Signal type',
          [
            { value: 'constant', label: 'Constant' },
            { value: 'step', label: 'Step' },
            { value: 'pulse', label: 'Pulse' },
            { value: 'sine', label: 'Sine' },
          ],
          sig.type,
          (v) => {
            sig.type = v;
            hint.textContent = eqHint[v];
            renderFields();
            changed();
          },
        ),
      ),
      hint,
      fields,
      inNode
        ? h(
            'div',
            { class: 'subcard' },
            h(
              'div',
              { class: 'subcard-title' },
              h('span', { class: 'dot', style: `background:${INPUT_COLOR}` }),
              'I',
              h('span', { class: 'edge-glyph' }, m.input.edge.sign === 'act' ? ' → ' : ' ⊣ '),
              h('span', { class: 'dot', style: `background:${nodeColor(m, inNode.id)}` }),
              inNode.label,
              h('span', { class: 'muted small' }, '\u00a0· input edge'),
            ),
            edgeToggles(m.input.edge),
            ...edgeParamControls(m.input.edge, 'I', inNode.label, (key) => ({ target: 'inputEdge', key })),
          )
        : h('div', { class: 'muted small', text: 'No input node selected: I(t) affects nothing.' }),
    );
  }

  function simCard(): HTMLElement {
    const sim = store.motif.sim;
    return card(
      'sim',
      true,
      'Simulation',
      'sim-card',
      ctl(
        paramControl({
          tex: 't_{end}',
          name: 'end time',
          title: 'Simulated time span',
          get: () => sim.tEnd,
          set: (v) => {
            sim.tEnd = v;
            changed();
          },
          scale: { kind: 'log', min: 0.1, max: 1e4 },
          strict: true,
        }),
      ),
      h(
        'div',
        { class: 'row2' },
        ctl(numberField({ label: 'Points', title: 'Output grid size', get: () => sim.nPoints, set: (v) => ((sim.nPoints = v), changed()), min: 10, max: 20000, integer: true })),
        ctl(numberField({ label: 'rtol', title: 'Relative tolerance', get: () => sim.rtol, set: (v) => ((sim.rtol = v), changed()), min: 1e-12, max: 1e-2 })),
        ctl(numberField({ label: 'atol', title: 'Absolute tolerance', get: () => sim.atol, set: (v) => ((sim.atol = v), changed()), min: 1e-15, max: 0.1 })),
      ),
    );
  }

  function rebuild(): void {
    controls = [];
    selects = [];
    groupDetails = [];
    const m = store.motif;
    // forget state of removed nodes/edges
    const live = new Set(['input', 'sim', ...m.nodes.map((n) => `node:${n.id}`), ...m.edges.map((e) => `edge:${e.id}`)]);
    for (const k of [...openState.keys()]) if (!live.has(k)) openState.delete(k);
    el.replaceChildren(
      inputCard(),
      simCard(),
      groupHeader('Nodes', 'node', m.nodes.length),
      ...m.nodes.map(nodeCard),
      groupHeader('Edges', 'edge', m.edges.length),
      ...(m.edges.length ? m.edges.map(edgeCard) : [h('p', { class: 'muted small', text: 'No edges.' })]),
    );
  }

  function refresh(): void {
    for (const c of controls) c.refresh();
    for (const s of selects) s.update();
  }

  return { el, rebuild, refresh };
}
