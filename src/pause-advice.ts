import {LIMIT,SESSION,datekey,sum,workdayStatus,isPaidFree,isZotteSunday,type State} from './model';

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
 const budget=Math.floor(Math.max(0,LIMIT-sum(s,day,now))/60);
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
