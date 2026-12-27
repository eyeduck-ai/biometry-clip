import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {activePatientMarkup,importActionMarkup} from '../src/imports-ui.js';
import {localize} from '../src/i18n.js';

const stylesheet=await readFile(new URL('../src/compact-panel.css',import.meta.url),'utf8');
function panel(t){
  const dom=new JSDOM(`<style>${stylesheet}</style><body class="embedded"><section class="compact-panel"></section></body>`);
  t.after(()=>dom.window.close());
  const {document}=dom.window,section=document.querySelector('section');
  // jsdom has no viewport layout. Apply the compact media rules explicitly.
  const compactRules=[...document.styleSheets[0].cssRules].find(rule=>rule.media?.mediaText.includes('max-height'));
  const compactStyle=document.createElement('style');
  compactStyle.textContent=[...compactRules.cssRules].map(rule=>rule.cssText).join('\n');
  return {
    render(props,language='zh-TW'){
      section.innerHTML=activePatientMarkup(props);
      localize(section,language);
      return section.firstElementChild;
    },
    collapse(){document.head.append(compactStyle);},
    lines(){
      return [...section.querySelectorAll('button > span')]
        .filter(span=>dom.window.getComputedStyle(span).display!=='none').map(span=>span.textContent);
    },
  };
}

test('collapse shows only the edited ID and exam date, keeping expanded details out of hover text',t=>{
  const ui=panel(t);
  const patient={patientId:'0000123',name:'SYNTHETIC NAME'};
  const record={data:{patient},measurement:{id:'record-123456',measuredAt:'2026-07-29T17:30:00Z',label:'SYNTHETIC REPORT'},modified:true};
  const expandedButton=ui.render(record);
  const expanded=ui.lines();
  assert.equal(expanded[0],'0000123 · SYNTHETIC NAME');
  assert.equal(expanded[1],'2026-07-30');
  assert.match(expandedButton.querySelector('.active-measurement').title,/#123456.*SYNTHETIC REPORT/);
  assert.equal(expanded[2],'未保存');
  ui.collapse();
  assert.deepEqual(ui.lines(),['0000123','2026-07-30']);
  patient.patientId='設定';
  const button=ui.render(record,'en');
  assert.deepEqual(ui.lines(),['設定','2026-07-30']);
  assert.equal(button.title,'');
  assert.equal(button.querySelector('.compact-id').title,'設定');
});

test('temporary exam date matches the patient bar, filing and deletion across Taipei midnight',t=>{
  const ui=panel(t);
  const data={patient:{patientId:'TEST-001',name:'Synthetic'}};
  const entry={id:'source-123456',data,measuredAt:'2026-07-29T17:30:00Z',createdAt:'2026-08-15T00:00:00Z'};
  const captions=()=>[
    ui.render({data,entry,importId:entry.id}).querySelector('.active-measurement').title,
    importActionMarkup([entry],[],false),importActionMarkup([entry],[],true),
  ];
  for(const text of captions())assert.match(text,/2026-07-30/);
  delete entry.measuredAt;
  for(const text of captions())assert.doesNotMatch(text,/2026-08-15/);
  data.report={measurement_date:{data_status:'present',status:'verified',value:'2026-07-31'}};
  for(const text of captions())assert.match(text,/2026-07-31/);
});

test('neutral patient colors stay legible on the expanded panel and dark compact toolbar',t=>{
  const ui=panel(t);
  const patient=ui.render({data:{patient:{patientId:'0000123'}},measurement:{id:'record-123456',measuredAt:'2026-07-29T12:00:00Z'}});
  patient.insertAdjacentHTML('afterend','<footer><button class="button primary" data-action="preview-fill">Paste OD</button></footer>');
  const style=element=>patient.ownerDocument.defaultView.getComputedStyle(element);
  function luminance(color){
    const rgb=color.match(/\d+/g).map(Number);
    assert.equal(rgb.length,3);
    assert.ok(Math.max(...rgb)-Math.min(...rgb)<=14,`Expected a neutral shade, got ${color}`);
    const [r,g,b]=rgb.map(n=>n/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
    return 0.2126*r+0.7152*g+0.0722*b;
  }
  function legible(foreground,background){
    const a=luminance(foreground),b=luminance(background);
    assert.ok((Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)>=4.5,`Low contrast for ${foreground} on ${background}`);
  }
  const expanded=style(patient).backgroundColor,badge=style(patient.querySelector('.active-badge'));
  legible(style(patient).color,expanded);
  legible(style(patient.querySelector('.active-measurement')).color,expanded);
  legible(badge.color,badge.backgroundColor);
  ui.collapse();
  const compact=style(patient).backgroundColor,paste=style(patient.nextElementSibling.querySelector('button'));
  assert.equal(compact,style(patient.parentElement).backgroundColor);
  assert.ok(luminance(compact)<0.1);
  legible(style(patient).color,compact);
  legible(style(patient.querySelector('.compact-date')).color,compact);
  legible(paste.color,paste.backgroundColor);
  legible(paste.backgroundColor,compact);
});

test('temporary imports never substitute patient names or import timestamps for missing data',t=>{
  const ui=panel(t);
  ui.collapse();
  const props={data:{patient:{name:'SYNTHETIC ONLY',patientId:' '}},importId:'source-123456',
    entry:{id:'source-123456',createdAt:'2026-12-30T00:00:00Z',label:'Report A'}};
  const button=ui.render(props);
  assert.deepEqual(ui.lines(),['無病人 ID','無檢驗日期']);
  localize(button,'en');
  assert.deepEqual(ui.lines(),['No patient ID','No exam date']);
  props.entry.measuredAt='2026-09-20T00:00:00.000Z';
  ui.render(props);
  assert.deepEqual(ui.lines(),['無病人 ID','2026-09-20']);
});

test('a report date is usable without measurement metadata only when it is a valid calendar date',t=>{
  const ui=panel(t);
  ui.collapse();
  const field={data_status:'present',status:'unverified',candidate_value:'2026-09-03'};
  const data={patient:{patientId:'ID <b>1</b>'},report:{measurement_date:field}};
  ui.render({data});
  assert.deepEqual(ui.lines(),['ID <b>1</b>','2026-09-03']);
  field.candidate_value='2026-02-30';
  ui.render({data});
  assert.equal(ui.lines()[1],'無檢驗日期');
  field.data_status='conflict';
  field.candidate_value='2026-09-03';
  ui.render({data});
  assert.equal(ui.lines()[1],'無檢驗日期');
});
