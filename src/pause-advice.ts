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

/** Find the first usable interval, then choose a comfortable point inside it. */
export function nextPause(s:State,now:number,trend?:PauseTrend){
 const day=datekey(new Date(now)),w=workdayStatus(s,now),lunch=lunchTimes(s,day),shift=effectiveShiftTimes(s,day);
 if(s.active||w.phase!=='working'||!lunch||!shift)return null;
 const remaining=Math.floor((effectiveDayLimit(s,day)-sum(s,day,now))/60);
 if(remaining<2)return null;
 const last=s.logs.filter(l=>l.day===day&&l.end<=now).sort((a,b)=>b.end-a.end)[0];
 const preference=trend??pauseTrend(s,day);
 const durationWanted=Math.min(SESSION/60,remaining,Math.max(3,Math.round(preference.preference)));
 for(const [opens,closes] of legalPauseWindows(s,day)){
  const start=Math.max(opens,last?last.end+MIN_PAUSE_GAP:opens);
  const duration=Math.min(durationWanted,Math.floor((closes-Math.max(start,now))/MIN));
  if(duration<2)continue;
  const end=closes-duration*MIN;

  // Lunch and completed pauses start a new block of planned working time.
  const afterLunch=opens>=lunch[1];
  const anchor=Math.max(timeAt(day,shift[0]),last?.end??0,afterLunch?lunch[1]:0);
  const ideal=Math.ceil((anchor+gapPreference(s,day)*MIN)/PREFERENCE_ROUND)*PREFERENCE_ROUND;

  // Reserve one rounding step when there is room. Keep the 45-minute lunch margin
  // when it falls in the usual preference interval, without narrowing availability.
  let preferredEnd=Math.max(start,end-PREFERENCE_ROUND);
  const lunchMargin=lunch[0]-PREFERRED_LUNCH_BUFFER-duration*MIN;
  if(!afterLunch&&lunchMargin>=Math.max(start,ideal-REMINDER_LEAD))preferredEnd=Math.min(preferredEnd,lunchMargin);
  const preferredStart=Math.max(start,Math.floor(Math.min(ideal,preferredEnd)/PREFERENCE_ROUND)*PREFERENCE_ROUND);
  const reminderStart=Math.max(start,Math.min(preferredStart,ideal-REMINDER_LEAD,end-REMINDER_LEAD));
  return {day,anchor,start,end,duration,preferredStart,reminderStart};
 }
 return null;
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
