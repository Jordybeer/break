import test from 'node:test';
import assert from 'node:assert/strict';
import {initial,type State,setAbsence,setLunch,setShiftEnd,LIMIT} from '../src/model';
import {nextPause,pauseAdvice,pauseTrend} from '../src/pause-advice';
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
 assert.deepEqual(nextPause(earlyShift,at('10:45')),{
  day,anchor:at('09:38'),start:at('11:00'),end:at('11:08'),duration:7,
 });
});

test('keep the usual suggestion after the preferred pre-lunch start times pass',()=>{
 assert.deepEqual(nextPause(earlyShift,at('11:08')+1000),{
  day,anchor:at('09:38'),start:at('11:00'),end:at('11:20'),duration:7,
 });
});

test('keep the usual suggestion when no full break fits 45 minutes before lunch',()=>{
 const later={...earlyShift,logs:[{id:'last',day,start:at('09:40'),end:at('09:48')}]};
 assert.deepEqual(nextPause(later,at('10:45')),{
  day,anchor:at('09:48'),start:at('11:10'),end:at('11:23'),duration:7,
 });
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
 assert.deepEqual(nextPause(lateShift,at('20:31')),{
  day,anchor:at('20:30')+51000,start:at('21:45'),end:at('21:55'),duration:5,
 });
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
