import assert from 'node:assert/strict';
import test from 'node:test';
import {formatKavg,kAverage} from '../src/keratometry.js';

test('Kavg uses only the two readings from one eye and keeps the unrounded value',()=>{
  const values=Object.freeze({k1:'43.1234',k2:44.1357,mean_k:47});
  assert.equal(kAverage(values),(43.1234+44.1357)/2);
  assert.equal(kAverage({k1:'+42.00',k2:'44.'}),43);
  assert.equal(kAverage({k1:'43',mean_k:44}),null);
  assert.equal(kAverage(),null);
});

test('Kavg rejects absent, nonpositive or malformed readings without coercing booleans or objects',()=>{
  for(const value of [undefined,null,false,true,0,-1,NaN,Infinity,'','0.0','-2.0',' 43 ','4e1','0x2a','43,2','41 D',[],[43],{}]){
    assert.equal(kAverage({k1:value,k2:'44'}),null);
    assert.equal(kAverage({k1:'42',k2:value}),null);
  }
});

test('Kavg shows hundredths, retaining half-hundredths and decimal ties',()=>{
  assert.equal(formatKavg(null),'—');
  assert.equal(formatKavg(NaN),'—');
  assert.equal(formatKavg(43),'43.00');
  assert.equal(formatKavg(43.2),'43.20');
  assert.equal(formatKavg(kAverage({k1:'43.01',k2:'44.00'})),'43.505');
  assert.equal(formatKavg(kAverage({k1:'43.032',k2:'44.001'})),'43.517');
  assert.equal(formatKavg(43.9996),'44.00');
});
