import {NUMERIC_FIELDS} from './model.js';
import {RESULT_ROW_FIELDS} from './result-model.js';
import {available, constantKey, constants, decimal, predictionLens} from './result-matching.js';
import {nearestToTarget, predictionTarget, scaledDecimals} from './prediction-target.js';

const eyes = ['OD', 'OS'];
const numeric = new Set(NUMERIC_FIELDS);
const constantFields = new Map([['a constant', 'aConstant'], ['lens factor', 'lensFactor'], ['k index', 'kIndex']]);
const id = value => typeof value === 'string' && value.trim();
const conflictNote = '同次計算有衝突，已略過。';
const missingNote = '缺少預測值，已略過';
const beforeConflict = '計算前的目標與報告不符，採用計算前的目標。';
const invalidTarget = '目標屈光度無效或矛盾，未標示最接近值。';
const tied = '多個度數同樣接近目標，請查看全部度數。';

// A temporary import and a saved measurement can have the same local ID.
function examKey({patientId, measurementId, importId} = {}) {
  if (id(importId) && !patientId && !measurementId) return JSON.stringify([importId]);
  if (id(patientId) && id(measurementId) && !importId) return JSON.stringify([patientId, measurementId]);
  return '';
}

const inputValue = (key, value) => numeric.has(key) ? decimal(value) : value;

function sameContext(a, b) {
  const left = a.inputEcho || {}, right = b.inputEcho || {};
  return decimal(a.targetRefraction) === decimal(b.targetRefraction) &&
    constantKey(a) === constantKey(b) &&
    Object.keys({...left, ...right}).every(key => inputValue(key, left[key]) === inputValue(key, right[key]));
}

function samePrediction(a, b) {
  return decimal(a.value) === decimal(b.value) && sameContext(a.group, b.group) &&
    a.target === b.target && a.targetSource === b.targetSource && a.targetConflict === b.targetConflict;
}

const nonSpherical = RESULT_ROW_FIELDS.filter(key => key !== 'iolPower' && key !== 'predictedRefraction');

// An incomplete spherical row still identifies the latest capture. Retain
// its lens solely to report the omission, never as an eligible power.
function incompleteLens(group, row) {
  if (decimal(row.iolPower) || nonSpherical.some(key => row[key] != null)) return;
  const model = row.lensModel || group.lensModel;
  if (!available(model)) return;
  const maker = available(group.manufacturer) ? group.manufacturer.trim() : '';
  return {eye: group.eye, lens: JSON.stringify([maker, model.trim()]), maker, model};
}

// Multiple rows in one capture are alternatives, never a time series.
function predictions(run) {
  const matches = new Map();
  for (const group of run.groups || []) {
    if (!eyes.includes(group.eye) || !available(group.formula)) continue;
    const formula = group.formula.trim();
    const target = predictionTarget(run, group);
    for (const row of group.rows || []) {
      const match = predictionLens(group, row) || incompleteLens(group, row);
      if (!match) continue;
      const key = JSON.stringify([group.eye, match.lens, formula]);
      if (!matches.has(key)) matches.set(key, {match, formula, run, options: new Map()});
      const set = matches.get(key);
      if (!match.power || !decimal(row.predictedRefraction)) { set.missing = true; continue; }
      const previous = set.options.get(match.power);
      const item = {match, formula, run, group, row, value: String(row.predictedRefraction),
        target: target.value, targetSource: target.source, targetConflict: target.conflict};
      if (!previous) set.options.set(match.power, item);
      else if (!samePrediction(previous, item)) previous.conflict = true;
    }
  }
  return matches.values();
}

// The summary needs one unambiguous closest SE. Tied candidates remain
// visible in the complete series, and no power is implied by a missing target.
function automaticPair({options, missing}) {
  const items = [...options.values()];
  if (!items.length) return {issue: missingNote};
  if (items.some(item => item.conflict)) return {issue: conflictNote};
  if (items.some(item => !item.target && item.targetConflict)) return {issue: invalidTarget};
  if (items.some(item => !item.target)) return {issue: '缺少目標屈光度'};
  const nearest = nearestToTarget(items);
  if (!nearest.size) return {issue: '目標屈光度不同'};
  const note = items.some(item => item.targetConflict) ? beforeConflict : missing ? missingNote : undefined;
  if (nearest.size > 1) return {issue: tied, note, target: items[0].target,
    targetSource: items.every(item => item.targetSource === items[0].targetSource) ? items[0].targetSource : ''};
  const [item] = nearest;
  return {...item, basis: 'nearest', note};
}

/** Read a single website snapshot. The caller owns any history link checks. */
export function automaticPairs(run) {
  const pairs = [];
  for (const set of predictions(run)) {
    const {eye, lens, maker, model} = set.match;
    const {group, row, basis, issue, note, target = '', targetSource = ''} = automaticPair(set);
    pairs.push({eye, lens, maker, model, formula: set.formula, group, row, basis, issue, note, target, targetSource});
  }
  return pairs;
}

function samePair(a, b) {
  return !a.issue && !b.issue && a.match.power === b.match.power && a.basis === b.basis && samePrediction(a, b);
}

function sameCapture(a, b) {
  if (a.options.size !== b.options.size || a.missing !== b.missing) return false;
  for (const [power, item] of a.options) {
    const other = b.options.get(power);
    if (!other || item.conflict || other.conflict || !samePrediction(item, other)) return false;
  }
  return true;
}

function retainLatest(bucket, method, item, stamp, equivalent = samePair) {
  const previous = bucket.cells.get(method);
  const next = {...item, stamp, repeated: Boolean(previous)};
  if (!previous || next.stamp > previous.stamp) bucket.cells.set(method, next);
  else {
    previous.repeated = true;
    if (previous.stamp === next.stamp && !equivalent(previous, next)) previous.conflict = true;
  }
}

const byEye = () => ({OD: new Map(), OS: new Map()});

/** Build once per history load, then reuse for exam selection and filtering. */
export function examResultIndex(runs = []) {
  const index = new Map();
  for (const run of runs) {
    if (run.association?.status !== 'confirmed' || !id(run.id)) continue;
    const key = examKey(run.association), site = run.siteId || run.siteName;
    if (!key || !id(site)) continue;
    const time = Date.parse(run.capturedAt), stamp = Number.isFinite(time) ? time : -Infinity;
    for (const set of predictions(run)) {
      const {match, formula} = set;
      if (!index.has(key)) index.set(key, {...byEye(), auto: byEye(), all: byEye()});
      const record = index.get(key), buckets = record[match.eye];
      const method = JSON.stringify([formula, site]);
      // Replace a formula's entire power series on a new capture. An older
      // capture must never supply missing powers to the new series.
      const all = record.all[match.eye];
      if (!all.has(match.lens)) all.set(match.lens, {...match, power: 'all', cells: new Map()});
      retainLatest(all.get(match.lens), method, set, stamp, sameCapture);
      for (const [power, item] of set.options) {
        const pair = JSON.stringify([match.lens, power]);
        if (!buckets.has(pair)) buckets.set(pair, {...item.match, label: item.row.iolPower + ' D', cells: new Map()});
        const bucket = buckets.get(pair);
        if (item.conflict) { bucket.conflict = true; continue; }
        retainLatest(bucket, method, item, stamp);
      }
    }
  }
  for (const record of index.values()) for (const eye of eyes) {
    // A summary must use the same capture as the full series, even when a
    // newer calculation is incomplete or two timestamps conflict.
    for (const [lens, bucket] of record.all[eye]) {
      const cells = new Map();
      for (const [method, capture] of bucket.cells) {
        const {run, formula, repeated, conflict} = capture;
        cells.set(method, {run, formula, repeated, conflict, ...automaticPair(capture)});
      }
      record.auto[eye].set(lens, {...bucket, power: 'auto', cells});
    }
    for (const bucket of record[eye].values()) {
      for (const [method, item] of bucket.cells) if (item.conflict) {
        bucket.conflict = true;
        bucket.cells.delete(method);
      }
    }
  }
  return index;
}

const asIndex = runs => runs instanceof Map ? runs : examResultIndex(runs);

function usable(item) {
  return !item.issue && !item.conflict && (!item.options || [...item.options.values()].some(choice => !choice.conflict));
}

export function hasExamResults(exam, runs, {eye, power} = {}) {
  const record = asIndex(runs).get(examKey(exam));
  if (!record) return false;
  const source = power === 'all' || power === 'auto' ? record[power] : record;
  for (const side of eyes) {
    if (eye && side !== eye) continue;
    for (const bucket of source[side].values()) for (const item of bucket.cells.values()) if (usable(item)) return true;
  }
  return false;
}

// Rank by covered exams, then favor shared formula/site rows over disjoint ones.
function compareCoverage(a, b) {
  return b.count - a.count || (b.total - b.covered.size) - (a.total - a.covered.size) ||
    b.total - a.total || eyes.indexOf(a.eye) - eyes.indexOf(b.eye) ||
    (a.power === b.power ? 0 : Number(a.power) - Number(b.power));
}

function optionsFor(records, eye) {
  const sets = new Map();
  for (const record of records) {
    for (const [pair, bucket] of record?.[eye] || []) {
      if (!bucket.cells.size) continue;
      if (!sets.has(pair)) sets.set(pair, {...bucket, pair, count: 0, total: 0, methods: new Set(), covered: new Set()});
      const set = sets.get(pair);
      // Keep warning-only formulas visible but never count them as usable data
      // when choosing the initial eye and lens.
      const before = set.total;
      for (const [method, item] of bucket.cells) {
        set.methods.add(method);
        if (!usable(item)) continue;
        set.covered.add(method);
        set.total++;
      }
      if (set.total > before) set.count++;
    }
  }
  return [...sets.values()];
}

function compareInputs(notes, {run, group}, measured) {
  const echo = group.inputEcho || {}, pasted = run.pastedForm?.[group.eye] || {};
  for (const {name, value} of constants(group)) {
    const key = constantFields.get(name.toLowerCase().replaceAll('-', ' '));
    if (key && decimal(measured[key]) && decimal(measured[key]) !== decimal(value)) notes.add('常數或名稱不同');
  }
  if (!Object.keys(echo).length) notes.add('缺少輸入回顯');
  else if (['al', 'k1', 'k2'].some(key => !decimal(echo[key]))) notes.add('部分輸入無法核對。');
  for (const inputs of [echo, pasted]) for (const [key, value] of Object.entries(inputs)) {
    if (key === 'target') continue;
    const actual = inputValue(key, value), expected = inputValue(key, measured[key]);
    if (expected == null || expected === '' || actual === '') notes.add('部分輸入無法核對。');
    else if (actual !== expected) notes.add('回顯或貼上值與檢查不符。');
  }
}

function compareContext(notes, targets, settings, item, measured) {
  const {group, target, targetConflict} = item;
  const recorded = constantKey(group);
  if (targetConflict) notes.add(target ? beforeConflict : invalidTarget);
  if (target) targets.add(target);
  else if (!targetConflict) notes.add('缺少目標屈光度');
  if (recorded) settings.add(recorded);
  else notes.add('缺少常數');
  compareInputs(notes, item, measured);
}

// Name each formula/site once for the full lens, even when sites return
// disjoint power ranges. A display label is never used as a grouping key.
function resultMethods(set, records, notes) {
  const buckets = records.map(record => record?.[set.eye].get(set.pair));
  if (buckets.some(bucket => bucket?.conflict)) notes.add(conflictNote);
  if (!set.maker) notes.add('製造商未標示');
  const sites = new Map();
  const methods = [...set.methods].map(method => {
    const items = buckets.map(bucket => bucket?.cells.get(method));
    const {formula, run} = items.find(Boolean), site = run.siteName || run.siteId;
    if (!sites.has(formula)) sites.set(formula, []);
    sites.get(formula).push(site);
    return {items, formula, method, site, siteId: run.siteId};
  });
  return methods.map(({items, formula, method, site, siteId}) => {
    const peers = sites.get(formula);
    const origin = peers.indexOf(site) === peers.lastIndexOf(site) ? site : siteId || site;
    const label = peers.length > 1 ? formula + ' · ' + origin : formula;
    return {items, method, label};
  });
}

function resultRows(set, records, exams, notes) {
  const rows = [], targets = new Set();
  for (const {items, method, label} of resultMethods(set, records, notes)) {
    const settings = new Set();
    const cells = items.map((item, i) => {
      if (!item) return null;
      if (item.conflict) { notes.add(conflictNote); return null; }
      if (item.note) notes.add(item.note);
      if (item.issue) { notes.add(item.issue); return null; }
      const {run, row, repeated} = item;
      if (repeated) notes.add('同次檢查重複計算，採用最近一次有效結果。');
      compareContext(notes, targets, settings, item, exams[i].eyes?.[set.eye] || {});
      return {value: String(row.predictedRefraction), runId: run.id, repeated,
        ...(item.basis && {iolPower: String(row.iolPower), basis: item.basis,
          target: item.target, targetSource: item.targetSource})};
    });
    if (settings.size > 1) notes.add('常數或名稱不同');
    rows.push({label, cells, ...(set.power === 'auto' && {method})});
  }
  if (targets.size > 1) notes.add('目標屈光度不同');
  return rows;
}

function allPowers(set, records, exams, notes) {
  const series = new Map(), targets = new Set();
  for (const [order, {items, method, label}] of resultMethods(set, records, notes).entries()) {
    const settings = new Set();
    for (const [i, capture] of items.entries()) {
      if (!capture) continue;
      if (capture.conflict) { notes.add(conflictNote); continue; }
      if (capture.missing) notes.add(missingNote);
      if (capture.repeated) notes.add('同次檢查重複計算，採用最近一次有效結果。');
      const checked = new Set();
      const nearest = nearestToTarget([...capture.options.values()].filter(item => !item.conflict));
      for (const [power, item] of capture.options) {
        if (item.conflict) { notes.add(conflictNote); continue; }
        if (!checked.has(item.group)) {
          checked.add(item.group);
          compareContext(notes, targets, settings, item, exams[i].eyes?.[set.eye] || {});
        }
        if (!series.has(power)) series.set(power, {value: power, label: item.row.iolPower + ' D', rows: new Map()});
        const group = series.get(power);
        if (!group.rows.has(method)) group.rows.set(method, {
          method, order, label, power, powerLabel: group.label, cells: Array(exams.length).fill(null),
        });
        group.rows.get(method).cells[i] = {
          value: item.value, runId: capture.run.id, repeated: capture.repeated,
          target: item.target, targetSource: item.targetSource, nearest: nearest.has(item),
        };
      }
    }
    if (settings.size > 1) notes.add('常數或名稱不同');
  }
  if (targets.size > 1) notes.add('目標屈光度不同');
  const ranks = scaledDecimals([...series.keys()]);
  const sorted = [...series.values()].map((item, i) => ({...item, rank: ranks[i]}))
    .sort((a, b) => a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0);
  return {
    powers: sorted.map(({value, label}) => ({value, label})),
    rows: sorted.flatMap(group => [...group.rows.values()]),
  };
}

/** Compare exact confirmed predictions only. The caller supplies exams in display order. */
export function examResults(exams, runs, {eye, lens, power} = {}) {
  const index = asIndex(runs), keys = exams.map(examKey);
  const owners = new Set(exams.map(exam => exam.patientId || ''));
  const token = exams[0]?.historyOwner;
  const sameOwner = exams.some(exam => exam.historyOwner !== undefined)
    ? id(token) && exams.every(exam => exam.historyOwner === token) && (owners.size === 1 || owners.size === 2 && owners.has(''))
    : owners.size === 1;
  const valid = sameOwner && !keys.includes('') && new Set(keys).size === keys.length;
  const records = valid ? keys.map(key => index.get(key)) : [];
  const automatic = power === 'auto', all = power === 'all';
  const source = automatic || all ? records.map(record => record?.[power]) : records;
  const sides = eyes.filter(side => !eye || side === eye);
  const candidates = sides.flatMap(side => optionsFor(source, side)).sort(compareCoverage);
  const side = candidates[0]?.eye || sides.find(side => source.some(record => record?.[side].size)) || sides[0] || 'OD';
  const sameEye = candidates.filter(item => item.eye === side);
  const labels = new Map(sameEye.map(item => [item.lens, [item.maker, item.model].filter(Boolean).join(' · ')]));
  const lenses = [...labels].map(([value, label]) => ({value, label}));
  const model = labels.has(lens) ? lens : lenses[0]?.value;
  const choices = sameEye.filter(item => item.lens === model);
  const requested = decimal(power);
  const selected = choices.find(item => item.power === requested) || choices[0];
  const notes = new Set();
  if (all) {
    const series = selected ? allPowers(selected, source, exams, notes) : {rows: [], powers: []};
    return {eye: side, lens: model || '', power, lenses, ...series, notes: [...notes]};
  }
  const fixed = automatic ? optionsFor(records, side).filter(item => item.lens === model) : choices;
  const powers = fixed.sort((a, b) => Number(a.power) - Number(b.power))
    .map(({power, label}) => ({value: power, label}));
  if (!selected && sides.includes(side) && records.some(record => record?.[side].size)) notes.add(conflictNote);
  const rows = selected ? resultRows(selected, source, exams, notes) : [];
  return {eye: side, lens: model || '', power: automatic ? 'auto' : selected?.power || '', lenses, powers, rows, notes: [...notes]};
}
