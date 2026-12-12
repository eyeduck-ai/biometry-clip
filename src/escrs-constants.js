/** Queryable research data. Missing constants are never inferred or converted. */
export const ESCRS_PARAMETER_KEYS=Object.freeze(['barrettAConstant','cookeAConstant','evoAConstant','hillRbfAConstant','hofferPacd','kaneAConstant','pearlDgsAConstant']);
const statuses=new Set(['observed','blank','not-exposed','not-collected']);

/** Project the shared options into the original ESCRS research format, including ambiguous rows. */
export function escrsConstantsFromDatabase(database) {
  if (database?.format !== 'iol-database' || database.schemaVersion !== '1.0') {
    throw new Error('不支援的 IOL 資料庫格式。');
  }
  const site = database.sites.find(site => site.id === 'escrs');
  const options = database.options.filter(option => option.siteId === 'escrs');
  if (!site?.url || !options.length) throw new Error('IOL 資料庫缺少 ESCRS 來源或晶體選項。');

  const rows = options.map(({ manufacturer, mode, optionIndex, label, capturedAt, metadata, parameters }) => {
    const { rowId, captureMethod, verifiedAfterClear, selectionContext, revealedInMode, sourceSelectionVerified } = metadata;
    if (rowId !== JSON.stringify([mode, manufacturer, optionIndex, label])) {
      throw new Error('ESCRS 來源列識別與選單不符。');
    }
    return {
      id: rowId, manufacturer, mode, optionIndex, label, sourceUrl: site.url,
      capturedAt, captureMethod, verifiedAfterClear,
      ...(selectionContext ? { selectionContext, revealedInMode, sourceSelectionVerified } : {}),
      parameters: Object.fromEntries(Object.entries(parameters).map(([key, { rawValue, status }]) =>
        [key, { rawValue, status }])),
    };
  });
  const data = validateEscrsConstants({
    format: 'biometry-escrs-formula-constants', schemaVersion: '1.0', sourceUrl: site.url,
    capturedAt: site.capturedAt ?? rows.map(row => row.capturedAt).filter(Boolean).sort().at(-1),
    formulas: site.formulas, rows,
  });
  return { ...data, coverage: observationCoverage(rows) };
}

function observationCoverage(rows) {
  const counts = Object.fromEntries([...statuses].map(status => [status, 0]));
  const byMode = { 'non-toric': { totalRows: 0, collectedRows: 0 }, toric: { totalRows: 0, collectedRows: 0 } };
  const labels = new Map();
  let collectedRows = 0, fullyCollectedRows = 0;
  for (const row of rows) {
    const key = JSON.stringify([row.mode, row.manufacturer, row.label]);
    labels.set(key, (labels.get(key) ?? 0) + 1);
    byMode[row.mode].totalRows++;
    const values = Object.values(row.parameters);
    for (const { status } of values) counts[status]++;
    if (!row.verifiedAfterClear) continue;
    byMode[row.mode].collectedRows++;
    collectedRows++;
    if (values.every(p => p.status === 'observed' || p.status === 'blank')) fullyCollectedRows++;
  }
  const duplicates = [...labels.values()].filter(count => count > 1);
  return {
    totalRows: rows.length, collectedRows, fullyCollectedRows, totalParameterSlots: rows.length * ESCRS_PARAMETER_KEYS.length,
    statuses: counts, complete: fullyCollectedRows === rows.length, duplicateLabelGroups: duplicates.length,
    duplicateSourceRows: duplicates.reduce((sum, count) => sum + count, 0), byMode,
  };
}

export function validateEscrsConstants(data){
  if(data?.format!=='biometry-escrs-formula-constants'||data.schemaVersion!=='1.0'||!Array.isArray(data.rows)||!Array.isArray(data.formulas))throw new Error('ESCRS 參數查詢檔格式不正確。');
  const formulas=data.formulas.map(f=>f.key);
  if(formulas.length!==7||new Set(formulas).size!==7||ESCRS_PARAMETER_KEYS.some(k=>!formulas.includes(k)))throw new Error('查詢檔必須明確包含七種公式欄位。');
  const ids=new Set();
  for(const row of data.rows){
    if(typeof row.id!=='string'||!row.id||ids.has(row.id)||!row.manufacturer||!row.label||!Number.isInteger(row.optionIndex))throw new Error('晶體來源列缺少識別資訊或包含重複 ID。');
    ids.add(row.id);
    if(!row.parameters||Object.keys(row.parameters).length!==7)throw new Error(`${row.id} 缺少七公式狀態。`);
    for(const key of ESCRS_PARAMETER_KEYS){
      const p=row.parameters[key];
      if(!p||!statuses.has(p.status))throw new Error(`${row.id} 的 ${key} 狀態無效。`);
      if(p.status==='observed'&&(typeof p.rawValue!=='string'||!p.rawValue.trim()||!Number.isFinite(Number(p.rawValue))))throw new Error(`${row.id} 的 ${key} 已讀值不是數值字串。`);
      if(p.status!=='observed'&&p.rawValue!==null)throw new Error(`${row.id} 的 ${key} 缺值須保留 null。`);
    }
  }
  return data;
}

export function escrsConstantsCsv({ formulas, rows }) {
  const fields = ['manufacturer','mode','optionIndex','label','sourceUrl','capturedAt','captureMethod'];
  const columns = [...fields, ...formulas.flatMap(({ key }) => [key, key + 'Status'])];
  const values = rows.map(row => [
    ...fields.map(key => row[key]),
    ...formulas.flatMap(({ key }) => [row.parameters[key].rawValue, row.parameters[key].status]),
  ]);
  const cell = value => '"' + String(value ?? '').replaceAll('"', '""') + '"';
  return '\uFEFF' + [columns, ...values].map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

export function queryEscrsConstants(data,{query='',manufacturer='',mode='',status=''}={}){
  const term=String(query).normalize('NFKC').trim().toLocaleLowerCase();
  return data.rows.filter(row=>(!term||`${row.manufacturer} ${row.label} ${row.id}`.normalize('NFKC').toLocaleLowerCase().includes(term))&&(!manufacturer||row.manufacturer===manufacturer)&&(!mode||row.mode===mode)&&(!status||Object.values(row.parameters).some(p=>p.status===status)));
}

export function summarizeEscrsConstants(data){
  const result={rows:data.rows.length,checkedRows:0,completeSevenRows:0,observed:0,blank:0,notExposed:0,notCollected:0,byFormula:Object.fromEntries(ESCRS_PARAMETER_KEYS.map(k=>[k,{observed:0,blank:0,'not-exposed':0,'not-collected':0}]))};
  for(const row of data.rows){
    const values=ESCRS_PARAMETER_KEYS.map(k=>row.parameters[k]);
    if(values.every(p=>p.status!=='not-collected'))result.checkedRows++;
    if(values.every(p=>p.status==='observed'))result.completeSevenRows++;
    for(const key of ESCRS_PARAMETER_KEYS){const status=row.parameters[key].status;result.byFormula[key][status]++;result[status==='not-collected'?'notCollected':status==='not-exposed'?'notExposed':status]++;}
  }
  return result;
}
