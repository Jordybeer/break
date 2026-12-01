import {readdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
async function walk(dir){const out=[];for(const e of await readdir(dir,{withFileTypes:true})){const p=join(dir,e.name);if(e.isDirectory())out.push(...await walk(p));else if(e.isFile()&&!p.endsWith('/sw.js'))out.push(p);}return out;}
const paths=(await walk('dist')).sort();
if(!paths.includes('dist/index.html')||!paths.some(p=>p.endsWith('.js')))throw Error('Missing app shell');
const hash=createHash('sha256');for(const p of paths){hash.update(p);hash.update(await readFile(p));}
const template=await readFile('scripts/sw-template.js','utf8');
hash.update(template);
const version=hash.digest('hex').slice(0,16),urls=paths.map(p=>'/'+p.slice(5).replaceAll('\\','/'));
await writeFile('dist/sw.js',template.replace('__CACHE__',JSON.stringify('break-shell-'+version)).replace('__ASSETS__',JSON.stringify(urls)));
console.log('Offline shell: '+urls.length+' assets, version '+version);
