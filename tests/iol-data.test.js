import test from 'node:test';
import assert from 'node:assert/strict';
import { IOL_DATABASE as db, currentLensId } from '../src/iol-data.js';
import { DEFAULT_LENS_CATALOG as catalog, mergeLensCatalog, planLensSelections } from '../src/lens-registry.js';
import { lensMarkup } from '../src/lens-ui.js';

const entries = new Map(catalog.entries.map(entry => [entry.id, entry]));
const plan = (id, site, doc) => planLensSelections({ eyes: { OD: { iolCatalogId: id } } }, site, {}, { catalog: doc });

test('Clip exposes exactly the identities backed by published options and keeps both eyes and roles', () => {
  const rows = db.options.filter(o => o.entryId);
  assert.deepEqual(new Set(entries.keys()), new Set(rows.map(o => o.entryId)));
  assert.equal(catalog.entries.flatMap(e => e.aliases).length, rows.reduce((n, o) => n + o.controlIds.length, 0));
  for (const row of rows) {
    for (const controlId of row.controlIds) {
      const matches = entries.get(row.entryId).aliases.filter(a =>
        a.siteId === row.siteId && a.controlId === controlId && a.role === row.role &&
        a.value === row.value && a.label === row.label &&
        (row.siteId !== 'escrs' || a.manufacturer === row.manufacturer));
      assert.equal(matches.length, 1, row.id);
    }
  }
  const matrixOnly = 'model:johnson-johnson:ZCU150';
  assert.ok(db.entries.some(e => e.id === matrixOnly));
  assert.equal(entries.has(matrixOnly), false);
  assert.equal(plan(matrixOnly, 'tecnis-toric').status, 'manual');
});

test('published one-way mappings resolve to the correct level and never carry numeric presets', () => {
  for (const [id, site, label] of [
    ['model:johnson-johnson:DIB00', 'evo', 'J&J Eyhance'],
    ['model:alcon:DFT015', 'evo', 'Alcon Vivity'],
    ['model:hoya:XY1', 'solver-regular', 'Vivinex'],
  ]) {
    const { status, selections } = plan(id, site);
    assert.equal(status, 'ready');
    assert.deepEqual(selections.map(s => s.label), [label]);
    assert.ok(['family', 'group'].includes(selections[0].kind));
    assert.equal('parameters' in selections[0], false);
    assert.ok(!entries.get(id).aliases.some(a => a.siteId === site));
  }
  assert.equal(plan('model:johnson-johnson:ZCB00', 'tecnis-toric').status, 'manual');
  const eyhance = entries.get('model:johnson-johnson:DIB00').targets.find(t => t.siteId === 'evo');
  assert.equal(eyhance.evidenceUrl, 'https://tecnistoriccalc.com/calculator/');
});

test('retired IDs resolve in selection and search, including a model reclassified as a family', () => {
  for (const { from, to } of db.changes) {
    assert.equal(currentLensId(from), to);
    assert.ok(entries.has(to), to);
    assert.equal(entries.has(from), false);
  }
  assert.equal(entries.get(currentLensId('model:sifi:MINIWELL')).kind, 'family');
  const oldId = 'model:ophtec:PC565';
  assert.deepEqual(plan(oldId, 'escrs').selections.map(s => s.label), ['Ophtec', 'PC 565']);
  assert.match(lensMarkup({ catalog, data: { eyes: { OD: { iolCatalogId: oldId } } } }), /value="model:ophtec:565" selected/);
  assert.match(lensMarkup({ catalog, search: 'SofPort AO' }), /value="model:bausch-lomb:LI61AO"/);
});

test('merging a legacy cache retires old projections, preserving custom evidence on repeated loads', () => {
  const date = '2026-11-15T00:00:00.000Z';
  const pc = entries.get('model:ophtec:565');
  const dib = entries.get('model:johnson-johnson:DIB00');
  const extra = { siteId: 'local-test', value: 'test', label: 'Local label', role: 'primary',
    evidenceUrl: 'https://example.org/catalog', verifiedAt: date };
  const observed = { ...pc.parameters[0], capturedAt: '2026-12-01T08:00:00.000Z' };
  const cached = { ...catalog, sources: [], entries: [
    { ...pc, id: 'model:ophtec:PC565', name: 'PC 565', modelCode: 'PC 565',
      aliases: [...pc.aliases.filter(a => a.siteId === 'escrs'), extra], parameters: [observed] },
    { ...dib, targets: [
      { siteId: 'evo', controlId: 'primary', role: 'primary', value: 'Tecnis', label: 'Tecnis',
        kind: 'family', relation: 'member', evidenceUrl: 'https://www.evoiolcalculator.com/start.aspx', verifiedAt: date },
      { ...extra, label: 'Local series', value: 'series', kind: 'family', relation: 'member' },
    ] },
  ] };
  const merged = mergeLensCatalog(cached);
  assert.equal(merged.entries.length, entries.size);
  const updated = merged.entries.find(e => e.id === pc.id);
  assert.deepEqual(updated.aliases.at(-1), extra);
  assert.deepEqual(updated.parameters.at(-1), observed);
  assert.equal(merged.entries.find(e => e.id === dib.id).targets.at(-1).label, 'Local series');
  assert.deepEqual(plan(dib.id, 'evo', merged).selections.map(s => s.label), ['J&J Eyhance']);
  assert.deepEqual(mergeLensCatalog(merged), merged);
});
