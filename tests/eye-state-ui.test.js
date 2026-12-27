import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {eyeStateMarkup,syncEyeOptions} from '../src/eye-state-ui.js';

const doc=options=>new JSDOM(eyeStateMarkup(options)).window.document;
const pressed=(document,side,attribute)=>[...document.querySelectorAll(`[data-side="${side}"][${attribute}][aria-pressed="true"]`)].map(el=>el.getAttribute(attribute));
const summary=(document,side)=>document.querySelector(`.eye-mode-summary [data-side="${side}"]`)?.textContent;

test('one disclosure shows both eyes with independent accessible controls and no eye picker',()=>{
  const document=doc({eyes:{OD:{toric:true},OS:{lvcType:'hyperopic'}}});
  assert.equal(document.querySelectorAll('details.eye-options').length,1);
  assert.equal(document.querySelector('details').open,false);
  assert.equal(document.querySelector('[data-eye],[role="tab"],[role="tablist"],input,select'),null);
  assert.deepEqual(pressed(document,'OD','data-lvc'),['none']);
  assert.deepEqual(pressed(document,'OS','data-lvc'),['hyperopic']);
  assert.equal(summary(document,'OD'),'OD Toric');
  assert.equal(summary(document,'OS'),'OS 遠視');
  const ids=[...document.querySelectorAll('[id]')].map(el=>el.id);
  assert.equal(new Set(ids).size,ids.length);
  for(const [side,name] of [['OD','右眼'],['OS','左眼']]){
    const group=document.querySelector(`.eye-settings[data-side="${side}"]`);
    assert.equal(document.getElementById(group.getAttribute('aria-labelledby')).textContent,side+' '+name);
    assert.equal(group.querySelectorAll('button[type="button"][aria-pressed][data-side="'+side+'"]').length,6);
    for(const choices of group.querySelectorAll('.choice-group[role="group"]')){
      const labels=choices.getAttribute('aria-labelledby').split(' ').map(id=>document.getElementById(id).textContent);
      assert.deepEqual(labels,[side+' '+name,choices.classList.contains('lvc-choices')?'LVC':'模式']);
    }
    const kc=group.querySelector('[data-mode="keratoconus"]');
    assert.equal(kc.textContent,'KC');
    assert.equal(kc.title,'Keratoconus 圓錐角膜');
    assert.equal(kc.getAttribute('aria-label'),kc.title);
    assert.match(group.querySelector('[data-lvc="hyperopic"]').getAttribute('aria-label'),/LASIK/);
  }
});

test('independent modes preserve explicit false over legacy keratoconus data',()=>{
  const document=doc({eyes:{OD:{lvcType:'keratoconus'},OS:{keratoconus:false,lvcType:'keratoconus'}}});
  assert.deepEqual(pressed(document,'OD','data-mode'),['keratoconus']);
  assert.deepEqual(pressed(document,'OS','data-mode'),[]);
  assert.deepEqual(pressed(document,'OD','data-lvc'),['none']);
  assert.deepEqual(pressed(document,'OS','data-lvc'),['none']);
  assert.equal(document.querySelector('[data-lvc="keratoconus"]'),null);
  assert.equal(summary(document,'OD'),'OD KC');
  assert.equal(summary(document,'OS'),undefined);
});

test('missing histories default to No LVC and an explicitly open disclosure stays open',()=>{
  for(const lvcType of ['',undefined,'none']){
    const document=doc({eyes:{OD:{lvcType}},open:true});
    assert.equal(document.querySelector('details').open,true);
    assert.deepEqual(pressed(document,'OD','data-lvc'),['none']);
    assert.deepEqual(pressed(document,'OS','data-lvc'),['none']);
    assert.equal(document.querySelector('.eye-mode-summary').textContent,'設定');
  }
});

test('an uncertain history expands both rows without inferring, mutating or exposing the source value',()=>{
  for(const lvcType of ['<img src=x onerror="attack()">','unknown']){
    const eyes={OD:{toric:true,keratoconus:true,lvcType:'myopic',al:'24.32'},OS:{lvcType}};
    const before=structuredClone(eyes),document=doc({eyes});
    assert.equal(document.querySelector('details').open,true);
    assert.deepEqual(pressed(document,'OD','data-mode'),['toric','keratoconus']);
    assert.deepEqual(pressed(document,'OS','data-lvc'),[]);
    assert.equal(document.querySelector('[data-lvc="unknown"],img,[onerror]'),null);
    assert.match(document.querySelector('.lvc-source-note[data-side="OS"]').textContent,/來源/);
    assert.equal(summary(document,'OD'),'OD Toric · KC · 近視');
    assert.equal(summary(document,'OS'),'OS LVC 待確認');
    assert.deepEqual(eyes,before);
  }
});

test('remote changes synchronize both summaries, selections and warnings without replacing focused controls',()=>{
  const document=doc();
  const options=document.querySelector('details');
  syncEyeOptions(document,{OD:{lvcType:'unknown'},OS:{toric:true,lvcType:'myopic'}});
  assert.equal(options.open,true);
  assert.equal(summary(document,'OD'),'OD LVC 待確認');
  assert.equal(summary(document,'OS'),'OS Toric · 近視');
  assert.deepEqual(pressed(document,'OS','data-mode'),['toric']);
  const button=document.querySelector('[data-lvc="rk"][data-side="OD"]');
  button.focus();
  syncEyeOptions(document,{OD:{lvcType:'rk'},OS:{lvcType:'unknown'}});
  assert.equal(document.activeElement,button);
  assert.equal(button.getAttribute('aria-pressed'),'true');
  assert.deepEqual(pressed(document,'OS','data-mode'),[]);
  assert.deepEqual(pressed(document,'OS','data-lvc'),[]);
  assert.equal(document.querySelectorAll('.lvc-source-note').length,1);
  assert.equal(document.querySelector('.lvc-source-note').dataset.side,'OS');
  syncEyeOptions(document,{});
  assert.equal(document.querySelector('.lvc-source-note'),null);
  assert.equal(options.open,true);
  assert.equal(document.querySelector('.eye-mode-summary').textContent,'設定');
});
