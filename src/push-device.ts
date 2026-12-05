import {materializePushJobs,pushCandidates,type JobKeys} from './push-schedule';
import type {State} from './model';
import {PushApiError,pushApiError,recordPushError} from './push-diagnostics';
export {PushApiError} from './push-diagnostics';

export const PUSH_DEVICE_KEY='break-push-device-v1';
export const PUSH_CACHE='break-push-v1';
export const PUSH_ALLOWLIST='/.break-push/allowed';
export const PUSH_SEEN='/.break-push/seen/';

type Permit = {expiresAt:number;title:string;body:string;test?:false}|{expiresAt:number;test:true;probe?:true};
export type PushPermits=Record<string,Permit>;
type Registration={
 status:'active'|'remove';
 credential:string;
 endpoint:string;
 revision:number;
 keys:JobKeys;
 sent:string|null;
 permits:PushPermits;
 retryAt?:number;
 failures?:number;
 syncError?:number|'network';
};
type DeviceRecord=Registration|{status:'off'};

type Subscription=Pick<PushSubscription,'endpoint'|'toJSON'|'unsubscribe'>;
type Storage=Pick<typeof localStorage,'getItem'|'setItem'>;
type PushRequest=(body:Record<string,unknown>,credential?:string)=>Promise<Record<string,unknown>>;
type DeviceEnvironment={
 storage:Storage;
 request:PushRequest;
 permit:(jobs:PushPermits)=>Promise<void>;
 subscription:()=>Promise<Subscription|null>;
 lock:<T>(operation:()=>Promise<T>)=>Promise<T>;
 now:()=>number;
 randomId:()=>string;
};

export async function pushRequest(body:Record<string,unknown>,credential?:string){
 const response=await fetch('/api/push',{
  method:'POST',credentials:'same-origin',keepalive:true,signal:AbortSignal.timeout(10_000),
  headers:{'Content-Type':'application/json',...(credential?{Authorization:'Bearer '+credential}:{})},
  body:JSON.stringify(body),
 });
 if(!response.ok)throw await pushApiError(response);
 return await response.json() as Record<string,unknown>;
}

export function readPushDevice(storage:Storage):DeviceRecord|null{
 try{
  const raw=storage.getItem(PUSH_DEVICE_KEY);
  if(!raw)return null;
  const record=JSON.parse(raw);
  if(record?.status==='off')return {status:'off'};
  if((record?.status==='active'||record?.status==='remove')&&typeof record.credential==='string'
     &&typeof record.endpoint==='string'&&Number.isSafeInteger(record.revision)&&record.keys&&record.permits)
   return record as Registration;
 }catch{}
 return null;
}

export class PushDevice {
 constructor(private readonly env:DeviceEnvironment){}

 private save(record:DeviceRecord){
  this.env.storage.setItem(PUSH_DEVICE_KEY,JSON.stringify(record));
 }

 snapshot(){return readPushDevice(this.env.storage)}

 async enable(subscriptionPromise:Promise<Subscription>){
  const subscription=await subscriptionPromise;
  return this.env.lock(async()=>{
   const current=this.snapshot();
   if(current?.status==='active'&&current.endpoint===subscription.endpoint)return;
   if(current?.status==='remove'){
    await subscription.unsubscribe();
    throw new Error('Bezig met uitschakelen.');
   }
   const {endpoint,keys}=subscription.toJSON();
   let credential:string|undefined;
   try{
    if(endpoint!==subscription.endpoint||!keys?.p256dh||!keys.auth)throw new Error('Ongeldige registratie.');
    await this.env.permit({});
    const result=await this.env.request({
     action:'subscribe',subscription:{endpoint,keys:{p256dh:keys.p256dh,auth:keys.auth}},
    });
    if(typeof result.credential!=='string'||!result.credential)throw new Error('Geen geldige registratie.');
    credential=result.credential;
    this.save({status:'active',credential,endpoint,revision:0,keys:{},sent:null,permits:{}});
   }catch(error){
    if(credential)await this.env.request({action:'unsubscribe'},credential).catch(()=>{});
    await subscription.unsubscribe().catch(()=>{});
    throw error;
   }
  });
 }

 private async remove(record:Registration){
  // Suppress further alerts locally even when the network or provider is unavailable.
  const local=async()=>{
   const subscription=await this.env.subscription();
   if(subscription&&!await subscription.unsubscribe()&&await this.env.subscription())
    throw new Error('De toestelregistratie is niet verwijderd.');
  };
  const results=await Promise.allSettled([
   this.env.permit({}),local(),this.env.request({action:'unsubscribe'},record.credential),
  ]);
  if(results.every(result=>result.status==='fulfilled')){
   this.save({status:'off'});
   return;
  }
  this.retry(record);
 }

 private retry(record:Registration,syncError=record.syncError){
  const failures=Math.min((record.failures??0)+1,5);
  this.save({...record,failures,syncError,retryAt:this.env.now()+Math.min(60,5*2**(failures-1))*1000});
 }

 disable(){
  return this.env.lock(async()=>{
   const record=this.snapshot();
   if(!record||record.status==='off')return;
   const removing={...record,status:'remove' as const};
   this.save(removing);
   await this.remove(removing);
  });
 }

 reconcile(readState:()=>State,{check=false,force=false,canSync=true}={}){
  return this.env.lock(async()=>{
   const record=this.snapshot();
   if(!record||record.status==='off')return 'off';
   const now=this.env.now();
   const retry=!record.retryAt||record.retryAt<=now||force;
   if(record.status==='remove'){
    if(retry)await this.remove(record);
    return 'off';
   }
   if(check){
    const subscription=await this.env.subscription();
    if(subscription?.endpoint!==record.endpoint){
     const removing={...record,status:'remove' as const};
     this.save(removing);
     await this.remove(removing);
     return 'invalid';
    }
   }

   const {keys,jobs}=materializePushJobs(pushCandidates(readState(),now),record.keys,now,this.env.randomId);
   const permits:PushPermits=Object.fromEntries(jobs.map(({id,expiresAt,title,body})=>[id,{expiresAt,title,body}]));
   for(const [id,permit] of Object.entries(record.permits)){
    if(permit.test&&permit.expiresAt>now)permits[id]=permit;
   }
   await this.env.permit(permits);
   const latest={...record,keys,permits};
   if(JSON.stringify(keys)!==JSON.stringify(record.keys)||JSON.stringify(permits)!==JSON.stringify(record.permits))
    this.save(latest);
   const sent=JSON.stringify(jobs);
   if(sent===record.sent&&!check)return 'ready';
   if(!retry||!canSync)return 'pending';
   const revision=Math.max(record.revision+1,now);
   const attempt={...latest,revision,sent:null};
   this.save(attempt);
   try{
    await this.env.request({action:'sync',revision,jobs},record.credential);
    this.save({...attempt,sent,failures:undefined,retryAt:undefined,syncError:undefined});
    return 'ready';
   }catch(error){
    recordPushError(this.env.storage,'sync',error,this.env.now());
    if(error instanceof PushApiError&&error.status===410){
     const removing={...attempt,status:'remove' as const};
     this.save(removing);
     await this.remove(removing);
     return 'invalid';
    }
    this.retry(attempt,error instanceof PushApiError?error.status:'network');
    return 'pending';
   }
  });
 }

 allowProbe(id:string,delayMinutes=0){
  return this.env.lock(async()=>{
   const record=this.snapshot();
   if(record?.status!=='active')throw new Error('Meldingen staan uit.');
   const now=this.env.now();
   const permits:PushPermits=Object.fromEntries(Object.entries(record.permits).filter(([,permit])=>permit.expiresAt>now));
   permits[id]={expiresAt:now+delayMinutes*60_000+120_000,test:true,probe:true};
   await this.env.permit(permits);
   this.save({...record,permits});
   return record.credential;
  });
 }

 test(){
  return this.env.lock(async()=>{
   const record=this.snapshot();
   if(record?.status!=='active')throw new Error('Meldingen staan uit.');
   const id=this.env.randomId();
   const expiresAt=this.env.now()+75_000;
   const permits={...record.permits,[id]:{expiresAt,test:true} as const};
   try{
    await this.env.permit(permits);
    this.save({...record,permits});
   }catch(error){
    recordPushError(this.env.storage,'settings_test',new PushApiError(0,'worker_permit'),this.env.now());
    throw error;
   }
   try{
    await this.env.request({action:'test',id},record.credential);
   }catch(error){
    recordPushError(this.env.storage,'settings_test',error,this.env.now());
    if(error instanceof PushApiError&&error.status===410){
     const removing={...record,status:'remove' as const};
     this.save(removing);
     await this.remove(removing);
    }
    throw error;
   }
  });
 }
}
