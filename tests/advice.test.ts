import {materializePushJobs,pushCandidates} from '../src/push-schedule';
import test from 'node:test';
import assert from 'node:assert/strict';
import {initial,type State,budgetSummary,pauseAlertTiming,setAbsence,setLunch,setShiftEnd,setShiftHours,timerStatus,effectiveDayLimit,LIMIT,parseState,toggle} from '../src/model';
import {gapPreference,legalPauseWindows,nextPause,pauseAdvice,pauseTargetAt,pauseTrend,postponePause,smartPauseReminder} from '../src/pause-advice';
const day='2026-12-01', at=(clock:string)=>new Date(day+'T'+clock+':00').getTime();
const base:State={...initial(),days:{[day]:{s:1,shift:'day'}}};
function history(minutes:number[],older:number[]=[]) {
 const s:State={...base,days:{...base.days},logs:[]};
 [...minutes,...older].forEach((v,i)=>{const d=new Date(2026,10,30-i,10),k=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');s.days[k]={s:1,shift:'day'};for(let j=0;j<2;j++){const start=d.getTime()+j*7200000;s.logs.push({id:k+'-'+j,day:k,start,end:start+v*60000})}});return s;
}
test('sparse history uses a neutral preference without claiming learning',()=>{assert.equal(pauseTrend(base,day).learned,false);assert.equal(pauseTrend(base,day).preference,8);assert.ok(pauseAdvice(base,at('13:00')));assert.equal(pauseTrend(history([6,6]),day).learned,false)});
test('recent trends influence the split and actual averages',()=>{const short=history([6,6,6,6,6],[9,9,9,9,9]),long=history([9,9,9,9,9],[6,6,6,6,6]);const a=pauseTrend(short,day),b=pauseTrend(long,day);assert.equal(a.recentMean,360);assert.equal(a.olderMean,540);assert.ok(a.preference<b.preference);assert.ok(a.learned&&a.contextual);assert.ok(pauseAdvice(short,at('12:00'))!.parts.length>pauseAdvice(long,at('12:00'))!.parts.length)});
test('advice never exceeds remaining actual budget, shift time or ten minutes per break',()=>{for(let spent=0;spent<=32;spent++)for(const time of ['08:30','12:00','16:01','16:40','16:51','17:00']){const now=at(time),s={...base,logs:[{id:'a',day,start:now-spent*60000,end:now}]},a=pauseAdvice(s,now);if(a){assert.ok(a.parts.every(p=>p>=2&&p<=10));assert.ok(a.parts.reduce((n,p)=>n+p,0)*60<=LIMIT-spent*60);assert.ok(a.parts.reduce((n,p)=>n+p,0)*60000<=at('17:00')-now)}}});
test('no advice outside shift, on absences, while paused or after exhausting budget',()=>{for(const t of ['07:00','17:00','18:00'])assert.equal(pauseAdvice(base,at(t)),null);assert.equal(pauseAdvice(initial(),at('12:00')),null);assert.equal(pauseAdvice(setAbsence(base,[day],'leave'),at('12:00')),null);assert.equal(pauseAdvice({...base,active:{day,start:at('12:00')}},at('12:00')),null)});
test('outliers do not teach an invalid preference and future/current days are ignored',()=>{const s=history([30,0.2,8,8,8]);s.logs.push({id:'today',day,start:at('09:00'),end:at('10:00')});const t=pauseTrend(s,day);assert.equal(t.preference,8);assert.equal(t.samples,6);assert.ok(t.allMean!>480);assert.equal(t.days,5)});
test('location preference requires sufficient data and ignores leave days',()=>{let s=history([5,5,5,10,10,10]);for(const k of Object.keys(s.days).filter(k=>k!==day).sort().slice(0,3))s.days[k]={s:2,shift:'day'};assert.equal(pauseTrend(s,day).contextual,true);assert.equal(pauseTrend(s,day).preference,5);const recent=Object.keys(s.days).filter(k=>k!==day&&s.days[k].s===1);s=setAbsence(s,[recent[0]],'holiday');assert.equal(pauseTrend(s,day).contextual,false)});

const earlyShift = setLunch(setShiftEnd({
 ...base,
 days:{[day]:{s:1,shift:'early'}},
 logs:[{id:'last',day,start:at('09:30'),end:at('09:38')}],
},day,'12:30'),day,'12:00');

test('an optional duration split respects the seven minutes left on a half day',()=>{
 assert.deepEqual(pauseAdvice(earlyShift,at('10:45'))?.parts,[7]);
});

test('prefer a full break ending at least 45 minutes before lunch when the usual interval allows it',()=>{
 const a=nextPause(earlyShift,at('10:45'))!;
 assert.equal(a.duration,7);
 assert.ok(a.preferredStart>=a.start);
 assert.ok(a.preferredStart+a.duration*60000<=at('11:15'));
 assert.equal(a.end,at('11:23'));
});

test('keep the full break available after the soft pre-lunch preference passes',()=>{
 const a=nextPause(earlyShift,at('11:08')+1000)!;
 assert.equal(a.duration,7);
 assert.ok(a.start<=at('11:08')+1000);
 assert.equal(a.end,at('11:23'));
});

test('keep a useful recommendation when the soft lunch margin is outside the usual interval',()=>{
 const later={...earlyShift,logs:[{id:'last',day,start:at('09:40'),end:at('09:48')}]};
 const a=nextPause(later,at('10:45'))!;
 assert.equal(a.start,at('10:33'));
 assert.ok(a.preferredStart>=a.start&&a.preferredStart<=a.end);
 assert.equal(a.end,at('11:23'));
 assert.equal(a.duration,7);
});

const lateShift = setLunch(setShiftEnd({
 ...base,
 days:{[day]:{s:1,shift:'late'}},
 logs:[
  {id:'first',day,start:at('14:45'),end:at('14:52')},
  {id:'second',day,start:at('16:15'),end:at('16:22')+19000},
  {id:'last',day,start:at('20:21'),end:at('20:30')+51000},
 ],
},day,'22:30'),day,'18:00');

test('a late preferred interval still allows one earlier break within the 05:50 budget',()=>{
 const a=nextPause(lateShift,at('20:31'))!;
 assert.equal(a.start,at('21:15')+51000);
 assert.ok(a.preferredStart>=a.start&&a.preferredStart<=a.end);
 assert.equal(a.end,at('21:54')+10000);
 assert.equal(a.durationSeconds,350);
});

test('late advice shortens a break to the time left before the shift buffer',()=>{
 const advice=nextPause(lateShift,at('21:57'));
 assert.equal(advice?.duration,3);
 assert.equal(advice.end,at('21:57'));
 assert.equal(nextPause(lateShift,at('21:59')),null);
});

test('an earlier break still needs 45 minutes since the previous pause',()=>{
 const later={...lateShift,logs:[
  ...lateShift.logs.slice(0,-1),
  {id:'last',day,start:at('21:06'),end:at('21:15')+51000},
 ]};
 assert.equal(nextPause(later,at('21:16')),null);
});

const workday=setLunch({...base,days:{[day]:{s:1,shift:'early'}}},day,'12:00');
const afterFirst={...workday,logs:[{id:'first-eight',day,start:at('09:39'),end:at('09:46')+34000}]};

test('after a real break, the feasible window is wider than the recommendation',()=>{
 const a=nextPause(afterFirst,at('10:41'))!;
 assert.equal(a.duration,8);
 assert.equal(a.start,at('10:31')+34000);
 assert.equal(a.preferredStart,at('10:50'));
 assert.equal(a.end,at('11:22'));
 const missed=nextPause(afterFirst,at('11:21'))!;
 assert.equal(missed.duration,8);
 assert.equal(missed.end,at('11:22'));
});

test('choose the best remaining work block while keeping a short expiring option usable',()=>{
 const morning=nextPause(afterFirst,at('11:24'))!;
 assert.equal(morning.durationSeconds,360);
 assert.ok(morning.start<=at('11:24'));
 assert.equal(morning.end,at('11:24'));
 const now=at('11:28'),afternoon=nextPause(afterFirst,now)!;
 assert.equal(afternoon.start,at('13:00'));
 assert.ok(afternoon.durationSeconds>=240);
 assert.equal(afternoon.shortNowSeconds,120);
 assert.equal(nextPause(afterFirst,at('11:27')+30_000)?.shortNowSeconds,150);
 assert.equal(pauseTargetAt(afternoon,now),120);
 assert.equal(pauseTargetAt(nextPause(afterFirst,now+1),now+1),undefined);
 assert.equal(nextPause(postponePause(afterFirst,now),now)?.shortNowSeconds,null);
 const jobs=pushCandidates(afterFirst,now).filter(j=>j.kind==='pause');
 assert.equal(jobs.length,1);
 assert.ok(jobs[0].dueAt>=at('13:00'));
 const expired=nextPause(afterFirst,at('11:29'))!;
 assert.equal(expired.start,at('13:00'));
 assert.equal(expired.shortNowSeconds,null);
});

test('Start in a short last chance stores the exact target and replaces the advice job',()=>{
 const now=at('11:28');
 const planned={...afterFirst,notificationPrefs:{leads:[30],session:true,budget:true,shiftLead:0}};
 const before=pushCandidates(planned,now);
 assert.equal(before.filter(job=>job.kind==='pause').length,1);
 const started=toggle(planned,now,pauseTargetAt(nextPause(planned,now),now));
 assert.equal(started.active?.targetSeconds,120);
 const jobs=pushCandidates(started,now);
 assert.equal(jobs.filter(job=>job.kind==='pause').length,0);
 assert.ok(jobs.some(job=>job.kind==='timer'&&job.dueAt===now+90_000));
});

test('lunch resets the preference clock and the 30-minute lunch buffer defines availability',()=>{
 for(const now of ['11:34','13:00']){
  const a=nextPause(afterFirst,at(now))!;
  assert.equal(a.start,at('13:00'));
  assert.ok(a.preferredStart>=at('13:00')&&a.preferredStart<=a.end);
  assert.equal(a.end,at('15:52'));
 }
 const changed=nextPause(setLunch(afterFirst,day,'12:25'),at('13:00'))!;
 assert.equal(changed.start,at('13:25'));
 assert.ok(changed.preferredStart>=at('13:25')&&changed.preferredStart<=changed.end);
});

test('prefer the typical recorded day over an unusual but valid duration',()=>{
 const t=pauseTrend(history([5,5,5,5,10]),day);
 assert.equal(t.preference,5);
 assert.equal(t.samples,10);
 assert.equal(t.learned,true);
});


test('learn a robust working gap without learning from the time spanning lunch',()=>{
 let s=workday;
 for(const d of ['2026-11-23','2026-11-24','2026-11-25','2026-11-26','2026-11-27']){
  const time=(clock:string)=>new Date(d+'T'+clock+':00').getTime();
  s=setLunch({...s,days:{...s.days,[d]:{s:1,shift:'early'}},logs:[...s.logs,
   {id:d+'-a',day:d,start:time('09:00'),end:time('09:05')},
   {id:d+'-b',day:d,start:time('10:05'),end:time('10:10')},
   {id:d+'-c',day:d,start:time('13:00'),end:time('13:05')},
  ]},d,'12:00');
 }
 assert.equal(gapPreference(workday,day),90);
 assert.equal(gapPreference(s,day),60);
 assert.equal(nextPause(s,at('13:00'))?.preferredStart,at('13:30'));
});

test('a short day preserves the exact 7:03 and under two minutes gets no proposal',()=>{
 const half=setShiftEnd({...workday,logs:[{id:'half',day,start:at('09:30'),end:at('09:38')-3000}]},day,'12:30');
 assert.equal(effectiveDayLimit(half,day),900);
 assert.equal(nextPause(half,at('10:45'))?.durationSeconds,423);
 assert.equal(nextPause(half,at('10:45'))?.end,at('11:22')+57000);
 const almostEmpty={...workday,logs:[{id:'used',day,start:at('09:00'),end:at('09:28')+1000}]};
 assert.equal(nextPause(almostEmpty,at('10:45')),null);
});

test('every recommendation on early, normal and late shifts fits its full hard interval',()=>{
 for(const [shift,lunch] of [['early','12:00'],['day','12:30'],['late','18:00']] as const){
  const state=setLunch({...base,days:{[day]:{s:1,shift}}},day,lunch);
  for(let now=at('07:30');now<=at('22:00');now+=3*60000){
   const a=nextPause(state,now);
   if(!a)continue;
   assert.ok(a.duration>=2&&a.duration<=10);
   assert.ok(Math.max(a.start,now)<=a.end);
   assert.ok(a.start<=a.preferredStart&&a.preferredStart<=a.end);
   assert.ok(a.start<=a.reminderStart&&a.reminderStart<=a.preferredStart);
   assert.ok(legalPauseWindows(state,day).some(([opens,closes])=>a.start>=opens&&a.end+a.duration*60000===closes));
  }
 }
});

test('expose the full ten minutes at the last useful opportunity',()=>{
 const state={...workday,logs:[
  {id:'first',day,start:at('09:45'),end:at('09:54')+3000},
  {id:'last',day,start:at('14:44')+37000,end:at('14:52')+37000},
 ]};
 const advice=nextPause(state,at('15:45'))!;
 assert.equal(advice.durationSeconds,600);
 assert.equal(advice.end,at('15:50'));
 assert.equal(advice.end+advice.durationSeconds*1000,at('16:00'));
 const later=postponePause(state,at('15:45'));
 assert.equal(nextPause(later,at('15:45'))?.preferredStart,at('15:50'));
 const laterAgain=postponePause(later,at('15:45'));
 assert.equal(nextPause(laterAgain,at('15:45'))?.durationSeconds,300);
 assert.equal(nextPause(postponePause(laterAgain,at('15:45')),at('15:45')),null);
});

test('a small late balance is useful in one exact pause and Later replaces the advice job',()=>{
 const state=setLunch(setShiftEnd({...base,days:{[day]:{s:1,shift:'late'}},logs:[
  {id:'first',day,start:at('14:30'),end:at('14:40')},
  {id:'second',day,start:at('16:00'),end:at('16:10')},
  {id:'last',day,start:at('19:25'),end:at('19:30')+8000},
 ]},day,'23:30'),day,'18:00');
 const now=at('20:38'),initialAdvice=nextPause(state,now)!;
 assert.equal(initialAdvice.durationSeconds,292);
 const pending=pushCandidates(state,now).find(job=>job.kind==='pause');
 assert.ok(pending);
 const deferred=postponePause(state,now);
 const later=nextPause(deferred,now)!;
 assert.ok(later.preferredStart>initialAdvice.preferredStart);
 assert.ok(later.start>now&&later.durationSeconds<=292);
 const updated=pushCandidates(deferred,now).filter(job=>job.kind==='pause');
 assert.equal(updated.length,1);
 assert.equal(updated[0].key,pending.key);
 assert.ok(updated[0].dueAt>pending.dueAt);
 assert.equal(smartPauseReminder(deferred,pending.dueAt),null);
 const original=materializePushJobs([pending],{},now,()=> 'original');
 const replacement=materializePushJobs(updated,original.keys,now,()=> 'unexpected');
 assert.equal(replacement.jobs[0].id,original.jobs[0].id);
 assert.equal(replacement.jobs[0].dueAt,updated[0].dueAt);
 const started=toggle({...state,notificationPrefs:{leads:[30],session:true,budget:true,smart:true,shiftLead:0}},now,initialAdvice.durationSeconds);
 assert.equal(parseState(JSON.stringify(started)).active?.targetSeconds,292);
 assert.ok(pushCandidates(started,now).some(job=>job.kind==='timer'&&job.dueAt===now+262_000));
 assert.equal(nextPause(parseState(JSON.stringify(deferred)),now)?.start,later.start);
});

test('actual finish and a lunch edit invalidate the deferred recommendation and still apply spacing',()=>{
 const now=at('10:41'),deferred=postponePause(afterFirst,now);
 const old=nextPause(deferred,now)!;
 const finished={...deferred,logs:[...deferred.logs,{id:'actual',day,start:now,end:at('10:45')+17000}]};
 const recalculated=nextPause(finished,at('10:46'))!;
 assert.equal(recalculated.start,at('13:00'));
 const adjusted=setLunch(finished,day,'12:25');
 assert.equal(nextPause(adjusted,at('13:05'))?.start,at('13:25'));
 assert.ok((nextPause(adjusted,at('10:46'))?.start??Infinity)>=at('11:30')+17000);
 assert.notEqual(recalculated.context,old.context);
});

test('spread a scarce balance over two usable breaks when the shift still runs until 19:00',()=>{
 const now=at('12:10'),last=now-85*60_000-1000;
 const planned=setLunch(setShiftHours({...base,notificationPrefs:{leads:[30],session:true,budget:true,shiftLead:0}},day,'09:00','19:00'),day,'14:45');
 const state={...planned,logs:[
  {id:'first',day,start:at('09:37'),end:at('09:46')},
  {id:'last',day,start:last-574_500,end:last},
 ]};
 const balance=Math.floor(timerStatus(state,now).remaining);
 assert.equal(balance,685);
 const advice=nextPause(state,now)!;
 assert.ok(advice.start<=now&&advice.end>=now);
 assert.ok(advice.durationSeconds>=300&&advice.durationSeconds<=360,
  'first break should be roughly half the small balance, got '+advice.durationSeconds+' seconds');
 const started=toggle(state,now,pauseTargetAt(advice,now));
 assert.equal(started.active?.targetSeconds,advice.durationSeconds);
 assert.ok(pushCandidates(started,now).some(job=>job.kind==='timer'&&job.dueAt===now+(advice.durationSeconds-30)*1000));
 const finished=toggle(started,now+advice.durationSeconds*1000);
 const next=nextPause(finished,at('15:55'))!;
 assert.equal(next.durationSeconds,balance-advice.durationSeconds);
 assert.ok(next.start>=at('15:45')&&next.end+next.durationSeconds*1000<=at('18:30'));
});

test('show the remaining pre-lunch break when the main recommendation starts in the afternoon',()=>{
 const today='2026-12-12',onDay=(day:string,time:string)=>new Date(day+'T'+time).getTime();
 const at=(time:string)=>onDay(today,time);
 const now=at('11:24:00'),last=now-65*60_000-37_000;
 const s=setLunch(setShiftHours({...initial(),days:{[today]:{s:1,shift:'day'}},
  notificationPrefs:{leads:[30],session:true,budget:true,shiftLead:0}},today,'09:00','17:00'),today,'12:00');
 s.logs.push({id:'first',day:today,start:last-395_000,end:last});
 for(const day of ['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11']){
  s.days[day]={s:1,shift:'day'};
  s.lunches![day]='12:30';
  for(const start of [onDay(day,'09:30:00'),onDay(day,'10:37:00')]){
   s.logs.push({id:String(start),day,start,end:start+7*60_000});
  }
 }

 assert.equal(timerStatus(s,now).remaining,1405);
 const advice=nextPause(s,now)!;
 assert.equal(advice.start,at('13:00:00'));
 assert.equal(advice.preferredStart,at('13:30:00'));
 assert.equal(advice.durationSeconds,420);
 assert.equal(advice.shortNowSeconds,360);
 assert.equal(nextPause(s,now+30_000)?.shortNowSeconds,330);
 assert.equal(nextPause(s,at('11:28:00'))?.shortNowSeconds,120);
 assert.equal(nextPause(s,at('11:28:00')+1)?.shortNowSeconds,null);
 assert.equal(nextPause(postponePause(s,now),now)?.shortNowSeconds??null,null);

 const suggestions=pushCandidates(s,now).filter(job=>job.kind==='pause');
 assert.equal(suggestions.length,1);
 assert.ok(suggestions[0].dueAt>=at('13:00:00'));
 const active=toggle(s,now,pauseTargetAt(advice,now));
 assert.equal(active.active?.targetSeconds,360);
 assert.ok(pushCandidates(active,now).some(job=>job.kind==='timer'&&job.dueAt===now+330_000));
});

const extraDay='2026-12-15',previousDay='2026-12-14';
const onDay=(day:string,time:string)=>new Date(day+'T'+time).getTime();
const extraNow=onDay(extraDay,'14:10:00');
function extraFixture(room:number,spent=1800){
 const s=setLunch({...initial(),days:{
  [previousDay]:{s:1,shift:'day'},[extraDay]:{s:1,shift:'day'},'2026-12-16':{s:1,shift:'day'},
 },notificationPrefs:{leads:[30],session:true,budget:true,shiftLead:0}},extraDay,'12:00');
 const start=onDay(previousDay,'10:00:00');
 s.logs=[
  {id:'month',day:previousDay,start,end:start+(1800-room)*1000},
  {id:'p1',day:extraDay,start:onDay(extraDay,'09:40:00'),end:onDay(extraDay,'09:50:00')},
  {id:'p2',day:extraDay,start:onDay(extraDay,'10:40:00'),end:onDay(extraDay,'10:50:00')},
  {id:'p3',day:extraDay,start:onDay(extraDay,'13:00:00'),end:onDay(extraDay,'13:00:00')+(spent-1200)*1000},
 ];
 return s;
}
test('after 30 minutes, an extra proposal uses only earned month room and Start uses its exact target',()=>{
 const s=extraFixture(423.5);
 const advice=nextPause(s,extraNow);
 assert.ok(advice?.extra,'should show an explicitly extra proposal');
 assert.equal(advice.durationSeconds,423);
 assert.ok(advice.end+423_000<=onDay(extraDay,'16:30:00'));
 assert.ok(pushCandidates(s,onDay(extraDay,'13:11:00')).some(job=>job.kind==='pause'&&/extra pauze/.test(job.body)));
 const target=pauseTargetAt(advice,extraNow);
 const active=toggle(s,extraNow,target,advice.extra);
 const restored=parseState(JSON.stringify(active));
 assert.equal(restored.active?.targetSeconds,423);
 assert.equal(restored.active?.extra,true);
 assert.equal(timerStatus(restored,extraNow).remaining,423.5);
 assert.equal(pauseAlertTiming(restored,extraNow)?.deadline,423);
 const jobs=pushCandidates(restored,extraNow);
 assert.ok(jobs.some(job=>job.kind==='timer'&&job.dueAt===extraNow+393_000&&/voorgestelde pauze/.test(job.body)));
 assert.ok(!jobs.some(job=>job.dueAt===extraNow));
 const logged=toggle(restored,extraNow+423_000);
 assert.equal(budgetSummary(logged,new Date(extraNow),extraNow+423_000).balance,.5);
 assert.equal(nextPause(logged,onDay(extraDay,'15:30:00')),null);
});
test('extra advice respects exhausted month room, the two minute threshold and the daily allowance first',()=>{
 assert.equal(nextPause(extraFixture(0),extraNow),null);
 assert.equal(nextPause(extraFixture(119.999),extraNow),null);
 assert.equal(nextPause(extraFixture(120),extraNow)?.durationSeconds,120);
 assert.equal(nextPause(extraFixture(423.5,2104),extraNow),null);
 assert.equal(nextPause(extraFixture(423.5,1920),extraNow)?.durationSeconds,303);
 assert.equal(nextPause(extraFixture(1200),onDay(extraDay,'15:50:00'))?.durationSeconds,600);
 const lastMonth=extraFixture(423.5);
 delete lastMonth.days[previousDay];
 lastMonth.days['2026-11-30']={s:1,shift:'day'};
 const oldStart=onDay('2026-11-30','10:00:00');
 lastMonth.logs[0]={id:'old',day:'2026-11-30',start:oldStart,end:oldStart+1_376_500};
 assert.equal(nextPause(lastMonth,extraNow),null);
 assert.equal(nextPause(extraFixture(423.5,1799),extraNow),null);
 const normal=nextPause(extraFixture(423.5,1500),extraNow);
 assert.equal(normal?.durationSeconds,300);
 assert.equal(normal?.extra,false);

 const half=setLunch(setShiftEnd(extraFixture(423.5),extraDay,'12:30'),extraDay,'12:00');
 half.logs=half.logs.filter(log=>log.day!==extraDay);
 half.logs.push({id:'half',day:extraDay,start:onDay(extraDay,'09:15:00'),end:onDay(extraDay,'09:30:00')});
 assert.equal(effectiveDayLimit(half,extraDay),900);
 assert.equal(nextPause(half,onDay(extraDay,'11:00:00')),null);
});
