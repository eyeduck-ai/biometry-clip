const formats=new Map([
  ['json','application/json'],['pdf','application/pdf'],
  ['png','image/png'],['jpg','image/jpeg'],['jpeg','image/jpeg'],['webp','image/webp'],
]);
const types=new Set(formats.values());
export const importAccept=[...types,...Array.from(formats.keys(),suffix=>'.'+suffix)].join(',');

// The picker and drag-and-drop both supply File objects. Some systems omit
// the MIME type, so also check the suffix before handing anything to OCR.
function fileType(file){
  const mime=(file.type||'').toLowerCase().split(';')[0].trim();
  const suffix=formats.get(file.name?.match(/\.([^.]+)$/)?.[1].toLowerCase());
  if(types.has(mime)&&suffix&&mime!==suffix)throw new Error('檔案類型與副檔名不符，請確認後再匯入。');
  if(types.has(mime))return mime;
  if(suffix)return suffix;
  throw new Error('請選擇 PDF、PNG、JPEG、WebP 或 JSON 檔案。');
}

export function classifyImportFiles(files){
  const kinds=files.map(fileType);
  if(kinds.includes('application/json')){
    if(files.length!==1)throw new Error('一次請選一份 JSON，並與 PDF 或圖片分開匯入。');
    return {json:files[0]};
  }
  return {reports:files.map((file,i)=>file.type===kinds[i]?file:
    new File([file],file.name,{type:kinds[i],lastModified:file.lastModified}))};
}
