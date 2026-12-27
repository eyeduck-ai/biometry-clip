import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {createSessionStore,SESSION_KEY,IMPORTS_KEY} from '../src/session-store.js';
import {createLibraryStore,createLibraryService} from '../src/library-store.js';
import {siteBridge} from '../src/bridge.js';
import {SITES} from '../src/sites.js';
import {emptyCase,NUMERIC_FIELDS} from '../src/model.js';
import {exportCaseDocument,exportLibraryDocument} from '../src/interchange.js';

const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
async function until(predicate,description){for(let i=0;i<100;i++){if(await predicate())return;await new Promise(resolve=>setTimeout(resolve,0));}throw new Error(`Timed out: ${description}`);}

async function fixture(t,{ocr,lensCatalog,view='floating'}={}){
  const profile=SITES.find(site=>site.id==='barrett-universal'),tabId=73;
  const form=['OD','OS'].map(eye=>{const suffix=eye==='OD'?'':'0';return Object.entries({Axlength:eye==='OD'?'23.45':'24.10',OpticalACD:eye==='OD'?'3.20':'3.40',LensThickness:'',MeasuredK1:eye==='OD'?'43.20':'42.80',MeasuredK2:eye==='OD'?'44.10':'43.90',WTW:'',Refraction:eye==='OD'?'0':'-0.50'}).map(([id,value])=>`<input id="MainContent_${id}${suffix}" value="${value}">`).join('');}).join('');
  const target=new JSDOM(`<main>${form}<input id="MainContent_Aconstant" value="119.2"><input id="MainContent_LensFactor" value=""></main>`,{url:profile.url});
  target.window.HTMLElement.prototype.getClientRects=function(){return this.hidden||this.style.display==='none'||this.closest('[hidden]')?[]:[{x:0,y:0,width:80,height:24}];};
  const dom=new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>',{url:`http://127.0.0.1/index.html?view=${view}&tabId=73`});
  const keys=['window','document','location','Event','HTMLInputElement','HTMLSelectElement','HTMLTextAreaElement','FormData','getComputedStyle','setTimeout','setInterval','__appTransferPlatform','__appTransferOcr'];
  const saved=new Map(keys.map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])),nativeTimeout=setTimeout,timers=new Set();
  for(const key of keys.filter(key=>!['setTimeout','setInterval','__appTransferPlatform','__appTransferOcr'].includes(key)))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value:key==='getComputedStyle'?dom.window.getComputedStyle.bind(dom.window):dom.window[key]});
  globalThis.setTimeout=(callback,delay,...args)=>{const timer=nativeTimeout(callback,delay,...args);timers.add(timer);return timer;};globalThis.setInterval=()=>0;
  let dialogs=0;
  dom.window.HTMLDialogElement.prototype.showModal=function(){dialogs++;this.setAttribute('open','');};
  dom.window.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');this.dispatchEvent(new dom.window.Event('close'));};
  t.after(()=>{for(const timer of timers)clearTimeout(timer);for(const [key,descriptor]of saved)descriptor?Object.defineProperty(globalThis,key,descriptor):delete globalThis[key];dom.window.close();target.window.close();});
  const transient={},local={},listeners=new Set(),importListeners=new Set(),calls=[];
  const session=createSessionStore({get:async()=>structuredClone(transient),set:async values=>{
    Object.assign(transient,structuredClone(values));
    if(values[SESSION_KEY])for(const listener of listeners)listener(structuredClone(values[SESSION_KEY]));
    if(values[IMPORTS_KEY])for(const listener of importListeners)listener(structuredClone(values[IMPORTS_KEY]));
  }});
  const service=createLibraryService(createLibraryStore({get:async()=>structuredClone(local),set:async values=>Object.assign(local,structuredClone(values))}),session);
  const empty=await session.read();await session.patch({patient:{patientId:'SYNTHETIC-WORKING'},eyes:{OD:{al:'21.00',acd:'3.00',lt:'4.10',cct:'520',wtw:'11.50',target:'-1.00',aConstant:'118.7'},OS:{al:'22.00',acd:'3.10',lt:'4.20',cct:'530',wtw:'11.60',target:'-2.00',aConstant:'118.7'}}},empty.caseToken);
  let heldRead;
  function bridge(action,data,options){
    // The target owns a real synthetic DOM. Chrome transport is replaced; the
    // production bridge runs synchronously with the target's native setters.
    const context=['window','document','location','Event','HTMLInputElement','HTMLSelectElement','HTMLTextAreaElement','getComputedStyle'];
    const before=new Map(context.map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
    try{
      for(const key of context)Object.defineProperty(globalThis,key,{configurable:true,writable:true,value:key==='getComputedStyle'?target.window.getComputedStyle.bind(target.window):target.window[key]});
      const result=siteBridge(action,profile,data,options);assert.equal(result.error,undefined);
      return {...result,tabId,frameId:0,tabUrl:profile.url,profile};
    }finally{for(const [key,descriptor]of before)descriptor?Object.defineProperty(globalThis,key,descriptor):delete globalThis[key];}
  }
  const api={
    loadLanguage:async()=>'zh-TW',
    requestCloudPermission:async()=>{},saveSettings:async settings=>{calls.push({type:'save-settings',settings:structuredClone(settings)});},
    isExtension:false,defaultSettings:{ocrProvider:'local',localModel:'tiny'},getFloatingTabId:()=>tabId,
    showFloating:async id=>{assert.equal(id,tabId);calls.push({type:'expand-panel'});},
    siteTabs:async()=>[{id:tabId,site:profile,url:profile.url,title:'SYNTHETIC bilateral form',active:true}],subscribeTabs:()=>()=>{},
    subscribeCase:listener=>{listeners.add(listener);return()=>listeners.delete(listener);},loadData:async()=>({...await session.read(),settings:{ocrProvider:'local',localModel:'tiny'}}),
    subscribeImports:listener=>{importListeners.add(listener);return()=>importListeners.delete(listener);},
    loadImports:session.loadImports,stageImports:session.stageImports,selectImport:session.selectImport,removeImports:session.removeImports,
    patchCase:(patch,token,revision)=>{calls.push({type:'patch',patch:structuredClone(patch)});return session.patch(patch,token,'app-transfer-test',revision);},clearCase:token=>session.clear(token),
    subscribeLibrary:()=>()=>{},loadLibrary:()=>service.read(),createPatient:(...args)=>service.createPatient(...args),saveMeasurement:options=>service.saveMeasurement(options),
    activatePatient:(...args)=>service.activatePatient(...args),selectMeasurement:(...args)=>service.selectMeasurement(...args),
    importPatients:async(...args)=>{calls.push({type:'import-patients'});return service.importPatients(...args);},
    importMeasurements:async options=>{calls.push({type:'import-measurements',options:structuredClone(options)});return service.importMeasurements(options);},
    inspectTab:async(id,data,options,action)=>{assert.equal(Number(id),tabId);calls.push({type:action,options:structuredClone(options)});const result=bridge(action,data,options);if(action==='read'&&heldRead){heldRead.started.resolve();await heldRead.release.promise;}return result;},
    quickFillTab:async(id,data,options)=>{
      assert.equal(Number(id),tabId);calls.push({type:'quick-fill',data:structuredClone(data),options:structuredClone(options)});
      const current=await session.read();assert.equal(options.caseToken,current.caseToken);assert.equal(options.revision,current.revision);
      const preview=bridge('preview',data,options),ready=preview.rows.filter(row=>row.status==='ready');
      return bridge('apply',data,{...options,expected:ready,expectedSiteId:profile.id,expectedUrl:profile.url,expectedFrameUrl:profile.url});
    },
  };
  if(lensCatalog){let savedCatalog=structuredClone(lensCatalog);api.loadLensCatalog=async()=>structuredClone(savedCatalog);api.saveLensCatalog=async next=>{savedCatalog=structuredClone(next);calls.push({type:'save-lens-catalog'});};}
  globalThis.__appTransferPlatform=api;globalThis.__appTransferOcr=ocr;
  const appUrl=new URL('../src/app.js',import.meta.url);
  const source=(await readFile(appUrl,'utf8')).replace(/^import '\.\/styles\.css';\r?\n/m,'').replace("import * as platform from './platform.js';",'const platform=globalThis.__appTransferPlatform;').replaceAll("const ocr=await import('./ocr/index.js');",'const ocr=globalThis.__appTransferOcr;').replace(/from '(\.\/[^']+)'/g,(_,path)=>`from '${new URL(path,appUrl).href}'`);
  await import(`data:text/javascript;base64,${Buffer.from(`${source}\n// ${crypto.randomUUID()}`).toString('base64')}`);
  await until(()=>dom.window.document.querySelector('#field-OD-al')?.value==='21.00','application initializes seeded draft');
  const find=selector=>{const element=dom.window.document.querySelector(selector);assert.ok(element,`Missing app element ${selector}`);return element;};
  return {dom,target,session,calls,find,readLibrary:()=>service.read(),click:selector=>find(selector).click(),get dialogs(){return dialogs;},holdRead(){heldRead={started:deferred(),release:deferred()};return heldRead;},targetValue:(field,eye='OD')=>target.window.document.querySelector(`#MainContent_${field}${eye==='OS'?'0':''}`).value,setTarget:(field,value,eye='OD')=>{target.window.document.querySelector(`#MainContent_${field}${eye==='OS'?'0':''}`).value=value;}};
}

function editValue(f,selector,value){
  const field=f.find(selector);
  field.focus();
  field.value=value;
  field.dispatchEvent(new f.dom.window.Event('input',{bubbles:true}));
  return field;
}

test('one click copies both real target eye groups, preserving zero and existing values where the source is blank',async t=>{
  const f=await fixture(t);assert.equal(f.find('[data-scope="OU"]').getAttribute('aria-pressed'),'true');
  f.click('.footer-buttons [data-action="read-site"]');
  await until(async()=>{const current=await f.session.read();return current.data.eyes.OD.al==='23.45'&&current.data.eyes.OS.al==='24.10'&&!f.find('.footer-buttons [data-action="read-site"]').disabled;},'both eye rows copied and persisted');
  const current=await f.session.read();assert.equal(current.data.eyes.OD.target,'0');assert.equal(current.data.eyes.OS.target,'-0.50');
  assert.equal(current.data.eyes.OD.lt,'4.10');assert.equal(current.data.eyes.OS.lt,'4.20');assert.equal(current.data.eyes.OD.wtw,'11.50');assert.equal(current.data.eyes.OS.wtw,'11.60');
  assert.equal(current.data.eyes.OD.cct,'520');assert.equal(current.data.eyes.OS.cct,'530');assert.equal(current.data.patient.patientId,'SYNTHETIC-WORKING');
  assert.equal(f.find('[data-kavg="OD"]').value,'43.65');
  assert.equal(f.find('[data-kavg="OS"]').value,'43.35');
  assert.deepEqual(f.calls.filter(call=>call.type==='read').map(call=>call.options.eye),['OU']);assert.equal(f.dialogs,0);assert.equal(f.find('#review-dialog').open,false);
});

test('one click pastes both eyes through quick fill with constants excluded and exact draft guards',async t=>{
  const f=await fixture(t);f.click('.footer-buttons [data-action="preview-fill"]');
  await until(()=>f.calls.some(call=>call.type==='quick-fill')&&!f.find('.footer-buttons [data-action="preview-fill"]').disabled,'direct paste completes');
  const call=f.calls.find(item=>item.type==='quick-fill');assert.equal(call.options.eye,'OU');assert.equal(call.options.includeConstants,false);assert.equal(call.options.includeIdentifiers,true);
  assert.equal(f.targetValue('Axlength','OD'),'21.00');assert.equal(f.targetValue('Axlength','OS'),'22.00');assert.equal(f.targetValue('Refraction','OD'),'-1.00');
  assert.equal(f.target.window.document.querySelector('#MainContent_Aconstant').value,'119.2');assert.equal(f.dialogs,0);assert.equal(f.find('#review-dialog').open,false);
});

test('edits to both columns reach the correct website eyes under an explicit OU transfer',async t=>{
  const f=await fixture(t);
  assert.equal(f.dom.window.document.querySelector('.eye-choices,[data-eye]'),null);
  assert.match(f.find('.transfer-scope').textContent,/網站眼別/);
  f.click('[data-scope="OD"]');
  assert.equal(f.find('.footer-buttons [data-action="preview-fill"]').textContent.trim(),'貼到網站 OD');
  assert.equal(f.find('#field-OD-al').required,true);
  assert.equal(f.find('#field-OS-al').required,false);
  f.click('[data-scope="OU"]');
  assert.equal(f.find('#field-OD-al').required,true);
  assert.equal(f.find('#field-OS-al').required,true);
  editValue(f,'#field-OD-al','21.35');
  const left=editValue(f,'#field-OS-al','22.75');
  assert.equal(f.dom.window.document.activeElement,left);
  assert.equal(f.find('[data-scope="OU"]').getAttribute('aria-pressed'),'true');
  assert.equal(f.find('.footer-buttons [data-action="preview-fill"]').textContent.trim(),'貼到網站 OD+OS');
  f.click('.footer-buttons [data-action="preview-fill"]');
  await until(()=>f.calls.some(call=>call.type==='quick-fill')&&!f.find('.footer-buttons [data-action="preview-fill"]').disabled,'both eyes pasted while editing OS');
  assert.equal(f.calls.find(call=>call.type==='quick-fill').options.eye,'OU');
  assert.equal(f.targetValue('Axlength','OD'),'21.35');
  assert.equal(f.targetValue('Axlength','OS'),'22.75');
});

test('editing OD with OS selected leaves the explicit website scope on OS',async t=>{
  const f=await fixture(t);
  f.click('[data-scope="OS"]');
  editValue(f,'#field-OD-al','25.17');
  assert.equal(f.find('[data-scope="OS"]').getAttribute('aria-pressed'),'true');
  assert.equal(f.find('#field-OD-al').required,false);
  assert.equal(f.find('#field-OS-al').required,true);
  f.click('.footer-buttons [data-action="preview-fill"]');
  await until(()=>f.calls.some(call=>call.type==='quick-fill')&&!f.find('.footer-buttons [data-action="preview-fill"]').disabled,'only OS pasted');
  const stored=(await f.session.read()).data.eyes;
  assert.equal(stored.OD.al,'25.17');
  assert.equal(stored.OS.al,'22.00');
  assert.equal(f.calls.find(call=>call.type==='quick-fill').options.eye,'OS');
  assert.equal(f.targetValue('Axlength','OD'),'23.45');
  assert.equal(f.targetValue('Axlength','OS'),'22.00');
});

test('an explicit OD choice copies and pastes only OD, leaving the other target and stored eye intact',async t=>{
  const f=await fixture(t);f.click('[data-scope="OD"]');f.click('.footer-buttons [data-action="read-site"]');
  await until(async()=>(await f.session.read()).data.eyes.OD.al==='23.45'&&!f.find('.footer-buttons [data-action="read-site"]').disabled,'OD copied');
  assert.equal((await f.session.read()).data.eyes.OS.al,'22.00');assert.equal(f.calls.find(call=>call.type==='read').options.eye,'OD');
  f.setTarget('Axlength','24.80','OS');f.setTarget('Axlength','20.50','OD');f.click('.footer-buttons [data-action="preview-fill"]');
  await until(()=>f.calls.some(call=>call.type==='quick-fill')&&!f.find('.footer-buttons [data-action="preview-fill"]').disabled,'OD pasted');
  assert.equal(f.calls.find(call=>call.type==='quick-fill').options.eye,'OD');assert.equal(f.targetValue('Axlength','OD'),'23.45');assert.equal(f.targetValue('Axlength','OS'),'24.80');assert.equal(f.dialogs,0);
});

test('a case switch while website read is in flight rejects the stale result without merging it into the new case',async t=>{
  const f=await fixture(t),held=f.holdRead();f.click('.footer-buttons [data-action="read-site"]');await held.started.promise;
  const previous=await f.session.read(),fresh=await f.session.clear(previous.caseToken);held.release.resolve();
  await until(()=>!f.find('.footer-buttons [data-action="read-site"]').disabled&&f.find('#toast').textContent.includes('變更'),'stale read rejected');
  const current=await f.session.read();assert.equal(current.caseToken,fresh.caseToken);assert.deepEqual(current.data.eyes,{OD:{},OS:{}});assert.equal(f.calls.filter(call=>call.type==='patch').length,0);assert.equal(f.dialogs,0);
});

const sampleImage=()=>new File([Uint8Array.of(137,80,78,71)],'SYNTHETIC.png',{type:'image/png'});
function pasteImage(f,target){
  const file=sampleImage();
  const event=new f.dom.window.Event('paste',{bubbles:true,cancelable:true});
  Object.defineProperty(event,'clipboardData',{value:{items:[{kind:'file',type:'image/png',getAsFile:()=>file}],files:[file]}});
  target.dispatchEvent(event);return event;
}

test('pasting a screenshot from the Data menu reaches the existing OCR and candidate-save flow once',async t=>{
  const calls=[],ocr={recognizeFiles:async(files,settings,progress,options)=>{calls.push({files,settings,options});return {candidates:{patient:{},eyes:{OD:{al:'24.05'},OS:{al:'24.25'}}},text:'SYNTHETIC OD OS',warnings:[]};}};
  const f=await fixture(t,{ocr});f.click('#tab-data');
  f.click('.file-options summary');f.click('[data-action="paste-data"]');
  assert.equal(f.find('.file-options').open,false);
  assert.equal(f.dom.window.document.activeElement,f.find('#paste-content'));
  const event=pasteImage(f,f.dom.window.document.activeElement);assert.equal(event.defaultPrevented,true);
  await until(()=>f.dom.window.document.querySelector('#apply-candidates')&&!f.dom.window.document.querySelector('#apply-candidates').disabled,'pasted image recognized and ready for review');
  assert.equal(calls.length,1);assert.equal(calls[0].files.length,1);assert.equal(calls[0].files[0].type,'image/png');assert.equal(calls[0].options.signal.aborted,false);
  assert.equal(f.dom.window.document.querySelector('#paste-content'),null);
  assert.ok(f.find('.review-source-panel'));assert.equal((await f.session.loadImports()).length,0);
  assert.equal(pasteImage(f,f.find('#dialog-title')).defaultPrevented,false);
  assert.equal(smartPaste(f,parserResult(),'#dialog-title'),false);
  assert.equal(calls.length,1);
  for(const box of f.dom.window.document.querySelectorAll('[data-candidate]'))assert.ok(box.checked);
  f.click('#apply-candidates');await until(async()=> (await f.session.read()).data.eyes.OS.al==='24.25','recognized screenshot saved');
  assert.equal((await f.session.read()).data.eyes.OD.al,'24.05');
  assert.equal((await f.session.read()).data.patient.patientId,'');
  assert.equal((await f.session.loadImports())[0].source,'PDF / OCR');
});

test('image paste leaves measurement fields and unrelated tabs untouched, and text report import is removed',async t=>{
  const calls=[],f=await fixture(t,{ocr:{recognizeFiles:async()=>{calls.push('unexpected');throw new Error('Must not OCR here');}}});
  for(const eye of ['OD','OS'])assert.equal(pasteImage(f,f.find(`#field-${eye}-al`)).defaultPrevented,false);
  f.click('#tab-data');assert.equal(f.dom.window.document.querySelector('#raw-text'),null);assert.equal(f.dom.window.document.querySelector('[data-action="parse-text"]'),null);assert.ok(f.find('.import-methods #data-files'));
  f.click('[data-route="sites"]');assert.equal(pasteImage(f,f.dom.window.document.body).defaultPrevented,false);
  await Promise.resolve();assert.deepEqual(calls,[]);assert.equal((await f.session.read()).data.eyes.OD.al,'21.00');
});


test('cylinder preference defaults to minus and a saved preserve preference reaches a normal quick fill',async t=>{
  const f=await fixture(t);f.click('[data-route="settings"]');
  const preference=f.find('select[name="cylinderConvention"]');assert.equal(preference.value,'minus');
  preference.value='preserve';f.find('#settings-form').dispatchEvent(new f.dom.window.Event('submit',{bubbles:true,cancelable:true}));
  await until(()=>f.calls.some(call=>call.type==='save-settings'),'preference saved');
  assert.equal(f.calls.find(call=>call.type==='save-settings').settings.cylinderConvention,'preserve');
  f.click('[data-route="data"]');f.click('.footer-buttons [data-action="preview-fill"]');
  await until(()=>f.calls.some(call=>call.type==='quick-fill'),'saved preference forwarded');
  assert.equal(f.calls.find(call=>call.type==='quick-fill').options.cylinderConvention,'preserve');
  assert.equal((await f.session.read()).data.eyes.OD.al,'21.00');
});


test('configurable Toric and biometer defaults reach a direct fill without an EVO unit setting',async t=>{
  const f=await fixture(t);f.click('[data-route="settings"]');
  assert.equal(f.dom.window.document.querySelector('[name="evoCctUnit"]'),null);
  assert.equal(f.find('[name="defaultSia"]').value,'0.05');assert.equal(f.find('[name="defaultIncisionAxisOD"]').value,'180');assert.equal(f.find('[name="defaultIncisionAxisOS"]').value,'0');assert.equal(f.find('[name="defaultBiometer"]').value,'IOLMaster 700');
  f.find('[name="defaultSia"]').value='0.12';f.find('[name="defaultIncisionAxisOS"]').value='25';f.find('[name="defaultBiometer"]').value='Argos';f.find('[name="identityFallbacks"]').value='false';
  f.find('#settings-form').dispatchEvent(new f.dom.window.Event('submit',{bubbles:true,cancelable:true}));await until(()=>f.calls.some(call=>call.type==='save-settings'),'defaults saved');
  f.click('[data-route="data"]');f.click('.footer-buttons [data-action="preview-fill"]');await until(()=>f.calls.some(call=>call.type==='quick-fill'),'defaults forwarded');
  const options=f.calls.find(call=>call.type==='quick-fill').options;
  assert.equal(options.transferDefaults.defaultSia,'0.12');assert.equal(options.transferDefaults.defaultIncisionAxisOS,'25');assert.equal(options.transferDefaults.defaultBiometer,'Argos');assert.equal(options.identityFallbacks,false);assert.equal(options.evoCctUnit,undefined);
  assert.equal((await f.session.read()).data.eyes.OD.biometer,undefined);
});


test('compact lens picker saves explicit eye and source context and forwards the lens opt-out in one paste',async t=>{
  const {DEFAULT_LENS_CATALOG}=await import('../src/lens-registry.js');
  const entry=DEFAULT_LENS_CATALOG.entries.find(item=>item.modelCode==='SN60WF'&&item.kind==='model');assert.ok(entry);
  const f=await fixture(t,{lensCatalog:{...DEFAULT_LENS_CATALOG,entries:[entry]}});
  const picker=f.find('#lens-picker-OD');picker.value=entry.id;picker.dispatchEvent(new f.dom.window.Event('change',{bubbles:true}));
  await until(async()=>(await f.session.read()).data.eyes.OD.iolCatalogId===entry.id,'lens choice is persisted');
  let stored=(await f.session.read()).data;assert.equal(stored.eyes.OD.iolSourceSite,'escrs');assert.equal(stored.eyes.OD.iolSourceControl,'OD.model');assert.equal(stored.eyes.OD.iolSourceManufacturer,'Alcon');assert.equal(stored.eyes.OD.iolSourceRole,'primary');assert.equal(stored.eyes.OS.iolCatalogId,undefined);assert.equal(stored.eyes.OD.al,'21.00');
  assert.equal(f.find('#transfer-lens').checked,true);f.find('#transfer-lens').checked=false;f.find('#transfer-lens').dispatchEvent(new f.dom.window.Event('change',{bubbles:true}));
  f.click('.footer-buttons [data-action="preview-fill"]');await until(()=>f.calls.some(call=>call.type==='quick-fill'),'paste reaches platform');assert.equal(f.calls.find(call=>call.type==='quick-fill').options.includeLens,false);assert.equal(f.dialogs,0);
  f.click('[data-action="clear-lens"][data-side="OD"]');await until(async()=>(await f.session.read()).data.eyes.OD.iolCatalogId==='','lens clear saved');stored=(await f.session.read()).data;assert.equal(stored.eyes.OD.iolSourceManufacturer,'');assert.equal(stored.eyes.OD.al,'21.00');
});

test('lens search keeps one focused input throughout IME composition and never edits measurements',async t=>{
  const {DEFAULT_LENS_CATALOG}=await import('../src/lens-registry.js');
  const entry=DEFAULT_LENS_CATALOG.entries.find(item=>item.modelCode==='SN60WF'&&item.kind==='model');
  const f=await fixture(t,{lensCatalog:{...DEFAULT_LENS_CATALOG,entries:[entry]}}),section=f.find('#lens-section'),field=f.find('#lens-search');
  section.open=true;field.focus();field.dispatchEvent(new f.dom.window.CompositionEvent('compositionstart',{bubbles:true,data:''}));
  for(const text of ['水','水晶體']){
    field.value=text;field.dispatchEvent(new f.dom.window.InputEvent('input',{bubbles:true,inputType:'insertCompositionText',isComposing:true,data:text}));
    assert.equal(f.find('#lens-search'),field);assert.equal(f.dom.window.document.activeElement,field);assert.equal(field.value,text);
  }
  field.dispatchEvent(new f.dom.window.CompositionEvent('compositionend',{bubbles:true,data:'水晶體'}));
  field.dispatchEvent(new f.dom.window.InputEvent('input',{bubbles:true,inputType:'insertText',data:'水晶體'}));
  assert.equal(f.find('#lens-search'),field);assert.equal(field.value,'水晶體');assert.equal(f.find('#lens-section').open,true);
  field.value='SN60WF';field.dispatchEvent(new f.dom.window.InputEvent('input',{bubbles:true,inputType:'insertText',data:'SN60WF'}));
  for(const side of ['OD','OS']){
    const picker=f.find(`#lens-picker-${side}`);
    assert.equal(picker.value,'');
    assert.ok([...picker.options].some(option=>option.value===entry.id));
  }
  assert.match(f.find('#lens-section summary').textContent,/尚未選擇/);
  assert.equal(f.calls.filter(call=>call.type==='patch').length,0);assert.equal((await f.session.read()).data.eyes.OD.al,'21.00');
});

test('selecting a lens immediately displays the saved choice and leaves its section expanded',async t=>{
  const {DEFAULT_LENS_CATALOG}=await import('../src/lens-registry.js');
  const entry=DEFAULT_LENS_CATALOG.entries.find(item=>item.modelCode==='SN60WF'&&item.kind==='model');
  const f=await fixture(t,{lensCatalog:{...DEFAULT_LENS_CATALOG,entries:[entry]}});
  f.find('#lens-section').open=true;
  const picker=f.find('#lens-picker-OS');picker.value=entry.id;picker.dispatchEvent(new f.dom.window.Event('change',{bubbles:true}));
  await until(()=>f.find('#lens-picker-OS').value===entry.id&&f.find('#lens-section summary').textContent.includes('SN60WF')&&f.find('#toast').textContent.includes('已選擇水晶體'),'selected lens is shown after save');
  assert.equal(f.find('#lens-section').open,true);
  assert.match(f.find('#lens-section summary').textContent,/OS/);
  f.click('#all-fields');
  assert.equal(f.find('#lens-section').open,true);
  assert.equal(f.find('#lens-picker-OS').value,entry.id);
  assert.equal(f.find('#lens-picker-OD').value,'');
  const {eyes}=(await f.session.read()).data;
  assert.equal(eyes.OS.iolCatalogId,entry.id);
  assert.equal(eyes.OS.iolSourceControl,'OS.model');
  assert.equal(eyes.OD.iolCatalogId,undefined);
});


test('standalone launcher opens a wider-workbench composition with contextual help and data as its first route',async t=>{
  const f=await fixture(t,{view:'launcher'});
  assert.equal(f.dom.window.document.body.classList.contains('embedded'),false);
  assert.equal(f.find('#tab-data').getAttribute('aria-selected'),'true');
  assert.match(f.find('.workbench-help').textContent,/輸入一次/);
  assert.deepEqual([...f.dom.window.document.querySelectorAll('.panel-tabs [role=tab]')].map(el=>el.dataset.route),['data','patients','results','sites']);
  assert.ok(f.find('.panel-brand #tab-settings'));
  assert.equal(f.find('#transfer-capture').checked,false);
  f.click('#tab-data');
  const methods=f.dom.window.document.querySelectorAll('.import-methods>.import-method');
  assert.deepEqual([...methods].map(method=>method.querySelector('input')?.id||method.dataset.action),['data-files','paste-data']);
  assert.match(f.find('.workbench-help').textContent,/結構化 JSON/);
  f.click('[data-route="settings"]');assert.equal(f.dom.window.document.querySelectorAll('fieldset.settings-section').length,2);
  assert.equal(f.find('[name="defaultSurgeonName"]').value,'OPH');
  f.find('[name="defaultSurgeonName"]').value='Dr Test';
  f.find('#settings-form').dispatchEvent(new f.dom.window.Event('submit',{bubbles:true,cancelable:true}));
  await until(()=>f.calls.some(call=>call.type==='save-settings'),'physician default saved');
  assert.equal(f.calls.find(call=>call.type==='save-settings').settings.defaultSurgeonName,'Dr Test');
  f.click('[data-route="data"]');f.click('.footer-buttons [data-action="preview-fill"]');
  await until(()=>f.calls.some(call=>call.type==='quick-fill'),'physician default reaches transfer');
  assert.equal(f.calls.find(call=>call.type==='quick-fill').options.transferDefaults.defaultSurgeonName,'Dr Test');
  assert.equal((await f.session.read()).data.patient.surgeonName,'');
});

test('formula search retains the composing input while filtering website results',async t=>{
  const f=await fixture(t);f.click('[data-route="sites"]');
  const input=f.find('#site-search');input.focus();
  input.dispatchEvent(new f.dom.window.CompositionEvent('compositionstart',{bubbles:true}));
  input.value='Barrett';input.dispatchEvent(new f.dom.window.InputEvent('input',{bubbles:true,isComposing:true}));
  assert.equal(f.find('#site-search'),input);assert.equal(f.dom.window.document.activeElement,input);
  assert.match(f.find('#site-results').textContent,/Barrett/);assert.doesNotMatch(f.find('#site-results').textContent,/TECNIS/);
  input.dispatchEvent(new f.dom.window.CompositionEvent('compositionend',{bubbles:true,data:'Barrett'}));
  assert.equal(input.value,'Barrett');assert.equal((await f.session.read()).data.eyes.OD.al,'21.00');
});

test('a lens saved by another panel updates the visible selector without replacing the search input',async t=>{
  const {DEFAULT_LENS_CATALOG}=await import('../src/lens-registry.js');
  const entry=DEFAULT_LENS_CATALOG.entries.find(e=>e.modelCode==='SN60WF'&&e.kind==='model');
  const f=await fixture(t,{lensCatalog:{...DEFAULT_LENS_CATALOG,entries:[entry]}}),input=f.find('#lens-search');
  const current=await f.session.read();await f.session.patch({eyes:{OD:{iolCatalogId:entry.id,iolSourceLabel:'AcrySof SN60WF'}}},current.caseToken,'another-panel');
  await until(()=>f.find('#lens-picker-OD').value===entry.id,'other-panel lens selection becomes visible');
  assert.equal(f.find('#lens-search'),input);assert.match(f.find('#lens-section summary').textContent,/SN60WF/);
  assert.equal(f.find('#lens-picker-OS').value,'');
  assert.equal(f.find('#field-OD-al').value,'21.00');
  assert.equal(f.find('#field-OS-al').value,'22.00');
});


test('visible JSON import refreshes the lens picker immediately without replacing biometry',async t=>{
  const {DEFAULT_LENS_CATALOG}=await import('../src/lens-registry.js'),{exportLensCatalogDocument}=await import('../src/lens-catalog.js');
  const entry=DEFAULT_LENS_CATALOG.entries.find(e=>e.modelCode==='SN60WF'&&e.kind==='model');
  const f=await fixture(t,{lensCatalog:{entries:[],sources:[]}});f.click('#tab-data');
  const document=exportLensCatalogDocument([],{entries:[entry]});
  uploadFiles(f,[new File([JSON.stringify(document)],'synthetic-lenses.json',{type:'application/json'})]);
  await until(()=>f.calls.some(c=>c.type==='save-lens-catalog')&&f.find('#toast').textContent.includes('已匯入'),'JSON lens catalog imported');
  f.click('[data-route="data"]');
  for(const side of ['OD','OS'])assert.ok([...f.find(`#lens-picker-${side}`).options].some(o=>o.value===entry.id));
  assert.equal((await f.session.read()).data.eyes.OD.al,'21.00');
});


test('clinical options follow measurements and preserve independent modes and summaries per eye',async t=>{
  const f=await fixture(t),d=f.dom.window.document;
  const options=()=>f.find('details.eye-options');
  const summary=side=>f.find(`.eye-options > summary .eye-mode-summary [data-side="${side}"]`).textContent;
  assert.ok(f.find('.core-fields').compareDocumentPosition(options())&4);
  assert.equal(options().querySelector('input,select'),null);
  assert.equal(options().open,false);
  for(const side of ['OD','OS'])assert.equal(f.find(`[data-lvc="none"][data-side="${side}"]`).getAttribute('aria-pressed'),'true');
  f.click('.eye-options > summary');
  for(const control of ['[data-mode="toric"]','[data-mode="keratoconus"]','[data-lvc="myopic"]']){
    f.click(control+'[data-side="OD"]');
    assert.equal(options().open,true,`Keep controls visible after choosing ${control}`);
    assert.equal(f.find(control+'[data-side="OD"]').getAttribute('aria-pressed'),'true');
    assert.equal(f.find(control+'[data-side="OS"]').getAttribute('aria-pressed'),'false');
  }
  assert.equal(d.activeElement,f.find('[data-lvc="myopic"][data-side="OD"]'));
  f.click('[data-lvc="rk"][data-side="OS"]');
  assert.equal(options().open,true);
  assert.equal(d.activeElement,f.find('[data-lvc="rk"][data-side="OS"]'));
  f.click('.eye-options > summary');
  assert.equal(options().open,false);
  assert.match(summary('OS'),/RK/);
  assert.doesNotMatch(summary('OS'),/Toric|KC|近視/);
  assert.doesNotMatch(summary('OD'),/RK/);
  for(const label of ['Toric','KC','近視'])assert.ok(summary('OD').includes(label),label);
  assert.equal(f.find('[data-lvc="myopic"][data-side="OD"]').getAttribute('aria-pressed'),'true');
  assert.equal(f.find('[data-scope="OU"]').getAttribute('aria-pressed'),'true');
  f.click('.footer-buttons [data-action="preview-fill"]');
  await until(()=>f.calls.some(c=>c.type==='quick-fill'),'state choices reach fill');
  const call=f.calls.find(c=>c.type==='quick-fill');
  assert.equal(call.data.eyes.OD.toric,true);assert.equal(call.data.eyes.OD.keratoconus,true);assert.equal(call.data.eyes.OD.lvcType,'myopic');
  assert.equal(call.data.eyes.OS.lvcType,'rk');assert.equal(call.data.eyes.OS.toric,undefined);
  assert.equal(call.data.eyes.OD.al,'21.00');assert.equal(call.data.eyes.OS.al,'22.00');assert.equal(f.dialogs,0);
});

test('unknown LVC received from another panel opens the eye options without guessing a history',async t=>{
  const f=await fixture(t),current=await f.session.read();
  assert.equal(f.find('details.eye-options').open,false);
  await f.session.patch({eyes:{OS:{lvcType:'unknown'}}},current.caseToken,'another-panel');
  await until(()=>f.find('details.eye-options').open,'unresolved LVC is visible');
  assert.match(f.find('.eye-options .lvc-source-note[data-side="OS"]').textContent,/LVC/);
  assert.match(f.find('.eye-mode-summary [data-side="OS"]').textContent,/LVC 待確認/);
  assert.equal(f.dom.window.document.querySelector('.eye-options [data-side="OS"][data-lvc][aria-pressed="true"]'),null);
  assert.equal(f.find('[data-side="OD"][data-lvc="none"]').getAttribute('aria-pressed'),'true');
  assert.equal((await f.session.read()).data.eyes.OS.lvcType,'unknown');
  f.click('[data-lvc="rk"][data-side="OS"]');
  assert.equal(f.find('details.eye-options').open,true);
  assert.equal(f.dom.window.document.querySelector('.lvc-source-note'),null);
  assert.match(f.find('.eye-mode-summary').textContent,/RK/);
  assert.equal(f.find('#field-OD-al').value,'21.00');
});

test('all-fields is a visibility button and never edits either eye',async t=>{
  const f=await fixture(t),before=(await f.session.read()).data;
  assert.equal(f.find('#all-fields').tagName,'BUTTON');assert.match(f.find('#all-fields').textContent,/顯示所有欄位/);
  assert.equal(f.find('#all-fields').getAttribute('aria-pressed'),'false');
  f.click('#all-fields');assert.equal(f.find('#all-fields').getAttribute('aria-pressed'),'true');
  for(const key of NUMERIC_FIELDS){
    const fields=f.dom.window.document.querySelectorAll(`[data-field="${key}"]`);
    assert.deepEqual([...fields].map(input=>input.dataset.side),['OD','OS'],key);
  }
  f.click('#all-fields');assert.equal(f.find('#all-fields').getAttribute('aria-pressed'),'false');
  assert.deepEqual((await f.session.read()).data,before);assert.equal(f.calls.filter(c=>c.type==='patch').length,0);
});

test('optional numbers and biometer names stay on their own sides when groups are hidden and reopened',async t=>{
  const f=await fixture(t);
  f.click('[data-scope="OD"]');
  f.click('#all-fields');
  f.find('#field-OS-aConstant').closest('details').open=true;
  editValue(f,'#field-OS-aConstant','119.05');
  f.find('#field-OD-biometer').closest('details').open=true;
  editValue(f,'#field-OD-biometer','Argos');
  editValue(f,'#field-OS-biometer','IOLMaster 700');
  assert.equal(f.find('#field-OS-biometer').hasAttribute('inputmode'),false);
  f.click('#all-fields');
  f.click('#all-fields');
  assert.equal(f.find('#field-OD-aConstant').value,'118.7');
  assert.equal(f.find('#field-OS-aConstant').value,'119.05');
  assert.equal(f.find('#field-OD-biometer').value,'Argos');
  assert.equal(f.find('#field-OS-biometer').value,'IOLMaster 700');
  assert.equal(f.find('[data-scope="OD"]').getAttribute('aria-pressed'),'true');
  f.dom.window.dispatchEvent(new f.dom.window.Event('blur'));
  await until(async()=>(await f.session.read()).data.eyes.OS.biometer==='IOLMaster 700','both instrument names saved');
  const {eyes}=(await f.session.read()).data;
  assert.equal(eyes.OD.biometer,'Argos');
  assert.equal(eyes.OD.aConstant,'118.7');
  assert.equal(eyes.OS.aConstant,'119.05');
});

test('switching LVC from a legacy keratoconus record retains the independent keratoconus state',async t=>{
  const f=await fixture(t),current=await f.session.read();
  await f.session.patch({eyes:{OD:{lvcType:'keratoconus'}}},current.caseToken,'another-panel');
  await until(()=>f.find('[data-mode="keratoconus"][data-side="OD"]').getAttribute('aria-pressed')==='true','legacy condition visible');
  if(!f.find('details.eye-options').open)f.click('.eye-options > summary');
  f.click('[data-lvc="hyperopic"][data-side="OD"]');f.click('.footer-buttons [data-action="preview-fill"]');
  await until(()=>f.calls.some(c=>c.type==='quick-fill'),'legacy state normalized on explicit choice');
  const saved=(await f.session.read()).data;
  assert.equal(saved.eyes.OD.keratoconus,true);assert.equal(saved.eyes.OD.lvcType,'hyperopic');
  if(!f.find('details.eye-options').open)f.click('.eye-options > summary');
  f.click('[data-mode="keratoconus"][data-side="OD"]');f.click('.footer-buttons [data-action="preview-fill"]');
  await until(()=>f.calls.filter(c=>c.type==='quick-fill').length===2,'keratoconus turned off');
  assert.equal((await f.session.read()).data.eyes.OD.keratoconus,false);assert.equal((await f.session.read()).data.eyes.OD.lvcType,'hyperopic');
});

test('cloud upload asks at the actual image request and grants only this job without changing saved settings',async t=>{
  let invoked=0,approved=0;
  const f=await fixture(t,{ocr:{recognizeFiles:async(files,settings,onProgress,options)=>{
    invoked++;assert.equal(settings.ocrProvider,'gemini');assert.notEqual(settings.cloudConsent,true);
    assert.equal(await options.beforeCloudRequest({provider:'gemini'}),true);approved++;
    return {text:'OD\nAL 23.45',candidates:{patient:{},eyes:{OD:{al:'23.45'},OS:{}},warnings:[]},warnings:[]};
  }}});
  f.click('[data-route="settings"]');f.find('[name="ocrProvider"]').value='gemini';f.find('[name="geminiApiKey"]').value='SYNTHETIC-NOT-A-KEY';
  f.find('#settings-form').dispatchEvent(new f.dom.window.Event('submit',{bubbles:true,cancelable:true}));
  await until(()=>f.calls.some(call=>call.type==='save-settings'),'cloud preferences saved');
  f.click('#tab-data');pasteImage(f,f.dom.window.document.body);
  await until(()=>f.dom.window.document.querySelector('#cloud-confirm'),'cloud confirmation after image processing starts');
  assert.equal(invoked,1);assert.equal(approved,0);assert.match(f.find('#review-dialog').textContent,/Google Gemini API/);
  f.click('#cloud-confirm');await until(()=>f.dom.window.document.querySelector('#apply-candidates'),'review after approved upload');
  assert.equal(approved,1);assert.notEqual(f.calls.find(call=>call.type==='save-settings').settings.cloudConsent,true);
  assert.equal((await f.session.read()).data.eyes.OD.al,'21.00');
});

test('each common measurement is one labeled row with focusable OD and OS inputs',async t=>{
  const f=await fixture(t),doc=f.dom.window.document;
  const headers=[...doc.querySelectorAll('.core-fields th[scope="col"]')].slice(-2);
  assert.match(headers[0].textContent,/OD.*右眼/s);
  assert.match(headers[1].textContent,/OS.*左眼/s);
  for(const key of ['al','k1','k2','acd','lt','cct','wtw','target']){
    const od=f.find(`.core-fields #field-OD-${key}`),os=f.find(`.core-fields #field-OS-${key}`);
    const row=od.closest('tr');
    assert.equal(row,os.closest('tr'));
    assert.ok(row.querySelector('th[scope="row"]').textContent.trim());
    assert.deepEqual([...row.querySelectorAll('input')],[od,os]);
    for(const input of [od,os]){
      assert.ok(input.getAttribute('aria-label').includes(input.dataset.side));
      assert.equal(input.tabIndex,0);
      input.focus();assert.equal(doc.activeElement,input);
    }
  }
  const record=await f.session.read();
  assert.equal(record.data.eyes.OD.al,'21.00');
  assert.equal(record.data.eyes.OS.al,'22.00');
  assert.equal(f.calls.some(call=>call.type==='patch'),false);
});

test('Kavg follows the focused K inputs independently and clears immediately on an invalid or missing reading',async t=>{
  const f=await fixture(t),doc=f.dom.window.document;
  const row=f.find('#field-OD-k2').closest('tr').nextElementSibling;
  assert.match(row.querySelector('th').textContent,/Kavg.*D/);
  assert.equal(row.querySelector('input,select,[data-field]'),null);
  const od=f.find('output[data-kavg="OD"]'),os=f.find('output[data-kavg="OS"]');
  for(const output of [od,os]){
    const side=output.dataset.kavg;
    assert.equal(output.closest('tr'),row);
    assert.equal(output.getAttribute('aria-label'),side+' Kavg');
    assert.equal(output.getAttribute('for'),`field-${side}-k1 field-${side}-k2`);
    assert.equal(output.tabIndex,-1);
    assert.equal(output.value,'—');
  }
  editValue(f,'#field-OD-k1','43.01');
  editValue(f,'#field-OS-k2','45.1');
  assert.equal(od.value,'—');assert.equal(os.value,'—');
  const field=editValue(f,'#field-OD-k2','44');
  assert.equal(doc.activeElement,field);
  assert.equal(od.value,'43.505');
  editValue(f,'#field-OS-k1','42.1');
  assert.equal(os.value,'43.60');
  for(const text of ['0','invalid','']){
    editValue(f,'#field-OS-k1',text);
    assert.equal(os.value,'—');
    assert.equal(od.value,'43.505');
    editValue(f,'#field-OS-k1','42.1');
    assert.equal(os.value,'43.60');
  }
  f.click('.footer-buttons [data-action="preview-fill"]');
  await until(()=>f.calls.some(call=>call.type==='quick-fill'),'edited K values pasted');
  const sent=f.calls.find(call=>call.type==='quick-fill').data;
  for(const side of ['OD','OS']){
    assert.equal(Object.hasOwn(sent.eyes[side],'kavg'),false);
    assert.equal(Object.hasOwn((await f.session.read()).data.eyes[side],'kavg'),false);
  }
  assert.equal(f.targetValue('MeasuredK1','OD'),'43.01');
  assert.equal(f.targetValue('MeasuredK2','OS'),'45.1');
});

test('blur validation identifies the side of the invalid value and keeps the other eye valid',async t=>{
  const f=await fixture(t);
  f.click('[data-scope="OD"]');
  const os=editValue(f,'#field-OS-al','0');
  const od=f.find('#field-OD-al');
  od.focus();
  assert.equal(os.getAttribute('aria-invalid'),'true');
  assert.match(f.find('#toast').textContent,/OS AL/);
  od.blur();
  assert.equal(od.getAttribute('aria-invalid'),'false');
  editValue(f,'#field-OS-al','22.10');
  assert.equal(os.hasAttribute('aria-invalid'),false);
});

test('edits arriving from another panel update the matching column without interrupting the focused eye',async t=>{
  const f=await fixture(t),record=await f.session.read();
  const od=f.find('#field-OD-al');
  od.focus();od.setSelectionRange(1,3);
  await f.session.patch({eyes:{OS:{al:'24.18',k1:'42.35',k2:'43.90'}}},record.caseToken,'another-panel');
  await until(()=>f.find('#field-OS-al').value==='24.18','remote OS edit');
  assert.equal(f.find('[data-kavg="OS"]').value,'43.125');
  assert.equal(f.find('[data-kavg="OD"]').value,'—');
  assert.equal(f.dom.window.document.activeElement,od);
  assert.equal(od.value,'21.00');
  assert.equal(od.selectionStart,1);
  assert.equal(od.selectionEnd,3);
  assert.equal(f.calls.some(call=>call.type==='patch'),false);
});

test('OCR review places scored fields in OD/OS columns and retains low-confidence highlighting after language switch',async t=>{
 const candidate={patient:{},eyes:{OD:{al:'24.05'},OS:{al:'24.25'}},fieldConfidence:{'OD.al':.72},evidence:[{eye:'OD',key:'al',value:'24.05',confidence:.72,fileIndex:0}]};
 const f=await fixture(t,{view:'workbench',ocr:{recognizeFiles:async(files,settings,progress)=>{progress('正在本機辨識影像…');return {candidates:candidate,text:'SYNTHETIC OD OS',warnings:[]};}}});
 f.click('#tab-data');pasteImage(f,f.dom.window.document.body);await until(()=>f.dom.window.document.querySelector('#apply-candidates'),'bilateral OCR review');
 const od=f.find('[data-review-eye-column="OD"] [data-candidate-value]'),os=f.find('[data-review-eye-column="OS"] [data-candidate-value]');assert.equal(od.value,'24.05');assert.equal(os.value,'24.25');assert.ok(od.closest('.is-low-confidence'));assert.equal(os.closest('.is-low-confidence'),null);
 od.value='24.15';f.click('#language-toggle');assert.equal(f.find('[data-review-eye-column="OD"] [data-candidate-value]'),od);assert.equal(od.value,'24.15');assert.ok(od.closest('.is-low-confidence'));
 assert.equal(f.find('#review-source-select').options.length,1);assert.ok(f.find('#review-duration').textContent.includes('0:'));
});

test('recognition shows an indeterminate bar and elapsed clock, then cancel stops the active review job',async t=>{
 let started=false;
 const f=await fixture(t,{ocr:{recognizeFiles:async(files,settings,onProgress,{signal})=>{
   started=true;onProgress('正在本機辨識影像…');return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Object.assign(new Error('Canceled'),{name:'AbortError'})),{once:true}));
 }}});
 f.click('#tab-data');pasteImage(f,f.dom.window.document.body);await until(()=>started,'long recognition started');
 assert.equal(f.find('.import-activity').hidden,false);assert.equal(f.find('.import-activity').getAttribute('aria-busy'),'true');assert.equal(f.find('#ocr-progressbar').hasAttribute('value'),false);assert.match(f.find('#ocr-elapsed').textContent,/^\d+:\d{2}$/);
 f.click('[data-action="cancel-ocr"]');await until(()=>f.find('.import-activity').hidden,'progress hidden after cancel');
 assert.equal(f.dom.window.document.querySelector('#apply-candidates'),null);assert.equal((await f.session.read()).data.eyes.OD.al,'21.00');
});

const parserCandidate=(value,unit=null)=>({value:null,candidate_value:value,unit,status:'unverified',data_status:'present',verification_status:'unverified'});
function parserResult(){return {schema_version:'1.2',source_sha256:'',workflow:'synthetic-ui-test',verification_state:'unverified',patient_id:parserCandidate('SYNTHETIC-WORKING'),measurement_date:parserCandidate('2026-11-17'),eyes:{OD:{al:parserCandidate(24.05,'mm'),mean_k:parserCandidate(43.75,'D'),pupil:{unit:'mm',status:'not_measured',data_status:'not_measured',verification_status:'cross_checked'},k1:{power:parserCandidate(43.5,'D'),axis:parserCandidate(90,'degree')}},OS:{k2:{power:parserCandidate(44.2,'D')}}}};}
function uploadFiles(f,files){
  f.click('.file-options summary');
  const input=f.find('#data-files');
  Object.defineProperty(input,'files',{configurable:true,value:files});
  input.dispatchEvent(new f.dom.window.Event('change',{bubbles:true}));
}
function uploadJson(f,file){uploadFiles(f,[{name:'exam.json',type:'application/json',...file}]);}
function dropFiles(f,files){
  const event=new f.dom.window.Event('drop',{bubbles:true,cancelable:true});
  Object.defineProperty(event,'dataTransfer',{value:{files}});
  f.find('.panel-scroll').dispatchEvent(event);
  assert.equal(event.defaultPrevented,true);
}
function pasteJson(f,text){
  f.click('.file-options summary');
  f.click('.file-options [data-action="paste-data"]');
  const input=f.find('#paste-content');
  input.value=text;
  input.dispatchEvent(new f.dom.window.Event('input',{bubbles:true}));
  f.click('#import-pasted-data');
}

test('Data offers only a file chooser and paste, with no web capture or model details',async t=>{
  const f=await fixture(t),doc=f.dom.window.document,menu=f.find('.file-options');
  assert.equal(menu.open,false);
  assert.match(menu.querySelector('summary').textContent,/匯入資料/);
  f.click('.file-options summary');
  assert.equal(menu.open,true);
  assert.equal(menu.querySelector('.ocr-provider'),null);
  assert.doesNotMatch(menu.textContent,/PaddleOCR|PP-OCR|Tiny|Gemini/i);
  const methods=[...menu.querySelectorAll('.import-method')];
  assert.equal(methods.length,2);
  assert.match(methods[0].textContent,/選擇檔案/);
  const input=f.find('#data-files');
  assert.equal(doc.querySelectorAll('input[type="file"]').length,1);
  assert.ok(methods[0].contains(input));
  assert.equal(input.multiple,true);
  const accept=input.accept.split(',').map(value=>value.trim().toLowerCase());
  for(const format of ['image/png','image/jpeg','image/webp','application/pdf','application/json'])assert.ok(accept.includes(format),format);
  const paste=f.find('.file-options [data-action="paste-data"]');
  assert.equal(methods[1],paste);
  assert.match(paste.textContent,/貼上資料/);
  assert.equal(paste.querySelector('kbd').textContent,'Ctrl+V');
  assert.equal(doc.querySelector('[data-action="screenshot"]'),null);
  paste.click();
  assert.equal(menu.open,false);
  assert.equal(f.find('#review-dialog').open,true);
  assert.equal(f.find('#paste-content').value,'');
  assert.equal(f.find('#import-pasted-data').disabled,true);
  assert.equal(doc.activeElement,f.find('#paste-content'));
  f.click('#review-dialog [data-close]');
  assert.equal(menu.open,false);
  assert.equal(f.calls.some(call=>call.type==='patch'),false);
});

test('the file chooser sends images to OCR for review before changing the active record',async t=>{
  const calls=[],f=await fixture(t,{ocr:{recognizeFiles:async files=>{
    calls.push(files);
    return {candidates:{patient:{},eyes:{OD:{al:'23.90'},OS:{}}},text:'SYNTHETIC OD',warnings:[]};
  }}});
  const before=await f.session.read();
  uploadFiles(f,[sampleImage()]);
  await until(()=>f.dom.window.document.querySelector('#apply-candidates'),'OCR review from the file chooser');
  assert.equal(f.find('.file-options').open,false);
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].map(file=>file.type),['image/png']);
  assert.ok(f.find('.review-source-panel'));
  assert.deepEqual(await f.session.read(),before);
  assert.deepEqual(await f.session.loadImports(),[]);
});

test('mixed JSON and images are rejected together without activating a partial import',async t=>{
  for(const operation of [uploadFiles,dropFiles])await t.test(operation.name,async t=>{
    let recognized=false,read=false;
    const f=await fixture(t,{ocr:{recognizeFiles:async()=>{recognized=true;throw new Error('Unexpected OCR');}}});
    const before=await f.session.read();
    const file={name:'exam.JSON',type:'',size:200,text:async()=>{read=true;return JSON.stringify(parserResult());}};
    operation(f,[sampleImage(),file]);
    await until(()=>f.find('#toast').textContent.includes('JSON'),'mixed formats warning');
    assert.equal(read,false);
    assert.equal(recognized,false);
    assert.equal(f.find('#review-dialog').open,false);
    assert.deepEqual(await f.session.read(),before);
    assert.deepEqual(await f.session.loadImports(),[]);
  });
});

function smartPaste(f,value,selector='body'){
  const event=new f.dom.window.Event('paste',{bubbles:true,cancelable:true});
  Object.defineProperty(event,'clipboardData',{value:{items:[],files:[],getData:format=>format==='text/plain'?JSON.stringify(value):''}});
  f.find(selector).dispatchEvent(event);
  return event.defaultPrevented;
}

test('JSON pasted inside Paste data remains editable until the user confirms',async t=>{
  const f=await fixture(t),before=await f.session.read();
  f.click('.file-options summary');f.click('[data-action="paste-data"]');
  const input=f.find('#paste-content'),report=parserResult();
  // JSDOM dispatches the clipboard event but does not perform native text insertion.
  if(!smartPaste(f,report,'#paste-content'))input.value=JSON.stringify(report);
  input.dispatchEvent(new f.dom.window.Event('input',{bubbles:true}));
  assert.equal(input.value,JSON.stringify(report));
  assert.equal(f.find('#import-pasted-data').disabled,false);
  assert.deepEqual(await f.session.read(),before);
  assert.deepEqual(await f.session.loadImports(),[]);
  input.value=input.value.replace('24.05','24.12');
  input.dispatchEvent(new f.dom.window.Event('input',{bubbles:true}));
  f.click('#import-pasted-data');
  await until(()=>f.find('#field-OD-al').value==='24.12','edited report imported');
  assert.equal(f.find('#review-dialog').open,false);
  assert.equal((await f.session.read()).data.eyes.OD.al,'24.12');
  assert.equal((await f.session.loadImports()).length,2);
});

test('smart paste only handles measurements on Data, leaving editing, backup and catalog operations alone',async t=>{
  const f=await fixture(t),before=await f.session.read();
  for(const side of ['OD','OS'])assert.equal(smartPaste(f,parserResult(),`#field-${side}-al`),false);
  f.click('#tab-settings');
  assert.equal(smartPaste(f,parserResult()),false);
  assert.equal(f.find('#json-file').dataset.kind,'lenses');
  f.click('#tab-data');
  assert.ok(smartPaste(f,exportLibraryDocument({version:1,revision:0,patients:[]})));
  await until(()=>f.find('#toast').textContent.includes('管理'),'redirect backup');
  assert.ok(smartPaste(f,{format:'biometry-lens-catalog',schemaVersion:'1.1',sources:[],entries:[]}));
  await until(()=>f.find('#toast').textContent.includes('設定'),'redirect catalog');
  assert.equal(f.calls.some(call=>['import-patients','save-lens-catalog'].includes(call.type)),false);
  assert.deepEqual(await f.session.read(),before);
  assert.ok(smartPaste(f,parserResult()));
  await until(()=>f.find('#field-OD-al').value==='24.05','smart import');
  assert.equal(f.find('#field-OS-k2').value,'44.2');
  assert.equal(f.find('#field-OD-k2').value,'');
  assert.ok((await f.session.read()).importId);
  assert.equal(f.find('#review-dialog').open,false);
});

test('Kavg stays independent of the source report mean when pasting and editing a measurement',async t=>{
  const f=await fixture(t);
  assert.ok(smartPaste(f,parserResult()));
  await until(()=>f.find('#field-OD-k1').value==='43.5','measurement activated');
  assert.equal(f.find('[data-kavg="OD"]').value,'—');
  assert.equal(f.find('[data-kavg="OS"]').value,'—');
  editValue(f,'#field-OD-k2','45.01');
  assert.equal(f.find('[data-kavg="OD"]').value,'44.255');
  assert.equal(f.find('[data-kavg="OS"]').value,'—');
  f.dom.window.dispatchEvent(new f.dom.window.Event('blur'));
  await until(async()=>(await f.session.read()).data.eyes.OD.k2==='45.01','new K2 saved');
  assert.equal((await f.session.read()).data.report.eyes.OD.mean_k.candidate_value,43.75);
});

test('dropping a single JSON file in Data uses the same measurement staging path',async t=>{
  const f=await fixture(t);
  const text=JSON.stringify(parserResult());
  dropFiles(f,[{name:'exam.JSON',size:text.length,text:async()=>text}]);
  await until(()=>f.find('#field-OD-al').value==='24.05','file drop');
  assert.ok((await f.session.read()).importId);
});

test('JSON upload and explicit paste parse once, keep provenance and stage a clean independent record',async t=>{
  for(const method of ['upload','paste'])await t.test(method,async t=>{
    const f=await fixture(t),text='\uFEFF'+JSON.stringify(parserResult());f.click('#tab-data');
    const original=JSON.parse;let count=0;JSON.parse=function(input,...args){if(input===text.slice(1))count++;return original.call(this,input,...args);};t.after(()=>{JSON.parse=original;});
    if(method==='upload')uploadJson(f,{size:new Blob([text]).size,text:async()=>text});else pasteJson(f,text);
    await until(()=>f.dom.window.document.querySelector('#field-OD-al')?.value==='24.05','direct import');JSON.parse=original;assert.equal(count,1);
    assert.equal(f.dom.window.document.querySelector('.candidate-row,.review-source-panel'),null);
    assert.equal(f.dom.window.document.querySelector('.review-confidence'),null);assert.equal(f.dom.window.document.querySelector('.review-report-date'),null);assert.match(f.find('.report-date').textContent,/2026-11-17/);assert.match(f.find('.report-date').textContent,/未驗證候選值/);assert.match(f.find('.report-summary').textContent,/43.75/);assert.match(f.find('.report-summary').textContent,/未測量/);
    const saved=await f.session.read(),[active,prior]=await f.session.loadImports();
    assert.equal(saved.importId,active.id);assert.equal(saved.selection,undefined);
    assert.equal(prior.data.eyes.OD.al,'21.00');assert.equal(prior.label,'先前工作副本');
    assert.deepEqual(saved.data.eyes.OD,{al:'24.05',k1:'43.5',k1Axis:'90'});
    assert.deepEqual(saved.data.eyes.OS,{k2:'44.2'});
    assert.equal(saved.data.patient.patientId,'SYNTHETIC-WORKING');
    assert.equal(saved.data.report.eyes.OD.mean_k.candidate_value,43.75);
    assert.equal(saved.data.report.measurement_date.candidate_value,'2026-11-17');
    assert.equal((await f.readLibrary()).patients.length,0);
  });
});

test('a single-PDF VGHKS-bot export is usable immediately without source image or field review',async t=>{
  const f=await fixture(t);
  f.click('#tab-data');
  pasteJson(f,JSON.stringify({schema_version:1,source:'orders',documents:[{pages:[1],data:parserResult()}]}));
  await until(()=>f.dom.window.document.querySelector('#field-OD-al')?.value==='24.05','single report activated');
  assert.equal(f.dialogs,1);
  assert.equal((await f.session.loadImports())[0].source,'VGHKS-bot · p.1');
  assert.match(f.find('.active-identity').textContent,/SYNTHETIC-WORKING/);
  assert.match(f.find('.active-measurement').textContent,/2026-11-17/);
  assert.equal(f.find('.active-badge').textContent,'本次暫存');
  assert.equal(f.find('#record-picker').hidden,true);
  f.click('.active-patient');
  assert.equal(f.find('.temporary-choices h2').textContent,'本次匯入');
  assert.equal(f.find('.temporary-choices [aria-current="true"]').dataset.loadImport,(await f.session.loadImports())[0].id);
  assert.equal(f.dom.window.document.querySelector('[data-pick-patient]'),null);
  assert.equal(f.dom.window.document.querySelector('[data-parser-batch-index]'),null);
});

test('a VGHKS-bot batch stages only the selected PDF and defaults to its measured eye',async t=>{
  const f=await fixture(t);
  const first={...parserResult(),eyes:{OD:{acd:parserCandidate(3.1,'mm')}}};
  const last={...parserResult(),eyes:{OS:{k2:{power:parserCandidate(44.2,'D')}}}};
  const text=JSON.stringify({schema_version:1,source:'scans',documents:[
    {label:'First synthetic report',data:first},
    {label:'Unavailable report',error:'Source failure'},
    {label:'<b>Third synthetic report</b>',pages:[3],data:last},
  ]});
  const before=(await f.session.read()).data;
  f.click('#tab-data');
  uploadJson(f,{size:text.length,text:async()=>text});
  await until(()=>f.dom.window.document.querySelector('[data-parser-batch-index]'),'batch report picker');
  const reports=[...f.dom.window.document.querySelectorAll('[data-parser-batch-index]')];
  assert.equal(f.find('#review-parser-document').disabled,true);
  assert.deepEqual(reports.map(report=>report.dataset.parserBatchIndex),['0','2']);
  assert.match(reports[1].closest('label').textContent,/<b>Third synthetic report<\/b>/);
  assert.match(f.find('[data-parser-batch-failed]').textContent,/Unavailable report/);
  assert.deepEqual((await f.session.read()).data,before);
  reports[1].click();
  f.click('#review-parser-document');
  await until(async()=>(await f.session.read()).data.eyes.OS.k2==='44.2','selected OS field saved');
  assert.deepEqual((await f.session.read()).data.eyes.OD,{});
  assert.equal(f.find('#field-OS-k2').value,'44.2');
  assert.equal(f.find('#field-OD-k2').value,'');
  assert.equal(f.find('[data-scope="OS"]').getAttribute('aria-pressed'),'true');
  assert.equal(f.find('[data-action="preview-fill"]').textContent.trim(),'貼到網站 OS');
  assert.equal(f.find('.active-measurement').querySelector('b'),null);
});

test('a mixed batch keeps patients separate and quick paste uses only the first measured eye until switching',async t=>{
  const f=await fixture(t);
  const documents=['OS','OD'].map((eye,i)=>({
    label:`Test report ${i}`,pages:[i+1],
    data:{...parserResult(),patient_id:parserCandidate(`TEST-${i}`),eyes:{[eye]:{al:parserCandidate(23.4+i,'mm')}}},
  }));
  f.click('#tab-data');
  assert.ok(smartPaste(f,{schema_version:1,source:'orders',documents}));
  await until(()=>f.dom.window.document.querySelector('[data-parser-batch-index]'),'batch picker');
  for(const box of f.dom.window.document.querySelectorAll('[data-parser-batch-index]'))box.click();
  f.click('#review-parser-document');
  await until(()=>f.dom.window.document.querySelector('#field-OS-al')?.value==='23.4','first report active');
  assert.equal(f.find('#field-OD-al').value,'');
  const [first,second]=await f.session.loadImports();
  assert.equal(first.id,(await f.session.read()).importId);
  assert.deepEqual([first,second].map(item=>item.data.patient.patientId),['TEST-0','TEST-1']);
  assert.equal((await f.readLibrary()).patients.length,0);
  f.click('[data-action="preview-fill"]');
  await until(()=>f.calls.some(call=>call.type==='quick-fill'),'paste OS');
  assert.equal(f.calls.find(call=>call.type==='quick-fill').options.eye,'OS');
  assert.equal(f.targetValue('Axlength','OS'),'23.4');
  f.dom.window.innerHeight=60;
  f.click('.compact-id');
  assert.ok(f.calls.some(call=>call.type==='expand-panel'));
  assert.equal(f.find('#record-picker').hidden,false);
  assert.equal(f.find('#tab-data').getAttribute('aria-selected'),'true');
  f.dom.window.innerHeight=700;
  f.click(`#record-picker [data-load-import="${second.id}"]`);
  await until(()=>f.dom.window.document.querySelector('#field-OD-al')?.value==='24.4','second report active');
  assert.equal(f.find('[data-action="preview-fill"]').textContent.trim(),'貼到網站 OD');
  assert.equal(f.find('#field-OS-al').value,'');
  assert.equal(f.find('#field-OS-al').required,false);
  const field=editValue(f,'#field-OS-al','22.2');
  assert.equal(f.dom.window.document.activeElement,field);
  assert.equal(f.find('[data-action="preview-fill"]').textContent.trim(),'貼到網站 OD+OS');
  assert.equal(field.required,true);
  f.dom.window.dispatchEvent(new f.dom.window.Event('blur'));
  assert.equal((await f.session.read()).data.eyes.OS.al,'22.2');
});

test('VGHKS-bot batches save separate measurements to one explicit patient without changing the draft',async t=>{
  const f=await fixture(t);
  const patient_id=parserCandidate('000427');
  const first={...parserResult(),patient_id,source_sha256:'a'.repeat(64),eyes:{OD:{al:parserCandidate(24.05,'mm')}}};
  const second={...parserResult(),patient_id,source_sha256:'b'.repeat(64),eyes:{OS:{al:parserCandidate(24.32,'mm')}}};
  delete second.measurement_date;
  const batch=JSON.stringify({schema_version:1,source:'orders',documents:[
    {label:'Earlier PDF',date:'2026-11-15',pages:[3,1],data:first},
    {label:'Later PDF',date:'2026-11-18',data:second},
    {label:'Failed PDF',error:'Synthetic extraction failure'},
  ]});
  const before=(await f.session.read()).data;
  async function chooseReports(){
    f.click('#tab-data');
    pasteJson(f,batch);
    await until(()=>f.dom.window.document.querySelector('#save-parser-batch'),'batch save controls');
    assert.equal(f.find('#save-parser-batch').disabled,true);
    const reports=[...f.dom.window.document.querySelectorAll('[data-parser-batch-index]')];
    assert.equal(reports.every(report=>report.checked===false),true);
    assert.equal(reports.length,2);
    assert.match(f.find('.parser-batch-report table').textContent,/24\.05/);
    for(const report of reports)report.click();
    assert.equal(f.find('#review-parser-document').disabled,false);
    assert.equal(f.find('#save-parser-batch').disabled,true);
    return f.find('#parser-batch-patient');
  }
  function selectPatient(select,id){
    select.value=id;
    select.dispatchEvent(new f.dom.window.Event('change',{bubbles:true}));
  }
  selectPatient(await chooseReports(),'new');
  assert.equal(f.find('#parser-batch-patient-id').placeholder,'000427');
  f.click('#save-parser-batch');
  await until(()=>f.dom.window.document.querySelector('#tab-patients').getAttribute('aria-selected')==='true','batch saved to Patients');
  const saved=await f.readLibrary();
  assert.equal(saved.patients.length,1);
  const [patient]=saved.patients;
  assert.equal(patient.patient.patientId,'000427');
  assert.equal(patient.measurements.length,2);
  assert.notEqual(patient.measurements[0].id,patient.measurements[1].id);
  assert.deepEqual(patient.measurements.map(item=>item.label),['Earlier PDF','Later PDF']);
  assert.deepEqual(patient.measurements.map(item=>item.measuredAt),['2026-11-17T00:00:00.000Z','']);
  assert.deepEqual(patient.measurements.map(item=>item.source),['VGHKS-bot · p.1,3','VGHKS-bot']);
  assert.deepEqual(patient.measurements.map(item=>item.eyes),[{OD:{al:'24.05'},OS:{}},{OD:{},OS:{al:'24.32'}}]);
  assert.equal(patient.measurements[0].report.eyes.OD.al.status,'unverified');
  assert.equal(f.find('.patient-record').open,true);
  assert.deepEqual((await f.session.read()).data,before);

  selectPatient(await chooseReports(),'0');
  f.click('#save-parser-batch');
  await until(()=>f.find('#toast').textContent.includes('略過 2 筆重複紀錄'),'duplicate import reported');
  assert.deepEqual(await f.readLibrary(),saved);
  assert.deepEqual((await f.session.read()).data,before);
});

test('plain text paste is inert and malformed or oversized explicit JSON does not alter the draft',async t=>{
  const f=await fixture(t),before=await f.session.read();f.click('#tab-data');
  const event=new f.dom.window.Event('paste',{bubbles:true,cancelable:true});Object.defineProperty(event,'clipboardData',{value:{items:[],files:[],getData:()=>'ordinary text'}});f.dom.window.document.body.dispatchEvent(event);
  assert.equal(event.defaultPrevented,false);assert.equal(f.find('#review-dialog').open,false);
  pasteJson(f,'not JSON');await until(()=>f.dom.window.document.querySelector('.dialog-feedback'),'invalid JSON feedback');assert.match(f.find('.dialog-feedback').textContent,/JSON/);
  const input=f.find('#paste-content');input.value='"'+'中'.repeat(3_333_334)+'"';
  input.dispatchEvent(new f.dom.window.Event('input',{bubbles:true}));
  f.click('#import-pasted-data');await until(()=>/10 MB/.test(f.find('.dialog-feedback').textContent),'UTF-8 size limit');
  assert.deepEqual((await f.session.read()).data,before.data);
});

test('JSON file read rejects stale drafts and rejects oversized files before reading',async t=>{
  const f=await fixture(t),held=deferred();f.click('#tab-data');uploadJson(f,{size:100,text:()=>held.promise});
  f.click('[data-route="data"]');f.find('#field-OD-al').value='21.50';f.find('#field-OD-al').dispatchEvent(new f.dom.window.Event('input',{bubbles:true}));f.click('[data-action="save"]');await until(async()=>(await f.session.read()).data.eyes.OD.al==='21.50','manual edit saved');held.resolve(JSON.stringify(parserResult()));
  await until(()=>/已變更/.test(f.find('#toast').textContent),'stale file import canceled');assert.equal(f.find('#review-dialog').open,false);
  f.click('#tab-data');let read=false;uploadJson(f,{size:10_000_001,text:async()=>{read=true;return '{}';}});
  await until(()=>/10 MB/.test(f.find('#toast').textContent),'file size feedback');assert.equal(read,false);assert.equal((await f.session.read()).data.eyes.OD.al,'21.50');
});

test('legacy case, library and lens catalog JSON still share upload/paste entry points',async t=>{
  const f=await fixture(t,{lensCatalog:{format:'biometry-lens-catalog',schemaVersion:'1.1',sources:[],entries:[]}});f.click('#tab-data');
  const data=emptyCase();data.eyes.OD.k1='43.25';pasteJson(f,JSON.stringify(exportCaseDocument(data)));
  await until(()=>f.dom.window.document.querySelector('#field-OD-k1')?.value==='43.25','legacy data saved');
  assert.equal(f.dom.window.document.querySelector('#apply-candidates'),null);
  f.click('#tab-data');assert.ok(f.find('[data-action="export-parser"]'));assert.ok(f.find('[data-action="export"]'));assert.equal(f.dom.window.document.querySelector('[data-action="export-library"]'),null);
  pasteJson(f,JSON.stringify(exportLibraryDocument({version:1,revision:0,patients:[]})));
  await until(()=>f.calls.some(call=>call.type==='import-patients'),'library route');await until(()=>f.dom.window.document.querySelector('#tab-patients').getAttribute('aria-selected')==='true','patient view');
  f.click('#tab-data');pasteJson(f,JSON.stringify({format:'biometry-lens-catalog',schemaVersion:'1.1',exportedAt:'2026-11-17T00:00:00.000Z',sources:[],entries:[]}));
  await until(()=>f.calls.some(call=>call.type==='save-lens-catalog'),'lens catalog route');assert.equal(f.find('#review-dialog').open,false);
});

test('parser export downloads its shared candidate schema while case backup remains independent',async t=>{
  const f=await fixture(t),blobs=[];const create=URL.createObjectURL,revoke=URL.revokeObjectURL;
  URL.createObjectURL=blob=>{blobs.push(blob);return 'blob:synthetic-json';};URL.revokeObjectURL=()=>{};t.after(()=>{URL.createObjectURL=create;URL.revokeObjectURL=revoke;});
  const names=[];f.dom.window.HTMLAnchorElement.prototype.click=function(){names.push(this.download);};f.click('#tab-data');
  f.click('[data-action="export-parser"]');await until(()=>blobs.length===1,'parser JSON downloaded');
  const parser=JSON.parse(await blobs[0].text());assert.equal(names[0],'biometry-parser.json');assert.equal(parser.schema_version,'1.2');assert.equal(parser.workflow,'biometry-clip');assert.equal(parser.eyes.OD.al.candidate_value,21);assert.equal(parser.eyes.OD.al.status,'unverified');assert.equal(Object.hasOwn(parser,'measurement_date'),false);
  f.click('.import-advanced [data-action="export"]');await until(()=>blobs.length===2,'case backup downloaded');
  const backup=JSON.parse(await blobs[1].text());assert.equal(names[1],'biometry-case.json');assert.equal(backup.format,'biometry-clipboard');assert.equal(backup.case.eyes.OD.al,'21.00');
  f.click('#tab-patients');
  f.click('.library-toolbar [data-action="export-library"]');
  await until(()=>blobs.length===3,'library backup downloaded');
  assert.equal(names[2],'biometry-patients.json');
  const libraryText=await blobs[2].text();
  assert.equal(JSON.parse(libraryText).kind,'library');
  // Indentation can push a valid 8 MiB library over the 10 MB import limit.
  assert.equal(libraryText,JSON.stringify(JSON.parse(libraryText)));
});

async function importReport(f,id,al){
  f.click('#tab-data');
  const report=parserResult();report.patient_id=parserCandidate(id);report.eyes.OD.al=parserCandidate(al,'mm');
  pasteJson(f,JSON.stringify(report));
  await until(()=>f.dom.window.document.querySelector('#field-OD-al')?.value===String(al),'report active');
  return (await f.session.read()).importId;
}

test('temporary entries preserve edits across switches, reject mixed IDs and file one patient without changing the wrong selection',async t=>{
  const f=await fixture(t);
  const first=await importReport(f,'0000123',23.9);
  f.find('#field-OD-al').value='24.01';f.find('#field-OD-al').dispatchEvent(new f.dom.window.Event('input',{bubbles:true}));
  const other=await importReport(f,'0000124',25.25);
  const second=await importReport(f,'0000123',23.7);
  assert.equal((await f.session.loadImports()).find(item=>item.id===first).data.eyes.OD.al,'24.01');
  f.click('.active-patient');
  f.click('#record-picker [data-route="patients"]');
  const check=id=>f.click(`[data-check-import="${id}"]`);
  check(first);check(other);f.click('[data-action="archive-imports"]');
  await until(()=>f.dom.window.document.querySelector('#review-dialog .warning-box'),'mixed patients warning');
  assert.equal(f.dom.window.document.querySelector('#confirm-import-action'),null);
  f.click('[data-close]');check(other);check(second);f.click('[data-action="archive-imports"]');
  await until(()=>f.dom.window.document.querySelector('#filing-id'),'filing dialog');
  assert.equal(f.find('#filing-id').value,'0000123');
  f.click('#confirm-import-action');
  await until(()=>f.dom.window.document.querySelector('.measurement-record.selected'),'saved measurement active');
  const [patient]=(await f.readLibrary()).patients;
  assert.deepEqual(patient.measurements.map(item=>item.eyes.OD.al),['23.7','24.01']);
  assert.equal((await f.session.read()).selection.measurementId,patient.measurements[0].id);
  assert.equal(f.find('.active-badge').textContent,'已保存');
  assert.equal((await f.session.loadImports()).some(item=>item.id===first||item.id===second),false);
  f.click(`[data-load-import="${other}"]`);
  await until(()=>f.dom.window.document.querySelector('#field-OD-al')?.value==='25.25','other independent import');
  assert.equal(f.find('.active-identity').textContent,'0000124');
  f.click('#tab-patients');check(other);f.click('[data-action="remove-imports"]');
  await until(()=>f.dom.window.document.querySelector('#confirm-import-action'),'confirm removal');
  f.click('#confirm-import-action');
  await until(async()=>!(await f.session.read()).importId,'active import removed');
  assert.deepEqual((await f.session.read()).data,emptyCase());
  assert.equal((await f.readLibrary()).patients.length,1);
});

test('invalid report association is rejected without changing the active case, including after manual edits',async t=>{
  const f=await fixture(t);await importReport(f,'SYNTHETIC-OTHER',24.05);
  const before=await f.session.read(),backup=exportCaseDocument(before.data);
  backup.case.patient.patientId='SYNTHETIC-WORKING';
  f.click('#tab-data');pasteJson(f,JSON.stringify(backup));
  await until(()=>f.dom.window.document.querySelector('.dialog-feedback'),'mismatch feedback');
  assert.match(f.find('.dialog-feedback').textContent,/病人 ID/);
  assert.deepEqual(await f.session.read(),before);
  f.click('[data-close]');f.click('#tab-data');
  const id=f.find('[data-patient="patientId"]');id.value='SYNTHETIC-WORKING';id.dispatchEvent(new f.dom.window.Event('input',{bubbles:true}));
  assert.equal(f.find('.active-identity').textContent,id.value);
  f.click('[data-action="preview-fill"]');
  await until(()=>f.find('#toast').textContent.includes('病人 ID'),'wrong ID rejected');
  assert.equal(f.calls.some(c=>c.type==='quick-fill'),false);
});

test('compact paste on the patient route uses the edited record and rejects a switch during tab discovery',async t=>{
  const f=await fixture(t);await importReport(f,'TEMP-1',23.84);
  const al=f.find('#field-OD-al');al.value='24.18';al.dispatchEvent(new f.dom.window.Event('input',{bubbles:true}));
  f.click('#tab-patients');f.click('.compact-fill');
  await until(()=>f.calls.some(c=>c.type==='quick-fill')&&!f.find('.compact-fill').disabled,'compact paste');
  assert.equal(f.targetValue('Axlength'),'24.18');
  const held=deferred(),started=deferred(),original=globalThis.__appTransferPlatform.siteTabs;
  globalThis.__appTransferPlatform.siteTabs=async()=>{started.resolve();await held.promise;return original();};
  f.click('.compact-fill');await started.promise;
  const old=await f.session.read();
  await f.session.replace({...old.data,patient:{patientId:'TEMP-2'}},old.caseToken,old.revision);
  held.resolve();
  await until(()=>f.find('#toast').textContent.includes('變更'),'stale click rejected');
  assert.equal(f.calls.filter(c=>c.type==='quick-fill').length,1);
  assert.equal(f.find('.active-identity').textContent,'TEMP-2');
});

test('an empty OCR selection cannot replace the active patient or keep a report',async t=>{
  const f=await fixture(t,{ocr:{recognizeFiles:async()=>({candidates:{patient:{},eyes:{OD:{al:'24.05'},OS:{}}},warnings:[]})}});
  f.click('#tab-data');pasteImage(f,f.dom.window.document.body);
  await until(()=>f.dom.window.document.querySelector('#apply-candidates'),'OCR review');
  f.find('[data-candidate]').checked=false;f.click('#apply-candidates');
  await until(()=>f.dom.window.document.querySelector('.dialog-feedback'),'empty selection feedback');
  assert.equal((await f.session.read()).data.patient.patientId,'SYNTHETIC-WORKING');
  assert.deepEqual(await f.session.loadImports(),[]);
});

test('confirmed report backups preserve their archive separately from editable calculator values',async t=>{
  const f=await fixture(t);await importReport(f,'0000123',24.05);const saved=(await f.session.read()).data;
  f.click('#tab-data');const backup=exportCaseDocument(saved);assert.equal(backup.schemaVersion,'1.4');pasteJson(f,JSON.stringify(backup));
  await until(()=>f.dom.window.document.querySelector('#field-OD-al')?.value==='24.05','backup applied');
  assert.ok(f.find('.report-summary'));assert.deepEqual((await f.session.read()).data.report,saved.report);
});
