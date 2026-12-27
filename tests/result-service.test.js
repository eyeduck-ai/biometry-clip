import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createResultService} from '../src/result-service.js';
import {createMemoryResultStore} from '../src/result-store.js';
import {resultCsvRows, resultCsvHeader, createResultRun, normalizeResultGroups} from '../src/result-model.js';
import {matchResultSite, sameResultSiteOrigin} from '../src/result-sites.js';
import {matchSite} from '../src/sites.js';
import {isResultVisible} from '../src/result-adapters/dom.js';

const date = '2026-11-18T04:00:00.000Z';
const form = 'https://iolsolver.com/regular';
const results = 'https://iolsolver.com/result_regular';
const patient = {patientId:'p1', measurementId:'m1'};
const panel = {id:'clip', url:'chrome-extension://clip/index.html?view=floating&tabId=7'};
const scope = {caseToken:'case-1', revision:3, selection:patient};
const row = {iolPower:'22.50', predictedRefraction:'0', highlighted:true};
const group = {eye:'OS',formula:'PEARL-DGS',lensModel:'Synthetic',inputEcho:{al:'25.12'},rows:[row]};

function fixture({values = {}, history = createMemoryResultStore()} = {}) {
  const calls = [];
  let id = 0, url = form, documentId = 'form-document', session = scope, groups = [], imports = [];
  const tabs = new Map([
    [7, {id:7, status:'complete', url:form}],
    [8, {id:8, status:'complete', url:results, openerTabId:7}],
  ]);
  const mock = {
    runtime: {id:'clip', getManifest:()=>({version:'0.5.0'}), sendMessage:async () => {}},
    storage: {session: {
      get: async key => ({[key]: structuredClone(values[key])}),
      set: async items => Object.assign(values, structuredClone(items)),
      remove: async key => { delete values[key]; },
    }},
    scripting: {executeScript: async request => {
      calls.push(request);
      return [{frameId:0, documentId}];
    }},
    tabs: {
      get: async tabId => tabs.get(tabId),
      sendMessage: async (tabId, request, options) => {
        calls.push({tabId, request, options});
        return {ok:true, sample:{url, siteId:'solver-regular', groups, observedForm:{OD:{al:'23.5'},OS:{al:'25.12'}}}};
      },
    },
  };
  const service = createResultService(mock, {
    readSession: async () => session,
    readImports: async () => imports,
    readLibrary: async () => ({patients:[{id:'p1',measurements:[{id:'m1'}]}]}),
    history, newId: () => `id-${++id}`, now: () => date,
  });
  return {
    service, values, calls, history, tabs,
    request: (action, extra, sender = panel) => service.request({type:`biometry:results:${action}`,tabId:7,...extra},sender),
    sample: value => ({url,siteId:'solver-regular',groups:value,observedForm:{OS:{al:'25.15'}}}),
    page: extra => ({id:'clip',frameId:0,documentId,tab:{id:7,url},url,...extra}),
    navigate(next) {
      documentId = 'result-document';
      url = next;
      tabs.get(7).url = next;
    },
    setGroups(value) {groups = value;},
    setImports(...ids) {imports = ids.map(id => ({id}));},
    setSession(value) {session = value;},
    switchCase() {session = {...scope,caseToken:'new-case',selection:{patientId:'unrelated'}};},
  };
}

const temporary = {...scope, selection: undefined, importId: 'temp-1'};
const echo = {al:'25.12',k1:'43.2',k2:'44.1'};
const matched = {...group, inputEcho: echo};
const paste = (f, options = {}) => f.service.watchAfterPaste({
  tabId: 7, documentId:'form-document', siteId:'solver-regular', eye:'OS', session:scope,
  rows: [
    ...Object.entries(echo).map(([key,value]) => ({key,value,eye:'OS',status:'filled'})),
    {key:'patient.patientId',value:'PRIVATE',eye:'OS',status:'filled'},
    {key:'acd',value:'3.21',eye:'OS',status:'rejected'},
  ], ...options,
});
function observe(f, groups, tabId = 7) {
  const {nonce} = f.values['biometryResultWatch:' + tabId];
  const sample = {...f.sample(groups),observedForm:{}};
  return f.request('observed',{nonce,sample},f.page({tab:{id:tabId}}));
}

test('paste watch binds only the applied eye and values, not a subsequent editor selection', async () => {
  const f = fixture();
  assert.equal((await f.service.beforePaste(7)).watching,false);
  assert.equal(f.calls.length,0);
  await assert.rejects(paste(f,{documentId:'wrong'}),{code:'RESULT_DOCUMENT'});
  assert.equal((await paste(f,{rows:[{key:'patient.name',status:'filled',value:'PRIVATE'}]})).watching,false);
  assert.equal((await paste(f)).watching,true);
  assert.doesNotMatch(JSON.stringify(f.values),/PRIVATE|3\.21/);
  assert.doesNotMatch(JSON.stringify(f.calls),/case-1|p1|25\.12/);
  assert.equal(f.calls.at(-1).request.captureExisting,false);
  f.switchCase();
  await observe(f,[matched]);
  const [confirmed] = (await f.request('list',{filter:{...patient,status:'confirmed'}})).runs;
  assert.deepEqual(confirmed.association,{...patient,status:'confirmed',automatic:true});
  assert.deepEqual(confirmed.pastedForm,{OD:{},OS:echo});
  assert.equal(confirmed.pastedEye,'OS');
  assert.equal((await f.request('list',{filter:{...patient,measurementId:'m2'}})).runs.length,0);
  await observe(f,[group]);
  assert.equal((await f.request('list',{filter:{...patient,status:'pending'}})).runs.length,1);
  f.setGroups([matched]);
  const manual = (await f.request('capture')).run;
  assert.deepEqual(manual.association,{...patient,status:'pending'});
  await f.service.beforePaste(7);
  assert.equal((await f.request('status')).watching,false);
});

test('mixed eyes, contradictory echoes and changed pre-calculation values never auto-link', async () => {
  const f = fixture();
  await paste(f);
  await observe(f,[matched,{...matched,eye:'OD'}]);
  await observe(f,[{...matched,inputEcho:{...echo,k1:'43.3'}}]);
  await observe(f,[{...matched,eye:null}]);
  await observe(f,[matched,group]);
  const {nonce} = f.values['biometryResultWatch:7'];
  await f.request('form-before',{nonce,sample:f.sample([])},f.page());
  await observe(f,[matched]);
  assert.equal((await f.request('list',{filter:{status:'unlinked'}})).runs.length,3);
  assert.equal((await f.request('list',{filter:{status:'pending'}})).runs.length,2);
  assert.equal((await f.request('list',{filter:{status:'confirmed'}})).runs.length,0);
});

test('bilateral watches verify each eye separately including shared inputs', async () => {
  const f = fixture();
  const right = {al:'23.50', k1:'41.20', k2:'42.00'};
  const rows = Object.entries({OD:right, OS:echo}).flatMap(([eye, values]) =>
    Object.entries(values).map(([key,value]) => ({eye,key,value,status:'filled'})));
  rows.push({eye:'shared',sourceEyes:['OD','OS'],key:'target',value:'0',status:'filled'});
  await paste(f,{eye:'OU',rows});
  const od = {...group,eye:'OD',inputEcho:right,targetRefraction:'0.00'};
  await observe(f,[od,matched]);
  await observe(f,[{...od,targetRefraction:'-1.00'},matched]);
  const [confirmed] = (await f.request('list',{filter:{status:'confirmed'}})).runs;
  assert.equal(confirmed.pastedForm.OD.target,'0');
  assert.equal(confirmed.pastedForm.OS.target,'0');
  assert.equal((await f.request('list',{filter:{status:'unlinked'}})).runs.length,1);
});

test('explicit tab watcher stays active through new pastes but drops the previous identity', async () => {
  const f = fixture();
  await f.request('watch',{enabled:true});
  assert.equal((await f.service.beforePaste(7)).watching,true);
  await observe(f,[group]);
  assert.equal((await f.request('list')).runs[0].association.status,'unlinked');
  await paste(f,{manual:true});
  await observe(f,[matched]);
  assert.equal((await f.request('list')).runs[0].association.status,'confirmed');
  assert.equal((await f.service.beforePaste(7)).watching,true);
  assert.equal((await f.request('status')).watching,true);
});

test('temporary manual links can be confirmed, transferred to saved exams or detached on removal', async () => {
  const f = fixture();
  f.setImports('temp-1','temp-2');
  f.setSession(temporary);
  f.setGroups([matched]);
  const {run} = await f.request('capture');
  const active = {status:'pending',importId:'temp-1',patientId:'',measurementId:''};
  assert.deepEqual(run.association,active);
  const confirmation = {id:run.id,caseToken:temporary.caseToken,revision:temporary.revision};
  await f.request('confirm-association',confirmation);
  await f.request('choices',{id:run.id,choices:[{groupIndex:0,rowIndex:0}]});
  assert.equal((await f.request('list',{filter:{importId:'temp-1',status:'confirmed'}})).runs.length,1);
  f.setSession({...temporary,importId:'temp-2'});
  const second = (await f.request('capture')).run;
  f.setImports('temp-2');
  await f.service.remapImports(['temp-1'],{patientId:'p1',measurementIds:['m1']});
  const saved = await f.history.get(run.id);
  assert.deepEqual(saved.association,{...patient,status:'confirmed'});
  assert.deepEqual(saved.choices,[{groupIndex:0,rowIndex:0}]);
  await f.service.remapImports(['temp-2']);
  f.setImports();
  assert.equal((await f.history.get(second.id)).association.status,'unlinked');
  await assert.rejects(f.request('confirm-association',confirmation),{code:'RESULT_SELECTION'});
  assert.equal((await f.request('list',{filter:{status:'unlinked'}})).runs.length,1);
});

test('archive updates in-flight runs, old paste watches and result tabs opened from them', async () => {
  const f = fixture();
  f.setImports('temp-1');
  await paste(f,{session:temporary});
  f.switchCase();
  const observed = observe(f,[matched]);
  const archive = f.service.remapImports(['temp-2','temp-1'],{patientId:'p1',measurementIds:['m2','m1']});
  await Promise.all([observed,archive]);
  f.setImports();
  f.navigate(results);
  await f.service.reconnect(7,{status:'complete'},f.tabs.get(7));
  await f.service.reconnect(8,{status:'complete'},f.tabs.get(8));
  await observe(f,[matched]);
  await observe(f,[matched],8);
  const {runs} = await f.history.list();
  assert.equal(runs.length,3);
  for (const run of runs) assert.deepEqual(run.association,{...patient,status:'confirmed',automatic:true});
  assert.equal((await f.request('list',{filter:{importId:'temp-1'}})).runs.length,0);
});

test('a removed temporary exam stays unlinked if its old watch later captures matching values', async () => {
  const f = fixture();
  f.setImports('temp-1');
  await paste(f,{session:temporary});
  await observe(f,[matched]);
  f.setImports();
  await f.service.remapImports(['temp-1']);
  await observe(f,[{...matched,rows:[{...row,iolPower:'22.00'}]}]);
  const {runs} = await f.history.list();
  assert.equal(runs.length,2);
  for (const run of runs) assert.deepEqual(run.association,{status:'unlinked',patientId:'',measurementId:''});
});

test('expired imports are unlinked before pagination and can be manually reassigned', async () => {
  const f = fixture();
  f.setSession(temporary);
  f.setImports('temp-1');
  f.setGroups([matched]);
  const {run} = await f.request('capture');
  await f.request('capture');
  const restarted = fixture({history:f.history});
  const first = await restarted.request('list',{filter:{status:'unlinked'},pageSize:1});
  assert.ok(first.cursor);
  assert.deepEqual(first.runs[0].association,{status:'unlinked',patientId:'',measurementId:''});
  assert.equal((await restarted.request('list',{filter:{importId:'temp-1'}})).runs.length,0);
  const linked = await restarted.request('confirm-association',{id:run.id,caseToken:scope.caseToken,revision:scope.revision});
  assert.deepEqual(linked.association,{...patient,status:'confirmed'});
});

test('a failed archive migration reports a warning and a same-session retry preserves the correct link', async () => {
  const f = fixture();
  f.setSession(temporary);
  f.setImports('temp-1');
  f.setGroups([matched]);
  const {run} = await f.request('capture');
  const remap = f.history.remapImports;
  f.history.remapImports = async () => {throw new Error('quota');};
  const archive = () => f.service.remapImports(['temp-1'],{patientId:'p1',measurementIds:['m1']});
  await assert.rejects(archive(),{code:'RESULT_REMAP'});
  const restarted = fixture({values:f.values,history:f.history});
  assert.equal((await restarted.request('list',{filter:patient})).runs.length,1);
  f.history.remapImports = remap;
  await archive();
  assert.deepEqual((await f.history.get(run.id)).association,{...patient,status:'pending'});
});

test('result route aliases never authorize the calculator fill bridge', () => {
  assert.equal(matchResultSite(results).id, 'solver-regular');
  assert.equal(matchSite(results), undefined);
  assert.equal(matchResultSite('https://www.cookeformula.com/PrintPreview').id, 'cooke');
  assert.equal(matchResultSite('https://iolsolver.com/results-admin'), undefined);
  assert.equal(matchResultSite('https://iolsolver.com.evil.example/result_regular'), undefined);
  assert.equal(matchResultSite('https://user@iolsolver.com/regular'), undefined);
  assert.equal(sameResultSiteOrigin(form, 'https://iolsolver.com/result_toric'), true);
  assert.equal(sameResultSiteOrigin('https://iolsolver.com/unrelated', results), false);
});

test('a visible result inside a form with a named hidden control is still readable', () => {
  const dom = new JSDOM('<form><input name="hidden"><table id="result"><tr><td>21.0</td></tr></table></form>');
  const form = dom.window.document.forms[0];
  const table = dom.window.document.getElementById('result');
  // Emulate Chromium's named-form-property lookup in the DOM test runtime.
  Object.defineProperty(form, 'hidden', {value: form.elements.namedItem('hidden')});
  assert.equal(isResultVisible(table), true);
  form.setAttribute('hidden', '');
  assert.equal(isResultVisible(table), false);
  dom.window.close();
});

test('automatic capture stays attached across same-site result navigation and rejects stale or spoofed messages', async () => {
  const f = fixture();
  assert.equal((await f.request('watch',{enabled:true})).watching, true);
  const {nonce} = f.values['biometryResultWatch:7'];
  await assert.rejects(f.request('list',{},f.page()),{code:'RESULT_SENDER'});
  await assert.rejects(f.request('capture',{tabId:8}),{code:'RESULT_TAB'});
  await assert.rejects(f.request('observed',{nonce:'stranger',sample:f.sample([group])},f.page()),{code:'RESULT_WATCH'});
  await assert.rejects(f.request('observed',{nonce,sample:f.sample([group])},f.page({frameId:8})),{code:'RESULT_SENDER'});

  await f.request('form-before',{nonce,sample:f.sample([])},f.page());
  f.navigate(results);
  await f.service.reconnect(7,{status:'complete'},f.tabs.get(7));
  assert.ok(f.calls.some(item => item.request?.captureExisting && item.options.documentId==='result-document'));
  await assert.rejects(f.request('observed',{nonce,sample:f.sample([group])},f.page({documentId:'form-document'})),{code:'RESULT_WATCH'});
  // A SPA's MessageSender may still identify the original calculator URL.
  await assert.rejects(f.request('observed',{nonce,sample:f.sample([group])},f.page({url:'https://evil.example/regular'})),{code:'RESULT_SENDER'});
  assert.ok((await f.request('observed',{nonce,sample:f.sample([group])},f.page({url:form}))).saved);
  const next = structuredClone(group);
  next.rows[0].siteSelected = true;
  assert.ok((await f.request('observed',{nonce,sample:f.sample([next])},f.page())).duplicate);
  const page = await f.request('list');
  assert.equal(page.runs.length,1);
  assert.equal(page.runs[0].association.status,'pending');
  assert.deepEqual(page.runs[0].preCalculationForm.OS,{al:'25.15'});
  assert.deepEqual(page.runs[0].observedForm.OS,{al:'25.15'});
  assert.equal(page.runs[0].groups[0].inputEcho.al,'25.12');
  assert.equal(page.runs[0].groups[0].rows[0].predictedRefraction,'0');
});

test('new calculations after a case switch remain unlinked, and user choices stay separate', async () => {
  const f = fixture();
  await f.request('watch',{enabled:true});
  const {nonce} = f.values['biometryResultWatch:7'];
  f.switchCase();
  await f.request('observed',{nonce,sample:f.sample([group])},f.page());
  const [run] = (await f.request('list')).runs;
  assert.equal(run.association.status,'unlinked');
  await assert.rejects(f.request('confirm-association',{id:run.id,caseToken:'case-1',revision:3}),{code:'RESULT_SELECTION'});
  const marked = await f.request('choices',{id:run.id,choices:[{groupIndex:0,rowIndex:0}]});
  assert.deepEqual(marked.choices,[{groupIndex:0,rowIndex:0}]);
  assert.equal(marked.groups[0].rows[0].siteSelected,undefined);
  await assert.rejects(f.request('choices',{id:run.id,choices:[{groupIndex:0,rowIndex:1}]}));

  await f.request('watch',{enabled:false});
  assert.equal((await f.request('status')).watching,false);
  await assert.rejects(f.request('observed',{nonce,sample:f.sample([group])},f.page()),{code:'RESULT_WATCH'});
  assert.equal(await f.request('remove',{id:run.id}),true);
  assert.equal((await f.request('list')).runs.length,0);
});

test('manual capture, confirmed links, and paged filtering preserve independent runs', async () => {
  const f = fixture();
  f.setGroups([group]);
  const first = (await f.request('capture')).run;
  const second = (await f.request('capture')).run;
  assert.notEqual(first.id,second.id);
  const updated = await f.request('confirm-association',{id:first.id,caseToken:'case-1',revision:3});
  assert.equal(updated.association.status,'confirmed');
  const page = await f.request('list',{filter:{eye:'OS',patientId:'p1'},pageSize:1});
  assert.equal(page.runs.length,1);
  assert.ok(page.cursor);
  assert.equal((await f.request('list',{cursor:page.cursor,filter:{eye:'OS',patientId:'p1'}})).runs.length,1);
  assert.equal((await f.request('list',{filter:{eye:'OD'}})).runs.length,0);
});

test('result data excludes URL identifiers and rejects mixed text cells', () => {
  const sanitized = normalizeResultGroups([{...group,eye:'OU',rows:[
    {iolPower:'label 22',predictedRefraction:'NaN'}, {iolPower:'20',predictedRefraction:'-0.5',lensModel:'=DANGEROUS'},
  ]}]);
  assert.equal(sanitized[0].eye,null);
  assert.equal(sanitized[0].rows.length,1);
  const run = createResultRun({sample:{groups:sanitized}, site: matchResultSite(results),
    pageUrl: results+'?sensitive=1#tab',trigger:'manual',id:'1',now:date,adapterVersion:'0.5.0'});
  assert.equal(run.pageUrl,results);
  assert.match(resultCsvHeader(),/predicted_refraction_D/);
  assert.match(resultCsvRows(run)[0],/'=DANGEROUS/);
  assert.match(resultCsvRows(run)[0],/,-0\.5,/);
});
