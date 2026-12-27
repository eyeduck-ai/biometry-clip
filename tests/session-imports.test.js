import assert from 'node:assert/strict';
import test from 'node:test';
import { createEditor } from '../src/editor-state.js';
import { emptyCase } from '../src/model.js';
import { createSessionStore, IMPORTS_KEY, SESSION_KEY } from '../src/session-store.js';

const guard = ({caseToken, revision}) => ({caseToken, revision});
function measurement(patientId = '', eye = 'OD', al = '23.45') {
  const data = emptyCase();
  data.patient.patientId = patientId;
  data.eyes[eye].al = al;
  return {label: 'Synthetic', source: 'VGHKS-bot', measuredAt: '2026-11-01T00:00:00.000Z', data};
}
function fixture() {
  const values = {}, writes = [];
  let fail = false;
  const storage = {
    get: async () => structuredClone(values),
    set: async next => {
      if (fail) { fail = false; throw new Error('quota'); }
      writes.push(Object.keys(next));
      Object.assign(values, structuredClone(next));
    },
  };
  return {values, writes, storage, store: createSessionStore(storage), failNext: () => {fail = true;}};
}

test('staging preserves each report independently, including repeated and missing identifiers', async () => {
  const {store, writes, values} = fixture();
  const initial = await store.read();
  const prior = await store.selectFrom(initial.caseToken, initial.revision, () => ({
    data: measurement('OLD').data, selection: {patientId: 'saved', measurementId: 'past'},
  }));
  const source = measurement('A', 'OS');
  source.data.report = {schema_version: '1.2', workflow: 'synthetic', eyes: {}, raw_text: 'PRIVATE'};
  const active = await store.stageImports({...guard(prior), measurements: [source, measurement('A'), measurement()]});
  assert.deepEqual(writes.at(-1).sort(), [IMPORTS_KEY, SESSION_KEY, 'biometryCase'].sort());
  assert.equal(active.selection, undefined);
  assert.equal(active.data.activeEye, 'OS');
  assert.deepEqual(active.data.eyes.OD, {});
  assert.equal(active.data.report.workflow, 'synthetic');
  assert.ok(!JSON.stringify(values).includes('PRIVATE'));
  const first = await store.loadImports();
  assert.deepEqual(first[0].data, active.data);
  assert.equal(first[0].id, active.importId);
  assert.equal(first[0].measuredAt, source.measuredAt);
  assert.equal(new Set(first.map(item => item.id)).size, 3);
  assert.deepEqual(first.map(item => item.data.patient.patientId), ['A', 'A', '']);
  const next = await store.stageImports({...guard(active), measurements: [measurement()]});
  const all = await store.loadImports();
  assert.equal(all[0].id, next.importId);
  assert.equal(next.data.patient.patientId, '');
  assert.equal(next.data.report, undefined);
  assert.deepEqual(all.slice(1), first);
  all[0].data.patient.name = 'Mutated copy';
  assert.equal((await store.loadImports())[0].data.patient.name, '');
});

test('simultaneous patches update the selected import only and edits survive a worker restart', async () => {
  const {store, storage} = fixture();
  const active = await store.stageImports({...guard(await store.read()), measurements: [measurement('A'), measurement('B')]});
  const [, other] = await store.loadImports();
  await Promise.all([
    store.patch({patient: {name: 'Edited'}, eyes: {OD: {al: '24.50'}}}, active.caseToken),
    store.patch({eyes: {OS: {target: '-'}}}, active.caseToken),
  ]);
  const restarted = createSessionStore(storage);
  const latest = await restarted.read();
  assert.equal(latest.importId, active.importId);
  assert.equal(latest.data.patient.name, 'Edited');
  assert.equal(latest.data.eyes.OD.al, '24.50');
  assert.equal(latest.data.eyes.OS.target, '-');
  const [edited, untouched] = await restarted.loadImports();
  assert.deepEqual(edited.data, latest.data);
  assert.deepEqual(untouched, other);
  const switched = await restarted.selectImport({...guard(latest), id: other.id});
  await assert.rejects(restarted.patch({eyes: {OD: {al: '28'}}}, latest.caseToken), {code: 'CASE_CHANGED'});
  assert.deepEqual(switched.data, other.data);
  const cleared = await restarted.clear(switched.caseToken);
  assert.equal(cleared.importId, undefined);
  const restored = await restarted.selectImport({...guard(cleared), id: edited.id});
  assert.deepEqual(restored.data, latest.data);
  const saved = await restarted.selectFrom(restored.caseToken, restored.revision, () => ({
    data: measurement('Saved', 'OS').data, selection: {patientId: 'saved', measurementId: 'm'},
  }));
  assert.equal(saved.data.activeEye, 'OS');
  assert.equal(saved.importId, undefined);
  await restarted.patch({patient: {name: 'Local draft'}}, saved.caseToken);
  assert.deepEqual(await restarted.loadImports(), [edited, other]);
});

test('failed writes, malformed imports and stale actions cannot lose earlier imports or replace the draft', async () => {
  const {store, values, failNext} = fixture();
  const active = await store.stageImports({...guard(await store.read()), measurements: [measurement('A')]});
  const before = structuredClone(values), id = active.importId;
  const stage = (...measurements) => store.stageImports({...guard(active), measurements});
  await assert.rejects(stage(measurement('B'), {data: emptyCase()}));
  await assert.rejects(stage(measurement('B'), measurement('C', 'OD', '-1')));
  const bad = measurement('A');
  bad.data.report = {schema_version: '1.2', workflow: 'test', eyes: {}, patient_id: {
    status: 'unverified', verification_status: 'unverified', data_status: 'present', candidate_value: 'B',
  }};
  await assert.rejects(stage(bad), {code: 'PATIENT_MISMATCH'});
  await assert.rejects(store.removeImports({...guard(active), ids: [id, id]}), {code: 'IMPORT_CHANGED'});
  await assert.rejects(store.removeImports({...guard(active), ids: [id, 'missing']}), {code: 'IMPORT_CHANGED'});
  for (const action of ['selectImport', 'stageImports', 'removeImports']) {
    const options = {id, ids: [id], measurements: [measurement()]};
    await assert.rejects(store[action]({...options, ...guard(active), revision: 0}), {code: 'REVISION_CHANGED'});
    await assert.rejects(store[action]({...options, ...guard(active), caseToken: 'stale'}), {code: 'CASE_CHANGED'});
  }
  for (const action of [
    () => stage(measurement('B')),
    () => store.patch({patient: {name: 'Edit'}}, active.caseToken),
    () => store.removeImports({...guard(active), ids: [id]}),
  ]) {
    failNext();
    await assert.rejects(action(), /quota/);
    assert.deepEqual(await store.read(), active);
    assert.deepEqual(await store.loadImports(), before[IMPORTS_KEY]);
    assert.deepEqual(values, before);
  }
});

test('deleting an inactive import leaves the selection intact and removing the active one clears the draft', async () => {
  const {store} = fixture();
  const active = await store.stageImports({...guard(await store.read()), measurements: [measurement('A'), measurement('B')]});
  const [a, b] = await store.loadImports();
  const otherRemoved = await store.removeImports({...guard(active), ids: [b.id]});
  assert.equal(otherRemoved.importId, a.id);
  assert.equal(otherRemoved.caseToken, active.caseToken);
  assert.deepEqual(await store.loadImports(), [a]);
  const removed = await store.removeImports({...guard(otherRemoved), ids: [a.id]});
  assert.notEqual(removed.caseToken, active.caseToken);
  assert.equal(removed.importId, undefined);
  assert.deepEqual(removed.data, emptyCase());
  assert.deepEqual(await store.loadImports(), []);
});

test('archiving distinguishes a failed local save from successful save with failed session cleanup', async () => {
  const {store, failNext} = fixture();
  const active = await store.stageImports({...guard(await store.read()), measurements: [measurement('A'), measurement('B')]});
  const entries = await store.loadImports(), options = {...guard(active), ids: [entries[1].id]};
  const archive = {patientId: 'saved', measurementIds: ['m'], importedCount: 1};
  await assert.rejects(store.archiveImports(options, async () => {throw new Error('library full');}), /library full/);
  failNext();
  const result = await store.archiveImports(options, async selected => {
    assert.deepEqual(selected, [entries[1]]);
    return archive;
  });
  assert.deepEqual(result, {...archive, cleanupFailed: true});
  assert.deepEqual(await store.read(), active);
  assert.deepEqual(await store.loadImports(), entries);
  const success = await store.archiveImports(options, async () => archive);
  assert.equal(success.session.importId, active.importId);
  assert.deepEqual(await store.loadImports(), [entries[0]]);
});

test('the preview files temporary records in requested order and activates the corresponding saved measurement', async t => {
  const api = await import('../src/platform.js?preview-imports');
  const editor = createEditor(api);
  t.after(() => editor.dispose());
  await editor.init();
  const lists = [];
  const stop = api.subscribeImports(entries => lists.push(entries));
  t.after(stop);
  const active = await api.stageImports({...guard(await api.loadData()), measurements: [
    measurement('A', 'OS', '24.10'), measurement('A', 'OD', '25.20'), measurement('B'),
  ]});
  const [first, second, third] = await api.loadImports();
  assert.equal(editor.importId, first.id);
  assert.deepEqual(await api.loadLibrary(), {version: 1, revision: 0, patients: []});
  const saved = await api.importMeasurements({
    ...guard(active), importIds: [second.id, first.id], expectedLibraryRevision: 0,
    patient: {patientId: 'A', name: 'Synthetic A'},
  });
  assert.deepEqual(lists.at(-1), [third]);
  assert.equal(editor.importId, null);
  assert.equal(editor.eye, 'OS');
  assert.equal(editor.data.patient.name, 'Synthetic A');
  assert.equal(editor.data.eyes.OS.al, '24.10');
  assert.deepEqual(editor.selection, {patientId: saved.patientId, measurementId: saved.measurementIds[1]});
  editor.edit({eyes: {OS: {al: '24.20'}}});
  await editor.flush();
  assert.equal((await api.loadLibrary()).patients[0].measurements[1].eyes.OS.al, '24.10');
  assert.deepEqual(await api.loadImports(), [third]);
});

test('two extension panels observe the same temporary list and current case without a local write or tab message', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'chrome');
  let editorA, editorB;
  t.after(() => {
    editorA?.dispose();
    editorB?.dispose();
    if (previous) Object.defineProperty(globalThis, 'chrome', previous);
    else delete globalThis.chrome;
  });
  const id = 'test-extension', listeners = new Set(), values = {};
  const sender = {id, url: 'chrome-extension://test-extension/index.html?view=floating&tabId=42'};
  let receive;
  const request = (message, from = sender) => new Promise(resolve => receive(message, from, resolve));
  const chrome = {
    runtime: {id, sendMessage: request, onMessage: {addListener: fn => {receive = fn;}}, onInstalled: {addListener() {}}},
    action: {onClicked: {addListener() {}}}, tabs: {},
    storage: {
      local: {setAccessLevel: async () => {}, get: async () => ({})},
      session: {
        setAccessLevel: async () => {}, get: async () => structuredClone(values),
        set: async next => {
          Object.assign(values, structuredClone(next));
          const changes = Object.fromEntries(Object.entries(next).map(([key, newValue]) => [key, {newValue}]));
          for (const listener of listeners) listener(changes, 'session');
        },
      },
      onChanged: {addListener: fn => listeners.add(fn), removeListener: fn => listeners.delete(fn)},
    },
  };
  Object.defineProperty(globalThis, 'chrome', {value: chrome, configurable: true});
  await import('../src/background.js?temporary-imports');
  const denied = await request({type: 'biometry:session:load-imports'}, {id, url: 'https://iolsolver.com/regular'});
  assert.equal(denied.code, 'UNTRUSTED_SENDER');
  const a = await import('../src/platform.js?panel-a'), b = await import('../src/platform.js?panel-b');
  editorA = createEditor(a);
  editorB = createEditor(b);
  await Promise.all([editorA.init(), editorB.init()]);
  const history = [], stop = b.subscribeImports(list => history.push(list));
  const first = await a.stageImports({...guard(await a.loadData()), measurements: [measurement('A', 'OS'), measurement('B')]});
  assert.equal(editorB.importId, first.importId);
  assert.equal(editorB.selection, null);
  assert.equal(editorB.eye, 'OS');
  editorB.edit({eyes: {OS: {al: '24.01'}}});
  await editorB.flush();
  assert.equal(editorA.data.eyes.OS.al, '24.01');
  assert.deepEqual(history.at(-1), await a.loadImports());
  const [, second] = history.at(-1);
  const switched = await b.selectImport({...guard(await b.loadData()), id: second.id});
  assert.equal(editorA.eye, 'OD');
  assert.equal(editorA.importId, second.id);
  assert.equal(editorA.data.patient.patientId, 'B');
  stop();
  await a.removeImports({...guard(switched), ids: [first.importId, second.id]});
  assert.equal(history.length, 2);
  assert.deepEqual(await b.loadImports(), []);
  assert.deepEqual(editorB.data, emptyCase());
});
