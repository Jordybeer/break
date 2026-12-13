import test from 'node:test';
import assert from 'node:assert/strict';
import {initial,parseState,KEY,sum,stats,toggle,cycle,bulk,shiftWeek,compensate,dueAlerts,validLog,weeksFor} from '../src/model';
const t=new Date(2026,11,1,10,0).getTime(), day='2026-12-01', next='2026-12-02', month=new Date(2026,11,1);
test('legacy storage round-trips all fields, including active and extras',()=>{const legacy={...initial(),active:{day,start:t},logs:[{id:'a',day,start:t-600000,end:t-300000}],days:{[day]:{s:2,shift:'day'}},weeks:{[day]:'day'},alerts:['8.5'],futureField:{keep:true}};assert.equal(KEY,'break-local-v1');assert.deepEqual(parseState(JSON.stringify(legacy)),legacy);assert.throws(()=>parseState('{bad'));assert.throws(()=>parseState('{"logs":null}'))});
test('timer resumes from timestamps, not ticks',()=>{const a=toggle(initial(),t);const restored=parseState(JSON.stringify(a));assert.equal(sum(restored,day,t+525000),525);const b=toggle(restored,t+525000);assert.equal(b.active,null);assert.equal(b.logs.length,1);assert.equal(sum(b,day,t+900000),525)});
test('calendar cycle and bulk preserve assigned office days',()=>{let s=cycle(initial(),day,day);assert.equal(s.days[day].s,1);s=cycle(s,day,day);assert.equal(s.days[day].s,2);s=bulk(s,[day,next],day);assert.equal(s.days[day].s,2);assert.equal(s.days[next].s,1);s=shiftWeek(s,day,[day,next],'late');assert.equal(s.days[day].shift,'late');s=cycle(s,day,day);assert.equal(s.days[day],undefined);assert.equal(weeksFor(month)[0][0],null)});
test('zero-break worked day, future exclusion and debt compensation',()=>{const s={...initial(),days:{'2026-11-30':{s:1,shift:'day'},[day]:{s:1,shift:'day'},[next]:{s:2,shift:'day'}},logs:[{id:'1',day,start:t-2280000,end:t}] } as ReturnType<typeof initial>;const a=stats(s,month,t);assert.equal(a.avg,2280);assert.equal(a.balance,-480);assert.deepEqual(a.future,[next]);assert.equal(compensate(a.balance,4),1680);const b=stats(s,month,t+86400000);assert.equal(b.past.length,2);assert.equal(b.avg,1140)});
test('alerts trigger at exact thresholds and are deduplicated',()=>{const s=toggle(initial(),t);assert.deepEqual(dueAlerts(s,t+509000),[]);assert.equal(dueAlerts(s,t+510000)[0][0],'8.5');s.alerts=['8.5'];assert.deepEqual(dueAlerts(s,t+600000).map(x=>x[0]),['9.5','10'])});
test('corrections reject overlaps and future timestamps',()=>{const s={...initial(),logs:[{id:'1',day,start:t-200000,end:t-100000}]};assert.equal(validLog(s,{id:'2',day,start:t-150000,end:t-50000},t),false);assert.equal(validLog(s,{id:'2',day,start:t-50000,end:t+1000},t),false);assert.equal(validLog(s,{id:'1',day,start:t-180000,end:t-90000},t),true)});

import {budgetSummary,timerStatus} from '../src/model';
test('unfinished today never earns reserve; projection includes remaining today',()=>{const s={...initial(),days:{[day]:{s:1,shift:'day'},[next]:{s:2,shift:'day'}}} as ReturnType<typeof initial>;const a=budgetSummary(s,month,t);assert.equal(a.balance,0);assert.equal(a.project,1800);const b=budgetSummary(s,month,t+86400000);assert.equal(b.balance,1800)});
test('today overshoot consumes reserve immediately',()=>{const s={...initial(),logs:[{id:'a',day,start:t-2280000,end:t}]};assert.equal(budgetSummary(s,month,t).balance,-480)});
test('countdown changes live and uses tighter daily limit',()=>{const s=toggle(initial(),t);assert.equal(timerStatus(s,t+522000).displayLeft,78);assert.equal(timerStatus(s,t+522000).urgent,true);const b={...s,logs:[{id:'a',day,start:t-1700000,end:t}]};assert.equal(timerStatus(b,t+60000).displayLeft,40);assert.equal(timerStatus(b,t+100000).over,true)});

test('short remaining budget advances warnings before ten minutes',()=>{const s={...toggle(initial(),t),logs:[{id:'a',day,start:t-1700000,end:t}]};assert.equal(dueAlerts(s,t+9000).length,0);assert.equal(dueAlerts(s,t+10000)[0][0],'8.5');assert.equal(dueAlerts({...s,alerts:['8.5']},t+70000)[0][0],'9.5');assert.equal(dueAlerts({...s,alerts:['8.5','9.5']},t+100000)[0][0],'budget')});

import {workdayStatus} from '../src/model';
test('workday counters use planned local shift and last completed break',()=>{const d='2026-12-01',at=(v:string)=>new Date(d+'T'+v+':00').getTime(),s={...initial(),days:{[d]:{s:1 as const,shift:'early' as const}}};assert.equal(workdayStatus(s,at('07:30')).phase,'before');assert.equal(workdayStatus(s,at('07:30')).remaining,1800);assert.equal(workdayStatus(s,at('09:00')).since,3600);assert.equal(workdayStatus(s,at('15:50')).remaining,2400);const withLog={...s,logs:[{id:'one',day:d,start:at('14:50'),end:at('15:00')}]};assert.equal(workdayStatus(withLog,at('15:50')).since,3000);assert.equal(workdayStatus(withLog,at('17:00')).phase,'done');assert.equal(workdayStatus(withLog,at('17:00')).since,5400);assert.equal(workdayStatus(initial(),at('15:50')).remaining,null)});
test('unplanned day with a log can show time since break but not end of work',()=>{const d='2026-12-01',t=new Date(d+'T15:00:00').getTime();const s={...initial(),logs:[{id:'one',day:d,start:t-600000,end:t}]};assert.equal(workdayStatus(s,t+60000).since,60);assert.equal(workdayStatus(s,t+60000).endLabel,null)});

import {workMinutes} from '../src/model';
test('workday labels update only at minute boundaries and do not show zero before shift end',()=>{assert.equal(workMinutes(3599),'59 min');assert.equal(workMinutes(3600),'1u 00m');assert.equal(workMinutes(61,true),'2 min');assert.equal(workMinutes(1,true),'1 min');assert.equal(workMinutes(0,true),'0 min');assert.equal(workMinutes(119),'1 min')});

import {plannedWorkday,setAbsence,leavePeriodDays} from '../src/model';
test('absence overlays preserve the original shift and do not earn reserve or inflate future workdays',()=>{let s=cycle(initial(),day,day);s=cycle(s,day,day);s=cycle(s,next,day);s=setAbsence(s,[day,next],'leave');assert.equal(s.days[day].s,2);assert.equal(plannedWorkday(s,day),false);assert.equal(stats(s,month,t).past.length,0);assert.equal(stats(s,month,t).future.length,0);assert.equal(budgetSummary(s,month,t+86400000).balance,0);assert.equal(workdayStatus(s,t).remaining,null);assert.equal(cycle(s,day,day),s);assert.equal(bulk(s,[day,next],day),s);s=setAbsence(s,[day],'holiday');assert.equal(s.absences?.[day],'holiday');s=setAbsence(s,[day],null);assert.equal(plannedWorkday(s,day),true);assert.equal(s.days[day].s,2);assert.equal(workdayStatus(s,t).phase,'working')});
test('existing recorded work on an absence is not erased or hidden from stats',()=>{const s=setAbsence({...initial(),logs:[{id:'one',day,start:t-600000,end:t}]},[day],'holiday');assert.equal(stats(s,month,t).total,600);assert.equal(stats(s,month,t).past.length,1);assert.equal(s.logs.length,1)});
test('absence metadata survives local roundtrip, invalid values fail safely',()=>{const s=setAbsence(initial(),[day],'leave');assert.deepEqual(parseState(JSON.stringify(s)),s);assert.throws(()=>parseState(JSON.stringify({...s,absences:{[day]:'bad'}})));assert.throws(()=>parseState(JSON.stringify({...s,absences:{'2026-02-31':'leave'}})))});

import {shiftTimes,weekPreset,isPaidFree,weekWorkKeys} from '../src/model';
test('all supplied shift hours and zotte weekday boundaries are exact',()=>{assert.deepEqual(shiftTimes('early','2026-12-07'),['08:00','16:30']);assert.deepEqual(shiftTimes('day','2026-12-07'),['08:30','17:00']);assert.deepEqual(shiftTimes('late','2026-12-07'),['13:30','22:00']);const expected=[['10:00','19:00'],['10:30','19:00'],null,['10:30','19:00'],['10:30','19:00'],['08:30','17:00'],null];const keys=Array.from({length:7},(_,i)=>'2026-12-'+String(i+7).padStart(2,'0'));keys.forEach((k,i)=>assert.deepEqual(shiftTimes('zotte',k),expected[i]));assert.deepEqual(weekWorkKeys(keys,'zotte'),[keys[0],keys[1],keys[3],keys[4],keys[5]])});
test('zotte paid Wednesday preserves existing location without earning reserve; bulk includes Saturday',()=>{const keys=Array.from({length:7},(_,i)=>'2026-12-'+String(i+7).padStart(2,'0')),first=keys[0],wed=keys[2],sat=keys[5];let s=cycle(initial(),wed,first);s=cycle(s,wed,first);s=shiftWeek(s,first,keys,'zotte');assert.equal(isPaidFree(s,wed),true);assert.equal(s.days[wed].s,2);assert.equal(plannedWorkday(s,wed),false);assert.equal(cycle(s,wed,first),s);assert.equal(workdayStatus(s,new Date(wed+'T12:00:00').getTime()).remaining,null);assert.equal(budgetSummary(s,month,new Date('2026-12-10T12:00:00').getTime()).balance,0);s=bulk(s,weekWorkKeys(keys,'zotte'),first);assert.equal(plannedWorkday(s,sat),true);assert.equal(workdayStatus(s,new Date(sat+'T12:00:00').getTime()).endLabel,'17:00');assert.equal(keys.filter(k=>plannedWorkday(s,k)).length,5);s=shiftWeek(s,first,keys,'day');assert.equal(plannedWorkday(s,wed),true);assert.equal(s.days[wed].s,2)});
test('correct late and zotte Monday end times drive live counters',()=>{let s=cycle(initial(),'2026-12-07','2026-12-07');s=shiftWeek(s,'2026-12-07',['2026-12-07'],'late');assert.equal(workdayStatus(s,new Date('2026-12-07T21:00:00').getTime()).remaining,3600);s=shiftWeek(s,'2026-12-07',['2026-12-07'],'zotte');assert.equal(workdayStatus(s,new Date('2026-12-07T09:30:00').getTime()).remaining,1800);assert.equal(workdayStatus(s,new Date('2026-12-07T18:00:00').getTime()).remaining,3600)});

import {wholeWeek,effectiveAbsence,isDormantSaturday} from '../src/model';
test('explicit shift edits synchronize a complete week over month and year boundaries',()=>{let s=cycle(initial(),'2026-12-31','2026-12-28');s=cycle(s,'2027-01-02','2027-01-01');s=shiftWeek(s,'2026-12-28',['2026-12-31'],'zotte');assert.equal(weekPreset(s,'2027-01-01'),'zotte');assert.equal(s.days['2027-01-02'].shift,'zotte');assert.equal(s.days['2026-12-31'].s,1);assert.equal(wholeWeek('2027-01-01').at(0),'2026-12-28');s=shiftWeek(s,'2027-01-01',['2027-01-01'],'late');assert.equal(weekPreset(s,'2026-12-31'),'late');assert.equal(s.days['2026-12-31'].shift,'late')});
test('paid Wednesday suppresses leave without deleting it; explicit holiday remains',()=>{let s=setAbsence(initial(),['2026-12-09'],'leave');s=shiftWeek(s,'2026-12-07',[],'zotte');assert.equal(effectiveAbsence(s,'2026-12-09'),undefined);assert.equal(s.absences?.['2026-12-09'],'leave');assert.equal(setAbsence(s,['2026-12-09'],'leave'),s);s=shiftWeek(s,'2026-12-07',[],'day');assert.equal(effectiveAbsence(s,'2026-12-09'),'leave');s=shiftWeek(s,'2026-12-07',[],'zotte');s=setAbsence(s,['2026-12-09'],'holiday');assert.equal(effectiveAbsence(s,'2026-12-09'),'holiday')});
test('zotte-only Saturday is reversible and does not inflate workdays after shift change',()=>{const sat='2026-12-12',mon='2026-12-07';let s=shiftWeek(initial(),mon,[],'zotte');s=cycle(s,sat,mon);s=cycle(s,sat,mon);assert.equal(s.days[sat].s,2);s=shiftWeek(s,mon,[],'day');assert.equal(isDormantSaturday(s,sat),true);assert.equal(plannedWorkday(s,sat),false);assert.equal(workdayStatus(s,new Date(sat+'T12:00:00').getTime()).phase,'unplanned');s=shiftWeek(s,mon,[],'zotte');assert.equal(plannedWorkday(s,sat),true);s=shiftWeek(s,mon,[],'day');s=cycle(s,sat,mon);assert.equal(s.days[sat].s,2);assert.equal(plannedWorkday(s,sat),true)});
test('explicit ordinary Saturday survives zotte round-trip and legacy split plans are not silently migrated',()=>{const sat='2026-12-12',mon='2026-12-07';let s=cycle(initial(),sat,mon);s=shiftWeek(s,mon,[],'zotte');s=shiftWeek(s,mon,[],'day');assert.equal(plannedWorkday(s,sat),true);const old=parseState(JSON.stringify({...initial(),weeks:{'2026-12-28':'early','2027-01-01':'late'}}));assert.equal(weekPreset(old,'2026-12-31'),'early');assert.equal(weekPreset(old,'2027-01-01'),'late')});

import {effectiveShiftTimes,effectiveDayLimit,hasEndOverride,setShiftEnd,setShiftHours,notificationPrefs,dueShiftReminder,alertTitle} from '../src/model';
import {pauseAdvice} from '../src/pause-advice';
test('date-specific early end updates work countdown and advice without altering the daily allowance or next day',()=>{let s=bulk(initial(),[day,next],day);s=setShiftEnd(s,day,'14:30');assert.deepEqual(effectiveShiftTimes(s,day),['08:30','14:30']);assert.deepEqual(effectiveShiftTimes(s,next),['08:30','17:00']);assert.equal(hasEndOverride(s,day),true);assert.equal(workdayStatus(s,new Date(day+'T14:00:00').getTime()).remaining,1800);assert.equal(workdayStatus(s,new Date(day+'T14:30:00').getTime()).phase,'done');assert.equal(pauseAdvice(s,new Date(day+'T14:30:00').getTime()),null);assert.equal(stats(s,month,t).balance,1800);assert.throws(()=>setShiftEnd(s,day,'08:30'));assert.throws(()=>setShiftEnd(s,'2026-12-05','14:00'));assert.equal(effectiveShiftTimes(setShiftEnd(s,day,null),day)?.[1],'17:00')});
test('early end survives leave and a temporary incompatible shift without changing other assignments',()=>{let s=setShiftEnd(cycle(initial(),day,day),day,'12:00');s=setAbsence(s,[day],'leave');assert.equal(effectiveShiftTimes(s,day),null);s=setAbsence(s,[day],null);s=shiftWeek(s,day,[day],'late');assert.equal(effectiveShiftTimes(s,day)?.[1],'22:00');s=shiftWeek(s,day,[day],'day');assert.equal(effectiveShiftTimes(s,day)?.[1],'12:00')});
test('configurable notifications respect individual switches and actual remaining limit',()=>{const a=toggle(initial(),t);assert.deepEqual(notificationPrefs(a).leads,[90,30]);const s={...a,notificationPrefs:{leads:[120,30],session:false,budget:false,shiftLead:15}};assert.equal(dueAlerts(s,t+479000).length,0);assert.deepEqual(dueAlerts(s,t+480000).map(x=>x[0]),['lead-120']);assert.deepEqual(dueAlerts({...s,alerts:['lead-120']},t+600000).map(x=>x[0]),['9.5']);assert.equal(dueAlerts({...s,notificationPrefs:{...s.notificationPrefs,leads:[]}},t+700000).length,0);assert.equal(alertTitle('budget'),'Je 30 minuten zijn op')});
test('shift reminder uses actual earlier end and is suppressed after shift or once delivered',()=>{let s=setShiftEnd(cycle(initial(),day,day),day,'14:30');s={...s,notificationPrefs:{leads:[],session:false,budget:false,shiftLead:15}};const at=(c:string)=>new Date(day+'T'+c+':00').getTime();assert.equal(dueShiftReminder(s,at('14:14')),null);assert.ok(dueShiftReminder(s,at('14:15'))?.message.includes('14:30'));assert.equal(dueShiftReminder({...s,shiftNoticeDay:day},at('14:16')),null);assert.equal(dueShiftReminder(s,at('14:30')),null);assert.equal(dueShiftReminder(toggle(s,at('14:10')),at('14:15')),null)});
test('new optional settings are validated and legacy backups remain valid',()=>{assert.equal(parseState(JSON.stringify(initial())).endOverrides,undefined);assert.throws(()=>parseState(JSON.stringify({...initial(),endOverrides:{[day]:'24:30'}})));assert.throws(()=>parseState(JSON.stringify({...initial(),notificationPrefs:{leads:[15],session:true,budget:true,shiftLead:0}})));const s={...initial(),endOverrides:{[day]:'14:30'},notificationPrefs:{leads:[120],session:false,budget:true,shiftLead:15}};assert.deepEqual(parseState(JSON.stringify(s)),s)});

import {currentPauseAlert} from '../src/model';
test('expired advance notifications are consumed without displaying stale guidance',()=>{const s={...toggle(initial(),t),notificationPrefs:{leads:[120],session:false,budget:false,shiftLead:0}};const due=dueAlerts(s,t+480000);assert.equal(due[0][2],'Nog 2 min voordat je 10 minuten in pauze bent.');assert.equal(currentPauseAlert(s,t+480000,due)?.[0],'lead-120');assert.equal(currentPauseAlert(s,t+610000,dueAlerts(s,t+610000)),null);const atLimit={...s,notificationPrefs:{...s.notificationPrefs,session:true}};assert.equal(currentPauseAlert(atLimit,t+610000,dueAlerts(atLimit,t+610000))?.[0],'10')});

import {weekAction,applyWeekAction,restoreClearedDays,setOfficeDays} from '../src/model';
test('whole-week fill includes adjacent-month Saturday and respects absences',()=>{const mon='2026-12-28',sat='2027-01-02';let s=shiftWeek(initial(),mon,[],'zotte');s=cycle(s,mon,mon);s=cycle(s,mon,mon);s=setAbsence(s,['2026-12-29'],'leave');s=applyWeekAction(s,mon,false);assert.equal(s.days[mon].s,2);assert.equal(plannedWorkday(s,sat),true);assert.equal(plannedWorkday(s,'2026-12-29'),false);assert.equal(plannedWorkday(s,'2026-12-30'),false);assert.equal(weekAction(s,'2027-01-01').clear,true);assert.equal(weekAction(s,mon).keys.length,4)});
test('clear and undo preserve exact work locations and avoid overwriting newer edits',()=>{const mon='2026-12-07',tue='2026-12-08';let s=applyWeekAction(initial(),mon,false);s=cycle(s,tue,mon);const saved={...s.days};s=applyWeekAction(s,mon,true);assert.equal(s.days[tue],undefined);assert.deepEqual(restoreClearedDays(s,saved).days,saved);s=cycle(s,tue,mon);assert.equal(restoreClearedDays(s,saved).days[tue].s,1);s=shiftWeek(s,mon,[],'late');assert.equal(restoreClearedDays(s,saved).days[mon],undefined)});
test('legacy conflicting split week requires an explicit shift choice before bulk edits',()=>{const s={...initial(),weeks:{'2026-12-28':'zotte' as const,'2027-01-01':'day' as const}};assert.equal(weekAction(s,'2026-12-28').conflict,true);assert.equal(applyWeekAction(s,'2026-12-28',false),s);const aligned=shiftWeek(s,'2026-12-28',[],'zotte');assert.equal(weekAction(aligned,'2027-01-01').conflict,false);assert.equal(plannedWorkday(applyWeekAction(aligned,'2027-01-01',false),'2027-01-02'),true)});
test('one known legacy shift applies from either month of a split week',()=>{
 const monday='2026-12-28',friday='2027-01-01';
 const saved=parseState(JSON.stringify({...initial(),days:{[friday]:{s:2,shift:'late'}}}));
 assert.equal(weekPreset(saved,monday),'late');
 assert.equal(weekAction(saved,monday).conflict,false);
 assert.equal(weekAction(saved,friday).conflict,false);
 assert.equal(cycle(saved,monday,monday).days[monday].shift,'late');
 const filled=applyWeekAction(saved,monday,false);
 assert.deepEqual(filled.days[friday],{s:2,shift:'late'});
 assert.equal(filled.days[monday].shift,'late');
 assert.deepEqual(saved.weeks,{});
});
test('stopwatch ring reaches full at the earlier daily limit without changing elapsed time',()=>{const s={...toggle(initial(),t),logs:[{id:'one',day,start:t-1700000,end:t}]};const a=timerStatus(s,t+50000);assert.equal(a.e,50);assert.equal(a.allowance,100);assert.equal(a.progress,.5);assert.equal(a.displayLeft,50);assert.equal(timerStatus(s,t+100000).progress,1);assert.equal(timerStatus(s,t+100000).over,true);assert.equal(timerStatus(toggle(initial(),t),t+300000).progress,.5)});

test('legacy early-shift assignments can be restored after clearing without an explicit preset',()=>{const mon='2026-12-07',days=Object.fromEntries(wholeWeek(mon).slice(0,5).map(k=>[k,{s:2 as const,shift:'early' as const}]));const s={...initial(),days};assert.equal(weekAction(s,mon).clear,true);assert.deepEqual(restoreClearedDays(applyWeekAction(s,mon,true),days).days,days)});

import {setLunch,lunchTimes,zotteFreeDay,setZotteFreeDay,timeAt} from '../src/model';
import {legalPauseWindows,nextPause,smartPauseReminder} from '../src/pause-advice';
const shortDayPlan={...initial(),days:{[day]:{s:1 as const,shift:'early' as const},[next]:{s:1 as const,shift:'early' as const}}};
const shortDay=setLunch(setShiftEnd(shortDayPlan,day,'12:30'),day,'12:00');
const shortDayWithPause={...shortDay,logs:[{id:'p',day,start:timeAt(day,'09:30'),end:timeAt(day,'09:38')}]};

test('a planned workday gets 15 minutes at four net hours and 30 above that',()=>{
 assert.equal(timerStatus(shortDay,t).remaining,900);
 assert.equal(timerStatus(setShiftEnd(shortDay,day,'12:31'),t).remaining,1800);
 assert.equal(timerStatus(setLunch(shortDay,day,null),t).remaining,1800);
 assert.equal(timerStatus(setShiftEnd(shortDayPlan,day,'12:00'),t).remaining,900);
});

test('only the overlap with recorded lunch is deducted after shortening a shift',()=>{
 const less=setShiftEnd(setLunch(shortDayPlan,day,'11:59'),day,'12:15');
 const more=setShiftEnd(setLunch(shortDayPlan,day,'12:01'),day,'12:15');
 const outside=setShiftEnd(setLunch(shortDayPlan,day,'12:30'),day,'12:15');
 for(const s of [less,more,outside])assert.equal(lunchTimes(s,day),null);
 assert.equal(timerStatus(less,t).remaining,900);
 assert.equal(timerStatus(more,t).remaining,1800);
 assert.equal(timerStatus(outside,t).remaining,1800);
});

test('short-day allowance is derived from saved planning and stays local to the date',()=>{
 const restored=parseState(JSON.stringify(shortDay));
 assert.deepEqual(restored,shortDay);
 assert.equal(timerStatus(restored,t).remaining,900);
 assert.equal(timerStatus(restored,timeAt(next,'10:00')).remaining,1800);
 assert.equal(timerStatus(setAbsence(restored,[day],'leave'),t).remaining,1800);
 assert.equal(timerStatus(initial(),t).remaining,1800);
});

test('an eight-minute break leaves a seven-minute timer allowance on a short day',()=>{
 const idle=timerStatus(shortDayWithPause,t);
 assert.equal(idle.remaining,420);
 assert.equal(idle.progress,420/900);
 const active=toggle(shortDayWithPause,t);
 assert.equal(timerStatus(active,t).allowance,420);
 assert.equal(timerStatus(active,t+390000).displayLeft,30);
 assert.equal(timerStatus(active,t+420000).over,true);
});

test('short-day warnings and budget alert use the actual 15-minute limit',()=>{
 const s=toggle(shortDayWithPause,t);
 assert.deepEqual(dueAlerts(s,t+329000),[]);
 assert.deepEqual(dueAlerts(s,t+330000),[
  ['8.5',330,'Nog 1 min 30 sec voordat je 15 minuten voor vandaag op zijn.'],
 ]);
 const due=dueAlerts({...s,alerts:['8.5','9.5']},t+420000);
 assert.deepEqual(due,[['budget',420,'Je hebt vandaag 15 minuten gepauzeerd.']]);
 assert.equal(alertTitle('budget',900),'Je 15 minuten zijn op');
});

test('monthly balances and projections use each day’s allowance',()=>{
 const third='2026-12-03';
 const s=setShiftEnd({...shortDayWithPause,days:{...shortDayWithPause.days,[third]:{s:1,shift:'early'}}},third,'12:00');
 assert.equal(stats(s,month,t).balance,420);
 const open=budgetSummary(s,month,t);
 assert.equal(open.balance,0);
 assert.equal(open.project,1200);
 const settled=budgetSummary(s,month,timeAt(day,'12:30'));
 assert.equal(settled.closedBalance,420);
 assert.equal(settled.balance,420);
 assert.equal(settled.project,1060);
 const over={...s,logs:[{id:'p',day,start:timeAt(day,'09:00'),end:timeAt(day,'09:16')}]};
 assert.equal(budgetSummary(over,month,t).balance,-60);
 assert.equal(compensate(-120,2,900),840);
});

test('assigned lunch is required and each full suggested break fits shift/lunch buffers',()=>{let s=cycle(initial(),day,day);const now=timeAt(day,'10:00');assert.equal(nextPause(s,now),null);s=setLunch(s,day,'12:30');assert.deepEqual(legalPauseWindows(s,day),[[timeAt(day,'09:00'),timeAt(day,'12:00')],[timeAt(day,'13:30'),timeAt(day,'16:30')]]);const a=nextPause(s,now)!;assert.ok(a.start>=timeAt(day,'09:00'));assert.ok(a.end+a.duration*60000<=timeAt(day,'12:00'));assert.equal(nextPause(s,timeAt(day,'16:31')),null);assert.equal(nextPause(s,timeAt(day,'08:20')),null);assert.throws(()=>setLunch(s,day,'16:45'));});
test('lunch postponement moves buffers and early ending clips all suggestions',()=>{let s=setLunch(cycle(initial(),day,day),day,'12:45');assert.deepEqual(lunchTimes(s,day),[timeAt(day,'12:45'),timeAt(day,'13:15')]);assert.equal(legalPauseWindows(s,day)[0][1],timeAt(day,'12:15'));assert.equal(legalPauseWindows(s,day)[1][0],timeAt(day,'13:45'));s=setShiftEnd(s,day,'14:00');assert.equal(legalPauseWindows(s,day).length,1);assert.equal(nextPause(s,timeAt(day,'13:50')),null);assert.equal(lunchTimes(setLunch(s,day,null),day),null)});
test('smart reminder defaults on, respects toggle, active timer and per-anchor dedup',()=>{const s=setLunch(cycle(initial(),day,day),day,'12:30'),now=timeAt(day,'10:00'),a=nextPause(s,now)!;assert.ok(smartPauseReminder(s,now,a));assert.equal(smartPauseReminder({...s,notificationPrefs:{...notificationPrefs(s),smart:false}},now,a),null);assert.equal(smartPauseReminder({...s,smartNotice:{day,anchor:a.anchor,at:now}},now,a),null);assert.equal(nextPause(toggle(s,now),now),null);const retry=nextPause(s,timeAt(day,'11:00'))!;assert.ok(retry.start<=timeAt(day,'11:00')&&retry.end>=timeAt(day,'11:00'));assert.ok(retry.end+retry.duration*60000<=timeAt(day,'12:00'));assert.equal(smartPauseReminder({...s,smartNotice:{day,anchor:a.anchor,at:now}},timeAt(day,'11:00'),retry),null)});
test('paid free day changes prospectively and Wednesday becomes a normal zotte workday',()=>{const mon='2026-12-07',tue='2026-12-08',wed='2026-12-09';let s=shiftWeek(initial(),mon,[],'zotte');s=setZotteFreeDay(s,mon,2);assert.equal(zotteFreeDay(s,'2026-12-02'),3);s=applyWeekAction(s,mon,false);assert.equal(plannedWorkday(s,tue),false);assert.equal(plannedWorkday(s,wed),true);assert.deepEqual(effectiveShiftTimes(s,wed),['10:30','19:00']);assert.equal(weekAction(s,mon).keys.length,5)});
test('unused daily pause time remains positive in settled monthly balance, lunch not counted',()=>{let s=cycle(initial(),day,day);s=setLunch(s,day,'12:30');const now=timeAt(day,'18:00');s={...s,logs:[{id:'p',day,start:timeAt(day,'10:00'),end:timeAt(day,'10:08')}]};assert.equal(sum(s,day,now),480);assert.equal(budgetSummary(s,month,now+86400000).balance,1320)});

import {freeDayChangeDate} from '../src/model';
import {pauseStartWarning} from '../src/pause-advice';
test('changing free day never modifies the elapsed part of a planned week',()=>{const mon='2026-12-07',tue='2026-12-08';assert.equal(freeDayChangeDate(initial(),tue),mon);assert.equal(freeDayChangeDate(cycle(initial(),mon,mon),tue),'2026-12-14')});
test('manual registration is warned in first/last half hour and around known lunch',()=>{const s=setLunch(cycle(initial(),day,day),day,'12:30');for(const t of ['08:45','12:00','13:29','16:30'])assert.ok(pauseStartWarning(s,timeAt(day,t)));for(const t of ['09:00','11:59','13:30','16:29'])assert.equal(pauseStartWarning(s,timeAt(day,t)),null);assert.equal(pauseStartWarning(setLunch(s,day,null),timeAt(day,'12:30')),null)});

test('unused time settles at exact effective shift end, including early departure',()=>{let s=cycle(initial(),day,day);s=setShiftEnd(s,day,'12:30');s={...s,logs:[{id:'x',day,start:timeAt(day,'10:00'),end:timeAt(day,'10:09')}]};const end=timeAt(day,'12:30');assert.equal(budgetSummary(s,month,end-1).open,true);assert.equal(budgetSummary(s,month,end-1).balance,0);const final=budgetSummary(s,month,end);assert.equal(final.open,false);assert.equal(final.balance,360);assert.equal(final.project,540);assert.equal(budgetSummary(s,month,end+86400000).balance,360)});
test('running pause after shift end remains provisional and settles when stopped',()=>{const s=cycle(initial(),day,day),end=timeAt(day,'17:00'),a=toggle(s,end-120000);assert.equal(budgetSummary(a,month,end).open,true);assert.equal(budgetSummary(a,month,end).balance,0);const b=toggle(a,end+60000);assert.equal(budgetSummary(b,month,end+60000).open,false);assert.equal(budgetSummary(b,month,end+60000).balance,1620)});
test('unplanned logged day remains provisional until date changes',()=>{const s={...initial(),logs:[{id:'x',day,start:t-300000,end:t}]};assert.equal(budgetSummary(s,month,t).open,true);assert.equal(budgetSummary(s,month,t).balance,0);assert.equal(budgetSummary(s,month,t+86400000).balance,1500)});

test('week fill uses exactly two configured office weekdays only for new workdays',()=>{
 const mon='2026-12-28',tue='2026-12-29',wed='2026-12-30',thu='2026-12-31',fri='2027-01-01',sat='2027-01-02';
 assert.throws(()=>setOfficeDays(initial(),[1]));
 assert.throws(()=>setOfficeDays(initial(),[1,1]));
 assert.throws(()=>setOfficeDays(initial(),[1,2,3]));
 const prefs=setOfficeDays(initial(),[5,2]);
 assert.deepEqual(parseState(JSON.stringify(prefs)).officeDays,[2,5]);
 assert.throws(()=>parseState(JSON.stringify({...prefs,officeDays:[2,7]})));
 let state=cycle(prefs,tue,mon);
 state=cycle(cycle(state,thu,mon),thu,mon);
 const filled=applyWeekAction(state,mon,false);
 assert.equal(filled.days[mon].s,1);
 assert.equal(filled.days[tue].s,1);
 assert.equal(filled.days[wed].s,1);
 assert.equal(filled.days[thu].s,2);
 assert.equal(filled.days[fri].s,2);
 assert.equal(filled.days[sat],undefined);
 const zotte=setOfficeDays(shiftWeek(initial(),mon,[],'zotte'),[3,6]);
 const zotteFilled=applyWeekAction(zotte,mon,false);
 assert.equal(zotteFilled.days[wed],undefined);
 assert.equal(zotteFilled.days[sat].s,2);
 assert.equal(applyWeekAction(setOfficeDays(prefs,null),mon,false).days[tue].s,1);
});

test('leave periods cross months and skip Sunday, unpaid weekend days and existing holidays',()=>{
 const mon='2026-12-28',wed='2026-12-30',thu='2026-12-31',fri='2027-01-01',sat='2027-01-02';
 const start='2026-12-31',end='2027-01-04';
 const normal=setAbsence(initial(),[fri],'holiday');
 assert.deepEqual(leavePeriodDays(normal,start,end),[thu,end]);
 assert.deepEqual(leavePeriodDays(normal,end,start),[thu,end]);
 const zotte=shiftWeek(normal,mon,[],'zotte');
 assert.deepEqual(leavePeriodDays(zotte,wed,end),[thu,sat,end]);
 const assignedSaturday=cycle(normal,sat,mon);
 assert.deepEqual(leavePeriodDays(assignedSaturday,start,end),[thu,sat,end]);
});

test('clearing a partially planned week can be undone without touching leave',()=>{
 const mon='2026-12-07',tue='2026-12-08';
 let state=cycle(cycle(initial(),mon,mon),mon,mon);
 state=setAbsence(cycle(state,tue,mon),[tue],'leave');
 assert.deepEqual(weekAction(state,mon).scheduled,[mon]);
 const cleared=applyWeekAction(state,mon,true);
 assert.equal(cleared.days[mon],undefined);
 assert.equal(cleared.days[tue].s,1);
 assert.equal(cleared.absences?.[tue],'leave');
 assert.deepEqual(restoreClearedDays(cleared,{[mon]:state.days[mon]}).days,state.days);
});

test('a later finish applies on the selected workday and resets to planned hours',()=>{
 const state=shiftWeek(bulk(initial(),[day,next],day),day,[],'early');
 const updated=setShiftEnd(state,day,'23:30');
 assert.deepEqual(effectiveShiftTimes(updated,day),['08:00','23:30']);
 assert.deepEqual(effectiveShiftTimes(updated,next),['08:00','16:30']);
 assert.equal(hasEndOverride(updated,day),true);
 assert.equal(workdayStatus(updated,timeAt(day,'16:30')).phase,'working');
 assert.equal(workdayStatus(updated,timeAt(day,'23:30')).phase,'done');
 assert.equal(budgetSummary(updated,month,timeAt(day,'23:29')).open,true);
 assert.equal(budgetSummary(updated,month,timeAt(day,'23:30')).open,false);
 assert.equal(hasEndOverride(setShiftEnd(updated,day,'16:30'),day),false);
});

test('an accepted eight-minute target survives reload and fills the ring before the hard limit',()=>{
 const started=toggle(initial(),t,480);
 const restored=parseState(JSON.stringify(started));
 assert.equal(restored.active?.targetSeconds,480);
 for(const [elapsedSeconds,left] of [[317,163],[413,67],[480,0],[501,-21]]){
  const status=timerStatus(restored,t+elapsedSeconds*1000);
  assert.equal(status.e,elapsedSeconds);
  assert.equal(status.targetLeft,left);
  assert.equal(status.progress,Math.min(1,elapsedSeconds/480));
  assert.equal(status.left,600-elapsedSeconds);
  assert.equal(status.over,false);
 }
 const stopped=toggle(restored,t+501000);
 assert.equal(stopped.active,null);
 assert.equal(stopped.logs[0].end-stopped.logs[0].start,501000);
 assert.equal('targetSeconds' in stopped.logs[0],false);
});

test('a free start keeps the usual limit scale and a saved target does not change hard alerts',()=>{
 const free=toggle(initial(),t);
 const active=toggle(initial(),t,480);
 assert.equal(timerStatus(free,t+413000).targetLeft,null);
 assert.equal(timerStatus(free,t+413000).progress,413/600);
 assert.equal(timerStatus(active,t+600000).over,true);
 const hardAlerts=(s:typeof active)=>dueAlerts(s,t+600000).filter(([id])=>id==='10'||id==='budget');
 assert.deepEqual(hardAlerts(active),hardAlerts(free));
});


test('an accepted short goal advances only the lead warning and expires it at the goal',()=>{
 const s={...toggle(initial(),t,480),notificationPrefs:{leads:[30],session:true,budget:false,shiftLead:0}};
 assert.deepEqual(dueAlerts(s,t+449999),[]);
 const imminent=dueAlerts(s,t+450000);
 assert.deepEqual(imminent,[['9.5',450,'Nog 30 sec.']]);
 assert.equal(currentPauseAlert(s,t+450000,imminent)?.[0],'9.5');
 assert.equal(currentPauseAlert(s,t+480000,dueAlerts(s,t+480000)),null);
 assert.deepEqual(dueAlerts({...s,alerts:['9.5']},t+600000).map(x=>x[0]),['10']);
});


test('a saved start time updates the pause window and day allowance for only that workday',()=>{
 const s=parseState(JSON.stringify({...shortDay, startOverrides:{[day]:'09:00'}}));
 assert.deepEqual(effectiveShiftTimes(s,day),['09:00','12:30']);
 assert.deepEqual(effectiveShiftTimes(s,next),['08:00','16:30']);
 assert.equal(legalPauseWindows(s,day)[0][0],timeAt(day,'09:30'));
 assert.equal(effectiveDayLimit(s,day),900);
});

test('shift hours are saved together and can be reset on one date',()=>{
 const long=bulk(initial(),[day,next],day);
 const changed=setShiftHours(long,day,'12:30','16:30');
 assert.deepEqual(effectiveShiftTimes(changed,day),['12:30','16:30']);
 assert.equal(effectiveDayLimit(long,day),1800);
 assert.equal(effectiveDayLimit(changed,day),900);
 assert.equal(setShiftHours(changed,day,'12:30','16:30'),changed);
 assert.throws(()=>setShiftHours(changed,day,'','16:30'),/geldig/);
 assert.throws(()=>setShiftHours(changed,day,'16:30','16:30'),/na het startuur/);
 assert.throws(()=>parseState(JSON.stringify({...changed,startOverrides:{[day]:'24:00'}})));
 const reset=setShiftHours(changed,day,null,null);
 assert.deepEqual(effectiveShiftTimes(reset,day),effectiveShiftTimes(long,day));
 assert.deepEqual(effectiveShiftTimes(reset,next),effectiveShiftTimes(long,next));
 assert.equal(reset.startOverrides?.[day],null);
 assert.equal(reset.endOverrides?.[day],null);
});

import {isoWeekNumber} from '../src/model';
test('ISO week numbers handle Sundays and year boundaries',()=>{
 assert.equal(isoWeekNumber('2026-12-13'),50);
 assert.equal(isoWeekNumber('2026-12-14'),51);
 assert.equal(isoWeekNumber('2027-01-01'),53);
 assert.equal(isoWeekNumber('2027-01-04'),1);
 assert.equal(isoWeekNumber('2021-01-01'),53);
});
