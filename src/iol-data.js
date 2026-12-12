import data from 'iol-database/data' with { type: 'json' };

// This is a fixed build input. Runtime site permissions, selectors and actions
// are defined in Clip, never taken from the dataset or a remote response.
if (data.format !== 'iol-database' || data.schemaVersion !== '1.0') {
  throw new Error('不支援的 IOL 資料庫版本。');
}
export const IOL_DATABASE = data;
const sites = new Map(data.sites.map(s => [s.id, s]));
const options = new Map(data.options.map(o => [o.id, o]));
const redirects = new Map(data.changes.map(c => [c.from, c.to]));
const ambiguous = data.options.filter(o => o.metadata.ambiguous);

export const currentLensId = id => redirects.get(id) ?? id;
export function isAmbiguousLens({ siteId, manufacturer, controlId, label, value }) {
  return ambiguous.some(o => o.siteId === siteId && o.value === value && o.label === label &&
    (!manufacturer || o.manufacturer === manufacturer) && (!controlId || o.controlIds.includes(controlId)));
}

function option({ label, value, kind, metadata }) {
  return { label, value, kind, available: metadata.available };
}
export function siteOptions(siteId, controlId) {
  return data.options.filter(o => o.siteId === siteId && o.controlIds.includes(controlId)).map(option);
}

function alias(row, controlId) {
  return {
    siteId: row.siteId, controlId, role: row.role, value: row.value, label: row.label,
    ...(row.siteId === 'escrs' && { manufacturer: row.manufacturer }),
    evidenceUrl: sites.get(row.siteId).url, verifiedAt: row.capturedAt,
  };
}

// Translate only the part representable by the Clip 1.1 exchange format.
// Matrix-only codes cannot serve as a selected option. A directional link
// never becomes an alias, and never contributes the destination's constants.
export function createClipCatalog(definitions) {
  const menus = new Map(), entries = new Map(), regular = new Set();
  for (const { id, manufacturer, modelCode, name, kind } of data.entries) {
    entries.set(id, { id, manufacturer, modelCode, name, kind, aliases: [], targets: [], parameters: [] });
  }
  for (const row of data.options) {
    const { siteId, role, manufacturer, capturedAt } = row;
    const site = sites.get(siteId), entry = entries.get(row.entryId);
    const escrs = siteId === 'escrs';
    if (escrs && row.mode === 'non-toric' && entry) regular.add(entry.id);
    for (const controlId of row.controlIds) {
      const definition = definitions[siteId];
      const control = definition?.controls.find(c => c.id === controlId && c.role === role);
      if (!control || definition.url !== site.url || control.control !== row.metadata.control) {
        throw new Error(`IOL 資料庫與網站設定不符：${siteId}/${controlId}`);
      }
      const formula = escrs ? row.mode : control.formula;
      const key = JSON.stringify([siteId, controlId, formula, escrs && manufacturer]);
      if (!menus.has(key)) menus.set(key, {
        siteId, controlId, role, ...(control.eye && { eye: control.eye }),
        ...(formula && { formula }), ...(escrs && { manufacturer }), url: site.url,
        capturedAt, control: control.control, options: [], selected: null, parameters: [],
      });
      menus.get(key).options.push(option(row));
      if (!entry) continue;
      entry.aliases.push(alias(row, controlId));
      for (const [key, p] of Object.entries(row.parameters)) {
        // 1.1 requires a unit. ESCRS observations have no published unit and
        // remain available directly in the JSON, including duplicate rows.
        if (p.status !== 'observed' || !p.unit) continue;
        entry.parameters.push({ siteId, controlId, ...(formula && { formula }), key,
          value: p.rawValue, unit: p.unit, evidenceUrl: site.url, capturedAt });
      }
    }
  }
  for (const link of data.links) {
    const entry = entries.get(link.entryId), dest = options.get(link.optionId);
    if (!entry.aliases.length) continue;
    // Catalog 1.1 disallows URL parameters. For links to a query-based
    // document retain the destination menu URL and keep full evidence in JSON.
    const evidence = new URL(link.evidenceUrl);
    const evidenceUrl = evidence.search || evidence.hash ? sites.get(dest.siteId).url : link.evidenceUrl;
    for (const controlId of dest.controlIds) {
      entry.targets.push({ ...alias(dest, controlId), evidenceUrl, kind: dest.kind, relation: link.relation });
    }
  }
  // EVO's published fallback for an unlisted regular IOL is geometry only.
  // Limit it to known non-toric models without a specific EVO destination.
  const guide = sites.get('evo').guide;
  const fallback = guide.regular.find(rule => rule.otherIols && rule.excludeExplicit);
  const standard = data.options.find(o => o.siteId === 'evo' && o.kind === 'geometry' && o.value === fallback?.target);
  if (standard) for (const id of regular) {
    const entry = entries.get(id);
    if (entry.kind !== 'model' || [...entry.aliases, ...entry.targets].some(a => a.siteId === 'evo')) continue;
    entry.targets.push({ ...alias(standard, standard.controlIds[0]), evidenceUrl: guide.url,
      kind: 'geometry', relation: 'geometry' });
  }
  return {
    format: 'biometry-lens-catalog', schemaVersion: '1.1', exportedAt: data.reviewedOn + 'T00:00:00.000Z',
    sources: [...menus.values()], entries: [...entries.values()].filter(e => e.aliases.length),
  };
}
