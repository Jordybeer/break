import {useCallback,useEffect,useMemo,useState,type FormEvent} from 'react';
import {PUSH_CACHE,PUSH_SEEN} from './push-device';
import {browserPushDevice} from './web-push';
import {PushApiError as TestError,pushApiError,pushErrorReport,readPushErrors,recordPushError,type DiagnosticStep} from './push-diagnostics';

type Access='checking'|'locked'|'ready'|'unavailable';
type Mode='direct'|'scheduled';
type Trace={
 id?:string;mode?:Mode;startedAt?:number;dueAt?:number;expiresAt?:number;dispatchedAt?:number;
 providerStatus?:number;providerError?:'network'|'timeout';
 status:'idle'|'queued'|'sending'|'accepted'|'rejected'|'expired'|'cancelled'|'queue_error';
};
type Receipt='received'|'shown'|'display_error'|'opened'|null;
const SEEN_PROBE_KEY='break-test-seen-probe';
const delayLabel=(minutes:number)=>minutes===1?'1 minuut':minutes===60?'1 uur':minutes+' minuten';

function recentErrors(){
 try{return readPushErrors(localStorage)}catch{return []}
}

async function request(body?:object,credential?:string){
 let response:Response;
 try{
  response=await fetch('/api/push-test',{
   method:body?'POST':'GET',cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(12_000),
   headers:{...(body?{'Content-Type':'application/json'}:{}),...(credential?{Authorization:'Bearer '+credential}:{})},
   body:body?JSON.stringify(body):undefined,
  });
 }catch{throw new TestError(0,'network')}
 if(!response.ok)throw await pushApiError(response);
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
 const [delays,setDelays]=useState<number[]>([1]),[delayMinutes,setDelayMinutes]=useState(1);
 const [seenId,setSeenId]=useState<string|null>(()=>{try{return localStorage.getItem(SEEN_PROBE_KEY)}catch{return null}});
 const [registered,setRegistered]=useState(false),[deviceNote,setDeviceNote]=useState('Toestel controleren…');
 const [syncError,setSyncError]=useState<number|'network'>();
 const [trace,setTrace]=useState<Trace>({status:'idle'});
 const [receipt,setReceipt]=useState<Receipt>(null);
 const [message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const [now,setNow]=useState(Date.now);
 const [errors,setErrors]=useState(recentErrors),[copyMessage,setCopyMessage]=useState('');
 const permission=typeof Notification==='undefined'?'unavailable':Notification.permission;
 const remember=useCallback((step:DiagnosticStep,error:unknown,time=Date.now())=>{
  try{setErrors(recordPushError(localStorage,step,error,time))}catch{}
 },[]);
 const pending=trace.status==='queued'||trace.status==='sending';
 const testDelay=trace.mode==='scheduled'&&trace.dueAt!==undefined&&trace.startedAt!==undefined
  ?delayLabel((trace.dueAt-trace.startedAt)/60_000):null;

 useEffect(()=>{
  let active=true;
  void request().then(result=>{
   if(!active)return;
   if(Array.isArray(result.delays))setDelays(result.delays);
   setAccess('ready');
  }).catch(error=>{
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
  if(next.status==='rejected'){
   const code=next.providerError==='timeout'?'provider_timeout':next.providerError==='network'?'provider_network':'provider_rejected';
   remember('probe_delivery',new TestError(0,code,next.providerStatus),next.dispatchedAt??next.dueAt);
  }else if(next.status==='queue_error')remember('probe_scheduled',new TestError(0,'queue_publish'),next.startedAt);
  else if(next.status==='expired')remember('probe_delivery',new TestError(0,'expired'),next.expiresAt);
  if(status==='display_error')remember('probe_worker',new TestError(0,'display_error'),next.dispatchedAt);
  setReceipt(status==='shown'||status==='received'||status==='display_error'||status==='opened'?status:marker?'received':null);
 },[remember]);

 const refresh=useCallback(async()=>{
  setNow(Date.now());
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
   if(code!==401)remember('probe_status',error);
   setDeviceNote(problem(error));
  }
 },[applyTrace,device,remember]);

 useEffect(()=>{
  if(access!=='ready')return;
  const visible=()=>{if(!document.hidden)void refresh()};
  visible();
  const opened=(event:MessageEvent)=>{if(event.data==='BREAK_PUSH_PROBE_OPENED')visible()};
  window.addEventListener('pageshow',visible);
  document.addEventListener('visibilitychange',visible);
  navigator.serviceWorker?.addEventListener('message',opened);
  return ()=>{
   window.removeEventListener('pageshow',visible);
   document.removeEventListener('visibilitychange',visible);
   navigator.serviceWorker?.removeEventListener('message',opened);
  };
 },[access,refresh]);

 const follow=pending||(trace.status==='accepted'&&!receipt&&(trace.expiresAt??0)>now);
 useEffect(()=>{
  if(access!=='ready'||!follow||busy)return;
  const wait=trace.status==='queued'?Math.max(1500,(trace.dueAt??now)-now-5000):1500;
  const timeout=window.setTimeout(()=>{if(!document.hidden)void refresh()},wait);
  return ()=>window.clearTimeout(timeout);
 },[access,busy,follow,now,refresh,trace.dueAt,trace.status]);

 async function login(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  const code=new FormData(event.currentTarget).get('code');
  setBusy(true);setMessage('');
  try{
   const result=await request({action:'login',code:typeof code==='string'?code.trim():''});
   if(Array.isArray(result.delays))setDelays(result.delays);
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
    const delay=mode==='scheduled'?delayMinutes:0;
    try{credential=await device.allowProbe(id,delay)}
    catch{remember('probe_worker',new TestError(0,'worker_permit'));setMessage('De browser kon de test niet klaarzetten voor de service worker.');return}
    await applyTrace(await request({action,mode,id,...(delay&&{delayMinutes:delay})},credential));
   }
  }catch(error){
   remember(action==='cancel'?'probe_cancel':mode==='scheduled'?'probe_scheduled':'probe_direct',error);
   setMessage(problem(error));
   if(error instanceof TestError&&error.status===401)setAccess('locked');
   if(error instanceof TestError&&error.status===410)setRegistered(false);
  }finally{setBusy(false)}
 }

 async function copyErrors(){
  const latest=recentErrors();
  setErrors(latest);
  try{
   await navigator.clipboard.writeText(pushErrorReport(latest,permission,syncError));
   setCopyMessage('Foutenlog gekopieerd.');
  }catch{setCopyMessage('Kopiëren lukt hier niet. Je kunt de tekst hieronder selecteren.')}
 }

 function confirmSeen(){
  if(!trace.id)return;
  setSeenId(trace.id);
  try{localStorage.setItem(SEEN_PROBE_KEY,trace.id)}catch{}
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
    <div className="push-test-delay">
     <label htmlFor="push-test-delay">Wachttijd</label>
     <select id="push-test-delay" disabled={busy||!registered||pending} value={delayMinutes} onChange={event=>setDelayMinutes(Number(event.target.value))}>
      {delays.map(minutes=><option key={minutes} value={minutes}>{delayLabel(minutes)}</option>)}
     </select>
    </div>
    <button className="smallbtn" disabled={busy||!registered||pending} onClick={()=>void run('start','scheduled')}>Stuur over {delayLabel(delayMinutes)}</button>
   </div>
   <p className="muted">Zodra de test in de wachtrij staat, mag je de app sluiten of je iPhone vergrendelen.</p>
   <section aria-label="Testresultaat" className="push-test-result">
    <h2>{trace.mode==='direct'?'Directe test':trace.mode==='scheduled'?(testDelay?'Geplande test · '+testDelay:'Geplande test'):'Laatste test'}</h2>
    <p role="status">{statusText[trace.status]}</p>
    {trace.id&&<dl>
     {trace.mode==='scheduled'&&trace.dueAt!==undefined&&<><dt>Gepland om</dt><dd>{clock(trace.dueAt)}</dd></>}
     {trace.dispatchedAt!==undefined&&<><dt>Verzending gestart</dt><dd>{clock(trace.dispatchedAt)}</dd></>}
     <dt>Pushdienst</dt><dd>{trace.dispatchedAt===undefined?'Nog niet aangeroepen.':providerMessage(trace)}</dd>
     <dt>Service worker</dt><dd>{receipt==='opened'?'Melding geopend.':receipt==='shown'?'Melding getoond.':receipt==='display_error'?'Melding ontvangen, maar tonen mislukte.':receipt==='received'?'Push ontvangen. Weergave onbevestigd.':trace.status==='accepted'?'Ontvangst nog onbevestigd.':'Wacht op verzending.'}</dd>
    </dl>}
    {trace.status==='accepted'&&receipt!=='opened'&&(seenId===trace.id
     ?<p role="status">Gezien · zelf bevestigd.</p>
     :<button className="smallbtn" type="button" onClick={confirmSeen}>Ik heb de melding gezien</button>)}
    {trace.status==='queued'&&<button className="smallbtn" disabled={busy||!registered} onClick={()=>void run('cancel')}>Test annuleren</button>}
   </section>
   <details className="push-test-result push-error-log" onToggle={()=>setErrors(recentErrors())}>
    <summary>Foutenlog</summary>
    <button className="smallbtn" type="button" onClick={()=>void copyErrors()}>Kopieer foutenlog</button>
    <textarea aria-label="Foutenlogtekst" rows={6} readOnly value={pushErrorReport(errors,permission,syncError)}/>
    {copyMessage&&<p role="status">{copyMessage}</p>}
   </details>
   <button className="smallbtn" disabled={busy} onClick={()=>void logout()}>Pagina vergrendelen</button>
  </>}
  {message&&<p role="alert">{message}</p>}
 </main>;
}
