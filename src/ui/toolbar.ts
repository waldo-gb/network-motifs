// Editor toolbar: presets, JSON save/load, clear, input/output selectors, Finalize; validation issues.
import { api } from '../api';
import type { NodeId } from '../model/types';
import { h, downloadText } from './dom';
import { store } from './store';

export interface Toolbar {
  el: HTMLElement;
  issues: HTMLElement;
}

/** <select> listing the motif's nodes; re-populated on structure changes. */
export function nodeSelect(
  label: string,
  get: () => NodeId | null,
  set: (id: NodeId | null) => void,
  allowInputKind = true,
): { el: HTMLElement; update(): void } {
  const id = `sel-${label.toLowerCase().replace(/\W+/g, '-')}-${Math.random().toString(36).slice(2, 7)}`;
  const select = h('select', { id });
  select.addEventListener('change', () => set(select.value || null));
  const el = h('label', { class: 'field inline', for: id }, h('span', {}, label), select);
  function update(): void {
    const cur = get();
    select.replaceChildren(
      h('option', { value: '', text: 'none' }),
      ...store.motif.nodes
        .filter((n) => allowInputKind || n.kind !== 'input' || n.id === cur)
        .map((n) => h('option', { value: n.id, text: n.label, selected: n.id === cur })),
    );
    select.value = cur ?? '';
    select.disabled = store.motif.nodes.length === 0;
  }
  update();
  return { el, update };
}

export function createToolbar(): Toolbar {
  // presets
  const presetSel = h(
    'select',
    { id: 'preset-select', title: 'Load a preset motif' },
    h('option', { value: '', text: 'Presets…' }),
    ...presetGroups().map(([label, ps]) =>
      h('optgroup', { label }, ...ps.map((p) => h('option', { value: p.id, text: p.name, title: p.description }))),
    ),
  );
  presetSel.addEventListener('change', () => {
    const p = api.presets.find((pp) => pp.id === presetSel.value);
    presetSel.value = '';
    if (!p) return;
    store.replaceMotif(p.build(), true);
    setNote(`${p.name}: ${p.description}`);
  });
  const presetLabel = h('label', { class: 'sr-only', for: 'preset-select', text: 'Presets' });

  // save / load
  const saveBtn = button('Save JSON', 'Download the motif as JSON', () => {
    downloadText(api.toJSON(store.motif), 'motif.json', 'application/json');
  });
  const fileInput = h('input', { type: 'file', accept: '.json,application/json', class: 'sr-only', tabindex: -1, 'aria-hidden': 'true' });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (!f) return;
    try {
      const m = api.fromJSON(await f.text());
      store.replaceMotif(m, true);
      setNote(`Loaded ${f.name}`);
    } catch (err) {
      setNote(`Could not load ${f.name}: ${(err as Error).message}`, true);
    }
  });
  const loadBtn = button('Load JSON', 'Load a motif from a JSON file', () => fileInput.click());
  const clearBtn = button('Clear', 'Remove all nodes and edges', () => {
    if (store.motif.nodes.length && !confirm('Clear the whole motif?')) return;
    store.clear();
    setNote('');
  });

  const inSel = nodeSelect('Input', () => store.motif.input.nodeId, (id) => store.setInputNode(id), false);
  const outSel = nodeSelect('Output', () => store.motif.outputNodeId, (id) => store.setOutputNode(id));

  const finalizeBtn = h('button', { type: 'button', class: 'btn primary finalize', text: 'Finalize ▸' });
  finalizeBtn.addEventListener('click', () => store.finalize());

  const note = h('div', { class: 'toolbar-note', role: 'status', 'aria-live': 'polite' });
  function setNote(text: string, error = false): void {
    note.textContent = text;
    note.title = text;
    note.classList.toggle('error', error);
  }

  const issues = h('ul', { class: 'issues', 'aria-live': 'polite' });

  const el = h(
    'div',
    { class: 'toolbar' },
    h(
      'div',
      { class: 'toolbar-row' },
      presetLabel,
      presetSel,
      saveBtn,
      loadBtn,
      fileInput,
      clearBtn,
    ),
    h('div', { class: 'toolbar-row' }, inSel.el, outSel.el, h('span', { class: 'spacer' }), finalizeBtn),
    note,
  );

  function update(): void {
    inSel.update();
    outSel.update();
    const list = store.motif.nodes.length ? api.validate(store.motif) : [];
    issues.replaceChildren(
      ...list.map((i) => h('li', { class: i.level }, h('strong', {}, i.level === 'error' ? 'Error: ' : 'Warning: '), i.message)),
    );
    finalizeBtn.disabled = !store.canFinalize();
    // Only save files that Load JSON will accept again.
    saveBtn.disabled = !store.canFinalize();
    saveBtn.title = saveBtn.disabled ? 'Fix the errors below to save (saved files must load back)' : 'Download the motif as JSON';
    const stale = store.stale;
    finalizeBtn.textContent = !store.finalized ? 'Finalize ▸' : stale ? 'Re-finalize ▸' : 'Finalized ✓';
    finalizeBtn.classList.toggle('done', store.finalized && !stale);
    finalizeBtn.classList.toggle('stale', stale);
    finalizeBtn.title = finalizeBtn.disabled
      ? 'Fix the errors below (and add at least one node) to finalize'
      : 'Build the model and open the analysis panel';
  }
  store.subscribe((k) => {
    if (k === 'structure' || k === 'analysis' || k === 'params') update();
  });
  update();
  return { el, issues };
}

function button(label: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = h('button', { type: 'button', class: 'btn', title, text: label });
  b.addEventListener('click', onClick);
  return b;
}

/** Classic motifs vs paper models (ids/names carrying a publication year, e.g. "bessonnard2014"). */
function presetGroups(): [string, typeof api.presets][] {
  const isPaper = (p: (typeof api.presets)[number]) => /(19|20)\d\d/.test(p.id) || /(19|20)\d\d|et al\./.test(p.name);
  const paper = api.presets.filter(isPaper);
  const classic = api.presets.filter((p) => !isPaper(p));
  return [
    ['Classic motifs', classic],
    ['Paper models', paper],
  ].filter(([, ps]) => (ps as unknown[]).length > 0) as [string, typeof api.presets][];
}
