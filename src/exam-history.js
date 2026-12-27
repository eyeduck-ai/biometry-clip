import {examDate} from './imports-ui.js';
import {matchesExam} from './result-ui.js';

// The result service ignores overlong filter values. Reject them before any
// request so a malformed reference can never broaden a query to all patients.
const validId = id => typeof id === 'string' && id.length <= 100 && Boolean(id.trim());
const clean = value => typeof value === 'string' ? value.trim() : '';
const publicId = data => clean(data?.patient?.patientId);
function sourceId(data) {
  const field = data?.report?.patient_id;
  return clean(field?.value ?? field?.candidate_value);
}

function uniqueRecords(records) {
  const byId = new Map();
  for (const record of records) {
    if (validId(record?.id)) byId.set(record.id, byId.has(record.id) ? null : record);
  }
  return [...byId.values()].filter(Boolean);
}

// Older saved patients may have the external ID only on their measurements.
// Conflicting identities cannot establish a safe comparison group.
function savedIdentity(owner) {
  const id = publicId(owner);
  if (id) return id;
  const identities = new Set(uniqueRecords(owner.measurements || [])
    .flatMap(item => [publicId(item), sourceId(item)]).filter(Boolean));
  return identities.size > 1 ? null : [...identities][0] || '';
}

const empty = () => ({exams: [], ownerKey: 'null', key: 'null'});

/** Join for display only. A public ID can connect imports to one saved owner,
 * never connect two saved owners or replace a record's actual association. */
export function selectExamHistory(selection, patients = [], imports = []) {
  const entries = uniqueRecords(imports).filter(({data}) => !sourceId(data) || sourceId(data) === publicId(data));
  let owner, id;
  if (selection?.importId) {
    if (selection.patientId || selection.measurementId) return empty();
    id = publicId(entries.find(item => item.id === selection.importId)?.data);
    if (!id) return empty();
  } else {
    if (!validId(selection?.patientId)) return empty();
    const owners = patients.filter(patient => patient.id === selection.patientId);
    if (owners.length !== 1) return empty();
    owner = owners[0];
    id = savedIdentity(owner);
    if (id === null) return empty();
  }
  const matches = id ? patients.filter(patient => savedIdentity(patient) === id) : [];
  const ambiguousOwner = matches.length > 1 || (matches.length === 1 &&
    (!validId(matches[0].id) || patients.some(patient => patient !== matches[0] && patient.id === matches[0].id)));
  if (!ambiguousOwner) owner ??= matches[0];
  const saved = uniqueRecords(owner?.measurements || [])
    .filter(item => [publicId(item), sourceId(item)].every(value => !value || value === id));
  if (selection.measurementId && !saved.some(item => item.id === selection.measurementId)) return empty();
  const temporary = id && (!ambiguousOwner || selection.importId)
    ? entries.filter(item => publicId(item.data) === id) : [];
  const mixed = saved.length > 0 && temporary.length > 0;
  const ownerKey = JSON.stringify([owner?.id, id, ambiguousOwner, mixed ? 'mixed' : saved.length ? 'saved' : 'temporary']);
  function exam(record, patientId) {
    const data = record.data || record;
    return {
      // Scope picker IDs in a mixed view, even when both stores use the same local ID.
      id: mixed ? (patientId ? 'saved:' : 'temporary:') + record.id : record.id,
      patientId, measurementId: patientId ? record.id : '', importId: patientId ? '' : record.id,
      historyOwner: ownerKey, ambiguousOwner,
      current: record.id === (patientId ? selection.measurementId : selection.importId),
      date: examDate(data, record), eyes: data.eyes || {OD: {}, OS: {}},
      label: record.label || '', source: record.source || '',
    };
  }
  const exams = [...saved.map(record => exam(record, owner.id)), ...temporary.map(record => exam(record, ''))]
    .sort((a, b) => b.date.localeCompare(a.date));
  return {exams, ownerKey, key: JSON.stringify([ownerKey, exams.map(exam => exam.id)])};
}

function confirmedExam(run, exams) {
  const link = run?.association;
  if (link?.status !== 'confirmed') return false;
  const exam = exams.get(link.importId || link.measurementId);
  return Boolean(exam && matchesExam(run, exam));
}

/** Accumulate pages privately. The view receives a complete set or nothing. */
export async function loadHistoryRuns(exams, resultRequest, valid) {
  // Query each saved patient once, and each eligible import by its actual ID.
  // A page can only satisfy associations belonging to its own request.
  const queries = new Map();
  for (const exam of exams) {
    const {patientId, importId, measurementId} = exam;
    const reference = importId ? {importId} : {patientId};
    if (!validId(importId || patientId)) throw new Error('計算紀錄操作未完成。');
    const key = JSON.stringify(reference);
    if (!queries.has(key)) queries.set(key, {reference, byId: new Map()});
    queries.get(key).byId.set(importId || measurementId, exam);
  }
  const runs = [];
  for (const {reference, byId} of queries.values()) {
    let cursor = null;
    const seen = new Set();
    do {
      if (!valid()) return;
      const page = await resultRequest('list', {cursor, filter: {...reference, status: 'confirmed'}});
      if (!valid()) return;
      for (const run of page.runs) if (confirmedExam(run, byId)) runs.push(run);
      cursor = page.cursor;
      if (cursor) {
        const key = JSON.stringify(cursor);
        if (!Array.isArray(cursor) || cursor.length !== 2 || !cursor.every(validId) || seen.has(key))
          throw new Error('計算紀錄操作未完成。');
        seen.add(key);
      }
    } while (cursor);
  }
  return runs;
}
