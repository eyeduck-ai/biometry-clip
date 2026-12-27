import {FIELD_GROUPS,fieldLabel} from './model.js';
import {formatKavg,kAverage} from './keratometry.js';
import {escapeHtml as esc} from './ui.js';

const sides=['OD','OS'];
const fields=new Map(FIELD_GROUPS.flatMap(group=>group.fields.map(field=>[field[0],field])));

function kavgRow(eyes){
  const cells=sides.map(side=>`<td><output data-kavg="${side}" aria-label="${side} Kavg"
    for="field-${side}-k1 field-${side}-k2">${formatKavg(kAverage(eyes[side]))}</output></td>`).join('');
  return `<tr class="kavg-row" title="Kavg = (K1 + K2) / 2"><th scope="row"><div><span>Kavg</span><small>D</small></div></th>${cells}</tr>`;
}

export function syncKavg(root,eyes){
  for(const output of root.querySelectorAll('output[data-kavg]')){
    const value=formatKavg(kAverage(eyes[output.dataset.kavg]));
    if(output.value!==value)output.value=value;
  }
}

// Website requirements can belong to just one column, including on a bilateral site.
export function fieldRequired(requirements,scope,side,key){
  return (scope==='OU'||scope===side)&&requirements.fields.some(field=>
    field.key===key&&field.required&&(field.eye===side||field.eye==='shared'));
}

function hint(key,side,settings){
  if(key==='sia')return `預設 ${settings.defaultSia}`;
  if(key==='incisionAxis')return `預設 ${settings[`defaultIncisionAxis${side}`]}`;
  if(key==='biometer')return `預設：${settings.defaultBiometer}`;
  if(key==='posteriorBiometer')return '保留原站選項';
  return '—';
}

export function measurementTable(keys,{eyes,settings,requirements,scope},core=false){
  const rows=keys.map(key=>{
    const numeric=fields.has(key);
    const [,label,description,unit]=fields.get(key)||[key,fieldLabel(key),fieldLabel(key),''];
    const title=esc(description+(unit?` (${unit})`:''));
    const cells=sides.map(side=>{
      const required=fieldRequired(requirements,scope,side,key);
      return `<td><input id="field-${side}-${key}" data-field="${key}" data-side="${side}"
        aria-label="${side} ${esc(label)}" title="${title}" ${required?'required aria-required="true"':''}
        ${numeric?'inputmode="decimal"':''} autocomplete="off" spellcheck="false"
        value="${esc(eyes[side][key]??'')}" placeholder="${esc(hint(key,side,settings))}"></td>`;
    }).join('');
    const row=`<tr><th scope="row" title="${title}"><div><span>${esc(label)}<em aria-hidden="true">*</em></span><small>${esc(unit)}</small></div></th>${cells}</tr>`;
    return core&&key==='k2'?row+kavgRow(eyes):row;
  }).join('');
  const legend=core&&requirements.requiredKeys.length?'<em aria-hidden="true">*</em> 此站必填':'測量值';
  return `<table class="measurement-table${core?' core-fields':''}">
    <thead><tr><th scope="col">${legend}</th><th scope="col">OD <span>右眼</span></th><th scope="col">OS <span>左眼</span></th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}
