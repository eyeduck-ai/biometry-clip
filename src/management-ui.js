import {escapeHtml as esc} from './ui.js';
import {libraryMarkup} from './library-ui.js';
import {bindImportSelection,importsMarkup} from './imports-ui.js';
import {matchesPatient} from './patient-groups.js';

export function managementMarkup(imports,library,editor,checkedImports,state){
  const page=state.page||(imports.length?'imports':'saved');
  const tab=(key,title,count)=>`<button type="button" role="tab" id="manage-${key}" data-manage-page="${key}"
    aria-controls="manage-panel-${key}" aria-selected="${page===key}" tabindex="${page===key?0:-1}">
    ${title} <span>${count}</span></button>`;
  const panel=(key,content)=>`<section role="tabpanel" id="manage-panel-${key}" aria-labelledby="manage-${key}"
    ${page===key?'':'hidden'}>${content}</section>`;
  return `<div class="patient-management">
    <div class="management-controls">
      <div role="tablist" aria-label="病人與測量管理">
        ${tab('imports','暫存資料',imports.length)}
        ${tab('saved','已保存',library.patients.length)}
      </div>
      <input type="search" id="patient-search" aria-label="搜尋病人 ID 或姓名" placeholder="搜尋病人 ID 或姓名"
        autocomplete="off" spellcheck="false" value="${esc(state.search||'')}">
    </div>
    ${panel('imports',importsMarkup(imports,editor.importId,checkedImports))}
    ${panel('saved',libraryMarkup(library,editor.selection))}
    <p class="empty-note" role="status" hidden>沒有符合的病人。</p>
  </div>`;
}

export function bindManagement(root,state,checkedImports){
  const area=root.querySelector('.patient-management');
  if(!area)return;
  const tabs=[...area.querySelectorAll('[data-manage-page]')];
  const search=area.querySelector('#patient-search');
  const imports=area.querySelector('#manage-panel-imports');
  const saved=area.querySelector('#manage-panel-saved');
  const groups=[...imports.querySelectorAll('.import-group')].map(group=>({
    group,rows:[...group.querySelectorAll('.import-record')],
  }));
  const patients=[...saved.querySelectorAll('.patient-record')];
  const updateChecked=bindImportSelection(area,checkedImports);

  // Keep the original controls and app listeners alive, including during IME input.
  function filter(resetScroll=false){
    const scroll=area.closest('.panel-scroll');
    if(resetScroll&&scroll)scroll.scrollTop=0;
    const matches=row=>matchesPatient({patientId:row.dataset.searchId,name:row.dataset.searchName},search.value);
    let matchedImports=0,matchedPatients=0;
    for(const {group,rows} of groups){
      group.hidden=!rows.some(matches);
      if(!group.hidden)matchedImports+=rows.length;
    }
    for(const patient of patients){
      patient.hidden=!matches(patient);
      if(!patient.hidden)matchedPatients++;
      if(saved.hidden||patient.hidden)resetMeasurementChecks(patient);
    }
    updateChecked();
    const empty=imports.hidden?patients.length&&!matchedPatients:groups.length&&!matchedImports;
    area.querySelector('[role="status"]').hidden=!empty;
  }
  function activate(tab){
    state.page=tab.dataset.managePage;
    for(const button of tabs){
      button.setAttribute('aria-selected',String(button===tab));
      button.tabIndex=button===tab?0:-1;
    }
    imports.hidden=state.page!=='imports';
    saved.hidden=state.page!=='saved';
    filter(true);
  }
  for(const tab of tabs){
    tab.onclick=()=>activate(tab);
    tab.onkeydown=event=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
      event.preventDefault();
      const next=event.key==='Home'?tabs[0]:event.key==='End'?tabs.at(-1):tabs.find(button=>button!==tab);
      activate(next);
      next.focus();
    };
  }
  search.oninput=()=>{state.search=search.value;filter(true);};
  filter();
}

function resetMeasurementChecks(patient){
  for(const box of patient.querySelectorAll('input[type=checkbox]:checked,input[type=checkbox]:indeterminate')){
    box.checked=false;
    box.indeterminate=false;
  }
  const remove=patient.querySelector('[data-delete-selected]:enabled');
  if(remove){
    remove.disabled=true;
    remove.querySelector('span').textContent='刪除已選';
  }
}
