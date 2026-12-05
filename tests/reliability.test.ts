import test from 'node:test';import assert from 'node:assert/strict';import {KEY,initial,toggle} from '../src/model';import {BACKUP_KEY,persistChange} from '../src/reliability';
function fake(raw:string|null){const m=new Map<string,string>();if(raw!==null)m.set(KEY,raw);return {getItem:(k:string)=>m.get(k)??null,setItem:(k:string,v:string)=>{m.set(k,v)}}}
test('successful mutation retains exact previous snapshot',()=>{const raw=JSON.stringify({...initial(),extra:'keep'}),s=fake(raw);const next=persistChange(s,x=>toggle(x,1000));assert.equal(s.getItem(BACKUP_KEY),raw);assert.equal(JSON.parse(s.getItem(KEY)!).extra,'keep');assert.equal(next.active?.start,1000)});
test('corrupt data never overwritten',()=>{const s=fake('{broken');assert.throws(()=>persistChange(s,x=>toggle(x,1000)));assert.equal(s.getItem(KEY),'{broken');assert.equal(s.getItem(BACKUP_KEY),null)});
test('no-op does not rewrite existing data',()=>{const raw=JSON.stringify(initial(),null,2),s=fake(raw);persistChange(s,x=>x);assert.equal(s.getItem(KEY),raw);assert.equal(s.getItem(BACKUP_KEY),null)});
test('failed primary save leaves original intact',()=>{const raw=JSON.stringify(initial()),s=fake(raw);const store={...s,setItem:(k:string,v:string)=>{if(k===KEY)throw Error('quota');s.setItem(k,v)}};assert.throws(()=>persistChange(store,x=>toggle(x,1000)));assert.equal(s.getItem(KEY),raw)});

import {mergeBackup} from '../src/reliability';
test('import merges missing logs, preserves local shifts, deduplicates',()=>{const log={id:'a',day:'2026-12-01',start:1000,end:2000};const current={...initial(),days:{'2026-12-01':{s:2 as const,shift:'day' as const}}};const incoming={...initial(),logs:[log],days:{'2026-12-01':{s:1,shift:'day'}}};const merged=mergeBackup(current,JSON.stringify(incoming));assert.equal(merged.days['2026-12-01'].s,2);assert.equal(merged.logs.length,1);assert.equal(mergeBackup(merged,JSON.stringify(incoming)).logs.length,1)});
test('import rejects conflicts and overlapping sessions',()=>{const log={id:'a',day:'2026-12-01',start:1000,end:2000};const current={...initial(),logs:[log]};assert.throws(()=>mergeBackup(current,JSON.stringify({...initial(),logs:[{...log,end:3000}]})));assert.throws(()=>mergeBackup(current,JSON.stringify({...initial(),logs:[{...log,id:'b',start:1500,end:2500}]})))});
test('import restores an active timer unless already completed',()=>{const active={day:'2026-12-01',start:1000};const raw=JSON.stringify({...initial(),active});assert.deepEqual(mergeBackup(initial(),raw).active,active);const completed={...initial(),logs:[{id:'a',...active,end:2000}]};assert.equal(mergeBackup(completed,raw).active,null)});

test('reject non-backup documents and malformed shift dates',()=>{assert.throws(()=>mergeBackup(initial(),'{}'));assert.throws(()=>mergeBackup(initial(),JSON.stringify({...initial(),days:{'2026-02-31':{s:1,shift:'day'}}})));assert.throws(()=>mergeBackup(initial(),JSON.stringify({...initial(),days:{'2026-12-01':{s:3,shift:'day'}}}))) });

test('backup merge retains absence overlays and existing local choice',()=>{const current={...initial(),absences:{'2026-12-01':'leave' as const}};const incoming={...initial(),absences:{'2026-12-01':'holiday','2026-12-25':'holiday'}};const merged=mergeBackup(current,JSON.stringify(incoming));assert.equal(merged.absences?.['2026-12-01'],'leave');assert.equal(merged.absences?.['2026-12-25'],'holiday')});

test('zotte shift round-trips via backup without replacing existing planning',()=>{const incoming={...initial(),weeks:{'2026-12-07':'zotte'},days:{'2026-12-07':{s:1,shift:'zotte'}}};const merged=mergeBackup(initial(),JSON.stringify(incoming));assert.equal(merged.weeks['2026-12-07'],'zotte');assert.equal(merged.days['2026-12-07'].shift,'zotte')});

test('backup merge retains local early-end choices, including explicit reset, and notification settings',()=>{const current={...initial(),endOverrides:{'2026-12-01':null},notificationPrefs:{leads:[30],session:true,budget:false,shiftLead:15}};const incoming={...initial(),endOverrides:{'2026-12-01':'14:00','2026-12-02':'15:00'},notificationPrefs:{leads:[90],session:false,budget:true,shiftLead:0}};const merged=mergeBackup(current,JSON.stringify(incoming));assert.equal(merged.endOverrides?.['2026-12-01'],null);assert.equal(merged.endOverrides?.['2026-12-02'],'15:00');assert.deepEqual(merged.notificationPrefs,current.notificationPrefs)});

test('backup merge restores missing start times and honors an explicit local reset',()=>{
 const current={...initial(),startOverrides:{'2026-12-01':null}};
 const incoming={...initial(),startOverrides:{'2026-12-01':'09:00','2026-12-02':'10:00'}};
 const merged=mergeBackup(current,JSON.stringify(incoming));
 assert.deepEqual(merged.startOverrides,{'2026-12-01':null,'2026-12-02':'10:00'});
});
