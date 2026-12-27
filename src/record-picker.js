import {escapeHtml as esc,icon} from './ui.js';
import {localize} from './i18n.js';
import {groupImports,matchesPatient} from './patient-groups.js';
import {examDate} from './imports-ui.js';
import {measurementReference} from './library-ui.js';

function patientChoices(items,owner,currentId){
  const saved=!!owner;
  const identity=saved?owner.patient:items[0].data.patient;
  const id=identity.patientId?.trim();
  const name=id||identity.name;
  const heading=`<strong${name?' data-i18n-skip':''}>${esc(name||'未命名病人')}</strong>`;
  const multiple=items.length>1;
  const differentNames=!saved&&multiple&&new Set(items.map(item=>item.data.patient.name||'')).size>1;
  const dates=new Map();
  const rows=items.map(item=>{
    const date=examDate(item.data||item,item);
    dates.set(date,(dates.get(date)||0)+1);
    return {item,date};
  });
  // An undated report and two reports on the same day must remain distinguishable.
  const choices=rows.sort((a,b)=>b.date.localeCompare(a.date)).map(({item,date})=>{
    const selected=item.id===currentId;
    const ref=measurementReference(item.id);
    const patient=saved?identity:item.data.patient;
    const label=[differentNames&&patient.name,(!date||dates.get(date)>1||!id)&&ref].filter(Boolean).join(' · ');
    const tooltip=[patient.patientId,patient.name,date,ref,item.label].filter(Boolean).join(' · ');
    const attrs=saved?`data-load-patient="${esc(owner.id)}" data-load-measurement="${esc(item.id)}"`:`data-load-import="${esc(item.id)}"`;
    return `<button type="button" ${attrs} aria-current="${selected}" title="${esc(tooltip)}" data-i18n-skip-attrs="title">
      ${multiple?'':heading}<span class="choice-date">${esc(date||'未記錄檢驗日期')}</span>
      ${label?`<small data-i18n-skip>${esc(label)}</small>`:''}
      ${selected?icon('check',15):''}</button>`;
  }).join('');
  if(!multiple)return choices;
  const active=items.some(item=>item.id===currentId);
  return `<details ${saved?`data-pick-patient="${esc(owner.id)}"`:'data-pick-imports'} ${active?'open':''}>
    <summary>${heading}<small>${items.length} 次檢查</small>${icon('chevron',14)}</summary>
    ${choices}</details>`;
}

export function recordChoices(imports,library,editor,query=''){
  const term=query.trim();
  const temporary=groupImports(imports).filter(group=>group.some(item=>matchesPatient(item.data.patient,term)));
  const patients=library.patients.filter(p=>p.measurements.length&&matchesPatient(p.patient,term));
  let saved=patients,title='已保存';
  if(!term){
    const byId=new Map(patients.map(p=>[p.id,p]));
    const recent=new Set();
    for(const ref of [editor.selection,...(editor.recentMeasurements||[])]){
      const patient=byId.get(ref?.patientId);
      if(patient?.measurements.some(m=>m.id===ref.measurementId))recent.add(patient);
    }
    saved=[...recent];
    if(saved.length)title='最近使用';
    else if(!temporary.length)saved=patients.slice(0,5);
  }
  if(!temporary.length&&!saved.length)return `<p class="empty-note" role="status">${term?'找不到符合的紀錄':'尚無匯入或保存的測量。'}</p>`;
  const imported=temporary.map(group=>patientChoices(group,null,editor.importId)).join('');
  const history=saved.map(p=>patientChoices(p.measurements,p,editor.selection?.patientId===p.id?editor.selection.measurementId:null)).join('');
  return (imported?`<div class="temporary-choices"><h2>本次匯入</h2>${imported}</div>`:'')+
    (history?`<h2>${title}</h2>${history}`:'');
}

export function openRecordPicker(picker,choices){
  picker.innerHTML=`<div class="record-choices" role="group" aria-label="切換病人或檢查">
    <label class="record-search">${icon('search',15)}
      <input type="search" id="record-search" autocomplete="off" spellcheck="false" aria-label="搜尋病人 ID 或姓名" placeholder="搜尋病人 ID 或姓名">
    </label>
    <div class="record-list"></div>
    <button type="button" data-route="patients">${icon('patients',15)} 查看全部病人與管理紀錄 ${icon('arrow',14)}</button>
  </div>`;
  const field=picker.querySelector('#record-search'),list=picker.querySelector('.record-list');
  const update=()=>{
    list.innerHTML=choices(field.value);
    list.scrollTop=0;
    localize(list);
  };
  field.addEventListener('input',update);
  field.addEventListener('keydown',event=>{
    if(event.key==='ArrowDown'&&!event.isComposing){
      event.preventDefault();
      list.querySelector('button,summary')?.focus();
    }
  });
  localize(picker);
  update();
  field.focus({preventScroll:true});
  // Within a short floating panel keep the selected date in view, including
  // when the host is still expanding from its one-line toolbar.
  const active=list.querySelector('button[aria-current=true]');
  if(active){
    const showActive=()=>{
      if(!list.contains(active)||field.value||list.scrollTop)return;
      const bounds=list.getBoundingClientRect(),row=active.getBoundingClientRect();
      if(row.bottom>bounds.bottom)list.scrollTop=Math.max(0,row.bottom-bounds.bottom);
    };
    showActive();
    if(!list.clientHeight)picker.ownerDocument.defaultView.requestAnimationFrame?.(showActive);
  }
}
