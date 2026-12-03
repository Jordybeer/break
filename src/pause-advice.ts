import {effectiveDayLimit,SESSION,datekey,sum,workdayStatus,isPaidFree,isZotteSunday,lunchTimes,effectiveShiftTimes,timeAt,notificationPrefs,type State} from './model';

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
 let total=0,weight=0;
 for(const [i,k] of usable.entries()){
  const values=byDay.get(k)!.filter(v=>v>=60&&v<=SESSION);
  const w=i<5?3:1;
  total+=w*values.reduce((a,b)=>a+b,0)/values.length;weight+=w;
 }
 const preference=learned?Math.max(3,Math.min(10,total/weight/60)):8;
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
export function legalPauseWindows(s:State,day:string):[number,number][]{
 const shift=effectiveShiftTimes(s,day),lunch=lunchTimes(s,day);
 if(!shift||!lunch)return [];
 const start=timeAt(day,shift[0])+BUFFER,end=timeAt(day,shift[1])-BUFFER;
 return [[start,Math.min(end,lunch[0]-BUFFER)],[Math.max(start,lunch[1]+BUFFER),end]].filter(([a,b])=>b>a) as [number,number][];
}
/** Learn intervals only from days with explicitly recorded lunch and shift. Exclude gaps spanning lunch. */
export function gapPreference(s:State,day:string){
 const gaps:{gap:number;weight:number}[]=[];
 const recent=[...new Set(s.logs.filter(l=>l.day<day).map(l=>l.day))].sort().reverse().slice(0,20);
 for(const [i,d] of recent.entries()){
  const lunch=lunchTimes(s,d);if(!lunch)continue;
  const logs=s.logs.filter(l=>l.day===d&&l.end>l.start).sort((a,b)=>a.start-b.start);
  for(let j=1;j<logs.length;j++){const prev=logs[j-1],next=logs[j],gap=(next.start-prev.end)/MIN;
   if(gap>=30&&gap<=180&&(next.start<=lunch[0]||prev.end>=lunch[1]))gaps.push({gap,weight:(i<5?3:1)*(s.days[d]?.s===s.days[day]?.s?2:1)});
  }
 }
 return gaps.length>=5?Math.max(60,Math.min(150,gaps.reduce((a,g)=>a+g.gap*g.weight,0)/gaps.reduce((a,g)=>a+g.weight,0))):90;
}
export function nextPause(s:State,now:number,trend?:PauseTrend){
 const day=datekey(new Date(now)),w=workdayStatus(s,now),lunch=lunchTimes(s,day),shift=effectiveShiftTimes(s,day);
 if(s.active||w.phase!=='working'||!lunch||!shift)return null;
 const remaining=Math.floor((effectiveDayLimit(s,day)-sum(s,day,now))/60);if(remaining<2)return null;
 const last=s.logs.filter(l=>l.day===day&&l.end<=now).sort((a,b)=>b.end-a.end)[0];
 const preference=trend??pauseTrend(s,day),duration=Math.min(10,remaining,Math.max(3,Math.round(preference.preference)));
 const gap=gapPreference(s,day)+(last?Math.max(-10,Math.min(10,((last.end-last.start)/MIN-7)*2)):0);
 const round=(t:number)=>Math.ceil(t/(5*MIN))*5*MIN;
 let fallback:{day:string;anchor:number;start:number;end:number;duration:number}|null=null;
 for(const [a,b] of legalPauseWindows(s,day)){
  if(b<=now)continue;
  const afterLunch=a>=lunch[1],anchor=Math.max(timeAt(day,shift[0]),last?.end??0,afterLunch?lunch[1]:0);
  const preferred=round(Math.max(a,anchor+gap*MIN));
  const minimumStart=Math.max(a,anchor+45*MIN);
  let earliest=Math.max(minimumStart,preferred-10*MIN);
  let latest=Math.min(b-duration*MIN,preferred+10*MIN);
  if(!afterLunch){
   const preferredLatest=Math.min(latest,lunch[0]-PREFERRED_LUNCH_BUFFER-duration*MIN);
   if(preferredLatest>=Math.max(earliest,now))latest=preferredLatest;
  }
  if(now>latest&&now>=earliest){const retry=Math.max(a,earliest,Math.floor(now/(5*MIN))*5*MIN);earliest=retry;latest=Math.min(b-duration*MIN,retry+15*MIN)}
  if(latest>=earliest&&latest>=now)return {day,anchor,start:earliest,end:latest,duration};
  if(fallback)continue;

  // Keep one alternative in case no preferred interval fits.
  const firstStart=Math.ceil(minimumStart/MIN)*MIN;
  const fallbackDuration=Math.min(duration,Math.floor((b-Math.max(now,firstStart))/MIN));
  if(fallbackDuration<2)continue;
  const lastStart=b-fallbackDuration*MIN;
  fallback={day,anchor,start:Math.max(firstStart,lastStart-10*MIN),end:lastStart,duration:fallbackDuration};
 }
 return fallback;
}
export function smartPauseReminder(s:State,now:number,advice=nextPause(s,now)){
 if(notificationPrefs(s).smart===false||!advice||now<advice.start||now>advice.end)return null;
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
