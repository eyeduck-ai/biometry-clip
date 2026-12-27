import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {examHistoryMarkup, bindExamHistory} from '../src/exam-history-ui.js';
import {statistics, measurementRows, displayStat} from '../src/exam-statistics.js';
import {localize, setLanguage} from '../src/i18n.js';

function saved(id, date, OD, OS = {}) {
  return {id, date, patientId: 'one', measurementId: id, eyes: {OD, OS}};
}
const newest = saved('new', '2026-12-03', {al: '24.5', k1: '43.21', k2: '44.20', target: '0', k1Axis: '179'});
const middle = saved('mid', '2026-12-02', {al: '24.5', k1: '41.2', k2: '44.22', target: '0', k1Axis: '1'});
const oldest = saved('old', '2026-12-01', {al: '23.6', k1: '42.1', k2: '', target: '0', k1Axis: '90'});
const exams = [newest, middle, oldest];

function result(exam, value) {
  const group = {eye: 'OD', manufacturer: 'Example', formula: 'Formula', inputEcho: exam.eyes.OD,
    targetRefraction: '0', constants: [{name: 'A', value: '118.0'}]};
  const row = {iolPower: '20', predictedRefraction: value};
  return {id: exam.id + '-run', siteId: 'site', capturedAt: exam.date, association: {
    status: 'confirmed', patientId: exam.patientId, measurementId: exam.id,
  }, groups: [
    {...group, lensModel: 'X', rows: [row, {iolPower: '+21.0', predictedRefraction: '-1.00'}]},
    {...group, lensModel: 'Y', rows: [{...row, predictedRefraction: '0'}]},
  ]};
}

function show(t, exams, runs = [], language = 'zh-TW') {
  setLanguage(language);
  const state = {};
  const dom = new JSDOM(examHistoryMarkup(exams, runs, state));
  const page = dom.window.document;
  localize(page);
  bindExamHistory(page, exams, runs, state);
  t.after(() => {dom.window.close(); setLanguage('en');});
  const get = selector => page.querySelector(selector);
  const list = selector => [...page.querySelectorAll(selector)];
  const select = (selector, index) => {
    const input = get(selector);
    input.selectedIndex = index;
    input.dispatchEvent(new dom.window.Event('change', {bubbles: true}));
  };
  return {get, list, select, state};
}

test('one column per exam, no zero imputation, arithmetic on unrounded Kavg, and no axis statistics', () => {
  const rows = measurementRows(exams, 'OD');
  assert.deepEqual(rows.slice(0, 4).map(row => row.key), ['al', 'kavg', 'k1', 'k2']);
  const stat = key => statistics(rows.find(row => row.key === key));
  assert.deepEqual(stat('target'), {values: [0, 0, 0], min: 0, max: 0, mean: 0});
  assert.deepEqual(stat('k1Axis'), {values: [179, 1, 90]});
  assert.deepEqual(stat('kavg'), {values: [43.705, 42.71, null], min: 42.71, max: 43.705, mean: 43.2075});
  assert.equal(displayStat(stat('kavg').mean), '43.208');
  const one = measurementRows([newest, saved('two', '', {k1: '-1', k2: 'bad', al: '0'})], 'OD');
  for (const row of one) assert.equal(displayStat(statistics(row).mean), '—');
  assert.deepEqual(measurementRows(exams, 'OS'), []);
});

test('default pair prefers confirmed predictions, date selection recomputes results, ties and missing values', t => {
  const {get, list, state} = show(t, exams, [result(oldest, '+0.10'), result(middle, '-0.20')]);
  assert.deepEqual(state.ids, ['old', 'mid']);
  assert.deepEqual(list('time').map(el => el.dateTime), [oldest.date, middle.date]);
  const formula = () => get('.history-pair');
  assert.equal(get('#history-power').value, 'auto');
  assert.equal(formula().querySelector('.history-mean [data-metric=se]').textContent, '-0.05');
  assert.equal(formula().querySelector('[data-metric=se].history-low').closest('button').dataset.resultId, 'mid-run');
  assert.equal(get('[data-measurement=kavg] .history-mean').textContent, '—');
  get('.history-picker summary').click();
  get('[data-history-exam][value=new]').click();
  assert.ok(get('.history-picker').open);
  assert.equal(formula().querySelector('.history-mean [data-metric=se]').textContent, '-0.05');
  assert.equal(formula().querySelector('.history-missing').textContent, '—');
  assert.equal(get('[data-measurement=kavg] .history-mean').textContent, '43.208');
  assert.equal(list('[data-measurement=al] .history-high').length, 2);
  assert.equal(list('[data-measurement=target] .history-high, [data-measurement=target] .history-low').length, 0);
  get('[data-history-mode=done]').click();
  assert.ok(!get('.history-picker').open);
  assert.ok(!get('[data-measurement=k1Axis]'));
  get('[data-history-extra]').click();
  assert.equal(get('[data-measurement=k1Axis] .history-mean').textContent, '—');
  get('[data-history-mode=default]').click();
  assert.deepEqual(state.ids, ['old', 'mid']);
});

test('power and lens filters recalculate separately, switching eyes never changes the original exam data', t => {
  const source = structuredClone(exams);
  const runs = [result(middle, '1'), result(oldest, '-0.2')];
  for (const run of runs) run.groups[0].rows[0].highlighted = true;
  const {get, list, select, state} = show(t, source, runs);
  select('#history-power', 0);
  const mean = () => list('[data-history-power] .history-mean').at(-1).textContent;
  assert.equal(mean(), '0.40');
  select('#history-power', 3);
  assert.equal(mean(), '-1.00');
  select('#history-lens', 1);
  assert.equal(mean(), '0.00');
  assert.equal(state.power, 'all');
  get('[data-history-eye=OS]').click();
  assert.ok(!get('[data-result-action=open]'));
  assert.ok(!get('[data-measurement]'));
  assert.equal(get('#history-lens'), null);
  assert.deepEqual(source, exams);
});

test('four dates pivot on the same formula and exact power without moving readings, labels or source links', t => {
  const extra = saved('four', '2026-12-05', {al: '23.3'});
  const source = [...exams, extra];
  const runs = source.map((exam, i) => {
    const run = result(exam, ['-0.12', '+0.17', '+0.25', '+0.10'][i]);
    const group = run.groups[0];
    const alt = {...group, formula: 'Kane <img>', rows: [
      {iolPower: '+21.00', predictedRefraction: '-0.30'},
      {iolPower: '19.50', predictedRefraction: '+0.60'},
    ]};
    if (i !== 1) alt.rows.push({iolPower: i === 0 ? '+020.00' : '20', predictedRefraction: ['+0.15','','-0.06','0.03'][i],
      siteSelected: i === 0, highlighted: i === 3});
    run.groups.push(alt);
    return run;
  });
  const snapshot = structuredClone(runs);
  const {get, list, state} = show(t, source, runs);
  get('[data-history-mode=all]').click();
  const dates = () => list('thead time').map(time => time.dateTime);
  const expectedDates = [oldest.date, middle.date, newest.date, extra.date];
  assert.deepEqual(dates(), expectedDates);
  assert.ok(get('table.history-four'));
  assert.equal(state.power, 'auto');
  assert.equal(get('.history-pair .history-limit button, .history-pair .history-mean button'), null);
  const alt = () => list('.history-pair').find(row => row.textContent.includes('Kane <img>'));
  const power = () => alt().querySelector('[data-history-run=new-run]');
  assert.equal(power().querySelector('[data-metric=iol]').textContent, '+020.00');
  assert.equal(power().closest('[data-result-action]'), null);
  assert.equal(alt().querySelector('[data-metric=se]').closest('button').dataset.resultAction, 'open');
  power().click();
  assert.equal(state.power, 'all');
  assert.equal(state.group, 'power');
  assert.equal(get('[data-history-pivot]:focus').textContent, 'Kane <img>');
  assert.equal(get('[data-history-pivot]:focus').closest('tbody').querySelector('strong').textContent, 'IOL 20 D');
  get('[data-history-summary]').click();
  assert.equal(power(), get('[data-history-pivot]:focus'));
  alt().querySelector('[data-history-run=mid-run]').click();
  assert.equal(get('[data-history-pivot]:focus').closest('tbody').querySelector('strong').textContent, 'IOL +21.0 D');
  get('[data-history-summary]').click();
  alt().querySelector('[data-history-pivot=formula]').click();
  assert.equal(state.group, 'formula');
  assert.equal(get('[data-history-fold]:focus strong').textContent, 'Kane <img>');
  assert.deepEqual(dates(), expectedDates);
  get('[data-history-summary]').click();
  assert.equal(get('[data-history-pivot]:focus').textContent, 'Kane <img>');
  power().click();
  assert.deepEqual(list('[data-history-block] strong').map(el => el.textContent), ['IOL +21.0 D', 'IOL 20 D', 'IOL 19.50 D']);
  const kane20 = () => list('[data-history-power="20"]').find(row => JSON.parse(row.dataset.method)[0] === 'Kane <img>');
  const verify = () => {
    const row = kane20();
    assert.equal(row.querySelector('.history-missing').cellIndex, 2);
    assert.deepEqual([...row.querySelectorAll('button[data-result-id]')].map(el => el.dataset.resultId), ['old-run','new-run','four-run']);
    assert.deepEqual([...row.querySelectorAll('.history-limit,.history-mean')].map(el => el.textContent), ['-0.06','0.15','0.04']);
    assert.equal(row.querySelector('.history-high [data-nearest=formula]').dataset.resultId, 'new-run');
    assert.equal(row.querySelector('[data-result-id=four-run]').dataset.nearest, 'formula');
    assert.equal(get('[data-site-mark]'), null);
    assert.equal(row.querySelector('.history-low button').dataset.resultId, 'old-run');
    assert.deepEqual(dates(), expectedDates);
    assert.ok(!get('img'));
  };
  verify();
  kane20().querySelector('th button').click();
  assert.equal(state.group, 'formula');
  assert.deepEqual(list('[data-history-block] strong').map(el => el.textContent), ['Formula', 'Kane <img>']);
  assert.equal(get('[data-history-pivot]:focus').textContent, '20 D');
  assert.equal(get('[data-history-group=formula]').getAttribute('aria-pressed'), 'true');
  assert.equal(kane20().closest('tbody').querySelector('strong').textContent, 'Kane <img>');
  verify();
  get('[data-history-pivot]:focus').click();
  assert.equal(state.group, 'power');
  assert.equal(get('[data-history-pivot]:focus').textContent, 'Kane <img>');
  get('[data-history-group=formula]').click();
  assert.equal(list('[data-history-block]').length, 2);
  get('[data-history-jump=formula]').click();
  assert.equal(get('[data-nearest=formula]:focus').dataset.resultId, 'old-run');
  verify();
  assert.deepEqual(runs, snapshot);
});

test('each formula independently marks its own closest SE regardless of other formulas, site choices or filters', t => {
  const a = result(oldest, '+0.19'), b = result(middle, '-0.10');
  for (const [run, target, other] of [[a, '+0.2', '+0.21'], [b, '-0.875', '-0.94']]) {
    run.preCalculationForm = {OD: {target}, OS: {target: '-1.0'}};
    run.groups[0].rows[1].siteSelected = true;
    run.groups[1] = {...run.groups[0], formula: 'Another', rows: [
      {iolPower: '19', predictedRefraction: other},
      {iolPower: '20', predictedRefraction: '-2.0', highlighted: true},
    ]};
  }
  const {get, list, select} = show(t, [middle, oldest], [a,b]);
  assert.deepEqual(list('[data-history-date] .history-target').map(node => node.textContent), ['+0.20','-0.875']);
  assert.equal(list('.history-pair [data-history-pivot=power]').length, 4);
  assert.doesNotMatch(get('.exam-history').textContent, /本次最近/);
  select('#history-power', 0);
  assert.equal(get('[data-nearest=overall]'), null);
  const closest = () => list('[data-nearest=formula]').map(node => [node.dataset.resultId,node.lastChild.textContent]);
  assert.deepEqual(closest(), [['mid-run', '-1.00'], ['old-run', '+0.19'], ['old-run', '+0.21'], ['mid-run', '-0.94']]);
  assert.match(get('[data-nearest][data-result-id=old-run]').title, /計算前目標 \+0.20 D/);
  get('[data-history-jump=formula]').click();
  assert.equal(get('[data-nearest]:focus').lastChild.textContent, '-1.00');
  get('[data-history-jump=formula]').click();
  assert.equal(get('[data-nearest]:focus').lastChild.textContent, '+0.19');
  get('[data-history-jump=formula]').click();
  assert.equal(get('[data-nearest]:focus').lastChild.textContent, '+0.21');
  select('#history-power', 3);
  assert.equal(get('#history-power').value, '20');
  assert.deepEqual(closest(), [['old-run', '+0.19']]);
  assert.equal(get('[data-result-id=mid-run][data-nearest]'), null);
  select('#history-power', 1);
  assert.equal(list('.history-pair [data-nearest=overall]').length, 0);
});

test('a missing target or a tie leaves a blank summary cell and the formula still opens every power', t => {
  const a = result(oldest, '+0.09'), b = result(middle, '-0.20'), c = result(newest, '0');
  for (const run of [a,b,c]) run.groups[1] = {...run.groups[0], formula: 'B', rows: [
    {iolPower: '19', predictedRefraction: '+0.02'}, {iolPower: '20', predictedRefraction: '-0.02'},
  ]};
  b.groups[1].targetRefraction = '-0.50';
  b.groups[1].inputEcho = {...b.groups[1].inputEcho, target: '-0.50'};
  delete c.groups[0].targetRefraction;
  c.groups[0].inputEcho = {al: newest.eyes.OD.al};
  const {get, list, select} = show(t, exams, [a,b,c]);
  get('[data-history-mode=all]').click();
  const tie = list('.history-pair').find(row => row.querySelector('th [data-i18n-skip]').textContent === 'B');
  assert.ok(tie.cells[1].classList.contains('history-missing'));
  assert.equal(tie.cells[1].querySelector('button'), null);
  tie.querySelector('[data-history-pivot=formula]').click();
  assert.equal(get('[data-history-fold]:focus strong').textContent, 'B');
  assert.equal(list('[data-result-id=old-run][data-nearest=formula]').length, 3);
  assert.equal(list('[data-result-id=mid-run][data-nearest=formula]').length, 2);
  assert.equal(list('[data-result-id=new-run][data-nearest=formula]').length, 2);
  assert.deepEqual(list('[data-history-date] .history-target').map(el => el.textContent), ['0.00', '不同', '未齊']);
  select('#history-power', 1);
  assert.equal(get('[data-nearest=overall]'), null);
  assert.match(get('.history-notes').textContent, /同樣接近目標/);
});

test('visual controls dim and restore dates, formulas and readings without changing the selected exams or statistics', t => {
  const runs = [result(middle, '-0.30'), result(oldest, '+0.10')];
  const initial = structuredClone(runs);
  const {get, list, state, select} = show(t, exams, runs);
  select('#history-power', 0);
  const mean = () => get('[data-history-power="20"] .history-mean').textContent;
  const date = () => get('[data-history-date=old]');
  assert.ok(get('[data-history-reset]').hidden);
  date().click();
  assert.equal(date().getAttribute('aria-pressed'), 'true');
  assert.equal(list('thead th.history-muted').length, 1);
  assert.ok(list('tr[data-history-power], tr[data-measurement]').every(tr =>
    tr.cells[1].classList.contains('history-muted') && !tr.cells[2].classList.contains('history-muted')));
  get('[data-history-power] [data-history-dim]').click();
  assert.equal(list('tr.history-muted[data-history-power]').length, 2);
  get('[data-measurement=kavg] button').click();
  assert.equal(list('[data-measurement].history-muted').length, 1);
  assert.equal(mean(), '-0.10');
  assert.deepEqual(state.ids, ['old','mid']);
  get('[data-history-fold]').click();
  assert.equal(get('[data-history-fold]').getAttribute('aria-expanded'), 'false');
  assert.equal(get('[data-history-power]').hidden, true);
  get('[data-history-group=formula]').click();
  assert.equal(date().getAttribute('aria-pressed'), 'true');
  assert.equal(list('tr.history-muted[data-history-power]').length, 2);
  get('[data-history-fold]').click();
  assert.ok(list('tr[data-history-power]').every(row => row.hidden));
  get('[data-history-jump=formula]').click();
  assert.ok(list('tr[data-history-power]').every(row => !row.hidden));
  get('[data-history-fold=readings]').click();
  assert.ok(get('[data-measurement=kavg]').hidden);
  get('[data-history-reset]').click();
  assert.equal(get('.history-muted, tr[hidden]'), null);
  assert.equal(date().getAttribute('aria-pressed'), 'false');
  assert.equal(mean(), '-0.10');
  get('[data-history-exam][value=old]').click();
  assert.deepEqual(state.ids, ['mid']);
  assert.equal(mean(), '—');
  assert.deepEqual(runs, initial);
});

test('fixed and summary views follow the newest power series, including incomplete repeats', t => {
  const a = result(oldest, '+0.10'), b = result(newest, '-0.20');
  const repeat = {...result(oldest, '+0.30'), id: 'repeat', capturedAt: '2026-12-05'};
  repeat.groups[0].rows = [{iolPower: '22', predictedRefraction: '-1.20'}];
  const {get, list, select, state} = show(t, [newest, oldest], [a, b, repeat]);
  select('#history-power', 1);
  assert.equal(get('.history-pair [data-result-id]').dataset.resultId, 'repeat');
  assert.deepEqual(list('#history-power option').map(opt => opt.value), ['all', 'auto', '20', '21', '22']);
  select('#history-power', 2);
  assert.equal(state.power, '20');
  assert.ok(!get('[data-history-pivot]'));
  assert.equal(get('[data-history-power] .history-missing').cellIndex, 1);
  assert.equal(get('[data-history-power] .history-mean').textContent, '—');
  get('[data-history-exam][value=new]').click();
  assert.equal(state.power, 'all');
  assert.equal(get('[data-history-power]').dataset.historyPower, '22');
  assert.deepEqual(list('#history-power option').map(opt => opt.value), ['all', 'auto', '22']);
  const blank = structuredClone(repeat);
  blank.groups[0].rows = [{iolPower: '22'}];
  const ui = show(t, [newest, oldest], [a, b, blank]);
  // Y still has full coverage and ranks first after X loses one exam.
  ui.select('#history-lens', ui.list('#history-lens option').findIndex(el => el.textContent === 'Example · X'));
  ui.select('#history-power', 1);
  assert.ok(ui.get('.history-pair .history-missing'));
  assert.ok(!ui.get('[data-result-id="old-run"]'));
});

test('measurements alone support OS, duplicate and unknown dates keep their references, last exam stays selected', t => {
  const exams = [saved('abc', newest.date, {}, {al: '25'}), saved('def', newest.date, {}, {al: '24'}), saved('ghi', '', {}, {al: '26'})];
  const {get, list, state} = show(t, exams);
  assert.equal(state.eye, 'OS');
  assert.equal(get('[data-measurement=al] .history-mean').textContent, '24.50');
  get('[data-history-mode=all]').click();
  assert.deepEqual(list('thead small[data-i18n-skip]').map(el => el.textContent), ['#ABC', '#DEF', '#GHI']);
  assert.equal(list('time').length, 2);
  get('[value=abc]').click();
  get('[value=ghi]').click();
  assert.ok(get('[value=def]').disabled);
  assert.equal(get('[data-measurement=al] .history-mean').textContent, '—');
});

test('English controls and empty states preserve original labels, and external values remain text', t => {
  const patientExam = {...newest, label: '<input>檢查日期'};
  const run = result(patientExam, '0');
  run.groups[0].formula = '最小值<img>';
  run.groups[0].manufacturer = 'Example"><script>';
  run.groups[0].constants = [];
  const {get, select} = show(t, [patientExam, middle], [run], 'en');
  assert.match(get('.history-picker summary').textContent, /Select exams/);
  assert.equal(get('#history-power option:checked').textContent, 'Target summary');
  assert.doesNotMatch(get('.history-tools').textContent, /[\u4e00-\u9fff]/);
  select('#history-power', 0);
  assert.equal(get('#history-power option:checked').textContent, 'All powers');
  assert.equal(get('[data-history-group=formula]').textContent, 'By formula');
  assert.doesNotMatch(get('.history-tools').textContent, /[\u4e00-\u9fff]/);
  assert.equal(get('.history-label').textContent, patientExam.label);
  assert.equal(get('[data-result-action=open]').closest('tr').querySelector('th [data-i18n-skip]').textContent, run.groups[0].formula);
  assert.ok(!get('img,script,.history-label input'));
  assert.match(get('.history-notes').textContent, /Missing constants/);
  assert.doesNotMatch(get('.history-table thead').textContent, /[\u4e00-\u9fff]/);
  assert.match(examHistoryMarkup([], []), /Patient ID/);
  assert.match(examHistoryMarkup([middle], []), /相同 Patient ID/);
  assert.match(examHistoryMarkup([{...middle, ambiguousOwner: true}], []), /多位已保存病人/);
  assert.match(examHistoryMarkup([{importId:'a'}], []), /暫存檢查/);
});

test('ESCRS paired predictions use independent statistics and the same emphasis for each formula', t => {
  const a = saved('one', '2026-12-01', {al: '23.62', target: '0'});
  const b = {id: 'two', importId: 'two', date: '2026-12-02', eyes: {OD: {al: '23.58', target: '0'}}};
  a.historyOwner = b.historyOwner = 'same owner';
  const capture = (exam, values) => ({
    id: 'source-' + exam.id, siteId: 'escrs', capturedAt: exam.date,
    association: {status: 'confirmed', patientId: exam.patientId, measurementId: exam.measurementId, importId: exam.importId},
    groups: values.map(([formula, lower, higher, upperMarked]) => ({
      formula, eye: 'OD', manufacturer: 'Alcon', lensModel: 'AcrySof SN60WF', targetRefraction: '0.00',
      rows: [{iolPower: '+20.50', predictedRefraction: lower, highlighted: !upperMarked},
        {iolPower: '+21.00', predictedRefraction: higher, highlighted: upperMarked}],
    })),
  });
  const {get, list, select} = show(t, [b, a], [
    capture(a, [['EVO', '+0.10', '-0.23', false], ['Kane', '+0.04', '-0.29', false]]),
    capture(b, [['EVO', '+0.19', '-0.14', true], ['Kane', '+0.14', '-0.20', false]]),
  ]);
  assert.deepEqual(list('thead .history-storage').map(el => el.textContent), ['已保存', '暫存']);
  select('#history-power', 0);
  assert.deepEqual(list('[data-history-block] strong').map(el => el.textContent), ['IOL +21.00 D', 'IOL +20.50 D']);
  assert.deepEqual(list('.history-block .history-mean').map(el => el.textContent), ['-0.185', '-0.245', '0.145', '0.09']);
  assert.equal(list('[data-nearest]').length, 4);
  assert.equal(list('[data-nearest=formula]').length, 4);
  select('#history-power', 1);
  assert.equal(get('.history-pair [data-nearest], .history-legend .near-formula'), null);
  const read = row => [...row.querySelectorAll('[data-metric]')].map(el => el.textContent);
  const [evo, kane] = list('.history-pair');
  assert.deepEqual(read(evo), ['+20.50', '+0.10', '+21.00', '-0.14', '20.50', '-0.14', '21.00', '0.10', '20.75', '-0.02']);
  assert.deepEqual(read(kane).slice(0, 4), ['+20.50', '+0.04', '+20.50', '+0.14']);
  assert.equal(evo.querySelector('.history-high[data-metric=iol]').closest('button').dataset.historyRun, 'source-two');
  assert.equal(evo.querySelector('.history-high[data-metric=se]').closest('button').dataset.resultId, 'source-one');
  select('#history-power', 2);
  assert.equal(get('#history-power').value, '20.5');
  assert.equal(get('.history-pair'), null);
  assert.match(get('[data-result-id=source-two]').textContent, /\+0\.19/);
  select('#history-power', 1);
  assert.deepEqual(read(get('.history-pair')).slice(2,4), ['+21.00', '-0.14']);
});
