import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {automaticPairs, examResultIndex, examResults, hasExamResults} from '../src/exam-results.js';
import {nearestToTarget, predictionTarget} from '../src/prediction-target.js';
import {readEscrsDgsResults} from '../src/result-adapters/escrs-dgs.js';
import {normalizeResultGroups} from '../src/result-model.js';

const input = {al: '24.100', k1: '41', k2: '44', target: '0'};
const exam = (id, patientId = 'p') => ({
  id, patientId, measurementId: patientId ? id : '', importId: patientId ? '' : id,
  eyes: {OD: {...input}, OS: {...input, al: '22.85'}},
});
const first = exam('one'), second = exam('two'), exams = [first, second];
const group = (value, extra = {}) => ({
  eye: 'OD', formula: 'F', manufacturer: 'Maker', lensModel: 'Test 100',
  targetRefraction: '-0.0', inputEcho: {...input, al: '24.1'}, constants: [{name: 'A', value: '118.5'}],
  rows: [{iolPower: '+20.00', predictedRefraction: value}], ...extra,
});
const run = (record, id, groups, extra = {}) => ({
  id, siteId: 'demo', siteName: 'Site', capturedAt: '2026-05-02T00:00:00Z', groups,
  association: {status: 'confirmed', patientId: record.patientId, measurementId: record.measurementId, importId: record.importId}, ...extra,
});
const values = results => results.rows.map(row => row.cells.map(cell => cell?.value ?? null));

test('matches the exact confirmed owner and exam, not a display ID or an unconfirmed link', () => {
  const saved = run(first, 'source', [group('+0.103')]);
  const runs = [saved, run(exam('one', 'other'), 'wrong-owner', [group('1')]),
    run(exam('one', ''), 'temporary', [group('2')]), run(exam('third'), 'other-exam', [group('3')]),
    ...[{status: 'pending'}, {status: 'unlinked'}, {measurementId: ''}, {importId: 'one'}]
      .map((change, i) => ({...saved, id: 'bad' + i, association: {...saved.association, ...change}, groups: [group('4')]}))];
  const index = examResultIndex(runs);
  assert.equal(hasExamResults(first, index), true);
  assert.equal(hasExamResults(second, index), false);
  assert.equal(hasExamResults(first, index, {eye: 'OS'}), false);
  assert.equal(hasExamResults(first, runs.slice(1)), false);
  assert.equal(hasExamResults({...first, importId: 'one'}, index), false);
  assert.equal(hasExamResults({...first, measurementId: ''}, index), false);
  assert.deepEqual(examResults(exams, index).rows, [{label: 'F', cells: [{value: '+0.103', runId: 'source', repeated: false}, null]}]);
  assert.deepEqual(values(examResults([exam('one', ''), exam('two', '')], index)), [['2', null]]);
  assert.deepEqual(values(examResults([first, exam('one', '')], index)), []);
  assert.deepEqual(values(examResults([first, exam('one', 'other')], index)), []);
  assert.deepEqual(values(examResults([first, first], index)), []);
});

test('uses a single matching formula, preserves precision, exam order and source spelling, and never rounds powers together', () => {
  const exact = '20.00000000000000001';
  const runs = [run(first, 'a', [group('+0.00'), group(null, {rows: [
    {iolPower: exact, predictedRefraction: '-.001000000000000001'},
    {iolPower: '-0', predictedRefraction: 0},
  ]})]), run(second, 'b', [group(null, {rows: [{iolPower: '020.0', predictedRefraction: '-0.300'}]})])];
  const original = structuredClone({runs, exams});
  const selected = examResults([second, first], runs);
  assert.deepEqual(values(selected), [['-0.300', '+0.00']]);
  assert.equal(selected.power, '20');
  assert.deepEqual(new Set(selected.powers.map(item => item.value)), new Set(['0', '20', exact]));
  assert.deepEqual(selected.notes, []);
  assert.deepEqual(values(examResults(exams, runs, {power: exact})), [['-.001000000000000001', null]]);
  assert.deepEqual(values(examResults(exams, runs, {power: '+0.00'})), [['0', null]]);
  assert.deepEqual({runs, exams}, original);
});

test('missing predictions, non-spherical alternatives and uncertain eyes cannot establish a match or a default', () => {
  const row = group('0').rows[0];
  const wrong = [group('0', {eye: 'OU'}), group('1', {eye: null}), group('1', {formula: 'unknown'}),
    group('1', {lensModel: 'Standard'}), group('1', {lensModel: ''}), group(undefined), group(null), group('NaN'),
    group(null, {rows: [{iolPower: '20', residualCylinder: '-0.50'}, {iolPower: '20', refractionSphere: '0'},
      {predictedRefraction: '0'}, {...row, iolPower: '20D'}, {...row, axis: '90'}, {...row, toricPower: '0'},
      {...row, residualAxis: '0'}, {...row, refractionCylinder: '0'}]})];
  const invalid = run(second, 'omit', wrong);
  assert.equal(hasExamResults(second, [invalid]), false);
  const left = run(first, 'os', [group('-.25', {eye: 'OS', inputEcho: first.eyes.OS})]);
  const result = examResults(exams, [invalid, left]);
  assert.equal(result.eye, 'OS');
  assert.deepEqual(values(result), [['-.25', null]]);
  assert.deepEqual(result.notes, []);
  assert.deepEqual(examResults(exams, [invalid, left], {eye: 'OD'}).rows, []);
});

test('the model and manufacturer must both match, and one formula on different sites stays in separate rows', () => {
  const runs = [run(first, 'a', [group('0'), group('1', {manufacturer: 'Maker B'}),
    group('2', {manufacturer: ''}), group(null, {rows: [{iolPower: '20', predictedRefraction: '3', lensModel: 'Alternative'}]})]),
    run(second, 'b', [group('-.1')]),
    run(first, 'c', [group('-.2')], {siteId: 'two', siteName: 'Another site'})];
  const result = examResults(exams, runs);
  assert.deepEqual(result.rows.map(row => row.label), ['F · Site', 'F · Another site']);
  assert.deepEqual(values(result), [['0', '-.1'], ['-.2', null]]);
  assert.equal(result.lenses.length, 4);
  for (const [label, value] of [['Maker B · Test 100', '1'], ['Test 100', '2'], ['Maker · Alternative', '3']]) {
    const lens = result.lenses.find(item => item.label === label);
    const choice = examResults(exams, runs, {lens: lens.value});
    assert.deepEqual(values(choice), [[value, null]]);
    assert.equal(choice.notes.includes('製造商未標示'), value === '2');
  }
});

test('default prioritizes exams reached then comparable formula coverage, not number of captures', () => {
  const available = (power, formula) => group(null, {formula, rows: [{iolPower: power, predictedRefraction: '0.01'}]});
  const runs = [run(first, 'a', [
    ...['A', 'B', 'C', 'D', 'E'].map(formula => available(10, formula)),
    available(11, 'C'), available(12, 'A'), available(13, 'F'), available(13, 'G'),
  ]), run(second, 'b', [available(11, 'D'), available(12, 'A'), available(13, 'F'), available(13, 'G')])];
  for (let i = 0; i < 8; i++) runs.push(run(first, 'repeat' + i, [available(12, 'A')]));
  assert.equal(examResults(exams, runs).power, '13');
  assert.equal(examResults(exams, runs, {lens: 'stale', power: '5'}).power, '13');
  assert.equal(examResults(exams, runs, {power: '11.00'}).power, '11');
  runs.push(run(exam('three'), 'c', [available(11, 'C')]));
  assert.equal(examResults([...exams, exam('three')], runs).power, '11');
});

test('latest eligible capture wins by timestamp without averaging. Conflicting rows are excluded, equal spellings deduplicate', () => {
  const newest = run(first, 'new', [group('+0.500'), group('.50')]);
  const old = run(first, 'old', [group('-.75')], {capturedAt: '2026-05-02T06:00:00+08:00'});
  const conflict = run(first, 'bad', [group('-.7'), group('-.70000000000000001')], {capturedAt: '2026-05-03T00:00:00Z'});
  const tie = run(second, 'tied', [group('-.1')]);
  const runs = [newest, old, conflict, tie, run(second, 'same-time', [group('.2')])];
  for (const list of [runs, [...runs].reverse()]) {
    const result = examResults(exams, list);
    assert.deepEqual(result.rows[0].cells, [{value: '+0.500', runId: 'new', repeated: true}, null]);
    assert.match(result.notes.join(' '), /重複計算.*最近一次/);
    assert.match(result.notes.join(' '), /衝突/);
  }
  assert.equal(hasExamResults(first, [conflict]), false);
  assert.equal(examResults(exams, [newest]).rows[0].cells[0].repeated, false);
  assert.deepEqual(examResults(exams, [conflict]).rows, []);
  assert.match(examResults(exams, [conflict]).notes.join(' '), /衝突/);
  const contexts = run(first, 'choices', [group('0'), group('0', {inputEcho: {...input, al: '22'}})]);
  assert.equal(hasExamResults(first, [contexts]), false);
});

test('checks conditions against each matching exam and eye without using forms in place of result echoes', () => {
  const changed = exam('two');
  changed.eyes.OD.al = '23';
  const a = run(first, 'a', [group('0')]);
  const b = run(changed, 'b', [group('0', {inputEcho: {...input, al: '23', target: '-0.50'}, targetRefraction: '-.5', constants: [{name: 'A', value: '119'}]})]);
  const records = [first, changed];
  assert.deepEqual(new Set(examResults(records, [a, b]).notes), new Set(['目標屈光度不同', '常數或名稱不同']));
  b.pastedForm = {OD: {al: '23.000000000000001'}, OS: {al: '50'}};
  assert.match(examResults(records, [a, b]).notes.join(' '), /貼上值與檢查不符/);
  b.pastedForm.OD.al = '23';
  b.groups[0].inputEcho.al = '22.9';
  assert.match(examResults(records, [a, b]).notes.join(' '), /回顯.*不符/);
  const unknown = run(first, 'unknown', [group('0', {inputEcho: {}, targetRefraction: undefined, constants: []})],
    {observedForm: first.eyes, pastedForm: first.eyes});
  assert.deepEqual(new Set(examResults(exams, [unknown]).notes), new Set(['缺少輸入回顯', '缺少常數']));
  const recorded = exam('one');
  recorded.eyes.OD.aConstant = '118.0';
  const otherConstant = run(recorded, 'constant', [group('0', {constants: [{name: 'A-Constant', value: '118.1'}]})]);
  assert.deepEqual(examResults([recorded], [otherConstant]).notes, ['常數或名稱不同']);
});

const auto = {power: 'auto'}, all = {power: 'all'};
const row = (iolPower, predictedRefraction, extra = {}) => ({iolPower, predictedRefraction, ...extra});
const pair = cell => cell && [cell.iolPower, cell.value, cell.basis];

test('target priority is same-eye calculation snapshot, consistent report, then same-eye paste', () => {
  const g = {eye: 'OD', targetRefraction: '0.00', inputEcho: {target: '+0'}};
  const source = {preCalculationForm: {OD: {target: '-.50'}, OS: {target: '1.0'}},
    pastedForm: {OD: {target: '-1.0'}, OS: {target: '-2.00'}},
    watchStartForm: {OD: {target: '1.5'}}, observedForm: {OD: {target: '2.00'}}};
  assert.deepEqual(predictionTarget(source, g), {value: '-0.5', source: 'before', conflict: true});
  assert.deepEqual(predictionTarget(source, {eye: 'OS'}), {value: '1', source: 'before', conflict: false});
  source.preCalculationForm.OD.target = 0;
  assert.deepEqual(predictionTarget(source, g), {value: '0', source: 'before', conflict: false});
  delete source.preCalculationForm.OD;
  for (const report of [g, {eye: 'OD', targetRefraction: '-0'}, {eye: 'OD', inputEcho: {target: 0}}]) {
    assert.deepEqual(predictionTarget(source, report), {value: '0', source: 'report', conflict: false});
  }
  assert.deepEqual(predictionTarget(source, {eye: 'OD'}), {value: '-1', source: 'paste', conflict: false});
  delete source.pastedForm.OD;
  for (const eye of ['OD', 'OU', undefined]) {
    assert.deepEqual(predictionTarget(source, {eye}), {value: '', source: '', conflict: false});
  }
});

test('contradictory or invalid report data cannot be rescued by paste or a marked single candidate', () => {
  const missing = {value: '', source: '', conflict: true};
  const source = {pastedForm: {OD: {target: 0}}};
  for (const report of [
    {targetRefraction: '-.1', inputEcho: {target: '-.2'}},
    {targetRefraction: 'unknown'}, {targetRefraction: ''}, {inputEcho: {target: false}},
  ]) {
    const g = group(null, {...report, rows: [row('21', '0', {highlighted: true, siteSelected: true})]});
    assert.deepEqual(predictionTarget(source, g), missing);
    const r = run(first, 'a', [g], source);
    const full = examResults(exams, [r], all);
    assert.equal(full.rows[0].cells[0].nearest, false);
    assert.equal(full.rows[0].cells[0].target, '');
    assert.match(full.notes.join(' '), /無效或矛盾/);
    assert.deepEqual(values(examResults(exams, [r], auto)), [[null, null]]);
    assert.ok(!automaticPairs(r)[0].row);
    const before = {...source, preCalculationForm: {OD: {target: '-.5'}}};
    assert.deepEqual(predictionTarget(before, g), {value: '-0.5', source: 'before', conflict: true});
  }
  assert.deepEqual(predictionTarget({...source, preCalculationForm: {OD: {target: 'NaN'}}}, group('0')), missing);
});

test('exact nearest sets preserve original object identity, include ties and require one known common target', () => {
  const left = {target: '-.3', value: '-0.200'}, right = {target: '-0.300', value: '-0.4'};
  const farther = {target: '-0.3', value: '-0.40000000000000001'};
  const choices = [left, right, farther, {value: 'NaN'}, {value: null, target: '20'}];
  const before = structuredClone(choices);
  const tied = nearestToTarget(choices);
  assert.equal(tied.size, 2);
  assert.ok(tied.has(left) && tied.has(right));
  assert.deepEqual(nearestToTarget([left, farther]), new Set([left]));
  assert.deepEqual(nearestToTarget([left, {value: 0, target: ''}]), new Set());
  assert.deepEqual(nearestToTarget([left, {value: 0, target: '-.2'}]), new Set());
  assert.deepEqual(nearestToTarget([null, {value: '-+0.00'}]), new Set());
  assert.deepEqual(choices, before);
});

test('each date ranks against its own immutable target. Ties remain in the matrix and are omitted from the summary', () => {
  const g = group(null, {rows: [row('20', 0, {highlighted: true}), row('20.5', '-.2'), row('21', '-.40')]});
  const a = run(first, 'a', [g], {preCalculationForm: {OD: {target: '-0.3'}}});
  const b = run(second, 'b', [{...g, targetRefraction: undefined, inputEcho: {}}],
    {pastedForm: {OD: {target: '-0.42'}}});
  const records = structuredClone(exams);
  const index = examResultIndex([a, b]);
  const matrix = examResults(records, index, all);
  assert.deepEqual(matrix.rows.map(row => row.cells.map(c => c.nearest)), [[false, false], [true, false], [true, true]]);
  assert.match(matrix.notes.join(' '), /採用計算前的目標/);
  assert.match(matrix.notes.join(' '), /目標屈光度不同/);
  assert.deepEqual(matrix.rows[0].cells.map(cell => [cell.target, cell.targetSource]), [['-0.3', 'before'], ['-0.42', 'paste']]);
  const summary = examResults(records, index, auto);
  assert.equal(summary.rows[0].method, matrix.rows[0].method);
  assert.equal(summary.rows[0].cells[0], null);
  assert.deepEqual(summary.rows[0].cells[1], {value: '-.40', runId: 'b', repeated: false, iolPower: '21',
    basis: 'nearest', target: '-0.42', targetSource: 'paste'});
  assert.match(summary.notes.join(' '), /多個度數同樣接近/);
  const [tied] = automaticPairs(a);
  assert.match(tied.issue, /多個度數同樣接近/);
  assert.equal(tied.target, '-0.3');
  assert.equal(tied.targetSource, 'before');
  assert.equal(automaticPairs(b)[0].targetSource, 'paste');
  records[0].eyes.OD.target = '0.35';
  records[1].eyes.OD.target = '-0.2';
  assert.deepEqual(examResults(records, index, all), matrix);
  assert.deepEqual(examResults(records, index, auto), summary);
});

test('a later snapshot with no target cannot reuse a previous target or rely on an observed form', () => {
  const old = run(first, 'old', [group('0')], {preCalculationForm: {OD: {target: 0}}});
  const current = run(first, 'new', [group(null, {inputEcho: {}, targetRefraction: undefined,
    rows: [row('21', '-.1', {highlighted: true})]})],
  {capturedAt: '2026-05-04T00:00:00Z', preCalculationForm: {OS: {target: 0}},
    watchStartForm: first.eyes, observedForm: first.eyes});
  for (const runs of [[old, current], [current, old]]) {
    const matrix = examResults(exams, runs, all);
    assert.deepEqual(matrix.rows[0].cells[0], {value: '-.1', runId: 'new', repeated: true,
      target: '', targetSource: '', nearest: false});
    assert.match(matrix.notes.join(' '), /缺少目標/);
    assert.equal(hasExamResults(first, runs, auto), false);
    assert.deepEqual(values(examResults(exams, runs, auto)), [[null, null]]);
  }
  const conflicting = {...old, id: 'other', preCalculationForm: {OD: {target: '-.5'}}};
  assert.deepEqual(examResults(exams, [old, conflicting], all).rows, []);
});

test('mixed history needs an exact nonempty owner token and keeps identical local IDs separate', () => {
  const saved = {...first, historyOwner: 'allowed'}, staged = {...exam('one', ''), historyOwner: 'allowed'};
  const runs = [run(saved, 's', [group('-0.1')]), run(staged, 't', [group('+0.2')])];
  const index = examResultIndex(runs);
  for (const mode of [auto, all, {power: '20'}]) {
    const result = examResults([staged, saved], index, mode);
    assert.deepEqual(result.rows[0].cells.map(cell => cell.runId), ['t', 's']);
    assert.deepEqual(values(result), [['+0.2', '-0.1']]);
    assert.deepEqual(examResults([staged, {...saved, historyOwner: 'another'}], index, mode).rows, []);
    assert.deepEqual(examResults([staged, {...exam('two', ''), historyOwner: 'another'}], index, mode).rows, []);
    assert.deepEqual(examResults([saved, {...exam('two', 'unrelated'), historyOwner: 'allowed'}], index, mode).rows, []);
    assert.deepEqual(examResults([staged, first], index, mode).rows, []);
    assert.deepEqual(examResults([staged, saved].map(e => ({...e, historyOwner: ' '})), index, mode).rows, []);
    assert.deepEqual(examResults([staged, staged], index, mode).rows, []);
  }
});

test('ESCRS compares each formula against its own captured target, skipping malformed SE even when marked', () => {
  const fixture = readFileSync(new URL('./fixtures/result-escrs-dgs/escrs-regular-live.html', import.meta.url), 'utf8');
  const dom = new JSDOM(fixture, {url: 'https://iolcalculator.escrs.org/'});
  const groups = normalizeResultGroups(readEscrsDgsResults(dom.window.document, {id: 'escrs'}));
  dom.window.close();
  const runs = [run(first, 'r', groups, {siteId: 'escrs'})];
  const pairs = automaticPairs(runs[0]);
  assert.equal(pairs.length, 12);
  const kane = pairs.find(item => item.eye === 'OD' && item.formula === 'Kane');
  assert.equal(kane.maker, 'Alcon');
  assert.equal(kane.model, 'AcrySof SN60WF');
  assert.equal(kane.row.iolPower, '+21.00');
  assert.equal(kane.row.predictedRefraction, '+0.10');
  assert.ok(kane.group.rows.includes(kane.row));
  const cooke = pairs.find(item => item.eye === 'OD' && item.formula === 'Cooke K6');
  assert.equal(cooke.row.iolPower, '+20.50');
  assert.equal(cooke.target, '0');
  assert.equal(cooke.targetSource, 'report');
  assert.match(cooke.note, /缺少預測值/);
  const model = eye => examResults(exams, runs, {eye, ...auto});
  const rows = result => Object.fromEntries(result.rows.map(({label, cells}) => [label, pair(cells[0])]));
  const od = model('OD'), os = model('OS');
  assert.equal(od.power, 'auto');
  assert.equal(od.lenses[0].label, 'Alcon · AcrySof SN60WF');
  assert.equal(od.powers.length, 9);
  assert.equal(od.rows.length, 6);
  assert.deepEqual(rows(od)['Hoffer®QST'], ['+21.50', '+0.04', 'nearest']);
  assert.deepEqual(rows(od).Kane, ['+21.00', '+0.10', 'nearest']);
  assert.deepEqual(rows(od)['Cooke K6'], ['+20.50', '+0.34', 'nearest']);
  assert.match(od.notes.join(' '), /缺少預測值/);
  assert.deepEqual(rows(os)['Hoffer®QST'], ['+20.50', '-0.51', 'nearest']);
  assert.deepEqual(rows(os)['Cooke K6'], ['+20.00', '-0.36', 'nearest']);
  assert.ok(od.rows.every(result => result.cells[1] === null));
  const fixed = examResults(exams, runs, {eye: 'OD', power: '21'});
  assert.equal(fixed.rows.length, 5);
  assert.equal(fixed.rows.find(row => row.label === 'Kane').cells[0].value, '+0.10');
  const matrix = examResults(exams, runs, {eye: 'OD', ...all});
  assert.deepEqual(matrix.powers.map(option => option.value), ['19.5','20','20.5','21','21.5','22','22.5','23','23.5']);
  assert.equal(matrix.rows.length, 35, 'all valid cells including sparsely covered boundary powers');
  assert.equal(matrix.rows.filter(row => row.label === 'Cooke K6').length, 6);
  assert.ok(!matrix.rows.some(row => row.label === 'Cooke K6' && row.power === '21'));
  assert.deepEqual(matrix.rows.filter(row => row.power === '23.5').map(row => row.label), ['Hoffer®QST']);
  assert.equal(matrix.rows.filter(row => row.cells[0].nearest).length, 6);
  assert.ok(od.rows.every(pair => matrix.rows.some(row => row.method === pair.method && row.cells[0].nearest &&
    row.cells[0].value === pair.cells[0].value)));
  assert.ok(matrix.rows.every(row => row.cells[1] === null));
  assert.match(matrix.notes.join(' '), /缺少預測值/);
  const left = examResults(exams, runs, {eye: 'OS', ...all});
  assert.equal(left.rows.length, 36);
  assert.ok(left.rows.every(row => row.cells[0].target === '-0.5'));
  assert.equal(left.rows.find(row => row.power === '20' && row.label === 'Cooke K6').cells[0].value, '-0.36');
});

test('website selection and highlights do not change the comparison and remain in raw captures', () => {
  const rows = [row('20.5', '-0.01', {highlighted: true}), row('21.00', '-0.29', {siteSelected: true})];
  const runs = [run(first, 'a', [group(null, {rows}), group('0.10', {formula: 'G'}),
    group(null, {rows: [row('18.50', '+0.15', {lensModel: 'Alternative', highlighted: true})]})]),
    run(second, 'b', [group(null, {rows: [row('19.00', '-0.03', {highlighted: true})]})])];
  const original = structuredClone(runs);
  const result = examResults(exams, runs, auto);
  assert.deepEqual(result.rows.find(r => r.label === 'F').cells.map(pair), [
    ['20.5', '-0.01', 'nearest'], ['19.00', '-0.03', 'nearest'],
  ]);
  assert.deepEqual(result.rows.find(r => r.label === 'G').cells.map(pair), [['+20.00', '0.10', 'nearest'], null]);
  assert.deepEqual(result.notes, []);
  const lens = result.lenses.find(item => item.label.includes('Alternative')).value;
  const other = examResults(exams, runs, {lens, ...auto});
  assert.deepEqual(other.rows[0].cells.map(pair), [['18.50', '+0.15', 'nearest'], null]);
  const changed = structuredClone(runs);
  for (const run of changed) for (const group of run.groups) for (const row of group.rows) {
    row.highlighted = !row.highlighted;
    row.siteSelected = !row.siteSelected;
  }
  assert.deepEqual(examResults(exams, changed, auto), result);
  assert.deepEqual(examResults(exams, changed, all), examResults(exams, runs, all));
  assert.ok(examResults(exams, [runs[0], changed[0]], all).rows.length, 'marker changes alone are not conflicts');
  assert.deepEqual(runs, original);
});

test('only a unique closest prediction to a numeric website target qualifies, including decimal ties and zero', () => {
  const choose = (targetRefraction, left, right) => {
    const g = group(null, {targetRefraction, inputEcho: {...input, target: targetRefraction},
      rows: [row('20.5', left), row('20.0', right)]});
    const result = examResults(exams, [run(first, 'r', [g])], auto);
    return {cell: pair(result.rows[0].cells[0]), notes: result.notes.join(' ')};
  };
  assert.deepEqual(choose('-0.2', '-0.31', '-0.01').cell, ['20.5', '-0.31', 'nearest']);
  assert.deepEqual(choose('0', '-0.03', '0').cell, ['20.0', '0', 'nearest']);
  assert.equal(choose('0.3', '0.2', '0.4').cell, null);
  assert.equal(choose('-.1', '-.2', '0').cell, null);
  assert.deepEqual(choose('0.3', '0.2', '0.40000000000000001').cell, ['20.5', '0.2', 'nearest']);
  assert.equal(choose(undefined, '-.03', '0').cell, null, 'never use the measurement target as fallback');
  assert.match(choose(undefined, '-.03', '0').notes, /缺少目標/);
  assert.match(choose('', '-.03', '0').notes, /目標屈光度無效/);
});

test('missing powers and SE are ignored, duplicate markers are inert and conflicting readings are not paired', () => {
  const marked = {highlighted: true};
  for (const [rows, expected] of [
    [[row('20', undefined, marked), row('21', '0')], '21'],
    [[row(undefined, '-0.1', marked), row('21', '0')], '21'],
    [[row('20', '0', marked), row('21', '0.2', marked)], '20'],
    [[row('20', '0', {siteSelected: true}), row('21', '0.2', {siteSelected: true})], '20'],
    [[row('20', '0', marked), row('20', '0.2'), row('21', '0.3')], null],
  ]) {
    const result = examResults(exams, [run(first, 'r', [group(null, {rows})])], auto);
    assert.equal(result.rows[0].cells[0]?.iolPower ?? null, expected);
    if (!expected) assert.match(result.notes.join(' '), /衝突/);
  }
});

test('warning-only lenses remain selectable without outranking complete pairs and duplicate markers do not replace the first value', () => {
  const invalid = group(null, {lensModel: 'Alternative', rows: [row('20', undefined, {highlighted: true})]});
  const valid = group(null, {rows: [row('20', '0.10'), row('+20.00', '+0.10', {highlighted: true})]});
  const runs = [run(first, 'a', [invalid, valid]), run(second, 'b', [invalid])];
  const result = examResults(exams, runs, auto);
  assert.equal(result.lenses[0].label, 'Maker · Test 100');
  assert.deepEqual(pair(result.rows[0].cells[0]), ['20', '0.10', 'nearest']);
  const other = examResults(exams, runs, {lens: result.lenses[1].value, ...auto});
  assert.deepEqual(other.rows[0].cells, [null, null]);
  assert.match(other.notes.join(' '), /缺少預測值/);
});

test('a repeat uses the latest whole formula pair, regardless of capture order, and omits timestamp conflicts', () => {
  const earlier = run(first, 'old', [group(null, {rows: [row('20', '0', {highlighted: true})]})]);
  const latest = run(first, 'new', [group(null, {rows: [row('21', '-0.11'), row('22', '-0.76')]})],
    {capturedAt: '2026-05-03T00:00:00Z'});
  const otherSite = run(first, 'other', [group('0.5')], {siteId: 'other', siteName: 'Other'});
  const tied = run(first, 'conflict', [group(null, {rows: [row('20', '0'), row('21', '-0.22')]})],
    {capturedAt: latest.capturedAt});
  for (const order of [[earlier, latest], [latest, earlier]]) {
    const result = examResults(exams, [...order, otherSite], auto);
    const item = result.rows.find(row => row.label === 'F · Site').cells[0];
    assert.deepEqual(pair(item), ['21', '-0.11', 'nearest']);
    assert.equal(item.runId, 'new');
    assert.equal(item.repeated, true);
    assert.deepEqual(pair(result.rows.find(row => row.label === 'F · Other').cells[0]), ['+20.00', '0.5', 'nearest']);
    const conflict = examResults(exams, [...order, tied], auto);
    assert.equal(conflict.rows[0].cells[0], null);
    assert.match(conflict.notes.join(' '), /衝突/);
  }
});

test('all powers create sparse rows, align exact numeric spellings and preserve original candidate values', () => {
  const exact = '20.00000000000000001';
  const runs = [run(first, 'a', [
    group(null, {rows: [row(exact, '-.08'), row('20.00', '+.030'), row('19.50', '+.3', {siteSelected: true})]}),
    group(null, {formula: 'G', rows: [row('020', '-0.000'), row('21.00', '-.5', {highlighted: true})]}),
  ]), run(second, 'b', [
    group(null, {rows: [row('+020', 0), row('20.5', '-.24')]}),
  ])];
  const source = structuredClone(runs);
  const result = examResults(exams, examResultIndex(runs), all);
  assert.equal(result.power, 'all');
  assert.deepEqual(result.powers.map(option => option.value), ['19.5', '20', exact, '20.5', '21']);
  assert.deepEqual(result.rows.map(({power, label}) => [power, label]), [
    ['19.5', 'F'], ['20','F'], ['20','G'], [exact, 'F'], ['20.5', 'F'], ['21', 'G'],
  ]);
  assert.deepEqual(values(result), [['+.3', null], ['+.030', '0'], ['-0.000', null], ['-.08', null], [null, '-.24'], ['-.5', null]]);
  assert.deepEqual(result.rows[1].cells[0], {value: '+.030', runId: 'a', repeated: false, nearest: true, target: '0', targetSource: 'report'});
  assert.equal(result.rows[1].cells[1].runId, 'b');
  assert.deepEqual(result.rows.map(row => row.cells.map(cell => cell?.nearest ?? null)),
    [[false, null], [true, true], [true, null], [false, null], [null, false], [false, null]]);
  assert.ok(result.rows.every(row => row.cells.every(cell => !cell || !('highlighted' in cell || 'siteSelected' in cell))));
  for (const row of result.rows) {
    assert.equal(row.powerLabel, result.powers.find(item => item.value === row.power).label);
    assert.equal(row.method, JSON.stringify([row.label, 'demo']));
    assert.ok(!('key' in row));
  }
  assert.deepEqual(result.notes, []);
  assert.deepEqual(runs, source);
});

test('all powers use the latest complete capture per exam, lens, formula, site and eye without older neighboring powers', () => {
  const old = run(first, 'old', [
    group(null, {rows: [row('19', '.5'), row('20', '.1'), row('21', '-.6')]}),
    group('0.22', {formula: 'G'}), group('0.32', {eye: 'OS'}), group('0.4', {manufacturer: 'B'}),
  ]);
  const next = run(first, 'new', [group(null, {rows: [row('20', '-.2'), row('20.5', '-.5')]})],
    {capturedAt: '2026-05-03T00:00:00Z'});
  const pending = run(first, 'pending', [group('-0.8')], {capturedAt: '2026-05-04T00:00:00Z'});
  pending.association.status = 'pending';
  const other = run(first, 'other', [group(null, {rows: [row('23.5', '-.7')]})], {siteId: 'other', siteName: 'Site'});
  const laterExam = run(second, 'b', [group(null, {rows: [row('21', '-.5')]})]);
  for (const order of [[next, old], [old, next]]) {
    const runs = [...order, pending, other, laterExam];
    const result = examResults(exams, runs, all);
    assert.deepEqual(result.powers.map(item => item.value), ['20', '20.5', '21', '23.5']);
    const site = result.rows.filter(item => item.label === 'F · demo');
    assert.deepEqual(site.map(item => item.cells.map(c => c?.runId ?? null)), [['new', null], ['new', null], [null, 'b']]);
    assert.equal(site[1].cells[0].repeated, true);
    assert.ok(site.every(item => item.method === JSON.stringify(['F', 'demo'])));
    assert.equal(result.rows.find(item => item.label === 'F · other').cells[0].runId, 'other');
    assert.equal(result.rows.find(item => item.label === 'G').cells[0].repeated, false);
    assert.equal(examResults(exams, runs, {...all, eye: 'OS'}).rows[0].cells[0].value, '0.32');
    const otherLens = result.lenses.find(option => option.label.startsWith('B ·')).value;
    assert.deepEqual(values(examResults(exams, runs, {...all, lens: otherLens})), [['0.4', null]]);
    assert.match(result.notes.join(' '), /重複計算/);
  }
});

test('all powers omit ambiguous duplicate readings, invalid highlights and tied incompatible captures without losing valid alternatives', () => {
  const old = run(first, 'old', [group('-0.1')]);
  const time = {capturedAt: '2026-05-03T00:00:00Z'};
  const latest = run(first, 'a', [group(null, {rows: [row('19', '.4'), row('20', '0'), row('+20.0', '.1'),
    row('21', undefined, {highlighted: true}), row('22', '-.3', {axis: '10'}), row('23', '-1')]})], time);
  const result = examResults(exams, [old, latest], all);
  assert.deepEqual(result.powers.map(item => item.value), ['19', '23']);
  assert.ok(result.rows.every(item => item.cells[0].runId === 'a'));
  assert.match(result.notes.join(' '), /衝突/);
  assert.match(result.notes.join(' '), /缺少預測值/);
  const other = run(first, 'b', [group(null, {rows: [row('19', '.4'), row('21', '-.3')]})], time);
  for (const order of [[latest, other], [other, latest]]) {
    const index = examResultIndex([old, ...order]);
    assert.deepEqual(examResults(exams, index, all).rows, []);
    assert.equal(hasExamResults(first, index, all), false);
    assert.match(examResults(exams, index, all).notes.join(' '), /衝突/);
  }
  const matching = run(first, 'c', [group(null, {rows: [row('21.0', '-0.30'), row('19', '.40')]})], time);
  assert.equal(examResults(exams, [matching, other], all).rows.length, 2);
  assert.equal(examResults(exams, [old, run(first, 'empty', [group(undefined)], time)], all).rows.length, 0);
  const mark = {highlighted: true};
  for (const empty of [row(undefined, '.2', mark), row('20', undefined, mark), row(undefined, undefined, mark)]) {
    const index = examResultIndex([old, run(first, 'empty', [group(null, {rows: [empty]})], time)]);
    const result = examResults(exams, index, all);
    assert.deepEqual(result.rows, []);
    assert.deepEqual(result.powers, []);
    assert.equal(hasExamResults(first, index, all), false);
    assert.match(result.notes.join(' '), /缺少預測值/);
  }
  const toric = run(first, 'toric', [group(null, {rows: [row(undefined, '.2', {axis: '10', ...mark})]})], time);
  assert.equal(examResults(exams, [old, toric], all).rows[0].cells[0].runId, 'old');
});

test('all powers rank coverage by usable exams and shared formulas, even without any shared powers', () => {
  const wide = group(null, {lensModel: 'Wide', rows: Array.from({length: 16}, (_, i) => row(10 + i, '0.1'))});
  const bad = group(null, {lensModel: 'Invalid', rows: [row('19', undefined, {highlighted: true})]});
  const a = run(first, 'a', [wide, bad, group('0', {lensModel: 'Different'}), group('+0.1')]);
  const b = run(second, 'b', [bad, group('0', {formula: 'G', lensModel: 'Different'}), group(null, {
    rows: [row('21', '-0.1')], constants: [{name: 'A', value: '119'}], targetRefraction: '-.25', inputEcho: {...input, k2: '43', target: '-.25'},
  })]);
  const result = examResults(exams, [a, b], all);
  assert.equal(result.lenses[0].label, 'Maker · Test 100');
  assert.deepEqual(values(result), [['+0.1', null], [null, '-0.1']]);
  assert.deepEqual(new Set(result.notes), new Set(['常數或名稱不同', '目標屈光度不同', '回顯或貼上值與檢查不符。']));
});
