import { cleanCase, emptyCase, EYE_FIELDS, NUMERIC_FIELDS, PATIENT_FIELDS, validateCase } from './model.js';
import {cleanParserReport} from './parser-report.js';

export const SESSION_KEY = 'biometrySession';
export const IMPORTS_KEY = 'biometrySessionImports';
const copy = value => structuredClone(value);
export class SessionConflict extends Error {
  constructor(code, message) { super(message); this.name = 'SessionConflict'; this.code = code; }
}
function cleanSelection(value) {
  if(!value || typeof value.patientId!=='string' || !value.patientId || value.patientId.length>100)return undefined;
  if(value.measurementId!=null&&(typeof value.measurementId!=='string'||!value.measurementId||value.measurementId.length>100))return undefined;
  return {patientId:value.patientId,measurementId:value.measurementId??null};
}

// Only library references belong in session history. A draft or temporary
// import has no saved measurement and leaves the previous order intact.
function retainRecentMeasurements(next, previous) {
  const history = Array.isArray(previous.recentMeasurements) ? previous.recentMeasurements : [];
  const recent = [];
  for (const item of [next.selection, ...history]) {
    const ref = cleanSelection(item);
    if (!ref?.measurementId || recent.some(({patientId, measurementId}) => patientId === ref.patientId && measurementId === ref.measurementId)) continue;
    recent.push(ref);
    if (recent.length === 10) break;
  }
  if (recent.length) next.recentMeasurements = recent;
}

const hasMeasurements = eye => NUMERIC_FIELDS.some(key => eye[key] != null && eye[key] !== '');
const validImportId = id => typeof id === 'string' && id.length > 0 && id.length <= 100;
const noMeasurements = '請至少選擇一筆含有眼部測量值的紀錄。';
const importsChanged = '暫存紀錄已變更，請重新選取。';
function preferMeasuredEye(data) {
  const other = data.activeEye === 'OD' ? 'OS' : 'OD';
  if (!hasMeasurements(data.eyes[data.activeEye]) && hasMeasurements(data.eyes[other])) data.activeEye = other;
  return data;
}
function importEntry(item, id, createdAt) {
  if (!item?.data) throw new Error(noMeasurements);
  const text = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
  const measuredAt = text(item.measuredAt, 40);
  if (measuredAt && !Number.isFinite(Date.parse(measuredAt))) throw new Error('測量日期格式不正確。');
  return { id, createdAt, label: text(item.label, 150), source: text(item.source, 500), measuredAt, data: cleanCase(item.data) };
}

// Only the service worker owns this queue. Patches read the latest committed
// record, so independent floating panels never replace each other's whole case.
export function createSessionStore(storage, { newToken = () => crypto.randomUUID() } = {}) {
  let record;
  let imports;
  let initialization;
  let queue = Promise.resolve();
  async function initialize() {
    if (record) return record;
    if (!initialization) initialization = (async () => {
      const saved = await storage.get([SESSION_KEY, 'biometryCase']);
      const existing = saved[SESSION_KEY];
      if (existing && typeof existing.caseToken === 'string' && existing.caseToken && Number.isSafeInteger(existing.revision) && existing.revision >= 0) {
        try {
          record = { data: cleanCase(existing.data), revision: existing.revision, caseToken: existing.caseToken, lastWriter: typeof existing.lastWriter === 'string' ? existing.lastWriter : '' };
          const selection = cleanSelection(existing.selection);
          if (selection) record.selection = selection;
          else if (validImportId(existing.importId)) record.importId = existing.importId;
          retainRecentMeasurements(record, existing);
          return record;
        } catch(error) { if(error.code==='PARSER_REPORT')throw error; /* Invalid old data is replaced with a new empty case. */ }
      }
      let data = emptyCase();
      try { if (saved.biometryCase) data = cleanCase(saved.biometryCase); } catch(error) { if(error.code==='PARSER_REPORT')throw error; /* Treat invalid legacy data as empty. */ }
      const next = { data, revision: 0, caseToken: newToken(), lastWriter: '' };
      await storage.set({ [SESSION_KEY]: next, biometryCase: next.data });
      record = next;
      return record;
    })().catch(error => { initialization = undefined; throw error; });
    return initialization;
  }
  function serialize(work) {
    const next = queue.then(async () => work(await initialize()));
    queue = next.catch(() => {});
    return next;
  }
  function guard(current, expectedToken) {
    if (typeof expectedToken !== 'string' || expectedToken !== current.caseToken) throw new SessionConflict('CASE_CHANGED', '個案已在另一個視窗清除或更換，請重新核對目前資料。');
  }
  function guardImports(current, options) {
    guard(current, options.caseToken);
    if (options.revision !== current.revision) throw new SessionConflict('REVISION_CHANGED', importsChanged);
  }
  // Read only when needed. Ordinary drafts, calculator transfers and the
  // isolated QA backend never need to request the imported patient list.
  async function readImports() {
    if (imports) return imports;
    const saved = (await storage.get(IMPORTS_KEY))[IMPORTS_KEY] ?? [];
    const ids = new Set();
    if (!Array.isArray(saved)) throw new Error(importsChanged);
    imports = saved.map(item => {
      if (!validImportId(item?.id) || ids.has(item.id) || !Number.isFinite(Date.parse(item.createdAt))) throw new Error(importsChanged);
      ids.add(item.id);
      // A partially edited number must survive a worker restart. Validation
      // happens on initial import and again on save or transfer.
      return importEntry(item, item.id, item.createdAt);
    });
    return imports;
  }
  function activateImport(current, item, clientId) {
    return { data: preferMeasuredEye(copy(item.data)), importId: item.id, caseToken: newToken(), ...nextRevision(current, clientId) };
  }
  async function partitionImports(current, options) {
    guardImports(current, options);
    const {ids} = options;
    if (!Array.isArray(ids) || !ids.length) throw new SessionConflict('IMPORT_CHANGED', importsChanged);
    const entries = await readImports(), selected = new Map(), wanted = new Set(ids);
    const kept = [];
    for (const item of entries) {
      if (wanted.has(item.id)) selected.set(item.id, item);
      else kept.push(item);
    }
    if (selected.size !== ids.length) throw new SessionConflict('IMPORT_CHANGED', importsChanged);
    return { kept, selected: ids.map(id => selected.get(id)), activeIndex: ids.indexOf(current.importId) };
  }
  function nextRevision(current, clientId = '') {
    return { revision: current.revision + 1, lastWriter: String(clientId).slice(0, 100) };
  }
  async function commit(next, nextImports) {
    // Persist first. A failed write must not advance the in-memory revision.
    retainRecentMeasurements(next, record);
    const values = { [SESSION_KEY]: next, biometryCase: next.data };
    if (nextImports) values[IMPORTS_KEY] = nextImports;
    await storage.set(values);
    if (nextImports) imports = nextImports;
    record = next;
    return copy(next);
  }
  return {
    read: () => serialize(current => copy(current)),
    loadImports: () => serialize(async () => copy(await readImports())),
    stageImports: (options = {}) => serialize(async current => {
      guardImports(current, options);
      const {measurements, clientId} = options;
      if (!Array.isArray(measurements) || !measurements.length) throw new Error(noMeasurements);
      const createdAt = new Date().toISOString();
      const incoming = measurements.map(item => {
        const entry = importEntry(item, crypto.randomUUID(), createdAt);
        const {data} = entry;
        const errors = validateCase(data);
        if (errors.length) throw new Error(errors[0]);
        if (!Object.values(data.eyes).some(hasMeasurements)) throw new Error(noMeasurements);
        const reportId = data.report?.patient_id;
        const reported = reportId?.value ?? reportId?.candidate_value;
        const patientId = data.patient.patientId.trim();
        if (patientId && typeof reported === 'string' && reported.trim() && patientId !== reported.trim()) {
          throw new SessionConflict('PATIENT_MISMATCH', '所選病人與報告的病人 ID 不一致。');
        }
        preferMeasuredEye(data);
        return entry;
      });
      // Each report gets its own temporary ID, even for repeated or unknown
      // patient IDs. Never use that internal ID as a calculator identifier.
      const next = activateImport(current, incoming[0], clientId);
      // Preserve unsaved manual edits separately, even when a partially typed
      // value is not ready for validation. The new import never inherits it.
      if (options.preserveDraft && !current.importId) {
        incoming.push(importEntry({...options.preserveDraft,data:current.data},crypto.randomUUID(),createdAt));
      }
      return commit(next, [...incoming, ...await readImports()]);
    }),
    selectImport: (options = {}) => serialize(async current => {
      guardImports(current, options);
      const entry = (await readImports()).find(item => item.id === options.id);
      if (!entry) throw new SessionConflict('IMPORT_CHANGED', importsChanged);
      return commit(activateImport(current, entry, options.clientId));
    }),
    removeImports: (options = {}) => serialize(async current => {
      const {kept, activeIndex} = await partitionImports(current, options);
      const next = activeIndex < 0 ? current : { data: emptyCase(), caseToken: newToken() };
      return commit({...next, ...nextRevision(current, options.clientId)}, kept);
    }),
    archiveImports: (options, save) => serialize(async current => {
      const {kept, selected, activeIndex} = await partitionImports(current, options);
      const result = await save(copy(selected));
      // A local archive and session storage cannot be committed in one write.
      // Keep all temporary records if the second write fails, and distinguish
      // that from a failed archive so callers don't retry a successful save.
      try {
        let next = current;
        if (activeIndex >= 0) {
          const patientId = result.patientId, measurementId = result.measurementIds[activeIndex];
          const patient = result.library.patients.find(item => item.id === patientId);
          const measurement = patient?.measurements.find(item => item.id === measurementId);
          if (!measurement) throw new Error(importsChanged);
          const data = cleanCase({...measurement, activeEye: current.data.activeEye});
          next = { data, selection: {patientId, measurementId}, caseToken: newToken() };
        }
        const session = await commit({...next, ...nextRevision(current, options.clientId)}, kept);
        return {...result, session};
      } catch {
        return {...result, cleanupFailed: true};
      }
    }),
    guardWork: (expectedToken, expectedRevision, work) => serialize(current=>{
      guard(current,expectedToken);
      if(expectedRevision!==current.revision)throw new SessionConflict('REVISION_CHANGED','草稿已被其他視窗更新，請重新核對後儲存。');
      return work(copy(current));
    }),
    reconcileAfter: (expectedToken, expectedRevision, work, lastWriter='') => serialize(async current=>{
      guard(current,expectedToken);
      if(expectedRevision!==current.revision)throw new SessionConflict('REVISION_CHANGED','工作副本已被其他視窗更新，請重新操作。');
      const changed=await work(copy(current));
      if(!changed.reconcile)return changed.result;
      const next={...copy(current),revision:current.revision+1,caseToken:newToken(),lastWriter:String(lastWriter).slice(0,100)};
      const selection=cleanSelection(changed.selection);
      if(selection)next.selection=selection;else delete next.selection;
      if(changed.patientPatch)next.data.patient=cleanCase({patient:{...next.data.patient,...changed.patientPatch},eyes:next.data.eyes}).patient;
      // Library changes never discard a draft. Detach deleted snapshots and
      // invalidate outstanding panel operations while preserving both eyes.
      const session=await commit(next);return {...changed.result,session};
    }),
    selectFrom: (expectedToken, expectedRevision, load, lastWriter='') => serialize(async current=>{
      guard(current,expectedToken);
      if(expectedRevision!==current.revision)throw new SessionConflict('REVISION_CHANGED','草稿已被其他視窗更新，請重新核對後切換。');
      const loaded=await load(),selection=cleanSelection(loaded.selection);
      if(!selection)throw new Error('選取的病人或測量識別不正確。');
      return commit({data:preferMeasuredEye(cleanCase(loaded.data)),revision:current.revision+1,caseToken:newToken(),lastWriter:String(lastWriter).slice(0,100),selection});
    }),
    patch: (patch, expectedToken, lastWriter = '', expectedRevision) => serialize(async current => {
      guard(current, expectedToken);
      if(Object.hasOwn(patch||{},'report')&&expectedRevision!==current.revision)throw new SessionConflict('REVISION_CHANGED','報告摘要所屬草稿已更新，請重新核對後套用。');
      const next = copy(current);
      if(Object.hasOwn(patch||{},'report')){
        if(patch.report===null)delete next.data.report;
        else{
          const report=cleanParserReport(patch.report);
          if(!report)throw Object.assign(new Error('報告摘要必須是有效物件或 null。'),{code:'PARSER_REPORT'});
          next.data.report=report;
        }
      }
      for (const key of PATIENT_FIELDS) if (Object.hasOwn(patch?.patient || {}, key)) {
        const value = patch.patient[key];
        if (typeof value === 'string' || typeof value === 'number') next.data.patient[key] = String(value).slice(0, 150);
      }
      for (const eye of ['OD', 'OS']) for (const key of EYE_FIELDS) if (Object.hasOwn(patch?.eyes?.[eye] || {}, key)) {
        const value = patch.eyes[eye][key];
        if (['toric','keratoconus'].includes(key)) { if (typeof value === 'boolean') next.data.eyes[eye][key] = value; }
        else if (typeof value === 'string' || typeof value === 'number') next.data.eyes[eye][key] = String(value).slice(0, 100);
      }
      if (['OD', 'OS'].includes(patch?.activeEye)) next.data.activeEye = patch.activeEye;
      next.data = cleanCase(next.data);
      next.revision++;
      next.lastWriter = String(lastWriter).slice(0, 100);
      if (next.importId) {
        const entries = await readImports();
        const index = entries.findIndex(item => item.id === next.importId);
        if (index < 0) throw new SessionConflict('IMPORT_CHANGED', importsChanged);
        return commit(next, entries.with(index, {...entries[index], data: next.data}));
      }
      return commit(next);
    }),
    clear: (expectedToken, lastWriter = '') => serialize(current => {
      guard(current, expectedToken);
      return commit({ data: emptyCase(), revision: current.revision + 1, caseToken: newToken(), lastWriter: String(lastWriter).slice(0, 100) });
    }),
    replace: (data, expectedToken, expectedRevision, lastWriter = '') => serialize(current => {
      guard(current, expectedToken);
      if (expectedRevision !== current.revision) throw new SessionConflict('REVISION_CHANGED', '其他視窗已更新資料，請重新載入後核對再匯入。');
      return commit({ data: cleanCase(data), revision: current.revision + 1, caseToken: newToken(), lastWriter: String(lastWriter).slice(0, 100) });
    }),
  };
}

export function isTrustedPanelSender(sender, extensionId) {
  if (sender?.id !== extensionId || typeof sender.url !== 'string') return false;
  try {
    const url = new URL(sender.url);
    return url.protocol === 'chrome-extension:' && url.hostname === extensionId && url.pathname === '/index.html';
  } catch { return false; }
}
