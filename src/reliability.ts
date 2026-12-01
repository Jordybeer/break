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
export async function showAlert(message:string):Promise<boolean>{
 try{if(!('Notification' in window)||Notification.permission!=='granted')return false;
 const reg='serviceWorker' in navigator?await navigator.serviceWorker.getRegistration():undefined;
 if(reg?.active)await reg.showNotification('break.',{body:message,tag:'break-alert'});
 else new Notification('break.',{body:message,tag:'break-alert'});
 return true;
 }catch{return false;}
}
export async function prepareOffline(onStatus:(s:string)=>void,onUpdate:(r:ServiceWorkerRegistration)=>void){
 if(!('serviceWorker' in navigator)){onStatus('Offline installatie niet ondersteund');return;}
 try{
 const r=await navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'});
 const ready=()=>{if(navigator.serviceWorker.controller)onStatus('Offline beschikbaar');};
 const inspect=()=>{if(r.waiting&&navigator.serviceWorker.controller)onUpdate(r);};
 r.addEventListener('updatefound',()=>{const w=r.installing;w?.addEventListener('statechange',()=>{inspect();ready();if(w.state==='redundant'&&!navigator.serviceWorker.controller)onStatus('Offline installatie mislukt');});});
 navigator.serviceWorker.addEventListener('controllerchange',ready);
 inspect();ready();
 if(!navigator.serviceWorker.controller){onStatus('Offline voorbereiden…');void navigator.serviceWorker.ready.then(ready);}
 }catch{onStatus('Offline installatie niet beschikbaar');}
}
