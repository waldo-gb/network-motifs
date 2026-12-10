import 'katex/dist/katex.min.css';
import 'uplot/dist/uPlot.min.css';
import './styles.css';
import { h } from './ui/dom';
import { createEditor } from './ui/editor';
import { createToolbar } from './ui/toolbar';
import { createAnalysis } from './ui/analysis';

function mount(root: HTMLElement): void {
  const toolbar = createToolbar();
  const editor = createEditor();
  const editorPane = h(
    'section',
    { class: 'pane editor-pane', 'aria-label': 'Motif editor' },
    h('header', { class: 'pane-head' }, h('h2', {}, 'Motif editor')),
    toolbar.el,
    editor.el,
    toolbar.issues,
  );
  const app = h(
    'div',
    { class: 'app' },
    h(
      'header',
      { class: 'app-bar' },
      h('h1', {}, h('span', { class: 'logo', 'aria-hidden': 'true' }, '⊣'), 'Network Motif Explorer'),
      h('span', { class: 'muted small' }, 'Design a regulatory motif (≤ 12 nodes), finalize it, and explore its ODE dynamics.'),
    ),
    h('main', { class: 'panes' }, editorPane, createAnalysis()),
  );
  root.replaceChildren(app);
}

mount(document.getElementById('app')!);
