// Signal editor (used for the legacy input I(t) and for input-kind nodes):
// type selector + the fields relevant to that type, including a small table for 'steps'.
import type { InputSignal, ParamRef, SignalType } from '../model/types';
import { h, fmt, segmented } from './dom';
import type { Control, Scale } from './controls';
// Same bounds the validator applies to steps (t uses the tOn range, value the level range).
import { PARAM_LIMITS, LIMITS } from '../math/validate';

export type SignalKey = 'level' | 'tOn' | 'tOff' | 'period' | 'duty' | 'low';

/** Factory for a parameter control (provided by the caller so labels/limits come from listParams). */
export type PcFactory = (
  ref: ParamRef,
  fallback: { tex: string; name: string; title?: string },
  get: () => number,
  set: (v: number) => void,
  scale: Scale,
) => Control;

export interface SignalEditorOpts {
  sig: InputSignal;
  /** Symbol used in hints, e.g. "I" or the node label. */
  sym: string;
  /** Plain-text prefix for control names, e.g. "input" or "node A". */
  namePrefix: string;
  ref: (key: SignalKey) => ParamRef;
  tMax: () => number;
  pc: PcFactory;
  changed: () => void;
}

const TYPES: { value: SignalType; label: string }[] = [
  { value: 'constant', label: 'Const' },
  { value: 'step', label: 'Step' },
  { value: 'pulse', label: 'Pulse' },
  { value: 'sine', label: 'Sine' },
  { value: 'square', label: 'Square' },
  { value: 'steps', label: 'Steps' },
];

const LOGZ: Scale = { kind: 'log', min: 1e-3, max: 1e3, zero: true };

export function signalHint(type: SignalType, s: string): string {
  switch (type) {
    case 'constant':
      return `${s}(t) = level`;
    case 'step':
      return `${s}(t) = level for t ≥ t_on, else 0`;
    case 'pulse':
      return `${s}(t) = level for t_on ≤ t < t_off, else 0`;
    case 'sine':
      return `${s}(t) = level·(1 + sin 2πt/T)/2`;
    case 'square':
      return `${s}(t) = low before t_on; then level for the first duty·T of each period T, low otherwise`;
    case 'steps':
      return `${s}(t) = value of the last step with t_step ≤ t (0 before the first step)`;
  }
}

/** Ensure the fields used by v3 signal types exist (older motifs). */
function ensureFields(sig: InputSignal): void {
  if (typeof sig.duty !== 'number') sig.duty = 0.5;
  if (typeof sig.low !== 'number') sig.low = 0;
  if (!Array.isArray(sig.steps)) sig.steps = [];
}

export function signalEditor(o: SignalEditorOpts): Control {
  const sig = o.sig;
  ensureFields(sig);
  let inner: Control[] = [];
  const fields = h('div', { class: 'signal-fields' });
  const hint = h('div', { class: 'muted small', text: signalHint(sig.type, o.sym) });
  let table: StepsTable | null = null;

  const lin = (max: () => number): Scale => ({ kind: 'linear', min: 0, max, step: 0.01 });
  const add = (c: Control) => {
    inner.push(c);
    fields.append(c.el);
  };
  const P = o.namePrefix;

  function renderFields(): void {
    inner = [];
    table = null;
    fields.replaceChildren();
    const t = sig.type;
    if (t === 'steps') {
      table = stepsTable(sig, o.changed);
      fields.append(table.el);
      return;
    }
    add(o.pc(o.ref('level'), { tex: '\\text{level}', name: `${P} level`, title: 'Amplitude (leftmost slider position = 0)' }, () => sig.level, (v) => ((sig.level = v), o.changed()), LOGZ));
    if (t === 'square')
      add(o.pc(o.ref('low'), { tex: '\\text{low}', name: `${P} low`, title: 'Off value (before t_on and in off-phases)' }, () => sig.low, (v) => ((sig.low = v), o.changed()), LOGZ));
    if (t === 'step' || t === 'pulse' || t === 'square')
      add(o.pc(o.ref('tOn'), { tex: 't_{\\mathrm{on}}', name: `${P} on time` }, () => sig.tOn, (v) => ((sig.tOn = v), o.changed()), lin(o.tMax)));
    if (t === 'pulse')
      add(o.pc(o.ref('tOff'), { tex: 't_{\\mathrm{off}}', name: `${P} off time` }, () => sig.tOff, (v) => ((sig.tOff = v), o.changed()), lin(o.tMax)));
    if (t === 'sine' || t === 'square')
      add(
        o.pc(o.ref('period'), { tex: 'T', name: `${P} period` }, () => sig.period, (v) => ((sig.period = v), o.changed()), {
          kind: 'log',
          min: 1e-2,
          max: 1e4,
        }),
      );
    if (t === 'square')
      add(o.pc(o.ref('duty'), { tex: '\\text{duty}', name: `${P} duty`, title: 'Fraction of each period at level (0–1)' }, () => sig.duty, (v) => ((sig.duty = v), o.changed()), { kind: 'linear', min: 0, max: 1, step: 0.01 }));
  }

  const typeSeg = segmented<SignalType>(`${P} signal type`, TYPES, sig.type, (v) => {
    sig.type = v;
    if (v === 'steps' && sig.steps.length === 0) sig.steps = [{ t: 0, value: sig.level }];
    hint.textContent = signalHint(v, o.sym);
    renderFields();
    o.changed();
  });
  typeSeg.classList.add('seg-wrap');
  renderFields();

  const el = h('div', { class: 'signal-editor' }, h('div', { class: 'toggles' }, typeSeg), hint, fields);
  return {
    el,
    refresh() {
      for (const c of inner) c.refresh();
      table?.refresh();
    },
  };
}

// ---------- steps table ----------
interface StepsTable {
  el: HTMLElement;
  refresh(): void;
}

let tblUid = 0;

function stepsTable(sig: InputSignal, changed: () => void): StepsTable {
  const uid = ++tblUid;
  const body = h('tbody');
  const msg = h('div', { class: 'small steps-msg', role: 'status', 'aria-live': 'polite' });
  const addBtn = h('button', { type: 'button', class: 'btn small', text: '+ Add step' });
  addBtn.addEventListener('click', () => {
    if (sig.steps.length >= LIMITS.maxSteps) return;
    const last = sig.steps[sig.steps.length - 1];
    sig.steps.push({ t: last ? Math.min(PARAM_LIMITS.tOn[1], Number((last.t + 1).toPrecision(6))) : 0, value: last ? last.value : 1 });
    render();
    changed();
    (body.querySelector('tr:last-child input') as HTMLInputElement | null)?.focus();
  });

  function sortAndValidate(): void {
    sig.steps.sort((a, b) => a.t - b.t);
    const dup = sig.steps.some((s, i) => i > 0 && s.t === sig.steps[i - 1].t);
    msg.textContent = dup ? 'Two steps share the same time: the later row wins.' : sig.steps.length ? '' : 'No steps: the signal is 0.';
  }

  function cell(i: number, key: 't' | 'value', label: string): HTMLTableCellElement {
    const [lo, hi] = key === 't' ? PARAM_LIMITS.tOn : PARAM_LIMITS.level;
    const inp = h('input', {
      type: 'number',
      step: 'any',
      min: lo,
      max: hi,
      'aria-label': `${label} of step ${i + 1}`,
      id: `steps-${uid}-${i}-${key}`,
      title: `${label}: ${lo} to ${hi}`,
    });
    inp.value = fmt(sig.steps[i][key], 6);
    const parse = (): number | null => {
      const v = Number(inp.value);
      return inp.value.trim() !== '' && Number.isFinite(v) && v >= lo && v <= hi ? v : null;
    };
    // Values apply live. Times stay in this row's input until the edit is committed ('change'),
    // so a params emit mid-edit never sees unsorted steps.
    inp.addEventListener('input', () => {
      const v = parse();
      inp.classList.toggle('invalid', v === null);
      if (v !== null && key === 'value') {
        sig.steps[i].value = v;
        changed();
      }
    });
    inp.addEventListener('change', () => {
      const v = parse();
      inp.classList.remove('invalid');
      if (v === null) {
        inp.value = fmt(sig.steps[i][key], 6);
        msg.textContent = `${label} must be between ${lo} and ${hi}; reverted.`;
        return;
      }
      if (key === 't' && v !== sig.steps[i].t) {
        sig.steps[i].t = v;
        render();
        changed();
      }
    });
    return h('td', {}, inp);
  }

  function render(): void {
    sortAndValidate();
    addBtn.disabled = sig.steps.length >= LIMITS.maxSteps;
    addBtn.title = addBtn.disabled ? `At most ${LIMITS.maxSteps} steps` : '';
    body.replaceChildren(
      ...sig.steps.map((_, i) => {
        const rm = h('button', { type: 'button', class: 'btn small icon', text: '×', 'aria-label': `Remove step ${i + 1}`, title: 'Remove step' });
        rm.addEventListener('click', () => {
          sig.steps.splice(i, 1);
          render();
          changed();
        });
        return h('tr', {}, cell(i, 't', 'time'), cell(i, 'value', 'value'), h('td', {}, rm));
      }),
    );
  }
  render();

  const el = h(
    'div',
    { class: 'steps-editor' },
    h('table', { class: 'steps-table' }, h('thead', {}, h('tr', {}, h('th', { text: 't' }), h('th', { text: 'value' }), h('th', {}))), body),
    h('div', { class: 'steps-foot' }, addBtn, msg),
  );
  return {
    el,
    refresh() {
      if (el.contains(document.activeElement)) return;
      render();
    },
  };
}
