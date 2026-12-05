import {SESSION,alertTitle,type pauseAlertTiming} from './model';
import {adviceClock,adviceDuration,type nextPause} from './pause-advice';

export function pauseProposalNotification(advice:NonNullable<ReturnType<typeof nextPause>>){
 const window=advice.start<advice.end?(' Start uiterlijk om '+adviceClock(advice.end)+'.'):'';
 return {
  title:'Goed moment voor een pauze',
  body:'Nu past een pauze van '+adviceDuration(advice.durationSeconds)+'.'+window,
 };
}

export function pauseTimerNotification(id:string,start:number,timing:NonNullable<ReturnType<typeof pauseAlertTiming>>){
 const title=alertTitle(id,timing.limit,timing.beforeGoal);
 if(id==='10')return {title,body:'Je pauze begon om '+adviceClock(start)+'.'};
 if(id==='budget'){
  return {title,body:'Om '+adviceClock(start+timing.budget*1000)+' was je pauzetijd voor vandaag op.'};
 }
 const time=adviceClock(start+timing.deadline*1000);
 const body=timing.beforeGoal
  ?'Je voorgestelde pauze van '+adviceDuration(timing.deadline)+' loopt af om '+time+'.'
  :timing.budget<SESSION
   ?'Om '+time+' is je pauzetijd voor vandaag op.'
   :'Om '+time+' bereik je '+SESSION/60+' min pauze.';
 return {title,body};
}
