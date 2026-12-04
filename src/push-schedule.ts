import {
 SESSION, alertTitle, datekey, dueAlerts, effectiveShiftTimes,
 notificationPrefs, pauseAlertTiming, timeAt, type State,
} from './model';
import {adviceDuration,nextPause} from './pause-advice';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export type PushJob = {
 id:string;
 kind:'pause'|'shift'|'timer';
 dueAt:number;
 expiresAt:number;
 title:string;
 body:string;
};

type Candidate = Omit<PushJob,'id'> & {key:string};
export type JobKeys = Record<string,{id:string;dueAt:number;keepUntil:number}>;

export function pushCandidates(state:State, now:number):Candidate[]{
 const timing=pauseAlertTiming(state,now);
 if(state.active&&timing){
  const {start}=state.active;
  const {limit,budget,beforeGoal,deadline}=timing;
  const source={...state,alerts:[]};
  const candidates=new Map<number,Candidate>();
  // Use the same thresholds and precedence as the in-app reminders.
  for(const [id,offset] of dueAlerts(source,start+Math.max(SESSION,budget)*1000+1)){
   const dueAt=Math.ceil(start+offset*1000);
   const expiresAt=start+(id==='10'||id==='budget'?offset+30:Math.min(offset+30,deadline))*1000;
   if(expiresAt<=dueAt)continue;
   const alert=dueAlerts(source,dueAt).find(([key])=>id===key);
   if(alert)candidates.set(dueAt,{
    key:`timer:${start}:${id}`,kind:'timer',dueAt,expiresAt:Math.floor(expiresAt),
    title:alertTitle(id,limit,beforeGoal),body:alert[2],
   });
  }
  return [...candidates.values()];
 }
 const day=datekey(new Date(now)), shift=effectiveShiftTimes(state,day);
 if(!shift)return [];
 const [start,end]=shift.map(clock=>timeAt(day,clock)), prefs=notificationPrefs(state);
 if(now>=end)return [];

 const candidates:Candidate[]=[];
 const advice=prefs.smart===false?null:nextPause(state,Math.max(now,start));
 const previous=state.smartNotice;
 if(advice&&!(previous?.day===day&&(previous.anchor===advice.anchor||advice.reminderStart-previous.at<60*MINUTE))){
  const expiresAt=Math.min(advice.end+1000,advice.reminderStart+2*MINUTE);
  // A single instant is still useful in Vandaag, but too brief for background delivery.
  if(expiresAt-advice.reminderStart>=5_000)candidates.push({
   key:`pause:${day}:${advice.anchor}`,kind:'pause',dueAt:advice.reminderStart,expiresAt,
   title:'Goed moment voor een pauze',body:`Nu past een pauze van ${adviceDuration(advice.durationSeconds)}.`,
  });
 }
 if(prefs.shiftLead&&state.shiftNoticeDay!==day){
  const dueAt=Math.max(start,end-prefs.shiftLead*MINUTE);
  candidates.push({
   key:`shift:${day}`,kind:'shift',dueAt,expiresAt:Math.min(end,dueAt+5*MINUTE),
   title:'Bijna klaar!',body:'Je shift zit er bijna op.',
  });
 }
 return candidates;
}

/** Keep random IDs stable across restarts. Model keys stay on this device. */
export function materializePushJobs(candidates:Candidate[], previous:JobKeys, now:number, randomId:()=>string){
 const keys:JobKeys=Object.fromEntries(Object.entries(previous).filter(([,entry])=>entry.keepUntil>now));
 const jobs:PushJob[]=[];
 for(const {key,...data} of candidates){
  const known=keys[key];
  if(data.expiresAt<=now||data.dueAt>now+DAY||(data.dueAt<=now&&known?.dueAt!==data.dueAt))continue;
  const id=known?.id??randomId();
  keys[key]={id,dueAt:data.dueAt,keepUntil:Math.max(data.dueAt+DAY,known?.keepUntil??0)};
  jobs.push({id,...data});
 }
 return {keys,jobs};
}
