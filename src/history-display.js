import {escapeHtml as esc, icon} from './ui.js';

export function foldButton(key, heading) {
  return `<button type="button" data-history-fold="${esc(key)}" aria-expanded="true"
    title="收合或展開此區">${icon('chevron', 11)}${heading}</button>`;
}

export function dimFormula(method) {
  return `<button type="button" data-history-dim="${esc(method)}" aria-pressed="false"
    aria-label="淡化或還原此公式" title="淡化或還原此公式">${icon('eye', 12)}</button>`;
}

function toggle(set, key) {
  if (!set.delete(key)) set.add(key);
}

// Visibility is local to the view. A dimmed date is still included in the
// statistics, unlike a date explicitly removed in the exam picker.
export function historyDisplay(view, state, resize) {
  const get = selector => view.querySelector(selector);
  const all = selector => view.querySelectorAll(selector);
  const muted = state.muted ??= new Set();
  const folded = state.folded ??= new Set();
  const clear = () => {
    muted.clear();
    folded.clear();
  };
  function sync() {
    const scope = JSON.stringify([state.eye, state.lens]);
    if (state.displayScope !== scope) clear();
    state.displayScope = scope;
    const mutedColumns = new Set();
    for (const button of all('[data-history-date]')) {
      const th = button.closest('th');
      const dim = muted.has('date:' + button.dataset.historyDate);
      if (dim) mutedColumns.add(th.cellIndex);
      th.classList.toggle('history-muted', dim);
      button.setAttribute('aria-pressed', String(dim));
    }
    for (const button of all('[data-history-dim]')) {
      button.setAttribute('aria-pressed', String(muted.has(button.dataset.historyDim)));
    }
    for (const button of all('[data-history-fold]')) {
      const collapsed = folded.has(button.dataset.historyFold);
      button.setAttribute('aria-expanded', String(!collapsed));
      for (const row of button.closest('tbody').rows) {
        if (row.sectionRowIndex > 0) row.hidden = collapsed;
      }
    }
    for (const row of all('tbody tr:not(.history-band)')) {
      const key = row.dataset.method || 'reading:' + row.dataset.measurement;
      row.classList.toggle('history-muted', muted.has(key));
      for (const td of row.cells) {
        if (td.cellIndex) td.classList.toggle('history-muted', mutedColumns.has(td.cellIndex));
      }
    }
    get('[data-history-reset]').hidden = !folded.size && !muted.size;
  }
  function expand(section) {
    const button = section?.querySelector('[data-history-fold]');
    if (button && folded.delete(button.dataset.historyFold)) {
      sync();
      resize();
    }
  }
  function handle(button) {
    const {historyFold, historyDate, historyDim, historyReset} = button.dataset;
    if (historyFold) toggle(folded, historyFold);
    else if (historyDate) toggle(muted, 'date:' + historyDate);
    else if (historyDim) toggle(muted, historyDim);
    else if (historyReset !== undefined) clear();
    else return false;
    const section = button.closest('tbody');
    const before = section?.getBoundingClientRect().top;
    sync();
    resize();
    if (historyFold && button.getAttribute('aria-expanded') === 'false') {
      const top = get('thead th').getBoundingClientRect().bottom;
      if (before < top) get('.history-viewport').scrollTop += section.getBoundingClientRect().top - top;
    }
    if (historyReset !== undefined) get('.history-viewport').focus({preventScroll: true});
    return true;
  }
  return {sync, handle, expand};
}
