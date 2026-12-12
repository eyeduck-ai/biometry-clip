import {parseLensCatalogDocument,resolveLensSelection} from './lens-catalog.js';
import {APACRS_LENS_DEFINITIONS,EVO_TECNIS_LENS_DEFINITIONS} from './lens-sites-apacrs.js';
import {LENS_OTHER_DEFINITIONS} from './lens-sites-other.js';
import {ESCRS_LENS_DEFINITIONS} from './lens-sites-escrs.js';
import {IOL_DATABASE,createClipCatalog,currentLensId,isAmbiguousLens} from './iol-data.js';

const clone=value=>structuredClone(value);
const clean=value=>String(value??'').normalize('NFKC').replace(/[\u200b\ufeff]/g,'').replace(/\s+/g,' ').trim();

const unique=(values,key=JSON.stringify)=>[...new Map(values.map(value=>[key(value),value])).values()];

export function manufacturerKey(value){
  const name=clean(value).toLowerCase().replace(/[^a-z0-9]/g,'');
  if(/johnson|^jj$|^amo$|abbottmedicaloptics/.test(name))return 'johnson-johnson';
  if(/bausch|^bl$/.test(name))return 'bausch-lomb';
  if(/zeiss/.test(name))return 'zeiss';
  if(/^hoya/.test(name))return 'hoya';
  if(/^alcon/.test(name))return 'alcon';
  if(/^rayner/.test(name))return 'rayner';
  if(/physiol/.test(name))return 'physiol';
  if(name==='mbi'||name==='millenniumbiomedical')return 'millennium-biomedical';
  return name||'unknown';
}
export function modelCodeKey(value){
  // Plus/minus power variants, injector suffixes, and region qualifiers survive.
  // The publisher explicitly distinguishes Sensar AR40e from AR40E.
  return clean(value).replace(/AR40e/g,'AR40~e').replace(/[−–]/g,'-').replace(/\s+/g,'').toUpperCase();
}

function hash(value){let result=2166136261;for(const char of value){result^=char.charCodeAt(0);result=Math.imul(result,16777619);}return (result>>>0).toString(16);}
export function canonicalLensId(manufacturer,modelCode,kind='model'){
  const key=`${kind}:${manufacturerKey(manufacturer)}:${encodeURIComponent(modelCodeKey(modelCode))}`;
  return key.length<=100?key:`${key.slice(0,88)}:${hash(key)}`;
}
const semanticKey=entry=>JSON.stringify([entry.kind,manufacturerKey(entry.manufacturer),modelCodeKey(entry.modelCode)]);
const aliasKey=alias=>JSON.stringify([alias.siteId,alias.controlId||'',alias.manufacturer||'',alias.role||'primary',alias.value,alias.label]);
const sourceKey=source=>JSON.stringify([source.siteId,source.controlId||'',source.eye||'',source.formula||'',source.role||'primary',source.manufacturer||'']);
const optionKey=option=>JSON.stringify([option.value,option.label]);

// A published menu may deliberately contain indistinguishable labels. Keep
// the greatest multiplicity observed in any one menu, without double-counting
// the same menu captured for OD/OS or normal/toric modes.
function unionMenus(menus){
  const maxima=new Map();
  for(const menu of menus){const counts=new Map();for(const option of menu){const key=optionKey(option);if(!counts.has(key))counts.set(key,[]);counts.get(key).push(option);}for(const [key,items]of counts)if(items.length>(maxima.get(key)?.length||0))maxima.set(key,items);}
  return [...maxima.values()].flat();
}
const definitionSets={...APACRS_LENS_DEFINITIONS,...EVO_TECNIS_LENS_DEFINITIONS,...LENS_OTHER_DEFINITIONS,...ESCRS_LENS_DEFINITIONS};

export const DEFAULT_LENS_CATALOG=parseLensCatalogDocument(createClipCatalog(definitionSets));
const publishedSources=DEFAULT_LENS_CATALOG.sources;
export const LENS_DEFINITIONS=Object.freeze(Object.fromEntries(Object.entries(definitionSets).map(([siteId,definition])=>[siteId,{...clone(definition),controls:definition.controls.map(control=>{
  const manufacturerOptions=control.role==='manufacturer'?unique(publishedSources.filter(source=>source.siteId===siteId&&source.manufacturer&&(!control.eye||!source.eye||source.eye===control.eye)).map(source=>({value:source.manufacturer,label:source.manufacturer,kind:'group',available:true})),optionKey):[];
  const options=unique([...(control.options||[]),...manufacturerOptions,...publishedSources.filter(source=>source.siteId===siteId&&(!source.controlId||source.controlId===control.id)).flatMap(source=>source.options)],option=>JSON.stringify([option.value,option.label,option.kind]));
  return {...clone(control),...(options.length?{options}:{}),...(control.dependsOn?{manufacturerControlId:control.dependsOn}:{})};
})}])));

// Clip 0.5.4 stored its entire generated catalog alongside custom records.
// Retire those dated built-in targets, which otherwise reintroduce superseded
// mappings. Preserve user targets with separate evidence or verification time.
const guideUrl=IOL_DATABASE.sites.find(site=>site.id==='evo').guide.url;
function legacyTarget(target){
  return target.verifiedAt==='2026-11-15T00:00:00.000Z' &&
    (target.evidenceUrl===definitionSets[target.siteId]?.url ||
      (target.siteId.startsWith('evo') && target.evidenceUrl===guideUrl)) &&
    publishedSources.some(source=>source.siteId===target.siteId && source.controlId===target.controlId &&
      source.options.some(item=>item.value===target.value && item.label===target.label));
}

export function mergeLensCatalog(userCatalog){
  if(!userCatalog)return clone(DEFAULT_LENS_CATALOG);
  const user=parseLensCatalogDocument(userCatalog),result=clone(DEFAULT_LENS_CATALOG),bySemantic=new Map(result.entries.map(entry=>[semanticKey(entry),entry]));
  const byId=new Map(result.entries.map(entry=>[entry.id,entry]));
  const normalizeAlias=alias=>{
    const controls=LENS_DEFINITIONS[alias.siteId]?.controls.filter(control=>control.role!=='manufacturer')||[];
    const control=alias.controlId?controls.find(control=>control.id===alias.controlId):controls.length===1?controls[0]:undefined;
    return {...alias,...(control?{controlId:control.id,role:control.role||'primary'}:{})};
  };
  for(const original of user.entries){
    const aliases=original.aliases.map(normalizeAlias).filter(a=>!isAmbiguousLens(a));
    if(!aliases.length)continue;
    const id=currentLensId(original.id);
    const existing=id!==original.id?byId.get(id):bySemantic.get(semanticKey(original));
    const targets=(original.targets||[]).map(normalizeAlias).filter(t=>
      !isAmbiguousLens(t) && !(existing && existing.id===id && legacyTarget(t)));
    const incoming={...original,aliases,targets};
    if(!existing){const entry=clone(incoming);entry.targets||=[];entry.parameters||=[];result.entries.push(entry);bySemantic.set(semanticKey(entry),entry);continue;}
    const knownAliases=new Set(existing.aliases.map(aliasKey));
    existing.aliases.push(...unique(incoming.aliases,aliasKey).filter(a=>!knownAliases.has(aliasKey(a))));
    existing.targets=unique([...(existing.targets||[]),...(incoming.targets||[])]);
    existing.parameters=unique([...(existing.parameters||[]),...(incoming.parameters||[])]);
  }
  const sources=new Map(result.sources.map(source=>[sourceKey(source),source]));
  for(const original of user.sources){
    const controls=LENS_DEFINITIONS[original.siteId]?.controls.filter(control=>control.role!=='manufacturer')||[];
    const descriptor=original.controlId?controls.find(control=>control.id===original.controlId):controls.length===1?controls[0]:undefined;
    const incoming={...clone(original),...(descriptor?{controlId:descriptor.id,role:descriptor.role||'primary'}:{})};
    const known=publishedSources.filter(source=>source.siteId===incoming.siteId&&(!incoming.controlId||source.controlId===incoming.controlId)&&(!source.manufacturer||!incoming.manufacturer||source.manufacturer===incoming.manufacturer)).flatMap(source=>source.options);
    incoming.options=incoming.options.map(option=>{const match=known.filter(item=>item.value===option.value&&item.label===option.label);return match.length&&new Set(match.map(item=>item.kind)).size===1?{...option,kind:match[0].kind}:option;});
    if(incoming.selected&&isAmbiguousLens({...incoming,...incoming.selected})){
      incoming.selected=null;
      incoming.parameters=[];
    }
    if(incoming.selected){const match=incoming.options.find(option=>option.value===incoming.selected.value&&option.label===incoming.selected.label);if(match)incoming.selected.kind=match.kind;}
    const key=sourceKey(incoming),existing=sources.get(key);
    if(!existing){sources.set(key,clone(incoming));continue;}
    // Capturing a filtered autocomplete menu must not delete the full list.
    const options=unionMenus([existing.options,incoming.options]);
    sources.set(key,{...existing,...clone(incoming),options});
  }
  result.sources=[...sources.values()];result.exportedAt=user.exportedAt;
  // Attach newly captured parameters to their exact model and source/formula.
  // This is provenance storage, never a request to write a destination constant.
  for(const source of result.sources)if(source.selected&&source.parameters.length){
    const matches=result.entries.filter(entry=>entry.aliases.some(alias=>alias.siteId===source.siteId&&alias.value===source.selected.value&&alias.label===source.selected.label&&['controlId','manufacturer','role'].every(key=>!alias[key]||!source[key]||alias[key]===source[key])));
    if(matches.length!==1)continue;
    const entry=matches[0];entry.parameters||=[];
    for(const parameter of source.parameters)entry.parameters.push({siteId:source.siteId,...(source.controlId?{controlId:source.controlId}:{}),...(parameter.formula||source.formula?{formula:parameter.formula||source.formula}:{}),key:parameter.key,value:parameter.value,unit:parameter.unit,evidenceUrl:source.url,capturedAt:source.capturedAt});
    entry.parameters=unique(entry.parameters);
  }
  return parseLensCatalogDocument(result);
}

function matchingEntries(selection,catalog){
  return catalog.entries.filter(entry=>entry.aliases.some(alias=>alias.siteId===selection.iolSourceSite&&alias.value===selection.iolSourceValue&&alias.label===selection.iolSourceLabel&&['controlId','manufacturer','role'].every(key=>!selection[{controlId:'iolSourceControl',manufacturer:'iolSourceManufacturer',role:'iolSourceRole'}[key]]||!alias[key]||alias[key]===selection[{controlId:'iolSourceControl',manufacturer:'iolSourceManufacturer',role:'iolSourceRole'}[key]])));
}
function seededInventory(siteId,control,catalog,live,manufacturer){
  const sources=catalog.sources.filter(source=>source.siteId===siteId&&(!source.controlId||source.controlId===control.id)&&(!source.eye||!control.eye||source.eye===control.eye)&&(!manufacturer||!source.manufacturer||source.manufacturer===manufacturer));
  const sameManufacturer=!manufacturer||!live?.manufacturer||live.manufacturer===manufacturer;
  const actual=sameManufacturer?(live?.options||[]):[],published=unionMenus(sources.map(source=>source.options));
  // Open linked menus and native selects are authoritative about availability
  // and duplicate options. A closed autocomplete can show only its selection;
  // add its known list, retaining every live option's availability and count.
  const authoritative=actual.length&&sameManufacturer&&(live.menuOpen||control.control==='native-select');
  const seen=new Set(actual.map(optionKey));
  const choices=authoritative?actual:[...actual,...published.filter(option=>!seen.has(optionKey(option)))];
  return {...(live||{}),siteId,status:'read',controlId:control.id,role:control.role||'primary',...(manufacturer?{manufacturer}:{}),navigationExpected:!!control.navigationExpected,options:choices};
}
export function planLensSelections(data,profileId,inventory,options={}){
  const siteId=typeof profileId==='string'?profileId:profileId?.id,definition=LENS_DEFINITIONS[siteId],warnings=[],plans=[],selections=[];
  if(!definition)return {status:'unsupported',selections,warnings,plans};
  const catalog=options.catalog?parseLensCatalogDocument(options.catalog):DEFAULT_LENS_CATALOG,scope=options.eye||data.activeEye||'OD',eyes=scope==='OU'?['OD','OS']:[scope];
  if(!eyes.every(eye=>['OD','OS'].includes(eye)))return {status:'manual',selections,warnings:['請選擇晶體傳輸眼別。'],plans};
  for(const eye of eyes){
    let source=clone(data.eyes?.[eye]||{});
    if(!source.iolSourceSite&&!source.iolCatalogId)continue;
    if(source.iolCatalogId)source.iolCatalogId=currentLensId(source.iolCatalogId);
    if(isAmbiguousLens({siteId:source.iolSourceSite,controlId:source.iolSourceControl,manufacturer:source.iolSourceManufacturer,value:source.iolSourceValue,label:source.iolSourceLabel})){
      const reason='來源晶體有同名選項，請手動核對。';
      plans.push({eye,status:'manual',reason});warnings.push(`${eye} ${reason}`);continue;
    }
    let canonical=catalog.entries.find(entry=>entry.id===source.iolCatalogId);
    if(canonical&&!source.iolSourceSite){
      const alias=canonical.aliases[0];source={...source,iolSourceSite:alias.siteId,iolSourceValue:alias.value,iolSourceLabel:alias.label,iolSourceControl:alias.controlId||'',iolSourceManufacturer:alias.manufacturer||'',iolSourceRole:alias.role||'primary'};
    }
    if(!canonical&&source.iolCatalogId){
      const matches=matchingEntries(source,catalog);if(matches.length===1){canonical=matches[0];source.iolCatalogId=canonical.id;warnings.push(`${eye} 已依來源精確品項更新舊目錄 ID。`);}
    }
    canonical||=matchingEntries(source,catalog).length===1?matchingEntries(source,catalog)[0]:undefined;
    const role=siteId==='barrett-rx'?(source.iolSourceRole==='implanted'?'implanted':'exchange'):'primary';
    const controls=definition.controls.filter(control=>(control.role||'primary')===role&&(!control.eye||control.eye===eye));
    if(!controls.length){const reason=definition.inheritedModel?'此頁晶體承接先前球面計算，請先到基本入口選擇。':'此入口沒有可對應的晶體角色。';plans.push({eye,status:'manual',reason});warnings.push(`${eye} ${reason}`);continue;}
    for(const control of controls){
      const live=inventory?.controls?.find(item=>item.controlId===control.id&&(!item.eye||item.eye===eye));
      const possible=canonical?[...canonical.aliases,...(canonical.targets||[])].filter(item=>item.siteId===siteId&&(!item.controlId||item.controlId===control.id)&&(item.role||'primary')===role):[];
      const manufacturers=unique(possible.map(item=>item.manufacturer).filter(Boolean),value=>value);
      const manufacturer=manufacturers.length===1?manufacturers[0]:undefined;
      const snapshot=seededInventory(siteId,control,catalog,live,manufacturer);
      const resolved=resolveLensSelection(source,siteId,catalog,snapshot,{controlId:control.id,eye,role,...(manufacturer?{manufacturer}:{})});
      const plan={eye,controlId:control.id,role,...resolved};plans.push(plan);
      if(resolved.status!=='ready'){warnings.push(`${eye} ${resolved.reason}`);continue;}
      if(resolved.kind==='geometry')warnings.push(`${eye} 晶體只對應幾何，仍需核對目的站 A-constant。`);
      const makerControl=control.manufacturerControlId||control.dependsOn;
      if(makerControl&&manufacturer){
        const descriptor=definition.controls.find(item=>item.id===makerControl),state=inventory?.controls?.find(item=>item.controlId===makerControl),makerOptions=unique([...(state?.options||[]),...(descriptor?.options||[])],optionKey);
        const matches=makerOptions.filter(option=>option.value===manufacturer||option.label===manufacturer);
        if(matches.length!==1){plan.status='manual';plan.reason='目的製造商選項無法唯一辨識。';warnings.push(`${eye} ${plan.reason}`);continue;}
        selections.push({controlId:makerControl,eye,value:matches[0].value,label:matches[0].label,kind:'group',catalogId:resolved.catalogId,role:'manufacturer',_model:control.id});
      }
      selections.push({...resolved,controlId:control.id,eye,role,...(makerControl?{_manufacturerControl:makerControl}:{})});
    }
  }
  // OU can share one selector only when both requested values are identical.
  const grouped=new Map();
  for(const selection of selections){const descriptor=definition.controls.find(control=>control.id===selection.controlId),key=selection.controlId+':'+(descriptor?.eye||'shared');if(!grouped.has(key))grouped.set(key,[]);grouped.get(key).push(selection);}
  const conflicts=new Set();
  for(const [key,items]of grouped)if(new Set(items.map(item=>JSON.stringify([item.value,item.label,item.kind,item.manufacturer||'']))).size>1){conflicts.add(key.split(':')[0]);warnings.push('OD／OS 晶體不同，但目的網站共用同一選單；請改單眼貼上。');}
  const requestedEyes=eyes.filter(eye=>data.eyes?.[eye]?.iolSourceSite||data.eyes?.[eye]?.iolCatalogId);
  if(scope==='OU'&&requestedEyes.length===2)for(const items of grouped.values()){
    const descriptor=definition.controls.find(control=>control.id===items[0].controlId);
    if(descriptor?.eye)continue;
    // A shared control changes the displayed model for both eyes. A ready OD
    // choice cannot silently stand in for an unresolved/missing OS plan (or
    // vice versa), including a shared manufacturer's dependent model plans.
    const readyForEveryEye=requestedEyes.every(eye=>plans.some(plan=>plan.eye===eye&&plan.status==='ready'&&(plan.controlId===items[0].controlId||items.some(item=>item.eye===eye&&item._model===plan.controlId))));
    if(!readyForEveryEye){conflicts.add(items[0].controlId);warnings.push('OD／OS 都有晶體資料，但其中一眼無法對應；目的網站共用同一選單，請改單眼貼上晶體。');}
  }
  const accepted=[];
  for(const items of grouped.values()){
    const item=items[0];if(conflicts.has(item.controlId)||conflicts.has(item._manufacturerControl)||conflicts.has(item._model))continue;
    const {_model,_manufacturerControl,...request}=item;accepted.push(request);
  }
  const failed=plans.some(plan=>plan.status!=='ready')||conflicts.size>0;
  return {status:accepted.length?(failed?'partial':'ready'):plans.length?'manual':'empty',selections:accepted,warnings:unique(warnings,value=>value),plans};
}
