const KEY='break-push-errors-v1';
const MAX_ENTRIES=20;
const STEPS={
 sync:'Gewone meldingen inplannen',
 settings_test:'Test vanuit Instellingen',
 probe_status:'Teststatus opvragen',
 probe_direct:'Directe pushtest',
 probe_scheduled:'Pushtest plannen',
 probe_cancel:'Pushtest annuleren',
 probe_delivery:'Testmelding afleveren',
 probe_worker:'Service worker',
};
const codes=new Set([
 'unknown','network','locked','unauthorized','unregistered','try_later','try_again','test_pending',
 'invalid_origin','invalid_request','invalid_action','invalid_delay','invalid_test','invalid_id','invalid_schedule',
 'push_unavailable','registration_read','registration_write','registration_delete','registration_version','queue_publish',
 'provider_rejected','provider_network','provider_timeout','worker_permit','display_error','expired',
]);
type Storage=Pick<typeof localStorage,'getItem'|'setItem'>;
export type DiagnosticStep=keyof typeof STEPS;
type Entry={time:number;step:DiagnosticStep;code:string;status?:number;providerStatus?:number};
const safeStatus=(value:unknown)=>typeof value==='number'&&Number.isInteger(value)&&value>=100&&value<=599?value:undefined;
const safeCode=(value:unknown)=>typeof value==='string'&&codes.has(value)?value:'unknown';

export class PushApiError extends Error {
 constructor(readonly status:number,readonly code='unknown',readonly providerStatus?:number){super('Web Push-verzoek mislukt.')}
}

export async function pushApiError(response:Response){
 const body=await response.json().catch(()=>null);
 return new PushApiError(response.status,safeCode(body?.error),safeStatus(body?.providerStatus));
}

export function readPushErrors(storage:Storage):Entry[]{
 try{
  const raw=JSON.parse(storage.getItem(KEY)??'[]');
  if(!Array.isArray(raw))return [];
  return raw.slice(-MAX_ENTRIES).flatMap(entry=>{
   if(!entry||!Object.hasOwn(STEPS,entry.step)||!Number.isFinite(entry.time)||Math.abs(entry.time)>8.64e15)return [];
   return [{time:entry.time,step:entry.step,code:safeCode(entry.code),status:safeStatus(entry.status),providerStatus:safeStatus(entry.providerStatus)}];
  });
 }catch{return []}
}

export function recordPushError(storage:Storage,step:DiagnosticStep,error:unknown,time=Date.now()){
 const entries=readPushErrors(storage);
 time=Number.isFinite(time)&&Math.abs(time)<=8.64e15?time:Date.now();
 const entry:Entry=error instanceof PushApiError
  ?{time,step,code:safeCode(error.code),status:safeStatus(error.status),providerStatus:safeStatus(error.providerStatus)}
  :{time,step,code:'network'};
 const last=entries.at(-1);
 if(last?.step===entry.step&&last.code===entry.code&&last.status===entry.status&&last.providerStatus===entry.providerStatus)
  entries[entries.length-1]=entry;
 else entries.push(entry);
 const next=entries.slice(-MAX_ENTRIES);
 try{storage.setItem(KEY,JSON.stringify(next))}catch{}
 return next;
}

export function pushErrorReport(entries:Entry[],permission:NotificationPermission|'unavailable',legacySync?:number|'network'){
 const permissionLabel={granted:'toegestaan',denied:'geweigerd',default:'nog niet gevraagd',unavailable:'niet beschikbaar'}[permission];
 const lines=['break. · Foutenlog push','Meldingstoestemming: '+permissionLabel];
 const previousStatus=safeStatus(legacySync);
 if(!entries.some(entry=>entry.step==='sync')&&(legacySync==='network'||previousStatus!==undefined))
  lines.push('Gewone meldingen inplannen · '+(legacySync==='network'?'geen verbinding':'HTTP '+previousStatus)+' · eerder vastgelegd');
 for(const entry of entries){
  lines.push([new Date(entry.time).toISOString(),STEPS[entry.step],entry.status&&'HTTP '+entry.status,
   entry.code,entry.providerStatus&&'pushdienst HTTP '+entry.providerStatus].filter(Boolean).join(' · '));
 }
 if(lines.length===2)lines.push('Nog geen fouten vastgelegd.');
 return lines.join('\n');
}
