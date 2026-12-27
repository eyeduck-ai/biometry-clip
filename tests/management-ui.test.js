import assert from 'node:assert/strict';
import test from 'node:test';
import {JSDOM} from 'jsdom';
import {managementMarkup,bindManagement} from '../src/management-ui.js';

function entry(id,patientId,name){
  return {
    id,label:`Report ${id}`,measuredAt:'2026-11-18T03:30:00Z',
    data:{patient:{patientId,name},eyes:{OD:{al:'23.72'},OS:{al:'24.02'}}},
  };
}
const entries=[
  entry('first','0007','Alpha'),entry('other','7','Beta'),entry('second','0007','Updated'),
  entry('unknown-a','','Gamma'),entry('unknown-b',' ','Gamma'),
];
const library={patients:entries.slice(0,2).map(({id,label,data,measuredAt})=>({
  id,patient:data.patient,measurements:[{id:'exam-'+id,label,measuredAt,eyes:data.eyes}],
}))};

function fixture(t,{imports=entries,state={},editor={importId:'first'},checked=new Set()}={}){
  const dom=new JSDOM(`<main>${managementMarkup(imports,library,editor,checked,state)}</main>`);
  t.after(()=>dom.window.close());
  const {document}=dom.window;
  const find=selector=>document.querySelector(selector);
  const all=selector=>[...document.querySelectorAll(selector)];
  bindManagement(find('main'),state,checked);
  const search=find('#patient-search');
  const filter=value=>{
    search.value=value;
    search.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
  };
  return {find,all,checked,filter,state,dom};
}

test('management separates temporary measurements from saved patients and defaults to saved on an empty session',t=>{
  const f=fixture(t);
  assert.equal(f.find('#manage-imports span').textContent,'5');
  assert.equal(f.find('#manage-saved span').textContent,'2');
  assert.equal(f.find('#manage-panel-imports').hidden,false);
  assert.equal(f.find('#manage-panel-saved').hidden,true);
  const empty=fixture(t,{imports:[]});
  assert.equal(empty.find('#manage-saved').getAttribute('aria-selected'),'true');
  assert.equal(empty.find('#manage-panel-saved').hidden,false);
  assert.ok(empty.find('#manage-panel-saved [data-action="export-library"]'));
  empty.find('#manage-imports').click();
  assert.equal(empty.find('#manage-panel-imports').hidden,false);
  assert.match(empty.find('#manage-panel-imports').textContent,/尚無暫存資料/);
  empty.find('#manage-saved').click();
  assert.equal(empty.find('#manage-panel-saved').hidden,false);
});

test('groups only identical non-empty chart numbers, preserving every report and the independent active marker',t=>{
  const editor={importId:'first'};
  const f=fixture(t,{editor});
  assert.equal(f.all('.import-group').length,4);
  assert.equal(f.all('[data-check-group]').length,1);
  assert.equal(f.all('[data-check-import]').length,entries.length);
  const group=f.find('[data-check-group]').closest('.import-group');
  assert.deepEqual([...group.querySelectorAll('[data-load-import]')].map(b=>b.dataset.loadImport),['first','second']);
  assert.match(group.textContent,/Alpha/);
  assert.match(group.textContent,/Updated/);
  f.find('[data-check-group]').click();
  assert.deepEqual([...f.checked],['first','second']);
  assert.equal(f.find('.checked-count b').textContent,'2');
  assert.equal(f.find('#check-all-imports').indeterminate,true);
  f.find('[data-check-import="first"]').click();
  assert.equal(f.find('[data-check-group]').indeterminate,true);
  assert.deepEqual([...f.checked],['second']);
  assert.equal(f.find('.import-record[aria-current=true] [data-load-import]').dataset.loadImport,'first');
  assert.equal(f.find('[data-action=archive-imports]').disabled,false);
  assert.deepEqual(editor,{importId:'first'});
});

test('search matches any name in a group, keeps the search field, and excludes hidden entries from batch actions',t=>{
  const f=fixture(t);
  const search=f.find('#patient-search');
  search.focus();
  f.find('#check-all-imports').click();
  f.filter('  UPdated ');
  assert.equal(f.dom.window.document.activeElement,search);
  assert.deepEqual([...f.checked],['first','second']);
  assert.equal(f.all('.import-group:not([hidden])').length,1);
  f.filter('0007');
  assert.equal(f.find('#check-all-imports').checked,true);
  f.filter('No match');
  assert.equal(f.checked.size,0);
  assert.equal(f.find('#check-all-imports').disabled,true);
  assert.equal(f.find('[data-action=archive-imports]').disabled,true);
  assert.equal(f.find('[data-action=remove-imports]').disabled,true);
  assert.equal(f.find('[role=status]').hidden,false);
  f.filter('gam');
  f.find('#check-all-imports').click();
  assert.deepEqual([...f.checked],['unknown-a','unknown-b']);
  f.find('#manage-saved').click();
  assert.equal(f.checked.size,0);
  assert.equal(f.find('[data-action=remove-imports]').disabled,true);
  f.find('#manage-imports').click();
  assert.equal(f.find('#check-all-imports').checked,false);
  assert.equal(f.find('#patient-search'),search);
});

test('tab navigation and saved-record filtering clear hidden deletion selections without changing active data or controls',t=>{
  const editor={selection:{patientId:'first',measurementId:'exam-first'}};
  const f=fixture(t,{editor,state:{page:'saved',search:'alPhA'},checked:new Set(['first'])});
  assert.equal(f.checked.size,0);
  const patient=f.find('.patient-record:not([hidden])');
  const measurement=patient.querySelector('[data-select-measurement]');
  const selectAll=patient.querySelector('[data-select-all-measurements]');
  const remove=patient.querySelector('[data-delete-selected]');
  assert.equal(patient.open,true);
  assert.equal(patient.querySelector('.selected [data-load-measurement]').dataset.loadMeasurement,'exam-first');
  assert.equal(f.all('.patient-record:not([hidden])').length,1);
  measurement.checked=true;
  selectAll.indeterminate=true;
  remove.disabled=false;
  f.filter('Beta');
  assert.equal(patient.hidden,true);
  assert.equal(measurement.checked,false);
  assert.equal(selectAll.indeterminate,false);
  assert.equal(remove.disabled,true);
  f.filter('');
  assert.equal(f.find('[data-select-measurement]'),measurement);
  measurement.checked=true;
  f.find('#manage-saved').dispatchEvent(new f.dom.window.KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));
  assert.equal(f.state.page,'imports');
  assert.equal(f.dom.window.document.activeElement,f.find('#manage-imports'));
  assert.equal(measurement.checked,false);
  assert.deepEqual(editor,{selection:{patientId:'first',measurementId:'exam-first'}});
});

test('patient names and saved searches remain literal text, including markup-like input',t=>{
  const name='"><script>sample</script>';
  const f=fixture(t,{imports:[entry('test','0123',name)],state:{search:name}});
  assert.equal(f.find('script'),null);
  assert.equal(f.find('.import-description strong').textContent,'0123 · '+name);
  assert.equal(f.find('.import-group').hidden,false);
  assert.equal(f.find('#patient-search').value,name);
});
