import {measurementError} from './model.js';

function reading(key,value){
  if(!['string','number'].includes(typeof value)||value===''||measurementError(key,value))return null;
  return Number(value);
}

// Keep the editable K readings independent of any mean reported by the device.
export function kAverage(values){
  const k1=reading('k1',values?.k1),k2=reading('k2',values?.k2);
  if(k1===null||k2===null)return null;
  const average=(k1+k2)/2;
  return Number.isFinite(average)?average:null;
}

const display=new Intl.NumberFormat('en',{useGrouping:false,minimumFractionDigits:2,maximumFractionDigits:3});
export function formatKavg(value){
  if(!Number.isFinite(value)||value<=0)return '—';
  // Remove binary arithmetic noise at decimal ties only for display.
  return display.format(Number(value.toPrecision(15)));
}
