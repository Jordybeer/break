export const KEY = 'break-local-v1';
export const LIMIT = 1800, SESSION = 600;
export type DayState = 1 | 2;
export type Absence = 'leave' | 'holiday';
export type Shift = 'day' | 'early' | 'late' | 'zotte';
export type Log = {id:string;day:string;start:number;end:number};
export type Active = {day:string;start:number;targetSeconds?:number;extra?:true};
export const ALERT_LEADS=[300,180,120,90,60,30] as const;
export const SHIFT_LEADS=[0,5,15,30,60] as const;
export type NotificationPrefs={leads:number[];session:boolean;budget:boolean;shiftLead:number;smart?:boolean};
export const DEFAULT_NOTIFICATIONS:NotificationPrefs={leads:[90,30],session:true,budget:true,shiftLead:0};
export function notificationPrefs(s:State):NotificationPrefs{return s.notificationPrefs??DEFAULT_NOTIFICATIONS}
export type State = {logs:Log[];active:Active|null;days:Record<string,{s:DayState;shift:Shift;zotteOnly?:boolean}>;weeks:Record<string,Shift>;absences?:Record<string,Absence>;startOverrides?:Record<string,string|null>;endOverrides?:Record<string,string|null>;notificationPrefs?:NotificationPrefs;shiftNoticeDay?:string;lunches?:Record<string,string|null>;zotteFreeDays?:Record<string,number>;officeDays?:[number,number]|null;smartNotice?:{day:string;anchor:number;at:number};deferredPause?:{context:string;after:number};alerts:string[];goal:number;[key:string]:unknown};
export const initial = ():State => ({logs:[],active:null,days:{},weeks:{},alerts:[],goal:30});
export function parseState(raw:string|null):State {
 if(raw===null)return initial();
 const v=JSON.parse(raw);
 if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Ongeldige opslag');
 const s={...initial(),...v} as State;
 if(!Array.isArray(s.logs)||!Array.isArray(s.alerts)||!s.days||typeof s.days!=='object'||Array.isArray(s.days)||!s.weeks||typeof s.weeks!=='object'||Array.isArray(s.weeks))throw Error('Ongeldige opslag');
 if(s.absences!==undefined&&(!s.absences||typeof s.absences!=='object'||Array.isArray(s.absences)||Object.entries(s.absences).some(([k,v])=>!/^\d{4}-\d{2}-\d{2}$/.test(k)||!Number.isFinite(Date.parse(k+'T12:00:00Z'))||new Date(k+'T12:00:00Z').toISOString().slice(0,10)!==k||(v!=='leave'&&v!=='holiday'))))throw Error('Ongeldige afwezigheden');
 if(s.startOverrides!==undefined&&(!s.startOverrides||typeof s.startOverrides!=='object'||Array.isArray(s.startOverrides)||Object.entries(s.startOverrides).some(([k,v])=>!validDateKey(k)||(v!==null&&!validClock(v)))))throw Error('Ongeldige afwijkende starttijd');
 if(s.endOverrides!==undefined&&(!s.endOverrides||typeof s.endOverrides!=='object'||Array.isArray(s.endOverrides)||Object.entries(s.endOverrides).some(([k,v])=>!validDateKey(k)||(v!==null&&!validClock(v)))))throw Error('Ongeldige afwijkende eindtijd');
 if(s.notificationPrefs!==undefined){const n=s.notificationPrefs;if(!n||!Array.isArray(n.leads)||n.leads.some(v=>!ALERT_LEADS.includes(v as typeof ALERT_LEADS[number]))||new Set(n.leads).size!==n.leads.length||typeof n.session!=='boolean'||typeof n.budget!=='boolean'||(n.smart!==undefined&&typeof n.smart!=='boolean')||!SHIFT_LEADS.includes(n.shiftLead as typeof SHIFT_LEADS[number]))throw Error('Ongeldige meldingsinstellingen')}
 if(s.lunches!==undefined&&(!s.lunches||typeof s.lunches!=='object'||Array.isArray(s.lunches)||Object.entries(s.lunches).some(([k,v])=>!validDateKey(k)||(v!==null&&!validClock(v)))))throw Error('Ongeldige lunchtijd');
 if(s.zotteFreeDays!==undefined&&(!s.zotteFreeDays||typeof s.zotteFreeDays!=='object'||Array.isArray(s.zotteFreeDays)||Object.entries(s.zotteFreeDays).some(([k,v])=>!validDateKey(k)||![1,2,3,4,5].includes(v))))throw Error('Ongeldige vrije dag');
 if(s.officeDays!==undefined&&s.officeDays!==null&&!validOfficeDays(s.officeDays))throw Error('Kies twee verschillende kantoordagen.');
 if(s.smartNotice!==undefined&&(!s.smartNotice||!validDateKey(s.smartNotice.day)||!Number.isFinite(s.smartNotice.anchor)||!Number.isFinite(s.smartNotice.at)))throw Error('Ongeldige pauzemelding');
 if(s.deferredPause!==undefined&&(!s.deferredPause||typeof s.deferredPause.context!=='string'||!Number.isFinite(s.deferredPause.after)))throw Error('Ongeldig uitgesteld pauzevoorstel');
 if(s.shiftNoticeDay!==undefined&&!validDateKey(s.shiftNoticeDay))throw Error('Ongeldige shiftmelding');
 const valid=(x:unknown):x is Active=>!!x&&typeof x==='object'&&typeof (x as Active).day==='string'&&Number.isFinite((x as Active).start);
 if(s.active!==null&&(!valid(s.active)||(s.active.targetSeconds!==undefined&&!validPauseTarget(s.active.targetSeconds))||
  (s.active.extra!==undefined&&(s.active.extra!==true||s.active.targetSeconds===undefined))))throw Error('Ongeldige actieve pauze');
 if(s.logs.some(x=>!valid(x)||typeof x.id!=='string'||!Number.isFinite(x.end)||x.end<x.start))throw Error('Ongeldige historiek');
 return s;
}
function validOfficeDays(days:unknown):days is [number,number]{
 return Array.isArray(days)&&days.length===2&&days[0]!==days[1]&&[days[0],days[1]].every(day=>Number.isInteger(day)&&day>=1&&day<=6);
}
export function setOfficeDays(s:State,days:readonly number[]|null):State{
 if(days===null)return {...s,officeDays:null};
 if(!validOfficeDays(days))throw Error('Kies twee verschillende kantoordagen.');
 return {...s,officeDays:[Math.min(...days),Math.max(...days)]};
}
export const fmt=(n:number)=>{const x=Math.max(0,Math.floor(n));return String(Math.floor(x/60)).padStart(2,'0')+':'+String(x%60).padStart(2,'0')};
export const signed=(n:number)=>n<0?'+'+fmt(-n):fmt(n);
export const datekey=(d:Date)=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
export const dateOf=(k:string)=>new Date(k+'T12:00:00');
function validDateKey(k:unknown):k is string{return typeof k==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(k)&&Number.isFinite(Date.parse(k+'T12:00:00Z'))&&new Date(k+'T12:00:00Z').toISOString().slice(0,10)===k}
function validClock(v:unknown):v is string{return typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v)}

export const clock=(t:number)=>new Date(t).toLocaleTimeString('nl-BE',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
export const localTime=(t:number)=>{const d=new Date(t);return [d.getHours(),d.getMinutes(),d.getSeconds()].map(x=>String(x).padStart(2,'0')).join(':')};
/** Keep exact timestamps for each unchanged field, including milliseconds and midnight crossings. */
export function pauseEntryTimes(day:string,startValue:string,endValue:string,old?:Log){
 if(!validDateKey(day))return null;
 const previous=old?.day===day?old:undefined;
 function parse(value:string,original?:number){
  const input=value.trim();
  if(!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(input))return null;
  const time=input.length===5?input+':00':input;
  if(original!==undefined&&localTime(original)===time)return original;
  const timestamp=new Date(day+'T'+time).getTime();
  return localTime(timestamp)===time?timestamp:null;
 }
 const start=parse(startValue,previous?.start),end=parse(endValue,previous?.end);
 return start===null||end===null?null:{start,end};
}
export const presets:Record<Shift,string>={day:'Normale · 08:30–17:00',early:'Vroege · 08:00–16:30',late:'Late · 13:30–22:00',zotte:'Zotte · wo vrij, za werk'};
export const elapsed=(s:State,now:number)=>s.active?Math.max(0,(now-s.active.start)/1000):0;
export const sum=(s:State,k:string,now:number,include=true)=>s.logs.filter(x=>x.day===k).reduce((a,x)=>a+Math.max(0,(x.end-x.start)/1000),0)+(include&&s.active?.day===k?elapsed(s,now):0);
export const monthDays=(d:Date)=>Array.from({length:new Date(d.getFullYear(),d.getMonth()+1,0).getDate()},(_,i)=>datekey(new Date(d.getFullYear(),d.getMonth(),i+1)));
export function weeksFor(d:Date){const slots:(string|null)[]=Array((new Date(d.getFullYear(),d.getMonth(),1).getDay()+6)%7).fill(null).concat(monthDays(d));while(slots.length%7)slots.push(null);return Array.from({length:slots.length/7},(_,i)=>slots.slice(i*7,i*7+7))}
export function stats(s:State,d:Date,now:number){
 const days=monthDays(d),today=datekey(new Date(now));
 const past=days.filter(k=>k<=today&&(plannedWorkday(s,k)||s.logs.some(x=>x.day===k)||s.active?.day===k));
 const future=days.filter(k=>k>today&&plannedWorkday(s,k));
 const total=past.reduce((a,k)=>a+sum(s,k,now),0);
 const balance=past.reduce((a,k)=>a+effectiveDayLimit(s,k),0)-total;
 return {days,past,future,total,avg:past.length?total/past.length:0,balance};
}
function validPauseTarget(value:unknown):value is number{
 return typeof value==='number'&&value>=120&&value<=SESSION&&Number.isInteger(value);
}
export function toggle(s:State,now:number,targetSeconds?:number,extra=false):State{
 if(s.active)return {...s,logs:[...s.logs,{id:crypto.randomUUID?.()??String(now),day:s.active.day,start:s.active.start,end:Math.max(now,s.active.start)}],active:null};
 const active:Active={day:datekey(new Date(now)),start:now};
 if(validPauseTarget(targetSeconds)){
  active.targetSeconds=targetSeconds;
  if(extra&&(extraPauseBalance(s,now)??0)>=targetSeconds)active.extra=true;
 }
 return {...s,active,alerts:[]};
}
export function cycle(s:State,k:string,_w:string):State{if(effectiveAbsence(s,k)||isPaidFree(s,k)||isZotteSunday(s,k))return s;const days={...s.days},shift=weekPreset(s,k);if(isDormantSaturday(s,k)){days[k]={s:days[k].s,shift,zotteOnly:false};return {...s,days}}const n=((days[k]?.s||0)+1)%3;if(n===0)delete days[k];else days[k]={...days[k],s:n as DayState,shift,...(dateOf(k).getDay()===6?{zotteOnly:days[k]?.zotteOnly??(shift==='zotte')}:{})};return {...s,days}}
export function bulk(s:State,keys:string[],_w:string):State{
 keys=keys.filter(k=>!effectiveAbsence(s,k)&&!isPaidFree(s,k)&&!isZotteSunday(s,k));
 if(!keys.length)return s;
 const days={...s.days},clear=keys.every(k=>plannedWorkday(s,k));
 for(const k of keys){
  if(clear)delete days[k];
  else if(!plannedWorkday(s,k)){
   const shift=weekPreset(s,k),weekday=dateOf(k).getDay();
   const location=days[k]?.s??(s.officeDays?.includes(weekday)?2:1);
   days[k]={s:location,shift,...(weekday===6?{zotteOnly:shift==='zotte'}:{})};
  }
 }
 return {...s,days};
}
export function shiftWeek(s:State,w:string,_keys:string[],shift:Shift):State{const days={...s.days},weeks={...s.weeks};for(const k of wholeWeek(w)){weeks[monthRowKey(k)]=shift;if(days[k]){const old=days[k];days[k]={...old,shift,...(dateOf(k).getDay()===6?{zotteOnly:old.zotteOnly??(old.shift==='zotte')}:{})}}}return {...s,days,weeks}}
export function compensate(balance:number,n:number,allowance=LIMIT){return allowance-Math.max(0,-balance)/Math.max(1,n)}
export function pauseAlertTiming(s:State,now:number){
 const active=s.active;
 if(!active)return null;
 const limit=effectiveDayLimit(s,active.day);
 const extra=active.extra===true;
 const room=extra?(extraPauseBalance(s,active.start)??0):limit-sum(s,active.day,now,false);
 const budget=Math.max(0,room);
 const hardDeadline=Math.min(SESSION,budget);
 const beforeGoal=active.targetSeconds!==undefined&&active.targetSeconds<hardDeadline;
 return {limit,budget,beforeGoal,extra,deadline:Math.min(hardDeadline,active.targetSeconds??hardDeadline)};
}
export function dueAlerts(s:State,now:number){
 const timing=pauseAlertTiming(s,now);
 if(!timing)return [];
 const {limit,budget,beforeGoal,deadline,extra}=timing,e=elapsed(s,now),prefs=notificationPrefs(s);
 const desc=budget<SESSION?(extra?'je maandruimte op is':'je '+limit/60+' minuten voor vandaag op zijn'):'je 10 minuten in pauze bent';
 const remaining=alertDuration(Math.ceil(Math.max(0,deadline-e)));
 const leadMessage='Nog '+remaining+(beforeGoal?'.':' voordat '+desc+'.');
 const alerts:[string,number,string][]=[...prefs.leads].sort((a,b)=>b-a).filter(lead=>lead<deadline||lead===90||lead===30).map(lead=>[
  lead===90?'8.5':lead===30?'9.5':'lead-'+lead,Math.max(0,deadline-lead),leadMessage,
 ]);
 if(prefs.session)alerts.push(['10',SESSION,'Je bent nu 10 minuten in pauze.']);
 if(prefs.budget)alerts.push(['budget',budget,extra?'Je maandruimte voor pauzes is op.':'Je hebt vandaag '+limit/60+' minuten gepauzeerd.']);
 return alerts.filter(([id,limit])=>e>=limit&&!s.alerts.includes(id)).sort((a,b)=>a[1]-b[1]);
}
function alertDuration(seconds:number){const m=Math.floor(seconds/60),r=seconds%60;return [m?m+' min':'',r?r+' sec':''].filter(Boolean).join(' ')||'0 sec'}
/** Consume stale thresholds, but never deliver an expired advance warning. */
export function currentPauseAlert(s:State,now:number,due:ReturnType<typeof dueAlerts>){
 const last=due.at(-1), timing=pauseAlertTiming(s,now);
 return last&&(last[0]==='10'||last[0]==='budget'||(timing&&timing.deadline>elapsed(s,now)))?last:null;
}
export function alertTitle(id:string,limit=LIMIT,beforeGoal=false,extra=false){
 return id==='10'?'10 minuten gepauzeerd':id==='budget'?(extra?'Je maandruimte is op':'Je '+limit/60+' minuten zijn op'):
  beforeGoal?'Voorgestelde tijd bijna voorbij':extra?'Bijna aan je maandlimiet':'Bijna aan je pauzelimiet';
}
/** Best-effort once per day; no outdated reminders after the shift. */
export function dueShiftReminder(s:State,now:number){
 const day=datekey(new Date(now)),lead=notificationPrefs(s).shiftLead,w=workdayStatus(s,now);
 if(!lead||s.active||s.shiftNoticeDay===day||w.phase!=='working'||w.remaining===null||w.remaining>lead*60||!w.endLabel)return null;
 return {day,message:'Nog '+workMinutes(w.remaining,true)+' tot '+w.endLabel+'.'};
}
export function validLog(s:State,log:Log,now:number){return Number.isFinite(log.start)&&Number.isFinite(log.end)&&log.end>log.start&&log.end<=now&&!s.logs.some(x=>x.id!==log.id&&log.start<x.end&&log.end>x.start)&&!(s.active&&log.end>s.active.start)}

/** Today's unused time settles at the actual shift end; an active or unplanned day stays provisional. Excess counts immediately. */
export function budgetSummary(s:State,month:Date,now:number){
 const st=stats(s,month,now),today=datekey(new Date(now)),open=st.past.includes(today)&&(workdayStatus(s,now).phase!=='done'||s.active?.day===today),used=open?sum(s,today,now):0;
 const limit=effectiveDayLimit(s,today);
 const settled=st.past.filter(k=>k!==today||!open),closedBalance=settled.reduce((a,k)=>a+effectiveDayLimit(s,k)-sum(s,k,now),0);
 const balance=closedBalance-Math.max(0,used-limit);
 const futureAllowance=st.future.reduce((a,k)=>a+effectiveDayLimit(s,k),0);
 const projectedTotal=st.total+futureAllowance+(open?Math.max(0,limit-used):0);
 const count=st.past.length+st.future.length;
 return {...st,balance,closedBalance,open,project:count?projectedTotal/count:0};
}
const extraBalanceCache=new WeakMap<State,{day:string;balance:number|null}>();

/** Use the same settled balance as Inzichten, with the running pause excluded. */
export function extraPauseBalance(s:State,now:number):number|null{
 const day=datekey(new Date(now)),cached=extraBalanceCache.get(s);
 if(cached?.day===day)return cached.balance;
 const eligible=plannedWorkday(s,day)&&effectiveDayLimit(s,day)===LIMIT&&sum(s,day,now,false)>=LIMIT;
 const balance=eligible?budgetSummary(s.active?{...s,active:null}:s,dateOf(day),now).balance:null;
 extraBalanceCache.set(s,{day,balance});
 return balance;
}
export function timerStatus(s:State,now:number){
 const today=datekey(new Date(now)),day=s.active?.day??today,limit=effectiveDayLimit(s,day);
 const e=elapsed(s,now);
 const room=s.active?.extra?(extraPauseBalance(s,s.active.start)??0):limit-sum(s,day,now,false);
 const remaining=room-e;
 const allowance=s.active?Math.max(0,Math.min(SESSION,room)):limit;
 const left=Math.min(SESSION-e,remaining),urgent=!!s.active&&left<=90,over=!!s.active?left<=0:remaining<0;
 const target=s.active?.targetSeconds,scale=target??allowance;
 const targetLeft=target===undefined?null:target-e;
 const progress=Math.max(0,Math.min(1,s.active?(scale?e/scale:1):remaining/limit));
 return {remaining,e,left,urgent,over,progress,allowance,targetLeft,displayLeft:Math.ceil(Math.max(0,left))};
}

/** Local shift boundaries; no invented shift on an unplanned day. */
export function workdayStatus(s:State,now:number){
 const day=datekey(new Date(now)),shift=plannedWorkday(s,day)?s.days[day]?.shift:undefined;
 const times=shift?effectiveShiftTimes(s,day):null;
 const start=times?new Date(day+'T'+times[0]+':00').getTime():null,end=times?new Date(day+'T'+times[1]+':00').getTime():null;
 const phase=!times?'unplanned':now<start!?'before':now>=end!?'done':'working';
 const last=s.logs.filter(x=>x.day===day&&x.end<=now).reduce((max,x)=>Math.max(max,x.end),0);
 const anchor=last?Math.max(last,start??last):start;
 const since=anchor===null||phase==='before'?null:Math.max(0,(Math.min(now,end??now)-anchor)/1000);
 return {phase,since,sinceLabel:last?'Sinds laatste pauze':'Sinds shiftstart',remaining:phase==='before'?(start!-now)/1000:phase==='working'?(end!-now)/1000:null,endLabel:times?.[1]??null};
}

/** Coarse workday display: elapsed floors, countdown ceils. Exact timer untouched. */
export function workMinutes(seconds:number,remaining=false){const total=Math.max(0,(remaining?Math.ceil:Math.floor)(seconds/60));return total>=60?Math.floor(total/60)+'u '+String(total%60).padStart(2,'0')+'m':total+' min'}

/** Absences overlay the original shift, so removing one restores the plan. */
export function plannedWorkday(s:State,k:string){return !!s.days[k]?.s&&!effectiveAbsence(s,k)&&!isPaidFree(s,k)&&!isZotteSunday(s,k)&&!isDormantSaturday(s,k)}
export function absenceLabel(kind:Absence|undefined){return kind==='leave'?'Verlofdag':kind==='holiday'?'Feestdag':null}
export function setAbsence(s:State,keys:string[],kind:Absence|null):State{
 const absences={...s.absences};let changed=false;
 for(const k of keys){if(kind==='leave'&&isPaidFree(s,k))continue;if(kind){if(absences[k]!==kind){absences[k]=kind;changed=true}}else if(absences[k]){delete absences[k];changed=true}}
 return changed?{...s,absences}:s;
}

/** A leave period can be planned before a week is filled. */
export function leavePeriodDays(s:State,from:string,to=from):string[]{
 const [start,end]=from<=to?[from,to]:[to,from],date=dateOf(start);
 const days:string[]=[];
 const endTime=dateOf(end).getTime();
 for(;date.getTime()<=endTime;date.setDate(date.getDate()+1)){
  const key=datekey(date);
  const weekday=date.getDay();
  if(weekday===0||isPaidFree(s,key)||effectiveAbsence(s,key)==='holiday')continue;
  if(weekday===6&&weekPreset(s,key)!=='zotte'&&(!s.days[key]||isDormantSaturday(s,key)))continue;
  days.push(key);
 }
 return days;
}

/** Preserve legacy month-row keys; explicit week edits synchronize both parts. */
export function wholeWeek(k:string):string[]{const d=dateOf(k);d.setDate(d.getDate()-(d.getDay()+6)%7);return Array.from({length:7},(_,i)=>{const a=new Date(d);a.setDate(a.getDate()+i);return datekey(a)})}
export function monthRowKey(k:string){const d=dateOf(k),offset=(d.getDay()+6)%7;return datekey(new Date(d.getFullYear(),d.getMonth(),Math.max(1,d.getDate()-offset)))}
function storedWeekPreset(s:State,k:string):Shift|undefined{return s.weeks[monthRowKey(k)]??s.days[k]?.shift}
function storedWeekPresets(s:State,keys:string[]){
 return [...new Set(keys.map(k=>storedWeekPreset(s,k)).filter(preset=>preset!==undefined))];
}
export function weekPreset(s:State,k:string):Shift {
 const stored=storedWeekPreset(s,k);
 if(stored!==undefined)return stored;
 const presets=storedWeekPresets(s,wholeWeek(k));
 return presets.length===1?presets[0]:'day';
}
/** Prior leave is retained, but is not consumed on paid-free Wednesday. Explicit holidays stay visible. */
export function effectiveAbsence(s:State,k:string):Absence|undefined{const a=s.absences?.[k];return a==='leave'&&isPaidFree(s,k)?undefined:a}
export function isDormantSaturday(s:State,k:string){return dateOf(k).getDay()===6&&!!s.days[k]?.zotteOnly&&weekPreset(s,k)!=='zotte'}

export function zotteFreeDay(s:State,k:string){const key=Object.keys(s.zotteFreeDays??{}).filter(d=>d<=k).sort().at(-1);return key?s.zotteFreeDays![key]:3}
export function shiftTimes(shift:Shift,k:string,free=3):[string,string]|null {
 if(shift==='day')return ['08:30','17:00'];
 if(shift==='early')return ['08:00','16:30'];
 if(shift==='late')return ['13:30','22:00'];
 if(shift==='zotte'&&dateOf(k).getDay()===free)return null;
 if(shift==='zotte')switch(dateOf(k).getDay()){
  case 1:return ['10:00','19:00'];
  case 2:case 3:case 4:case 5:return ['10:30','19:00'];
  case 6:return ['08:30','17:00'];
  default:return null;
 }
 return null;
}
export function isPaidFree(s:State,k:string){return weekPreset(s,k)==='zotte'&&dateOf(k).getDay()===zotteFreeDay(s,k)}
export function isZotteSunday(s:State,k:string){return weekPreset(s,k)==='zotte'&&dateOf(k).getDay()===0}
export function weekWorkKeys(keys:(string|null)[],shift:Shift,s?:State):string[]{
 return keys.filter((k):k is string=>k!==null).filter(k=>shift==='zotte'?shiftTimes(shift,k,s?zotteFreeDay(s,k):3)!==null:[1,2,3,4,5].includes(dateOf(k).getDay()));
}

function plannedShiftTimes(s:State,k:string):[string,string]|null{
 return plannedWorkday(s,k)?shiftTimes(s.days[k].shift,k,zotteFreeDay(s,k)):null;
}

/** Per-date edits follow the planned workday without changing its preset. */
export function effectiveShiftTimes(s:State,k:string):[string,string]|null{
 const base=plannedShiftTimes(s,k);
 if(!base)return null;
 const start=s.startOverrides?.[k]??base[0],end=s.endOverrides?.[k]??base[1];
 if(start<end)return [start,end];
 // An edited endpoint can conflict with new preset hours or a restored backup.
 if(base[0]<end)return [base[0],end];
 return start<base[1]?[start,base[1]]:base;
}
export function hasStartOverride(s:State,k:string){const times=effectiveShiftTimes(s,k);return !!times&&times[0]===s.startOverrides?.[k]}
export function hasEndOverride(s:State,k:string){const times=effectiveShiftTimes(s,k);return !!times&&times[1]===s.endOverrides?.[k]}
export function setShiftEnd(s:State,k:string,end:string|null):State{
 if(end!==null){
  const base=plannedShiftTimes(s,k);
  if(!base)throw Error('Plan eerst een shift voor deze werkdag.');
  const start=effectiveShiftTimes(s,k)?.[0]??base[0];
  if(!validClock(end)||end<=start)throw Error('Kies een eindtijd na '+start+'.');
  if(end===base[1])end=null;
 }
 if((s.endOverrides?.[k]??null)===end)return s;
 return {...s,endOverrides:{...s.endOverrides,[k]:end}};
}
export function setShiftHours(s:State,k:string,start:string|null,end:string|null):State{
 const base=plannedShiftTimes(s,k);
 if(!base)throw Error('Plan eerst een shift voor deze werkdag.');
 const startTime=start??base[0],endTime=end??base[1];
 if(!validClock(startTime)||!validClock(endTime))throw Error('Vul een geldig start- en einduur in.');
 if(startTime>=endTime)throw Error('Kies een einduur na het startuur.');
 const startOverride=startTime===base[0]?null:startTime;
 const endOverride=endTime===base[1]?null:endTime;
 const startChanged=(s.startOverrides?.[k]??null)!==startOverride;
 const endChanged=(s.endOverrides?.[k]??null)!==endOverride;
 if(!startChanged&&!endChanged)return s;
 return {
  ...s,
  ...(startChanged?{startOverrides:{...s.startOverrides,[k]:startOverride}}:{}),
  ...(endChanged?{endOverrides:{...s.endOverrides,[k]:endOverride}}:{}),
 };
}

/** Whole-week commands deliberately stop at legacy conflicting month presets until the user chooses one. */
export function weekAction(s:State,k:string){
 const all=wholeWeek(k),presets=storedWeekPresets(s,all),conflict=presets.length>1;
 const preset=storedWeekPreset(s,k)??(presets.length===1?presets[0]:'day');
 const keys=weekWorkKeys(all,preset,s).filter(d=>!effectiveAbsence(s,d));
 const scheduled=keys.filter(d=>plannedWorkday(s,d));
 return {all,preset,conflict,keys,scheduled,clear:keys.length>0&&scheduled.length===keys.length};
}
export function applyWeekAction(s:State,k:string,clear:boolean):State{
 const a=weekAction(s,k);
 if(a.conflict||!a.keys.length)return s;
 if(clear){
  if(!a.scheduled.length)return s;
  const days={...s.days};
  for(const key of a.scheduled)delete days[key];
  return {...s,days};
 }
 if(a.clear)return s;
 const synced=shiftWeek(s,k,a.all,a.preset);
 return a.keys.every(d=>plannedWorkday(synced,d))?synced:bulk(synced,a.keys,k);
}
export type ClearedDays=Partial<State['days']>;
/** Restore only missing entries, without overwriting newer edits or a changed shift. */
export function restoreClearedDays(s:State,removed:ClearedDays):State{
 const days={...s.days};let changed=false;
 for(const [k,v] of Object.entries(removed))if(v&&!days[k]&&(s.weeks[monthRowKey(k)]??v.shift)===v.shift&&!isPaidFree(s,k)&&!isZotteSunday(s,k)){days[k]=v;changed=true}
 return changed?{...s,days}:s;
}

/** A lunch is copied from the assigned schedule; never inferred from pause logs. */
export function timeAt(day:string,value:string){return new Date(day+'T'+value+':00').getTime()}
const LUNCH_DURATION=30*60_000;

/** Daily allowance in seconds, based on the planned shift minus recorded lunch that overlaps it. */
export function effectiveDayLimit(s:State,day:string):number{
 const shift=effectiveShiftTimes(s,day);
 if(!shift)return LIMIT;
 const start=timeAt(day,shift[0]),end=timeAt(day,shift[1]);
 const lunch=s.lunches?.[day];
 let overlap=0;
 if(validClock(lunch)){
  const lunchStart=timeAt(day,lunch);
  overlap=Math.max(0,Math.min(end,lunchStart+LUNCH_DURATION)-Math.max(start,lunchStart));
 }
 return end-start-overlap<=4*60*60_000?15*60:LIMIT;
}
export function lunchTimes(s:State,day:string):[number,number]|null{
 const value=s.lunches?.[day],shift=effectiveShiftTimes(s,day);
 if(!value||!shift)return null;
 const start=timeAt(day,value),end=start+LUNCH_DURATION;
 return start>=timeAt(day,shift[0])&&end<=timeAt(day,shift[1])?[start,end]:null;
}
export function setLunch(s:State,day:string,value:string|null):State{
 if(!validDateKey(day)||value!==null&&!validClock(value))throw Error('Kies een geldige lunchtijd.');
 if(value!==null&&!lunchTimes({...s,lunches:{...s.lunches,[day]:value}},day))throw Error('De lunch van 30 minuten moet binnen je shift passen.');
 return {...s,lunches:{...s.lunches,[day]:value}};
}
export function setZotteFreeDay(s:State,day:string,free:number):State{
 if(!validDateKey(day)||![1,2,3,4,5].includes(free))throw Error('Kies een weekdag.');
 return {...s,zotteFreeDays:{...s.zotteFreeDays,[day]:free}};
}

/** A new user may configure this week. Never change a partially recorded/planned week retroactively. */
export function freeDayChangeDate(s:State,day:string){
 const week=wholeWeek(day),past=week.filter(k=>k<day);
 if(!past.some(k=>s.days[k]||s.logs.some(l=>l.day===k)||s.active?.day===k||s.absences?.[k]))return week[0];
 const next=dateOf(week[6]);next.setDate(next.getDate()+1);return datekey(next);
}
