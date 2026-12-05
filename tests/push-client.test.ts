import assert from 'node:assert/strict';
import test from 'node:test';
import {initial, setLunch, setShiftEnd, setShiftHours, toggle, type State} from '../src/model';
import {nextPause} from '../src/pause-advice';
import {pushCandidates, materializePushJobs} from '../src/push-schedule';
import {PushApiError,PushDevice,PUSH_DEVICE_KEY,type PushPermits} from '../src/push-device';

const day = '2026-12-01';
const at = (clock: string) => new Date(`${day}T${clock}:00`).getTime();
const planned = setLunch(setShiftEnd({
 ...initial(), days:{[day]:{s:1,shift:'early'}},
 logs:[{id:'last',day,start:at('09:30'),end:at('09:38')}],
},day,'12:30'),day,'12:00');

function withShiftReminder(s:State){
 return {...s,notificationPrefs:{leads:[90,30],session:true,budget:true,shiftLead:15}};
}

function ids(){
 let i=0;
 return () => `7cf470e0-488c-4ee9-b541-${String(++i).padStart(12,'0')}`;
}

test('plan one valid pause and shift reminder without exposing model keys or records',()=>{
 const s=withShiftReminder(planned), now=at('10:15');
 const advice=nextPause(s,now)!;
 const jobs=materializePushJobs(pushCandidates(s,now),{},now,ids()).jobs;
 assert.deepEqual(jobs.map(({kind,dueAt,expiresAt})=>({kind,dueAt,expiresAt})),[
  {kind:'pause',dueAt:advice.reminderStart,expiresAt:advice.reminderStart+120_000},
  {kind:'shift',dueAt:at('12:15'),expiresAt:at('12:20')},
 ]);
 assert.deepEqual(Object.keys(jobs[0]),['id','kind','dueAt','expiresAt','title','body']);
 assert.equal(jobs[0].title,'Goed moment voor een pauze');
 assert.equal(jobs[0].body,'Nu past een pauze van 7 min. Start uiterlijk om 11:23.');
 assert.equal(jobs[1].body,'Je shift eindigt om 12:30.');
});

test('use the same random ID after reopen and keep a live submitted job until expiry',()=>{
 const now=at('10:15'),makeId=ids();
 const first=materializePushJobs(pushCandidates(planned,now),{},now,makeId);
 assert.equal(first.jobs.length,1);
 const next=first.jobs[0].dueAt+30_000;
 const reopened=materializePushJobs(pushCandidates(planned,next),first.keys,next,makeId);
 assert.deepEqual(reopened.jobs,first.jobs);
 assert.deepEqual(materializePushJobs(pushCandidates(planned,next),{},next,makeId).jobs,[]);
 const expired=first.jobs[0].expiresAt+1;
 assert.ok(!materializePushJobs(pushCandidates(planned,expired),first.keys,expired,makeId).jobs.length);
});

test('changes replace or cancel previous jobs and no older lead warning survives the hard limit',()=>{
 const state=withShiftReminder(planned), now=at('10:45'), makeId=ids();
 const original=materializePushJobs(pushCandidates(state,now),{},now,makeId);
 const later=setShiftEnd(state,day,'13:30');
 const changed=materializePushJobs(pushCandidates(later,now),original.keys,now,makeId);
 assert.equal(changed.jobs.find(j=>j.kind==='shift')?.dueAt,at('13:15'));
 const active={...state,active:{day,start:now,targetSeconds:360}};
 const timer=materializePushJobs(pushCandidates(active,now),changed.keys,now,makeId);
 assert.deepEqual(timer.jobs.map(j=>[j.kind,j.dueAt-now,j.expiresAt-j.dueAt]),[
  ['timer',270000,30000],['timer',330000,30000],['timer',420000,30000],['timer',600000,30000],
 ]);
 assert.match(timer.jobs[2].title,/15 minuten/);
 const soon=now+390000;
 const late=materializePushJobs(pushCandidates(active,soon),timer.keys,soon,makeId);
 assert.ok(late.jobs.every(j=>j.dueAt>=soon));
 const stopped={...state,active:null,notificationPrefs:{...state.notificationPrefs,smart:false,shiftLead:0}};
 assert.deepEqual(materializePushJobs(pushCandidates(stopped,soon),timer.keys,soon,makeId).jobs,[]);
});

test('schedule the selected lead before an accepted eight-minute goal and retain the hard limit alert',()=>{
 const now=at('09:39');
 const state={...initial(),notificationPrefs:{leads:[30],session:true,budget:false,shiftLead:0}};
 const active=toggle(state,now,480);
 const first=materializePushJobs(pushCandidates(active,now),{},now,ids());
 assert.deepEqual(first.jobs.map(job=>[job.dueAt-now,job.expiresAt-now]),[[450000,480000],[600000,630000]]);
 assert.equal(first.jobs[0].title,'Voorgestelde tijd bijna voorbij');
 assert.equal(first.jobs[0].body,'Je voorgestelde pauze van 8 min loopt af om 09:47.');
 assert.equal(first.jobs[1].body,'Je pauze begon om 09:39.');
 assert.deepEqual(materializePushJobs(pushCandidates(active,now+455000),first.keys,now+455000,ids()).jobs,first.jobs);
 assert.deepEqual(materializePushJobs(pushCandidates(active,now+480000),first.keys,now+480000,ids()).jobs,first.jobs.slice(1));
 const manual=toggle(state,now);
 assert.equal(pushCandidates(manual,now)[0].dueAt-now,570000);
 assert.equal(pushCandidates(manual,now)[0].body,'Om 09:49 bereik je 10 min pauze.');
 // After a budget change the earlier hard limit still takes precedence.
 const short=toggle({...planned,notificationPrefs:state.notificationPrefs},now,480);
 assert.equal(pushCandidates(short,now)[0].dueAt-now,390000);
 assert.equal(pushCandidates(short,now)[0].title,'Bijna aan je pauzelimiet');
 assert.equal(pushCandidates(short,now)[0].body,'Om 09:46 is je pauzetijd voor vandaag op.');
});

test('the six-minute break that still fits before lunch warns after five and a half minutes',()=>{
 const now=at('11:24');
 const state=setLunch({...initial(),days:{[day]:{s:1,shift:'early'}},
  logs:[{id:'prior',day,start:at('09:39'),end:at('09:46')+34000}],
  notificationPrefs:{leads:[30],session:false,budget:false,shiftLead:0},
 },day,'12:00');
 const advice=nextPause(state,now)!;
 assert.equal(advice.duration,6);
 const active=toggle(state,now,advice.duration*60);
 const {jobs}=materializePushJobs(pushCandidates(active,now),{},now,ids());
 assert.deepEqual(jobs.map(({dueAt,expiresAt})=>[dueAt-now,expiresAt-now]),[[330000,360000]]);
});

function fakeDevice(){
 let time=at('10:45'), offline=false, missing=false, subscribed=true, permits:PushPermits={};
 const requests:{body:Record<string,unknown>;credential?:string}[]=[];
 const storage=new Map<string,string>();
 const endpoint='https://example.com/push/subscription';
 const subscription={
  endpoint,toJSON:()=>({endpoint,expirationTime:42,keys:{p256dh:'client-key',auth:'client-auth'}}),
  unsubscribe:async()=>{subscribed=false;return true},
 };
 const env={
  storage:{getItem:(key:string)=>storage.get(key)??null,setItem:(key:string,value:string)=>{storage.set(key,value)}},
  lock:async <T>(operation:()=>Promise<T>)=>operation(),
  permit:async(value:PushPermits)=>{permits=value},
  now:()=>time,randomId:ids(),
  subscription:async()=>subscribed?subscription:null,
  request:async(body:Record<string,unknown>,credential?:string)=>{
   requests.push({body,credential});
   if(offline)throw new PushApiError(503);
   if(missing&&['sync','test'].includes(String(body.action)))throw new PushApiError(410);
   return {ok:true,credential:'opaque-device-credential'};
  },
 };
 return {
  device:new PushDevice(env),reopen:()=>new PushDevice(env),subscription,requests,storage,
  permits:()=>permits,time:()=>time,advance:(ms:number)=>{time+=ms},
  offline:(value:boolean)=>{offline=value},removeOnServer:()=>{missing=true},
  unsubscribeLocally:()=>{subscribed=false},
 };
}

test('enroll explicitly, use an authenticated replacement with only the push fields, and reopen safely',async()=>{
 const f=fakeDevice(), {device,requests,subscription}=f;
 assert.equal(await device.reconcile(()=>planned),'off');
 assert.equal(requests.length,0);
 assert.equal(device.snapshot(),null);
 await device.enable(Promise.resolve(subscription));
 assert.deepEqual(requests[0],{body:{
  action:'subscribe',subscription:{endpoint:subscription.endpoint,keys:{p256dh:'client-key',auth:'client-auth'}},
 },credential:undefined});
 await device.reconcile(()=>planned);
 const saved=f.reopen();
 assert.equal(saved.snapshot()?.status,'active');
 await saved.reconcile(()=>planned,{check:true});
 const push=requests[1].body, recheck=requests[2].body;
 assert.equal(requests[1].credential,'opaque-device-credential');
 assert.deepEqual(recheck.jobs,push.jobs);
 assert.ok(Number(recheck.revision)>Number(push.revision));
 assert.ok(f.storage.has(PUSH_DEVICE_KEY));
 await saved.test();
 const id=String(requests.at(-1)?.body.id);
 assert.deepEqual(f.permits()[id],{expiresAt:f.time()+75000,test:true});
 f.advance(76_000);
 await saved.reconcile(()=>planned);
 assert.ok(!(id in f.permits()));
});

test('stop removes timer permits immediately, then retries syncing even after an uncertain response',async()=>{
 const f=fakeDevice(), {device,requests,subscription}=f;
 await device.enable(Promise.resolve(subscription));
 const state={...planned,active:{day,start:f.time()}};
 await device.reconcile(()=>state);
 const scheduled=requests.at(-1)?.body.jobs;
 assert.ok(Object.keys(f.permits()).length>0);

 f.offline(true);
 assert.equal(await device.reconcile(initial),'pending');
 assert.deepEqual(f.permits(),{});
 assert.deepEqual(requests.at(-1)?.body.jobs,[]);
 f.offline(false);
 assert.equal(await device.reconcile(()=>state),'pending');
 f.advance(5_000);
 assert.equal(await device.reconcile(()=>state),'ready');
 assert.deepEqual(requests.at(-1)?.body.jobs,scheduled);
});

test('opt-out clears worker permissions and the browser immediately, retries server deletion after reopen, and keeps local banners off',async()=>{
 const f=fakeDevice(), {device,requests,subscription}=f;
 await device.enable(Promise.resolve(subscription));
 await device.reconcile(()=>planned);
 f.offline(true);
 await device.disable();
 assert.deepEqual(f.permits(),{});
 assert.equal(await f.reopen().reconcile(()=>planned),'off');
 assert.equal(f.reopen().snapshot()?.status,'remove');
 f.offline(false);
 await f.reopen().reconcile(()=>planned,{force:true});
 assert.equal(requests.at(-1)?.body.action,'unsubscribe');
 assert.deepEqual(f.reopen().snapshot(),{status:'off'});
});

test('server expiry and a missing browser subscription both require a fresh opt-in',async()=>{
 for(const revoke of ['server','browser']){
  const f=fakeDevice();
  await f.device.enable(Promise.resolve(f.subscription));
  await f.device.reconcile(()=>planned);
  if(revoke==='server')f.removeOnServer();else f.unsubscribeLocally();
  assert.equal(await f.device.reconcile(()=>planned,{check:true}),'invalid');
  assert.deepEqual(f.device.snapshot(),{status:'off'});
  assert.deepEqual(f.permits(),{});
  assert.equal(f.requests.at(-1)?.body.action,'unsubscribe');
 }
});

test('keeps an hour-long diagnostic permit after reopen and removes it when notifications are disabled',async()=>{
 const f=fakeDevice(),id='long-diagnostic-permit';
 await f.device.enable(Promise.resolve(f.subscription));
 const credential=await f.device.allowProbe(id,60);
 assert.equal(credential,'opaque-device-credential');
 const expiry=f.time()+3_720_000;
 f.advance(3_600_000);
 await f.reopen().reconcile(initial);
 assert.deepEqual(f.permits()[id],{expiresAt:expiry,test:true,probe:true});
 await f.reopen().disable();
 assert.deepEqual(f.permits(),{});
});

test('keeps failures from the normal test and rescheduling in the private diagnostics',async()=>{
 const f=fakeDevice();
 await f.device.enable(Promise.resolve(f.subscription));
 f.offline(true);
 assert.equal(await f.device.reconcile(()=>planned),'pending');
 await assert.rejects(f.device.test(),PushApiError);
 const {pushErrorReport,readPushErrors}=await import('../src/push-diagnostics');
 const report=pushErrorReport(readPushErrors({getItem:key=>f.storage.get(key)??null,setItem:(key,value)=>{f.storage.set(key,value)}}),'granted');
 assert.match(report,/Gewone meldingen inplannen · HTTP 503/);
 assert.match(report,/Test vanuit Instellingen · HTTP 503/);
 assert.doesNotMatch(report,/opaque-device-credential/);
});

test('timer copy uses the exact promised duration and the time of the real daily limit',()=>{
 const now=at('09:39')+11_000;
 const state:State={...initial(),notificationPrefs:{leads:[30],session:true,budget:true,shiftLead:0}};
 const active=toggle(state,now,292);
 const before=pushCandidates(active,now)[0];
 assert.equal(before.body,'Je voorgestelde pauze van 4 min 52 sec loopt af om 09:44:03.');
 assert.equal(before.dueAt,now+262_000);
 const short=toggle({...planned,notificationPrefs:state.notificationPrefs},now,480);
 const hard=pushCandidates(short,now).find(job=>job.title==='Je 15 minuten zijn op');
 assert.equal(hard?.body,'Om 09:46:11 was je pauzetijd voor vandaag op.');
});

test('a later shift start moves both the pause window and the suggested-break notification',()=>{
 const s=setLunch({...initial(),days:{[day]:{s:1,shift:'early'}}},day,'12:00');
 const now=at('09:10');
 const suggestionJob=(state:State)=>materializePushJobs(pushCandidates(state,now),{},now,ids()).jobs.find(job=>job.kind==='pause');
 const before=suggestionJob(s);
 const shifted=setShiftHours(s,day,'09:00','16:30');
 const advice=nextPause(shifted,at('09:25'));
 assert.equal(advice?.start,at('09:30'));
 assert.equal(advice?.maxNowSeconds,null);
 assert.equal(nextPause(shifted,at('09:35'))?.durationSeconds,480);
 const after=suggestionJob(shifted);
 assert.ok(before&&after&&after.dueAt>before.dueAt);
 assert.equal(after.dueAt,at('10:20'));
 assert.equal(after.title,'Goed moment voor een pauze');
});
