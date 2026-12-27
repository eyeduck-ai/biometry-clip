import assert from 'node:assert/strict';
import test from 'node:test';
import {exportLibraryDocument, parseInterchange} from '../src/interchange.js';
import {createLibraryService, createLibraryStore} from '../src/library-store.js';
import {createSessionStore} from '../src/session-store.js';

const savedAt = '2026-11-20T00:00:00.000Z';
const restoredAt = '2026-12-12T00:00:00.000Z';

function storage(values = {}) {
  return {
    get: async () => structuredClone(values),
    set: async patch => Object.assign(values, structuredClone(patch)),
  };
}

function computer(now, local = storage({settings: {apiKey: 'PRIVATE-KEY'}})) {
  // Independent profiles deliberately allocate overlapping internal IDs.
  let sequence = 0;
  const store = createLibraryStore(local, {now: () => now, newId: () => `local-${++sequence}`});
  const session = createSessionStore(storage());
  return {local, session, service: createLibraryService(store, session)};
}

function measurement(id, date, hash, od, os) {
  const field = (value, unit = null) => ({
    value, candidate_value: value, unit, status: 'verified', data_status: 'present', verification_status: 'cross_checked',
  });
  const {data} = parseInterchange({
    schema_version: 1, source: 'orders', documents: [{data: {
      schema_version: '1.2', source_sha256: hash.repeat(64), workflow: 'synthetic', verification_state: 'verified',
      patient_id: field(id), measurement_date: field(date), raw_text: 'PRIVATE-RAW-TEXT',
      eyes: {OD: {al: field(od, 'mm'), mean_k: field(44.25, 'D')}, OS: {al: field(os, 'mm')}},
    }}],
  });
  return {label: `合成測量 ${date}`, measuredAt: `${date}T03:00:00.000Z`, source: 'VGHKS-bot', data};
}

async function fileMeasurements({session, service}, name, measurements) {
  const {caseToken, revision} = await session.stageImports({...await session.read(), measurements});
  return service.importMeasurements({
    importIds: (await session.loadImports()).map(entry => entry.id),
    patient: {name}, caseToken, revision, expectedLibraryRevision: (await service.read()).revision,
  });
}

async function transfer(source, target) {
  const json = JSON.stringify(exportLibraryDocument(await source.service.read()), null, 2);
  assert.doesNotMatch(json, /PRIVATE-/);
  assert.equal(JSON.parse(json).schemaVersion, '1.4');
  const parsed = parseInterchange(json);
  assert.equal(parsed.kind, 'library');
  return target.service.importPatients(parsed.data.patients, (await target.service.read()).revision);
}

test('a JSON backup restores filed bilateral measurements and report summaries on a separate computer', async () => {
  const source = computer(savedAt), target = computer(restoredAt);
  await fileMeasurements(source, '合成甲', [
    measurement('00071', '2026-10-20', 'a', 23.45, 24.16),
    measurement('00071', '2026-11-17', 'b', 23.51, 24.22),
  ]);
  await fileMeasurements(source, '合成乙', [measurement('00082', '2026-11-19', 'c', 21.45, 22.16)]);
  await source.session.stageImports({
    ...await source.session.read(), measurements: [measurement('PRIVATE-UNFILED', '2026-11-20', 'd', 26.1, 27.2)],
  });
  const original = await source.service.read();
  const {imported} = await transfer(source, target);
  assert.equal(imported.length, 2);
  const reopened = computer(restoredAt, target.local);
  const {patients} = await reopened.service.read();
  assert.deepEqual(patients.map(p => [p.patient.patientId, p.measurements.length]), [['00071', 2], ['00082', 1]]);
  assert.deepEqual(await reopened.session.loadImports(), []);
  for (const [index, patient] of patients.entries()) {
    const previous = original.patients[index], mapping = imported[index];
    assert.equal(mapping.sourcePatientId, previous.id);
    assert.equal(mapping.patientId, patient.id);
    assert.deepEqual(patient.patient, previous.patient);
    for (const [i, item] of patient.measurements.entries()) {
      const before = previous.measurements[i];
      assert.deepEqual(mapping.measurements[i], {sourceMeasurementId: before.id, measurementId: item.id});
      assert.deepEqual(item, {...before, id: item.id, createdAt: restoredAt, updatedAt: restoredAt});
      const {caseToken, revision} = await reopened.session.read();
      const {data} = await reopened.service.selectMeasurement(patient.id, item.id, caseToken, revision);
      assert.deepEqual(data.eyes, before.eyes);
      assert.deepEqual(data.report, before.report);
      assert.equal(data.report.eyes.OD.mean_k.value, 44.25);
      assert.equal(data.patient.patientId, previous.patient.patientId);
    }
  }
  assert.deepEqual(await source.service.read(), original);
  assert.equal((await source.session.loadImports()).length, 1);
});

test('restoring the same backup twice appends new records even for matching chart numbers and colliding internal IDs', async () => {
  const source = computer(savedAt), target = computer(restoredAt);
  const saved = await fileMeasurements(source, '合成甲', [measurement('00071', '2026-11-17', 'a', 23.51, 24.22)]);
  const existing = await fileMeasurements(target, '合成乙', [measurement('00071', '2026-11-18', 'b', 21.45, 22.16)]);
  assert.equal(saved.patientId, existing.patientId);
  assert.deepEqual(saved.measurementIds, existing.measurementIds);
  const active = await target.session.read();
  await transfer(source, target);
  await transfer(source, target);
  const {patients} = await target.service.read();
  assert.deepEqual(patients[0], existing.library.patients[0]);
  assert.deepEqual(patients.map(p => p.patient.name), ['合成乙', '合成甲', '合成甲']);
  assert.ok(patients.every(p => p.patient.patientId === '00071' && p.measurements.length === 1));
  assert.equal(new Set(patients.flatMap(p => [p.id, p.measurements[0].id])).size, 6);
  assert.deepEqual(await target.session.read(), active);
});
