// Slider + number input pair kept in sync, with log / log-with-zero / linear scales.
import katex from 'katex';
import { h, fmt } from './dom';
import type { ParamRef } from '../model/types';
import { sweepBus } from './sweepbus';

export type Scale =
  | { kind: 'log'; min: number; max: number; zero?: boolean }
  | { kind: 'linear'; min: number; max: number | (() => number); step: number };

export interface ParamControlOpts {
  /** LaTeX label (rendered with KaTeX) */
  tex: string;
  /** Plain-text name for accessibility */
  name: string;
  title?: string;
  get(): number;
  set(v: number): void;
  scale: Scale;
  /** Hard lower bound for typed values (default 0). */
  lower?: number;
  /** Exclusive lower bound (value must be > lower). */
  strict?: boolean;
  integer?: boolean;
  /** Hard upper bound for typed values (default none). */
  upper?: number;
  /** If given, a small button selects this parameter in the sweep panel. */
  sweep?: ParamRef;
}

export interface Control {
  el: HTMLElement;
  refresh(): void;
}

const LOG_STEPS = 1000;
let uid = 0;

export function texLabel(tex: string): HTMLElement {
  const span = h('span', { class: 'tex' });
  katex.render(tex, span, { throwOnError: false, displayMode: false });
  return span;
}

export function paramControl(o: ParamControlOpts): Control {
  const id = `pc-${++uid}`;
  const sc = o.scale;
  const lower = o.lower ?? 0;
  const slider = h('input', { type: 'range', min: 0, max: LOG_STEPS, step: 1, 'aria-label': `${o.name} slider` });
  const num = h('input', { type: 'number', id, step: 'any', min: o.strict ? undefined : lower, 'aria-label': o.name });
  if (sc.kind === 'linear') {
    slider.min = String(sc.min);
    slider.step = String(sc.step);
  }
  const computeMax = () => (sc.kind === 'linear' ? (typeof sc.max === 'function' ? sc.max() : sc.max) : sc.max);
  // Dynamic maxima are frozen while the slider is being dragged (otherwise the range runs away).
  let curMax = computeMax();
  const maxOf = () => curMax;
  let dragging = false;

  const toPos = (v: number): number => {
    if (sc.kind === 'linear') return Math.min(maxOf(), Math.max(sc.min, v));
    const l0 = Math.log10(sc.min);
    const l1 = Math.log10(sc.max);
    if (sc.zero) {
      if (v <= 0) return 0;
      const f = (Math.log10(Math.max(sc.min, Math.min(sc.max, v))) - l0) / (l1 - l0);
      return 1 + Math.round(f * (LOG_STEPS - 1));
    }
    const f = (Math.log10(Math.max(sc.min, Math.min(sc.max, v))) - l0) / (l1 - l0);
    return Math.round(f * LOG_STEPS);
  };
  const fromPos = (p: number): number => {
    if (sc.kind === 'linear') return p;
    const l0 = Math.log10(sc.min);
    const l1 = Math.log10(sc.max);
    let f: number;
    if (sc.zero) {
      if (p <= 0) return 0;
      f = (p - 1) / (LOG_STEPS - 1);
    } else f = p / LOG_STEPS;
    return Number(Math.pow(10, l0 + f * (l1 - l0)).toPrecision(3));
  };

  const valid = (v: number): boolean =>
    Number.isFinite(v) && (o.strict ? v > lower : v >= lower) && (o.upper === undefined || v <= o.upper);

  function refresh(): void {
    const v = o.get();
    if (dragging) return;
    if (sc.kind === 'linear') {
      curMax = computeMax();
      slider.max = String(Math.max(curMax, sc.min + sc.step));
    }
    slider.value = String(toPos(v));
    if (document.activeElement !== num) num.value = fmt(v, 4);
    num.classList.remove('invalid');
  }

  slider.addEventListener('pointerdown', () => {
    dragging = true;
    window.addEventListener('pointerup', endDrag, { once: true });
    window.addEventListener('pointercancel', endDrag, { once: true });
  });
  const endDrag = () => {
    window.removeEventListener('pointerup', endDrag);
    window.removeEventListener('pointercancel', endDrag);
    if (!dragging) return;
    dragging = false;
    refresh();
  };
  slider.addEventListener('change', endDrag);
  slider.addEventListener('blur', endDrag);
  slider.addEventListener('input', () => {
    let v = fromPos(Number(slider.value));
    if (o.integer) v = Math.round(v);
    if (!valid(v)) return;
    o.set(v);
    num.value = fmt(v, 4);
  });
  num.addEventListener('input', () => {
    let v = Number(num.value);
    if (num.value.trim() === '' || !valid(v)) {
      num.classList.add('invalid');
      return;
    }
    if (o.integer) v = Math.round(v);
    num.classList.remove('invalid');
    o.set(v);
    slider.value = String(toPos(v));
  });
  num.addEventListener('change', () => refresh());
  num.addEventListener('blur', () => refresh());

  let sweepBtn: HTMLButtonElement | null = null;
  if (o.sweep) {
    const ref = o.sweep;
    sweepBtn = h('button', {
      type: 'button',
      class: 'sweep-btn',
      'aria-label': `Sweep ${o.name}`,
      title: `Sweep ${o.name} in the parameter-sweep panel`,
    });
    sweepBtn.innerHTML =
      '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M1 13 C4 13 5 3 8 3 S12 13 15 13" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M1 15h14" stroke="currentColor" stroke-width="1"/></svg>';
    sweepBtn.addEventListener('click', () => sweepBus.request(ref));
  }
  const el = h(
    'div',
    { class: `pc${sweepBtn ? ' has-sweep' : ''}`, title: o.title },
    h('label', { for: id, class: 'pc-label' }, texLabel(o.tex)),
    slider,
    num,
    sweepBtn,
  );
  refresh();
  return { el, refresh };
}

/** Plain number field (no slider), e.g. for nPoints or tolerances. */
export function numberField(o: {
  label: string;
  get(): number;
  set(v: number): void;
  min?: number;
  max?: number;
  integer?: boolean;
  title?: string;
}): Control {
  const id = `nf-${++uid}`;
  const num = h('input', { type: 'number', id, step: o.integer ? 1 : 'any', min: o.min, max: o.max });
  const ok = (v: number) =>
    Number.isFinite(v) && (o.min === undefined || v >= o.min) && (o.max === undefined || v <= o.max) && (!o.integer || Number.isInteger(v));
  num.addEventListener('input', () => {
    const v = Number(num.value);
    if (num.value.trim() === '' || !ok(v)) {
      num.classList.add('invalid');
      return;
    }
    num.classList.remove('invalid');
    o.set(v);
  });
  const refresh = () => {
    if (document.activeElement !== num) num.value = o.integer ? String(o.get()) : fmt(o.get(), 4);
    num.classList.remove('invalid');
  };
  num.addEventListener('change', refresh);
  num.addEventListener('blur', refresh);
  refresh();
  return { el: h('label', { class: 'field', for: id, title: o.title }, h('span', {}, o.label), num), refresh };
}
