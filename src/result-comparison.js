import {escapeHtml as esc, icon} from './ui.js';
import {fieldLabel, NUMERIC_FIELDS} from './model.js';
import {localize} from './i18n.js';
import {available, constantKey, constants, decimal, predictionLens} from './result-matching.js';
import {automaticPairs} from './exam-results.js';
import {nearestToTarget, predictionTarget, targetSources, targetText} from './prediction-target.js';

const eyes = ['OD', 'OS'];
const numericFields = new Set(NUMERIC_FIELDS);
const source = text => `<span data-i18n-skip>${esc(text)}</span>`;
const multipleFormulas = set => new Set(set.entries.map(({group}) => group.formula.trim().toLowerCase())).size > 1;

function belongsTo(association, selection) {
  if (association?.status !== 'confirmed') return false;
  if (selection.importId) return association.importId === selection.importId && !association.patientId && !association.measurementId;
  return selection.patientId && selection.measurementId && !association.importId &&
    association.patientId === selection.patientId && association.measurementId === selection.measurementId;
}

function comparisonSets(runs, selection) {
  const sets = new Map();
  function getSet({eye, maker, model, lens, power = 'auto'}) {
    const key = JSON.stringify([eye, lens, power]);
    if (!sets.has(key)) sets.set(key, {eye, maker, model, lens, power, entries: [], missing: new Set(), warnings: new Map()});
    return sets.get(key);
  }
  for (const run of runs) {
    if (!belongsTo(run.association, selection)) continue;
    const predictions = new Map();
    for (const group of run.groups) {
      if (!eyes.includes(group.eye) || !available(group.formula)) continue;
      // A report may include several lenses among the rows of one formula.
      // Each capture gets its own column, even when it repeats a prior formula.
      const columns = new Map();
      const evidence = predictionTarget(run, group);
      predictions.set(group, new Map());
      for (const row of group.rows) {
        const match = predictionLens(group, row);
        if (!match) continue;
        const set = getSet(match);
        // Share a view-only point between the matrix and fixed power. Selecting a single
        // power must not change which prediction is closest to the target.
        const point = {run, group, row, evidence, value: row.predictedRefraction, target: evidence.value};
        predictions.get(group).set(row, point);
        if (decimal(point.value)) set.entries.push(point);
        else set.missing.add(group.formula);
        const matrix = getSet({...match, power: 'all'});
        if (!columns.has(matrix)) columns.set(matrix, {run, group, evidence, target: evidence.value, cells: new Map()});
        const {cells} = columns.get(matrix);
        if (!cells.has(match.power)) cells.set(match.power, []);
        cells.get(match.power).push(point);
      }
      for (const [matrix, column] of columns) {
        const cells = [...column.cells.values()].flat();
        if (!cells.some(point => decimal(point.value))) continue;
        const nearest = nearestToTarget(cells);
        column.nearest = nearest.size > 0;
        for (const point of nearest) point.nearest = true;
        matrix.entries.push(column);
        matrix.powers ??= new Map();
        for (const [power, rows] of column.cells) {
          if (!matrix.powers.has(power)) matrix.powers.set(power, rows[0].row.iolPower);
          if (rows.some(point => !decimal(point.value))) matrix.missing.add(group.formula);
        }
      }
    }
    for (const pair of automaticPairs(run)) {
      const set = getSet(pair);
      for (const message of [pair.issue, pair.note].filter(Boolean)) {
        if (!set.warnings.has(message)) set.warnings.set(message, new Set());
        set.warnings.get(message).add(pair.formula);
      }
      const point = predictions.get(pair.group)?.get(pair.row);
      // Every summary entry is already the unique closest prediction.
      // Suppress its highlight without changing the full series.
      if (!pair.issue && point) set.entries.push({...point, nearest: false});
    }
  }
  // One formula can still provide a useful series. A repeat of one power
  // alone is neither a series nor a comparison across formulas.
  return [...sets.values()].filter(set => {
    if (set.power === 'all') return set.powers?.size > 1;
    if (!multipleFormulas(set)) return false;
    // A single power already has a fixed view.
    return set.power !== 'auto' || getSet({...set, power: 'all'}).powers?.size > 1;
  });
}

function contextNotes({entries, maker, missing, warnings}) {
  const notes = [];
  const note = text => notes.push(`<span>${text}</span>`);
  const check = (values, different, missing) => {
    const known = values.filter(Boolean);
    if (new Set(known).size > 1) note(different);
    if (known.length < values.length) note(missing);
  };
  if (missing.size) notes.push(`<span><span>缺少預測值，已略過</span> ${source([...missing].join(', '))}</span>`);
  for (const [message, formulas] of warnings) {
    notes.push(`<span><span>${esc(message)}</span> ${source([...formulas].join(', '))}</span>`);
  }
  if (!maker) note('製造商未標示');
  const groups = entries.map(entry => entry.group);
  check(groups.map(constantKey), '常數或名稱不同', '缺少常數');
  check(entries.map(entry => entry.target), '目標屈光度不同', '缺少目標屈光度');
  const conflicts = new Set(entries.filter(entry => entry.evidence.conflict).map(entry =>
    entry.target ? '計算前的目標與報告不符，採用計算前的目標。' : '目標屈光度無效或矛盾，未標示最接近值。'));
  for (const message of conflicts) if (!warnings.has(message)) note(message);
  check(groups.map(group => available(group.sourceLabel) && group.sourceLabel), '結果區標示不同', '缺少結果區標示');
  if (groups.some(group => group.cylinderPlane || group.cylinderNotation)) {
    check(groups.map(group => group.cylinderPlane), '柱鏡平面不同', '缺少柱鏡平面');
    check(groups.map(group => group.cylinderNotation), '柱鏡慣例不同', '缺少柱鏡慣例');
  }

  // Only a result echo is evidence for comparison. Pasted and observed forms
  // can be reviewed separately in the source record and never fill these gaps.
  const keys = new Set(groups.flatMap(group => Object.keys(group.inputEcho || {})));
  const changed = [], partial = [];
  for (const key of keys) {
    const values = groups.map(group => group.inputEcho?.[key])
      .map(value => numericFields.has(key) ? decimal(value) : value)
      .filter(value => value != null && value !== '');
    if (values.length < groups.length) partial.push(fieldLabel(key));
    if (new Set(values).size > 1) changed.push(fieldLabel(key));
  }
  if (!keys.size) note('缺少輸入回顯');
  if (changed.length) notes.push(`<span><span>回顯值不同</span> ${source(changed.join(', '))}</span>`);
  if (partial.length) notes.push(`<span><span>部分未回顯</span> ${source(partial.join(', '))}</span>`);
  return notes.length ? `<div class="comparison-notes">${notes.join('')}</div>` : '';
}

function recordedConstants(group) {
  const recorded = constants(group).map(({name, value, unit}) => [name, String(value), unit !== '1' && unit].filter(Boolean).join(' '));
  return recorded.length ? source(recorded.join(' · ')) : '<span>缺少常數</span>';
}

function originMarkup(run) {
  const date = new Date(run.capturedAt);
  const time = Number.isFinite(date.getTime()) ? source(date.toLocaleString('sv-SE')) : '<span>未記錄日期</span>';
  return `<span>${source(run.siteName || run.siteId)} · ${time}</span>`;
}

function targetValue(target) {
  return target ? source(targetText(target) + ' D') : '—';
}

function targetMarkup(entry) {
  return `<span>${targetSources[entry.evidence.source] || '目標'}</span> ${targetValue(entry.target)}`;
}

function comparisonContext({run, group}, repeated = false) {
  const inputs = Object.entries(group.inputEcho || {}).map(([key, value]) =>
    `<span>${source(fieldLabel(key))} ${typeof value === 'boolean' ? `<span>${value ? '是' : '否'}</span>` : source(value)}</span>`);
  return `<div class="comparison-context">
      ${repeated ? '' : `<div>${originMarkup(run)}</div>`}
      ${available(group.sourceLabel) ? source(group.sourceLabel) : '<span>缺少結果區標示</span>'}
      ${group.cylinderPlane ? `<div>${group.cylinderPlane === 'iol' ? 'IOL 平面' : '角膜平面'}</div>` : ''}
      ${group.cylinderNotation ? `<div>${group.cylinderNotation === 'minus' ? '負柱鏡顯示' : '正柱鏡顯示'}</div>` : ''}
      <div class="comparison-echo"><strong>結果區回顯的輸入</strong>${inputs.join('') || '<span>未提供</span>'}</div>
      <div class="comparison-link"><span>${run.association.automatic ? '自動關聯' : '手動關聯'}</span>
        <button type="button" data-result-action="open" data-result-id="${esc(run.id)}">查看原紀錄</button>
      </div>
    </div>`;
}

function comparisonRow(entry, repeated) {
  const {run, group, row, nearest} = entry;
  return `<details class="comparison-row">
    <summary>
      <strong data-i18n-skip>${esc(group.formula)}</strong>
      <span class="comparison-power" data-i18n-skip>${esc(row.iolPower)}</span>
      <b${nearest ? ' data-nearest="formula" title="各公式最近"' : ''}>${source(row.predictedRefraction)}</b>${icon('chevron', 12)}
      <small>${recordedConstants(group)} · ${targetMarkup(entry)}</small>
      ${repeated ? `<small>${originMarkup(run)}</small>` : ''}
    </summary>
    ${comparisonContext(entry, repeated)}
  </details>`;
}

function matrixCell({entry, dimmed}, power) {
  const rows = entry.cells.get(power);
  const muted = dimmed ? ' data-dimmed' : '';
  if (!rows) return `<td class="comparison-gap"${muted}>—</td>`;
  return `<td${muted}>${rows.map(({value, nearest}) => {
    return `<button type="button" data-result-action="open" data-result-id="${esc(entry.run.id)}"
      title="${targetSources[entry.evidence.source] || '缺少目標屈光度'}"
      ${nearest ? 'data-nearest="formula"' : ''}>
      <span class="sr-only">查看原紀錄</span>${nearest ? '<span class="sr-only">各公式最近</span>' : ''}
      ${source(decimal(value) ? value : '—')}</button>`;
  }).join('')}</td>`;
}

function targetLegend(set) {
  const matrix = set.power === 'all';
  const hasNearest = set.entries.some(entry => entry.nearest);
  if (!matrix && !hasNearest) return '';
  const target = set.entries[0].target;
  const shared = target && set.entries.every(entry => entry.target === target);
  return `<div class="comparison-legend">
    ${shared ? `<span class="comparison-target">SE <span>目標</span> ${targetValue(target)}</span>` : '<span>預測 SE (D)</span>'}
    ${hasNearest ? '<span class="nearest-formula">各公式最近</span>' : ''}
    ${matrix ? `<div class="comparison-arrows" hidden>
      <button type="button" data-compare-shift="-1" aria-label="往左捲動">${icon('chevron', 13)}</button>
      <button type="button" data-compare-shift="1" aria-label="往右捲動">${icon('chevron', 13)}</button>
    </div>` : ''}
  </div>`;
}

function matrixMarkup(set, counts, state) {
  const sequence = new Map();
  const targets = new Set(set.entries.map(entry => entry.target));
  const columns = set.entries.map(entry => {
    const formula = entry.group.formula, index = (sequence.get(formula) || 0) + 1;
    sequence.set(formula, index);
    const key = JSON.stringify([set.eye, set.lens, formula]);
    return {entry, key, dimmed: Boolean(state.dimmed?.has(key)),
      label: `<strong data-i18n-skip>${esc(formula)}${counts.get(formula) > 1 ? ` #${index}` : ''}</strong>`};
  });
  const powers = [...set.powers].sort(([a], [b]) => Number(b) - Number(a) ||
    (a.startsWith('-') ? a.localeCompare(b) : b.localeCompare(a)));
  return `<div class="comparison-viewport" tabindex="0" role="region" aria-label="各公式的預測術後 SE (D)">
    <table class="comparison-matrix" style="--formula-count:${columns.length}">
      <thead><tr><th scope="col">IOL (D)</th>${columns.map(({entry, key, label, dimmed}) =>
        `<th scope="col"><button type="button" data-compare-dim="${esc(key)}" aria-pressed="${dimmed}" title="淡化或還原此公式">
          ${label}<small>${targets.size > 1 ? `<span>目標</span> ${targetValue(entry.target)}` : recordedConstants(entry.group)}</small>
        </button></th>`).join('')}</tr></thead>
      <tbody>${powers.map(([power, label]) => `<tr><th scope="row" data-i18n-skip>${esc(label)}</th>${
        columns.map(column => matrixCell(column, power)).join('')}</tr>`).join('')}</tbody>
    </table>
  </div>
  <details class="comparison-sources">
    <summary>計算條件與來源 ${icon('chevron', 12)}</summary>
    ${columns.map(({entry, label}) => `<div>${label} · ${recordedConstants(entry.group)} · ${targetMarkup(entry)}</div>
      ${comparisonContext(entry)}`).join('')}
  </details>`;
}

const modes = new Map([['all', '全部度數'], ['auto', '目標摘要']]);
const rank = power => power === 'all' ? 0 : power === 'auto' ? 1 : 2;

function controlsAndRows(sets, state) {
  const availableEyes = eyes.filter(eye => sets.some(set => set.eye === eye));
  const eye = availableEyes.includes(state.eye) ? state.eye : availableEyes[0];
  const sameEye = sets.filter(set => set.eye === eye);
  const lenses = new Map(sameEye.map(set => [set.lens, [set.maker, set.model].filter(Boolean).join(' · ')]));
  const lens = lenses.has(state.lens) ? state.lens : lenses.keys().next().value;
  const powers = sameEye.filter(set => set.lens === lens).sort((a, b) =>
    rank(a.power) - rank(b.power) || Number(a.power) - Number(b.power));
  const set = powers.find(item => item.power === state.power) || powers[0];
  const counts = new Map();
  for (const {group} of set.entries) counts.set(group.formula, (counts.get(group.formula) || 0) + 1);
  Object.assign(state, {eye, lens, power: set.power});
  const option = (value, label, current) => `<option data-i18n-skip value="${esc(value)}"${value === current ? ' selected' : ''}>${esc(label)}</option>`;
  return `<div class="comparison-controls">
    <div class="comparison-eyes" role="group" aria-label="眼別">${eyes.map(side =>
      `<button type="button" data-compare-eye="${side}" aria-pressed="${eye === side}"${availableEyes.includes(side) ? '' : ' disabled'}>${side}</button>`
    ).join('')}</div>
    <select id="compare-power" aria-label="晶體度數"${powers.length === 1 ? ' disabled' : ''}>${powers.map(item => modes.has(item.power) ?
      `<option value="${item.power}"${set.power === item.power ? ' selected' : ''}>${modes.get(item.power)}</option>` :
      option(item.power, item.entries[0].row.iolPower + ' D', set.power)).join('')}</select>
    <select id="compare-lens" aria-label="晶體型號">${[...lenses].map(([id, label]) => option(id, label, lens)).join('')}</select>
  </div>
  <div class="comparison-result" aria-live="polite">
    ${contextNotes(set)}
    ${targetLegend(set)}
    ${set.power === 'all' ? matrixMarkup(set, counts, state) : `
      <div class="comparison-head"><span>公式</span><span>IOL (D)</span><span>預測 SE (D)</span></div>
      ${set.entries.map(entry => comparisonRow(entry, counts.get(entry.group.formula) > 1)).join('')}`}
    <p>僅比較結果區的預測值。未顯示的條件無法核對。</p>
  </div>`;
}

export function resultComparisonMarkup(runs, state = {}, {selection} = {}) {
  if (!selection || !runs.some(run => belongsTo(run.association, selection))) return '';
  const sets = comparisonSets(runs, selection);
  if (!sets.length) return '<p class="comparison-empty">同眼、同晶體有多個度數或公式的預測 SE 時，即可比較。</p>';
  const title = sets.some(multipleFormulas) ? '跨公式比較' : '晶體度數與預測術後 SE (D)';
  return `<details class="result-comparison"${state.open === false ? '' : ' open'}>
    <summary><span>${title}</span>${icon('chevron', 13)}</summary>
    <div class="comparison-body">${controlsAndRows(sets, state)}</div>
  </details>`;
}

export function bindResultComparison(root, runs, state, {selection}) {
  const panel = root.querySelector('.result-comparison');
  if (!panel) return;
  const body = panel.querySelector('.comparison-body');
  function mountMatrix() {
    const port = body.querySelector('.comparison-viewport');
    if (!port) return;
    const arrows = body.querySelector('.comparison-arrows');
    const sync = () => {
      const max = port.scrollWidth - port.clientWidth;
      arrows.hidden = max < 2;
      arrows.firstElementChild.disabled = port.scrollLeft < 1;
      arrows.lastElementChild.disabled = port.scrollLeft + 1 >= max;
    };
    arrows.addEventListener('click', event => {
      const button = event.target.closest('[data-compare-shift]');
      if (button) port.scrollLeft += Number(button.dataset.compareShift) *
        port.querySelector('thead th:nth-child(2)').getBoundingClientRect().width;
    });
    port.addEventListener('scroll', sync);
    const Resize = port.ownerDocument.defaultView?.ResizeObserver;
    if (Resize) {
      const observer = new Resize(() => port.isConnected ? sync() : observer.disconnect());
      observer.observe(port);
    }
    sync();
  }
  function redraw(focus) {
    body.innerHTML = controlsAndRows(comparisonSets(runs, selection), state);
    localize(body);
    mountMatrix();
    body.querySelector(focus)?.focus({preventScroll: true});
  }
  mountMatrix();
  panel.addEventListener('toggle', () => { if (panel.isConnected) state.open = panel.open; });
  body.addEventListener('click', event => {
    const toggle = event.target.closest('[data-compare-dim]');
    if (toggle) {
      const key = toggle.dataset.compareDim;
      state.dimmed ??= new Set();
      const dimmed = !state.dimmed.has(key);
      if (dimmed) state.dimmed.add(key);
      else state.dimmed.delete(key);
      // Cosmetic only. Preserve the original ranking and keyboard focus.
      const table = toggle.closest('table');
      for (const header of table.querySelectorAll('[data-compare-dim]')) {
        if (header.dataset.compareDim !== key) continue;
        header.setAttribute('aria-pressed', String(dimmed));
        const column = header.closest('th').cellIndex;
        for (const row of table.tBodies[0].rows) row.cells[column].toggleAttribute('data-dimmed', dimmed);
      }
      return;
    }
    const button = event.target.closest('[data-compare-eye]');
    if (!button || button.disabled || button.dataset.compareEye === state.eye) return;
    state.eye = button.dataset.compareEye;
    redraw('[data-compare-eye][aria-pressed="true"]');
  });
  body.addEventListener('change', event => {
    if (event.target.id === 'compare-power') state.power = event.target.value;
    else if (event.target.id === 'compare-lens') state.lens = event.target.value;
    else return;
    redraw('#' + event.target.id);
  });
}
