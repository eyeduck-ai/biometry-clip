import assert from 'node:assert/strict';
import test from 'node:test';
import {JSDOM} from 'jsdom';
import {recordChoices,openRecordPicker} from '../src/record-picker.js';
import {activePatientMarkup} from '../src/imports-ui.js';

const entry=(id,patientId,measuredAt,name='')=>({id,measuredAt,data:{patient:{patientId,name}}});
const person=(id,patientId,name='')=>({id,patient:{patientId,name},measurements:[{id:'exam-'+id,measuredAt:'2026-08-11'}]});
const ref=patientId=>({patientId,measurementId:'exam-'+patientId});
function choices(t,imports,patients=[],editor={},query=''){
  const dom=new JSDOM(recordChoices(imports,{patients},editor,query));
  t.after(()=>dom.window.close());
  return dom.window.document;
}

test('temporary groups preserve leading zeroes, independent unknowns and the actual selected exam',t=>{
  const reports=[
    entry('older',' 0008 ','2026-09-04','A'),entry('one','8','2026-09-10','B'),
    entry('newer','0008','2026-11-04','A'),entry('x',null,'','unknown'),entry('y','  ','','unknown'),
  ];
  const before=structuredClone(reports);
  const doc=choices(t,reports,[],{importId:'older'});
  assert.equal(doc.querySelectorAll('details').length,1);
  assert.equal(doc.querySelector('details[open] strong').textContent,'0008');
  assert.deepEqual([...doc.querySelectorAll('details button')].map(b=>b.dataset.loadImport),['newer','older']);
  assert.equal(doc.querySelector('[aria-current=true]').dataset.loadImport,'older');
  assert.equal(doc.querySelectorAll('.temporary-choices > button').length,3);
  assert.equal(doc.querySelector('[data-load-import=one] small'),null);
  assert.equal(doc.querySelector('[data-load-import=x] small').textContent,'#X');
  assert.deepEqual(reports,before);
});

test('same-day and conflicting names are distinguishable on screen, and a lookup never merges with saved history',t=>{
  const entries=[entry('before','001','2026-12-08','Alex'),entry('after','001','2026-12-08','Blair')];
  const editor={importId:'after'};
  const doc=choices(t,entries,[person('saved','001','Alex')],editor,'001');
  assert.equal(doc.querySelectorAll('[data-load-import]').length,2);
  assert.equal(doc.querySelectorAll('[data-load-measurement]').length,1);
  assert.match(doc.querySelector('[data-load-import=before]').textContent,/Alex · #BEFORE/);
  assert.match(doc.querySelector('[data-load-import=after]').textContent,/Blair · #AFTER/);
  doc.body.innerHTML=activePatientMarkup({...editor,entry:entries[1],data:entries[1].data,siblings:entries});
  assert.equal(doc.querySelector('.active-measurement').textContent,'2026-12-08 · #AFTER');
});

test('recent patients keep their visit order, expose all dates, skip deleted references and allow full search',t=>{
  const people=[person('a','A','Narrow <B>'),person('b','B'),person('c','C'),person('d','D')];
  people[1].measurements.push({id:'older',measuredAt:'2026-01-01'});
  people[3].measurements=[];
  const editor={recentMeasurements:[ref('deleted'),ref('c'),ref('b'),ref('c'),ref('d'),{patientId:'a',measurementId:'deleted'}]};
  const doc=choices(t,[],people,editor);
  assert.equal(doc.querySelector('h2').textContent,'最近使用');
  assert.deepEqual([...doc.querySelectorAll('button')].map(b=>b.dataset.loadMeasurement),['exam-c','exam-b','older']);
  assert.equal(doc.querySelector('[data-activate-patient]'),null);
  const found=choices(t,[],people,editor,'  narROW  ');
  assert.equal(found.querySelector('button').dataset.loadMeasurement,'exam-a');
  assert.equal(found.querySelector('b'),null);
  assert.equal(found.querySelector('details'),null);
  assert.equal(choices(t,[],people,editor,'D').querySelectorAll('button').length,0);
});

test('keyboard search can focus the first patient without activating an exam',t=>{
  const dom=new JSDOM('<div id="picker"></div>');
  t.after(()=>dom.window.close());
  const doc=dom.window.document,picker=doc.querySelector('#picker');
  const reports=[entry('first','ABC','2026-10-10'),entry('second','ABC','2026-08-10')];
  openRecordPicker(picker,query=>recordChoices(reports,{patients:[]},{},query));
  const input=doc.querySelector('input');
  assert.equal(doc.activeElement,input);
  input.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
  assert.equal(doc.activeElement,doc.querySelector('summary'));
  assert.equal(doc.querySelector('details').open,false);
  assert.equal(doc.querySelector('[aria-current=true]'),null);
});
