import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { IOL_DATABASE } from '../src/iol-data.js';
import { LENS_OTHER_DEFINITIONS } from '../src/lens-sites-other.js';

const { sites, options, links, entries } = IOL_DATABASE;
const fixture = name => readFile(new URL('./fixtures/lens-sources/' + name, import.meta.url), 'utf8');
const rows = siteId => options.filter(option => option.siteId === siteId);
const kaneRows = rows('kane');
const byEntry = new Map(entries.map(entry => [entry.id, entry]));
const memberCodes = option => links.filter(link => link.optionId === option.id && link.relation === 'member')
  .map(link => byEntry.get(link.entryId).modelCode);

// Parse only the audited array literals. Fixture scripts never execute.
function literalArray(source, marker) {
  const offset = source.indexOf(marker);
  assert.notEqual(offset, -1);
  const start = source.indexOf('[', offset);
  assert.notEqual(start, -1);
  let depth = 0, quote = '', escaped = false;
  for (let end = start; end < source.length; end++) {
    const char = source[end];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '[') depth++;
    else if (char === ']' && --depth === 0) return source.slice(start, end + 1);
  }
  assert.fail('Published literal list is not closed');
}
const jsonLiteral = source => JSON.parse(source.replace(/([,{])(\w+):/g, '$1"$2":').replace(/:\.(\d+)/g, ':0.$1'));

function checkConstant(row, expected) {
  const { rawValue, status } = row.parameters.aConstant;
  assert.equal(rawValue, expected == null ? null : String(expected), row.label);
  assert.equal(status, expected == null ? 'not-exposed' : 'observed', row.label);
}

test('all 23 Cooke choices, constants and power ranges match the published literal list', async () => {
  const source = literalArray(await fixture('cooke-lenses.js'), 'static getDefault=()=>[')
    .replace(/a\.default\[a\.default\.(\w+)\]/g, '"$1"')
    .replaceAll('o.default.iol.min', '-20').replaceAll('o.default.iol.max', '80');
  const published = jsonLiteral(source);
  assert.equal(published.length, 23);
  assert.deepEqual(rows('cooke').map(row => row.label), published.map(option => option.name));
  for (const row of rows('cooke')) {
    const option = published[row.optionIndex];
    checkConstant(row, option.aConst);
    assert.equal(row.metadata.formulaFamily, option.family);
    assert.deepEqual(row.metadata.powers, option.powers || []);
  }
});

test('DGS shares its 13-item model list across three sites and keeps Toric geometry separate', async () => {
  const dgs = await fixture('dgs-lenses.js');
  const published = jsonLiteral(literalArray(dgs, 'IOLModelItems:['));
  assert.equal(published.length, 13);
  for (const siteId of ['solver-regular', 'solver-complex', 'solver-second']) {
    assert.deepEqual(rows(siteId).map(row => row.label), published.map(option => option.text));
    for (const row of rows(siteId)) {
      const option = published[row.optionIndex];
      assert.equal(row.metadata.siteType, option.type);
      checkConstant(row, option.aconst);
    }
  }
  const geometry = rows('solver-toric');
  assert.deepEqual(geometry.map(row => row.label), jsonLiteral(literalArray(dgs, 'style:[')).map(option => option.text));
  assert.ok(geometry.every(row => row.kind === 'geometry' && row.entryId === null));
});

test('explicit Cooke and DGS group members cannot be inferred from group selections', () => {
  const cooke = rows('cooke').find(row => row.label === 'J&J Tecnis 1-Piece (ZCB00, ICB00, ZCU***, ZXR00)');
  const dgs = rows('solver-regular').find(row => row.label === 'PCB00/ZCB00');
  assert.equal(cooke.kind, 'group');
  assert.equal(dgs.kind, 'group');
  assert.deepEqual(cooke.metadata.memberCodes, ['ZCB00', 'ICB00', 'ZXR00']);
  assert.deepEqual(cooke.metadata.memberCodePatterns, ['ZCU???']);
  assert.deepEqual(dgs.metadata.memberCodes, ['PCB00', 'ZCB00']);
  assert.ok(memberCodes(cooke).includes('ZCU150'));
  assert.deepEqual(memberCodes(dgs).sort(), ['PCB00', 'ZCB00']);
  assert.notEqual(cooke.parameters.aConstant.rawValue, dgs.parameters.aConstant.rawValue);
  for (const row of options.filter(option => option.label.startsWith('Other'))) {
    assert.equal(row.entryId, null);
    assert.ok(!links.some(link => link.optionId === row.id));
  }
});

test('site controls expose only menu identities from the shared database for the appropriate eye', () => {
  assert.equal(Object.keys(LENS_OTHER_DEFINITIONS).length, 6);
  for (const { siteId, url, controls } of Object.values(LENS_OTHER_DEFINITIONS)) {
    assert.equal(sites.find(site => site.id === siteId).url, url);
    for (const control of controls) {
      const expected = rows(siteId).filter(row => row.controlIds.includes(control.id))
        .map(({ label, value, kind, metadata }) => ({ label, value, kind, available: metadata.available }));
      assert.ok(expected.length);
      assert.deepEqual(control.options, expected);
    }
  }
  for (const siteId of ['cooke', 'kane', 'solver-regular']) {
    assert.deepEqual(LENS_OTHER_DEFINITIONS[siteId].controls.map(control => control.eye), ['OD', 'OS']);
  }
  assert.deepEqual(LENS_OTHER_DEFINITIONS['solver-regular'].controls.map(c => c.scopeSelector),
    ['.iol-right-v-sheet', '.iol-left-v-sheet']);
  for (const siteId of ['solver-complex', 'solver-second']) {
    assert.equal(LENS_OTHER_DEFINITIONS[siteId].controls.length, 1);
    assert.equal(LENS_OTHER_DEFINITIONS[siteId].controls[0].eye, undefined);
  }
  const toric = LENS_OTHER_DEFINITIONS['solver-toric'];
  assert.equal(toric.inheritedModel, true);
  assert.equal(toric.modelEntrySiteId, 'solver-regular');
  assert.deepEqual(toric.controls.map(c => c.role), ['geometry']);
});

test('Kane selectors, constant fields and mode transitions match its published change handler', async () => {
  const kane = await fixture('kane-handlers.js');
  for (const [index, control] of LENS_OTHER_DEFINITIONS.kane.controls.entries()) {
    assert.equal(control.selector, `select.d-block[name="ioltype_${index + 1}"]`);
    assert.ok(kane.includes(control.selector));
    assert.equal(control.parameters[0].selector, `#A-Constant${index + 1}`);
    assert.ok(kane.includes(`[name="aconstant_${index + 1}"]`));
    assert.deepEqual(control.changeEffects, ['constant', 'toric-mode']);
    assert.deepEqual(control.emptyValues, ['0', '']);
  }
  assert.ok(kane.includes('if ((v[3] == 1) || (v[3] == 2))'));
  assert.ok(kane.includes('if ((v[3] == 3) || (v[3] == 4))'));
});

test('both Kane controls match the 29 non-placeholder choices and complete preset table', async () => {
  const capture = JSON.parse(await fixture('kane-options.json'));
  assert.equal(capture.selects.length, 2);
  assert.deepEqual(capture.selects[0].options, capture.selects[1].options);
  const identity = ({ value, label }) => ({ value, label });
  const published = capture.selects[0].options.filter(option => option.value !== '0').map(identity);
  assert.equal(published.length, 29);
  assert.deepEqual(kaneRows.map(identity), published);
  const match = /^\s*document\.ioltypes\s*=\s*(\{.*\})\s*;\s*$/.exec(capture.scriptTexts[0]);
  assert.ok(match);
  const table = JSON.parse(match[1]);
  for (const row of kaneRows) {
    const values = table['v' + row.value];
    assert.equal(row.label, values[0]);
    checkConstant(row, values[1]);
    assert.equal(row.metadata.siteTypeId, values[2]);
    assert.equal(row.metadata.modeFlag, values[3]);
    assert.deepEqual(row.controlIds, ['model-OD', 'model-OS']);
  }
});

test('Kane model codes, cylinder families and constants are kept distinct from DGS', () => {
  const models = kaneRows.filter(row => row.kind === 'model');
  assert.equal(models.length, 6);
  assert.deepEqual(models.map(row => byEntry.get(row.entryId).modelCode).sort(),
    ['MN60MA', 'SA60AT', 'SN60WF', 'AR40e', 'ZCB00', '409M'].sort());
  for (const [label, pattern, code] of [['Alcon SN6ATx', 'SN6AT?', 'SN6AT2'], ['J+J ZCTx', 'ZCT???', 'ZCT150']]) {
    const row = kaneRows.find(option => option.label === label);
    assert.equal(row.kind, 'family');
    assert.deepEqual(row.metadata.memberCodePatterns, [pattern]);
    assert.ok(memberCodes(row).includes(code));
  }
  const zcb = kaneRows.find(row => row.value === '4');
  assert.equal(zcb.parameters.aConstant.rawValue, '119.36');
  const dgs = rows('solver-regular').find(row => row.label === 'PCB00/ZCB00');
  assert.notEqual(zcb.parameters.aConstant.rawValue, dgs.parameters.aConstant.rawValue);
});

test('manufacturer-verified Aspire/Envy variants project to their own Kane family', () => {
  const families = { 27: ['EA', 'EPA'], 28: ['ETA', 'ETPA'], 29: ['EN', 'EPN'], 30: ['ETN', 'ETPN'] };
  for (const [value, codes] of Object.entries(families)) {
    const row = kaneRows.find(option => option.value === value);
    assert.equal(row.kind, 'family');
    assert.deepEqual(row.metadata.memberCodes, codes);
    assert.equal(row.metadata.membershipEvidenceUrl, 'https://ifu.bausch.com/archive/');
    assert.equal(byEntry.get(row.entryId).kind, 'family');
    for (const code of codes) assert.ok(memberCodes(row).includes(code));
  }
});
