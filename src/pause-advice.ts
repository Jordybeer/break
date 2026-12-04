import {effectiveDayLimit,SESSION,datekey,sum,workdayStatus,isPaidFree,isZotteSunday,lunchTimes,effectiveShiftTimes,timeAt,notificationPrefs,type State} from './model';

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
 const gaps:number[]=[],local:number[]=[];
 const recent=[...new Set(s.logs.filter(l=>l.day<day).map(l=>l.day))].sort().reverse().slice(0,20);
 for(const d of recent){
  const lunch=lunchTimes(s,d),shift=effectiveShiftTimes(s,d);
  if(!lunch||!shift)continue;
  const from=timeAt(d,shift[0]),to=timeAt(d,shift[1]);
  const logs=s.logs.filter(l=>l.day===d&&l.end>l.start&&l.start>=from&&l.end<=to).sort((a,b)=>a.start-b.start);
  for(let j=1;j<logs.length;j++){
   const prev=logs[j-1],next=logs[j],gap=(next.start-prev.end)/MIN;
   if(gap<30||gap>180||(next.end>lunch[0]&&prev.start<lunch[1]))continue;
   gaps.push(gap);
   if(s.days[d]?.s===s.days[day]?.s)local.push(gap);
  }
 }
 return gaps.length>=5?Math.max(60,Math.min(150,median(local.length>=5?local:gaps))):90;
}

const MIN_BREAK=120, MAX_SEGMENTS=3;
type WorkWindow={opens:number;closes:number;anchor:number;workEnd:number;morning:boolean};
type Slot={window:WorkWindow;start:number;at:number;seconds:number;softStart:number;ideal:number};

function findSlot(windows:WorkWindow[],notBefore:number,now:number,wanted:number,gap:number,previousEnd=0){
 for(const window of windows){
  const start=Math.max(window.opens,notBefore);
  const earliest=Math.max(start,now);
  const seconds=Math.min(wanted,Math.floor((window.closes-earliest)/1000));
  if(seconds<MIN_BREAK)continue;

  const anchor=Math.max(window.anchor,previousEnd);
  const ideal=Math.ceil((anchor+gap*MIN)/PREFERENCE_ROUND)*PREFERENCE_ROUND;
  const latest=window.closes-seconds*1000;
  let preferable=Math.max(start,latest-PREFERENCE_ROUND);
  if(window.morning){
   const beforeLunch=window.workEnd-PREFERRED_LUNCH_BUFFER-seconds*1000;
   if(beforeLunch>=Math.max(start,ideal-REMINDER_LEAD))preferable=Math.min(preferable,beforeLunch);
  }
  const softStart=Math.max(start,Math.floor(Math.min(ideal,preferable)/PREFERENCE_ROUND)*PREFERENCE_ROUND);
  return {window,start,at:earliest,seconds,softStart,ideal};
 }
 return null;
}

/** Penalize long stretches of work and short fragments. Lunch starts a new work block. */
function planCost(windows:WorkWindow[],slots:Slot[],gap:number,usual:number){
 let cost=(slots.length-1)*6;
 for(const window of windows){
  let anchor=window.anchor;
  for(const slot of slots){
   if(slot.window!==window)continue;
   const work=(slot.at-anchor)/MIN;
   cost+=Math.max(0,work-gap)+work/20;
   cost+=Math.max(0,4-slot.seconds/60)**2*12+Math.abs(usual-slot.seconds)/120;
   cost+=Math.abs(slot.at-Math.max(slot.softStart,slot.start))/MIN/5;
   anchor=slot.at+slot.seconds*1000;
  }
  const tail=(window.workEnd-anchor)/MIN;
  cost+=Math.max(0,tail-gap)+tail/20;
 }
 return cost;
}

/** Compare a longer break with shorter, separated breaks, including starting later. */
export function nextPause(s:State,now:number,trend?:PauseTrend){
 const day=datekey(new Date(now)),w=workdayStatus(s,now),lunch=lunchTimes(s,day),shift=effectiveShiftTimes(s,day);
 if(s.active||w.phase!=='working'||!lunch||!shift)return null;
 const budget=Math.floor(effectiveDayLimit(s,day)-sum(s,day,now));
 if(budget<MIN_BREAK)return null;
 const last=s.logs.filter(l=>l.day===day&&l.end<=now).sort((a,b)=>b.end-a.end)[0];
 const shiftStart=timeAt(day,shift[0]),shiftEnd=timeAt(day,shift[1]);
 const context=[day,shiftStart,shiftEnd,lunch[0],last?.end??0,budget].join(':');
 const later=s.deferredPause?.context===context?s.deferredPause.after:0;
 const windows=legalPauseWindows(s,day).map(([opens,closes])=>{
  const morning=opens<lunch[0];
  return {opens,closes,morning,anchor:Math.max(morning?shiftStart:lunch[1],last?.end??0),workEnd:morning?lunch[0]:shiftEnd};
 }).filter(window=>window.closes>now);
 const earliest=Math.max(last?last.end+MIN_PAUSE_GAP:0,later);
 const gap=gapPreference(s,day);
 const usual=Math.min(budget,Math.max(180,Math.round((trend??pauseTrend(s,day)).preference)*60));
 const longest=findSlot(windows,earliest,now,Math.min(SESSION,budget),gap);
 if(!longest)return null;
 const shortest=findSlot(windows,earliest,now,MIN_BREAK,gap)!;
 const another=findSlot(windows,shortest.at+(MIN_BREAK*1000)+MIN_PAUSE_GAP,now,MIN_BREAK,gap);
 const closingWindow=longest.window===windows.at(-1);
 const urgent=closingWindow&&!another;
 let best=longest,bestCost=Infinity;

 for(let count=1;count<=(another?MAX_SEGMENTS:1)&&count*MIN_BREAK<=budget;count++){
  const lengths=count===1?[urgent?longest.seconds:usual,longest.seconds]:[Math.max(MIN_BREAK,Math.floor(budget/count/60)*60),usual];
  for(const length of new Set(lengths)){
   const first=findSlot(windows,earliest,now,Math.min(SESSION,length,budget-(count-1)*MIN_BREAK),gap)!;
   const latest=first.window.closes-first.seconds*1000;
   const balanced=Math.round((first.window.anchor+(first.window.workEnd-first.window.anchor)/(count+1))/PREFERENCE_ROUND)*PREFERENCE_ROUND;
   const starts=[first.at,first.softStart,balanced];
   for(const candidate of new Set(starts.map(at=>Math.max(first.at,Math.min(latest,at))))){
    const slots=[{...first,at:candidate}];
    let left=budget-first.seconds;
    for(let remaining=count-1;remaining>0;remaining--){
     const previous=slots.at(-1)!;
     const notBefore=previous.at+previous.seconds*1000+MIN_PAUSE_GAP;
     const next=findSlot(windows,notBefore,now,Math.min(SESSION,Math.floor(left/remaining),length),gap,previous.at+previous.seconds*1000);
     if(!next)break;
     next.at=Math.max(next.at,next.softStart);
     slots.push(next);
     left-=next.seconds;
    }
    if(slots.length!==count)continue;
    const cost=planCost(windows,slots,gap,usual);
    if(cost<bestCost){bestCost=cost;best=slots[0]}
   }
  }
 }

 const {window,start,seconds,at,ideal}=best,end=window.closes-seconds*1000;
 const preferredStart=at;
 const reminderStart=Math.max(start,Math.min(preferredStart,ideal-REMINDER_LEAD,end-REMINDER_LEAD));
 return {day,anchor:window.anchor,context,start,end,closes:window.closes,duration:seconds/60,durationSeconds:seconds,
  preferredStart,reminderStart,lastWindow:window===windows.at(-1),
  maxNowSeconds:window===longest.window&&longest.start<=now?longest.seconds:null};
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
