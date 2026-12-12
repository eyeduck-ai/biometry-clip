import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { IOL_DATABASE } from '../src/iol-data.js';
import { DEFAULT_LENS_CATALOG as catalog, LENS_DEFINITIONS, planLensSelections } from '../src/lens-registry.js';

const { version, reviewedOn } = IOL_DATABASE;
const directory = new URL(`../artifacts/lens-catalog-${version}/`, import.meta.url);
const published = IOL_DATABASE.options.filter(row => row.siteId === 'escrs');
const manufacturers = new Set(published.map(row => row.manufacturer));
const modes = new Set(published.map(row => row.mode));
const branch = (manufacturer, mode) => JSON.stringify([manufacturer, mode]);
const populated = new Set(published.map(row => branch(row.manufacturer, row.mode)));

// Each menu is exposed on both eyes. Audit OD once, retaining every duplicate
// row by its original index in the manufacturer and mode menu.
const master = new Map(catalog.sources
  .filter(source => source.siteId === 'escrs' && source.eye === 'OD')
  .map(source => [branch(source.manufacturer, source.formula), source]));
assert.equal(master.size, populated.size);
assert.equal([...master.values()].reduce((count, source) => count + source.options.length, 0), published.length);

const destinations = Object.keys(LENS_DEFINITIONS).filter(siteId => siteId !== 'escrs');
const totals = Object.fromEntries(destinations.map(siteId =>
  [siteId, { exact: 0, family: 0, geometry: 0, ambiguous: 0, none: 0, inherited: 0 }]));
const rows = [];
for (const row of published) {
  const { manufacturer, mode, optionIndex, label, value, kind } = row;
  const source = master.get(branch(manufacturer, mode));
  assert.ok(source, row.id);
  const option = source.options[optionIndex];
  assert.ok(option && option.value === value && option.label === label && option.kind === kind, row.id);
  const duplicate = source.options.filter(item => item.value === value && item.label === label).length > 1;
  assert.equal(duplicate, !!row.metadata.ambiguous, row.id);
  const entries = catalog.entries.filter(entry => entry.aliases.some(alias =>
    alias.siteId === 'escrs' && alias.controlId === source.controlId && alias.manufacturer === manufacturer &&
    alias.value === value && alias.label === label));
  const entry = !duplicate && entries.length === 1 ? entries[0] : null;
  const outcomes = {};
  for (const siteId of destinations) {
    let outcome, reason, selections = [];
    if (duplicate || entries.length > 1) {
      outcome = 'ambiguous';
      reason = duplicate ? 'ESCRS 同一選單中有重複的完全相同名稱。' : '來源無法唯一對應目錄。';
    } else if (!entry) {
      outcome = 'none';
      reason = '來源尚無已核對的目錄對照。';
    } else {
      const data = { eyes: { OD: {
        iolCatalogId: entry.id, iolSourceSite: 'escrs', iolSourceValue: value, iolSourceLabel: label,
        iolSourceControl: source.controlId, iolSourceManufacturer: manufacturer, iolSourceRole: 'primary',
      } } };
      // Keep the complete entry and both source and destination menus. Avoid
      // parsing unrelated sites on every individual resolver call.
      const subset = {
        ...catalog, entries: [entry],
        sources: [source, ...catalog.sources.filter(item => item.siteId === siteId)],
      };
      const result = planLensSelections(data, siteId, {}, { catalog: subset, eye: 'OD' });
      selections = result.selections.filter(selection => selection.role !== 'manufacturer');
      if (result.status === 'ready' && selections.length) {
        if (selections.some(item => item.kind === 'geometry')) outcome = 'geometry';
        else outcome = selections.every(item => item.kind === 'model') ? 'exact' : 'family';
      } else if (LENS_DEFINITIONS[siteId].inheritedModel) outcome = 'inherited';
      else if (result.warnings.some(warning => /無法唯一|有歧義|唯一辨識/.test(warning))) outcome = 'ambiguous';
      else outcome = 'none';
      reason = result.warnings.join(' ');
    }
    totals[siteId][outcome]++;
    outcomes[siteId] = {
      outcome, ...(reason ? { reason } : {}),
      selections: selections.map(({ controlId, value, label, kind, relation, catalogId }) =>
        ({ controlId, value, label, kind, ...(relation ? { relation } : {}), catalogId })),
    };
  }
  rows.push({
    optionId: row.id, optionIndex, manufacturer, mode, label, kind, duplicateSource: duplicate,
    catalogId: entry?.id ?? null, destinations: outcomes,
  });
}

const report = {
  format: 'biometry-lens-coverage', schemaVersion: '1.0', generatedAt: new Date().toISOString(),
  basis: 'Offline extension resolver audit of the published menus.',
  database: { version, reviewedOn, entries: IOL_DATABASE.entries.length, options: IOL_DATABASE.options.length },
  master: {
    siteId: 'escrs', manufacturers: manufacturers.size, branches: manufacturers.size * modes.size,
    nonemptyBranches: populated.size, rows: rows.length,
    normal: rows.filter(row => row.mode === 'non-toric').length,
    toric: rows.filter(row => row.mode === 'toric').length,
    duplicateSourceRows: rows.filter(row => row.duplicateSource).length,
  },
  catalog: {
    entries: catalog.entries.length, sources: catalog.sources.length,
    parameters: catalog.entries.reduce((sum, entry) => sum + (entry.parameters?.length || 0), 0),
  },
  totals, rows,
};
const table = [
  '| Calculator | Exact model | Family/group | Geometry only | Ambiguous | No mapping | Inherited |',
  '|---|---:|---:|---:|---:|---:|---:|',
  ...Object.entries(totals).map(([siteId, item]) =>
    `| ${siteId} | ${item.exact} | ${item.family} | ${item.geometry} | ${item.ambiguous} | ${item.none} | ${item.inherited} |`),
];

await mkdir(directory, { recursive: true });
await writeFile(new URL('default-lens-catalog.json', directory), JSON.stringify(catalog, null, 2) + '\n');
await writeFile(new URL('registry-coverage.json', directory), JSON.stringify(report, null, 2) + '\n');
await writeFile(new URL('registry-coverage.md', directory), [
  `# Cross-site lens coverage for iol-database v${version}`, '',
  `The shared database reviewed on ${reviewedOn} contains ${report.database.options} menu options across ${IOL_DATABASE.sites.length} calculators.`,
  `ESCRS has ${report.master.manufacturers} manufacturers and ${report.master.nonemptyBranches} populated menus across ${report.master.branches} possible manufacturer and mode combinations.`,
  `Each destination was checked against ${report.master.rows} source rows (${report.master.normal} non-toric and ${report.master.toric} toric). Of these, ${report.master.duplicateSourceRows} have indistinguishable labels within their menu.`, '',
  'The extension resolver runs offline against the bundled menu data. Exact matches retain the model identity. Family and group matches identify a published series or group. Geometry applies only to an optical configuration.', '',
  ...table, '',
  'No mapping means the bundled sources lack a verified correspondence. DGS Toric inherits its model from the preceding spherical calculation.', '',
  'These counts describe the extension resolver. They do not verify live site availability or clinical calculations.', '',
].join('\n'));
console.log(JSON.stringify({ database: report.database, master: report.master, catalog: report.catalog, totals }, null, 2));
