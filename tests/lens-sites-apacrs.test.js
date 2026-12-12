import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { IOL_DATABASE } from '../src/iol-data.js';
import { APACRS_LENS_DEFINITIONS, EVO_TECNIS_LENS_DEFINITIONS } from '../src/lens-sites-apacrs.js';

const { sites, options, entries, links } = IOL_DATABASE;
const fixture = name => readFile(new URL('./fixtures/lens-sources/' + name, import.meta.url), 'utf8');
const rows = siteId => options.filter(option => option.siteId === siteId);
const byOption = new Map(options.map(option => [option.id, option]));
const byEntry = new Map(entries.map(entry => [entry.id, entry]));
const identity = ({ value, label }) => ({ value, label });

test('EVO controls and option labels match the published HTML for both calculators', async t => {
  for (const [siteId, path] of [['evo', 'evo-regular.html'], ['evo-toric', 'evo-toric.html']]) {
    const dom = new JSDOM(await fixture(path));
    t.after(() => dom.window.close());
    const control = EVO_TECNIS_LENS_DEFINITIONS[siteId].controls[0];
    const select = dom.window.document.querySelector(control.selector);
    const published = [...select.options].map(option => ({ value: option.value, label: option.label.trim() }));
    assert.deepEqual(control.options.map(identity), published);
    assert.deepEqual(rows(siteId).map(identity), published);
    assert.equal(control.navigationExpected, true);
    assert.match(select.getAttribute('onchange'), /__doPostBack/);
    assert.ok(dom.window.document.querySelector(control.parameters[0].selector));
    assert.ok(rows(siteId).every(row => row.parameters.aConstant.status === 'not-collected'));
  }
});

test('EVO group and geometry choices never identify a single physical model', () => {
  const { guide } = sites.find(site => site.id === 'evo');
  assert.deepEqual(guide.regular.find(rule => rule.target === 'MA60MA').members, ['MA60MA', 'MA60AC', 'MN60AC']);
  assert.equal(rows('evo').filter(row => row.kind === 'model').length, 10);
  for (const value of ['MA60MA', 'Tecnis', 'AR40e/E/M']) {
    const row = rows('evo').find(option => option.value === value);
    assert.equal(row.kind, 'family');
    assert.equal(byEntry.get(row.entryId).kind, 'family');
  }
  for (const [siteId, values] of [['evo', ['Standard']], ['evo-toric', ['Posterior', 'Anterior', 'Bitoric']]]) {
    const control = EVO_TECNIS_LENS_DEFINITIONS[siteId].controls[0];
    assert.deepEqual(control.geometryValues.toSorted(), values.toSorted());
    for (const row of rows(siteId).filter(o => values.includes(o.value))) {
      assert.equal(row.kind, 'geometry');
      assert.equal(row.entryId, null);
    }
  }
  for (const rule of guide.toric) assert.ok(rows('evo-toric').some(row => row.value === rule.target));
});

test('TECNIS memberships match every published region and preserve both ZCB00 families', async () => {
  const js = await fixture('tecnis-matrix.js');
  const matrix = JSON.parse(js.match(/const matrix = (\{.*\});/)[1]);
  const expected = matrix.location.flatMap(region => region.lens.flatMap(family =>
    family.models.map(code => [region.name, family.name, code])));
  const members = links.filter(link => link.relation === 'member' && byOption.get(link.optionId).siteId === 'tecnis-toric');
  const actual = members.flatMap(link => {
    const family = byOption.get(link.optionId);
    assert.equal(family.kind, 'family');
    assert.equal('parameters' in link, false);
    return link.regions.map(region => [region, family.value, byEntry.get(link.entryId).modelCode]);
  });
  assert.deepEqual(actual.sort(), expected.sort());
  assert.equal(new Set(members.map(link => link.entryId)).size, 118);
  const families = code => members.filter(link => byEntry.get(link.entryId).modelCode === code)
    .map(link => byOption.get(link.optionId).value).sort();
  assert.deepEqual(families('ZCB00'), ['Monofocal', 'Monofocal-II']);
  assert.deepEqual(families('ZCU150'), ['Monofocal-II']);
});

test('every selectable TECNIS model belongs to its target family wherever that family is shown', async () => {
  // Clip checks which family options the calculator actually enables. The
  // flat catalog has no way to express narrower region rules for one member.
  const js = await fixture('tecnis-matrix.js');
  const { location } = JSON.parse(js.match(/const matrix = (\{.*\});/)[1]);
  const selectable = new Set(options.map(o => o.entryId));
  const regional = links.filter(l => l.regions && selectable.has(l.entryId));
  assert.ok(regional.length > 0);
  for (const link of regional) {
    const value = byOption.get(link.optionId).value;
    const regions = location.filter(region => region.lens.some(f => f.name === value));
    assert.deepEqual(new Set(link.regions), new Set(regions.map(r => r.name)), link.entryId);
  }
});

test('TECNIS selectors read all 16 published family labels and method controls', async t => {
  const dom = new JSDOM(await fixture('tecnis-calculator.html'));
  t.after(() => dom.window.close());
  const { document } = dom.window;
  const control = EVO_TECNIS_LENS_DEFINITIONS['tecnis-toric'].controls[0];
  const published = [...document.querySelectorAll(control.selector)].map(node => ({
    value: node.getAttribute(control.valueAttribute), label: node.querySelector(control.labelSelector).alt,
  }));
  assert.equal(published.length, 16);
  assert.deepEqual(control.options.map(identity), published);
  assert.ok(control.options.every(option => option.kind === 'family'));
  assert.ok(document.querySelector(control.selectedSelector));
  assert.ok(document.querySelector(control.parameters[0].selector));
  assert.ok(document.querySelector(control.parameters[0].methodSelector));
  assert.equal(document.querySelector(control.requireNoResultsSelector), null);
});

test('APACRS preserves all six native menus and keeps implanted and exchange controls distinct', async () => {
  const { sources } = JSON.parse(await fixture('apacrs-sources.json'));
  assert.equal(sources.length, 6);
  assert.equal(Object.keys(APACRS_LENS_DEFINITIONS).length, 5);
  assert.deepEqual(APACRS_LENS_DEFINITIONS['barrett-rx'].controls.map(({ id, role, selector }) => [id, role, selector]), [
    ['implanted', 'implanted', '#MainContent_IOLModel'], ['exchange', 'exchange', '#MainContent_IOLModelEx'],
  ]);
  for (const source of sources) {
    const site = APACRS_LENS_DEFINITIONS[source.siteId];
    const control = site.controls.find(item => item.id === source.controlId);
    assert.equal(site.url, source.url);
    assert.equal(control.control, source.control);
    assert.equal(control.navigationExpected, true);
    assert.equal(control.options.length, 38);
    // The original menu did not distinguish the Mini WELL variant. The shared
    // database classifies this label as a family while preserving its native value.
    const expected = source.options.map(o => o.value === 'SIFI Mini WELL' ? { ...o, kind: 'family' } : o);
    assert.deepEqual(control.options, expected);
    assert.deepEqual(control.geometryValues, ['Personal Constant']);
    assert.deepEqual(control.familyValues, expected.filter(o => o.kind === 'family').map(o => o.value));
    assert.ok(control.options.some(o => o.value === 'Alcon MN60MA'));
    assert.ok(control.options.every(o => o.value !== 'Alcon MA60MA'));
  }
});

test('all 222 APACRS presets stay scoped to their own option, role and parameter selectors', () => {
  const presets = options.filter(row => row.siteId.startsWith('barrett-') && row.entryId);
  assert.equal(presets.length, 222);
  assert.equal(new Set(presets.map(row => [row.siteId, row.role, row.value].join(':'))).size, 222);
  for (const row of presets) {
    const control = APACRS_LENS_DEFINITIONS[row.siteId].controls.find(c => c.role === row.role);
    assert.deepEqual(row.controlIds, [control.id]);
    assert.ok(control.options.some(o => o.value === row.value && o.label === row.label));
    assert.deepEqual(Object.keys(row.parameters).sort(), ['aConstant', 'lensFactor']);
    for (const { key, selector, unit } of control.parameters) {
      const parameter = row.parameters[key];
      assert.equal(parameter.status, 'observed');
      assert.match(parameter.rawValue, /^\d+(?:\.\d+)?$/);
      assert.equal(parameter.unit, unit);
      assert.equal(parameter.sourceControl, selector);
      assert.equal(selector.endsWith('Ex'), row.role === 'exchange');
    }
  }
  for (const role of ['implanted', 'exchange']) {
    assert.equal(presets.filter(row => row.siteId === 'barrett-rx' && row.role === role).length, 37);
  }
});

test('APACRS member projections use published TECNIS series without assuming USA variants', () => {
  const members = links.filter(link => link.relation === 'member' && link.entryId.startsWith('model:johnson-johnson:'));
  const matrix = new Set(members.filter(link => byOption.get(link.optionId).siteId === 'tecnis-toric').map(link => link.entryId));
  const projections = members.filter(link => byOption.get(link.optionId).siteId.startsWith('barrett-'));
  assert.ok(projections.length > 200);
  for (const link of projections) {
    const row = byOption.get(link.optionId);
    assert.equal(row.kind, 'family');
    assert.ok(!row.value.includes('(USA)'));
    assert.equal('parameters' in link, false);
    assert.ok(matrix.has(link.entryId));
    assert.ok(byEntry.get(link.entryId).modelCode.startsWith(row.value.replace(/^J&J /, '')));
  }
  assert.equal(projections.filter(link => byEntry.get(link.entryId).modelCode === 'ZCU150').length, 6);
});
