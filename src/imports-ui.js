import {escapeHtml as esc,icon} from './ui.js';
import {patientLabel,measurementDisplayTime,measurementReference as reference} from './library-ui.js';
import {translate} from './i18n.js';
import {groupImports} from './patient-groups.js';

export function importCaption(item,data=item.data){
  const date=examDate(data,item)||translate('未記錄檢驗日期');
  return [reference(item.id),date,item.label].filter(Boolean).join(' · ');
}
export function importIdentity(item){
  const {patientId,name}=item.data.patient;
  return [patientId,name].filter(Boolean).join(' · ')||translate('未命名病人');
}

const dateInTaipei=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'});
export function examDate(data,record){
  // An import's creation time says nothing about when the exam took place.
  if(record?.measuredAt&&Number.isFinite(Date.parse(record.measuredAt)))return dateInTaipei.format(new Date(record.measuredAt));
  const field=data.report?.measurement_date;
  if(field?.data_status!=='present')return '';
  const value=field.status==='verified'?field.value:field.status==='unverified'?field.candidate_value:null;
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return '';
  const date=new Date(value);
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value?value:'';
}

export function activePatientMarkup({data,importId,entry,measurement,modified,siblings=[]}){
  const identity=[data.patient.patientId,data.patient.name].filter(Boolean).join(' · ');
  const current=identity||translate(importId||measurement?'未命名病人':'未指定病人');
  const detail=importId?(entry?importCaption(entry,data):reference(importId)):
    measurement?[reference(measurement.id),measurement.measuredAt&&measurementDisplayTime(measurement),measurement.label].filter(Boolean).join(' · '):
    translate('共用工作副本');
  const badge=importId?'本次暫存':measurement?(modified?'未保存':'已保存'):'工作副本';
  const id=data.patient.patientId?.trim(),date=examDate(data,importId?entry:measurement);
  const record=importId?entry:measurement;
  const duplicate=record&&siblings.some(other=>other.id!==record.id&&
    (!importId||other.data.patient.patientId?.trim()===id)&&examDate(other.data||other,other)===date);
  const caption=record?(date||translate('未記錄檢驗日期'))+(duplicate?' · '+reference(record.id):''):detail;
  return `<button type="button" class="active-patient" aria-expanded="false" aria-controls="record-picker">
    <span class="active-identity" data-i18n-skip title="${esc(current)}"><span>${esc(current)}</span>${icon('chevron',15)}</span>
    <span class="active-measurement" data-i18n-skip title="${esc(detail)}">${esc(caption)}</span>
    <span class="active-badge">${badge}</span>
    <span class="compact-id" ${id?`data-i18n-skip title="${esc(id)}"`:''}>${id?esc(id):'無病人 ID'}</span>
    <span class="compact-date">${date||'無檢驗日期'}</span>
  </button>`;
}

export function importsMarkup(entries,activeId,checked){
  if(!entries.length)return '<p class="empty-note">尚無暫存資料。</p>';
  return `<section class="session-imports">
    <p class="management-note">重啟 Chrome 或重新載入擴充功能會清除暫存。</p>
    <div class="imports-actions">
      <label class="check-line"><input type="checkbox" id="check-all-imports">全選
        <span class="checked-count" hidden><span class="sr-only">已勾選</span> (<b>0</b>)</span>
      </label>
      <button class="text-button danger-text" data-action="remove-imports" disabled>刪除已選</button>
      <button class="button primary" data-action="archive-imports" disabled>${icon('save',13)} 歸戶並保存</button>
    </div>
    ${groupImports(entries).map(items=>{
      const multiple=items.length>1;
      const sameName=items.every(item=>item.data.patient.name===items[0].data.patient.name);
      const label=sameName?importIdentity(items[0]):items[0].data.patient.patientId;
      return `<div class="import-group">
        ${multiple?`<label class="group-heading">
          <input type="checkbox" data-check-group aria-label="全選此組" title="全選此組">
          <strong data-i18n-skip>${esc(label)}</strong>
          <small>${items.length} 次測量</small></label>`:''}
        ${items.map(item=>importRow(item,activeId,checked,multiple,sameName)).join('')}
      </div>`;
    }).join('')}
  </section>`;
}

function importRow(item,activeId,checked,multiple,sameName){
  const {patient,eyes}=item.data;
  const current=item.id===activeId;
  const name=multiple?(sameName?'':patient.name):importIdentity(item);
  const date=examDate(item.data,item);
  return `<article class="import-record" aria-current="${current}"
    data-search-id="${esc(patient.patientId)}" data-search-name="${esc(patient.name)}">
    <label>
      <input type="checkbox" data-check-import="${esc(item.id)}" ${checked.has(item.id)?'checked':''}>
      <span class="import-description">
        ${name?`<strong${patient.patientId||patient.name?' data-i18n-skip':''}>${esc(name)}</strong>`:''}
        <span class="record-date">${date||'未記錄檢驗日期'} <span data-i18n-skip>${esc(reference(item.id))}</span></span>
        ${item.label?`<small data-i18n-skip>${esc(item.label)}</small>`:''}
        <small>OD AL ${esc(eyes.OD.al||'—')} · OS AL ${esc(eyes.OS.al||'—')}</small>
      </span>
    </label>
    <div class="import-actions">
      <button class="button" data-load-import="${esc(item.id)}" ${current?'disabled':''}>${current?'使用中':'帶入'}</button>
    </div>
  </article>`;
}

export function bindImportSelection(root,checked){
  const all=root.querySelector('#check-all-imports');
  if(!all){checked.clear();return ()=>{};}
  const boxes=[...root.querySelectorAll('[data-check-import]')];
  const groups=[...root.querySelectorAll('[data-check-group]')].map(input=>({
    input,items:[...input.closest('.import-group').querySelectorAll('[data-check-import]')],
  }));
  function reflect(input,items){
    const count=items.filter(box=>box.checked).length;
    input.disabled=!items.length;
    input.checked=count>0&&count===items.length;
    input.indeterminate=count>0&&count<items.length;
  }
  function update(){
    // The app's bulk actions read this Set. Only visible checked rows may enter it.
    checked.clear();
    for(const box of boxes){
      box.disabled=Boolean(box.closest('[hidden]'));
      if(box.disabled)box.checked=false;
      if(box.checked)checked.add(box.dataset.checkImport);
    }
    reflect(all,boxes.filter(box=>!box.disabled));
    for(const {input,items} of groups)reflect(input,items.filter(box=>!box.disabled));
    const count=root.querySelector('.checked-count');
    count.hidden=!checked.size;
    count.querySelector('b').textContent=checked.size;
    for(const button of root.querySelectorAll('.imports-actions button'))button.disabled=!checked.size;
  }
  function select(input,items){
    for(const box of items)if(!box.disabled)box.checked=input.checked;
    update();
  }
  all.onchange=()=>select(all,boxes);
  for(const {input,items} of groups)input.onchange=()=>select(input,items);
  for(const box of boxes)box.onchange=update;
  update();
  return update;
}

export function importActionMarkup(entries,patients,remove){
  const ids=new Set(entries.map(item=>item.data.patient.patientId.trim()).filter(Boolean));
  const names=new Set(entries.map(item=>item.data.patient.name.trim()).filter(Boolean));
  const [id='']=ids,[name='']=names;
  const matching=patients.filter(p=>id&&p.patient.patientId.trim()===id);
  const target=matching.length===1?matching[0].id:matching.length?'':'new';
  const summary=`<ul class="filing-summary">${entries.map(item=>`<li data-i18n-skip><strong>${esc(importIdentity(item))}</strong> · ${esc(importCaption(item))}</li>`).join('')}</ul>`;
  const buttons=`<div class="dialog-actions"><button class="button" data-close>取消</button>
    <button class="button ${remove?'danger':'primary'}" id="confirm-import-action">${remove?'刪除':'歸戶並保存'}</button></div>`;
  if(remove)return summary+'<p>刪除後無法復原。若包含目前這筆，將同步清空所有分頁的工作副本。</p>'+buttons;
  if(ids.size>1)return summary+'<p class="warning-box" role="alert">匯入測量的病人 ID 不一致，請分開匯入。</p>';
  return `${summary}
    <label class="field"><span>保存至病人</span><select id="filing-patient">
      <option value="">選擇病人</option>
      ${patients.map(p=>`<option data-i18n-skip value="${esc(p.id)}" ${target===p.id?'selected':''}>${esc(patientLabel(p))}</option>`).join('')}
      <option value="new" ${target==='new'?'selected':''}>新增病人</option></select></label>
    <div id="filing-new" ${target==='new'?'':'hidden'}><div class="patient-grid">
      <label class="field"><span>病人 ID / 代號</span><input id="filing-id" maxlength="150" autocomplete="off" value="${esc(id)}"></label>
      <label class="field"><span>姓名 / 代稱</span><input id="filing-name" maxlength="150" autocomplete="off" value="${esc(names.size===1?name:'')}"></label>
    </div></div>
    ${entries.some(item=>!item.data.patient.patientId.trim())||names.size>1?'<p class="warning-box">有缺少 ID 或姓名不一致的紀錄，請確認屬於同一人。</p>':''}
    <p class="small-note">保存後會從本次匯入移至本機病人資料庫。資料未加密，關閉瀏覽器後仍會保留。</p>
    ${buttons}`;
}
