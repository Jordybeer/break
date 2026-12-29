import {effectiveDayLimit,SESSION,datekey,sum,workdayStatus,isPaidFree,isZotteSunday,lunchTimes,effectiveShiftTimes,timeAt,notificationPrefs,extraPauseBalance,type State} from './model';

function median(values:number[]){
 const ordered=[...values].sort((a,b)=>a-b);
 const mid=Math.floor(ordered.length/2);
 return ordered.length%2?ordered[mid]:(ordered[mid-1]+ordered[mid])/2;
}

/** Completed recorded days only. No inference of lunch or continuous working time.
 * Context-specific learning requires at least 3 days and 5 usable sessions.
 * Actual means retain outliers; preference estimates use bounded sessions.
 */
export function pauseTrend(s:State,day:string,context=true){
 const byDay=new Map<string,number[]>();
 for(const l of s.logs){
  if(l.day>=day||s.absences?.[l.day]||isPaidFree(s,l.day)||isZotteSunday(s,l.day)||!Number.isFinite(l.start)||!Number.isFinite(l.end))continue;
  const seconds=(l.end-l.start)/1000;
  if(seconds<=0)continue;
  const list=byDay.get(l.day)??[];list.push(seconds);byDay.set(l.day,list);
 }
 const all=[...byDay.keys()].sort().reverse().slice(0,20);
 const valid=(keys:string[])=>keys.flatMap(k=>byDay.get(k)!.filter(v=>v>=60&&v<=SESSION));
 const eligible=(keys:string[])=>keys.filter(k=>byDay.get(k)!.some(v=>v>=60&&v<=SESSION));
 const location=s.days[day]?.s;
 const local=location?all.filter(k=>s.days[k]?.s===location):[];
 const contextual=context&&eligible(local).length>=3&&valid(local).length>=5;
 const chosen=contextual?local:all,usable=eligible(chosen),samples=valid(chosen).length;
 const learned=usable.length>=3&&samples>=5;
 const recent=chosen.slice(0,5),older=chosen.slice(5);
 const mean=(keys:string[])=>{const values=keys.flatMap(k=>byDay.get(k)!);return values.length?values.reduce((a,b)=>a+b,0)/values.length:null};
 const recentMean=mean(recent),olderMean=mean(older);
 const recentDurations=usable.slice(0,5).map(k=>median(valid([k])));
 const preference=learned?Math.max(3,Math.min(10,median(recentDurations)/60)):8;
 return {preference,learned,contextual,days:chosen.length,samples,recentMean,olderMean,allMean:mean(chosen)};
}
export type PauseTrend=ReturnType<typeof pauseTrend>;

/** Suggest an optional duration split, not a calendar schedule or target to exhaust.
 * Whole minutes only; cap by budget, shift end and max 10 min/session.
 * Rough 30-min planning capacity is only a conservative heuristic, not a required break interval.
 */
export function pauseAdvice(s:State,now:number,trend?:PauseTrend){
 const day=datekey(new Date(now)),w=workdayStatus(s,now);
 if(s.active||s.absences?.[day]||w.phase!=='working'||w.remaining===null)return null;
 const budget=Math.floor(Math.max(0,effectiveDayLimit(s,day)-sum(s,day,now))/60);
 const minutesLeft=Math.floor(w.remaining/60);
 if(budget<2||minutesLeft<10)return null;
 const capacity=Math.max(1,Math.min(5,Math.floor(minutesLeft/30)));
 const available=Math.min(budget,minutesLeft-5,capacity*10);
 if(available<2)return null;
 const pattern=trend??pauseTrend(s,day);
 let best:number[]=[];let bestScore=Infinity;
 for(let count=1;count<=capacity;count++){
  const base=Math.floor(available/count),extra=available%count;
  if(base<2||base+(extra?1:0)>10)continue;
  const parts=Array.from({length:count},(_,i)=>base+(i<extra?1:0));
  const score=parts.reduce((a,b)=>a+(b-pattern.preference)**2,0)/count+count*.18;
  if(score<bestScore){bestScore=score;best=parts}
 }
 if(!best.length)return null;
 const groups=new Map<number,number>();for(const m of best)groups.set(m,(groups.get(m)??0)+1);
 const label=[...groups].map(([m,n])=>n===1?String(m):n+' × '+m).join(' + ')+' min';
 return {parts:best,label,learned:pattern.learned,contextual:pattern.contextual};
}

const MIN=60000, BUFFER=30*MIN, PREFERRED_LUNCH_BUFFER=45*MIN;
const MIN_PAUSE_GAP=45*MIN, PREFERENCE_ROUND=5*MIN, REMINDER_LEAD=10*MIN;
export function legalPauseWindows(s:State,day:string):[number,number][]{
 const shift=effectiveShiftTimes(s,day),lunch=lunchTimes(s,day);
 if(!shift||!lunch)return [];
 const start=timeAt(day,shift[0])+BUFFER,end=timeAt(day,shift[1])-BUFFER;
 return [[start,Math.min(end,lunch[0]-BUFFER)],[Math.max(start,lunch[1]+BUFFER),end]].filter(([a,b])=>b>a) as [number,number][];
}
/** Learn only from gaps between consecutive pauses within one planned work block. */
export function gapPreference(s:State,day:string){
 const gaps:number[]=[],local:number[]=[],byDay=new Map<string,State['logs']>();
 for(const log of s.logs){
  if(log.day>=day||log.end<=log.start)continue;
  const logs=byDay.get(log.day)??[];
  logs.push(log);
  byDay.set(log.day,logs);
 }
 const recent=[...byDay.keys()].sort().reverse().slice(0,20);
 for(const d of recent){
  const lunch=lunchTimes(s,d),shift=effectiveShiftTimes(s,d);
  if(!lunch||!shift)continue;
  const from=timeAt(d,shift[0]),to=timeAt(d,shift[1]);
  const logs=byDay.get(d)!.filter(l=>l.start>=from&&l.end<=to).sort((a,b)=>a.start-b.start);
  for(let j=1;j<logs.length;j++){
   const prev=logs[j-1],next=logs[j],gap=(next.start-prev.end)/MIN;
   if(gap<30||gap>180||(next.end>lunch[0]&&prev.start<lunch[1]))continue;
   gaps.push(gap);
   if(s.days[d]?.s===s.days[day]?.s)local.push(gap);
  }
 }
 return gaps.length>=5?Math.max(60,Math.min(150,median(local.length>=5?local:gaps))):90;
}

const MIN_BREAK=120, USEFUL_BREAK=240, MAX_SEGMENTS=3;
const EXTRA_PAUSE_COST=15, DURATION_COST=2, UNEVEN_SPLIT_COST=.5, LUNCH_MARGIN_COST=5;
type WorkWindow={opens:number;closes:number;anchor:number;workEnd:number;morning:boolean};
type Slot={window:WorkWindow;start:number;at:number;seconds:number;ideal:number};
type Plan={slots:Slot[];cost:number;longestWork:number;rhythmDistance:number;beforeLunchMargin:boolean};
type DayInputs={
 day:string;shiftStart:number;shiftEnd:number;lunch:[number,number];
 budget:number;extra:boolean;logs:State['logs'];gap:number;preference:number;
 ranked?:{context:string;at:number;usual:number;plan:Slot[]};
};

const dayCache=new WeakMap<State,DayInputs>();

function pauseDay(s:State,day:string):DayInputs|null{
 const cached=dayCache.get(s);
 if(cached?.day===day)return cached;
 const shift=effectiveShiftTimes(s,day),lunch=lunchTimes(s,day);
 if(!lunch||!shift)return null;
 const daily=effectiveDayLimit(s,day)-sum(s,day,0,false);
 const month=daily<=0?extraPauseBalance(s,timeAt(day,shift[0])):null;
 const inputs={
  day,shiftStart:timeAt(day,shift[0]),shiftEnd:timeAt(day,shift[1]),lunch,
  budget:Math.floor(month??daily),extra:month!==null,
  logs:s.logs.filter(log=>log.day===day),gap:gapPreference(s,day),
  preference:pauseTrend(s,day).preference,
 };
 dayCache.set(s,inputs);
 return inputs;
}

function slotSeconds(window:WorkWindow,at:number,budget:number){
 return Math.min(SESSION,budget,Math.floor((window.closes-at)/1000));
}
function fits(window:WorkWindow,at:number,seconds:number){
 // Work windows are exact; a millisecond past the latest start is too late.
 return seconds>=MIN_BREAK&&at+seconds*1000<=window.closes;
}
function hasSecondSlot(windows:WorkWindow[],from:number,budget:number){
 if(budget<2*MIN_BREAK)return false;
 const first=windows.find(window=>fits(window,Math.max(window.opens,from),MIN_BREAK));
 if(!first)return false;
 const after=Math.max(first.opens,from)+MIN_BREAK*1000+MIN_PAUSE_GAP;
 return windows.some(window=>fits(window,Math.max(window.opens,after),MIN_BREAK));
}

function scorePlan(windows:WorkWindow[],slots:Slot[],gap:number,usual:number,balancePair:boolean):Plan{
 let cost=(slots.length-1)*EXTRA_PAUSE_COST,longestWork=0,rhythmDistance=0,beforeLunchMargin=true;
 if(balancePair)cost+=Math.abs(slots[0].seconds-slots[1].seconds)/60*UNEVEN_SPLIT_COST;
 for(const window of windows){
  let anchor=window.anchor;
  for(const slot of slots){
   if(slot.window!==window)continue;
   const work=(slot.at-anchor)/MIN;
   cost+=Math.max(0,work-gap)+Math.abs(usual-slot.seconds)/60*DURATION_COST;
   longestWork=Math.max(longestWork,work);
   rhythmDistance+=Math.abs(slot.at-slot.ideal)/MIN;
   anchor=slot.at+slot.seconds*1000;
   if(window.morning&&anchor>window.workEnd-PREFERRED_LUNCH_BUFFER)beforeLunchMargin=false;
  }
  const tail=Math.max(0,(window.workEnd-anchor)/MIN);
  cost+=Math.max(0,tail-gap);
  longestWork=Math.max(longestWork,tail);
 }
 return {slots:[...slots],cost,longestWork,rhythmDistance,beforeLunchMargin};
}

function isBetterPlan(plan:Plan,current:Plan|null){
 if(!current)return true;
 return (plan.cost-current.cost||
  plan.longestWork-current.longestWork||
  plan.rhythmDistance-current.rhythmDistance||
  plan.slots[0].at-current.slots[0].at||
  current.slots[0].seconds-plan.slots[0].seconds)<0;
}

function rankPlans(windows:WorkWindow[],now:number,earliest:number,budget:number,gap:number,usual:number){
 const from=Math.max(now,earliest);
 const normal=budget>=USEFUL_BREAK&&windows.some(window=>fits(window,Math.max(window.opens,from),USEFUL_BREAK));
 const minLength=normal?USEFUL_BREAK:MIN_BREAK;
 const oneOnly=!hasSecondSlot(windows,from,budget);
 const maxCount=oneOnly||!normal?1:Math.min(MAX_SEGMENTS,Math.floor(budget/minLength));
 const best:{any:Plan|null;lunch:Plan|null}={any:null,lunch:null};

 function visit(sequence:WorkWindow[],slots:Slot[],left:number){
  const index=slots.length;
  // When two usual breaks no longer fit the balance, compare a fair share to the longer options.
  const balancePair=sequence.length===2&&budget<2*usual;
  if(index===sequence.length){
   const plan=scorePlan(windows,slots,gap,usual,balancePair);
   if(isBetterPlan(plan,best.any))best.any=plan;
   if(plan.beforeLunchMargin&&isBetterPlan(plan,best.lunch))best.lunch=plan;
   return;
  }
  const window=sequence[index],previous=slots.at(-1);
  const previousEnd=previous?previous.at+previous.seconds*1000:0;
  const start=Math.max(window.opens,earliest,previous?previousEnd+MIN_PAUSE_GAP:0);
  const first=Math.max(from,start);
  const remaining=sequence.length-index-1;
  const max=slotSeconds(window,first,left-remaining*minLength);
  if(max<minLength)return;
  const share=left/(remaining+1);
  const equalShare=balancePair?Math.ceil(share):Math.floor(share/60)*60;
  const lengths=oneOnly||!normal?[max]:[
   Math.min(max,usual),Math.min(max,Math.max(minLength,equalShare)),max,minLength,
  ];
  const anchor=previous?.window===window?previousEnd:window.anchor;
  const ideal=Math.ceil((anchor+gap*MIN)/PREFERENCE_ROUND)*PREFERENCE_ROUND;
  const inWindow=sequence.slice(index).filter(next=>next===window).length;

  for(const seconds of new Set(lengths)){
   if(seconds<minLength)continue;
   const latest=window.closes-seconds*1000;
   const balanced=anchor+(window.workEnd-anchor-seconds*1000)/(inWindow+1);
   const times=[first,ideal,Math.round(balanced/PREFERENCE_ROUND)*PREFERENCE_ROUND,latest];
   if(window.morning)times.push(window.workEnd-PREFERRED_LUNCH_BUFFER-seconds*1000);
   for(const at of new Set(times.map(time=>Math.max(first,Math.min(latest,time))))){
    slots.push({window,start,at,seconds,ideal});
    visit(sequence,slots,left-seconds);
    slots.pop();
   }
  }
 }

 // Enumerate each chronological allocation, including zero breaks in the first window.
 for(let count=1;count<=maxCount;count++){
  if(windows.length===1)visit(Array<WorkWindow>(count).fill(windows[0]),[],budget);
  if(windows.length===2){
   for(let first=0;first<=count;first++){
    visit([...Array<WorkWindow>(first).fill(windows[0]),...Array<WorkWindow>(count-first).fill(windows[1])],[],budget);
   }
  }
 }
 if(best.lunch&&best.any&&best.lunch.cost<=best.any.cost+LUNCH_MARGIN_COST)return best.lunch.slots;
 return best.any?.slots??[];
}

function planStillFits(plan:Slot[],now:number){
 let previousEnd=0;
 for(const slot of plan){
  const at=Math.max(now,slot.at);
  if((previousEnd&&at<previousEnd+MIN_PAUSE_GAP)||!fits(slot.window,at,slot.seconds))return false;
  previousEnd=at+slot.seconds*1000;
 }
 return plan.length>0;
}

/** Rank complete plans on a stable clock, then check every slot against the exact time. */
export function nextPause(s:State,now:number,trend?:PauseTrend){
 if(s.active)return null;
 const day=datekey(new Date(now)),inputs=pauseDay(s,day);
 if(!inputs)return null;
 const {shiftStart,shiftEnd,lunch,budget,extra,gap}=inputs;
 if(now<shiftStart||now>=shiftEnd||budget<MIN_BREAK)return null;
 const last=inputs.logs.reduce((end,log)=>log.end<=now?Math.max(end,log.end):end,0);
 const context=[day,shiftStart,shiftEnd,lunch[0],last,budget].join(':')+(extra?':extra':'');
 const later=s.deferredPause?.context===context?s.deferredPause.after:0;
 const earliest=Math.max(last?last+MIN_PAUSE_GAP:0,later);
 const usual=Math.min(budget,Math.max(180,Math.round(trend?.preference??inputs.preference)*60));
 const windows=legalPauseWindows(s,day).map(([opens,closes])=>{
  const morning=opens<lunch[0];
  return {opens,closes,morning,anchor:Math.max(morning?shiftStart:lunch[1],last),workEnd:morning?lunch[0]:shiftEnd};
 });
 const rankAt=Math.max(shiftStart,last,Math.floor(now/PREFERENCE_ROUND)*PREFERENCE_ROUND);
 const rankContext=context+':'+later;
 let ranked=inputs.ranked;
 if(ranked?.context!==rankContext||ranked.at!==rankAt||ranked.usual!==usual){
  ranked={context:rankContext,at:rankAt,usual,plan:rankPlans(windows.filter(w=>w.closes>rankAt),rankAt,earliest,budget,gap,usual)};
  inputs.ranked=ranked;
 }
 if(!ranked.plan.length)return null;
 const currentWindows=windows.filter(w=>w.closes>now);
 const from=Math.max(now,earliest);
 const rankedFirst=ranked.plan[0];
 const onlyOneLeft=!hasSecondSlot(currentWindows,from,budget);
 const roomForMore=rankedFirst&&onlyOneLeft&&slotSeconds(rankedFirst.window,Math.max(from,rankedFirst.start),budget)>rankedFirst.seconds;
 const plan=planStillFits(ranked.plan,now)&&!roomForMore?ranked.plan:rankPlans(currentWindows,now,earliest,budget,gap,usual);
 const first=plan[0];
 if(!first)return null;
 const {window,start,seconds,ideal}=first,end=window.closes-seconds*1000;
 const preferredStart=Math.min(end,first.at);
 const reminderStart=Math.max(start,Math.min(preferredStart,ideal-REMINDER_LEAD,end-REMINDER_LEAD));
 const openNow=currentWindows.find(w=>now>=Math.max(w.opens,earliest));
 const availableNow=openNow?slotSeconds(openNow,now,budget):0;
 // Keep a last chance in the earlier window if there is no longer room for the main duration.
 const shortNowSeconds=start>now&&openNow&&openNow.opens!==window.opens&&availableNow>=MIN_BREAK&&
  openNow.closes-now<Math.max(USEFUL_BREAK,seconds)*1000?availableNow:null;
 const lastWindow=window.closes===currentWindows.at(-1)?.closes;
 return {day,anchor:window.anchor,context,start,end,closes:window.closes,duration:seconds/60,durationSeconds:seconds,extra,
  preferredStart,reminderStart,lastWindow,maxNowSeconds:start<=now?availableNow:null,shortNowSeconds};
}

export function pauseTargetAt(advice:ReturnType<typeof nextPause>,at:number){
 if(!advice)return undefined;
 return at>=advice.start&&at<=advice.end?advice.durationSeconds:advice.shortNowSeconds??undefined;
}

export function postponePause(s:State,now:number){
 const advice=nextPause(s,now);
 if(!advice)return s;
 const after=(Math.floor(advice.preferredStart/PREFERENCE_ROUND)+1)*PREFERENCE_ROUND;
 return {...s,deferredPause:{context:advice.context,after}};
}

export function adviceClock(time:number){
 const second=new Date(time).getSeconds();
 return shortClock(time)+(second?':'+String(second).padStart(2,'0'):'');
}

export function adviceDuration(seconds:number){
 const minutes=Math.floor(seconds/60),rest=seconds%60;
 return [minutes?minutes+' min':'',rest?rest+' sec':''].filter(Boolean).join(' ');
}
export function smartPauseReminder(s:State,now:number,advice=nextPause(s,now)){
 if(notificationPrefs(s).smart===false||!advice||now<advice.reminderStart||now>advice.end)return null;
 const prev=s.smartNotice;if(prev?.day===advice.day&&(prev.anchor===advice.anchor||now-prev.at<60*MIN))return null;
 return advice;
}
export function shortClock(t:number){const d=new Date(t);return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')}

/** Warn rather than prevent recording an actual pause; unknown lunch is not guessed. */
export function pauseStartWarning(s:State,now:number){
 const day=datekey(new Date(now)),shift=effectiveShiftTimes(s,day);
 if(!shift||workdayStatus(s,now).phase!=='working')return 'Je hebt momenteel geen geplande werktijd.';
 if(now<timeAt(day,shift[0])+BUFFER)return 'Je shift is nog geen 30 minuten bezig.';
 if(now>=timeAt(day,shift[1])-BUFFER)return 'Je shift eindigt binnen 30 minuten.';
 const lunch=lunchTimes(s,day);
 if(lunch&&now>=lunch[0]-BUFFER&&now<lunch[1]+BUFFER)return 'Je zit in de periode waarin je niet mag pauzeren rond de lunch.';
 return null;
}
