import assert from 'node:assert/strict';
import test from 'node:test';
import {JSDOM} from 'jsdom';
import {createResultController} from '../src/result-controller.js';
import {createMemoryResultStore} from '../src/result-store.js';

const saved = {patientId: 'patient-1', measurementId: 'exam-1'};
const staged = {importId: 'temporary-1'};
const record = (id, selection, status = 'confirmed') => ({
  id, capturedAt: '2026-11-18T14:45:00Z', siteId: 'synthetic', siteName: 'Site ' + id,
  association: {...selection, status}, choices: [], observedForm: {OD: {}, OS: {}},
  groups: [{formula: 'Formula ' + id, eye: 'OD', lensModel: 'Synthetic IOL', inputEcho: {},
    rows: [{iolPower: '20.00', predictedRefraction: '0.00'}]}],
});
const waitFor = async predicate => {
  for (let i = 0; i < 80; i++) {
    if (predicate()) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.fail('Timed out while updating result history');
};

async function fixture(t, selection = saved, {hostTabId, pageSize} = {}) {
  const dom = new JSDOM('<main></main><dialog id="review-dialog"></dialog>');
  const previous = globalThis.document;
  globalThis.document = dom.window.document;
  const main = document.querySelector('main'), dialog = document.querySelector('dialog');
  const requests = [], notices = [], history = createMemoryResultStore();
  for (const run of [
    record('A', saved), record('B', saved), record('C', saved, 'pending'),
    record('D', {...saved, measurementId:'another'}), record('E', staged, 'pending'),
    record('F', {}, 'unlinked'), record('G', staged), record('H', staged),
  ]) await history.add(run);
  let deferred, token = 'case-1';
  const platform = {
    resultExtension: true,
    subscribeResults: () => () => {},
    resultTabs: async () => [{id: 3, active: true, siteName: 'Other'}, {id: 7, siteName: 'Host'}],
    resultRequest: async (action, params) => {
      requests.push({action, ...structuredClone(params)});
      if (action === 'list') {
        if (deferred) {
          const {promise, resolve} = deferred;
          deferred = null;
          resolve();
          await promise;
        }
        return history.list({...params, pageSize: pageSize || params.pageSize});
      }
      if (action === 'status') return {watching: false};
      if (action === 'watch') return {watching: params.enabled};
      if (action === 'confirm-association') return history.update(params.id, run =>
        ({...run, association: {...selection, status:'confirmed'}}));
      throw new Error('Unexpected ' + action);
    },
  };
  const redraw = () => {main.innerHTML = controller.markup(); controller.bind(main);};
  const patients = [{id: saved.patientId, patient: {patientId: '0007'}, measurements: [
    {id: saved.measurementId, measuredAt: '2026-10-04', eyes: {OD: {al: '24.50'}, OS: {al: '25.30'}}},
    {id: 'another', measuredAt: '2026-08-07', eyes: {OD: {al: '24.41'}, OS: {al: '25.15'}}},
  ]}];
  const imports = [
    {id: staged.importId, data: {patient: {patientId: '0012'}}},
    {id: 'temporary-2', data: {patient: {patientId: ' 0012 '}}},
    {id: 'temporary-3', data: {patient: {patientId: '0007'}}},
  ];
  const controller = createResultController({
    platform, sites: [], hostTabId, preferredTab: () => '3',
    patients: () => patients, imports: () => imports,
    currentSelection: () => selection, sessionGuard: () => ({caseToken: token, revision: 3}),
    isVisible: () => true, hasDialog: () => dialog.open, redraw,
    showDialog: (_, html) => {dialog.innerHTML = html; dialog.open = true;},
    closeDialog: () => {dialog.open = false;}, toast: message => notices.push(message), flush: async () => {},
  });
  document.addEventListener('click', controller.handleClick);
  document.addEventListener('change', controller.handleChange);
  t.after(() => {
    controller.dispose();
    dom.window.close();
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  await controller.refresh();
  const find = selector => document.querySelector(selector);
  const loaded = () => waitFor(() => find('.result-list-region').getAttribute('aria-busy') === 'false');
  return {
    find, requests, notices, controller, redraw, patients, imports, history,
    openById: id => {
      const button = document.createElement('button');
      button.dataset.resultAction = 'open';
      button.dataset.resultId = id;
      controller.handleClick({target: button});
      return dialog.open;
    },
    ids: () => [...main.querySelectorAll('.result-record')].map(button => button.dataset.resultId),
    click: async action => {find(`[data-result-action="${action}"]`).click(); await loaded();},
    change: async (key,value) => {
      const input = find(`[data-result-control="${key}"]`);
      input.value = value;
      input.dispatchEvent(new dom.window.Event('change', {bubbles:true}));
      await loaded();
    },
    switchTo: next => {selection = next; token += '-new'; redraw(); return controller.selectionChanged();},
    delayNext: () => {
      const waiting = Promise.withResolvers(), started = Promise.withResolvers();
      deferred = {promise:waiting.promise, resolve:started.resolve};
      return {release:waiting.resolve, started:started.promise};
    },
  };
}

test('current exam restricts both patient and measurement, separates pending links and waits for every page before comparing', async t => {
  const f = await fixture(t, saved, {pageSize: 1});
  assert.deepEqual(f.requests.find(item => item.action === 'list').filter, saved);
  assert.deepEqual(f.ids(), ['C']);
  assert.ok(f.find('.result-pending'));
  await f.click('more');
  assert.deepEqual(f.ids(), ['C','B']);
  assert.equal(f.find('.result-comparison-slot'), null);
  await f.click('complete');
  assert.deepEqual(f.ids(), ['C','B','A']);
  const comparison = f.find('.result-comparison');
  assert.match(comparison.textContent, /Formula A/);
  assert.match(comparison.textContent, /Formula B/);
  assert.doesNotMatch(comparison.textContent, /Formula [C-H]/);
  assert.equal(f.find('[data-result-action="complete"]'), null);
  await f.controller.refresh();
  assert.deepEqual(f.ids(), ['C','B','A']);
  f.find('.comparison-row [data-result-action="open"]').click();
  assert.ok(f.find('#review-dialog .result-output-table'));
});

test('old pages disappear synchronously on a selection change and a delayed reply cannot replace a temporary exam', async t => {
  const f = await fixture(t);
  await f.click('all');
  const hold = f.delayNext();
  const stale = f.controller.refresh();
  await hold.started;
  const switching = f.switchTo(staged);
  assert.deepEqual(f.ids(), []);
  assert.equal(f.find('[data-result-action=current]').getAttribute('aria-pressed'), 'true');
  await switching;
  hold.release();
  await stale;
  assert.deepEqual(f.ids(), ['E','H','G']);
  assert.doesNotMatch(f.find('.result-comparison').textContent, /Formula E/);
  f.find('.result-pending [data-result-action=open]').click();
  assert.match(f.find('.result-link-box').textContent, /0012/);
  assert.equal(f.find('[data-result-action=unlink]').disabled, false);
  f.find('[data-result-action=link]').click();
  await waitFor(() => f.requests.some(item => item.action === 'confirm-association'));
  assert.deepEqual(f.requests.at(-1), {action:'confirm-association', id:'E', caseToken:'case-1-new', revision:3});
});

test('patient-only drafts do not query all records and explicit all-record filters include unlinked, pending and temporary records', async t => {
  const f = await fixture(t,{patientId:saved.patientId});
  assert.equal(f.requests.some(item => item.action === 'list'), false);
  assert.deepEqual(f.ids(), []);
  await f.click('all');
  assert.equal(f.ids().length,8);
  assert.equal(f.find('.result-comparison'),null);
  await f.change('status','pending');
  assert.deepEqual(f.ids(),['E','C']);
  await f.change('patientId','import:'+staged.importId);
  assert.deepEqual(f.ids(),['E']);
  await f.change('status','unlinked');
  assert.deepEqual(f.ids(),['F']);
  await f.change('patientId',saved.patientId);
  assert.deepEqual(f.ids(),['D','C','B','A']);
});

test('floating capture and watch controls bind only to the host tab', async t=>{
  const f = await fixture(t, saved, {hostTabId:7});
  assert.equal(f.find('#result-target'),null);
  assert.equal(f.find('.result-current-site').textContent,'Host');
  await f.click('watch');
  await waitFor(() => f.find('[data-result-action=watch]').getAttribute('aria-pressed') === 'true');
  assert.deepEqual(f.requests.find(item=>item.action==='watch'),{action:'watch',tabId:7,enabled:true});
});

test('history loads all confirmed pages for the selected patient, including a patient-only selection', async t => {
  const f = await fixture(t, {patientId: saved.patientId}, {pageSize: 1});
  await f.click('history');
  assert.equal(f.controller.isHistory(), true);
  assert.equal(f.find('[data-result-action="history"]').getAttribute('aria-pressed'), 'true');
  const requests = f.requests.filter(item => item.action === 'list');
  assert.equal(requests.length, 4);
  for (const {filter} of requests.slice(0, 3)) assert.deepEqual(filter, {patientId: saved.patientId, status: 'confirmed'});
  assert.deepEqual(requests[3].filter, {importId: 'temporary-3', status: 'confirmed'});
  assert.equal(f.find('.history-view [data-result-action="more"]'), null);
  assert.equal(f.find('.history-view [data-result-action="export-json"]'), null);
  assert.equal(f.openById('C'), false, 'pending');
  assert.equal(f.openById('G'), false, 'temporary record with a different patient ID');
  assert.equal(f.openById('A'), true, 'oldest page');
  assert.match(f.find('#review-dialog').textContent, /Formula A/);
});

test('both starting points show confirmed predictions and readings together without changing storage or the current exam', async t => {
  const f = await fixture(t, saved, {pageSize: 1});
  f.imports[0].data = {patient: {patientId: ' 0007 '}, eyes: {OD: {al: '24.90'}}};
  f.imports[0].measuredAt = '2026-11-20';
  const original = structuredClone({patients: f.patients, imports: f.imports, page: await f.history.list()});
  for (const selection of [saved, staged]) {
    await f.switchTo(selection);
    await f.click('history');
    assert.equal(f.find('[data-measurement="al"] .history-mean').textContent, '24.70');
    assert.equal(f.find('#history-power').value, 'auto');
    assert.equal(f.find('.history-pair [data-history-pivot=power]'), null, 'these recordings have no target');
    f.find('.history-pair [data-history-pivot=formula]').click();
    assert.equal(f.find('#history-power').value, 'all');
    assert.equal(f.find('#review-dialog[open]'), null);
    assert.ok(f.find('.history-table [data-result-id="G"]'));
    assert.ok(f.find('.history-table [data-result-id="A"]'));
    assert.ok(!f.find('.history-table [data-result-id="E"]'), 'pending temporary link is excluded');
    await f.click('current');
    assert.deepEqual(f.ids(), selection === saved ? ['C'] : ['H']);
  }
  assert.deepEqual({patients: f.patients, imports: f.imports, page: await f.history.list()}, original);
});

test('a temporary identity change invalidates a mixed history before the next result refresh', async t => {
  const f = await fixture(t);
  f.imports[0].data.patient.patientId = '0007';
  await f.click('history');
  assert.ok(f.find('[data-history-exam][value="temporary:temporary-1"]'));
  f.imports[0].data.patient.patientId = '0012';
  assert.equal(f.openById('G'), false);
  await f.controller.refresh();
  assert.ok(!f.find('[data-history-exam][value="temporary:temporary-1"]'));
  assert.equal(f.openById('G'), false);
});

test('a delayed history response cannot publish partial statistics or supersede a changed patient', async t => {
  const f = await fixture(t, saved, {pageSize: 1});
  await f.click('history');
  const hold = f.delayNext();
  const stale = f.controller.refresh();
  await hold.started;
  assert.equal(f.find('.history-view .result-list-region').getAttribute('aria-busy'), 'true');
  assert.equal(f.openById('A'), false);
  await f.switchTo(staged);
  await f.click('history');
  const before = f.requests.length;
  hold.release();
  await stale;
  assert.equal(f.requests.length, before, 'old request stopped before its second page');
  const filters = f.requests.filter(req => req.filter?.importId && req.filter.status === 'confirmed');
  assert.deepEqual(filters.map(item => item.filter.importId), ['temporary-3', staged.importId, staged.importId, 'temporary-2']);
  assert.equal(f.openById('A'), false);
  assert.equal(f.openById('G'), true);
  assert.match(f.find('#review-dialog').textContent, /Formula G/);
});

test('history preserves eye and exam choices on refresh and clears them on a scope change', async t => {
  const f = await fixture(t);
  await f.history.update('A', run => ({...run, preCalculationForm: {OD: {target: '0'}}}));
  await f.click('history');
  const activeEye = () => f.find('[data-history-eye][aria-pressed=true]').dataset.historyEye;
  const earlier = () => f.find('[data-history-exam][value="saved:another"]');
  assert.equal(activeEye(), 'OD');
  f.find('[data-history-eye=OS]').click();
  earlier().click();
  await f.controller.refresh();
  assert.equal(activeEye(), 'OS');
  assert.equal(earlier().checked, false);
  await f.click('current');
  await f.click('history');
  assert.equal(activeEye(), 'OD');
  assert.equal(earlier().checked, true);
  f.find('.history-pair [data-history-pivot=power] [data-metric=iol]').click();
  assert.equal(f.find('[data-history-group=power]').getAttribute('aria-pressed'), 'true');
  assert.equal(f.find('#review-dialog[open]'), null);
  f.find('[data-history-summary]').click();
  f.find('.history-pair [data-result-action=open] [data-metric=se]').click();
  assert.ok(f.find('#review-dialog[open] .result-output-table'));
  assert.match(f.find('#review-dialog').textContent, /Formula A/);
});

test('history discards a failed pagination attempt, retries, and invalidates stale siblings even under the same selection', async t => {
  const f = await fixture(t, saved, {pageSize: 1});
  const list = f.history.list;
  f.history.list = params => params.cursor ? Promise.reject(new Error('page failed')) : list(params);
  await f.click('history');
  assert.ok(f.find('.history-view [role="alert"]'));
  assert.deepEqual(f.notices, ['page failed']);
  assert.equal(f.openById('D'), false, 'first page may not leak through');
  f.history.list = list;
  await f.click('refresh');
  assert.equal(f.find('.history-view [role="alert"]'), null);
  f.patients[0].measurements.pop();
  assert.equal(f.openById('D'), false, 'deleted sibling while the view was open');
  await f.controller.refresh();
  assert.equal(f.openById('D'), false, 'orphaned run stays out of the patient history');
  await f.click('current');
  assert.equal(f.controller.isHistory(), false);
  assert.deepEqual(f.ids(), ['C']);
});

test('JSON and CSV export page through the selected scope, and a changed exam cancels a delayed download', async t => {
  const f = await fixture(t, saved, {pageSize:1});
  const downloads = [];
  t.mock.method(URL, 'createObjectURL', blob => {downloads.push(blob); return 'blob:synthetic';});
  t.mock.method(document.defaultView.HTMLAnchorElement.prototype, 'click', () => {});
  const delay = setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => delay(fn, ms).unref());
  await f.click('export-json');
  await waitFor(() => downloads.length === 1);
  const backup = JSON.parse(await downloads[0].text());
  assert.deepEqual(backup.runs.map(run => run.id), ['C','B','A']);
  await f.click('all');
  await f.change('status', 'pending');
  await f.click('export-csv');
  await waitFor(() => downloads.length === 2);
  const csv = await downloads[1].text();
  assert.match(csv, /Formula E/);
  assert.match(csv, /Formula C/);
  assert.doesNotMatch(csv, /Formula [ABDFGH]/);
  const hold = f.delayNext();
  await f.click('export-json');
  await hold.started;
  await f.switchTo(staged);
  hold.release();
  await waitFor(() => f.notices.some(message => message.includes('請重新匯出')));
  assert.equal(downloads.length, 2);
});
