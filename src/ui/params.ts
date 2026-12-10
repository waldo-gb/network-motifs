// Controls column of the Analysis panel: input signal, simulation settings,
// per-node and per-edge parameters.
import type { EdgeKind, EdgeParams, Logic, MotifEdge, MotifNode, ParamRef, Sign } from '../model/types';
import { h, segmented } from './dom';
import { store } from './store';
import { nodeColor, INPUT_COLOR } from './colors';
import { paramControl, numberField, type Control } from './controls';
import { signalEditor } from './signal';
import { makePc, paramInfoMap, kindSelector, logicSelector, termSelector } from './paramui';
import { nodeSelect } from './toolbar';
import { api } from '../api';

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

  // rebuilt on every rebuild(): labels, TeX and limits come from api.listParams
  let pc = makePc(new Map());

  function edgeParamControls(e: EdgeParams, src: string, dst: string, ref: (key: 'K' | 'n' | 'k') => ParamRef): HTMLElement[] {
    const out: HTMLElement[] = [];
    const nm = `${src}→${dst}`;
    if (e.kind === 'hill' || e.sign === 'act')
      out.push(
        ctl(
          pc(ref('K'), { tex: api.texEdgeParam('K', src, dst), name: `K ${nm}`, title: e.kind === 'hill' ? 'Activation/repression threshold' : 'Linear scale (production ∝ x/K)' }, () => e.K, (v) => ((e.K = v), changed()), LOG()),
        ),
      );
    if (e.kind === 'hill')
      out.push(
        ctl(
          pc(ref('n'), { tex: api.texEdgeParam('n', src, dst), name: `n ${nm}`, title: 'Hill coefficient (cooperativity)' }, () => e.n, (v) => ((e.n = v), changed()), {
            kind: 'linear',
            min: 0.5,
            max: 8,
            step: 0.1,
          }),
        ),
      );
    if (e.kind === 'linear' && e.sign === 'inh')
      out.push(ctl(pc(ref('k'), { tex: api.texEdgeParam('k', src, dst), name: `k ${nm}`, title: 'Mass-action removal rate' }, () => e.k, (v) => ((e.k = v), changed()), LOG(true))));
    return out;
  }

  function edgeToggles(e: EdgeParams, label: string, targetLogic: Logic | undefined): HTMLElement {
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
      targetLogic === 'SUM' && !(e.kind === 'linear' && e.sign === 'inh')
        ? h('span', { class: 'toggles' }, h('span', { class: 'muted small' }, 'term'), termSelector(e, label, structural))
        : null,
    );
  }

  /** SUM groups (1..4) used by the regulators of node n. */
  function usedGroups(n: MotifNode): number[] {
    const m = store.motif;
    const regs: EdgeParams[] = m.edges.filter((e) => e.to === n.id);
    if (m.input.nodeId === n.id) regs.push(m.input.edge);
    const g = new Set(regs.filter((e) => !(e.kind === 'linear' && e.sign === 'inh')).map((e) => e.term ?? 1).filter((x) => x >= 1 && x <= 4));
    return [...g].sort();
  }

  function sumSection(n: MotifNode): HTMLElement {
    if (!Array.isArray(n.termWeights) || n.termWeights.length < 4) n.termWeights = [1, 1, 1, 1];
    const groups = usedGroups(n);
    const L = n.label;
    return h(
      'div',
      { class: 'subcard' },
      h('div', { class: 'subcard-title' }, 'SUM term weights'),
      groups.length
        ? null
        : h('div', { class: 'muted small', text: 'No regulator is in a term group (all gates): the sum is 1. Set a term on the incoming edges.' }),
      ...groups.map((g) =>
        ctl(
          pc({ target: 'termWeight', nodeId: n.id, term: g }, { tex: `w_{${g}}`, name: `w${g} ${L}`, title: `Weight of term group ${g}` }, () => n.termWeights[g - 1], (v) => ((n.termWeights[g - 1] = v), changed()), LOG(true)),
        ),
      ),
    );
  }

  function occupancySection(n: MotifNode): HTMLElement {
    const m = store.motif;
    if (!n.occupancy) n.occupancy = { coop: {}, activity: {} };
    const occ = n.occupancy;
    let states: ReturnType<typeof api.occupancyStates> = [];
    let pairs: ReturnType<typeof api.occupancyPairs> = [];
    let err = '';
    try {
      states = api.occupancyStates(m, n.id);
      pairs = api.occupancyPairs(m, n.id);
    } catch (e) {
      err = (e as Error).message;
    }
    const nReg = states.length ? Math.round(Math.log2(states.length)) : 0;
    const box = h('div', { class: 'subcard' }, h('div', { class: 'subcard-title' }, `Shared binding site · ${nReg} regulator${nReg === 1 ? '' : 's'}`));
    if (err || nReg > 4) {
      box.append(
        h('div', { class: 'banner warn small', text: err || `OCCUPANCY supports at most 4 regulators (this node has ${nReg}); validation will reject the motif. Remove regulators or change the logic.` }),
      );
      return box;
    }
    if (!nReg) {
      box.append(h('div', { class: 'muted small', text: 'No regulators yet: F = 0 (empty site inactive).' }));
      return box;
    }
    if (pairs.length) {
      box.append(h('div', { class: 'muted small', text: 'Pairwise cooperativity ω (<1 competition, >1 recruitment)' }));
      for (const pr of pairs)
        box.append(
          ctl(
            pc({ target: 'coop', nodeId: n.id, pair: pr.key }, { tex: `\\omega_{\\text{${texSafe(pr.label)}}}`, name: `omega ${pr.label} ${n.label}`, title: `Cooperativity of ${pr.label}` }, () => occ.coop[pr.key] ?? 1, (v) => ((occ.coop[pr.key] = v), changed()), {
              kind: 'log',
              min: 1e-3,
              max: 1e3,
            }),
          ),
        );
    }
    box.append(h('div', { class: 'muted small', text: 'Activity of each bound state (0–1)' }));
    for (const st of states)
      box.append(
        ctl(
          pc({ target: 'activity', nodeId: n.id, state: st.key }, { tex: `a_{\\text{${texSafe(st.label)}}}`, name: `activity ${st.label} ${n.label}`, title: `Transcriptional activity of state “${st.label}”` }, () => occ.activity[st.key] ?? st.defaultActivity, (v) => ((occ.activity[st.key] = v), changed()), {
            kind: 'linear',
            min: 0,
            max: 1,
            step: 0.01,
          }),
        ),
      );
    return box;
  }

  function nodeCard(n: MotifNode): HTMLElement {
    const m = store.motif;
    const L = n.label;
    const kind = n.kind ?? 'species';
    const tags = [kind !== 'species' ? kind : '', m.input.nodeId === n.id ? 'I(t)' : '', m.outputNodeId === n.id ? 'output' : ''].filter(Boolean);
    const nref = (key: 'beta' | 'alpha' | 'basal' | 'x0'): ParamRef => ({ target: 'node', nodeId: n.id, key });
    const body: (HTMLElement | null)[] = [h('div', { class: 'toggles' }, h('span', { class: 'muted small' }, 'Kind'), kindSelector(n, structural))];
    if (kind === 'input') {
      const ed = signalEditor({
        sig: n.signal,
        sym: L,
        namePrefix: `${L} signal`,
        ref: (key) => ({ target: 'nodeSignal', nodeId: n.id, key }),
        tMax: () => Math.max(1, m.sim.tEnd),
        pc,
        changed,
      });
      controls.push(ed);
      body.push(h('div', { class: 'muted small', text: `${L} is clamped to its signal; it has no ODE and cannot be regulated.` }), ed.el);
    } else {
      body.push(h('div', { class: 'toggles' }, h('span', { class: 'muted small' }, 'Logic'), logicSelector(n, structural)));
      body.push(
        ctl(pc(nref('beta'), { tex: api.texParam('beta', L), name: `beta ${L}`, title: 'Maximal production rate' }, () => n.beta, (v) => ((n.beta = v), changed()), LOG(true))),
        ctl(pc(nref('alpha'), { tex: api.texParam('alpha', L), name: `alpha ${L}`, title: 'Degradation / dilution rate' }, () => n.alpha, (v) => ((n.alpha = v), changed()), LOG(true))),
        ctl(pc(nref('basal'), { tex: api.texParam('basal', L), name: `basal ${L}`, title: 'Basal (leak) production; leftmost slider position = 0' }, () => n.basal, (v) => ((n.basal = v), changed()), LOG(true))),
        ctl(
          pc(nref('x0'), { tex: api.texParam('x0', L), name: `initial ${L}`, title: 'Initial condition' }, () => n.x0, (v) => ((n.x0 = v), changed()), {
            kind: 'linear',
            min: 0,
            max: () => (kind === 'switch' ? 1 : Math.max(10, Math.ceil(n.x0 * 1.5))),
            step: 0.01,
          }),
        ),
      );
      if (kind === 'switch') {
        const sp = n.switchParams;
        const sref = (key: 'Ka' | 'vi' | 'Ki'): ParamRef => ({ target: 'switch', nodeId: n.id, key });
        body.push(
          h(
            'div',
            { class: 'subcard' },
            h('div', { class: 'subcard-title' }, 'Goldbeter–Koshland switch'),
            ctl(pc(sref('Ka'), { tex: `K_{a,${api.texLabel(L)}}`, name: `Ka ${L}`, title: 'Michaelis constant of activation (relative to total)' }, () => sp.Ka, (v) => ((sp.Ka = v), changed()), LOG())),
            ctl(pc(sref('vi'), { tex: `v_{i,${api.texLabel(L)}}`, name: `vi ${L}`, title: 'Maximal inactivation rate' }, () => sp.vi, (v) => ((sp.vi = v), changed()), LOG(true))),
            ctl(pc(sref('Ki'), { tex: `K_{i,${api.texLabel(L)}}`, name: `Ki ${L}`, title: 'Michaelis constant of inactivation' }, () => sp.Ki, (v) => ((sp.Ki = v), changed()), LOG())),
          ),
        );
      }
      if (n.logic === 'SUM') body.push(sumSection(n));
      if (n.logic === 'OCCUPANCY') body.push(occupancySection(n));
    }
    return card(
      `node:${n.id}`,
      m.nodes.length <= 3,
      h('span', {}, h('span', { class: 'dot', style: `background:${nodeColor(m, n.id)}` }), `Node ${L}`, ...tags.map((t) => h('span', { class: `tag ${t === 'I(t)' ? 'input' : t}` }, t))),
      'node-card',
      ...body,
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
        b.logic === 'SUM' && !(e.kind === 'linear' && e.sign === 'inh') ? h('span', { class: 'tag' }, (e.term ?? 1) === 0 ? 'gate' : `term ${e.term ?? 1}`) : null,
      ),
      'edge-card',
      edgeToggles(e, `${a.label}→${b.label}`, b.logic),
      ...edgeParamControls(e, a.label, b.label, (key) => ({ target: 'edge', edgeId: e.id, key })),
    );
  }

  function inputCard(): HTMLElement {
    const m = store.motif;
    const ed = signalEditor({
      sig: m.input.signal,
      sym: 'I',
      namePrefix: 'input',
      ref: (key) => ({ target: 'signal', key }),
      tMax: () => Math.max(1, m.sim.tEnd),
      pc,
      changed,
    });
    controls.push(ed);
    const inSel = nodeSelect('Input node', () => m.input.nodeId, (id) => store.setInputNode(id), false);
    const outSel = nodeSelect('Output node', () => m.outputNodeId, (id) => store.setOutputNode(id));
    selects.push(inSel, outSel);
    const inNode = store.node(m.input.nodeId);
    return card(
      'input',
      true,
      'Input signal I(t)',
      'input-card',
      h('div', { class: 'row2' }, inSel.el, outSel.el),
      ed.el,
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
              h('span', { class: 'muted small' }, ' · input edge'),
            ),
            edgeToggles(m.input.edge, `I→${inNode.label}`, inNode.logic),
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
    pc = makePc(paramInfoMap(m));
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

/** Make a free-text label safe inside \text{...}. */
function texSafe(s: string): string {
  return s.replace(/[\\{}$&#^_%~]/g, '');
}
