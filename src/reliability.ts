import {KEY,parseState,type State} from './model';
export const BACKUP_KEY=KEY+'-previous';
type StorageLike=Pick<Storage,'getItem'|'setItem'>;
export function persistChange(storage:StorageLike,fn:(s:State)=>State):State {
 const raw=storage.getItem(KEY),current=parseState(raw),next=fn(current);
 if(next===current)return current;
 const serialized=JSON.stringify(next);parseState(serialized);
 if(raw!==null){try{storage.setItem(BACKUP_KEY,raw)}catch{/* primary save still attempted */}}
 storage.setItem(KEY,serialized);return next;
}
export async function showAlert(message:string,title='break.',tag='break-alert'):Promise<boolean>{
 try{if(!('Notification' in window)||Notification.permission!=='granted')return false;
 const reg='serviceWorker' in navigator?await navigator.serviceWorker.getRegistration():undefined;
 if(reg?.active)await reg.showNotification(title,{body:message,tag});
 else new Notification(title,{body:message,tag});
 return true;
 }catch{return false;}
}
export async function prepareOffline(onStatus:(s:string)=>void,onUpdate:(r:ServiceWorkerRegistration)=>void){
 if(!('serviceWorker' in navigator)){onStatus('Offline installatie niet ondersteund');return;}
 try{
 const r=await navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'});
 const ready=()=>{if(navigator.serviceWorker.controller)onStatus('Offline beschikbaar');};
 const inspect=()=>{if(r.waiting&&navigator.serviceWorker.controller)onUpdate(r);};
 const watch=()=>{const w=r.installing;w?.addEventListener('statechange',()=>{inspect();ready();if(w.state==='redundant'&&!navigator.serviceWorker.controller)onStatus('Offline installatie mislukt');});};
 r.addEventListener('updatefound',watch);watch();
 navigator.serviceWorker.addEventListener('controllerchange',ready);
 inspect();ready();
 if(!navigator.serviceWorker.controller){onStatus('Offline voorbereiden…');void navigator.serviceWorker.ready.then(ready);}
 }catch{onStatus('Offline installatie niet beschikbaar');}
}

/** Merge missing records only; conflicts are rejected before any write. */
export function mergeBackup(current:State,raw:string):State {
 const parsed=JSON.parse(raw);
 if(!parsed||typeof parsed!=='object'||!Array.isArray(parsed.logs)||!Array.isArray(parsed.alerts)||!parsed.days||!parsed.weeks||!('active' in parsed))throw Error('Geen geldige break.-backup.');
 const incoming=parseState(raw);
 const dateValid=(k:string)=>/^\d{4}-\d{2}-\d{2}$/.test(k)&&Number.isFinite(Date.parse(k+'T12:00:00'))&&new Date(k+'T12:00:00Z').toISOString().slice(0,10)===k;
 const shiftValid=(v:unknown)=>v==='day'||v==='early'||v==='late'||v==='zotte';
 if(incoming.logs.some(x=>!dateValid(x.day)||x.end>Date.now())||(incoming.active&&(!dateValid(incoming.active.day)||incoming.active.start>Date.now()))||Object.entries(incoming.days).some(([k,v])=>!dateValid(k)||!v||![1,2].includes(v.s)||!shiftValid(v.shift)||(v.zotteOnly!==undefined&&typeof v.zotteOnly!=='boolean'))||Object.entries(incoming.weeks).some(([k,v])=>!dateValid(k)||!shiftValid(v))||incoming.alerts.some(x=>typeof x!=='string'))throw Error('Ongeldige datums, shiften of tijden in backup.');
 const logs=[...current.logs];
 for(const item of incoming.logs){
  const same=logs.find(x=>x.id===item.id);
  if(same&&(same.start!==item.start||same.end!==item.end||same.day!==item.day))throw Error('Conflicterende pauzeregistratie. Geen gegevens gewijzigd.');
  if(same||logs.some(x=>x.start===item.start&&x.end===item.end&&x.day===item.day))continue;
  if(logs.some(x=>item.start<x.end&&item.end>x.start))throw Error('Overlappende pauzes. Geen gegevens gewijzigd.');
  logs.push(item);
 }
 const open=[current.active,incoming.active].filter((a):a is NonNullable<State['active']>=>a!==null).filter(a=>!logs.some(x=>x.start===a.start&&x.day===a.day));
 if(open.length>1&&(open[0].start!==open[1].start||open[0].day!==open[1].day))throw Error('Twee verschillende actieve timers. Stop ze eerst in hun eigen app.');
 const active=open[0]??null;
 if(active&&logs.some(x=>x.end>active.start))throw Error('Actieve timer overlapt historiek. Geen gegevens gewijzigd.');
 const alerts=active?(current.active?.start===active.start?current.alerts:incoming.alerts):[];
 return {...incoming,...current,logs,active,alerts,days:{...incoming.days,...current.days},weeks:{...incoming.weeks,...current.weeks},...(incoming.absences||current.absences?{absences:{...incoming.absences,...current.absences}}:{}),...(incoming.startOverrides||current.startOverrides?{startOverrides:{...incoming.startOverrides,...current.startOverrides}}:{}),...(incoming.endOverrides||current.endOverrides?{endOverrides:{...incoming.endOverrides,...current.endOverrides}}:{}),...(incoming.lunches||current.lunches?{lunches:{...incoming.lunches,...current.lunches}}:{}),...(incoming.zotteFreeDays||current.zotteFreeDays?{zotteFreeDays:{...incoming.zotteFreeDays,...current.zotteFreeDays}}:{})};
}
