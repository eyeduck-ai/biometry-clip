import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {localize, setLanguage} from '../src/i18n.js';
import {readEscrsDgsResults} from '../src/result-adapters/escrs-dgs.js';
import {normalizeResultGroups} from '../src/result-model.js';
import {resultComparisonMarkup, bindResultComparison} from '../src/result-comparison.js';

const selection = {patientId: 'p1', measurementId: 'm1'};
const confirmed = {status: 'confirmed', ...selection};
const sample = (formula, extra = {}) => ({
  formula, eye: 'OD', lensModel: 'Test 50', manufacturer: 'Maker',
  targetRefraction: '0', constants: [{name: 'A', value: '119.0'}],
  sourceLabel: 'SE', inputEcho: {al: '23.4', k1: '43.50', toric: false},
  rows: [{iolPower: '+20.00', predictedRefraction: '0.00'}], ...extra,
});
const run = (id, groups, association = confirmed) => ({
  id, siteName: 'Site ' + id, capturedAt: '2026-01-01T00:00:00Z', groups, association,
});
const render = (runs, selected = selection) => resultComparisonMarkup(runs, {}, {selection: selected});

function panel(t, runs, {selected = selection, state = {}, language = 'zh-TW'} = {}) {
  setLanguage(language);
  const dom = new JSDOM(resultComparisonMarkup(runs, state, {selection: selected}));
  t.after(() => {dom.window.close(); setLanguage('en');});
  const doc = dom.window.document;
  bindResultComparison(doc, runs, state, {selection: selected});
  localize(doc);
  const find = selector => doc.querySelector(selector);
  const change = (selector, value) => {
    const select = find(selector);
    select.value = value;
    select.dispatchEvent(new dom.window.Event('change', {bubbles: true}));
    assert.equal(doc.activeElement.id, select.id);
  };
  const values = selector => [...doc.querySelectorAll(selector)].map(node => node.textContent.trim());
  return {doc, find, change, values};
}

test('comparison requires an exact confirmed measurement and keeps repeated captures identifiable', t => {
  const runs = [
    run('1', [sample('A')]), run('2', [sample('B')], {...confirmed, automatic: true}),
    run('3', [sample('A')]),
    ...[{status: 'pending'}, {status: 'unlinked'}, {patientId: 'p2'}, {measurementId: 'm2'},
      {measurementId: ''}, {importId: 'i1'}].map((fields, i) => run('other' + i, [sample('Other ' + i)], {...confirmed, ...fields})),
  ];
  const {doc, values} = panel(t, runs);
  assert.deepEqual(values('.comparison-row summary strong'), ['A', 'B', 'A']);
  assert.match(doc.querySelector('.comparison-row summary').textContent, /Site 1/);
  assert.deepEqual([...doc.querySelectorAll('[data-result-action="open"]')].map(node => node.dataset.resultId), ['1', '2', '3']);
  assert.deepEqual(values('.comparison-link > span'), ['手動關聯', '自動關聯', '手動關聯']);
  assert.equal(resultComparisonMarkup(runs, {}, {}), '');
  assert.equal(render(runs, {patientId: 'p1'}), '');
  assert.equal(render(runs.slice(3)), '');
  assert.doesNotMatch(render([runs[0], runs[2]]), /comparison-row/);
});

test('temporary imports require the exact import reference even for the same patient', t => {
  const association = {status: 'confirmed', importId: 'i1', patientId: '', measurementId: ''};
  const pair = [sample('A'), sample('B')];
  const runs = [run('ok', pair, association), run('pending', pair, {...association, status: 'pending'}),
    run('other', pair, {...association, importId: 'i2'}), run('saved', pair)];
  const {values} = panel(t, runs, {selected: {importId: 'i1'}});
  assert.deepEqual(values('.comparison-row summary strong'), ['A', 'B']);
  assert.equal(render(runs, {importId: 'nonexistent'}), '');
});

test('eye and lens must match, and only the explicit refraction metric is eligible', () => {
  const validRow = sample('A').rows[0];
  const invalid = [
    {eye: 'OS'}, {eye: null}, {formula: 'a'}, {formula: 'Unknown'},
    {lensModel: ''}, {lensModel: 'Test 50x'}, {manufacturer: 'Other maker'}, {manufacturer: undefined},
    {rows: [{...validRow, lensModel: 'Test 60'}]},
    {rows: [{...validRow, iolPower: null}]}, {rows: [{...validRow, predictedRefraction: '-+0.00'}]},
    {rows: [{iolPower: '20', refractionSphere: '0'}]}, {rows: [{iolPower: '20', residualCylinder: '0'}]},
    {rows: [{...validRow, toricPower: '0'}]}, {rows: [{...validRow, residualAxis: '90'}]},
  ];
  for (const other of invalid) {
    assert.doesNotMatch(render([run('1', [sample('A'), sample('B', other)])]), /comparison-row/, JSON.stringify(other));
  }
  for (const lensModel of ['', '–', 'Standard', 'unknown', 'N/A']) {
    const record = run('1', [sample('A', {lensModel}), sample('B', {lensModel})]);
    record.pastedForm = {OD: {iolSourceLabel: 'Test 50'}};
    assert.doesNotMatch(render([record]), /comparison-row/);
  }
});

test('a single confirmed formula already shows all its powers, with labels and missing SE preserved', t => {
  const rows = [
    {iolPower: '20', predictedRefraction: '+0.35'},
    {iolPower: '+20.50', predictedRefraction: '0.00', highlighted: true},
    {iolPower: '21', predictedRefraction: '-0.32'},
    {iolPower: '21.50'},
  ];
  const {find, values} = panel(t, [run('one', [sample('A', {rows})])], {language: 'en'});
  assert.equal(find('.result-comparison > summary span').textContent, 'IOL power and predicted postop SE (D)');
  assert.equal(find('#compare-power').value, 'all');
  assert.equal(find('#compare-power').disabled, true);
  assert.deepEqual(values('.comparison-matrix thead strong'), ['A']);
  assert.deepEqual(values('.comparison-matrix tbody th'), ['21.50', '21', '+20.50', '20']);
  assert.deepEqual(values('.comparison-matrix td [data-i18n-skip]'), ['—', '-0.32', '0.00', '+0.35']);
  assert.equal(find('[data-nearest=formula][data-result-id]').dataset.resultId, 'one');
  assert.deepEqual(values('.comparison-matrix [data-nearest] [data-i18n-skip]'), ['0.00']);
  assert.doesNotMatch(find('.result-comparison').textContent, /\p{Script=Han}/u);
});

test('distinct sole powers can be paired by formula but never rounded into one fixed-power option', t => {
  const exact = '20.00000000000000001';
  const {values, find, change} = panel(t, [run('one', [sample('A'), sample('B', {
    rows: [{iolPower: exact, predictedRefraction: '-0.01'}],
  })])]);
  assert.equal(find('#compare-power').value, 'all');
  assert.deepEqual(values('#compare-power option'), ['全部度數', '目標摘要']);
  assert.deepEqual(values('.comparison-matrix tbody th'), [exact, '+20.00']);
  change('#compare-power', 'auto');
  assert.deepEqual(values('.comparison-power'), ['+20.00', exact]);
  assert.deepEqual(values('.comparison-row b'), ['0.00', '-0.01']);
  assert.match(find('.comparison-row small').textContent, /報告目標 0.00 D/);
});

test('paired mode keeps one source pair per formula per capture and preserves repeat links and fixed alternatives', t => {
  const a = sample('A', {rows: [
    {iolPower: '20', predictedRefraction: '-0.20', highlighted: true},
    {iolPower: '21', predictedRefraction: '-0.74', siteSelected: true},
  ]});
  const b = sample('B', {rows: [
    {iolPower: '20.00', predictedRefraction: '+0.15'},
    {iolPower: '21.00', predictedRefraction: '-0.60'},
  ]});
  const repeat = sample('A', {rows: [
    {iolPower: '20', predictedRefraction: '+0.01', highlighted: true},
    {iolPower: '21', predictedRefraction: '-0.6'},
  ]});
  const {find, values, change, doc} = panel(t, [run('first', [a, b]), run('later', [repeat])]);
  assert.equal(find('#compare-power').value, 'all');
  assert.deepEqual(values('.comparison-matrix thead strong'), ['A #1', 'B', 'A #2']);
  assert.deepEqual(values('.comparison-matrix tbody th'), ['21', '20']);
  assert.equal(find('[data-site-selected], [data-site-highlighted]'), null);
  assert.deepEqual(values('.comparison-matrix [data-nearest=formula] [data-i18n-skip]'), ['-0.20', '+0.15', '+0.01']);
  assert.deepEqual(values('.comparison-legend > span:not(.comparison-target)'), ['各公式最近']);
  assert.equal(find('.comparison-matrix [data-nearest=formula]').dataset.resultId, 'first');
  assert.equal(find('.comparison-matrix tbody td:last-child button').dataset.resultId, 'later');
  assert.match(find('.comparison-sources').textContent, /Site first.*Site later/s);
  change('#compare-power', 'auto');
  assert.equal(find('#compare-power').value, 'auto');
  assert.deepEqual(values('.comparison-row summary strong'), ['A', 'B', 'A']);
  assert.deepEqual(values('.comparison-power'), ['20', '20.00', '20']);
  assert.deepEqual(values('.comparison-row b'), ['-0.20', '+0.15', '+0.01']);
  assert.deepEqual([...doc.querySelectorAll('[data-result-id]')].map(node => node.dataset.resultId), ['first', 'first', 'later']);
  assert.match(values('.comparison-row summary')[0], /報告目標.*Site first/s);
  assert.match(values('.comparison-row summary')[2], /報告目標.*Site later/s);
  assert.equal(find('.comparison-row [data-nearest], .nearest-formula'), null);
  change('#compare-power', '21');
  assert.deepEqual(values('.comparison-row [data-nearest]'), []);
  assert.equal(find('.comparison-legend'), null);
  change('#compare-power', '20');
  assert.deepEqual(values('.comparison-row [data-nearest=formula]'), ['-0.20', '+0.15', '+0.01']);
  change('#compare-power', 'auto');
  assert.deepEqual(values('.comparison-row b'), ['-0.20', '+0.15', '+0.01']);
});

test('equidistant predictions and missing targets do not create automatic pairs', t => {
  const rows = [{iolPower: '20', predictedRefraction: '+0.10'}, {iolPower: '21', predictedRefraction: '-0.10'}];
  const {find, values} = panel(t, [run('one', [sample('A', {rows}), sample('B', {rows, targetRefraction: undefined})])]);
  assert.equal(find('#compare-power').value, 'all');
  assert.deepEqual(values('#compare-power option'), ['全部度數', '20 D', '21 D']);
  assert.equal(find('.comparison-matrix [data-site-highlighted], .comparison-matrix [data-site-selected]'), null);
  assert.deepEqual(values('.comparison-matrix [data-nearest=formula] [data-i18n-skip]'), ['-0.10', '+0.10']);
  assert.equal(find('.comparison-matrix td:last-child [data-nearest]'), null);
  assert.match(find('.comparison-notes').textContent, /缺少目標屈光度/);
});

test('the submitted eye target overrides site marks, with all exact decimal ties retained on either side', t => {
  const rows = values => values.map((predictedRefraction, i) => ({
    iolPower: String(i + 20), predictedRefraction, highlighted: i === 0, siteSelected: i === 0,
  }));
  const record = run('submit', [
    sample('A', {rows: rows(['0.00', '-0.20', '-0.40'])}),
    sample('B', {rows: rows(['+0.01', '-0.4', '-0.70'])}),
    sample('C', {rows: rows(['+0.02', '-0.45', '-0.80'])}),
  ]);
  record.preCalculationForm = {OD: {target: '-0.3'}, OS: {target: '-0.8'}};
  record.pastedForm = {OD: {target: '-0.80'}};
  const {find, values, change} = panel(t, [record]);
  assert.match(find('.comparison-target').textContent, /-0.30 D/);
  assert.match(find('.comparison-notes').textContent, /計算前的目標與報告不符/);
  assert.deepEqual(values('[data-nearest=formula] [data-i18n-skip]'), ['-0.40', '-0.20', '-0.4', '-0.45']);
  assert.equal(find('[data-site-selected],[data-site-highlighted]'), null);
  change('#compare-power', 'auto');
  assert.deepEqual(values('.comparison-row summary strong'), ['B', 'C']);
  assert.deepEqual(values('.comparison-row b'), ['-0.4', '-0.45']);
  assert.match(find('.comparison-row small').textContent, /計算前目標 -0.30 D/);
  assert.match(find('.comparison-notes').textContent, /同樣接近目標/);
});

test('each formula uses its own captured target in the matrix and summary', t => {
  const rows = [{iolPower: '20', predictedRefraction: '0.00'}, {iolPower: '21', predictedRefraction: '-0.50'}];
  const report = run('r', [sample('A', {rows})]);
  const paste = run('p', [sample('B', {rows, targetRefraction: undefined})]);
  paste.pastedForm = {OD: {target: '-0.5'}};
  const {values, find, change} = panel(t, [report, paste]);
  assert.deepEqual(values('[data-nearest=formula] [data-i18n-skip]'), ['-0.50', '0.00']);
  assert.deepEqual(values('.comparison-matrix thead small'), ['目標 0.00 D', '目標 -0.50 D']);
  assert.match(find('.comparison-notes').textContent, /目標屈光度不同/);
  change('#compare-power', 'auto');
  assert.deepEqual(values('.comparison-row b'), ['0.00', '-0.50']);
  assert.equal(find('.comparison-row [data-nearest], .nearest-formula'), null);
  assert.match(values('.comparison-row small')[1], /貼上時目標 -0.50 D/);
});

test('column dimming is temporary, eye-specific, keyboard-safe and preserves highlights and source choices', t => {
  const rows = [{iolPower: '20', predictedRefraction: '+0.10'}, {iolPower: '21', predictedRefraction: '-0.40'}];
  const records = [run('1', ['OD','OS'].flatMap(eye => [sample('A', {eye, rows}), sample('B', {eye, rows})])),
    run('2', [sample('A', {rows})])];
  records[0].choices = [{groupIndex: 1, rowIndex: 1}];
  const original = structuredClone(records);
  const {find, values, doc, change} = panel(t, records);
  const header = () => find('[data-compare-dim]');
  const highlights = () => values('.comparison-matrix [data-nearest=formula] [data-i18n-skip]');
  const before = highlights();
  assert.deepEqual(before, ['+0.10', '+0.10', '+0.10']);
  header().focus();
  header().click();
  assert.equal(doc.activeElement, header());
  assert.deepEqual(values('[data-compare-dim][aria-pressed=true] strong'), ['A #1', 'A #2']);
  assert.equal(doc.querySelectorAll('td[data-dimmed]').length, 4);
  assert.deepEqual(highlights(), before);
  assert.equal(find('td[data-dimmed] button').dataset.resultId, '1');
  change('#compare-power', 'auto');
  change('#compare-power', 'all');
  assert.equal(header().getAttribute('aria-pressed'), 'true');
  find('[data-compare-eye=OS]').click();
  assert.equal(find('[data-dimmed]'), null);
  find('[data-compare-eye=OD]').click();
  header().click();
  assert.equal(find('[data-dimmed]'), null);
  assert.deepEqual(highlights(), before);
  assert.deepEqual(records, original);
});

test('selectors preserve a shared power, reset invalid options and keep the original prediction text', t => {
  const state = {};
  const shared = [
    sample('A', {rows: [{iolPower: '-0', predictedRefraction: '-0.00'}, {iolPower: '+20.0', predictedRefraction: '+0.31'}]}),
    sample('B', {rows: [{iolPower: '0.00', predictedRefraction: '0.00'}, {iolPower: '20', predictedRefraction: '-0.32'}]}),
  ];
  const models = ['A', 'B'].map(formula => sample(formula, {rows: [{lensModel: 'Other 60', iolPower: '20.00', predictedRefraction: '0.14'}]}));
  const left = ['A', 'B'].map(formula => sample(formula, {eye: 'OS', rows: [{iolPower: '15', predictedRefraction: '-0.18'}]}));
  const runs = [run('1', [...shared, ...models, ...left])];
  const original = structuredClone(runs);
  const {find, change, values, doc} = panel(t, runs, {state});
  assert.equal(state.power, 'all');
  assert.deepEqual(values('.comparison-matrix tbody th'), ['+20.0', '-0']);
  change('#compare-power', '0');
  assert.deepEqual(values('.comparison-row b'), ['-0.00', '0.00']);
  change('#compare-power', '20');
  assert.deepEqual(values('.comparison-row b'), ['+0.31', '-0.32']);
  change('#compare-lens', find('#compare-lens option:last-child').value);
  assert.deepEqual(values('.comparison-row b'), ['0.14', '0.14']);
  find('[data-compare-eye="OS"]').click();
  assert.equal(doc.activeElement.dataset.compareEye, 'OS');
  assert.deepEqual(values('.comparison-row b'), ['-0.18', '-0.18']);
  assert.equal(find('#compare-power').value, '15');
  assert.equal(state.eye, 'OS');
  assert.equal(state.power, '15');
  assert.deepEqual(runs, original);
});

test('conditions identify missing or different evidence without inferring from observed or pasted forms', t => {
  const a = sample('A', {cylinderPlane: 'iol', cylinderNotation: 'plus'});
  const b = sample('B', {targetRefraction: '-0.5', constants: [{name: 'LF', value: '2.1'}],
    sourceLabel: 'Post-LVC', inputEcho: {al: '23.40', toric: true, k1: '43.60'}, cylinderNotation: 'minus'});
  const c = sample('C', {targetRefraction: undefined, constants: [], inputEcho: {al: '23.4'}, sourceLabel: ''});
  const record = run('1', [a, b, c]);
  record.observedForm = record.pastedForm = {OD: {k1: '41.13'}};
  const {find, doc} = panel(t, [record]);
  const notes = find('.comparison-notes').textContent;
  for (const text of ['缺少常數', '常數或名稱不同', '目標屈光度不同', '缺少目標屈光度',
    '結果區標示不同', '缺少結果區標示', '部分未回顯', '回顯值不同', 'K1', 'Toric', '缺少柱鏡平面',
    '柱鏡慣例不同', '缺少柱鏡慣例']) assert.ok(notes.includes(text), text);
  assert.doesNotMatch(notes, /AL/);
  assert.doesNotMatch(doc.body.textContent, /41\.13/);
  assert.match(doc.body.textContent, /LF 2\.1/);
  assert.match(doc.body.textContent, /Post-LVC/);
  assert.match(render([run('2', ['A', 'B'].map(name => sample(name, {inputEcho: {}, manufacturer: ''})))]), /缺少輸入回顯/);
});

test('source strings remain escaped and skip localization in both the initial view and redraw', t => {
  const id = '" onclick="alert(1)';
  const groups = ['OD', 'OS'].flatMap(eye => ['結果', '<img src=x onerror=alert(1)>'].map(formula =>
    sample(formula, {eye, lensModel: '<script>x</script>', constants: [], sourceLabel: '結果', inputEcho: {}})));
  const {doc, find, values} = panel(t, [run(id, groups)], {language: 'en'});
  for (const eye of ['OD', 'OS']) {
    find(`[data-compare-eye="${eye}"]`).click();
    assert.equal(doc.querySelectorAll('script,img,[onclick],[onerror]').length, 0);
    assert.equal(find('[data-result-action="open"]').dataset.resultId, id);
    assert.deepEqual(values('.comparison-row summary strong'), ['結果', '<img src=x onerror=alert(1)>']);
    assert.equal(find('.result-comparison > summary').textContent.trim(), 'Compare formulas');
    assert.match(find('.comparison-notes').textContent, /Missing constants/);
    assert.doesNotMatch(doc.body.textContent.replaceAll('結果', ''), /\p{Script=Han}/u);
  }
});

test('all powers stay scoped to the exact lens, eye and confirmed record, with safe source links after redraw', t => {
  const malicious = '" onclick="alert(1)';
  const formulas = ['結果', '<img src=x onerror=alert(1)>'];
  const groups = ['OD', 'OS'].flatMap(eye => formulas.map((formula, i) => sample(formula, {
    eye, sourceLabel: '<script>x</script>',
    rows: [
      {iolPower: '20', predictedRefraction: eye === 'OD' ? '+0.10' : '-0.10'},
      {iolPower: '21', predictedRefraction: i ? '0.55' : '0.64', highlighted: true},
      {iolPower: '18', predictedRefraction: '9.0', lensModel: 'Other IOL'},
      {iolPower: '19', predictedRefraction: '9.5', lensModel: 'Other IOL'},
      {iolPower: '17', predictedRefraction: '7.5', toricPower: '1.0', highlighted: true},
    ],
  })));
  const runs = [run(malicious, groups), run('wrong', groups, {...confirmed, measurementId: 'other'}),
    run('waiting', groups, {...confirmed, status: 'pending'}),
    run('different', [sample('Elsewhere', {manufacturer: 'Other'})])];
  const {find, doc, values, change} = panel(t, runs);
  const emitted = [];
  doc.addEventListener('click', event => {
    const link = event.target.closest('[data-result-action=open]');
    if (link) emitted.push(link.dataset.resultId);
  });
  for (const eye of ['OD', 'OS']) {
    if (eye === 'OS') {
      find('[data-compare-eye=OS]').click();
      assert.equal(doc.activeElement.dataset.compareEye, 'OS');
    }
    assert.equal(find('#compare-power').value, 'all');
    assert.equal(doc.querySelectorAll('script,img,[onclick],[onerror]').length, 0);
    assert.deepEqual(values('.comparison-matrix thead strong'), formulas);
    assert.deepEqual(values('.comparison-matrix tbody th'), ['21', '20']);
    const cell = find('.comparison-matrix tbody tr:last-child button');
    assert.equal(cell.querySelector('[data-i18n-skip]').textContent, eye === 'OD' ? '+0.10' : '-0.10');
    cell.focus();
    assert.equal(doc.activeElement, cell);
    cell.click();
  }
  assert.deepEqual(emitted, [malicious, malicious]);
  change('#compare-lens', find('#compare-lens option:last-child').value);
  assert.deepEqual(values('.comparison-matrix tbody th'), ['19', '18']);
  assert.equal(find('.comparison-matrix [data-site-highlighted]'), null);
});

test('the saved ESCRS matrix compares a single multi-formula run without inventing a missing cell', t => {
  const fixture = readFileSync(new URL('./fixtures/result-escrs-dgs/escrs-regular-live.html', import.meta.url), 'utf8');
  const dom = new JSDOM(fixture, {url: 'https://iolcalculator.escrs.org/'});
  const groups = normalizeResultGroups(readEscrsDgsResults(dom.window.document, {id: 'escrs'}));
  dom.window.close();
  const {find, change, values} = panel(t, [run('1', groups)]);
  assert.equal(find('#compare-power').value, 'all');
  assert.deepEqual(values('.comparison-matrix thead strong'), ['Cooke K6', 'EVO', 'Hill-RBF', 'Hoffer®QST', 'Kane', 'Pearl DGS']);
  assert.deepEqual(values('.comparison-matrix tbody th'), [
    '+23.50', '+23.00', '+22.50', '+22.00', '+21.50', '+21.00', '+20.50', '+20.00', '+19.50',
  ]);
  assert.deepEqual(values('.comparison-matrix tr:first-child td button [data-i18n-skip]'), ['-1.32']);
  assert.deepEqual(values('.comparison-matrix tr:last-child td button [data-i18n-skip]'), ['+1.02', '+1.34']);
  assert.deepEqual(values('.comparison-matrix [data-nearest=formula] [data-i18n-skip]'), ['-0.13', '+0.04', '+0.06', '+0.10', '+0.02', '+0.34']);
  assert.equal(find('.comparison-matrix [data-site-selected]'), null);
  assert.equal(find('.comparison-viewport').tabIndex, 0);
  assert.equal(find('#compare-power option[value="23.5"]'), null, 'a unique power is not a shared fixed option');
  change('#compare-power', 'auto');
  assert.equal(find('#compare-power').value, 'auto');
  assert.deepEqual(values('.comparison-row summary strong'), ['Cooke K6', 'EVO', 'Hill-RBF', 'Hoffer®QST', 'Kane', 'Pearl DGS']);
  assert.deepEqual(values('.comparison-power'), ['+20.50', '+21.00', '+21.50', '+21.50', '+21.00', '+21.00']);
  assert.deepEqual(values('.comparison-row b'), ['+0.34', '+0.06', '-0.13', '+0.04', '+0.10', '+0.02']);
  assert.match(find('.comparison-notes').textContent, /缺少預測值，已略過.*Cooke K6/);
  find('[data-compare-eye="OS"]').click();
  assert.deepEqual(values('.comparison-power'), ['+20.00', '+20.00', '+20.50', '+20.50', '+20.50', '+20.00']);
  assert.deepEqual(values('.comparison-row b'), ['-0.36', '-0.34', '-0.59', '-0.51', '-0.65', '-0.35']);
  find('[data-compare-eye="OD"]').click();
  change('#compare-power', '21');
  assert.equal(values('.comparison-row b').length, 5);
  assert.ok(!values('.comparison-row summary strong').includes('Cooke K6'));
  assert.match(find('.comparison-notes').textContent, /缺少預測值，已略過 Cooke K6/);
  change('#compare-power', '22');
  assert.equal(values('.comparison-row b').length, 6);
  assert.ok(values('.comparison-row b').includes('-0.60'));
  find('[data-compare-eye="OS"]').click();
  change('#compare-power', '21');
  assert.ok(values('.comparison-row b').includes('-1.00'));
});
