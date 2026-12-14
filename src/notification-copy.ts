import {SESSION,alertTitle,type pauseAlertTiming} from './model';
import {adviceClock,adviceDuration,type nextPause} from './pause-advice';

export function pauseProposalNotification(advice:NonNullable<ReturnType<typeof nextPause>>){
 const window=advice.start<advice.end?(' Start uiterlijk om '+adviceClock(advice.end)+'.'):'';
 return {
  title:'Goed moment voor een pauze',
  body:'Nu past een '+(advice.extra?'extra pauze':'pauze')+' van '+adviceDuration(advice.durationSeconds)+'.'+window,
 };
}

export function pauseTimerNotification(id:string,start:number,timing:NonNullable<ReturnType<typeof pauseAlertTiming>>){
 const title=alertTitle(id,timing.limit,timing.beforeGoal,timing.extra&&(id==='budget'||timing.budget<=SESSION));
 if(id==='10')return {title,body:'Je pauze begon om '+adviceClock(start)+'.'};
 if(id==='budget'){
  const budget=timing.extra?'je maandruimte voor pauzes':'je pauzetijd voor vandaag';
  return {title,body:'Om '+adviceClock(start+timing.budget*1000)+' was '+budget+' op.'};
 }
 const time=adviceClock(start+timing.deadline*1000);
 const body=timing.beforeGoal
  ?'Je voorgestelde pauze van '+adviceDuration(timing.deadline)+' loopt af om '+time+'.'
  :timing.budget<SESSION
   ?'Om '+time+' is '+(timing.extra?'je maandruimte voor pauzes':'je pauzetijd voor vandaag')+' op.'
   :'Om '+time+' bereik je '+SESSION/60+' min pauze.';
 return {title,body};
}
