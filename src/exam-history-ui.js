import {escapeHtml as esc, icon} from './ui.js';
import {localize} from './i18n.js';
import {measurementReference} from './library-ui.js';
import {examResultIndex, hasExamResults, examResults} from './exam-results.js';
import {targetSources, targetText} from './prediction-target.js';
import {decimal} from './result-matching.js';
import {historyDisplay, dimFormula, foldButton} from './history-display.js';
import {measurementRows, statistics, displayStat} from './exam-statistics.js';

const reference = exam => measurementReference(exam.measurementId || exam.importId || exam.id);
const mixed = exams => exams.some(exam => exam.importId) && exams.some(exam => exam.measurementId);
const storageLabel = exam => exam.importId ? '暫存' : '已保存';
const duplicateId = '多位已保存病人使用相同 Patient ID，未合併暫存和已保存檢查。';
const hasPredictions = (exam, index) => hasExamResults(exam, index, {power: 'all'});

// Keep the target label consistent when filtering to a single power.
function dateTargets(rows, exams) {
  if (!rows.length) return [];
  return exams.map((_, i) => {
    const cells = rows.map(row => row.cells[i]).filter(Boolean);
    const targets = new Set(cells.map(cell => cell.target));
    return targets.size < 2 ? targetText(cells[0]?.target) : targets.has('') ? '未齊' : '不同';
  });
}

function predictionAttrs(cell) {
  const hint = cell.target ? targetSources[cell.targetSource] + ' ' + targetText(cell.target) + ' D' : '缺少目標屈光度';
  return `${cell.nearest ? 'data-nearest="formula"' : ''} title="${esc(hint)}"`;
}

function defaultExams(exams, index) {
  const withResults = exams.filter(exam => hasPredictions(exam, index));
  const ordered = [...withResults, ...exams.filter(exam => !hasPredictions(exam, index))];
  if (mixed(exams)) {
    const current = exams.find(exam => exam.current);
    const temporary = current?.importId ? current : ordered.find(exam => exam.importId &&
      (hasPredictions(exam, index) || ['OD', 'OS'].some(eye => measurementRows([exam], eye).length)));
    const saved = current?.measurementId ? current : ordered.find(exam => exam.measurementId);
    if (temporary && saved) return [temporary, saved];
  }
  return ordered.slice(0, 2);
}

function choose(exams, index, state) {
  const ids = new Set(state.ids);
  let selected = exams.filter(exam => ids.has(exam.id));
  if (!selected.length) selected = defaultExams(exams, index);
  // Dates run from left to right. Keep undated records separate with explicit references.
  selected.sort((a, b) => (a.date || 'z').localeCompare(b.date || 'z'));
  state.ids = selected.map(exam => exam.id);
  state.power ||= 'auto';
  state.group ||= 'power';
  // Filtering is a projection of the same matrix, never a second lookup that
  // could reintroduce a power available only on an older calculation.
  const results = examResults(selected, index, {...state, power: 'all'});
  if (!state.eye && !results.rows.length && !measurementRows(selected, 'OD').length && measurementRows(selected, 'OS').length) {
    Object.assign(results, examResults(selected, index, {eye: 'OS', power: 'all'}));
  }
  results.dates = dateTargets(results.rows, selected);
  if (state.power === 'auto') {
    const methods = new Set(results.rows.map(row => row.method));
    const {rows, notes} = examResults(selected, index, {eye: results.eye, lens: results.lens, power: 'auto'});
    // A tie can leave the summary blank while the full series is available.
    for (const row of rows) row.canCompare = methods.has(row.method);
    Object.assign(results, {rows, notes, power: 'auto'});
  } else if (results.powers.some(option => option.value === state.power)) {
    results.rows = results.rows.filter(row => row.power === state.power);
    results.power = state.power;
  }
  if (exams[0].ambiguousOwner) results.notes.unshift(duplicateId);
  const {eye, lens, power} = results;
  Object.assign(state, {eye, lens, power});
  return {selected, results};
}

function picker(exams, index, {ids}) {
  const checked = new Set(ids);
  const showStorage = mixed(exams);
  return `<details class="history-picker">
    <summary><span>選擇檢查</span><strong>${ids.length} / ${exams.length}</strong>${icon('chevron', 12)}</summary>
    <div class="history-pop">
      <div class="history-shortcuts">
        <button type="button" data-history-mode="default">預設兩筆</button>
        <button type="button" data-history-mode="all">全選</button>
        <button type="button" data-history-mode="done">完成</button>
      </div>
      <div class="history-options">${exams.map(exam => {
        const active = checked.has(exam.id);
        return `<label>
          <input type="checkbox" data-history-exam value="${esc(exam.id)}"${active ? ' checked' : ''}${active && ids.length === 1 ? ' disabled' : ''}>
          <span><b>${esc(exam.date) || '日期不明'}</b> <small data-i18n-skip>${esc(reference(exam))}</small>
            ${exam.label ? `<small class="history-label" data-i18n-skip>${esc(exam.label)}</small>` : ''}</span>
          ${showStorage ? `<small class="history-storage">${storageLabel(exam)}</small>` : ''}
          <span class="history-badges">${exam.current ? '<small>目前檢查</small>' : ''}
            ${!hasPredictions(exam, index) ? '<small>僅測量</small>' : ''}</span></label>`;
      }).join('')}</div>
      ${showStorage ? '<p>相同 Patient ID 可直接比較，暫存檢查仍需另行保存。</p>' : ''}
    </div>
  </details>`;
}

function select(key, label, options, value) {
  const modes = key === 'power' ? [['all', '全部度數'], ['auto', '目標摘要']] : [];
  const mode = modes.find(([id]) => id === value);
  const title = mode?.[1] || options.find(item => item.value === value)?.label;
  return `<select id="history-${key}" aria-label="${label}" title="${esc(title)}"${mode ? '' : ' data-i18n-skip-attrs="title"'}>
    ${modes.map(([id, text]) => `<option value="${id}"${id === value ? ' selected' : ''}>${text}</option>`).join('')}
    ${options.map(item => `<option data-i18n-skip value="${esc(item.value)}"${item.value === value ? ' selected' : ''}>${esc(item.label)}</option>`).join('')}
  </select>`;
}

function notesMarkup({notes, power}) {
  return `<details class="history-notes">
    <summary>${notes.length ? `<span>條件提醒</span> ${notes.length}` : '統計說明'} ${icon('chevron', 10)}</summary>
    <div class="history-pop" tabindex="0">
      ${notes.length ? `<ul>${notes.map(note => `<li>${esc(note)}</li>`).join('')}</ul>` : ''}
      <p>預測值只取關聯已確認的紀錄。點選 SE 可查看原紀錄。</p>
      <p>優先使用該眼計算前的目標，其次是報告目標、貼上時目標。將滑鼠移到數值上可查看來源。</p>
      ${power === 'auto' ? `<p>點選 IOL 度數可比較同度數的各公式，點選公式名稱可比較該公式的各度數。</p>
        <p>目標摘要只列各公式最接近目標的單一度數與 SE。等距時請查看全部度數。</p>
        <p>IOL 與 SE 各自統計，平均值僅供比較。</p>` :
        '<p>每列只比較同一公式、晶體及度數的預測 SE。</p><p>各公式依 |預測 SE − Target| 標示最近值，等距並列。</p>'}
      <p>點日期或測量名稱可淡化。收合及淡化不影響統計，取消勾選檢查才會排除該次數據。</p>
      <p>測量取自各次檢查，不含工作副本的未保存修改。</p>
      <p>每列至少兩個有效值才統計。缺值和軸向不計，數值相同時不標示高低。</p>
    </div>
  </details>`;
}

function controls(exams, index, state, results) {
  const matrix = results.power === 'all' && results.rows.length > 0;
  const marked = results.rows.some(row => row.cells.some(cell => cell?.nearest));
  return `<div class="history-toolbar">
    <div class="history-eyes" role="group" aria-label="比較眼別">
      ${['OD', 'OS'].map(eye => `<button type="button" data-history-eye="${eye}" aria-pressed="${eye === state.eye}">${eye}</button>`).join('')}
    </div>
    <button type="button" data-history-reset hidden title="還原收合與淡化">${icon('refresh', 12)}<span>還原</span></button>
    ${picker(exams, index, state)}
    ${results.lenses.length ? `<div class="history-lens">
      ${select('lens', '晶體型號', results.lenses, results.lens)}
      ${select('power', '晶體度數', results.powers, results.power)}
    </div>` : ''}
  </div>
  <div class="history-tools">
    ${matrix ? `<div class="history-arrange">
      <div role="group" aria-label="排列方式">
        <button type="button" data-history-group="power" aria-pressed="${state.group === 'power'}">同度數看公式</button>
        <button type="button" data-history-group="formula" aria-pressed="${state.group === 'formula'}">同公式看度數</button>
      </div>
      <button type="button" data-history-jump="measurements">原始測量 ${icon('chevron', 11)}</button>
      <button type="button" data-history-jump="results" hidden>回到公式 ${icon('chevron', 11)}</button>
    </div>` : ''}
    <div class="history-legend">
    ${results.power !== 'auto' && results.lens ? `<button type="button" data-history-summary>${icon('arrow', 12)}<span>回到摘要</span></button>` : ''}
    <span class="history-low">最小值</span><span class="history-high">最大值</span>
    ${marked ? `<button type="button" class="near-formula" data-history-jump="formula" title="依序查看各公式最接近目標的數值">各公式最近</button>` : ''}
    ${results.power === 'auto' && results.dates.length ? '<span class="history-hint">點度數或公式比較</span>' : ''}
    ${notesMarkup(results)}
    <div class="history-arrows" hidden>
      <button type="button" data-history-shift="-1" aria-label="往左捲動">${icon('chevron', 13)}</button>
      <button type="button" data-history-shift="1" aria-label="往右捲動">${icon('chevron', 13)}</button>
    </div>
    </div>
  </div>`;
}

function marker({values, min, max}, i) {
  return min === max ? '' : values[i] === min ? 'low' : values[i] === max ? 'high' : '';
}

function rowMarkup(row) {
  const stats = statistics(row);
  const {mean, min, max} = stats;
  const {pivot} = row;
  const name = `<span data-i18n-skip>${esc(row.label)}</span>`;
  const label = row.key ? `<button type="button" data-history-dim="reading:${row.key}" aria-pressed="false" title="淡化或還原此測量">
      <span title="${esc(row.title)}">${esc(row.label)}</span> <small>${esc(row.unit)}</small></button>` :
    pivot ? `<div class="history-name"><button type="button" data-history-pivot="${pivot}" title="${pivot === 'power' ? '同度數看公式' : '同公式看度數'}">${name}</button>
      ${pivot === 'formula' ? dimFormula(row.method) : ''}</div>` :
      `<button type="button" data-history-dim="${esc(row.method)}" aria-pressed="false" title="淡化或還原此公式">${name}</button>`;
  const cells = row.cells.map((cell, i) => {
    if (!cell) return '<td class="history-missing">—</td>';
    const mark = marker(stats, i);
    const content = cell.runId ? `<button type="button" data-result-action="open" data-result-id="${esc(cell.runId)}"
      ${predictionAttrs(cell)}>
      <span class="sr-only">查看原紀錄</span>${cell.nearest ? '<span class="sr-only">各公式最近</span>' : ''}${esc(cell.value)}</button>` : esc(cell.value);
    return `<td${mark ? ` class="history-${mark}"` : ''}>${mark ? `<span class="sr-only">${mark === 'low' ? '最小值' : '最大值'}</span>` : ''}${content}</td>`;
  }).join('');
  const attr = row.method ? ` data-history-power="${esc(row.power)}" data-method="${esc(row.method)}"` :
    row.key ? ` data-measurement="${row.key}"` : '';
  return `<tr${attr}><th scope="row">${label}</th>${cells}
    <td class="history-limit">${displayStat(min)}</td><td class="history-limit">${displayStat(max)}</td>
    <td class="history-mean">${displayStat(mean)}</td></tr>`;
}

// The power opens a comparison. The SE keeps the original capture link.
// Aggregate values are not site predictions and have neither action.
function pairRow(row) {
  const iol = statistics({cells: row.cells.map(cell => cell && {value: cell.iolPower})});
  const se = statistics(row);
  function value(key, numeric, mark) {
    return `<span data-metric="${key}"${mark ? ` class="history-${mark}"` : ''}>${esc(numeric)}</span>`;
  }
  const cells = row.cells.map((cell, i) => {
    if (!cell) return '<td class="history-missing">—</td>';
    return `<td>
      <button type="button" data-history-pivot="power" data-power="${esc(decimal(cell.iolPower))}"
        data-history-run="${esc(cell.runId)}" title="同度數看公式">
        <span class="sr-only">同度數看公式</span>${value('iol', cell.iolPower, marker(iol, i))}
      </button>
      <button type="button" data-result-action="open" data-result-id="${esc(cell.runId)}" ${predictionAttrs(cell)}>
        <span class="sr-only">查看原紀錄</span><span class="sr-only">預測 SE (D)</span>${value('se', cell.value, marker(se, i))}
      </button>
    </td>`;
  }).join('');
  const summary = ['min', 'max', 'mean'].map(key => `<td class="history-${key === 'mean' ? 'mean' : 'limit'}">
    ${value('iol', displayStat(iol[key]))}${value('se', displayStat(se[key]))}</td>`).join('');
  const name = `<span data-i18n-skip>${esc(row.label)}</span>`;
  return `<tr class="history-pair" data-method="${esc(row.method)}"><th scope="row"><div class="history-pair-name">
    <div class="history-name">
      ${row.canCompare ? `<button type="button" data-history-pivot="formula" title="同公式看度數">${name}</button>` : name}
      ${dimFormula(row.method)}
    </div>
    <small>IOL<br>SE</small></div></th>${cells}${summary}</tr>`;
}

function dateHeader(exam, duplicates, showStorage, target) {
  const date = exam.date ? `<time datetime="${esc(exam.date)}"><small>${esc(exam.date.slice(0,4))}</small>${esc(exam.date.slice(5))}</time>` : '<span>日期不明</span>';
  const ref = !exam.date || duplicates ? `<small data-i18n-skip>${esc(reference(exam))}</small>` : '';
  const storage = showStorage ? `<small class="history-storage">${storageLabel(exam)}</small>` : '';
  const hint = [exam.label, exam.date, reference(exam)].filter(Boolean).join(' · ');
  return `<th scope="col" data-i18n-skip-attrs="title" title="${esc(hint)}"><button type="button"
    data-history-date="${esc(exam.id)}" aria-pressed="false" title="淡化或還原此檢查，仍納入統計">${date}${ref}${storage}
    ${target ? `<span class="history-target">${esc(target)}</span>` : ''}</button></th>`;
}

// Reorder the same rows without changing the selected dates or recomputing
// a prediction. One row always represents one formula at one exact power.
function matrixMarkup(results, byFormula, band) {
  const groups = new Map();
  for (const row of results.rows) {
    const key = byFormula ? row.method : row.power;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  // Match the website and the current exam, with higher powers at the top.
  const sections = [...groups.values()];
  if (byFormula) {
    // A formula missing the lowest power still keeps its original position.
    sections.sort((a, b) => a[0].order - b[0].order);
    for (const rows of sections) rows.reverse();
  } else sections.reverse();
  return sections.map(rows => {
    const first = rows[0];
    const title = byFormula ? first.label : 'IOL ' + first.powerLabel;
    const key = byFormula ? 'method:' + first.method : 'power:' + first.power;
    const header = foldButton(key, `<strong data-i18n-skip>${esc(title)}</strong><span>預測 SE (D)</span>`) +
      (byFormula ? dimFormula(first.method) : '');
    return `<tbody class="history-block">${band(header, true)}
      ${rows.map(row => rowMarkup(byFormula ? {...row, label: row.powerLabel, pivot: 'power'} : {...row, pivot: 'formula'})).join('')}
    </tbody>`;
  }).join('');
}

function table(exams, results, state) {
  const rows = measurementRows(exams, state.eye);
  const core = rows.filter(row => !row.extra), extra = rows.filter(row => row.extra);
  const dates = new Map();
  const showStorage = mixed(exams), paired = results.power === 'auto';
  for (const exam of exams) dates.set(exam.date, (dates.get(exam.date) || 0) + 1);
  // Hidden min/max columns must also be absent from the section bands on a narrow panel.
  const band = (content, group = false) => `<tr class="history-band"${group ? ' data-history-block' : ''}>
    <th scope="rowgroup" colspan="${exams.length + 2}"><div>${content}</div></th>
    <td colspan="2" class="history-limit"></td></tr>`;
  const toggle = extra.length ? `<button type="button" data-history-extra aria-expanded="${Boolean(state.extra)}">
    <span>其他測量</span> (${extra.length}) ${icon('chevron', 11)}</button>` : '';
  const comparison = results.power === 'all' && results.rows.length ?
    matrixMarkup(results, state.group === 'formula', band) :
    `<tbody>${results.rows.length ? band(foldButton('predictions', `<strong>${paired ? '晶體度數與預測術後 SE (D)' : '預測術後 SE (D)'}</strong>`)) +
      results.rows.map(paired ? pairRow : rowMarkup).join('') : band('此眼尚無可比較的預測值。')}</tbody>`;
  const density = exams.length >= 4 ? ' history-dense history-four' : exams.length === 3 ? ' history-dense' : '';
  return `<div class="history-viewport" tabindex="0" role="region" aria-label="歷次比較">
    <table class="history-table${density}" style="--exam-count:${exams.length}">
      <thead><tr><th scope="col"><span>檢查日期</span>${results.dates.length ? '<span class="history-target">Target (D)</span>' : ''}</th>
        ${exams.map((exam, i) => dateHeader(exam, dates.get(exam.date) > 1, showStorage, results.dates[i])).join('')}
        <th scope="col" class="history-limit">最小值</th><th scope="col" class="history-limit">最大值</th>
        <th scope="col" class="history-mean">平均</th></tr></thead>
      ${comparison}
      <tbody class="history-measurements">
        ${band(foldButton('readings', '<strong>原始測量</strong>')) + core.map(rowMarkup).join('')}
        ${!rows.length ? band('此眼無測量值。') : ''}
        ${toggle ? band(toggle) : ''}${state.extra ? extra.map(rowMarkup).join('') : ''}
      </tbody>
    </table>
  </div>`;
}

function content(exams, index, state) {
  const {selected, results} = choose(exams, index, state);
  return controls(exams, index, state, results) + table(selected, results, state);
}

export function examHistoryMarkup(exams, runs, state = {}) {
  if (exams.length < 2) {
    const message = !exams.length ? '請先選擇已歸戶的檢查，或含 Patient ID 的暫存檢查。' :
      exams[0].ambiguousOwner ? duplicateId : '目前只有一筆檢查。匯入相同 Patient ID 的資料即可比較，包含暫存檢查。';
    return `<p class="empty-note" role="status">${message}</p>`;
  }
  state.index = examResultIndex(runs);
  return `<div class="exam-history">${content(exams, state.index, state)}</div>`;
}

export function bindExamHistory(root, exams, runs, state) {
  const view = root.querySelector('.exam-history');
  if (!view) return;
  const index = state.index || examResultIndex(runs);
  const get = selector => view.querySelector(selector);
  let returnPosition = 0;
  // The date cells are sticky. The thead itself scrolls with the table.
  const dateEdge = () => get('thead th').getBoundingClientRect().bottom;
  const syncArrows = () => {
    const port = get('.history-viewport');
    const max = port.scrollWidth - port.clientWidth;
    get('.history-arrows').hidden = max < 2;
    get('[data-history-shift="-1"]').disabled = port.scrollLeft < 1;
    get('[data-history-shift="1"]').disabled = port.scrollLeft + 1 >= max;
    const jump = get('[data-history-jump="measurements"]');
    if (jump) {
      const readings = get('.history-measurements').getBoundingClientRect();
      const atReadings = port.scrollTop > 0 && (readings.top <= dateEdge() + 2 ||
        port.scrollTop + port.clientHeight + 1 >= port.scrollHeight);
      jump.hidden = atReadings || port.scrollHeight <= port.clientHeight;
      get('[data-history-jump="results"]').hidden = !atReadings;
    }
  };
  const sizeHeader = () => {
    const height = get('thead').getBoundingClientRect().height;
    get('.history-table').style.setProperty('--history-head', height + 'px');
    syncArrows();
  };
  const display = historyDisplay(view, state, sizeHeader);
  let lastMatch, summaryOrigin;
  const mount = () => {
    lastMatch = null;
    display.sync();
    get('.history-viewport').addEventListener('scroll', syncArrows);
    sizeHeader();
  };
  function jumpTo(target) {
    display.expand(target);
    const port = get('.history-viewport');
    const at = target.getBoundingClientRect().top - dateEdge();
    port.scrollTop += at;
    syncArrows();
  }
  function reveal(cell) {
    const port = get('.history-viewport');
    jumpTo(cell.closest('tbody'));
    const bounds = cell.getBoundingClientRect();
    const bottom = port.getBoundingClientRect().top + port.clientHeight;
    if (bounds.bottom > bottom) port.scrollTop += bounds.bottom - bottom + 4;
    const td = cell.closest('td');
    if (td) {
      const left = get('thead th').getBoundingClientRect().right;
      const stats = [...view.querySelectorAll('thead .history-limit, thead .history-mean')];
      const right = stats.find(th => th.offsetWidth)?.getBoundingClientRect().left;
      if (bounds.left < left || bounds.right > right) port.scrollLeft += td.getBoundingClientRect().left - left;
    }
    cell.focus({preventScroll: true});
  }
  const redraw = (focus, option) => {
    const {scrollLeft, scrollTop} = get('.history-viewport');
    const listTop = get('.history-options').scrollTop;
    view.innerHTML = content(exams, index, state);
    localize(view);
    if (option != null) {
      get('.history-picker').open = true;
      get('.history-options').scrollTop = listTop;
      const input = [...view.querySelectorAll('[data-history-exam]')].find(el => el.value === option);
      if (input && !input.disabled) input.focus({preventScroll: true});
      else get('.history-picker summary').focus({preventScroll: true});
    } else if (focus) get(focus)?.focus({preventScroll: true});
    get('.history-viewport').scrollLeft = scrollLeft;
    if (focus === '[data-history-extra]') get('.history-viewport').scrollTop = scrollTop;
    else returnPosition = 0;
    mount();
  };
  function pivot(button) {
    const source = button.closest('tr');
    const {method} = source.dataset;
    const power = button.dataset.power ?? source.dataset.historyPower;
    if (state.power === 'auto') {
      const {scrollTop, scrollLeft} = get('.history-viewport');
      summaryOrigin = {method, run: button.dataset.historyRun, scrollTop, scrollLeft};
    }
    Object.assign(state, {power: 'all', group: button.dataset.historyPivot});
    redraw();
    // Use the site/formula key and canonical decimal, never the printed label
    // or a rounded value. A summary formula link targets the entire section.
    const row = [...view.querySelectorAll('tr[data-history-power]')].find(({dataset}) =>
      dataset.method === method && (power === undefined || dataset.historyPower === power));
    if (!row) return;
    reveal(power === undefined ? row.closest('tbody').querySelector('[data-history-fold]') :
      row.querySelector('[data-history-pivot]'));
  }
  function backToSummary() {
    state.power = 'auto';
    state.folded.delete('predictions');
    redraw('#history-power');
    if (!summaryOrigin) return;
    const {method, run, scrollTop, scrollLeft} = summaryOrigin;
    summaryOrigin = null;
    const link = [...view.querySelectorAll('.history-pair [data-history-pivot]')].find(button =>
      button.closest('tr').dataset.method === method && button.dataset.historyRun === run);
    if (!link) return;
    Object.assign(get('.history-viewport'), {scrollTop, scrollLeft});
    link.focus({preventScroll: true});
  }
  mount();
  const Resize = view.ownerDocument.defaultView?.ResizeObserver;
  if (Resize) {
    const observer = new Resize(() => view.isConnected ? sizeHeader() : observer.disconnect());
    observer.observe(view);
  }
  view.addEventListener('pointerdown', event => {
    const panel = get('details[open]');
    if (panel && !panel.contains(event.target)) panel.open = false;
  });
  view.addEventListener('focusout', event => {
    const panel = event.target.closest('details');
    if (panel && event.relatedTarget && !panel.contains(event.relatedTarget)) panel.open = false;
  });
  view.addEventListener('keydown', event => {
    const panel = event.target.closest('details[open]');
    if (panel && event.key === 'Escape') {
      event.preventDefault();
      panel.open = false;
      panel.querySelector('summary').focus();
    }
  });
  view.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || display.handle(button)) return;
    const {historyEye, historyMode, historyShift, historyGroup, historyPivot, historyJump} = button.dataset;
    if (button.hasAttribute('data-history-summary')) return backToSummary();
    if (historyEye) {
      if (historyEye === state.eye) return;
      summaryOrigin = null;
      Object.assign(state, {eye: historyEye, lens: '', power: state.power === 'auto' ? 'auto' : 'all'});
      redraw(`[data-history-eye="${historyEye}"]`);
    } else if (historyPivot) {
      pivot(button);
    } else if (historyGroup) {
      if (historyGroup === state.group) return;
      state.group = historyGroup;
      redraw(`[data-history-group="${historyGroup}"]`);
    } else if (historyJump) {
      const port = get('.history-viewport');
      if (historyJump === 'measurements') {
        returnPosition = port.scrollTop;
        jumpTo(get('.history-measurements'));
      } else if (historyJump === 'formula') {
        const matches = [...view.querySelectorAll('[data-nearest=formula]')];
        lastMatch = matches[(matches.indexOf(lastMatch) + 1) % matches.length];
        reveal(lastMatch);
      } else {
        port.scrollTop = returnPosition;
        returnPosition = 0;
        syncArrows();
      }
    } else if (historyMode) {
      if (historyMode !== 'done') summaryOrigin = null;
      if (historyMode === 'all') state.ids = exams.map(exam => exam.id);
      if (historyMode === 'default') state.ids = [];
      redraw('.history-picker summary');
    } else if (historyShift) {
      const port = get('.history-viewport');
      port.scrollLeft += Number(historyShift) * get('thead th:nth-child(2)').getBoundingClientRect().width;
    } else if (button.hasAttribute('data-history-extra')) {
      state.extra = !state.extra;
      redraw('[data-history-extra]');
    }
  });
  view.addEventListener('change', ({target}) => {
    summaryOrigin = null;
    if (target.matches('[data-history-exam]')) {
      state.ids = [...view.querySelectorAll('[data-history-exam]:checked')].map(el => el.value);
      redraw(null, target.value);
    } else if (target.id === 'history-lens') {
      Object.assign(state, {lens: target.value, power: state.power === 'auto' ? 'auto' : 'all'});
      redraw('#history-lens');
    } else if (target.id === 'history-power') {
      state.power = target.value;
      redraw('#history-power');
    }
  });
}
