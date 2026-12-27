import {icon,escapeHtml as esc} from './ui.js';

const lvcChoices=[
  ['none','無 LVC','無角膜屈光手術病史'],
  ['myopic','近視','近視 LASIK / PRK'],
  ['hyperopic','遠視','遠視 LASIK / PRK'],
  ['rk','RK','Radial keratotomy（放射狀角膜切開術）'],
];
const sides=['OD','OS'];
const choice=(side,attribute,value,label,pressed,title)=>`<button type="button" class="choice-button" data-side="${side}" ${attribute}="${esc(value)}" aria-pressed="${pressed}" aria-label="${esc(title)}" title="${esc(title)}">${esc(label)}</button>`;

// Older cases stored keratoconus as LVC. A more recent explicit false is authoritative.
function readModes(values){
  const data=values||{};
  const keratoconus=data.keratoconus===true||(data.keratoconus==null&&data.lvcType==='keratoconus');
  const lvc=!data.lvcType||['none','keratoconus'].includes(data.lvcType)?'none':lvcChoices.some(([key])=>key===data.lvcType)?data.lvcType:'unknown';
  return {toric:data.toric===true,keratoconus,lvc};
}

function modeSummary(modes){
  const active=sides.map(side=>{
    const {toric,keratoconus,lvc}=modes[side];
    const labels=[toric&&'Toric',keratoconus&&'KC',
      lvc==='unknown'?'LVC 待確認':lvc!=='none'&&lvcChoices.find(([key])=>key===lvc)[1]].filter(Boolean);
    return labels.length?`<span data-side="${side}">${side} ${labels.map(label=>`<span>${label}</span>`).join(' · ')}</span>`:'';
  }).join('');
  return `<span>Toric / KC / LVC</span><span class="eye-mode-summary${active?' has-mode':''}">${active||'設定'}</span>${icon('chevron',12)}`;
}

const unknownNote=side=>`<p class="lvc-source-note" data-side="${side}">來源未註明 LVC 類型，請選擇。</p>`;
const readEyes=eyes=>({OD:readModes(eyes?.OD),OS:readModes(eyes?.OS)});

// Remote edits can change either eye without rerendering the active numeric input.
export function syncEyeOptions(root,eyes){
  const options=root.querySelector('.eye-options');
  if(!options)return;
  const modes=readEyes(eyes);
  options.querySelector('summary').innerHTML=modeSummary(modes);
  for(const side of sides){
    const group=options.querySelector(`.eye-settings[data-side="${side}"]`);
    const values=modes[side];
    for(const button of group.querySelectorAll('[data-mode]'))button.setAttribute('aria-pressed',String(values[button.dataset.mode]));
    for(const button of group.querySelectorAll('[data-lvc]'))button.setAttribute('aria-pressed',String(button.dataset.lvc===values.lvc));
    const note=group.querySelector('.lvc-source-note');
    if(values.lvc==='unknown'&&!note){
      group.insertAdjacentHTML('beforeend',unknownNote(side));
      options.open=true;
    }else if(values.lvc!=='unknown')note?.remove();
  }
}

function eyeSettings(side,{toric,keratoconus,lvc}){
  const label=`eye-settings-${side}`;
  return `<div class="eye-settings" data-side="${side}" role="group" aria-labelledby="${label}">
    <strong id="${label}">${side} <span>${side==='OD'?'右眼':'左眼'}</span></strong>
    <div class="choice-group mode-choices" role="group" aria-labelledby="${label} ${label}-mode">
      <span class="sr-only" id="${label}-mode">模式</span>
      ${choice(side,'data-mode','toric','Toric',toric,'Toric 散光型水晶體')}
      ${choice(side,'data-mode','keratoconus','KC',keratoconus,'Keratoconus 圓錐角膜')}
    </div>
    <div class="choice-group lvc-choices" role="group" aria-labelledby="${label} ${label}-lvc">
      <span class="sr-only" id="${label}-lvc">LVC</span>
      ${lvcChoices.map(([value,text,title])=>choice(side,'data-lvc',value,text,lvc===value,title)).join('')}
    </div>
    ${lvc==='unknown'?unknownNote(side):''}
  </div>`;
}

/** Presentation only: controls emit deliberate choices; rendering never edits data. */
export function eyeStateMarkup({eyes,open=false}={}){
  const modes=readEyes(eyes);
  const expanded=open||sides.some(side=>modes[side].lvc==='unknown');
  return `<details class="eye-options eye-state-panel"${expanded?' open':''}>
    <summary>${modeSummary(modes)}</summary>
    <div class="eye-settings-grid">${sides.map(side=>eyeSettings(side,modes[side])).join('')}</div>
  </details>`;
}
