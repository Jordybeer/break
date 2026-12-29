import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {initial,KEY,parseState,type State} from './model';
import {
 PUSH_ALLOWLIST,PUSH_CACHE,PUSH_DEVICE_KEY,PushApiError,PushDevice,pushRequest,type PushPermits,
} from './push-device';

type Availability='checking'|'disabled'|'unavailable'|'unsupported'|'home-screen'|'worker'|'ready';
type Options={manager:PushManager;key:ArrayBuffer};
type Feedback='off'|'ready'|'pending'|'invalid';

let fallbackLock:Promise<unknown>=Promise.resolve();
async function lock<T>(operation:()=>Promise<T>):Promise<T>{
 if(navigator.locks)return navigator.locks.request(PUSH_DEVICE_KEY,operation);
 const next=fallbackLock.then(operation,operation);
 fallbackLock=next;
 return next;
}

async function workerSupportsPush(worker:ServiceWorker){
 return new Promise<boolean>(resolve=>{
  const channel=new MessageChannel();
  function finish(value:boolean){clearTimeout(timeout);channel.port1.close();resolve(value)}
  const timeout=window.setTimeout(()=>finish(false),1200);
  channel.port1.onmessage=event=>finish(event.data==='BREAK_PUSH_READY');
  try{worker.postMessage('BREAK_PUSH_CHECK',[channel.port2])}catch{finish(false)}
 });
}

export function browserPushDevice(){
  return new PushDevice({
   storage:{getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value)},
   request:pushRequest,lock,now:Date.now,randomId:()=>crypto.randomUUID(),
   subscription:async()=>await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()??null,
   permit:async (jobs:PushPermits)=>{
    const json=JSON.stringify(jobs);
    const cache=await caches.open(PUSH_CACHE);
    const current=await cache.match(PUSH_ALLOWLIST);
    if(!current||await current.text()!==json)
     await cache.put(PUSH_ALLOWLIST,new Response(json,{headers:{'Content-Type':'application/json'}}));
   },
  });
}

export function needsPushHomeScreen(nav:{userAgent:string;standalone?:boolean},displayStandalone:boolean){
 const appleMobile=typeof nav.standalone==='boolean'||/iPhone|iPad|iPod/.test(nav.userAgent);
 return appleMobile&&nav.standalone!==true&&!displayStandalone;
}

export function useWebPush(state:State, now:number){
 const supported='serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window&&'caches' in window;
 const needsHomeScreen=needsPushHomeScreen(navigator,window.matchMedia('(display-mode: standalone)').matches);
 const permissionDenied=supported&&Notification.permission==='denied';
 const device=useMemo(browserPushDevice,[]);
 const [record,setRecord]=useState(device.snapshot()),[availability,setAvailability]=useState<Availability>('checking');
 const [options,setOptions]=useState<Options|null>(null),[feedback,setFeedback]=useState<Feedback>('off');
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [reconnecting,setReconnecting]=useState(false),[availabilityCheck,setAvailabilityCheck]=useState(0);
 const latest=useRef(state);
 latest.current=state;
 const actualState=useCallback(()=>{
  try{
   const raw=localStorage.getItem(KEY);
   return raw===null?latest.current:parseState(raw);
  }catch{return initial()}
 },[]);

 const refresh=useCallback(async(force=false,check=false)=>{
  if(!supported||needsHomeScreen)return;
  try{
   const result=await device.reconcile(actualState,{force,check,canSync:availability==='ready'});
   setFeedback(old=>result==='off'&&old==='invalid'?old:result);
  }catch{setFeedback('pending')}
  setRecord(device.snapshot());
 },[actualState,availability,device,needsHomeScreen,supported]);

 useEffect(()=>{
  if(needsHomeScreen){setAvailability('home-screen');return}
  if(!supported){setAvailability('unsupported');return}
  let disposed=false,request=0;
  const set=(value:Availability,next:Options|null=null)=>{
   if(!disposed){setOptions(next);setAvailability(value)}
  };
  const inspect=async()=>{
   const current=++request;
   try{
    const response=await fetch('/api/push',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(5_000)});
    if(!response.ok)throw new Error();
    const config=await response.json();
    if(current!==request||disposed)return;
    if(config?.enabled===false){set('disabled');return}
    if(config?.enabled!==true||typeof config.publicKey!=='string'){set('unavailable');return}
    const key=Uint8Array.from(atob(config.publicKey.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
    if(key.length!==65||key[0]!==4){set('unavailable');return}
    const registration=await navigator.serviceWorker.getRegistration();
    const active=registration?.active;
    const ready=active&&await workerSupportsPush(active);
    if(current!==request||disposed)return;
    if(!registration||!ready){set('worker');return}
    if(!registration.pushManager){set('unsupported');return}
    set('ready',{manager:registration.pushManager,key:key.buffer});
   }catch{if(current===request)set('unavailable')}
  };
  const visible=()=>{if(!document.hidden)void inspect()};
  void inspect();
  navigator.serviceWorker.addEventListener('controllerchange',inspect);
  window.addEventListener('online',inspect);
  window.addEventListener('pageshow',inspect);
  document.addEventListener('visibilitychange',visible);
  return ()=>{
   disposed=true;
   navigator.serviceWorker.removeEventListener('controllerchange',inspect);
   window.removeEventListener('online',inspect);
   window.removeEventListener('pageshow',inspect);
   document.removeEventListener('visibilitychange',visible);
  };
 },[availabilityCheck,needsHomeScreen,supported]);

 const tick=Math.floor(now/10_000);
 useEffect(()=>{void refresh()},[refresh,state,tick]);
 useEffect(()=>{
  const check=()=>{if(!document.hidden)void refresh(true,availability==='ready')};
  const storage=(event:StorageEvent)=>{
   if(event.key===PUSH_DEVICE_KEY||event.key===null){
    setRecord(device.snapshot());
    void refresh();
   }
  };
  check();
  window.addEventListener('online',check);
  window.addEventListener('storage',storage);
  document.addEventListener('visibilitychange',check);
  return ()=>{
   window.removeEventListener('online',check);
   window.removeEventListener('storage',storage);
   document.removeEventListener('visibilitychange',check);
  };
 },[availability,device,options,refresh]);

 async function enable(){
  if(!options||permissionDenied||busy)return;
  setBusy(true);setMessage('');
  try{
   // Start the browser permission/subscription prompt directly in the click handler.
   const subscription=options.manager.subscribe({userVisibleOnly:true,applicationServerKey:options.key});
   await device.enable(subscription);
   setReconnecting(false);
   setRecord(device.snapshot());
   await refresh(true,true);
  }catch{
   if(Notification.permission!=='denied')setMessage('Meldingen aanzetten lukt nu niet. Probeer het opnieuw.');
  }finally{setBusy(false)}
 }

 async function disable(reconnect=false){
  if(busy)return;
  setBusy(true);setMessage('');setReconnecting(reconnect);
  try{await device.disable()}
  catch{
   setReconnecting(false);
   setMessage(reconnect?'Herkoppelen lukt nu niet. Probeer opnieuw.':'Uitschakelen lukt nu niet. Probeer opnieuw.');
  }
  finally{setRecord(device.snapshot());setBusy(false)}
 }

 function checkAvailability(){
  if(busy)return;
  setOptions(null);
  setAvailability('checking');
  setAvailabilityCheck(value=>value+1);
 }

 async function retry(){
  if(!options||permissionDenied||busy)return;
  setBusy(true);setMessage('');
  try{await refresh(true,true)}
  finally{setBusy(false)}
 }

 async function test(){
  if(busy)return;
  setBusy(true);setMessage('');
  try{
   await device.test();
   setMessage('Testmelding aangeboden. Kijk bij je meldingen.');
  }catch(error){
   if(error instanceof PushApiError&&error.status===410)setFeedback('invalid');
   setMessage(error instanceof PushApiError&&error.status===429
    ?'Wacht even en probeer opnieuw.'
    :error instanceof PushApiError&&error.providerStatus===429
      ?'De pushdienst vraagt om even te wachten.'
      :'De testmelding is niet verstuurd. Probeer opnieuw.');
  }finally{setRecord(device.snapshot());setBusy(false)}
 }

 return {
  replacesLocal:record!==null,enabled:record?.status==='active',removing:record?.status==='remove',
  availability,feedback,permissionDenied,busy,message,reconnecting,
  enable,disable:()=>disable(),reconnect:()=>disable(true),checkAvailability,test,retry,
 };
}

export function WebPushSettings({push}:{push:ReturnType<typeof useWebPush>}){
 if(push.availability==='home-screen')return <p className="muted notification-install">
  Voor meldingen op iPhone of iPad kies je in Safari <strong>Deel → Zet op beginscherm</strong>. Zet ‘Open als webapp’ aan als je die optie ziet. Open break. via het icoon en zet ze aan bij Instellingen → Meldingen.
 </p>;
 const ready=push.availability==='ready'&&!push.permissionDenied;
 const reconnect=push.reconnecting||push.feedback==='invalid';
 const canRecheck=!push.permissionDenied&&['disabled','unavailable','worker'].includes(push.availability);
 const title=push.removing?(push.reconnecting?'Meldingen worden losgekoppeld':'Meldingen worden uitgeschakeld')
  :push.permissionDenied?'Meldingen zijn geweigerd'
  :push.enabled?'Pushmeldingen staan aan'
  :ready?'Pushmeldingen staan uit':'Pushmeldingen';
 const availabilityNote={
  checking:'Even kijken of meldingen beschikbaar zijn.',
  disabled:'Pushmeldingen zijn nog niet ingesteld voor dit adres.',
  unavailable:'Meldingen controleren lukt nu niet.',
  unsupported:'Pushmeldingen zijn niet beschikbaar in deze app of browser.',
  worker:'Open break. opnieuw of werk de app bij.',
  ready:'',
 }[push.availability];
 const note=push.removing?'We ronden dit af zodra je weer verbinding hebt.'
  :push.permissionDenied?'Sta meldingen voor break. toe in de meldingsinstellingen van je toestel of browser.'
  :!ready?availabilityNote
  :push.enabled?'Meldingen kunnen ook komen als break. dicht is. Je toestel bepaalt wanneer je ze ziet.'
  :push.reconnecting?'Koppel dit toestel opnieuw om weer meldingen te krijgen.'
  :push.feedback==='invalid'?'De toestelregistratie is verlopen. Koppel dit toestel opnieuw.'
  :'Zet pushmeldingen aan op dit toestel. Alleen je toestelregistratie en geplande meldingen worden verstuurd.';
 return <div className="notification-delivery">
  <strong>{title}</strong>
  <p className="muted">{note}</p>
  {canRecheck&&<button type="button" className="smallbtn" disabled={push.busy} onClick={push.checkAvailability}>Controleer opnieuw</button>}
  {push.enabled&&ready&&push.feedback==='pending'&&<>
   <p className="muted" role="status">Meldingen worden opnieuw ingepland zodra dat lukt.</p>
   <button type="button" className="smallbtn" disabled={push.busy} onClick={push.retry}>Opnieuw proberen</button>
  </>}
  {push.enabled&&<div className="row" style={{flexWrap:'wrap'}}>
   <button type="button" className="smallbtn" onClick={push.test} disabled={push.busy||!ready}>Testmelding sturen</button>
   {ready&&<button type="button" className="smallbtn" onClick={push.reconnect} disabled={push.busy}>Herkoppelen</button>}
   <button type="button" className="smallbtn" onClick={push.disable} disabled={push.busy}>Uitschakelen</button>
  </div>}
  {!push.enabled&&!push.removing&&ready&&<button type="button" className="smallbtn" onClick={push.enable} disabled={push.busy}>
   {reconnect?'Meldingen opnieuw koppelen':'Meldingen aanzetten'}
  </button>}
  {globalThis.location?.hostname==='polish.jordy.beer'&&<p><a href="/?pushtest">Pushtest</a></p>}
  {push.message&&<p className="muted settings-feedback" role="status">{push.message}</p>}
 </div>;
}
