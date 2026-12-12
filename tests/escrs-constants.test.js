import test from 'node:test';
import assert from 'node:assert/strict';
import { IOL_DATABASE } from '../src/iol-data.js';
import report from '../data/verification-report.json' with { type: 'json' };
import {ESCRS_PARAMETER_KEYS,escrsConstantsFromDatabase,escrsConstantsCsv,validateEscrsConstants,queryEscrsConstants,summarizeEscrsConstants} from '../src/escrs-constants.js';
function fixture(){return {format:'biometry-escrs-formula-constants',schemaVersion:'1.0',formulas:ESCRS_PARAMETER_KEYS.map(key=>({key,label:key})),rows:[
  {id:'a',manufacturer:'Alcon',mode:'non-toric',optionIndex:0,label:'SN60WF',parameters:Object.fromEntries(ESCRS_PARAMETER_KEYS.map((k,i)=>[k,{rawValue:i===4?null:'119.0',status:i===4?'blank':'observed'}]))},
  {id:'b',manufacturer:'Alcon',mode:'toric',optionIndex:0,label:'SN6AT',parameters:Object.fromEntries(ESCRS_PARAMETER_KEYS.map(k=>[k,{rawValue:null,status:'not-collected'}]))},
]};}
test('research lookup separates original blank constants from rows awaiting collection',()=>{
  const d=validateEscrsConstants(fixture()),summary=summarizeEscrsConstants(d);
  assert.equal(summary.checkedRows,1);assert.equal(summary.completeSevenRows,0);assert.equal(summary.observed,6);assert.equal(summary.blank,1);assert.equal(summary.notCollected,7);
  assert.deepEqual(queryEscrsConstants(d,{query:'sn60wf'}).map(r=>r.id),['a']);
  assert.deepEqual(queryEscrsConstants(d,{status:'not-collected'}).map(r=>r.id),['b']);
  assert.deepEqual(queryEscrsConstants(d,{manufacturer:'Alcon',mode:'toric'}).map(r=>r.id),['b']);
});
test('query files reject duplicate identities, inferred blank values and incomplete formula states',()=>{
  for(const mutate of [d=>{d.rows[1].id='a';},d=>{d.rows[0].parameters.hofferPacd.rawValue='5.67';},d=>{delete d.rows[0].parameters.kaneAConstant;},d=>{d.formulas.pop();},d=>{d.rows[0].parameters.kaneAConstant.rawValue='N/A';}]){
    const d=fixture();mutate(d);assert.throws(()=>validateEscrsConstants(d));
  }
});

const snapshot = escrsConstantsFromDatabase(IOL_DATABASE);

test('offline CSV retains menu indices, raw numeric strings, blank status and duplicate rows', () => {
  const csv = escrsConstantsCsv(snapshot);
  assert.ok(csv.startsWith('\uFEFF"manufacturer","mode","optionIndex","label"'));
  const rows = csv.trimEnd().split('\r\n').slice(1);
  assert.equal(rows.length, 645);
  assert.equal(rows.filter(row => row.includes('"AC 205"')).length, 2);
  assert.ok(rows.some(row => row.includes('"119.0362","observed"')));
  assert.equal(csv.match(/"","blank"/g).length, 152);
});

test('shared ESCRS data preserves source rows, including blank fields and Toric readback metadata', () => {
  assert.equal(snapshot.sourceUrl, 'https://iolcalculator.escrs.org/');
  const site = IOL_DATABASE.sites.find(site => site.id === 'escrs');
  assert.equal(snapshot.capturedAt, site.capturedAt ?? '2026-11-15T10:10:30.077Z');
  assert.deepEqual(snapshot.coverage, {
    totalRows: 645, collectedRows: 645, fullyCollectedRows: 645, totalParameterSlots: 4515,
    statuses: { observed: 4363, blank: 152, 'not-exposed': 0, 'not-collected': 0 },
    complete: true, duplicateLabelGroups: 7, duplicateSourceRows: 14,
    byMode: {
      'non-toric': { totalRows: 465, collectedRows: 465 },
      toric: { totalRows: 180, collectedRows: 180 },
    },
  });
  assert.equal(summarizeEscrsConstants(snapshot).completeSevenRows, 617);
  for (const row of queryEscrsConstants(snapshot, { mode: 'toric' })) {
    assert.equal(row.selectionContext, 'toric');
    assert.equal(row.revealedInMode, 'non-toric');
    assert.equal(row.sourceSelectionVerified, true);
  }
});

test('ESCRS lookup does not merge ambiguous options or use other calculators’ defaults', () => {
  const matches = queryEscrsConstants(snapshot, { query: 'ac 205', manufacturer: 'Ophtec' });
  assert.deepEqual(matches.map(row => [row.optionIndex, row.parameters.barrettAConstant.rawValue]),
    [[0, '115.7'], [1, '116.9']]);
  assert.equal(queryEscrsConstants(snapshot, { query: 'SN60WF' }).length, 1);
});

test('the 28 historical independent rechecks still identify their original ESCRS observations', () => {
  const rows = new Map(snapshot.rows.map(row => [row.id, row]));
  assert.equal(report.sourceRows, rows.size);
  assert.equal(report.complete, true);
  assert.deepEqual(report.mismatches, []);
  const verified = new Set();
  for (const comparison of report.comparisons) {
    assert.equal(rows.get(comparison.id)?.capturedAt, comparison.originalCapturedAt);
    verified.add(comparison.id);
  }
  assert.equal(verified.size, 28);
  const allBlank = snapshot.rows.filter(row => Object.values(row.parameters).every(p => p.status === 'blank'));
  assert.equal(allBlank.length, 19);
  assert.ok(allBlank.every(row => verified.has(row.id)));
});
