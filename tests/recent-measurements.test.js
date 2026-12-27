import assert from 'node:assert/strict';
import test from 'node:test';
import {createEditor} from '../src/editor-state.js';
import {emptyCase} from '../src/model.js';
import {createSessionStore, SESSION_KEY} from '../src/session-store.js';

const ref = (patientId, measurementId) => ({patientId, measurementId});
const guard = editor => ({caseToken: editor.token, revision: editor.revision});
function measurement(al = '23.45') {
  const data = emptyCase();
  data.patient.patientId = 'QA-SYNTHETIC';
  data.eyes.OD.al = al;
  return {data};
}
function fixture(values = {}) {
  const storage = {
    get: async () => structuredClone(values),
    set: async next => Object.assign(values, structuredClone(next)),
  };
  const store = createSessionStore(storage);
  const select = (current, selection) => store.selectFrom(current.caseToken, current.revision, () => ({...measurement(), selection}));
  return {values, storage, store, select};
}

test('session retains only ten distinct internal measurement references, newest first', async () => {
  const {store, storage, values, select} = fixture();
  let current = await store.read();
  const refs = Array.from({length: 12}, (_, i) => ref('internal', 'm' + i));
  for (const selection of refs) current = await select(current, selection);
  assert.deepEqual(current.recentMeasurements, refs.slice(-10).reverse());
  current = await select(current, refs[5]);
  const expected = [refs[5], ...refs.slice(-10).reverse().filter(item => item !== refs[5])];
  assert.deepEqual(current.recentMeasurements, expected);
  assert.deepEqual(values[SESSION_KEY].recentMeasurements, expected);
  assert.equal(values.biometryCase.recentMeasurements, undefined);
  assert.deepEqual((await createSessionStore(storage).read()).recentMeasurements, expected);
  current = await select(current, ref('another', null));
  assert.deepEqual(current.recentMeasurements, expected);
  const cleared = await store.clear(current.caseToken);
  assert.deepEqual(cleared.recentMeasurements, expected);
});

test('older sessions seed the current selection and discard invalid or extra history fields', async () => {
  const selection = ref('internal', 'm1');
  const existing = {...measurement(), selection, caseToken: 'legacy', revision: 1};
  const older = fixture({[SESSION_KEY]: existing});
  assert.deepEqual((await older.store.read()).recentMeasurements, [selection]);
  const other = ref('other', 'm1');
  const history = [null, {}, ref('draft', null), ref('', 'x'), {...other, name: 'PRIVATE'}, other, selection];
  const {store} = fixture({[SESSION_KEY]: {...existing, recentMeasurements: history}});
  assert.deepEqual((await store.read()).recentMeasurements, [selection, other]);
});

test('failed and stale selections leave the last committed order intact', async () => {
  const {store, storage, select} = fixture();
  const first = await store.read(), active = await select(first, ref('p', 'a'));
  await assert.rejects(select(first, ref('p', 'b')), {code: 'CASE_CHANGED'});
  storage.set = async () => { throw new Error('quota'); };
  await assert.rejects(select(active, ref('p', 'c')), /quota/);
  assert.deepEqual(await store.read(), active);
});

test('two editors share saves and active archived measurements, never temporary imports or blank drafts', async t => {
  const api = await import('../src/platform.js?recent-measurements');
  const a = createEditor(api), b = createEditor(api);
  t.after(() => { a.dispose(); b.dispose(); });
  await Promise.all([a.init(), b.init()]);
  assert.deepEqual(a.recentMeasurements, []);
  const {patient} = await api.createPatient(measurement().data.patient);
  await api.activatePatient(patient.id, a.token, a.revision);
  a.edit({eyes: {OD: {al: '23.00'}}});
  await a.flush();
  const saved = await api.saveMeasurement({...guard(a), patientId: patient.id});
  assert.deepEqual(b.recentMeasurements, []);
  const first = ref(patient.id, saved.measurement.id);
  await api.selectMeasurement(first.patientId, first.measurementId, b.token, b.revision);
  assert.deepEqual(a.recentMeasurements, [first]);
  await api.stageImports({...guard(a), measurements: [measurement(), measurement('24.10')]});
  const entries = await api.loadImports();
  await api.selectImport({...guard(b), id: entries[1].id});
  assert.deepEqual(a.recentMeasurements, [first]);
  const archived = await api.importMeasurements({
    ...guard(a), patientId: patient.id, importIds: entries.map(item => item.id),
    expectedLibraryRevision: saved.library.revision,
  });
  const second = ref(patient.id, archived.measurementIds[1]);
  assert.deepEqual(a.recentMeasurements, [second, first]);
  assert.deepEqual(b.recentMeasurements, [second, first]);
  b.recentMeasurements[0].patientId = 'mutated';
  assert.deepEqual(b.recentMeasurements, [second, first]);
  assert.doesNotMatch(JSON.stringify(await api.loadLibrary()), /recentMeasurements/);
});
