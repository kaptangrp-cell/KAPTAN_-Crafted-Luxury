import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {PDFDocument} from 'pdf-lib';
test('bulk label PDF uses exact 4x6 pages and one permanent unit number per page',async()=>{
const bundle=await build({entryPoints:['src/lib/inventory-label-pdf.ts'],bundle:true,platform:'node',format:'esm',write:false,packages:'external'});await mkdir('/tmp/kaptan-inventory-proof',{recursive:true});
// Bundle remains alongside dependencies for runtime resolution.
const path=new URL('../node_modules/.cache/kaptan-inventory-pdf.mjs',import.meta.url);await mkdir(new URL('./',path),{recursive:true});await writeFile(path,bundle.outputFiles[0].text);const {buildInventoryLabelPdf}=await import(path.href);
const labels=Array.from({length:6},(_,i)=>({id:String(i),unit_number:`KP-FBL-NA-OS-${String(i+1).padStart(4,'0')}`,name:'Fire Bowl Lamp',variant:'One size',sku:'FBL',location:'Warehouse'}));const bytes=await buildInventoryLabelPdf(labels,await readFile('public/kaptan-logo.png'));const pdf=await PDFDocument.load(bytes);assert.equal(pdf.getPageCount(),6);for(const p of pdf.getPages())assert.deepEqual(p.getSize(),{width:432,height:288});await writeFile('/tmp/kaptan-inventory-proof/labels.pdf',bytes);
const single=await PDFDocument.load(await buildInventoryLabelPdf([labels[3]]));assert.equal(single.getPageCount(),1);
});
