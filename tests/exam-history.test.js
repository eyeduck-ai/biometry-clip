import assert from 'node:assert/strict';
import test from 'node:test';
import {selectExamHistory, loadHistoryRuns} from '../src/exam-history.js';
import {createMemoryResultStore} from '../src/result-store.js';

const saved = {patientId: 'owner', measurementId: 'first'};
const temporary = {importId: 'first'};
const patient = {patientId: '0007', name: 'Synthetic'};
const eyes = {OD: {al: '23.50'}, OS: {al: '24.50'}};
const report = {measurement_date: {data_status: 'present', status: 'unverified', candidate_value: '2026-04-12'}};
const owner = {id: 'owner', patient, measurements: [
  {id: 'first', patient, eyes, report, source: 'Device', label: 'One'},
  {id: 'second', measuredAt: '2026-05-31T21:00:00Z', eyes},
  {id: 'third', createdAt: '2026-07-01T00:00:00Z', eyes},
]};
const patients = [owner, {...owner, id: 'other-owner'}];
const item = (id, patientId, name='Synthetic') => ({id, data: {patient: {patientId, name}, eyes}});
const imports = [
  {...item('first', '0007'), data: {patient, eyes, report}},
  item('second', ' 0007 ', 'Different label'),
  item('other', '0008'), item('no-id', ''), item('also-missing', ' '),
];
const run = (id, reference, status='confirmed') => ({
  id, capturedAt: '2026-10-04T05:07:13Z', association: {...reference, status},
});

test('duplicate public IDs keep saved history with its internal owner and include undated measurements and exams without runs', () => {
  const {exams, ownerKey} = selectExamHistory(saved, patients, imports);
  assert.deepEqual(exams.map(({id, date, current}) => [id, date, current]), [
    ['second', '2026-06-01', false], ['first', '2026-04-12', true], ['third', '', false],
  ]);
  assert.deepEqual(exams[1], {...saved, id: 'first', date: '2026-04-12', current: true,
    importId: '', eyes, label: 'One', source: 'Device', historyOwner: ownerKey, ambiguousOwner: true});
  const draft = selectExamHistory({patientId: 'owner', measurementId: null}, patients, imports);
  assert.deepEqual(draft.exams, exams.map(exam => ({...exam, current: false})));
  assert.equal(owner.measurements[0].id, 'first', 'sorting leaves library order unchanged');
});

test('ambiguous saved owners keep matching temporary exams separate and do not group missing IDs by name', () => {
  const {exams, ownerKey} = selectExamHistory(temporary, patients, imports);
  assert.deepEqual(exams.map(exam => exam.importId), ['first', 'second']);
  assert.deepEqual(exams[0], {...temporary, id: 'first', current: true, date: '2026-04-12',
    patientId: '', measurementId: '', eyes, source: '', label: '', historyOwner: ownerKey, ambiguousOwner: true});
  for (const importId of ['no-id', 'also-missing', 'gone'])
    assert.deepEqual(selectExamHistory({importId}, patients, imports).exams, []);
});

test('matching temporary and saved exams share one read-only history in both directions, even with colliding IDs', () => {
  const records = [owner], entries = [...imports, item('no-leading-zero', '7')];
  const before = structuredClone({records, entries});
  const left = selectExamHistory(saved, records, entries);
  const right = selectExamHistory(temporary, records, entries);
  assert.equal(left.ownerKey, right.ownerKey);
  assert.equal(left.key, right.key);
  assert.ok(left.ownerKey);
  for (const {exams} of [left, right]) {
    assert.equal(new Set(exams.map(exam => exam.id)).size, 5);
    assert.ok(exams.every(exam => exam.historyOwner === left.ownerKey && !exam.ambiguousOwner));
    assert.deepEqual(exams.map(exam => [exam.patientId, exam.measurementId, exam.importId]), [
      ['owner', 'second', ''], ['owner', 'first', ''], ['', '', 'first'], ['owner', 'third', ''], ['', '', 'second'],
    ]);
  }
  assert.deepEqual(left.exams.filter(exam => exam.current).map(exam => exam.measurementId), ['first']);
  assert.deepEqual(right.exams.filter(exam => exam.current).map(exam => exam.importId), ['first']);
  assert.deepEqual({records, entries}, before);
});

test('IDs are case-sensitive, legacy owners use consistent measurement IDs and conflicting sources cannot join', () => {
  const withId = {patient: {patientId: ' Z-001 '}};
  const conflict = {report: {patient_id: {value: 'Z-002'}}};
  const entry = item('current', 'Z-001');
  const entries = [entry, item('wrong-case', 'z-001'), {...item('conflict', 'Z-001'), data: {...withId, ...conflict}}];
  const legacy = {id: 'legacy', patient: {name: 'Synthetic'}, measurements: [{id: 'prior', ...withId}]};
  const fromImport = records => selectExamHistory({importId: 'current'}, records, entries).exams;
  assert.deepEqual(fromImport([legacy]).map(exam => exam.measurementId || exam.importId), ['prior','current']);
  const invalid = {...legacy, measurements: [{id: 'prior', ...withId, ...conflict}]};
  assert.deepEqual(fromImport([invalid]).map(exam => exam.importId), ['current']);
  assert.deepEqual(selectExamHistory({patientId: 'legacy'}, [invalid], entries).exams, []);
  const empty = {...legacy, measurements: [{id: 'no-owner-id'}]};
  assert.deepEqual(selectExamHistory({patientId: 'legacy'}, [empty], entries).exams.map(exam => exam.id), ['no-owner-id']);
  assert.deepEqual(fromImport([empty]).map(exam => exam.importId), ['current']);
  const duplicateInternal = fromImport([legacy, {...legacy, patient}]);
  assert.deepEqual(duplicateInternal.map(exam => exam.importId), ['current']);
  assert.equal(duplicateInternal[0].ambiguousOwner, true);
});

test('ambiguous links and conflicting report identities are excluded before any result request', async () => {
  const contradiction = {report: {patient_id: {candidate_value: '0008'}}};
  const moved = {...owner, measurements: [{...owner.measurements[0], ...contradiction}, owner.measurements[1]]};
  const changed = [{...imports[0], data: {...imports[0].data, ...contradiction}}, ...imports.slice(1)];
  const invalid = [
    selectExamHistory(null, patients, imports),
    selectExamHistory({...saved, ...temporary}, patients, imports),
    selectExamHistory({...saved, measurementId: 'unknown'}, patients, imports),
    selectExamHistory(saved, [owner, owner]),
    selectExamHistory(saved, [{...owner, measurements: [...owner.measurements, ...owner.measurements]}]),
    selectExamHistory(saved, [moved]),
    selectExamHistory(temporary, patients, changed),
    selectExamHistory(temporary, patients, [...imports, imports[0]]),
    selectExamHistory({importId: 'x'.repeat(101)}, [], [item('x'.repeat(101), '0007')]),
    selectExamHistory({patientId: 'x'.repeat(101)}, [{...owner, id: 'x'.repeat(101)}]),
  ];
  for (const {exams} of invalid) {
    assert.deepEqual(exams, []);
    assert.deepEqual(await loadHistoryRuns(exams, () => assert.fail('unexpected broad query'), () => true), []);
  }
  assert.deepEqual(selectExamHistory({patientId: 'owner'}, [moved]).exams.map(exam => exam.id), ['second']);
});

test('complete history scans every page with exact filters and rejects stale, pending and mixed references', async () => {
  const store = createMemoryResultStore();
  for (const row of [
    run('a', saved), run('b', saved), run('c', {...saved, measurementId:'second'}),
    run('d', temporary), run('e', temporary), run('f', {importId:'second'}),
    run('g', {...saved, ...temporary}), run('h', {...saved, measurementId:'deleted'}),
    run('i', {...saved, patientId:'other-owner'}), run('j', {patientId: 'owner'}),
    run('k', saved, 'pending'), run('l', temporary, 'pending'),
  ]) await store.add(row);
  for (const selection of [saved, temporary]) {
    const {exams} = selectExamHistory(selection, patients, imports);
    const filters = [];
    const runs = await loadHistoryRuns(exams, async (action, params) => {
      assert.equal(action, 'list');
      filters.push(params.filter);
      return store.list({...params, pageSize: 1});
    }, () => true);
    assert.ok(filters.length > 2);
    assert.ok(filters.every(filter => filter.status === 'confirmed'));
    if (selection === saved) {
      assert.ok(filters.every(filter => filter.patientId === 'owner'));
      assert.deepEqual(runs.map(row => row.id).sort(), ['a', 'b', 'c']);
    } else {
      assert.deepEqual([...new Set(filters.map(filter => filter.importId))], ['first', 'second']);
      assert.deepEqual(runs.map(row => row.id).sort(), ['d', 'e', 'f']);
    }
  }
  const {exams} = selectExamHistory(temporary, [owner], imports);
  const firstPages = [];
  const combined = await loadHistoryRuns(exams, async (_, params) => {
    if (!params.cursor) firstPages.push(params.filter);
    return store.list({...params, pageSize: 1});
  }, () => true);
  assert.deepEqual(firstPages, [
    {patientId: 'owner', status: 'confirmed'},
    {importId: 'first', status: 'confirmed'}, {importId: 'second', status: 'confirmed'},
  ]);
  assert.deepEqual(combined.map(row => row.id).sort(), ['a', 'b', 'c', 'd', 'e', 'f']);
});

test('a mixed result page cannot supply data for any other matching source', async () => {
  const {exams} = selectExamHistory(saved, [owner], imports);
  const runs = [run('saved', saved), run('temp', temporary), run('other', {importId: 'second'})];
  const results = await loadHistoryRuns(exams, async () => ({runs}), () => true);
  assert.deepEqual(results.map(row => row.id).sort(), ['other', 'saved', 'temp']);
});

test('a failed or stale page never yields partial runs or starts further queries', async () => {
  const {exams} = selectExamHistory(temporary, patients, imports);
  const first = {runs: [run('a', temporary)], cursor: ['2026-10-04', 'a']};
  let requests = 0;
  await assert.rejects(loadHistoryRuns(exams, async () => {
    if (++requests === 1) return first;
    throw new Error('storage unavailable');
  }, () => true), /storage unavailable/);
  assert.equal(requests, 2);
  await assert.rejects(loadHistoryRuns(exams, async () => first, () => true), /計算紀錄/);
  requests = 0;
  const stale = await loadHistoryRuns(exams, async () => {requests++; return first;}, () => requests === 0);
  assert.equal(stale, undefined);
  assert.equal(requests, 1);
});
