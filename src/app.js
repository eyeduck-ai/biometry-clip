import {lensMarkup,lensPatchFromEntry,lensPatchFromSource,updateLensControls} from './lens-ui.js';
import {measurementTable,fieldRequired,syncKavg} from './measurement-table.js';
import {parseLensCatalogDocument} from './lens-catalog.js';
import {transferSettings,applyTransferDefaults} from './transfer-defaults.js';
import './styles.css';
import { emptyCase,cleanCase,validateCase,mergeCandidates,FIELD_GROUPS,fieldLabel,PATIENT_FIELDS,EYE_FIELDS } from './model.js';
import { SITES } from './sites.js';
import { FORMULA_GROUPS,SITE_PURPOSES,getGroupSites } from './catalog.js';
import * as platform from './platform.js';
import { createEditor } from './editor-state.js';
import { icon,escapeHtml as esc } from './ui.js';
import { deriveRequirements } from './requirements.js';
import { patientLabel,measurementTime,measurementReference,selectedRecord } from './library-ui.js';
import { managementMarkup,bindManagement } from './management-ui.js';
import { openRecordPicker,recordChoices } from './record-picker.js';
import { caseFromReadRows,resolveTransferScope,patchFromCase,reconcileLensPatch } from './transfer.js';
import { exportCaseDocument,exportLibraryDocument,parseInterchange } from './interchange.js';
import {exportParserDocument,isVghksParserBatch} from './parser-interchange.js';
import {activePatientMarkup,importActionMarkup} from './imports-ui.js';
import { choosePdfPages } from './pdf-picker.js';
import { bindImagePaste,imagesFromClipboard } from './clipboard-images.js';
import { classifyImportFiles,importAccept } from './import-files.js';
import {workbenchHelp,preferenceSettingsMarkup} from './workbench-ui.js';
import {eyeStateMarkup,syncEyeOptions} from './eye-state-ui.js';
import {reviewMarkup} from './import-review-ui.js';
import {parserBatchMarkup} from './parser-batch-ui.js';
import {reportSummaryMarkup} from './report-ui.js';
import {reviewSources,loadReviewSource,bindReviewPreview} from './import-preview.js';
import {createImportProgress,importProgressMarkup,formatElapsed} from './import-progress.js';
import {paddleApiEndpoint} from './ocr/cloud-config.js';
import {getLanguage,setLanguage,localize,observeLocalization,languageButtonMarkup,translate} from './i18n.js';
import {createResultController} from './result-controller.js';

const app=document.querySelector('#app');
const JSON_IMPORT_LIMIT=10_000_000;
const extensionVersion=(()=>{try{return chrome.runtime.getManifest().version;}catch{return '0.6.0';}})();
const query=new URLSearchParams(location.search);
const floating=query.get('view')==='floating';
const hostTabId=platform.getFloatingTabId();
const panelTabs=[['data','data','資料'],['patients','patients','管理'],['results','results','結果'],['sites','sites','入口']];
let autoCapture=false,unsubscribeCapture=()=>{},unsubscribeSettings=()=>{};
document.body.classList.toggle('embedded',floating);
let route='data';
let settings={...platform.defaultSettings},tabs=[],targetId=hostTabId!=null?String(hostTabId):'';
let siteFilter='all',search='',busy=false,progress='',pendingFill=null;
let renderedCaseToken,includeIdentifiers=true,includeConstants=false,includeLens=true,scopeExplicit=false,ocrAbort=null,eyeConfirmed=false,status={saving:false,dirty:false,error:''};
let initialized=false,refreshTimer,inspectionRunning=false,inventory=null,requirementsError='',showAllFields=false,needsRequirementRender=false;
let toastMessage='',toastError=false,toastUntil=0;
let lensCatalog={entries:[],sources:[]},lensInventory=null,lensInventoryTab='',lensSearch='',lensOpen=false,lastLensFeedback=null;
let transferScope='OD',library={patients:[],revision:0},draftSource='手動輸入';
let measurementEditId='';
let imports=[],unsubscribeImports=()=>{};
const checkedImports=new Set();
const management={};
function resetManagement(page){
  management.page=page;
  management.search='';
  checkedImports.clear();
}
const currentImport=()=>imports.find(item=>item.id===editor.importId);
let releaseReview=()=>{};
const importProgress=createImportProgress({onTick:paintImportProgress});
function paintImportProgress(state){
  progress=state.message;const activity=app.querySelector('.import-activity');if(!activity)return;activity.hidden=!state.running;
  activity.setAttribute('aria-busy',String(state.running));activity.dataset.paused=String(state.paused);const message=activity.querySelector('#ocr-progress');if(message)message.textContent=state.message;
  const time=activity.querySelector('#ocr-elapsed');if(time)time.textContent=formatElapsed(state.elapsedMs);
}
let stopLocalization=()=>{},unsubscribeLanguage=()=>{};
function applyLanguage(value){
  setLanguage(value);document.documentElement.lang=getLanguage()==='en'?'en':'zh-Hant';
  document.title=getLanguage()==='en'?'Biometry-Clip':'Biometry-Clip · 生物測量剪貼簿';
  const button=app.querySelector('#language-toggle');
  if(button){const holder=document.createElement('div');holder.innerHTML=languageButtonMarkup();const next=holder.firstElementChild;button.innerHTML=next.innerHTML;for(const attribute of next.attributes)button.setAttribute(attribute.name,attribute.value);}
  if(initialized)refreshActivePatient();
  localize(app);
}
const editor=createEditor(platform,{
  onChange({source,changedCase}){
    pendingFill=null;
    if(!initialized)return;
    if(changedCase || source==='reset'){
      measurementEditId='';scopeExplicit=false;transferScope=editor.eye;
      const interrupted=ocrAbort||document.querySelector('#review-dialog[open].import-review-dialog');
      ocrAbort?.abort();closeDialog();lensInventory=null;lensInventoryTab='';lastLensFeedback=null;eyeConfirmed=false;
      draftSource=currentImport()?.source||selectedRecord(library,editor.selection).measurement?.source||'';
      toastUntil=0;
      render();
      resultHistory.selectionChanged();
      if(interrupted)toast('病人或測量已切換，已取消先前的讀取與核對。');
    }else if(source==='edit'){lastLensFeedback=null;updateStatus();updateDataContext();}
    else if(source==='eye'){eyeConfirmed=false;if(transferScope!=='OU')transferScope=editor.eye;render();}
    else syncFields();
  },
  onStatus(next){status=next;if(initialized)updateStatus();},
  onError(error){if(initialized)toast(error.message || '資料尚未儲存，請重試。',true);},
});
const currentTab=()=>tabs.find(t=>String(t.id)===String(targetId));
const resultHistory=createResultController({
  sites:SITES,hostTabId,preferredTab:()=>targetId,patients:()=>library.patients,
  currentSelection:()=>editor.importId?{importId:editor.importId}:editor.selection,imports:()=>imports,
  sessionGuard:()=>({caseToken:editor.token,revision:editor.revision}),
  isVisible:()=>route==='results',hasDialog:()=>Boolean(document.querySelector('#review-dialog')?.open),
  redraw:render,showDialog,closeDialog,toast,flush:()=>editor.flush(),
});
const measurementKeys=new Set(FIELD_GROUPS.flatMap(group=>group.fields.map(field=>field[0])));
const measureCount=eye=>Object.entries(editor.data.eyes[eye]).filter(([k,v])=>measurementKeys.has(k)&&v!=null&&v!=='').length;
const scopeLabel=()=>transferScope==='OU'?'OD+OS':transferScope;
function acceptLibrary(next){if(next&&next.revision>=library.revision)library=next;return library;}
const currentRequirements=()=>{
  const site=currentTab()?.site;
  // Keep the same rows visible when switching between eyes on a bilateral site.
  return deriveRequirements(site,inventory,site?.eyeMode==='both'?'OU':transferScope,editor.data);
};
const lensOptions=()=>({data:editor.data,catalog:lensCatalog,inventory:lensInventoryTab===targetId?lensInventory:null,search:lensSearch,open:lensOpen});
const hasDraftMeasurements=()=>Object.values(editor.data.eyes).some(eye=>Object.values(eye).some(v=>v!==''&&v!=null&&v!==false));
function activePatient(){
  const {patient:owner,measurement}=selectedRecord(library,editor.selection);
  const modified=measurement&&!draftMatchesSaved();
  const siblings=editor.importId?imports:owner?.measurements;
  const patient=activePatientMarkup({data:editor.data,importId:editor.importId,entry:currentImport(),measurement,modified,siblings});
  return patient+'<div id="record-picker" hidden></div>'+(modified?`<div class="measurement-changes">
    <span role="status">修改尚未保存至病人紀錄</span>
    <button type="button" class="button" data-action="save-measurement" ${busy?'disabled':''}>${icon('save',13)} 保存修改</button>
  </div>`:'');
}
function refreshActivePatient(){
  const current=app.querySelector('.active-patient');
  if(!current)return;
  const template=document.createElement('template');
  template.innerHTML=activePatient();
  const next=template.content.firstElementChild;
  current.replaceChildren(...next.childNodes);
  const notice=app.querySelector('.measurement-changes'),changes=template.content.querySelector('.measurement-changes');
  if(!changes)notice?.remove();
  else if(!notice){app.querySelector('#record-picker').after(changes);localize(changes);}
  localize(current);
}
function setRecordPicker(open){
  const picker=app.querySelector('#record-picker'),trigger=app.querySelector('.active-patient');
  if(!picker||!trigger)return;
  trigger.setAttribute('aria-expanded',String(open));
  picker.hidden=!open;
  if(!open){picker.replaceChildren();return;}
  if(!toastError){toastUntil=0;app.querySelector('#toast')?.classList.remove('visible');}
  openRecordPicker(picker,query=>recordChoices(imports,library,editor,query));
}
function refreshRecordPicker(){
  const field=app.querySelector('#record-search');
  if(!field)return;
  const list=app.querySelector('.record-list');
  list.innerHTML=recordChoices(imports,library,editor,field.value);
  localize(list);
}
function acceptImports(entries){
  imports=entries;
  const available=new Set(entries.map(item=>item.id));
  for(const id of checkedImports)if(!available.has(id))checkedImports.delete(id);
  if(!initialized)return;
  if(route==='results'&&resultHistory.isHistory())resultHistory.scheduleRefresh();
  if(route==='patients'&&!document.querySelector('#review-dialog')?.open&&!app.querySelector('#record-search'))render();
  else{
    refreshActivePatient();
    refreshRecordPicker();
  }
}

function paintToast(){const el=document.querySelector('#toast');if(!el)return;el.textContent=toastMessage;el.className=`toast visible${toastError?' error':''}`;}
function toast(message,error=false){
  toastMessage=message;toastError=error;toastUntil=Date.now()+6500;
  const dialog=document.querySelector('#review-dialog');
  if(error&&dialog?.open){let feedback=dialog.querySelector('.dialog-feedback');if(!feedback){feedback=document.createElement('p');feedback.className='warning-box dialog-feedback';feedback.setAttribute('role','alert');dialog.querySelector('.dialog-heading')?.after(feedback);}feedback.textContent=message;feedback.scrollIntoView?.({block:'nearest'});}
  paintToast();clearTimeout(toast.timer);toast.timer=setTimeout(()=>document.querySelector('#toast')?.classList.remove('visible'),6500);
}
function updateStatus(){
  const el=document.querySelector('#save-status');if(!el)return;
  el.textContent=status.error?'尚未暫存':status.saving||status.dirty?'暫存中…':platform.isExtension?'工作副本已暫存':'預覽 · 目前頁面暫存';
  el.dataset.state=status.error?'error':status.saving||status.dirty?'saving':'saved';
}
function updateDataContext(){
  syncKavg(app,editor.data.eyes);
  refreshActivePatient();
  // Editing the only value for an eye may change the default. Keep focus
  // in the field while updating both the full and compact paste controls.
  const previousScope=transferScope;
  syncTransferScope();
  if(previousScope!==transferScope){
    for(const button of app.querySelectorAll('[data-scope]'))button.setAttribute('aria-pressed',String(button.dataset.scope===transferScope));
    const paste=app.querySelector('[data-action="preview-fill"]');
    if(paste)paste.firstChild.nodeValue=`貼到網站 ${scopeLabel()}`;
    syncRequiredFields();
    localize(app.querySelector('footer'));
  }
  const caseName=document.querySelector('#case-name');if(caseName){caseName.toggleAttribute('data-i18n-skip',!!(editor.data.patient.patientId||editor.data.patient.name));caseName.replaceChildren(document.createTextNode(editor.data.patient.patientId||editor.data.patient.name||'未命名個案'));}
}
function syncRequiredFields(){
  const requirements=currentRequirements();
  for(const input of app.querySelectorAll('[data-field]')){
    const required=fieldRequired(requirements,transferScope,input.dataset.side,input.dataset.field);
    input.required=required;
    input.setAttribute('aria-required',String(required));
  }
}
function syncFields({controls=true}={}){
  const data=editor.data;
  for(const el of app.querySelectorAll('[data-patient],[data-field]')){
    if(el===document.activeElement)continue;
    const value=el.dataset.patient?data.patient[el.dataset.patient]:data.eyes[el.dataset.side][el.dataset.field];
    if(el.type==='checkbox')el.checked=!!value;else el.value=value??'';
  }
  if(controls){
    syncEyeState();
    updateLensControls(app.querySelector('#lens-section'),lensOptions());
  }
  updateDataContext();updateStatus();
}
function patientFields(required){
  const fields=[['patientId','ID / 代號'],['name','姓名 / 代稱'],['initials','Initials'],['surgeonId','Surgeon ID'],['surgeonName','醫師姓名'],['age','年齡'],['gender','Gender']];
  const input=([k,label])=>{const needed=required.includes(`patient.${k}`),attr=needed?'required aria-required="true"':'';return `<label class="field"><span><b>${label}${needed?'<em aria-hidden="true">*</em>':''}</b></span>${k==='gender'?`<select aria-label="Gender" data-patient="gender" ${attr}><option value="">未指定</option><option value="male" ${editor.data.patient.gender==='male'?'selected':''}>Male 男</option><option value="female" ${editor.data.patient.gender==='female'?'selected':''}>Female 女</option></select>`:`<input aria-label="${label}" data-patient="${k}" ${attr} value="${esc(editor.data.patient[k])}" ${k==='surgeonName'?`placeholder="預設：${esc(settings.defaultSurgeonName||'OPH')}"`: ''} autocomplete="off" maxlength="150" />`}</label>`;};
  const needed=fields.filter(([k])=>required.includes(`patient.${k}`)),optional=fields.filter(([k])=>!required.includes(`patient.${k}`));
  return `<details class="patient-details">
      <summary>${icon('edit',13)}<span>個案資訊</span><strong class="sr-only" id="case-name" ${editor.data.patient.patientId||editor.data.patient.name?'data-i18n-skip':''}>${esc(editor.data.patient.patientId || editor.data.patient.name || '未命名個案')}</strong>${icon('chevron',12)}</summary>
      <div class="patient-grid">${optional.map(input).join('')}</div>
    </details>${needed.length?`<div class="patient-grid patient-required">${needed.map(input).join('')}</div>`:''}`;
}
function targetMarkup(){
  const tab=currentTab();
  if(hostTabId!=null)return `<div class="target-context"><span class="status-dot ${tab?'connected':''}"></span><span class="context-label">目前網站</span><strong>${esc(tab?.site.name || (platform.isExtension?'目前非指定計算入口':'懸浮窗預覽'))}</strong><button type="button" class="icon-button" data-action="refresh" aria-label="重新偵測網站">${icon('refresh',13)}</button></div>`;
  return `<div class="target-context"><span class="status-dot ${tab?'connected':''}"></span><label class="sr-only" for="target-tab">目標網站分頁</label><select id="target-tab"><option value="">${platform.isExtension?'選擇已開啟的計算分頁':'預覽模式 · 請載入擴充功能'}</option>${tabs.map(t=>`<option value="${t.id}" ${String(t.id)===targetId?'selected':''}>${esc(t.site.name)} · ${esc(t.title||'')}</option>`).join('')}</select><button type="button" class="icon-button" data-action="refresh" aria-label="重新偵測網站">${icon('refresh',13)}</button></div>`;
}
function syncEyeState(){
  syncEyeOptions(app,editor.data.eyes);
  const options=app.querySelector('.eye-options');
  if(options)localize(options);
}
function dataMarkup(optionsOpen){
  const req=currentRequirements(),site=currentTab()?.site;
  const common=['al','k1','k2','acd','lt','cct','wtw','target'];
  const constants=['aConstant','lensFactor','exchangeAConstant','exchangeLensFactor'];
  const siteKeys=new Set([...req.requiredKeys,...req.availableKeys,...req.requiredAny.flatMap(g=>g.keys)]);
  const main=[...new Set([...common,...req.requiredKeys.filter(k=>measurementKeys.has(k)&&!constants.includes(k))])];
  const extras=FIELD_GROUPS.map(g=>({...g,keys:g.fields.map(f=>f[0]).filter(k=>!main.includes(k)&&!constants.includes(k)&&(showAllFields||!site||siteKeys.has(k)))})).filter(g=>g.keys.length);
  const manual=[...new Set([...(req.unmappedRequired||[]).map(r=>r.label),...req.fields.filter(r=>r.required&&r.manual).map(r=>fieldLabel(r.key))])];
  const tableOptions={eyes:editor.data.eyes,settings,requirements:req,scope:transferScope};
  const section=(id,title,keys)=>{
    if(!keys.length)return '';
    const open=keys.some(k=>req.requiredKeys.includes(k));
    return `<details class="extra" data-section="${id}" ${open?'open':''}><summary>${title}<span>${icon('chevron',13)}</span></summary>${measurementTable(keys,tableOptions)}</details>`;
  };
  return `<div class="case-inputs">
      ${importMarkup()}${patientFields(req.requiredKeys)}
      <button type="button" class="field-visibility" id="all-fields" data-action="toggle-fields" aria-pressed="${showAllFields}" aria-describedby="field-visibility-help" title="顯示或隱藏目前網站未使用的額外欄位；不會選取或修改數據"><span>顯示所有欄位</span></button>
      <span id="field-visibility-help" class="sr-only">${showAllFields?'所有支援欄位皆可展開。':'共用欄位與目前網站需要的欄位。'}</span>
    </div>
    <form id="biometry-form" aria-label="生物測量資料" autocomplete="off" novalidate>
    ${requirementsError?`<p class="dynamic-note">${esc(requirementsError)}</p>`:''}
    ${site?.id==='solver-toric'&&inventory?.prerequisite?.status!=='ready'?`<div class="dynamic-note">DGS Toric 需先完成球面 IOL 計算並在原站選 IOL Power。<button type="button" class="text-button" data-action="dgs-basic">先開基本輸入</button></div>`:''}
    ${manual.length?`<p class="dynamic-note">原站確認：${manual.map(esc).join('、')}</p>`:''}
    <div class="measurement-layout">
      ${measurementTable(main,tableOptions,true)}
      <div class="measurement-options">
        ${eyeStateMarkup({eyes:editor.data.eyes,open:optionsOpen})}
        ${extras.map(g=>section(g.id,g.id==='core'?'其他基本欄位':g.title,g.keys)).join('')}
        ${lensMarkup(lensOptions())}${lensFeedbackMarkup()}
        ${section('constants','IOL 常數 · 通常在原站選擇',constants.filter(k=>showAllFields||siteKeys.has(k)))}
        ${section('devices','測量儀器',['biometer','posteriorBiometer'].filter(k=>showAllFields||siteKeys.has(k)))}
      </div>
    </div>
    </form>${reportSummaryMarkup(editor.data.report)}<div class="case-tools"><button class="text-button" data-action="save-measurement">${icon('save',13)} 保存為測量</button><details class="import-advanced"><summary class="text-button">${icon('export',14)}匯出 JSON</summary><div><button class="text-button" data-action="export">目前測量</button><button class="text-button" data-action="export-parser">匯出 biometry-parser JSON</button></div></details><button class="icon-button danger-text" data-action="clear" title="清空工作副本" aria-label="清空工作副本">${icon('trash',15)}</button></div>`;
}
function lensFeedbackMarkup(){
  const value=lastLensFeedback;if(!value||value.tabId!==targetId||value.token!==editor.token)return '';
  const warning=value.status!=='applied'||value.geometry;
  return `<p class="${warning?'dynamic-note':'small-note'}" role="status">${esc(value.text)}</p>`;
}
function importMarkup(){
  const disabled=busy?'disabled':'';
  return `<div class="data-import">
    <details class="file-options">
      <summary class="button" title="可在資料頁直接按 Ctrl+V 貼上 JSON 或截圖">${icon('import',14)}<span>匯入資料</span>${icon('chevron',12)}</summary>
      <div class="import-methods">
        <label class="import-method"><input class="sr-only" id="data-files" type="file" accept="${importAccept}" multiple ${disabled}>${icon('file',16)}<span>選擇檔案<small>PDF、圖片或 JSON</small></span></label>
        <button type="button" class="import-method" data-action="paste-data" ${disabled}>${icon('copy',16)}<span>貼上資料<small>截圖或 JSON</small></span><kbd>Ctrl+V</kbd></button>
      </div>
    </details>
  </div>
  ${ocrAbort?'<div class="import-status"><button type="button" class="text-button" data-action="cancel-ocr">取消辨識</button></div>':''}
  ${importProgressMarkup(importProgress.state)}`;
}
function sitesMarkup(){
  const groups=siteFilter==='all'?FORMULA_GROUPS:FORMULA_GROUPS.filter(g=>g.id===siteFilter);
  const term=search.trim().toLowerCase();
  return `<div class="section-intro"><h1>公式入口 <small>${SITES.length}</small></h1><p>依用途開啟，也可直接使用自己開好的分頁。</p></div><div class="launcher-filters"><label class="sr-only" for="site-group">公式用途</label><select id="site-group"><option value="all">所有用途</option>${FORMULA_GROUPS.map(g=>`<option value="${g.id}" ${siteFilter===g.id?'selected':''}>${esc(g.title)}</option>`).join('')}</select><label class="sr-only" for="site-search">搜尋公式</label><input id="site-search" type="search" placeholder="搜尋公式" value="${esc(search)}"/></div><div id="site-results">${groups.map(group=>{
    const sites=getGroupSites(group).filter(s=>`${s.name} ${SITE_PURPOSES[s.id]}`.toLowerCase().includes(term));
    if(!sites.length)return '';
    return `<section class="site-group"><h2>${esc(group.title)}<small>${sites.length}</small></h2><p>${esc(group.description)}</p>${sites.map(site=>`<article class="site-row"><div class="site-monogram">${site.name.startsWith('Barrett')?'B':site.name.startsWith('EVO')?'E':site.id.startsWith('solver')?'P':site.name[0]}</div><div><strong>${esc(site.name)}</strong><span>${esc(SITE_PURPOSES[site.id])}</span></div><button type="button" class="icon-button" data-open="${site.id}" aria-label="開啟 ${esc(site.name)}">${icon('external',15)}</button></article>`).join('')}</section>`;
  }).join('')||'<p class="empty-note">沒有符合的入口。</p>'}</div><details class="extra"><summary>已開啟的計算分頁 <span>${tabs.length}</span></summary><div class="open-tabs">${tabs.map(t=>`<button class="open-tab" data-focus-tab="${t.id}">${icon('sites',13)}<span>${esc(t.site.name)}</span>${icon('arrow',13)}</button>`).join('')||'<p class="small-note">尚未找到指定網站分頁。</p>'}</div></details><p class="small-note">相同入口可支援多種用途；IOL、特殊模式及最終計算在原網站選擇。</p>`;
}
function settingsMarkup(){return ocrSettingsMarkup()+`<details class="extra"><summary>水晶體選項與對照</summary><p class="small-note">內建 15 個入口的已核對選項與型號／群組對照；從網站讀取會保留所選品項，貼上時先選晶體再填量測。可收集本頁新選項及站別參數。</p><button type="button" class="button" data-action="collect-lenses">收集本頁晶體選項</button><button type="button" class="text-button" data-action="export-lenses">匯出晶體對照 JSON</button><label class="text-button import-file"><input type="file" accept=".json,application/json" class="sr-only" id="json-file" data-kind="lenses">${icon('import',13)}匯入晶體對照 JSON</label></details><details class="extra"><summary>原生合成驗收</summary><p class="small-note">用新分頁與獨立測試資料庫驗證 ${SITES.length} 個入口，完成後匯出欄位核對報告。請在未受 Chrome 接管干擾時手動啟動。</p><button type="button" class="button" data-action="installed-qa">開啟原生合成驗收</button></details>`;}
function ocrSettingsMarkup(){return preferenceSettingsMarkup(settings);}
function footerMarkup(){
  const site=currentTab()?.site;
  const choices=[['OD','OD'],['OS','OS'],['OU','OD+OS']].map(([value,label])=>
    `<button type="button" data-scope="${value}" aria-pressed="${transferScope===value}"
      ${busy||(value==='OU'&&site?.eyeMode!=='both')?'disabled':''}>${label}</button>`).join('');
  return `<footer class="action-footer">
    <div class="transfer-line">
      <div class="transfer-scope"><span>網站眼別</span>
        <div role="group" aria-label="網站傳輸眼別">${choices}</div>
      </div>
      <details class="transfer-options">
        <summary title="傳輸選項" aria-label="傳輸選項">${icon('gear',14)}<span>選項</span></summary>
        <div class="transfer-menu">
          <label class="check-line"><input type="checkbox" id="transfer-identifiers" ${includeIdentifiers?'checked':''}>包含姓名／ID／醫師</label>
          <label class="check-line"><input type="checkbox" id="transfer-lens" ${includeLens?'checked':''}>貼上已選水晶體</label>
          <label class="check-line"><input type="checkbox" id="transfer-constants" ${includeConstants?'checked':''}>也貼上 IOL 常數</label>
          <label class="check-line"><input type="checkbox" id="transfer-capture" ${autoCapture?'checked':''}>貼上後自動擷取結果</label>
          <p class="capture-hint">本次 Chrome 工作階段共用，結果保存在本機。</p>
          <button class="text-button save-status-button" data-action="save">${icon('save',13)}暫存工作副本</button>
        </div>
      </details>
    </div>
    <div class="draft-status" role="status"><span id="save-status"></span><button class="text-button" data-action="save">重試</button></div>
    <div class="footer-buttons">
      <button class="button" data-action="read-site" ${busy?'disabled':''}>${icon('copy',14)} 從網站讀取</button>
      <button class="button primary" data-action="preview-fill" ${busy?'disabled':''}>貼到網站 ${scopeLabel()}${icon('arrow',14)}</button>
    </div>
  </footer>`;
}
function syncTransferScope(){
  transferScope=resolveTransferScope(currentTab()?.site,inventory,{requested:transferScope,explicit:scopeExplicit,activeEye:editor.eye});
  // Don't apply site defaults to the empty eye of a unilateral report.
  if(!scopeExplicit&&transferScope==='OU'&&(editor.importId||editor.selection?.measurementId)){
    const od=measureCount('OD')>0,os=measureCount('OS')>0;
    if(od!==os)transferScope=od?'OD':'OS';
  }
}
function render(){
  releaseReview();releaseReview=()=>{};
  syncTransferScope();
  const lensSection=app.querySelector('#lens-section');if(lensSection)lensOpen=lensSection.open;
  const scroll=app.querySelector('.panel-scroll')?.scrollTop||0;
  const detailsOpen=app.querySelector('.patient-details')?.open;
  const sameCase=renderedCaseToken===editor.token;
  const optionsOpen=sameCase&&app.querySelector('.eye-options')?.open;
  const openSections=new Set(sameCase?[...app.querySelectorAll('[data-section][open]')].map(el=>el.dataset.section):[]);
  renderedCaseToken=editor.token;
  const openTabs=app.querySelector('.open-tabs')?.parentElement.open;
  const views={data:()=>dataMarkup(optionsOpen),patients:()=>managementMarkup(imports,library,editor,checkedImports,management),
    results:()=>resultHistory.markup(),sites:sitesMarkup,settings:settingsMarkup};
  const preferences=route==='settings';
  app.innerHTML=`<section class="compact-panel" aria-label="Biometry-Clip">
    <header class="panel-brand">
      <span><img class="brand-icon" src="./icons/48.png" width="26" height="26" alt=""/><strong>Biometry-Clip</strong></span>
      <div class="brand-actions"><span class="version">v${esc(extensionVersion)}</span>
        <button type="button" class="icon-button settings-gear" id="tab-settings" data-route="settings" aria-pressed="${preferences}" title="設定" aria-label="設定">${icon('gear',17)}<span class="sr-only">設定</span></button>
        ${floating?'':languageButtonMarkup()}
      </div>
    </header>
    <div class="panel-tabs" role="tablist" aria-label="功能分頁">
      ${panelTabs.map(([r,i,label])=>`<button type="button" role="tab" id="tab-${r}" data-route="${r}" aria-selected="${route===r}" tabindex="${route===r||preferences&&r==='data'?'0':'-1'}">${icon(i,15)}${label}</button>`).join('')}
    </div>
    ${route==='data'?targetMarkup():''}${activePatient()}
    <main id="current-panel" ${preferences?'role="region" aria-label="設定"':`role="tabpanel" aria-labelledby="tab-${route}"`} class="panel-scroll">
      ${!platform.isExtension?'<div class="preview-note">介面預覽 · 網站讀寫需載入 Chrome 擴充功能</div>':''}
      ${views[route]()}
    </main>
    ${route==='data'?footerMarkup():`<footer class="quiet-footer"><span id="save-status"></span><button class="text-button" data-route="data">回到資料${icon('arrow',13)}</button><button type="button" class="button primary compact-fill" data-action="preview-fill" ${busy?'disabled':''}>貼上 ${scopeLabel()}</button></footer>`}
  </section>${floating?'':workbenchHelp(route)}<div id="toast" role="status" class="toast"></div><dialog id="review-dialog" aria-labelledby="dialog-title"></dialog>`;
  const details=app.querySelector('.patient-details');
  if(detailsOpen&&details)details.open=true;
  for(const el of app.querySelectorAll('[data-section]'))if(openSections.has(el.dataset.section))el.open=true;
  const siteList=app.querySelector('.open-tabs');
  if(openTabs&&siteList)siteList.parentElement.open=true;
  app.querySelector('.panel-scroll').scrollTop=scroll;
  bindEvents();updateStatus();if(Date.now()<toastUntil)paintToast();localize(app);
}
function navigate(next,focus=false){
  if(next!=='settings'&&!panelTabs.some(([key])=>key===next))return;
  if(route==='patients'&&next!==route)resetManagement();
  route=next;pendingFill=null;render();app.querySelector('.panel-scroll').scrollTop=0;
  if(focus)document.querySelector(`#tab-${next}`).focus();
  if(next==='results')resultHistory.refresh();
}
function syncCapture(enabled){
  autoCapture=enabled===true;
  const input=app.querySelector('#transfer-capture');
  if(input)input.checked=autoCapture;
}
function importDataFiles(files,{kind}={}){
  if(busy||!files.length)return;
  app.querySelector('.file-options').open=false;
  try{
    const {json,reports}=classifyImportFiles(files);
    if(json)return loadJsonFile(json,kind);
    return processFiles(reports);
  }catch(error){toast(error.message,true);}
}
async function loadJsonFile(file,kind){
  if(!file||busy)return;
  const token=editor.token,guard=editor.guard;
  try{
    if(file.size>JSON_IMPORT_LIMIT)throw new Error('JSON 檔案上限為 10 MB。');
    await importJsonText(await file.text(),{token,guard,kind});
  }catch(error){toast(error.message,true);}
}
function bindEvents(){
  if(route==='patients')bindManagement(app,management,checkedImports);
  if(route==='results')resultHistory.bind(app);
  app.querySelector('#biometry-form')?.addEventListener('submit',e=>e.preventDefault());
  // A disclosure near the footer can open entirely below the visible area.
  for(const group of app.querySelectorAll('.measurement-options > details')){
    group.addEventListener('toggle',()=>{
      if(!group.open||document.activeElement!==group.querySelector('summary'))return;
      const panel=group.closest('.panel-scroll'),viewport=panel.getBoundingClientRect(),box=group.getBoundingClientRect();
      panel.scrollTop+=Math.max(0,Math.min(box.top-viewport.top,box.bottom-viewport.bottom+4));
    });
  }
  app.querySelectorAll('[data-field],[data-patient]').forEach(el=>{
    el.addEventListener('input',()=>{
      const value=el.type==='checkbox'?el.checked:el.value;
      editor.edit(el.dataset.patient?{patient:{[el.dataset.patient]:value}}:{eyes:{[el.dataset.side]:{[el.dataset.field]:value}}});
      el.removeAttribute('aria-invalid');
    });
    el.addEventListener('blur',()=>{
      const message=el.dataset.field?validateCase(editor.data).find(x=>x.startsWith(`${el.dataset.side} ${fieldLabel(el.dataset.field)}：`)):null;
      el.setAttribute('aria-invalid',String(!!message));if(message)toast(message,true);
      queueMicrotask(()=>{if(needsRequirementRender&&!document.activeElement?.matches('[data-field],[data-patient]')){needsRequirementRender=false;render();}else syncFields({controls:false});});
    });
  });
  app.querySelector('[role="tablist"]')?.addEventListener('keydown',event=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
    event.preventDefault();const routes=panelTabs.map(([key])=>key),i=routes.indexOf(event.target.closest('[data-route]')?.dataset.route||route);
    navigate(routes[event.key==='Home'?0:event.key==='End'?routes.length-1:(i+(event.key==='ArrowRight'?1:routes.length-1))%routes.length],true);
  });
  app.querySelector('#target-tab')?.addEventListener('change',event=>{targetId=event.target.value;inventory=null;lensInventory=null;lensInventoryTab='';scopeExplicit=false;eyeConfirmed=false;pendingFill=null;});
  app.querySelector('#target-tab')?.addEventListener('change',()=>refreshInventory(true));
  app.querySelector('#transfer-identifiers')?.addEventListener('change',event=>{includeIdentifiers=event.target.checked;});
  app.querySelector('#transfer-constants')?.addEventListener('change',event=>{includeConstants=event.target.checked;});
  app.querySelector('#transfer-capture')?.addEventListener('change',async event=>{
    const input=event.currentTarget,previous=autoCapture;
    input.disabled=true;
    syncCapture(input.checked);
    try{await platform.setCaptureEnabled?.(autoCapture);}
    catch{syncCapture(previous);toast('無法更新自動擷取設定。',true);}
    finally{input.disabled=false;}
  });
  app.querySelector('#transfer-lens')?.addEventListener('change',event=>{includeLens=event.target.checked;});
  app.querySelector('#lens-section')?.addEventListener('toggle',event=>{lensOpen=event.currentTarget.open;});
  app.querySelector('#lens-search')?.addEventListener('input',event=>{
    lensSearch=event.target.value;
    updateLensControls(app.querySelector('#lens-section'),lensOptions());
  });
  app.querySelector('#lens-section')?.addEventListener('change',async event=>{
    const {id,value,dataset:{side}}=event.target;
    if(!side||!value)return;
    try{
      const fromSite=id===`lens-source-picker-${side}`;
      if(fromSite){
        const snapshot=lensInventory?.snapshots?.[Number(value)];
        if(!snapshot||lensInventoryTab!==targetId)return;
        editor.edit(lensPatchFromSource(snapshot,side,lensCatalog));
      }else{
        const entry=lensCatalog.entries.find(item=>item.id===value);
        if(!entry)return;
        editor.edit(lensPatchFromEntry(entry,side));
      }
      await editor.flush();render();
      toast(fromSite?'已複製指定來源的水晶體。':'已選擇水晶體，可直接貼上已核對的公式對應選項。');
    }catch(error){toast(error.message,true);}
  });
  app.querySelectorAll('[data-select-measurement],[data-select-all-measurements]').forEach(input=>input.addEventListener('change',()=>{
    const patientId=input.dataset.patientId||input.dataset.selectAllMeasurements;
    const boxes=[...app.querySelectorAll('[data-select-measurement]')].filter(item=>item.dataset.patientId===patientId);
    if(input.dataset.selectAllMeasurements)boxes.forEach(item=>{item.checked=input.checked;});
    const count=boxes.filter(item=>item.checked).length,all=[...app.querySelectorAll('[data-select-all-measurements]')].find(item=>item.dataset.selectAllMeasurements===patientId),button=[...app.querySelectorAll('[data-delete-selected]')].find(item=>item.dataset.deleteSelected===patientId);
    if(all){all.checked=count===boxes.length;all.indeterminate=count>0&&count<boxes.length;}
    if(button){button.disabled=!count;button.querySelector('span').textContent=count?`刪除 ${count} 筆`:'刪除已選';}
  }));
  app.querySelector('#site-group')?.addEventListener('change',event=>{siteFilter=event.target.value;render();});
  app.querySelector('#site-search')?.addEventListener('input',event=>{
    search=event.target.value;
    const next=document.createElement('template');next.innerHTML=sitesMarkup();
    app.querySelector('#site-results').replaceChildren(...next.content.querySelector('#site-results').childNodes);
  });
  app.querySelector('#data-files')?.addEventListener('change',event=>{
    const files=[...event.target.files];event.target.value='';importDataFiles(files);
  });
  app.querySelector('#json-file')?.addEventListener('change',event=>{
    const input=event.target,file=input.files[0];input.value='';
    const menu=input.closest('.backup-options');
    if(menu)menu.open=false;
    loadJsonFile(file,input.dataset.kind);
  });
  const drop=route==='data'?app.querySelector('.panel-scroll'):null;
  drop?.addEventListener('dragover',event=>{event.preventDefault();drop.classList.add('drag-over');});
  drop?.addEventListener('dragleave',()=>drop.classList.remove('drag-over'));
  drop?.addEventListener('drop',event=>{
    event.preventDefault();drop.classList.remove('drag-over');
    importDataFiles([...event.dataTransfer.files],{kind:'measurement'});
  });
  app.querySelector('#settings-form')?.addEventListener('submit',async event=>{
    event.preventDefault();const next={...platform.defaultSettings,...Object.fromEntries(new FormData(event.currentTarget))};
    try{Object.assign(next,transferSettings(next,{strict:true}));await platform.requestCloudPermission(next);await platform.saveSettings(next);settings=next;toast('偏好與辨識設定已儲存。');}catch(error){toast(error.message,true);}
  });
}

function dismissRecordPicker(event){
  if(!event.target.closest?.('.active-patient,#record-picker')&&app.querySelector('#record-picker:not([hidden])'))setRecordPicker(false);
  if(!toastError&&event.target.closest?.('.file-options,.transfer-options,.import-advanced,.backup-options')){
    toastUntil=0;app.querySelector('#toast')?.classList.remove('visible');
  }
  for(const menu of app.querySelectorAll('.file-options[open],.backup-options[open],.import-advanced[open],.transfer-options[open]')){
    if(!menu.contains(event.target))menu.open=false;
  }
}
document.addEventListener('click',dismissRecordPicker,true);
document.addEventListener('focusin',dismissRecordPicker);
app.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!event.isComposing){
    const menu=app.querySelector('.file-options[open],.backup-options[open],.import-advanced[open],.transfer-options[open]');
    if(menu){event.preventDefault();menu.open=false;menu.querySelector('summary').focus();return;}
  }
  if(event.key!=='Escape'||!app.querySelector('#record-picker:not([hidden])'))return;
  event.preventDefault();
  setRecordPicker(false);
  app.querySelector('.active-patient').focus();
});
app.addEventListener('click',async event=>{
  const button=event.target.closest('button');if(!button)return;
  if(button.dataset.action==='toggle-language'){applyLanguage(getLanguage()==='en'?'zh-TW':'en');try{await platform.saveLanguage?.(getLanguage());}catch{toast('無法儲存語言偏好，請重試。',true);}return;}
  if(button.classList.contains('active-patient')){
    const collapsed=floating&&window.innerHeight<=90;
    if(collapsed)platform.showFloating(hostTabId).catch(error=>toast(error.message,true));
    setRecordPicker(collapsed||button.getAttribute('aria-expanded')!=='true');
    return;
  }
  if(button.closest('#record-picker')){
    setRecordPicker(false);
    app.querySelector('.active-patient').focus({preventScroll:true});
    if(button.getAttribute('aria-current')==='true')return;
    if(button.dataset.route==='patients')resetManagement();
  }
  if(button.dataset.route)return navigate(button.dataset.route);
  const {side}=button.dataset;
  if(['toric','keratoconus'].includes(button.dataset.mode)){
    const key=button.dataset.mode,values=editor.data.eyes[side],legacy=values.lvcType==='keratoconus';
    const selected=key==='toric'?values.toric===true:values.keratoconus===true||(values.keratoconus==null&&legacy);
    const patch={[key]:!selected};
    if(legacy){patch.lvcType='none';if(key==='toric'&&values.keratoconus==null)patch.keratoconus=true;}
    editor.edit({eyes:{[side]:patch}});render();app.querySelector(`[data-mode="${key}"][data-side="${side}"]`)?.focus({preventScroll:true});return;
  }
  if(['none','myopic','hyperopic','rk'].includes(button.dataset.lvc)){
    const value=button.dataset.lvc,values=editor.data.eyes[side],patch={lvcType:value};
    if(values.lvcType==='keratoconus'&&values.keratoconus==null)patch.keratoconus=true;
    editor.edit({eyes:{[side]:patch}});render();app.querySelector(`[data-lvc="${value}"][data-side="${side}"]`)?.focus({preventScroll:true});return;
  }
  if(button.dataset.scope){
    scopeExplicit=true;transferScope=button.dataset.scope;eyeConfirmed=false;pendingFill=null;
    if(transferScope!=='OU'&&editor.eye!==transferScope)editor.setEye(transferScope);
    else render();
    app.querySelector(`[data-scope="${transferScope}"]`)?.focus({preventScroll:true});
    return;
  }
  try{
    if(button.dataset.loadImport)return await requestSelection(button.dataset.loadImport,null,false,'temporary');
    if(button.dataset.editPatient)return showEditPatientDialog(button.dataset.editPatient);
    if(button.dataset.deletePatient)return showDeleteRecordsDialog(button.dataset.deletePatient);
    if(button.dataset.deleteMeasurement)return showDeleteRecordsDialog(button.dataset.patientId,[button.dataset.deleteMeasurement]);
    if(button.dataset.deleteSelected){const ids=[...app.querySelectorAll('[data-select-measurement]:checked')].filter(item=>item.dataset.patientId===button.dataset.deleteSelected).map(item=>item.dataset.selectMeasurement);return showDeleteRecordsDialog(button.dataset.deleteSelected,ids);}
    if(button.dataset.copyMeasurement)return await copyMeasurement(button.dataset.patientId,button.dataset.copyMeasurement);
    if(button.dataset.editMeasurement)return await requestSelection(button.dataset.patientId,button.dataset.editMeasurement,false,'edit');
    if(button.dataset.activatePatient)return await requestSelection(button.dataset.activatePatient,null);
    if(button.dataset.loadPatient)return await requestSelection(button.dataset.loadPatient,button.dataset.loadMeasurement);
    if(button.dataset.open){await editor.flush();const tab=await platform.openSite(SITES.find(s=>s.id===button.dataset.open));if(tab){await refreshTabs();try{await platform.showFloating(tab.id);}catch{toast('網站已開啟；載入完成後點擴充功能即可開啟懸浮窗。');}}return;}
    if(button.dataset.focusTab){await editor.flush();await chrome.tabs.update(Number(button.dataset.focusTab),{active:true});await platform.showFloating(Number(button.dataset.focusTab));return;}
    switch(button.dataset.action){
      case 'toggle-fields':showAllFields=!showAllFields;render();app.querySelector('#all-fields')?.focus({preventScroll:true});break;
      case 'clear-lens':{const keys=['iolSourceSite','iolSourceValue','iolSourceLabel','iolSourceControl','iolSourceManufacturer','iolSourceRole','iolCatalogId'];editor.edit({eyes:{[side]:Object.fromEntries(keys.map(key=>[key,'']))}});await editor.flush();render();toast('已清除目前眼的晶體選擇。');break;}
      case 'collect-lenses':{await refreshTabs();if(!targetId)throw new Error('請先選擇計算網站分頁。');const tab=targetId,token=editor.token;busy=true;render();try{const captured=await platform.readLensOptions(tab,{collect:true,eye:transferScope});if(tab!==targetId||token!==editor.token)throw new Error('個案或分頁已切換，已取消收集。');const snapshots=captured.snapshots||[captured];if(!snapshots.some(item=>item.status==='read'))throw new Error('未讀到可唯一確認的晶體控制；請先完成原站必要選擇。');await platform.collectLensSnapshot(captured);lensCatalog=await platform.loadLensCatalog();lensInventory=captured;lensInventoryTab=tab;toast(`已保存 ${snapshots.reduce((n,item)=>n+(item.options?.length||0),0)} 個本站晶體選項及站別參數。`);}finally{busy=false;render();}break;}
      case 'export-lenses':{const document=await platform.loadLensCatalog();if(!document.sources.length)throw new Error('請先收集網站晶體選項或匯入晶體對照檔。');downloadJson(document,'biometry-lens-catalog.json');toast('已匯出晶體選項與網站參數。');break;}
      case 'dgs-basic':await editor.flush();await platform.openSite(SITES.find(site=>site.id==='solver-regular'));break;
      case 'installed-qa':await editor.flush();if(!platform.isExtension)throw new Error('請先載入 Chrome 擴充功能。');await chrome.tabs.create({url:chrome.runtime.getURL(`index.html?view=qa&cylinderConvention=${['minus','plus','preserve'].includes(settings.cylinderConvention)?settings.cylinderConvention:'minus'}`)});break;
      case 'refresh':await refreshTabs();await refreshInventory(true);render();break;
      case 'save':await editor.flush();toast(editor.selection?.measurementId&&!draftMatchesSaved()?'工作副本已暫存，歷史測量尚未更新。':'已儲存，可切換至其他網站分頁。');break;
      case 'create-patient':showPatientDialog();break;
      case 'save-measurement':if(editor.importId)await manageImports([editor.importId]);else await showMeasurementDialog();break;
      case 'archive-imports':case 'remove-imports':
        await manageImports(imports.filter(item=>checkedImports.has(item.id)).map(item=>item.id),button.dataset.action==='remove-imports');break;
      case 'export-library':{
        const records=await platform.loadLibrary();const url=URL.createObjectURL(new Blob([JSON.stringify(exportLibraryDocument(records))],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='biometry-patients.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);toast('已匯出所有病人與測量備份。');break;
      }
      case 'read-site':await readSite();break;
      case 'preview-fill':await previewFill();break;
      case 'cancel-ocr':ocrAbort?.abort();break;
      case 'paste-data':app.querySelector('.file-options').open=false;app.querySelector('.file-options summary').focus();showPasteDialog();break;
      case 'export':{
        await editor.flush();const url=URL.createObjectURL(new Blob([JSON.stringify(exportCaseDocument(editor.data),null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='biometry-case.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);toast('已匯出本次個案。');break;
      }
      case 'export-parser':await editor.flush();downloadJson(exportParserDocument(editor.data),'biometry-parser.json');toast('已匯出 biometry-parser JSON。');break;
      case 'clear':{
        showDialog('建立空白個案',`<p>將清除所有分頁共用的雙眼與識別資料。其他懸浮窗會同步更新。</p><div class="dialog-actions"><button class="button" data-close>取消</button><button class="button danger" id="confirm-clear">清除並新增</button></div>`);
        document.querySelector('#confirm-clear').onclick=async()=>{try{await editor.clear();closeDialog();render();toast('已建立空白個案。');}catch(error){toast(error.message,true);}};break;
      }
    }
  }catch(error){toast(error.message || '操作失敗，請重試。',true);}
});
async function refreshTabs(){
  tabs=await platform.siteTabs();
  if(hostTabId!=null){targetId=String(hostTabId);return;}
  if(!tabs.some(t=>String(t.id)===targetId))targetId=String(tabs.find(t=>t.active)?.id || (tabs.length===1?tabs[0].id:''));
}
async function refreshInventory(redraw=false){
  if(inspectionRunning || !initialized || !targetId || !currentTab() || !platform.isExtension)return;
  inspectionRunning=true;
  const capturedId=targetId;
  try{
    const next=await platform.inspectTab(capturedId,editor.data,{eye:editor.eye},'inspect');
    if(capturedId!==targetId)return;
    const old=currentRequirements().signature;inventory=next;requirementsError='';const previousScope=transferScope;syncTransferScope();
    if(transferScope==='OU'&&next.profile?.eyeMode!=='both')transferScope=editor.eye;
    const changed=old!==currentRequirements().signature||previousScope!==transferScope;
    if((changed||redraw)&&!document.querySelector('#review-dialog')?.open){
      if(!document.activeElement?.matches('[data-field],[data-patient]'))render();
      else{needsRequirementRender=true;syncRequiredFields();}
    }
  }catch(error){requirementsError='即時偵測暫不可用，依已核對的網站欄位提示。';if(redraw)toast(error.message,true);}
  finally{inspectionRunning=false;}
}
function draftMatchesSaved(){
  if(editor.importId)return true; // flush() updates the temporary record before switching.
  const {patient,measurement}=selectedRecord(library,editor.selection);
  if(!measurement){const baseline=patient?.patient||emptyCase().patient;return !hasDraftMeasurements()&&PATIENT_FIELDS.every(k=>(editor.data.patient[k]??'')===(baseline[k]??''));}
  const current=editor.data;
  // A storage change in another Chrome window can reorder object keys.
  return PATIENT_FIELDS.every(key=>current.patient[key]===measurement.patient[key])&&
    ['OD','OS'].every(eye=>EYE_FIELDS.every(key=>current.eyes[eye][key]===measurement.eyes[eye][key]));
}
async function requestSelection(patientId,measurementId,confirmed=false,intent='load'){
  if(!patientId)return;
  if(!confirmed&&!draftMatchesSaved()){
    const guard=editor.guard;
    showDialog('切換病人或測量',`<p>目前工作副本尚未保存為測量。切換會以所選紀錄取代面板資料，已保存的歷史測量不受影響。</p><div class="dialog-actions"><button class="button" data-close>返回保存</button><button class="button primary" id="confirm-selection">仍然切換</button></div>`);
    document.querySelector('#confirm-selection').onclick=()=>guard===editor.guard?requestSelection(patientId,measurementId,true,intent):toast('工作副本已更新，請重新選擇測量。',true);return;
  }
  try{
    const guard=editor.guard,token=editor.token;
    await editor.flush();
    if(guard!==editor.guard||token!==editor.token)throw new Error('工作副本已更新，請重新選擇測量。');
    const record=intent==='temporary'?await platform.selectImport({id:patientId,caseToken:token,revision:editor.revision}):
      measurementId?await platform.selectMeasurement(patientId,measurementId,editor.token,editor.revision):await platform.activatePatient(patientId,editor.token,editor.revision);
    editor.accept(record,'reset');measurementEditId=intent==='edit'?measurementId:'';closeDialog();navigate('data');
    if(measurementEditId)toast('已帶入編輯；修改欄位後按保存即可更新這筆測量。');await refreshInventory();
  }catch(error){toast(error.message,true);}
}
async function showEditPatientDialog(patientId){
  try{
    await editor.flush();acceptLibrary(await platform.loadLibrary());
    const patient=library.patients.find(item=>item.id===patientId);if(!patient)throw new Error('找不到病人，請重新操作。');
    const guard=editor.guard,options={patientId,caseToken:editor.token,revision:editor.revision,expectedLibraryRevision:library.revision};
    showDialog('編輯病人',`<div class="patient-grid">${[['patientId','ID / 代號'],['name','姓名 / 代稱'],['initials','Initials']].map(([key,label])=>`<label class="field"><span>${label}</span><input data-edit-patient-field="${key}" value="${esc(patient.patient[key])}" maxlength="150" autocomplete="off"/></label>`).join('')}<label class="field"><span>Gender</span><select data-edit-patient-field="gender"><option value="">未指定</option><option value="male" ${patient.patient.gender==='male'?'selected':''}>男</option><option value="female" ${patient.patient.gender==='female'?'selected':''}>女</option></select></label></div><p class="small-note">識別資料會同步到此病人的測量；各次測量的年齡、醫師與眼部數值保留。</p><div class="dialog-actions"><button class="button" data-close>取消</button><button class="button primary" id="edit-patient-confirm">保存</button></div>`);
    document.querySelector('#edit-patient-confirm').onclick=async event=>{
      const button=event.currentTarget;
      try{
        if(guard!==editor.guard)throw new Error('工作副本已更新，請重新編輯病人。');
        const identity={...patient.patient};document.querySelectorAll('[data-edit-patient-field]').forEach(input=>{identity[input.dataset.editPatientField]=input.value.trim();});
        if(!identity.patientId&&!identity.name)throw new Error('請填寫病人代號或姓名。');
        button.disabled=true;const result=await platform.editPatient({...options,patient:identity});acceptLibrary(result.library);if(result.session)editor.accept(result.session,'reset');closeDialog();render();toast('已更新病人識別資料。');
      }catch(error){button.disabled=false;toast(error.message,true);}
    };
  }catch(error){toast(error.message,true);}
}
async function showDeleteRecordsDialog(patientId,measurementIds){
  try{
    if(measurementIds&&!measurementIds.length)return;
    await editor.flush();acceptLibrary(await platform.loadLibrary());
    const patient=library.patients.find(item=>item.id===patientId);if(!patient)throw new Error('找不到病人，請重新操作。');
    if(measurementIds?.some(id=>!patient.measurements.some(item=>item.id===id)))throw new Error('所選測量已變更，請重新選取。');
    const count=measurementIds?.length??patient.measurements.length,guard=editor.guard,options={patientId,measurementIds,caseToken:editor.token,revision:editor.revision,expectedLibraryRevision:library.revision};
    showDialog(measurementIds?'刪除測量':'刪除病人',`<p><span data-i18n-skip>${esc(patientLabel(patient))}</span>：將刪除${measurementIds?`選取的 ${count} 筆測量`:`此病人與全部 ${count} 筆測量`}。此操作無法復原。</p><p class="small-note">目前工作副本的雙眼資料會保留。</p><div class="dialog-actions"><button class="button" data-close>取消</button><button class="button danger" id="delete-records-confirm">${icon('trash',14)} 刪除</button></div>`);
    document.querySelector('#delete-records-confirm').onclick=async event=>{
      const button=event.currentTarget;
      try{
        if(guard!==editor.guard)throw new Error('工作副本已更新，請重新選取要刪除的紀錄。');
        button.disabled=true;const result=measurementIds?await platform.deleteMeasurements(options):await platform.deletePatient(options);
        acceptLibrary(result.library);if(result.session)editor.accept(result.session,'reset');closeDialog();render();toast(`已刪除${measurementIds?`${count} 筆測量`:'病人與全部測量'}；目前工作副本已保留。`);
      }catch(error){button.disabled=false;toast(error.message,true);}
    };
  }catch(error){toast(error.message,true);}
}
async function copyMeasurement(patientId,measurementId,confirmed=false){
  if(!confirmed&&!draftMatchesSaved()){
    const guard=editor.guard;
    showDialog('複製測量',`<p>將建立獨立副本並帶入編輯。目前工作副本的未保存修改會被取代。</p><div class="dialog-actions"><button class="button" data-close>取消</button><button class="button primary" id="copy-measurement-confirm">複製並帶入</button></div>`);
    document.querySelector('#copy-measurement-confirm').onclick=()=>guard===editor.guard?copyMeasurement(patientId,measurementId,true):toast('工作副本已更新，請重新複製。',true);return;
  }
  try{
    const guard=editor.guard,token=editor.token;await editor.flush();if(guard!==editor.guard||token!==editor.token)throw new Error('工作副本已更新，請重新複製。');
    const revision=editor.revision,result=await platform.duplicateMeasurement({patientId,measurementId,expectedLibraryRevision:library.revision,caseToken:token,revision});acceptLibrary(result.library);
    if(guard!==editor.guard||token!==editor.token||revision!==editor.revision){closeDialog();render();return toast('副本已建立；工作副本已更新，未自動帶入。');}
    const record=await platform.selectMeasurement(patientId,result.measurement.id,token,revision);editor.accept(record,'reset');measurementEditId=result.measurement.id;closeDialog();navigate('data');toast('已建立並帶入獨立副本；修改後保存即可。');
  }catch(error){toast(error.message,true);}
}
function localDateTime(value){const d=value?new Date(value):new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}T${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;}
function showPatientDialog(){
  const token=editor.token,guard=editor.guard;
  showDialog('新增病人',`<label class="field"><span>病人 ID / 代號</span><input id="new-patient-id" autocomplete="off"/></label><label class="field"><span>姓名 / 代稱</span><input id="new-patient-name" autocomplete="off"/></label><p class="small-note">資料保存在本機，關閉瀏覽器後仍保留。可用去識別代號。</p><div class="dialog-actions"><button class="button" data-close>取消</button><button class="button primary" id="create-patient-confirm">新增病人</button></div>`);
  document.querySelector('#create-patient-confirm').onclick=async event=>{
    if(token!==editor.token)return toast('工作副本已切換，請重新操作。',true);
    const identity={patientId:document.querySelector('#new-patient-id').value.trim(),name:document.querySelector('#new-patient-name').value.trim()};
    if(!identity.patientId&&!identity.name)return toast('請填寫病人代號或姓名。',true);
    event.currentTarget.disabled=true;
    try{const result=await platform.createPatient(identity);acceptLibrary(result.library);closeDialog();if(token!==editor.token||guard!==editor.guard)return toast('病人已新增；工作副本已更新，未自動切換。');await requestSelection(result.patient.id,null);}catch(error){toast(error.message,true);event.target.disabled=false;}
  };
}
async function showMeasurementDialog(){
  const requested=editor.guard;
  await editor.flush();acceptLibrary(await platform.loadLibrary());
  if(requested!==editor.guard)throw new Error('工作副本已變更，請重新保存。');
  const token=editor.token,guard=editor.guard,libraryRevision=library.revision,{patient,measurement}=selectedRecord(library,editor.selection),data=editor.data;
  const editing=measurement?.id===measurementEditId;
  const newLabel=`${translate('測量')} ${new Intl.DateTimeFormat(getLanguage(),{timeZone:'Asia/Taipei',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date())}`;
  const newTime=localDateTime(),originalTime=measurement&&localDateTime(measurement.measuredAt);
  const saveMode=measurement?`<fieldset class="measurement-save-mode">
    <legend>保存方式</legend>
    <label><input type="radio" name="save-mode" id="new-measurement-copy" ${editing?'':'checked'}/>
      <span><strong>另存新測量</strong><small>保留原紀錄。</small></span></label>
    <label><input type="radio" name="save-mode" id="overwrite-measurement" ${editing?'checked':''}/>
      <span><strong>更新原測量</strong><small>將覆寫這筆雙眼紀錄</small>
      <small data-i18n-skip>${esc(measurementReference(measurement.id))} · ${esc(measurement.label)}</small></span></label>
  </fieldset>`:'';
  showDialog('保存目前測量',`
    <p class="dialog-source">${patient?`<span data-i18n-skip>${esc(patientLabel(patient))}</span>`:'將從目前個案資訊新增病人'}</p>
    ${saveMode}
    ${!patient?`<label class="field"><span>病人 ID / 代號</span><input id="save-patient-id" value="${esc(data.patient.patientId)}"/></label><label class="field"><span>姓名 / 代稱</span><input id="save-patient-name" value="${esc(data.patient.name)}"/></label>`:''}
    <label class="field"><span>測量名稱</span><input id="measurement-label" value="${esc(editing?measurement.label:newLabel)}"/></label>
    <label class="field"><span>測量日期時間</span><input id="measurement-at" type="datetime-local" value="${editing?originalTime:newTime}"/></label>
    <label class="field"><span>來源 / 儀器</span><input id="measurement-source" value="${esc(draftSource || translate('手動輸入'))}"/></label>
    <p class="small-note">同一筆紀錄同時保存 OD 與 OS。保存後可隨時帶入任一公式。</p>
    <div class="dialog-actions"><button class="button" data-close>取消</button>
    <button class="button primary" id="save-measurement-confirm">${measurement?(editing?'更新原測量':'另存新測量'):'保存測量'}</button></div>`);
  document.querySelector('.measurement-save-mode')?.addEventListener('change',()=>{
    const update=document.querySelector('#overwrite-measurement').checked;
    const label=document.querySelector('#measurement-label'),at=document.querySelector('#measurement-at');
    // Only swap defaults. Preserve names or dates the user already typed.
    if(label.value===(update?newLabel:measurement.label))label.value=update?measurement.label:newLabel;
    if(at.value===(update?newTime:originalTime))at.value=update?originalTime:newTime;
    const confirm=document.querySelector('#save-measurement-confirm');
    confirm.textContent=update?'更新原測量':'另存新測量';
    localize(confirm);
  });
  document.querySelector('#save-measurement-confirm').onclick=async event=>{
    if(token!==editor.token||guard!==editor.guard)return toast('工作副本已更新，請關閉後重新核對。',true);
    const errors=validateCase(editor.data);if(errors.length)return toast(errors[0],true);
    const label=document.querySelector('#measurement-label').value.trim(),at=document.querySelector('#measurement-at').value,source=document.querySelector('#measurement-source').value;
    const overwrite=!!document.querySelector('#overwrite-measurement')?.checked;
    if(!label||!at)return toast('請填寫測量名稱與日期時間。',true);
    const newIdentity=!patient?{patientId:document.querySelector('#save-patient-id').value.trim(),name:document.querySelector('#save-patient-name').value.trim()}:null;
    if(newIdentity&&!newIdentity.patientId&&!newIdentity.name)return toast('請填寫病人代號或姓名。',true);
    event.currentTarget.disabled=true;
    let saved=false;
    try{
      let patientId=patient?.id;
      if(!patientId){const created=await platform.createPatient({...data.patient,...newIdentity});patientId=created.patient.id;acceptLibrary(created.library);if(token!==editor.token||guard!==editor.guard)throw new Error('工作副本已變更，請重新保存。');editor.edit({patient:newIdentity});await editor.flush();}
      if(token!==editor.token)throw new Error('工作副本已切換，請重新保存。');
      const saveToken=editor.token,saveRevision=editor.revision,saveGuard=editor.guard;
      const measuredAt=overwrite&&at===originalTime?measurement.measuredAt:new Date(at).toISOString();
      const result=await platform.saveMeasurement({patientId,label,measuredAt,source,measurementId:overwrite?measurement.id:undefined,expectedLibraryRevision:overwrite?libraryRevision:undefined,caseToken:saveToken,revision:saveRevision,data:editor.data});
      saved=true;acceptLibrary(result.library);
      if(saveToken!==editor.token||saveRevision!==editor.revision||saveGuard!==editor.guard){closeDialog();render();return toast('測量已保存；工作副本已更新，未自動切換。');}
      const record=await platform.selectMeasurement(patientId,result.measurement.id,saveToken,saveRevision);editor.accept(record,'reset');closeDialog();render();toast(overwrite?'已更新原測量。':'已保存測量；原有歷史紀錄保持獨立。');
    }catch(error){toast(saved?'測量已保存，但未能切換；可從管理分頁重新帶入。':error.message,true);event.target.disabled=false;}
  };
}
async function manageImports(ids,remove=false){
  if(!ids.length)return;
  const guard=editor.guard,caseToken=editor.token;
  await editor.flush();
  const revision=editor.revision;
  const [entries,latest]=await Promise.all([platform.loadImports(),platform.loadLibrary()]);
  const records=ids.map(id=>entries.find(item=>item.id===id));
  if(records.some(item=>!item)||guard!==editor.guard||revision!==editor.revision)throw new Error('暫存紀錄已變更，請重新選取。');
  acceptLibrary(latest);
  const expectedLibraryRevision=library.revision;
  showDialog(remove?'刪除暫存紀錄':'歸戶並保存',importActionMarkup(records,library.patients,remove));
  const confirm=document.querySelector('#confirm-import-action');
  if(!confirm)return;
  const target=document.querySelector('#filing-patient');
  if(target)target.onchange=()=>{document.querySelector('#filing-new').hidden=target.value!=='new';};
  confirm.onclick=async()=>{
    if(guard!==editor.guard||revision!==editor.revision)return toast('暫存紀錄已變更，請重新選取。',true);
    confirm.disabled=true;
    try{
      let message,warning=false,linkFailed=false;
      if(remove){
        const record=await platform.removeImports({ids,caseToken,revision});
        linkFailed=record.resultLinkFailed;
        editor.accept(record);
        message='已刪除所選暫存紀錄。';
      }else{
        if(!target.value)throw new Error('請選擇一位病人，或輸入病人 ID／代稱。');
        const destination=target.value==='new'?{patient:{
          patientId:document.querySelector('#filing-id').value.trim(),name:document.querySelector('#filing-name').value.trim(),
        }}:{patientId:target.value};
        const result=await platform.importMeasurements({...destination,importIds:ids,caseToken,revision,expectedLibraryRevision});
        acceptLibrary(result.library);
        if(result.session)editor.accept(result.session);
        warning=!!result.cleanupFailed;
        linkFailed=result.resultLinkFailed;
        message=warning?'已保存至本機，但暫存紀錄未移除。請勿重複保存。':
          `已保存 ${result.importedCount} 筆測量，略過 ${result.skippedDuplicateCount} 筆重複紀錄。`;
      }
      if(!warning){
        const remaining=imports.filter(item=>!ids.includes(item.id));
        if(!remaining.length)resetManagement('saved');
        acceptImports(remaining);
      }
      closeDialog();render();toast(linkFailed?'暫存已處理，但計算紀錄關聯未更新，請至結果頁重新核對。':message,warning||linkFailed);
    }catch(error){confirm.disabled=false;toast(error.message,true);}
  };
}

async function stageMeasurements(measurements,{token,guard},warnings=[]){
  await editor.flush();
  if(token!==editor.token||guard!==editor.guard)throw new Error('個案已變更，已取消這次匯入。');
  const preserveDraft=draftMatchesSaved()?undefined:{label:translate('先前工作副本'),source:draftSource};
  const record=await platform.stageImports({measurements,caseToken:token,revision:editor.revision,preserveDraft});
  editor.accept(record);
  if(record.caseToken!==editor.token)return;
  closeDialog();navigate('data');
  // The patient bar already shows the active temporary exam. Keep the values
  // visible immediately after a routine import, including on the narrow panel.
  if(measurements.length===1&&!preserveDraft&&!warnings?.length){
    app.querySelector('#toast').textContent=translate('已獨立暫存，可在「管理」切換或歸戶。');
    return;
  }
  const status=measurements.length===1?'已獨立暫存，可在「管理」切換或歸戶。':`已分別暫存 ${measurements.length} 筆，已帶入第一筆。`;
  toast([status,...(preserveDraft?['先前修改也已暫存。']:[]),...new Set(warnings)].map(value=>translate(value)).join(' '));
}

function jsonMeasurement(parsed,document){
  const pages=Array.isArray(document?.pages)?document.pages.filter(page=>Number.isSafeInteger(page)&&page>0):[];
  const source=document?'VGHKS-bot':parsed.source||'Biometry-Clip';
  const label=typeof document?.label==='string'?document.label.trim().slice(0,150):'';
  return {
    label:label||(document?'VGHKS-bot PDF':source+' JSON'),
    source:pages.length?`VGHKS-bot · p.${[...new Set(pages)].sort((a,b)=>a-b).join(',')}`:source,
    measuredAt:parsed.measurementDate?`${parsed.measurementDate}T00:00:00.000Z`:'',
    data:parsed.data,
  };
}

async function importJsonText(content,{token=editor.token,guard=editor.guard,kind}={}){
  if(token!==editor.token||guard!==editor.guard)throw new Error('個案已變更，已取消這次匯入。');
  if(content.length>JSON_IMPORT_LIMIT||new Blob([content]).size>JSON_IMPORT_LIMIT)throw new Error('JSON 檔案上限為 10 MB。');
  let value;try{value=JSON.parse(content.replace(/^\uFEFF/,''));}catch{throw new Error('JSON 無法解析，未匯入。');}
  const lenses=value?.format==='biometry-lens-catalog';
  if(kind==='lenses'&&!lenses)throw new Error('請選擇晶體對照 JSON。');
  if(lenses&&kind&&kind!=='lenses')throw new Error('請至設定匯入晶體對照。');
  if(lenses){
    const catalog=parseLensCatalogDocument(value);await platform.saveLensCatalog(catalog);lensCatalog=await platform.loadLensCatalog();closeDialog();toast(`已匯入 ${catalog.sources.length} 站晶體選項、${catalog.entries.length} 筆精確對照。`);return;
  }
  const parsed=parseInterchange(value);
  if(kind==='library'&&parsed.kind!=='library')throw new Error('請選擇病人資料庫備份。');
  if(kind==='measurement'&&parsed.kind==='library')throw new Error('請至管理的已保存頁匯入備份。');
  if(parsed.kind==='library'){
    const result=await platform.importPatients(parsed.data.patients,library.revision);acceptLibrary(result.library);
    if(token===editor.token&&guard===editor.guard){closeDialog();resetManagement('saved');navigate('patients');}
    toast(`已新增 ${result.imported.length} 位病人的測量，原有紀錄保留。`);
  }else if(parsed.kind==='parser-batch')showParserBatchPicker(parsed.documents,{token,guard});
  else{
    const document=isVghksParserBatch(value)?value.documents[0]:null;
    await stageMeasurements([jsonMeasurement(parsed,document)],{token,guard},parsed.warnings);
  }
}
function showParserBatchPicker(documents,{token,guard}){
  const available=documents.filter(item=>item.parsed);
  const {patients,revision}=library;
  showDialog('選擇要匯入的報告',parserBatchMarkup(documents,patients));
  const dialog=document.querySelector('#review-dialog');
  const checkboxes=[...dialog.querySelectorAll('[data-parser-batch-index]')];
  if(!checkboxes.length){dialog.querySelector('[data-close]')?.focus();return;}
  const target=dialog.querySelector('#parser-batch-patient');
  const newPatientFields=dialog.querySelector('#parser-batch-new-patient');
  const newId=dialog.querySelector('#parser-batch-patient-id');
  const newName=dialog.querySelector('#parser-batch-patient-name');
  const identityNote=dialog.querySelector('#parser-batch-identity-note');
  const review=dialog.querySelector('#review-parser-document');
  const save=dialog.querySelector('#save-parser-batch');
  const controls=[...checkboxes,target,newId,newName];
  let saving=false;
  function selection(){
    const records=available.filter((_,index)=>checkboxes[index].checked);
    const ids=records.map(item=>item.parsed.data.patient.patientId.trim());
    const knownIds=[...new Set(ids.filter(Boolean))];
    const suggestedId=knownIds.length===1?knownIds[0]:'';
    return {records,ids,suggestedId};
  }
  function updateActions(){
    const {records,ids,suggestedId}=selection();
    const creating=target.value==='new';
    newPatientFields.hidden=!creating;
    identityNote.hidden=!ids.includes('');
    newId.placeholder=suggestedId;
    review.disabled=saving||!records.length;
    save.disabled=saving||!records.length||!target.value||(creating&&!newId.value.trim()&&!newName.value.trim()&&!suggestedId);
    for(const control of controls)control.disabled=saving;
  }
  for(const checkbox of checkboxes)checkbox.onchange=updateActions;
  target.onchange=updateActions;
  newId.oninput=newName.oninput=updateActions;
  review.onclick=async()=>{
    if(saving||review.disabled)return;
    if(token!==editor.token||guard!==editor.guard)return toast('個案已變更，已取消這次匯入。',true);
    const {records}=selection();
    saving=true;updateActions();
    try{
      await stageMeasurements(records.map(item=>jsonMeasurement(item.parsed,item)),{token,guard},records.flatMap(item=>item.parsed.warnings||[]));
    }catch(error){toast(error.message,true);}
    finally{saving=false;updateActions();}
  };
  save.onclick=async()=>{
    if(saving||save.disabled)return;
    if(token!==editor.token||guard!==editor.guard)return toast('個案已變更，已取消這次匯入。',true);
    const {records,suggestedId}=selection();
    const measurements=records.map(item=>jsonMeasurement(item.parsed,item));
    const destination=target.value==='new'
      ? {patient:{patientId:newId.value.trim()||suggestedId,name:newName.value.trim()}}
      : {patientId:patients[Number(target.value)].id};
    saving=true;
    updateActions();
    try{
      const result=await platform.importMeasurements({...destination,measurements,expectedLibraryRevision:revision});
      acceptLibrary(result.library);
      if(dialog.open&&dialog.contains(save)&&token===editor.token&&guard===editor.guard){
        closeDialog();
        resetManagement('saved');navigate('patients',true);
        for(const record of app.querySelectorAll('.patient-record')){
          if(record.querySelector('[data-activate-patient]')?.dataset.activatePatient===result.patientId)record.open=true;
        }
      }
      toast(`已保存 ${result.importedCount} 筆測量，略過 ${result.skippedDuplicateCount} 筆重複紀錄。`);
    }catch(error){
      toast(error.message,true);
    }finally{
      saving=false;
      updateActions();
    }
  };
  checkboxes[0].focus();
}
function showPasteDialog(){
  const token=editor.token,guard=editor.guard;
  showDialog('貼上資料',`<p id="paste-help" class="small-note">截圖會開始辨識，JSON 可修改後再匯入。</p>
    <textarea id="paste-content" rows="5" aria-label="截圖或 JSON" aria-describedby="paste-help"
      placeholder="在此按 Ctrl+V" autocomplete="off" spellcheck="false" autocapitalize="off"></textarea>
    <div class="dialog-actions"><button type="button" class="button" data-close>取消</button>
      <button type="button" class="button primary" id="import-pasted-data" disabled>${icon('import',14)}匯入</button></div>`);
  const input=document.querySelector('#paste-content'),button=document.querySelector('#import-pasted-data');
  input.oninput=()=>{button.disabled=!input.value.trim();};
  // Ordinary text stays editable. Consume images only inside this paste surface.
  input.onpaste=event=>{
    if(event.defaultPrevented||input.readOnly)return;
    try{
      const images=imagesFromClipboard(event.clipboardData);
      if(!images.length)return;
      event.preventDefault();
      if(token!==editor.token||guard!==editor.guard)throw new Error('個案已變更，已取消這次匯入。');
      closeDialog();
      processFiles(images);
    }catch(error){toast(error.message,true);}
  };
  button.onclick=async()=>{
    button.disabled=true;input.readOnly=true;
    try{await importJsonText(input.value,{token,guard});}
    catch(error){button.disabled=false;input.readOnly=false;toast(error.message,true);}
  };
  input.focus();
}
function showDialog(title,body){
  releaseReview();releaseReview=()=>{};
  const dialog=document.querySelector('#review-dialog');
  dialog.classList.remove('import-review-dialog');
  dialog.innerHTML=`<div class="dialog-heading"><h2 id="dialog-title">${esc(title)}</h2><button class="icon-button" data-close aria-label="關閉">${icon('close')}</button></div>${body}`;
  dialog.querySelectorAll('[data-close]').forEach(b=>b.onclick=closeDialog);
  if(!dialog.open)dialog.showModal();
  dialog.onclose=()=>{releaseReview();releaseReview=()=>{};dialog.classList.remove('import-review-dialog');pendingFill=null;if(route==='results')resultHistory.scheduleRefresh();};localize(dialog);
}
function closeDialog(){releaseReview();releaseReview=()=>{};const el=document.querySelector('#review-dialog');if(el?.open)el.close();pendingFill=null;}
function downloadJson(document,filename){const url=URL.createObjectURL(new Blob([JSON.stringify(document,null,2)],{type:'application/json'}));const link=window.document.createElement('a');link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function readOptions(){return {eye:transferScope,includeIdentifiers,includeConstants,includeLens,eyeConfirmed:scopeExplicit,cylinderConvention:settings.cylinderConvention||'minus',identityFallbacks:settings.identityFallbacks!==false,transferDefaults:transferSettings(settings)};}
async function applyImportedCase(candidate,source){
  const clean=cleanCase(candidate),{patch,rows}=patchFromCase(clean);
  if(!rows.length)throw new Error('沒有可帶入的數值，請檢查來源或手動輸入。');
  const next=mergeCandidates(editor.data,clean,rows),errors=validateCase(next);
  if(errors.length)throw new Error(errors[0]);
  editor.edit(reconcileLensPatch(editor.data,patch));await editor.flush();draftSource=source;navigate('data');toast(`已複製 ${rows.length} 項，可直接切到另一網站貼上。`);return rows.length;
}
async function readSite(){
  if(busy)return;
  const token=editor.token,guard=editor.guard,tabId=targetId;
  if(!tabId)throw new Error('請先開啟或選擇計算網站分頁。');
  busy=true;render();
  try{
    await editor.flush();await refreshTabs();
    if(guard!==editor.guard||tabId!==targetId)throw new Error('工作副本或目標已變更，請重新複製。');
    const detected=await platform.inspectTab(tabId,editor.data,{eye:editor.eye},'inspect');
    if(token!==editor.token||guard!==editor.guard)throw new Error('工作副本已變更，請重新複製。');
    inventory=detected;syncTransferScope();
    if(detected.eyeMode!=='both'&&!detected.detectedEye&&!scopeExplicit)throw new Error('原站尚未選眼別。請先在面板選 OD 或 OS，再複製；不會切換原站以免清除資料。');
    const scope=transferScope,result=await platform.inspectTab(tabId,editor.data,readOptions(),'read');
    if(token!==editor.token||guard!==editor.guard||tabId!==targetId)throw new Error('工作副本或目標已變更，請重新複製。');
    lensInventory=result.lensInventory||null;lensInventoryTab=lensInventory?tabId:'';
    const candidate=caseFromReadRows(result.rows,scope,{profile:result.profile});
    if(editor.data.patient.patientId.trim()&&candidate.patient.patientId.trim()&&candidate.patient.patientId.trim()!==editor.data.patient.patientId.trim())
      throw new Error('網站與工作副本的病人 ID 不一致，請先切換或建立空白個案。');
    for(const eye of scope==='OU'?['OD','OS']:[scope]){
      const sources=(lensInventory?.snapshots||[]).filter(item=>item.role==='primary'&&item.selected&&(!item.eye||item.eye===eye));
      if(sources.length===1)try{Object.assign(candidate.eyes[eye],lensPatchFromSource(sources[0],eye,lensCatalog).eyes[eye]);}catch{/* Leave uncertain lens identities for the explicit source picker. */}
    }

    const copied=await applyImportedCase(candidate,`${result.profile.name} 網站複製`);
    if((result.lensInventory?.snapshots?.length||result.lensSnapshot?.status==='read')&&platform.collectLensSnapshot)try{await platform.collectLensSnapshot(result.lensInventory||result.lensSnapshot);if(platform.loadLensCatalog)lensCatalog=await platform.loadLensCatalog();}catch{toast('網站數據已複製；晶體目錄未能保存，可再從設定收集。',true);}
    const notices=[...new Set((result.warnings||[]).filter(value=>typeof value==='string'&&value))];
    if(notices.length)toast(`已複製 ${copied} 項。${notices.join(' ')}`);
  }finally{busy=false;render();}
}
function reviewCandidates(candidate,source,text='',warnings=[],context={}){
  const clean=cleanCase({patient:candidate.patient||{},eyes:candidate.eyes||{OD:{},OS:{}},...(candidate.report?{report:candidate.report}:{})});
  const rows=[],token=editor.token,guard=editor.guard;
  for(const key of PATIENT_FIELDS)if(clean.patient[key]!=='')rows.push({eye:'patient',key,value:clean.patient[key]});
  for(const eye of ['OD','OS'])for(const key of EYE_FIELDS)if(clean.eyes[eye][key]!=null&&clean.eyes[eye][key]!=='')rows.push({eye,key,value:clean.eyes[eye][key]});
  const sources=reviewSources(context.files,context.selection);
  for(const [index,row]of rows.entries()){
    row.index=index;row.confidence=candidate.fieldConfidence?.[`${row.eye}.${row.key}`];
    const evidence=(candidate.evidence||[]).filter(item=>item.eye===row.eye&&item.key===row.key&&item.fileIndex!=null);
    const chosen=evidence.find(item=>item.confidence===row.confidence)||evidence[0];
    if(chosen)row.source={fileIndex:chosen.fileIndex,pageNumber:chosen.pageNumber};
  }
  const messages=[...new Set([...warnings,...(candidate.warnings||[])])];
  showDialog('核對並儲存',reviewMarkup({rows,messages,source,text,sources,report:clean.report,sourceExpanded:!window.matchMedia?.('(max-width:650px)')?.matches}));
  const dialog=document.querySelector('#review-dialog');dialog.classList.add('import-review-dialog');
  const duration=dialog.querySelector('#review-duration');if(duration&&Number.isFinite(context.elapsedMs))duration.textContent=`耗時 ${formatElapsed(context.elapsedMs)}`;
  releaseReview=bindReviewPreview(dialog,{sources,rows,loadSource:(item,{signal})=>loadReviewSource(item,{inspectPdf:context.inspectPdf,signal})});
  localize(dialog);
  document.querySelector('#reparse-ocr')?.addEventListener('click',async()=>{const {parseBiometry}=await import('./ocr/index.js');const value=document.querySelector('#review-raw-text').value;reviewCandidates(parseBiometry(value),'原文重新解析',value,[],context);});
  document.querySelector('#apply-candidates').onclick=async event=>{
    if(token!==editor.token || guard!==editor.guard)return toast('共用資料已變更，請關閉後重新核對。',true);
    const selections=[...document.querySelectorAll('[data-candidate]:checked')].map(el=>rows[Number(el.dataset.candidate)]);
    rows.forEach((r,i)=>{const value=document.querySelector(`[data-candidate-value="${i}"]`).value;if(r.eye==='patient')clean.patient[r.key]=value;else clean.eyes[r.eye][r.key]=['toric','keratoconus'].includes(r.key)?value==='true':value;});
    const next=mergeCandidates(emptyCase(),clean,selections),errors=validateCase(next);
    if(errors.length)return toast(errors[0],true);
    if(clean.report)next.report=clean.report;
    const button=event.currentTarget;button.disabled=true;
    try{
      await stageMeasurements([{label:translate(source),source:'PDF / OCR',measuredAt:'',data:next}],{token,guard});
    }catch(error){toast(error.message,true);button.disabled=false;}
  };
}
async function previewFill(){
  if(busy)return;
  // Capture what the user saw before any asynchronous storage or tab lookup.
  const token=editor.token,guard=editor.guard,tabId=targetId,data=editor.data,options=readOptions(),watchOnPaste=autoCapture;
  if(!tabId)throw new Error('請先開啟或選擇計算網站分頁。');
  const errors=validateCase(data);if(errors.length)throw new Error(errors[0]);
  const source=data.report?.patient_id,reportedId=source?.value??source?.candidate_value;
  if(typeof reportedId==='string'&&reportedId.trim()&&data.patient.patientId.trim()&&reportedId.trim()!==data.patient.patientId.trim())
    throw new Error('所選病人與報告的病人 ID 不一致。');
  const eyes=options.eye==='OU'?['OD','OS']:[options.eye];
  if(!eyes.some(eye=>measureCount(eye)))throw new Error('所選眼別沒有測量值，請核對病人與眼別。');
  busy=true;render();
  try{
    await editor.flush();await refreshTabs();syncTransferScope();
    if(token!==editor.token||guard!==editor.guard||tabId!==targetId||options.eye!==transferScope)
      throw new Error('資料或目標已變更，請重新貼上。');
    const opts={...options,caseToken:token,revision:editor.revision,autoCapture:watchOnPaste};
    let result;
    if(platform.quickFillTab)result=await platform.quickFillTab(tabId,data,opts);
    else{
      const effective=applyTransferDefaults(data,opts.transferDefaults,currentTab()?.site);
      const plan=await platform.inspectTab(tabId,effective,opts,'preview'),ready=plan.rows.filter(row=>row.status==='ready');
      if(token!==editor.token||guard!==editor.guard||tabId!==targetId)throw new Error('資料或目標已變更，請重新貼上。');
      if(!ready.length)throw new Error('尚無可貼入欄位；請確認原站已開啟表單及所需模式。');
      result=await platform.inspectTab(tabId,effective,{...opts,expected:ready,expectedSiteId:plan.siteId,expectedUrl:plan.tabUrl,expectedFrameUrl:plan.url},'apply',plan.frameId);
    }
    const count=result.rows.filter(row=>row.status==='filled').length,skipped=result.rows.filter(row=>!['filled','skipped'].includes(row.status)).length;
    const lensResult=result.lensPreparation;
    if(lensResult&&lensResult.status!=='skipped'){
      const applied=(lensResult.plans||[]).filter(item=>item.status==='ready'),geometry=applied.some(item=>(item.precision||item.kind)==='geometry');
      const labels=[...new Set(applied.map(item=>`${item.label||item.value}${(item.precision||item.kind)==='model'?'（型號）':(item.precision||item.kind)==='geometry'?'（幾何）':'（系列／群組）'}`))];
      lastLensFeedback={tabId,token,status:lensResult.status,geometry,text:lensResult.status==='applied'?`晶體已選：${labels.join('、')||'已讀回核對'}。${geometry?'只套用幾何設定；請核對目的站 A constant。':''}`:`晶體未完整套用。${(lensResult.warnings||[])[0]||'請在原站核對品項；量測資料仍依對應貼入。'}`};
    }
    const lensNote=result.lensPreparation?.status==='applied'?` 已套用 ${(result.lensPreparation.controls||[]).filter(item=>['applied','already-selected'].includes(item.status)).length} 個晶體控制。`:'';
    const preference=result.displayPreference,displayNote=preference?.status==='manual'?' 柱鏡顯示尚未套用，請在原站確認。':['applied','already-selected'].includes(preference?.status)?` 柱鏡顯示 ${preference.value==='minus'?'−ve':'+ve'}。`:'';
    const notices=[...new Set((result.warnings||[]).filter(value=>typeof value==='string'&&value&&value!==preference?.reason))];
    const feedback=`已貼上 ${count} 項${skipped?`，${skipped} 項未對應。`:'。'}${displayNote}${lensNote}${notices.slice(0,2).join(' ')}`;
    const capture=result.captureStarted===true?'已啟用結果擷取。':result.captureStarted===false?'未能啟動擷取，請至結果頁手動擷取。':'';
    toast([feedback,capture].filter(Boolean).map(s=>translate(s)).join(' '),result.captureStarted===false);
  }finally{busy=false;render();}
}
async function cloudConsent(){
  if(settings.ocrProvider==='local')return true;
  return new Promise(resolve=>{
    const destination=settings.ocrProvider==='gemini'?'Google Gemini API':paddleApiEndpoint(settings);
    showDialog('確認雲端辨識',`<p>本次報告影像／PDF 頁面將傳送至 <strong>${esc(destination)}</strong> 辨識，內容可能包含病人資料。</p><div class="dialog-actions"><button class="button" id="cloud-cancel">取消</button><button class="button primary" id="cloud-confirm">同意本次傳送</button></div>`);
    let done=false;const finish=value=>{if(done)return;done=true;closeDialog();resolve(value);};
    const dialog=document.querySelector('#review-dialog');dialog.addEventListener('cancel',()=>finish(false),{once:true});dialog.addEventListener('close',()=>finish(false),{once:true});
    document.querySelector('#cloud-cancel').onclick=()=>finish(false);document.querySelector('#cloud-confirm').onclick=()=>finish(true);
  });
}
async function processFiles(files){
  if(busy||!files.length)return;
  const token=editor.token;let result;const reviewContext={files:Array.from(files)};
  toastUntil=0;
  ocrAbort=new AbortController();const controller=ocrAbort;busy=true;progress='正在讀取報告…';importProgress.start(progress);render();
  app.querySelector('.panel-scroll').scrollTop=0;
  const reportProgress=message=>importProgress.update(message);
  try{
    if(files.some(file=>file.size>20*1024*1024))throw new Error('單檔上限為 20 MB。');
    const ocr=await import('./ocr/index.js');
    const selection=await choosePdfPages(files,{inspectPdf:ocr.inspectPdf,showDialog,closeDialog,document,signal:controller.signal,onProgress:reportProgress});
    if(!selection||controller.signal.aborted||token!==editor.token)return;
    Object.assign(reviewContext,{selection,inspectPdf:ocr.inspectPdf});importProgress.start('辨識中…');
    let cloudApproved=false;
    const beforeCloudRequest=async()=>{if(controller.signal.aborted||token!==editor.token)return false;if(!cloudApproved){importProgress.pause();try{cloudApproved=await cloudConsent();}finally{importProgress.resume();}}return cloudApproved&&!controller.signal.aborted&&token===editor.token;};
    result=await ocr.recognizeFiles(files,settings,reportProgress,{...selection,signal:controller.signal,beforeCloudRequest});
  }catch(error){if(!controller.signal.aborted&&error.name!=='AbortError')toast(error.message,true);}
  finally{importProgress.finish();reviewContext.elapsedMs=importProgress.state.elapsedMs;busy=false;progress='';if(ocrAbort===controller)ocrAbort=null;render();}
  if(result&&token===editor.token&&!controller.signal.aborted)reviewCandidates(result.candidates,'辨識結果',result.text,result.warnings,reviewContext);
}
async function init(){
  try{
    applyLanguage(await Promise.resolve(platform.loadLanguage?.()).catch(()=> 'en') ?? 'en');stopLocalization=observeLocalization(app);unsubscribeLanguage=platform.subscribeLanguage?.(applyLanguage)||(()=>{});draftSource=translate(draftSource);const loaded=await editor.init();settings={...platform.defaultSettings,...loaded.settings,...transferSettings(loaded.settings)};
    platform.subscribeLibrary(next=>{
      acceptLibrary(next);
      if(!initialized||document.querySelector('#review-dialog')?.open)return;
      if(route==='results'&&resultHistory.isHistory()){
        resultHistory.scheduleRefresh();
        refreshActivePatient();
        refreshRecordPicker();
        return;
      }
      if(app.querySelector('#record-search'))refreshRecordPicker();
      else if(!document.activeElement?.matches('input,textarea,select'))render();
    });
    const initialImports=imports;
    syncCapture(await platform.captureEnabled?.());
    unsubscribeCapture=platform.subscribeCapture?.(syncCapture)||(()=>{});
    if(floating)unsubscribeSettings=platform.subscribePanelSettings?.(hostTabId,query.get('panelToken'),()=>{
      if(initialized&&!busy&&!document.querySelector('#review-dialog')?.open)navigate(route==='settings'?'data':'settings');
    })||(()=>{});
    unsubscribeImports=platform.subscribeImports?.(acceptImports)||(()=>{});
    const [existing,staged]=await Promise.all([platform.loadLibrary(),platform.loadImports?.()]);
    acceptLibrary(existing);
    if(staged&&imports===initialImports)acceptImports(staged);
    draftSource=currentImport()?.source||selectedRecord(library,editor.selection).measurement?.source||draftSource;
    transferScope=editor.eye;if(platform.loadLensCatalog)lensCatalog=await platform.loadLensCatalog();
    await refreshTabs();if(hostTabId!=null&&!currentTab())route='results';initialized=true;render();if(route==='results')resultHistory.refresh();window.dispatchEvent(new Event('biometry:panel-ready'));platform.reportPanelStatus?.('ready')?.catch(()=>{});await refreshInventory(true);
    platform.subscribeTabs(()=>{clearTimeout(refreshTimer);refreshTimer=setTimeout(async()=>{try{await refreshTabs();if(route==='results'){resultHistory.scheduleRefresh();return;}await refreshInventory();const hasFocus=app.contains(document.activeElement)&&document.activeElement.matches('input,textarea,select');if(!hasFocus&&!document.querySelector('#review-dialog')?.open)render();}catch(error){toast(error.message,true);}},150);});
    setInterval(()=>{if(!document.hidden&&!document.querySelector('#review-dialog')?.open)refreshInventory().catch(()=>{});},1800);
  }
  catch(error){app.innerHTML=`<div class="startup-error"><h1>無法開啟共用資料</h1><p>${esc(error.message)}</p><button class="button" id="retry">重新載入</button></div>`;localize(app);document.querySelector('#retry').onclick=()=>location.reload();window.dispatchEvent(new Event('biometry:panel-failed'));platform.reportPanelStatus?.('error')?.catch(()=>{});}
}
const unbindImagePaste=bindImagePaste(document,{
  isEnabled:()=>initialized&&route==='data'&&!busy&&(!floating||window.innerHeight>90),
  onImages:files=>processFiles(files),
  onJson:text=>importJsonText(text,{kind:'measurement'}),
  onError:error=>toast(error.message||'無法貼上圖片，請改用上傳。',true),
});
app.addEventListener('click',event=>{resultHistory.handleClick(event);});
app.addEventListener('change',event=>resultHistory.handleChange(event));
window.addEventListener('pagehide',()=>{resultHistory.dispose();releaseReview();importProgress.finish();stopLocalization();unsubscribeLanguage();unsubscribeCapture();unsubscribeSettings();unsubscribeImports();unbindImagePaste();ocrAbort?.abort();editor.flushOnExit().catch(()=>{});});
window.addEventListener('blur',()=>{if(initialized)editor.flush().catch(()=>{});});
document.addEventListener('visibilitychange',()=>{if(document.hidden)editor.flush().catch(()=>{});else if(initialized)refreshTabs().then(()=>refreshInventory()).catch(()=>{});});
init();
