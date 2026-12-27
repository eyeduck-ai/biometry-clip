import { icon,escapeHtml as esc } from './ui.js';
import {reportSummaryMarkup} from './report-ui.js';

// A display-only reference distinguishes reports with identical names and dates.
export const measurementReference=id=>'#'+id.slice(-6).toUpperCase();

export function measurementTime(value) {
  const date=new Date(value);
  return Number.isNaN(date.getTime()) ? value||'未記錄日期' : new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(date);
}
export function measurementDisplayTime(measurement) {
  const field=measurement.report?.measurement_date;
  const reportDate=field?.value??field?.candidate_value;
  const dateOnly=measurement.source==='biometry-parser'||measurement.source==='VGHKS-bot'||measurement.source?.startsWith('VGHKS-bot · p.');
  return dateOnly&&reportDate&&measurement.measuredAt===`${reportDate}T00:00:00.000Z`?reportDate:measurementTime(measurement.measuredAt);
}
export function patientLabel(patient) {
  return [patient.patient?.patientId,patient.patient?.name].filter(Boolean).join(' · ') || '未命名病人';
}
export function selectedRecord(library,selection) {
  const patient=library.patients.find(p=>p.id===selection?.patientId);
  return {patient,measurement:patient?.measurements.find(m=>m.id===selection?.measurementId)};
}
function recordAction(name,label,attrs,cls=''){
  return `<button type="button" class="icon-button ${cls}" ${attrs} aria-label="${esc(label)}" title="${esc(label)}">${icon(name,15)}</button>`;
}

function measurementMarkup(m,patientId,current){
  const selected=current===m.id;
  const patient=`data-patient-id="${esc(patientId)}"`;
  return `<article class="measurement-record ${selected?'selected':''}" aria-current="${selected}">
    <input type="checkbox" class="measurement-select" data-select-measurement="${esc(m.id)}" ${patient}
      data-i18n-skip-attrs="aria-label" aria-label="${esc(m.label||measurementReference(m.id))}">
    <div class="measurement-description">
      <strong${m.label?' data-i18n-skip':''}>${esc(m.label||'測量')}</strong>
      <span class="record-date"><time>${esc(measurementDisplayTime(m))}</time> <span data-i18n-skip>${esc(measurementReference(m.id))}</span></span>
      <small>OD AL ${esc(m.eyes?.OD?.al||'—')} · OS AL ${esc(m.eyes?.OS?.al||'—')}${m.source?` · <span data-i18n-skip>${esc(m.source)}</span>`:''}</small>
    </div>
    <div class="measurement-actions">
      ${selected?'<span class="record-in-use">使用中</span>':''}
      <button class="button" data-load-patient="${esc(patientId)}" data-load-measurement="${esc(m.id)}">帶入</button>
      ${recordAction('edit','編輯這筆測量',`data-edit-measurement="${esc(m.id)}" ${patient}`)}
      ${recordAction('copy','複製這筆測量',`data-copy-measurement="${esc(m.id)}" ${patient}`)}
      ${recordAction('trash','刪除這筆測量',`data-delete-measurement="${esc(m.id)}" ${patient}`,'danger-text')}
    </div>
    ${reportSummaryMarkup(m.report)}
  </article>`;
}

function savedPatientMarkup(p,selection){
  const current=p.id===selection?.patientId;
  const id=esc(p.id);
  return `<details class="patient-record" ${current?'open':''}
    data-search-id="${esc(p.patient?.patientId)}" data-search-name="${esc(p.patient?.name)}">
    <summary>
      <span><strong${p.patient?.patientId||p.patient?.name?' data-i18n-skip':''}>${esc(patientLabel(p))}</strong>
        <small>${p.measurements.length} 次測量</small></span>
      ${current?'<span class="record-in-use">使用中</span>':''}
      ${icon('chevron',14)}
    </summary>
    <div class="record-actions">
      <button class="text-button" data-activate-patient="${id}">${icon('plus',13)} 新測量</button>
      <span class="record-tools">
        ${recordAction('edit','編輯病人',`data-edit-patient="${id}"`)}
        ${recordAction('trash','刪除病人及全部測量',`data-delete-patient="${id}"`,'danger-text')}
      </span>
    </div>
    ${p.measurements.length?`<div class="measurement-bulk">
      <label class="check-line"><input type="checkbox" data-select-all-measurements="${id}">全選</label>
      <button class="text-button danger-text" data-delete-selected="${id}" disabled>${icon('trash',13)}<span>刪除已選</span></button>
    </div>`:''}
    ${p.measurements.map(item=>measurementMarkup(item,p.id,current?selection.measurementId:null)).join('')||
      '<p class="small-note">尚無測量。可輸入、從網站讀取或辨識報告後保存。</p>'}
  </details>`;
}

export function libraryMarkup(library,selection){
  return `<div class="library-toolbar">
    <button class="button primary" data-action="create-patient">${icon('plus',14)} 新增病人</button>
    <button class="button" data-action="save-measurement">${icon('save',14)} 保存測量</button>
    <details class="backup-options">
      <summary class="text-button">${icon('file',14)} 備份 ${icon('chevron',12)}</summary>
      <div>
        <label class="text-button import-file"><input id="json-file" data-kind="library" type="file" class="sr-only" accept=".json,application/json">${icon('import',13)} 匯入備份</label>
        <button class="text-button" data-action="export-library">${icon('export',13)} 匯出備份</button>
      </div>
    </details>
  </div>
  ${library.patients.map(p=>savedPatientMarkup(p,selection)).join('')||
    '<p class="empty-note">尚無病人。新增病人，或保存目前測量建立第一筆紀錄。</p>'}
  <p class="management-note">資料保存在本機。編輯測量後按保存；複製會保留原始紀錄。</p>`;
}
