import assert from 'node:assert/strict';
import test from 'node:test';
import {classifyImportFiles,importAccept} from '../src/import-files.js';

test('picker and drop accept a single JSON by MIME type or filename, including mixed-case extensions',()=>{
  for(const file of [new File(['{}'],'report.JsOn'),new File(['{}'],'report',{type:'application/json'}),new File(['{}'],'report.json',{type:'text/plain'})]){
    assert.equal(classifyImportFiles([file]).json,file);
  }
  for(const ext of ['.pdf','.png','.jpg','.jpeg','.webp','.json'])assert.ok(importAccept.split(',').includes(ext));
});

test('image and PDF files retain order and original bytes when MIME types are missing',async()=>{
  const pdf=new File(['pdf'],'exam.pdf',{type:'application/pdf'});
  const files=[pdf,new File(['image'],'image.JPG',{type:'application/octet-stream',lastModified:700}),new File(['image2'],'image.WEBP'),new File(['image3'],'image.png')];
  const {reports}=classifyImportFiles(files);
  assert.deepEqual(reports.map(file=>file.type),['application/pdf','image/jpeg','image/webp','image/png']);
  assert.equal(reports[0],pdf);
  assert.equal(reports[1].lastModified,700);
  assert.equal(await reports[1].text(),'image');
  assert.equal(reports[2].name,'image.WEBP');
});

test('ambiguous or unsupported file selections fail before reading any file',()=>{
  const json=new File(['{}'],'measurement.json');
  assert.throws(()=>classifyImportFiles([json,json]),/JSON/);
  assert.throws(()=>classifyImportFiles([json,new File([],'exam.pdf')]),/JSON/);
  assert.throws(()=>classifyImportFiles([new File([],'private.json',{type:'image/png'})]),/副檔名/);
  assert.throws(()=>classifyImportFiles([new File([],'private.txt')]),/PNG/);
});
