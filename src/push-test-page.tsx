import {useCallback,useEffect,useMemo,useState,type FormEvent} from 'react';
import {PUSH_CACHE,PUSH_SEEN} from './push-device';
import {browserPushDevice} from './web-push';

type Access='checking'|'locked'|'ready'|'unavailable';
type Mode='direct'|'scheduled';
type Trace={
 id?:string;mode?:Mode;dueAt?:number;expiresAt?:number;dispatchedAt?:number;
 providerStatus?:number;providerError?:'network'|'timeout';
 status:'idle'|'queued'|'sending'|'accepted'|'rejected'|'expired'|'cancelled'|'queue_error';
};
type Receipt='received'|'shown'|'display_error'|null;

class TestError extends Error {
 constructor(readonly status:number){super('Pushtest mislukt')}
}

async function request(body?:object,credential?:string){
 let response:Response;
 try{
  response=await fetch('/api/push-test',{
   method:body?'POST':'GET',cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(12_000),
   headers:{...(body?{'Content-Type':'application/json'}:{}),...(credential?{Authorization:'Bearer '+credential}:{})},
   body:body?JSON.stringify(body):undefined,
  });
 }catch{throw new TestError(0)}
 if(!response.ok)throw new TestError(response.status);
 return response.json();
}

function problem(error:unknown){
 const status=error instanceof TestError?error.status:0;
 if(status===0)return 'Geen antwoord van de testserver. Controleer je verbinding.';
 if(status===401)return 'Je sessie is verlopen. Ontgrendel de pagina opnieuw.';
 if(status===409)return 'Er staat al een test klaar. Wacht of annuleer die eerst.';
 if(status===410)return 'Je toestelregistratie is verlopen. Zet meldingen opnieuw aan bij Instellingen.';
 if(status===429)return 'Wacht 10 seconden tussen tests.';
 return 'De testserver kon dit verzoek niet verwerken (HTTP '+status+').';
}

function clock(value:number){
 return new Date(value).toLocaleTimeString('nl-BE',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
}

function providerMessage(trace:Trace){
 if(trace.providerError==='timeout')return 'De pushdienst antwoordde niet op tijd.';
 if(trace.providerError==='network')return 'De testserver kreeg geen verbinding met de pushdienst.';
 if(trace.providerStatus===404||trace.providerStatus===410)return 'Registratie geweigerd (HTTP '+trace.providerStatus+'). Zet meldingen opnieuw aan.';
 if(trace.providerStatus===429)return 'Tijdelijk begrensd door de pushdienst (HTTP 429).';
 if(trace.providerStatus!==undefined)return (trace.status==='accepted'?'Aanvaard':'Geweigerd')+' (HTTP '+trace.providerStatus+').';
 return 'Wacht op de verzending.';
}

const statusText={
 idle:'Nog geen test gestuurd.',
 queued:'In de wachtrij.',
 sending:'Wordt verstuurd.',
 accepted:'Aanvaard door de pushdienst.',
 rejected:'Verzending mislukt.',
 expired:'De test is verlopen.',
 cancelled:'Test geannuleerd.',
 queue_error:'Inplannen in de wachtrij is mislukt.',
} satisfies Record<Trace['status'],string>;

export default function PushTestPage(){
 const device=useMemo(browserPushDevice,[]);
 const [access,setAccess]=useState<Access>('checking');
 const [registered,setRegistered]=useState(false),[deviceNote,setDeviceNote]=useState('Toestel controleren…');
 const [syncError,setSyncError]=useState<number|'network'>();
 const [trace,setTrace]=useState<Trace>({status:'idle'});
 const [receipt,setReceipt]=useState<Receipt>(null);
 const [message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const [now,setNow]=useState(Date.now);
 const pending=trace.status==='queued'||trace.status==='sending';

 useEffect(()=>{
  let active=true;
  void request().then(()=>{if(active)setAccess('ready')}).catch(error=>{
   if(active)setAccess(error instanceof TestError&&error.status===401?'locked':'unavailable');
  });
  return ()=>{active=false};
 },[]);

 const applyTrace=useCallback(async (next:Trace)=>{
  setTrace(next);
  setNow(Date.now());
  const marker=next.id?await caches.open(PUSH_CACHE)
   .then(cache=>cache.match(PUSH_SEEN+next.id)).catch(()=>undefined):undefined;
  const status=marker?.headers.get('x-break-probe');
  setReceipt(status==='shown'||status==='received'||status==='display_error'?status:marker?'received':null);
 },[]);

 const refresh=useCallback(async()=>{
  const record=device.snapshot();
  setSyncError(record?.status==='active'?record.syncError:undefined);
  if(!('serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window&&'caches' in window)){
   setRegistered(false);
   setDeviceNote('Open break. via het icoon op je beginscherm om push op je iPhone te testen.');
   return;
  }
  if(Notification.permission!=='granted'||record?.status!=='active'){
   setRegistered(false);
   setDeviceNote(Notification.permission==='denied'?'Meldingen zijn geweigerd op dit toestel.':'Zet pushmeldingen aan bij Instellingen.');
   return;
  }
  try{
   const registration=await navigator.serviceWorker.getRegistration();
   const subscription=await registration?.pushManager.getSubscription();
   if(!registration?.active||!subscription||subscription.endpoint!==record.endpoint){
    setRegistered(false);
    setDeviceNote('Geen actieve toestelregistratie. Zet meldingen opnieuw aan bij Instellingen.');
    return;
   }
   const next=await request({action:'status'},record.credential);
   setRegistered(true);
   setDeviceNote('Dit toestel is geregistreerd.');
   await applyTrace(next);
  }catch(error){
   const code=error instanceof TestError?error.status:0;
   if(code===401)setAccess('locked');
   if(code===410)setRegistered(false);
   setDeviceNote(problem(error));
  }
 },[applyTrace,device]);

 useEffect(()=>{
  if(access!=='ready')return;
  const visible=()=>{if(!document.hidden)void refresh()};
  visible();
  window.addEventListener('pageshow',visible);
  document.addEventListener('visibilitychange',visible);
  return ()=>{
   window.removeEventListener('pageshow',visible);
   document.removeEventListener('visibilitychange',visible);
  };
 },[access,refresh]);

 const follow=pending||(trace.status==='accepted'&&!receipt&&(trace.expiresAt??0)>now);
 useEffect(()=>{
  if(access!=='ready'||!follow||busy)return;
  const interval=window.setInterval(()=>{if(!document.hidden)void refresh()},1500);
  return ()=>window.clearInterval(interval);
 },[access,busy,follow,refresh]);

 async function login(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  const code=new FormData(event.currentTarget).get('code');
  setBusy(true);setMessage('');
  try{
   await request({action:'login',code:typeof code==='string'?code.trim():''});
   setAccess('ready');
  }catch(error){
   setMessage(error instanceof TestError&&error.status===401?'De toegangscode klopt niet.':problem(error));
  }finally{setBusy(false)}
 }

 async function run(action:'start'|'cancel',mode?:Mode){
  if(busy||!registered)return;
  setBusy(true);setMessage('');
  try{
   const record=device.snapshot();
   if(record?.status!=='active')throw new TestError(410);
   if(action==='cancel')await applyTrace(await request({action},record.credential));
   else{
    const id=crypto.randomUUID();
    let credential:string;
    try{credential=await device.allowProbe(id)}
    catch{setMessage('De browser kon de test niet klaarzetten voor de service worker.');return}
    await applyTrace(await request({action,mode,id},credential));
   }
  }catch(error){
   setMessage(problem(error));
   if(error instanceof TestError&&error.status===401)setAccess('locked');
   if(error instanceof TestError&&error.status===410)setRegistered(false);
  }finally{setBusy(false)}
 }

 async function logout(){
  setBusy(true);setMessage('');
  try{
   await request({action:'logout'});
   setAccess('locked');setTrace({status:'idle'});setReceipt(null);setRegistered(false);
  }catch(error){setMessage(problem(error))}
  finally{setBusy(false)}
 }

 return <main className="push-test-page">
  <header><h1>Pushtest</h1><a href="/">Terug naar break.</a></header>
  {access==='checking'&&<p role="status">Toegang controleren…</p>}
  {access==='unavailable'&&<p role="status">De pushtest is hier niet beschikbaar.</p>}
  {access==='locked'&&<form onSubmit={login} className="push-test-login">
   <label htmlFor="push-test-code">Privétoegangscode</label>
   <input autoComplete="current-password" id="push-test-code" name="code" type="password" maxLength={128} required/>
   <button type="submit" className="smallbtn" disabled={busy}>Ontgrendelen</button>
  </form>}
  {access==='ready'&&<>
   <p role="status">{deviceNote}</p>
   {syncError!==undefined&&<p className="muted">Laatste fout bij gewone meldingen {syncError==='network'?'· geen verbinding met de server':'· HTTP '+syncError}.</p>}
   <div className="push-test-actions">
    <button className="smallbtn" disabled={busy||!registered||pending} onClick={()=>void run('start','direct')}>Stuur nu</button>
    <button className="smallbtn" disabled={busy||!registered||pending} onClick={()=>void run('start','scheduled')}>Stuur over 1 minuut</button>
   </div>
   <p className="muted">Bij de geplande test kun je je iPhone meteen vergrendelen. Bekijk hier het resultaat als je terugkomt.</p>
   <section aria-label="Testresultaat" className="push-test-result">
    <h2>{trace.mode==='direct'?'Directe test':trace.mode==='scheduled'?'Geplande test':'Laatste test'}</h2>
    <p role="status">{statusText[trace.status]}</p>
    {trace.id&&<dl>
     {trace.mode==='scheduled'&&trace.dueAt!==undefined&&<><dt>Gepland om</dt><dd>{clock(trace.dueAt)}</dd></>}
     {trace.dispatchedAt!==undefined&&<><dt>Verzending gestart</dt><dd>{clock(trace.dispatchedAt)}</dd></>}
     <dt>Pushdienst</dt><dd>{trace.dispatchedAt===undefined?'Nog niet aangeroepen.':providerMessage(trace)}</dd>
     <dt>Service worker</dt><dd>{receipt==='shown'?'Melding getoond.':receipt==='display_error'?'Melding ontvangen, maar tonen mislukte.':receipt==='received'?'Push ontvangen. Weergave onbevestigd.':trace.status==='accepted'?'Ontvangst nog onbevestigd.':'Wacht op verzending.'}</dd>
    </dl>}
    {trace.status==='queued'&&<button className="smallbtn" disabled={busy||!registered} onClick={()=>void run('cancel')}>Test annuleren</button>}
   </section>
   <button className="smallbtn" disabled={busy} onClick={()=>void logout()}>Pagina vergrendelen</button>
  </>}
  {message&&<p role="alert">{message}</p>}
 </main>;
}
