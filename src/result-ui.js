import {icon, escapeHtml as esc} from './ui.js';
import {fieldLabel} from './model.js';
import {measurementReference} from './library-ui.js';
import {examDate} from './imports-ui.js';

const present = value => value !== undefined && value !== null && value !== '';
const source = (value, tag = 'span', className = '') => `<${tag} data-i18n-skip${className ? ` class="${className}"` : ''}>${esc(value)}</${tag}>`;
const disabled = value => value ? ' disabled' : '';
const selected = (value, expected) => String(value ?? '') === String(expected ?? '') ? ' selected' : '';
const patientName = patient => [patient?.patient?.patientId, patient?.patient?.name].filter(Boolean).join(' · ');
const unique = values => [...new Set(values.filter(Boolean))];

function dateMarkup(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value ? source(value, 'time') : '<span>未記錄日期</span>';
  const formatter = new Intl.DateTimeFormat('sv-SE', {year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false});
  const text = formatter.format(date);
  return `<time data-i18n-skip datetime="${esc(value)}" title="${esc(formatter.resolvedOptions().timeZone)}">${esc(text)}</time>`;
}
export function examFilter(selection) {
  if (selection?.importId) return {importId: selection.importId};
  if (selection?.patientId && selection.measurementId) {
    return {patientId: selection.patientId, measurementId: selection.measurementId};
  }
  return null;
}

export function matchesExam(run, selection) {
  const association = run.association;
  if (!association || !['confirmed', 'pending'].includes(association.status)) return false;
  const filter = examFilter(selection);
  if (!filter) return false;
  if (filter.importId) return filter.importId === association.importId && !association.patientId && !association.measurementId;
  return !association.importId && filter.patientId === association.patientId && filter.measurementId === association.measurementId;
}

function recordLabel(patient, record, id) {
  return [patientName(patient), record && examDate(record.data || record, record), record?.label,
    id && measurementReference(id)].filter(Boolean).join(' · ');
}
export function associationLabel(association, patients, imports) {
  if (!association) return '';
  const temporary = association.importId && imports.find(item => item.id === association.importId);
  const patient = temporary?.data || patients.find(item => item.id === association.patientId);
  const record = temporary || patient?.measurements?.find(item => item.id === association.measurementId);
  return recordLabel(patient, record, association.importId || association.measurementId);
}

function linkState(association) {
  if (!association?.patientId && !association?.importId) return '未關聯';
  if (association.status !== 'confirmed') return '待核對關聯';
  return association.automatic ? '已自動關聯' : '已確認關聯';
}

function associationMarkup(run, {patients, imports, current}) {
  const association = run.association || {};
  const label = current ? '' : associationLabel(association, patients, imports);
  return `<span class="result-association" data-link-state="${esc(association.status)}">
    <span>${linkState(association)}</span>
    ${!current && association.importId ? '<span>暫存資料</span>' : ''}
    ${label ? source(label) : ''}
  </span>`;
}

function runSummary(run, context) {
  const groups = run.groups || [];
  const formulas = unique(groups.map(group => group.formula));
  const eyeLabels = unique(groups.map(group => group.eye));
  const lenses = unique(groups.flatMap(group => [group.lensModel, ...(group.rows || []).map(row => row.lensModel)]));
  return `<li class="result-history-item"><button type="button" class="result-record" data-result-action="open" data-result-id="${esc(run.id)}"><span class="result-record-top">${source(run.siteName || run.siteId || '', 'strong')}${dateMarkup(run.capturedAt)}</span><span class="result-record-formulas">${formulas.length ? source(formulas.slice(0, 3).join(' · ')) : '<span>公式未標示</span>'}${formulas.length > 3 ? `<small>+${formulas.length - 3}</small>` : ''}</span><span class="result-record-context"><span class="result-eye">${eyeLabels.length ? source(eyeLabels.join(' / ')) : '<span>眼別未標示</span>'}</span>${lenses.length ? source(lenses.slice(0, 2).join(' · '), 'span', 'result-record-lens') : '<span>晶體未標示</span>'}</span><span class="result-record-bottom">${associationMarkup(run, context)}<span class="result-record-count"><span>候選項目</span> ${groups.reduce((count, group) => count + (group.rows?.length || 0), 0)}${run.choices?.length ? ` · <span>我的標註</span> ${run.choices.length}` : ''}${icon('chevron', 12)}</span></span></button></li>`;
}

function captureMarkup({targets, targetId, watch, loading, isExtension, floating}) {
  const watching = watch === true || watch?.watching === true;
  const target = targets.find(tab => String(tab.id) === String(targetId));
  const unavailable = !isExtension || !target || loading;
  const title = tab => tab.site?.name || tab.siteName || tab.profile?.name;
  return `<section class="result-capture-box" aria-label="結果擷取">
    ${floating ? (target ? source(title(target), 'strong', 'result-current-site') : '') :
      `<select id="result-target" aria-label="計算網站分頁" data-result-control="target"${disabled(loading)}>
        <option value="">選擇已開啟的計算網站</option>
        ${targets.map(tab => `<option data-i18n-skip value="${esc(tab.id)}"${selected(tab.id, targetId)}>
          ${esc([title(tab), tab.title].filter(Boolean).join(' · ') || tab.url || String(tab.id))}</option>`).join('')}
      </select>`}
    <div class="result-capture-actions">
      <button type="button" class="button" data-result-action="watch" aria-pressed="${watching}"${disabled(unavailable)}>
        <span class="result-watch-dot" aria-hidden="true"></span>${watching ? '停止自動擷取' : '自動擷取此分頁'}
      </button>
      <button type="button" class="button" data-result-action="capture"${disabled(unavailable)}>
        ${icon('scan', 14)} 擷取目前結果
      </button>
    </div>
    ${!isExtension ? '<p class="small-note">結果擷取需在 Chrome 擴充功能中使用。</p>' :
      floating && !target && !loading ? '<p class="small-note">這個分頁不是支援的計算網站結果頁。</p>' : ''}
  </section>`;
}

function filtersMarkup({filter, sites, patients, imports, loading}) {
  const select = (key, label, options) => `<label><span class="sr-only">${label}</span>
    <select data-result-control="${key}"${disabled(loading)}>${options}</select></label>`;
  const option = (value, label, active, data = false) =>
    `<option${data ? ' data-i18n-skip' : ''} value="${esc(value)}"${selected(value, active)}>${esc(label)}</option>`;
  return `<div class="result-filters">
    ${select('status', '關聯狀態', [
      ['', '全部關聯狀態'], ['unlinked', '未關聯'], ['pending', '待核對關聯'], ['confirmed', '已確認關聯'],
    ].map(([id, label]) => option(id, label, filter.status)).join(''))}
    ${select('patientId', '病人篩選', option('', '全部病人', filter.patientId) +
      (imports.length ? `<optgroup label="暫存資料">${imports.map(item =>
        option('import:' + item.id, recordLabel(item.data, item, item.id), filter.patientId, true)).join('')}</optgroup>` : '') +
      (patients.length ? `<optgroup label="已保存的病人">${patients.map(patient =>
        option(patient.id, patientName(patient) || '未命名病人', filter.patientId, Boolean(patientName(patient)))).join('')}</optgroup>` : ''))}
    ${select('siteId', '網站', option('', '全部網站', filter.siteId) +
      sites.map(site => option(site.id, site.name, filter.siteId, true)).join(''))}
    ${select('eye', '眼別', option('', '全部眼別', filter.eye) + ['OD', 'OS'].map(eye => option(eye, eye, filter.eye)).join(''))}
  </div>`;
}

/** The comparison is computed only for the full set of confirmed runs. */
export function resultHistoryMarkup({
  targets = [], targetId = '', watch, runs = [], filter = {}, sites = [], patients = [], imports = [],
  cursor, loading = false, isExtension = false, floating = false, scope = 'current', selection, comparison = '',
  history = '', historyError = false,
} = {}) {
  const current = scope === 'current';
  const heading = `<div class="result-list-heading">
    <div role="group" aria-label="紀錄範圍">
      <button type="button" data-result-action="current" aria-pressed="${current}">目前檢查</button>
      <button type="button" data-result-action="history" aria-pressed="${scope === 'history'}">歷次比較</button>
      <button type="button" data-result-action="all" aria-pressed="${scope === 'all'}">全部紀錄</button>
    </div>
    <button type="button" class="icon-button" data-result-action="refresh" aria-label="重新載入計算紀錄"
      title="重新載入計算紀錄"${disabled(loading)}>${icon('refresh', 15)}</button>
  </div>`;
  if (scope === 'history') return `<section class="result-history history-view" aria-label="計算結果紀錄">
    ${heading}
    <div class="result-list-region" aria-busy="${loading}">
      ${loading ? '<p class="empty-note" role="status">載入中…</p>' : historyError ?
        '<p class="empty-note" role="alert">無法載入完整紀錄，請重新載入。</p>' : history}
    </div>
  </section>`;
  const records = current ? runs.filter(run => matchesExam(run, selection)) : runs;
  const confirmed = records.filter(run => run.association?.status === 'confirmed');
  const pending = records.filter(run => run.association?.status === 'pending');
  const list = items => `<ul class="result-history-list" aria-label="計算紀錄列表">
    ${items.map(run => runSummary(run, {patients, imports, current})).join('')}
  </ul>`;
  const noExam = current && !examFilter(selection);
  const emptyText = noExam ? '請先選擇一筆測量，或查看全部紀錄。' :
    loading ? '載入中…' : current ? '這筆檢查尚無計算紀錄。' : '尚無符合條件的計算紀錄。';
  return `<section class="result-history" aria-label="計算結果紀錄">
    ${heading}
    ${captureMarkup({targets, targetId, watch, loading, isExtension, floating})}
    ${current ? '' : filtersMarkup({filter, sites, patients, imports, loading})}
    <div class="result-list-region" aria-busy="${loading}">
      ${!records.length ? `<p class="empty-note" role="status">${emptyText}</p>` : !current ? list(records) : `
        ${cursor ? `<button type="button" class="button result-complete" data-result-action="complete"${disabled(loading)}>
          載入其餘紀錄以比較</button>` : !loading && confirmed.length && comparison ?
          `<div class="result-comparison-slot">${comparison}</div>` : ''}
        ${pending.length ? `<section class="result-pending">
          <h3>待核對關聯 <small>${pending.length}</small></h3>
          <p>請開啟紀錄確認關聯，核對前不納入比較。</p>
          ${list(pending)}
        </section>` : ''}
        ${confirmed.length ? `<h3>已確認關聯 <small>${confirmed.length}</small></h3>${list(confirmed)}` : ''}`}
    </div>
    ${cursor ? `<button type="button" class="button result-more" data-result-action="more"${disabled(loading)}>載入更多</button>` : ''}
    <div class="result-export-actions">
      <span>${current ? '匯出目前檢查' : '匯出目前篩選'}</span>
      <button type="button" class="text-button" data-result-action="export-json"${disabled(loading || !records.length)}>${icon('json', 13)} JSON</button>
      <button type="button" class="text-button" data-result-action="export-csv"${disabled(loading || !records.length)}>${icon('export', 13)} CSV</button>
    </div>
  </section>`;
}

const outputColumns = [
  ['lensModel', '晶體型號', false], ['iolPower', 'IOL (D)', true], ['predictedRefraction', '預測屈光度 (D)', true],
  ['toricPower', 'Toric (D)', true], ['axis', 'IOL 軸向 (°)', true], ['residualCylinder', '殘餘柱鏡 (D)', true],
  ['residualAxis', '殘餘軸向 (°)', true], ['refractionSphere', '球面 (D)', true], ['refractionCylinder', '柱面 (D)', true], ['refractionAxis', '屈光軸向 (°)', true],
];
function inputsMarkup(inputs) {
  const entries = Object.entries(inputs || {}).filter(([, value]) => present(value));
  if (!entries.length) return '<p class="small-note">未提供</p>';
  return `<dl class="result-input-values">${entries.map(([key, value]) => `<div><dt>${esc(fieldLabel(key))}</dt><dd>${typeof value === 'boolean' ? `<span>${value ? '是' : '否'}</span>` : source(value)}</dd></div>`).join('')}</dl>`;
}
function formSnapshotMarkup(form, title) {
  const eyes = ['OD', 'OS'].filter(eye => Object.entries(form?.[eye] || {}).some(([, value]) => present(value)));
  if (!eyes.length) return '';
  return `<details class="result-form-snapshot"><summary>${icon('file', 13)}<span>${title}</span>${icon('chevron', 12)}</summary>${form.observedAt ? `<div class="result-snapshot-time">${dateMarkup(form.observedAt)}</div>` : ''}<p class="result-provenance-note">表單快照可能已經變更，不代表這次結果實際採用的輸入。</p>${eyes.map(eye => `<h4>${source(eye)}</h4>${inputsMarkup(form[eye])}`).join('')}</details>`;
}
function safeSourceUrl(value) {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''; } catch { return ''; }
}
function resultGroupMarkup(group, groupIndex, choices) {
  const rows = group.rows || [];
  const columns = outputColumns.filter(([key]) => rows.some(row => present(row[key])));
  const hasSiteMarks = rows.some(row => row.highlighted === true || row.siteSelected === true);
  const raw = rows.some(row => row.rawCells?.length);
  const constants = (group.constants || []).filter(item => present(item.value));
  return `<section class="result-group" aria-labelledby="result-group-${groupIndex}"><h3 id="result-group-${groupIndex}"><span class="result-eye">${group.eye ? source(group.eye) : '<span>眼別未標示</span>'}</span>${group.formula ? source(group.formula) : '<span>公式未標示</span>'}</h3>${group.sourceLabel ? source(group.sourceLabel, 'p', 'result-source-label') : ''}<dl class="result-group-context">${group.lensModel ? `<div><dt>晶體</dt><dd>${source(group.lensModel)}</dd></div>` : ''}${group.manufacturer ? `<div><dt>製造商</dt><dd>${source(group.manufacturer)}</dd></div>` : ''}${present(group.targetRefraction) ? `<div><dt>目標屈光度</dt><dd>${source(group.targetRefraction)} <span>D</span></dd></div>` : ''}${group.cylinderNotation ? `<div><dt>柱鏡慣例</dt><dd>${group.cylinderNotation === 'minus' ? '負柱鏡顯示' : '正柱鏡顯示'}</dd></div>` : ''}${group.cylinderPlane ? `<div><dt>柱鏡平面</dt><dd>${group.cylinderPlane === 'iol' ? 'IOL 平面' : '角膜平面'}</dd></div>` : ''}${constants.map(item => `<div><dt data-i18n-skip>${esc(item.name)}</dt><dd>${source([item.value, item.unit].filter(present).join(' '))}</dd></div>`).join('')}</dl><div class="result-table-scroll" tabindex="0" role="region" aria-label="可水平捲動的計算結果表"><table class="result-output-table"><caption class="sr-only">網站計算結果</caption><thead><tr><th scope="col" class="result-choice-heading">我的標註</th>${columns.map(([, label]) => `<th scope="col">${label}</th>`).join('')}${hasSiteMarks ? '<th scope="col">網站標記</th>' : ''}</tr></thead><tbody>${rows.map((row, rowIndex) => `<tr><td class="result-choice-cell"><label><input type="checkbox" data-result-choice data-group-index="${groupIndex}" data-row-index="${rowIndex}" aria-label="候選項目 ${rowIndex + 1}"${choices.some(choice => choice.groupIndex === groupIndex && choice.rowIndex === rowIndex) ? ' checked' : ''}/><span class="sr-only">候選項目 ${rowIndex + 1}</span></label></td>${columns.map(([key, , numeric]) => `<td class="${numeric ? 'result-number' : 'result-model-cell'}" data-i18n-skip>${esc(present(row[key]) ? row[key] : '—')}</td>`).join('')}${hasSiteMarks ? `<td class="result-site-marks">${row.siteSelected === true ? '<span>網站已選</span>' : ''}${row.highlighted === true ? '<span>網站醒目</span>' : ''}${row.siteSelected !== true && row.highlighted !== true ? '—' : ''}</td>` : ''}</tr>`).join('')}</tbody></table></div>${group.inputEcho && Object.keys(group.inputEcho).length ? `<details class="result-echo"><summary>${icon('check', 13)}<span>結果區回顯的輸入</span>${icon('chevron', 12)}</summary><p class="result-provenance-note">以下數值來自結果區顯示的回顯。</p>${inputsMarkup(group.inputEcho)}</details>` : ''}${raw ? `<details class="result-raw"><summary>${icon('data', 13)}<span>網站原始欄位</span>${icon('chevron', 12)}</summary>${rows.map((row, index) => row.rawCells?.length ? `<div class="result-raw-row"><h4>候選項目 ${index + 1}</h4><dl>${row.rawCells.map(cell => `<div><dt data-i18n-skip>${esc(cell.label)}</dt><dd data-i18n-skip>${esc(cell.value)}</dd></div>`).join('')}</dl></div>` : '').join('')}</details>` : ''}</section>`;
}

/** Body markup for the existing modal; only annotations and associations edit. */
export function resultDetailMarkup(run, {associationLabel = '', currentSelectionLabel = '', canLink = false} = {}) {
  const choices = run.choices || [];
  const sourceUrl = safeSourceUrl(run.pageUrl);
  const runId = esc(run.id);
  const association = run.association || {};
  return `<div class="result-detail">
    <div class="result-detail-source">
      ${source(run.siteName || run.siteId || '', 'strong')}${dateMarkup(run.capturedAt)}
      ${sourceUrl ? `<a data-i18n-skip href="${esc(sourceUrl)}" target="_blank" rel="noopener noreferrer">${esc(run.pageUrl)}</a>` :
        run.pageUrl ? source(run.pageUrl) : ''}
    </div>
    <p class="result-detail-note">這是網站輸出的唯讀快照；我的標註不會更改計算結果。</p>
    <section class="result-link-box" aria-label="紀錄關聯">
      <p><span>目前關聯</span> ${associationLabel ? source(associationLabel, 'strong') : ''}
        <span class="result-link-state">${linkState(association)}</span></p>
      ${association.automatic ? '<p>結果回顯的 AL、K1、K2 與貼上值一致，其他可核對欄位沒有衝突。</p>' : ''}
      ${currentSelectionLabel ? `<p><span>目前選取</span> ${source(currentSelectionLabel)}</p>` : ''}
      <div>
        <button type="button" class="text-button" data-result-action="link" data-result-id="${runId}"${disabled(!canLink)}>
          ${association.status === 'pending' ? '確認並關聯至目前選取' : '關聯至目前選取'}
        </button>
        <button type="button" class="text-button" data-result-action="unlink" data-result-id="${runId}"
          ${disabled(!association.patientId && !association.importId)}>取消關聯</button>
      </div>
      ${!canLink ? '<p class="small-note">請先選擇一筆測量。</p>' : ''}
    </section>
    ${(run.groups || []).map((group, index) => resultGroupMarkup(group, index, choices)).join('')}
    <div class="result-annotation-note">
      <span>網站已選與網站醒目只描述原網站狀態。</span>
      <span>勾選我的標註，保存你要比較的候選項目。</span>
    </div>
    <div class="result-observed-forms">
      ${formSnapshotMarkup(run.pastedForm, '貼上時已填入的欄位')}
      ${formSnapshotMarkup(run.preCalculationForm, '按下 Calculate 前觀察的表單')}
      ${formSnapshotMarkup(run.watchStartForm, '開始監看時的表單')}
      ${formSnapshotMarkup(run.observedForm, '擷取當時的表單')}
    </div>
    <div class="result-detail-actions">
      <button type="button" class="text-button danger-text" data-result-action="delete" data-result-id="${runId}">
        ${icon('trash', 13)} 刪除紀錄</button><span></span>
      <button type="button" class="button" data-close>關閉</button>
      <button type="button" class="button primary" data-result-action="save-choices" data-result-id="${runId}">
        ${icon('save', 13)} 儲存標註</button>
    </div>
  </div>`;
}
