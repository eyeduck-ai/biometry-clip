import { IOL_DATABASE } from '../src/iol-data.js';
import { escrsConstantsFromDatabase, queryEscrsConstants } from '../src/escrs-constants.js';

const data = escrsConstantsFromDatabase(IOL_DATABASE);
const rows=queryEscrsConstants(data,{query:process.argv.slice(2).join(' ')});
console.log(JSON.stringify({sourceUrl:data.sourceUrl,capturedAt:data.capturedAt,matches:rows.length,rows},null,2));
