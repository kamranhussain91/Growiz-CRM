import fs from 'node:fs';
const read=f=>fs.readFileSync(new URL(f,import.meta.url),'utf8');
const assets=Object.fromEntries(['index.html','style.css','fields.mjs','ui.mjs','invoice-pdf.mjs','jspdf.js'].map(f=>[f,read(f)]));
assets['growiz-logo.png']=fs.readFileSync(new URL('growiz-logo.png',import.meta.url)).toString('base64');
const source=read('fields.mjs').replaceAll('export const','const')+'\n'+read('passwords.mjs').replaceAll('export async function','async function')+'\n'+read('api.mjs').replace(/^import[^\n]+\n/gm,'').replace('export async function api','async function api')+'\nconst assets='+JSON.stringify(assets)+';\n'+read('handler.mjs').replace(/^import[^\n]+\n/gm,'');
fs.mkdirSync('dist/server',{recursive:true});fs.mkdirSync('dist/.openai',{recursive:true});fs.writeFileSync('dist/server/index.js',source);fs.copyFileSync('.openai/hosting.json','dist/.openai/hosting.json');fs.cpSync('drizzle','dist/drizzle',{recursive:true});
