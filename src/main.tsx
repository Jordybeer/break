import {useState,useEffect,useRef,useCallback,useMemo,memo,lazy,Suspense, type CSSProperties, type FormEvent, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {motion,AnimatePresence,MotionConfig,useReducedMotion} from 'motion/react';
import {KEY,LIMIT,SESSION,initial,parseState,fmt,signed,datekey,dateOf,clock,localTime,pauseEntryTimes,presets,sum,elapsed,monthDays,weeksFor,stats,toggle,cycle,bulk,shiftWeek,compensate,dueAlerts,validLog,budgetSummary,extraPauseBalance,timerStatus,workdayStatus,workMinutes,plannedWorkday,absenceLabel,setAbsence,leavePeriodDays,weekPreset,shiftTimes,isPaidFree,isZotteSunday,weekWorkKeys,effectiveAbsence,isDormantSaturday,effectiveShiftTimes,effectiveDayLimit,timeAt,hasStartOverride,hasEndOverride,setShiftHours,notificationPrefs,pauseAlertTiming,ALERT_LEADS,SHIFT_LEADS,dueShiftReminder,currentPauseAlert,lunchTimes,setLunch,zotteFreeDay,setZotteFreeDay,setOfficeDays,freeDayChangeDate,wholeWeek,weekAction,applyWeekAction,restoreClearedDays,type ClearedDays,type NotificationPrefs,type Absence,type State,type Log,type Shift} from './model';
import {BACKUP_KEY,persistChange,showAlert,prepareOffline,mergeBackup} from './reliability';
import {useWebPush,WebPushSettings} from './web-push';
import {setVisitCounting,startVisitCounting,visitCountingAllowed,visitCountingAvailable} from './visit-analytics';
import type {PauseChartActions} from './pause-chart';
import {Drawer} from '@base-ui/react/drawer';
import NumberFlow from '@number-flow/react';
import {Toaster,toast} from 'sonner';
import {nextPause,smartPauseReminder,shortClock,pauseStartWarning,postponePause,pauseTargetAt,adviceDuration,adviceClock} from './pause-advice';
import {pauseProposalNotification,pauseTimerNotification} from './notification-copy';
import './style.css';

const PauseChart=lazy(()=>import('./pause-chart'));
const PushTestPage=lazy(()=>import('./push-test-page'));

const paths:Record<string,ReactNode>={today:<><circle cx="12" cy="13" r="8"/><path d="M12 9v5l3 2M9 2h6"/></>,shifts:<><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m5 5h.01M12 15h.01M16 15h.01"/></>,insights:<path d="M4 19V5m0 14h16M8 15v-4m4 4V7m4 8v-6m4 6V4"/>,add:<path d="M12 5v14M5 12h14"/>,settings:<><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2" fill="var(--paper)"/><circle cx="15" cy="17" r="2" fill="var(--paper)"/></>,play:<path d="m9 5 11 7-11 7Z"/>,stop:<rect x="6" y="6" width="12" height="12" rx="2"/>,leave:<><circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/></>,holiday:<><path d="M12 3l2.5 5.5 6 .8-4.5 4.2 1.2 6-5.2-3-5.2 3 1.2-6L3.5 9.3l6-.8Z"/></>,restore:<><path d="M4 10a8 8 0 1 1 2 8M4 4v6h6"/></>,all:<path d="m2 12 4 4 8-9m-3 9 2 2 9-11"/>,left:<path d="m15 6-6 6 6 6"/>,right:<path d="m9 6 6 6-6 6"/>,bell:<><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></>,spark:<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z"/>,phone:<><rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 18h4"/></>,lunch:<path d="M5 3v7m3-7v7m3-7v7M5 10c0 4 6 4 6 0M8 13v8M17 3v18m0-18c4 2 4 7 0 9"/>};
function Icon({name}:{name:string}){return <svg viewBox="0 0 24 24" aria-hidden="true">{paths[name]}</svg>}
function DayIcon({s}:{s:number}){return <motion.svg key={s} viewBox="0 0 24 24" initial={{opacity:0,scale:.8}} animate={{opacity:1,scale:1}} transition={{duration:.18}} aria-hidden="true">{s===1?<path d="M3 11 12 3l9 8M5 10v10h14V10m-9 10v-6h4v6"/>:s===2?<path d="M5 21V5h10v16M15 10h4v11M3 21h18M8 9h3m-3 4h3m-3 4h3"/>:<path d="M9 12h6"/>}</motion.svg>}
const digitFormat={minimumIntegerDigits:2,useGrouping:false,maximumFractionDigits:0} as const;
const digitTiming={duration:240,easing:'cubic-bezier(.2,.7,.25,1)'};
function TimeDigits({seconds,plus=false,countDown=false,animate=true}:{seconds:number;plus?:boolean;countDown?:boolean;animate?:boolean}){
 const n=Math.max(0,Math.floor(seconds)),trend=countDown?-1:1;
 return <span className="time-digits" role="timer"><span className="sr-only">{(plus?'+':'')+fmt(n)}</span>{plus&&<span aria-hidden="true">+</span>}<span aria-hidden="true"><NumberFlow value={Math.floor(n/60)} format={digitFormat} locales="nl-BE" animated={animate} trend={trend} transformTiming={digitTiming} spinTiming={digitTiming}/><span>:</span><NumberFlow value={n%60} format={digitFormat} locales="nl-BE" animated={animate} trend={trend} digits={{1:{max:5}}} transformTiming={digitTiming} spinTiming={digitTiming}/></span></span>
}
function MonthBar({month,onMove}:{month:Date;onMove:(n:number)=>void}){return <div className="row monthbar"><button className="iconbtn" aria-label="Vorige maand" onClick={()=>onMove(-1)}><Icon name="left"/></button><h2>{month.toLocaleDateString('nl-BE',{month:'long',year:'numeric'})}</h2><button className="iconbtn" aria-label="Volgende maand" onClick={()=>onMove(1)}><Icon name="right"/></button></div>}
function History({logs,onEdit}:{logs:Log[];onEdit:(log:Log)=>void}){return logs.length?<>{[...logs].sort((a,b)=>a.start-b.start).map(x=><div className="row log" key={x.id}><div><strong>{clock(x.start)} – {clock(x.end)}</strong><p className={(x.end-x.start)/1000>SESSION?"warn log-duration":"muted log-duration"}>{fmt((x.end-x.start)/1000)} min{(x.end-x.start)/1000>SESSION&&<span> · +{fmt((x.end-x.start)/1000-SESSION)} boven limiet</span>}</p></div><button className="smallbtn" onClick={()=>onEdit(x)}>Wijzig</button></div>)}</>:<p className="muted">Nog geen pauzes.</p>}
type Mutate=(fn:(s:State)=>State)=>boolean;
function changeLunch(mutate:Mutate,day:string,change:(s:State)=>string|null){
 let problem='';
 const saved=mutate(state=>{
  try{return setLunch(state,day,change(state))}
  catch(error){problem=error instanceof Error?error.message:'Kies een geldige lunchtijd.';return state}
 });
 return problem||(!saved?'Lunchtijd opslaan mislukt.':'');
}
function LunchToday({day,times,shiftEnd,mutate,onEdit}:{day:string;times:ReturnType<typeof lunchTimes>;shiftEnd:string|null;mutate:Mutate;onEdit:()=>void}){
 const [open,setOpen]=useState(false),[error,setError]=useState('');
 const trigger=useRef<HTMLButtonElement>(null);
 const postpone=(minutes:number)=>{
  let start='';
  const problem=changeLunch(mutate,day,state=>{
   const current=lunchTimes(state,day);
   if(!current)throw Error('Vul eerst je lunchtijd in.');
   start=shortClock(current[0]+minutes*60000);
   return start;
  });
  if(problem){setError(problem);return}
  setOpen(false);
  trigger.current?.focus();
  toast.success('Lunch verschoven naar '+start);
 };
 return <div className="today-lunch">
  <button type="button" ref={trigger} className="shift-summary lunch-summary" aria-expanded={times?open:undefined} aria-controls={times&&open?'lunch-adjustment':undefined} onClick={()=>{setError('');if(times)setOpen(!open);else onEdit()}}>
   <span className="shift-summary-status"><Icon name="lunch"/>Lunch</span>
   <span className="shift-summary-action">{times?shortClock(times[0])+'–'+shortClock(times[1]):'Lunch invullen'}<Icon name="right"/></span>
  </button>
  {times&&open&&<div id="lunch-adjustment" className="lunch-adjustment" role="group" aria-label="Lunch aanpassen">
   {[5,10,15].map(minutes=><button type="button" key={minutes} className="secondary" disabled={!!shiftEnd&&shortClock(times[1]+minutes*60000)>shiftEnd} onClick={()=>postpone(minutes)} aria-label={'Lunch '+minutes+' minuten later'}>+{minutes} min</button>)}
   <button type="button" className="smallbtn lunch-custom" onClick={()=>{setOpen(false);onEdit()}}>Andere tijd</button>
   {error&&<p className="warn" role="alert">{error}</p>}
  </div>}
 </div>
}
const shortDuration=(seconds:number)=>fmt(seconds).replace(/^0(?=\d:)/,'');

function timerProgressColor(progress:number,active:boolean,limitExceeded:boolean){
 if(limitExceeded)return 'var(--timer-over)';
 const warming=Math.max(0,(progress-.6)/.4);
 const warmth=100*(active?warming*warming*(3-2*warming):Math.max(0,1-progress*3));
 return `color-mix(in oklab, var(--accent-text) ${100-warmth}%, var(--urgent) ${warmth}%)`;
}

function ActivePauseDock({status,onStop}:{status:ReturnType<typeof timerStatus>;onStop:()=>void}){
 const elapsed=fmt(status.e);
 const style={
  '--dock-progress':status.progress,
  '--dock-progress-color':timerProgressColor(status.progress,true,status.left<0),
 } as CSSProperties;
 return <div className="timer-dock">
  <motion.button type="button" whileTap={{scale:.98}} className="primary dock-action running" style={style} onClick={onStop}>
   <span className="dock-label"><Icon name="stop"/>Stop pauze</span>
   <span className="dock-time" aria-label={elapsed+" verstreken"}>{elapsed}</span>
  </motion.button>
 </div>;
}
function Today({s,now,onEdit,onPlan,onHistory,onLunch,onPause,alert,mutate}:{s:State;now:number;onEdit:()=>void;onPlan:()=>void;onHistory:()=>void;onLunch:()=>void;onPause:()=>void;alert:string;mutate:Mutate}){
 const k=datekey(new Date(now)),a=s.active,logCount=s.logs.filter(x=>x.day===k).length,status=timerStatus(s,now),w=workdayStatus(s,now);
 const todayStart=timeAt(k,'00:00');
 const lastPauseEnd=s.logs.reduce<number|null>((latest,log)=>{
  if(log.end<todayStart||log.end>now)return latest;
  return latest===null?log.end:Math.max(latest,log.end);
 },null);
 const {remaining:r,e,targetLeft}=status;
 const advice=nextPause(s,now);
 const shift=effectiveShiftTimes(s,k),lunch=lunchTimes(s,k);
 const absence=absenceLabel(effectiveAbsence(s,k))??(isPaidFree(s,k)?'Betaalde vrije dag':isZotteSunday(s,k)?'Vrije dag':null),shiftLabel=absence??(plannedWorkday(s,k)?(s.days[k]?.s===2?'Kantoordag':'Thuiswerkdag'):'Geen shift gepland');
 const [expanded,setExpanded]=useState(()=>{try{return localStorage.getItem('break-today-expanded')==='true'}catch{return false}});
 const toggleDetails=()=>{const next=!expanded;setExpanded(next);try{localStorage.setItem('break-today-expanded',String(next))}catch{}if(!next&&window.scrollY>0)window.scrollTo({top:0,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})};
 const done=!a&&w.phase==='done';
 const limitReached=status.remaining<=0?(a?.extra?'Maandruimte voor pauzes op':'Pauzetijd voor vandaag op'):'10 minuten bereikt';
 const targetReached=targetLeft!==null&&targetLeft<=0;
 const extraLogged=!a&&r<0&&(extraPauseBalance(s,now)??-1)>=0;
 let caption=r<0?(extraLogged?'Extra gepauzeerd vandaag':'Te veel gepauzeerd'):done?'Werkdag klaar · pauzetijd over':'Pauzetijd over';
 if(a&&targetLeft!==null){
  const extra=Math.floor(-targetLeft);
  caption=targetReached?'Voorgestelde tijd voorbij'+(extra>0?' · +'+shortDuration(extra):''):`Nog ${shortDuration(Math.ceil(targetLeft))} volgens het voorstel`;
 }else if(a){
  caption=status.over?limitReached:status.urgent?'Nog '+shortDuration(status.displayLeft):'In pauze';
 }
 const needsLunch=!a&&w.phase==='working'&&!lunch;
 let hint='';
 if(targetLeft!==null&&status.urgent&&(targetReached||status.left<targetLeft)){
  hint=status.over?limitReached:`Nog ${shortDuration(status.displayLeft)} tot je pauzelimiet`;
 }else if(!a&&advice){
  const duration=adviceDuration(advice.durationSeconds),canStart=now>=advice.start;
  const target=adviceClock(advice.preferredStart);
  const pause=advice.extra?'een extra pauze':'een pauze';
  if(!canStart&&advice.start===advice.end){
   const spoken=advice.durationSeconds%60===0?advice.duration+' minuten':duration;
   hint=advice.extra?`Om ${target} past een extra pauze van ${spoken}.`:
    `Om ${target} heb je tijd voor ${lastPauseEnd===null?'':'nog eens '}${spoken}.`;
  }else if(canStart){
   const maximum=advice.lastWindow?advice.maxNowSeconds:null;
   const timeLeft=advice.end-now;
   const showsMaximum=maximum===advice.durationSeconds;
   hint=showsMaximum?`Nu past tot ${duration} ${advice.extra?'extra pauze':'pauze'}`:`Nu past ${pause} van ${duration}`;
   if(timeLeft>0&&timeLeft<=20*60000&&(showsMaximum||timeLeft>=60000))hint+=` · start uiterlijk ${adviceClock(advice.end)}`;
   else if(advice.preferredStart-now>=5*60000)hint+=` · goed moment rond ${target}`;
   if(maximum&&maximum>advice.durationSeconds)hint+=` · tot ${adviceDuration(maximum)} mogelijk`;
  }else{
   hint=`Rond ${target} past ${pause} van ${duration}`;
   if(advice.preferredStart-advice.start>=5*60000)hint+=` · kan vanaf ${adviceClock(advice.start)}`;
  }
 }else if(!a&&w.phase==='before'){
  hint=`Je begint over ${workMinutes(w.remaining??0,true)}`;
 }else if(!a&&w.phase==='working'&&lunch){
  hint=s.deferredPause?.context.startsWith(k+':')?'Later past er geen pauze meer.':`Nog ${workMinutes(w.remaining??0,true)} werken`;
 }
 const limitExceeded=a?status.left<0:r<0&&!extraLogged;
 const nearTarget=targetLeft!==null&&targetLeft<=90;
 const ringColor=timerProgressColor(status.progress,!!a,limitExceeded);
 return <div className={'today-layout '+(done?'workday-finished ':'')+(!expanded?'today-focus':'')}>
 <section className="compact-hero" aria-label={a?'Pauze bezig':'Pauzetijd vandaag'}>
  <div className="ring">
   <svg viewBox="0 0 224 224" aria-hidden="true"><circle className="track" cx="112" cy="112" r="102"/><circle className="progress" style={{stroke:ringColor}} cx="112" cy="112" r="102" strokeDasharray="640.89" strokeDashoffset={640.89*(1-status.progress)}/></svg>
   <div className="inside"><span className="number"><TimeDigits key={a?'active':'budget'} seconds={a?e:r<0?Math.abs(r):Math.ceil(r)} plus={!a&&r<0} animate={!!a&&!document.hidden}/></span></div>
  </div>
  <p className={'timer-caption '+(limitExceeded?'timer-over':(status.urgent||nearTarget)?'urgent-text':'muted')}>{caption}{a&&a.day!==k?' · gestart '+dateOf(a.day).toLocaleDateString('nl-BE',{day:'numeric',month:'short'}):''}</p>
  <span className="sr-only" role="status">{a?alert:''}</span>
  <span className="sr-only" role="status">{targetReached?'Voorgestelde tijd voorbij':''}</span>
 </section>
 <div className="today-pause-action">
  <motion.button type="button" whileTap={{scale:.98}} className={'primary today-pause-button'+(a?' running':done?' finished':'')} onClick={onPause}>
   <Icon name={a?'stop':'play'}/>{a?'Stop pauze':'Start pauze'}
  </motion.button>
 </div>
 <div className="today-support">
  <div className="today-hint">
   {needsLunch?<button type="button" className="hero-hint hero-lunch-action" onClick={onLunch}>Vul je lunchtijd in</button>:hint&&(
    advice&&!a?<div className="today-recommendation"><p className="muted hero-hint">{hint}</p>
     <button type="button" className="smallbtn today-later" onClick={()=>mutate(state=>postponePause(state,Date.now()))}>Later</button>
    </div>:<p className="muted hero-hint">{hint}</p>
   )}
   {!a&&advice?.shortNowSeconds&&<p className="muted today-last-pause">Nu kan nog {adviceDuration(advice.shortNowSeconds)}</p>}
   {!a&&lastPauseEnd!==null&&<p className="muted today-last-pause">Sinds je laatste pauze: {shortDuration((now-lastPauseEnd)/1000)}</p>}
  </div>
  <button type="button" className="today-disclosure" aria-expanded={expanded} aria-controls="today-details" aria-label={expanded?'Overzicht verbergen':'Overzicht tonen'} onClick={toggleDetails}>
   Overzicht <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
  </button>
 </div>
 <div id="today-details" className="today-details" inert={!expanded} aria-hidden={!expanded}>
  <div className="today-details-clip"><div className="today-details-content">
   <button type="button" className="shift-summary" onClick={onPlan} aria-label={shiftLabel+', planning aanpassen'}>
    <span className="shift-summary-status"><Icon name="shifts"/>{shiftLabel}</span>
    <span className="shift-summary-action">{shift?.join('–')??'Planning'}<Icon name="right"/></span>
   </button>
   {shift&&<LunchToday key={k} day={k} times={lunch} shiftEnd={shift[1]} mutate={mutate} onEdit={onLunch}/>}
   {logCount>0&&<button type="button" className="shift-summary" onClick={onHistory}>
    <span className="shift-summary-status"><Icon name="today"/>Historiek</span>
    <span className="shift-summary-action">{logCount} {logCount===1?'pauze':'pauzes'}<Icon name="right"/></span>
   </button>}
   <button type="button" className="shift-summary" onClick={onEdit}>
    <span className="shift-summary-status"><Icon name="add"/>Pauze toevoegen</span>
    <span className="shift-summary-action"><Icon name="right"/></span>
   </button>
  </div></div>
 </div>
 </div>
}
const calendarWeekdays=['Ma','Di','Wo','Do','Vr','Za'];
function weekRange(first:string,last:string){
 const format=(day:string)=>dateOf(day).toLocaleDateString('nl-BE',{day:'numeric',month:'short'});
 return format(first)+' – '+format(last);
}
function WeekOptions({first,s,onClose,onClear,onEditDay}:{first:string;s:State;onClose:()=>void;onClear:()=>void;onEditDay:(day:string)=>void}){
 const action=weekAction(s,first);
 const [showEditDays,setShowEditDays]=useState(false);
 const groups=new Map<string,number[]>(),editableDays:string[]=[];
 action.all.forEach((day,index)=>{
  if(index===6&&!s.days[day]&&!s.absences?.[day])return;
  const planned=effectiveShiftTimes(s,day);
  if(planned)editableDays.push(day);
  const times=planned??(action.keys.includes(day)?shiftTimes(action.preset,day,zotteFreeDay(s,day)):null);
  const hours=absenceLabel(effectiveAbsence(s,day))??(isPaidFree(s,day)?'Betaald vrij':times?.join('–')??'Vrij');
  const existing=groups.get(hours);
  if(existing)existing.push(index);else groups.set(hours,[index]);
 });
 const names=[...calendarWeekdays,'Zo'];
 return <Sheet title={'Uren · '+weekRange(action.all[0],action.all[5])} onClose={onClose} popupClassName="week-sheet">
  {action.conflict?<p className="muted">Kies eerst één shift voor de hele week.</p>:<>
   <dl className="week-hours" aria-label="Shifturen">
    {[...groups].map(([hours,days])=>{
     const contiguous=days.length>2&&days.at(-1)!-days[0]===days.length-1;
     const label=contiguous?names[days[0]]+'–'+names[days.at(-1)!].toLowerCase():days.map((day,index)=>index?names[day].toLowerCase():names[day]).join(', ');
     return <div key={hours}><dt>{label}</dt><dd>{hours}</dd></div>;
    })}
   </dl>
   <div className="week-menu-actions">
    {!!editableDays.length&&<button type="button" className="smallbtn week-edit-toggle" aria-expanded={showEditDays} onClick={()=>setShowEditDays(!showEditDays)}>Shifturen aanpassen</button>}
    {!action.clear&&!!action.scheduled.length&&<button type="button" className="smallbtn week-delete" onClick={onClear}>Week leegmaken</button>}
   </div>
   {showEditDays&&!!editableDays.length&&<div className="week-edit-days" role="group" aria-label="Kies een werkdag">
    {editableDays.map(day=>{
     const date=dateOf(day);
     return <button key={day} type="button" className="smallbtn" aria-label={'Shifturen aanpassen voor '+date.toLocaleDateString('nl-BE',{weekday:'long'})} onClick={()=>onEditDay(day)}>{date.toLocaleDateString('nl-BE',{weekday:'short'})}</button>;
    })}
   </div>}
  </>}
 </Sheet>;
}
function Shifts({s,now,month,onMove,mutate,onDayEdit}:{s:State;now:number;month:Date;onMove:(n:number)=>void;mutate:Mutate;onDayEdit:(day:string)=>void}){
 const [mode,setMode]=useState<'period'|'days'|'holiday'|null>(null);
 const [selected,setSelected]=useState<string[]>([]),[weekMenu,setWeekMenu]=useState<string|null>(null);
 const [absenceDay,setAbsenceDay]=useState<string|null>(null);
 const [period,setPeriod]=useState<{from:string;to?:string}|null>(null);
 const days=monthDays(month),worked=days.filter(k=>plannedWorkday(s,k)).length,leave=days.filter(k=>effectiveAbsence(s,k)==='leave').length,holidays=days.filter(k=>effectiveAbsence(s,k)==='holiday').length,paid=days.filter(k=>isPaidFree(s,k)&&!effectiveAbsence(s,k)).length;
 const today=datekey(new Date(now));
 const weeks=weeksFor(month).flatMap(week=>{
  const first=week.find(key=>key!==null)!;
  const action=weekAction(s,first),dates=action.all,sunday=dates[6],hasSunday=!!(s.days[sunday]||s.absences?.[sunday]);
  return hasSunday||week.some(key=>key&&key!==sunday)?[{first,dates,hasSunday,action}]:[];
 });
 const secondaryCounts=[leave&&leave+' verlof',holidays&&holidays+' feestdag'+(holidays===1?'':'en'),paid&&paid+' betaald vrij'].filter(Boolean).join(' · ');
 const isPeriod=mode==='period';
 const absenceKind=absenceDay?effectiveAbsence(s,absenceDay):undefined;
 const draft=new Set(isPeriod&&period?leavePeriodDays(s,period.from,period.to):selected);
 const count=draft.size;
 const resetSelection=()=>{setSelected([]);setPeriod(null)};
 const runWeek=(first:string,clear:boolean)=>{let removed:ClearedDays={},changed=false;const ok=mutate(x=>{const action=weekAction(x,first),next=applyWeekAction(x,first,clear);if(next===x)return x;changed=true;if(clear)for(const d of action.keys)if(x.days[d]&&!next.days[d])removed[d]=x.days[d];return next});if(!ok)return;if(!changed){toast.info('Je week is intussen gewijzigd');return}setWeekMenu(null);if(clear){toast.success('Werkdagen gewist',{duration:9000,action:{label:'Ongedaan maken',onClick:()=>{let restored=false;const ok=mutate(x=>{const next=restoreClearedDays(x,removed);restored=next!==x;return next});if(ok)toast.info(restored?'Werkdagen hersteld':'Geen werkdagen meer om te herstellen')}}})}else toast.success('Week ingevuld',{style:{pointerEvents:'none'}})};
 const enter=(kind:NonNullable<typeof mode>)=>{if(kind!==mode){setMode(kind);resetSelection()}};
 const exit=()=>{setMode(null);resetSelection()};
 const mark=(kind:Absence)=>{
  let changed=false;
  if(mutate(state=>{
   const keys=kind==='leave'
    ?isPeriod&&period
     ?leavePeriodDays(state,period.from,period.to)
     :selected.filter(key=>dateOf(key).getDay()!==0&&!isPaidFree(state,key)&&effectiveAbsence(state,key)!=='holiday')
    :selected;
   const next=setAbsence(state,keys,kind);
   changed=state!==next;
   return next;
  })){
   toast.info(changed?(kind==='leave'?'Verlof opgeslagen':'Feestdagen opgeslagen'):'Niets gewijzigd');
   exit();
  }
 };
 const pick=(key:string,first:string)=>{
  if(mode&&mode!=='holiday'){
   if(isPeriod){
    if(!leavePeriodDays(s,key).length){toast.info('Kies een werkdag voor je verlof');return}
    setPeriod(previous=>previous&&!previous.to&&previous.from!==key?{...previous,to:key}:{from:key});
    return;
   }
   if(dateOf(key).getDay()===0||isPaidFree(s,key)||effectiveAbsence(s,key)==='holiday'){toast.info('Deze dag is al vrij');return}
  }
  if(mode){setSelected(previous=>previous.includes(key)?previous.filter(day=>day!==key):[...previous,key]);return}
  if(effectiveAbsence(s,key)){setAbsenceDay(key);return}
  if(isPaidFree(s,key)||isZotteSunday(s,key)){toast.info(isPaidFree(s,key)?'Betaald vrij · zotte shift':'Zondag vrij · zotte shift');return}
  mutate(state=>cycle(state,key,first));
 };
 const renderDay=(key:string,first:string)=>{
  const date=dateOf(key),outside=date.getMonth()!==month.getMonth();
  const absence=effectiveAbsence(s,key),picked=draft.has(key);
  const preview=picked?(mode==='holiday'?'holiday':'leave'):absence;
  const paidFree=!preview&&isPaidFree(s,key),freeSunday=!preview&&isZotteSunday(s,key),dormant=isDormantSaturday(s,key);
  const dayType=paidFree||freeSunday||dormant?0:s.days[key]?.s||0;
  const startAdjusted=!preview&&hasStartOverride(s,key),endAdjusted=!preview&&hasEndOverride(s,key);
  const times=!preview?(effectiveShiftTimes(s,key)??(weekPreset(s,key)==='zotte'?shiftTimes('zotte',key,zotteFreeDay(s,key)):null)):null;
  const label=absenceLabel(preview)??(paidFree?'betaalde vrije dag':freeSunday?'vrij':dormant?'vrij; tik om eerdere zaterdag te herstellen':['vrij','thuis','kantoor'][dayType]);
  const tile=<motion.button type="button" key={key} className={'day '+(key===today?'today ':'')+(picked?'picked ':'')+(outside?'adjacent-day':'')}
   data-s={dayType} data-paid-free={paidFree||undefined} data-absence={preview} data-end-override={endAdjusted||undefined} data-start-override={startAdjusted||undefined}
   aria-current={key===today?'date':undefined} aria-pressed={mode?picked:undefined}
   aria-label={key+', '+label+(times?', shift '+times.join('–'):'')+(mode?', '+(picked?'geselecteerd':'niet geselecteerd'):'')}
   whileTap={{scale:.94}} onClick={()=>pick(key,first)}>
   {outside?<span className="adjacent-date">{date.getDate()} <small>{date.toLocaleDateString('nl-BE',{month:'short'}).replace('.','')}</small></span>:date.getDate()}
   {preview?<Icon name={preview}/>:paidFree?<span className="paid-free-mark" aria-hidden="true">V</span>:dormant?<Icon name="restore"/>:<DayIcon s={dayType}/>}
  </motion.button>;
  return startAdjusted||endAdjusted?<div className="calendar-day-cell" key={key}>{tile}<span className="day-hours short-hours adjusted-hours" aria-hidden="true"><span>{times?.[endAdjusted?1:0]}</span></span></div>:tile;
 };
 return <section className="calendar-panel" aria-label="Shiftkalender">
 <MonthBar month={month} onMove={onMove}/>
 <div className="calendar-overview">
  <div><strong>{worked} {worked===1?'werkdag':'werkdagen'}</strong>{secondaryCounts&&<p className="muted">{secondaryCounts}</p>}</div>
  <div className="calendar-actions">
   {mode?<button type="button" className="calendar-mode-toggle chosen" onClick={exit}>Annuleer</button>:
    <button type="button" className="calendar-mode-toggle calendar-leave" onClick={()=>enter('period')}>Vrije dagen</button>}
  </div>
 </div>
 {mode&&<div className="absence-tools">
  <div className="absence-options free-day-options" role="group" aria-label="Vrije dagen plannen">
   {([['period','Verlofperiode'],['days','Losse dagen'],['holiday','Feestdag']] as const).map(([kind,label])=>
    <button key={kind} type="button" aria-pressed={mode===kind} onClick={()=>enter(kind)}>{label}</button>)}
  </div>
  <div className="row absence-confirm">
   <span className="muted" role="status">{isPeriod
    ?!period?'Kies je eerste verlofdag.':!period.to?'Kies je laatste verlofdag.':count+' dagen geselecteerd'
    :count?count+' geselecteerd':mode==='holiday'?'Tik op de feestdagen.':'Tik op de verlofdagen.'}</span>
   <button type="button" className="secondary" disabled={!count} onClick={()=>mark(mode==='holiday'?'holiday':'leave')}>Opslaan</button>
  </div>
 </div>}
 <div className="legend calendar-legend"><span><i className="dot" style={{background:'var(--calendar-home)'}}/>Thuis</span><span><i className="dot" style={{background:'var(--calendar-office)'}}/>Kantoor</span><span><i className="dot leave-dot"/>Verlof</span><span><i className="dot holiday-dot"/>Feestdag</span></div>
 {!mode&&<p className="muted calendar-tap-hint">Tik op een dag om te wisselen tussen thuis, kantoor en vrij.</p>}
 <div className="days">
  {calendarWeekdays.map(day=><div className="weekday" key={day}>{day}</div>)}
 </div>
 {weeks.map(({first,dates,hasSunday,action})=>{
  const range=weekRange(dates[0],dates[5]);
  const setShift=(shift:Shift)=>mutate(state=>shiftWeek(state,first,dates,shift));
  return <div className="week" key={first}>
   {!mode&&<div className="weekhead">
    <select aria-label={'Shift '+range} value={action.preset} onChange={event=>setShift(event.target.value as Shift)}>
     {Object.entries(presets).map(([value,label])=><option key={value} value={value}>{value==='zotte'?'Zotte · '+calendarWeekdays[zotteFreeDay(s,first)-1].toLowerCase()+' vrij, za werk':label}</option>)}
    </select>
    {!action.conflict&&<button type="button" className="smallbtn week-hours-toggle" aria-label={'Shifturen '+range} aria-haspopup="dialog" onClick={()=>setWeekMenu(first)}>Uren</button>}
    {action.conflict?<button type="button" className="smallbtn week-action week-confirm" onClick={()=>setShift(action.preset)}>Bevestig shift</button>:
     !!action.keys.length&&<button type="button" className={'smallbtn week-action'+(action.clear?' week-clear':'')}
      aria-label={(action.clear?'Week leegmaken':'Week invullen')+', '+range} onClick={()=>runWeek(first,action.clear)}>{action.clear?'Week leegmaken':'Week invullen'}</button>}
   </div>}
   {action.conflict&&!mode&&<p className="muted split-week-hint">Kies of bevestig één shift voor de hele week.</p>}
   <div className="days">{dates.slice(0,6).map(key=>renderDay(key,first))}</div>
   {hasSunday&&<div className="calendar-sunday"><span className="muted">Zondag</span>{renderDay(dates[6],first)}</div>}
  </div>;
 })}
 {weekMenu&&<WeekOptions first={weekMenu} s={s} onClose={()=>setWeekMenu(null)} onClear={()=>runWeek(weekMenu,true)} onEditDay={day=>{setWeekMenu(null);onDayEdit(day)}}/>}
 {absenceDay&&absenceKind&&<Sheet title={absenceLabel(absenceKind)??'Vrije dag'} onClose={()=>setAbsenceDay(null)}>
  <p className="muted">{dateOf(absenceDay).toLocaleDateString('nl-BE',{weekday:'long',day:'numeric',month:'long'})}</p>
  <button type="button" className="secondary remove-free-day" onClick={()=>{
   const ok=mutate(state=>effectiveAbsence(state,absenceDay)===absenceKind?setAbsence(state,[absenceDay],null):state);
   if(ok){setAbsenceDay(null);toast.success('Vrije dag verwijderd')}
  }}>{absenceKind==='holiday'?'Feestdag verwijderen':'Verlof verwijderen'}</button>
 </Sheet>}
 {mode?<p className="muted calendar-footnote">Je selectie blijft staan als je van maand wisselt.</p>:<details className="calendar-help"><summary>Hoe werkt de kalender?</summary><p className="muted">Onder Vrije dagen plan je verlof en feestdagen. Tik op een gemarkeerde dag om die te verwijderen. Boven elke week kies je je shift. Daar kun je de week invullen of leegmaken. Via Uren pas je de shifturen per dag aan. De gekozen weekdag is betaald vrij; verlof op die dag blijft bewaard maar telt niet mee. Weekacties lopen door over de maandgrens. Zondag verschijnt alleen bij bestaande zondagplanning of afwezigheid. Bij dagen uit een andere maand zie je de maand op de tegel. Na wissen kun je je werkplekken weer invullen. Een zaterdag uit de zotte shift is bij een gewone shift niet ingepland; tik op het herstelicoon om hem weer in te plannen. Een gemarkeerde dag met een pauzeregistratie telt nog als gewerkte dag.</p></details>}
 </section>
}
const shortDate=new Intl.DateTimeFormat('nl-BE',{day:'numeric',month:'short'});
function weekLabel(first:string,last:string,today:string){
 const from=dateOf(first),to=dateOf(last);
 if(from.getFullYear()!==to.getFullYear()){
  const dateWithYear=new Intl.DateTimeFormat('nl-BE',{day:'numeric',month:'short',year:'numeric'});
  return dateWithYear.format(from)+' – '+dateWithYear.format(to);
 }
 const range=from.getMonth()===to.getMonth()
  ?from.getDate()+'–'+shortDate.format(to)
  :shortDate.format(from)+' – '+shortDate.format(to);
 return first.slice(0,4)===today.slice(0,4)?range:range+' '+to.getFullYear();
}
type InsightsPanel='history'|'more';

function InsightsPeriod({unit,children,onMove}:{unit:'week'|'maand';children:ReactNode;onMove:(direction:-1|1)=>void}){
 return <div className={'insights-period '+(unit==='week'?'insights-week':'monthbar')}>
  <h2 aria-live="polite">{children}</h2>
  <div className="insights-period-actions">
   <button type="button" className="iconbtn" aria-label={'Vorige '+unit} onClick={()=>onMove(-1)}><Icon name="left"/></button>
   <button type="button" className="iconbtn" aria-label={'Volgende '+unit} onClick={()=>onMove(1)}><Icon name="right"/></button>
  </div>
 </div>;
}

function InsightsDisclosure({id,title,open,onToggle,children}:{
 id:InsightsPanel;title:string;open:boolean;onToggle:()=>void;children:ReactNode;
}){
 const panelId='insights-'+id;
 const reduced=useReducedMotion();
 return <div className="insights-details">
  <h3><button type="button" className="insights-details-toggle" id={panelId+'-toggle'}
   aria-expanded={open} aria-controls={panelId} onClick={onToggle}>
   {title}<Icon name="right"/>
  </button></h3>
  <div id={panelId} role="region" aria-labelledby={panelId+'-toggle'} aria-hidden={!open} inert={!open}>
   <AnimatePresence initial={false}>
    {open&&<motion.div key={id} className="insights-details-fold" initial={{height:0}}
     animate={{height:'auto'}} exit={{height:0}} transition={{duration:reduced?0:.18,ease:[.2,.7,.25,1]}}>
     <div className="insights-details-body">{children}</div>
    </motion.div>}
   </AnimatePresence>
  </div>
 </div>;
}

/** Idle figures only change at midnight or when today's shift settles. */
function insightsClock(s:State,now:number){
 if(s.active)return now;
 const day=datekey(new Date(now)),shift=effectiveShiftTimes(s,day);
 const end=shift?timeAt(day,shift[1]):Infinity;
 return now>=end?end:timeAt(day,'00:00');
}

const InsightsHistory=memo(History);

const Insights=memo(function Insights({s,now,onEdit}:{s:State;now:number;onEdit:(x:Log)=>void}){
 const currentDate=new Date(now),today=datekey(currentDate);
 const [month,setMonth]=useState(()=>new Date(currentDate.getFullYear(),currentDate.getMonth(),1));
 const [firstWeek]=useState(()=>wholeWeek(today)[0]);
 const [week,setWeek]=useState(0);
 const weekChart=useRef<PauseChartActions>(null);
 const [weekday,setWeekday]=useState(()=>(dateOf(today).getDay()+6)%7);
 const [panel,setPanel]=useState<InsightsPanel|null>(null);
 const [horizon,setHorizon]=useState(4);
 const st=useMemo(()=>budgetSummary(s,month,now),[s,month,now]);
 const remaining=st.future.length,debt=Math.max(0,-st.balance);
 const canAdjust=debt>0&&remaining>0;
 const n=Math.max(1,Math.min(horizon,remaining));
 const averageLimit=(days:string[])=>days.length?days.reduce((total,day)=>total+effectiveDayLimit(s,day),0)/days.length:LIMIT;
 const target=canAdjust&&panel==='more'?compensate(st.balance,n,averageLimit(st.future.slice(0,n))):0;
 const status=debt>0?adviceDuration(Math.max(1,Math.floor(debt)))+' boven':'Binnen je limiet';
 const getWeek=useCallback((index:number)=>{
  const monday=dateOf(firstWeek);
  monday.setDate(monday.getDate()+7*index);
  const data=wholeWeek(datekey(monday)).map(day=>({day,seconds:sum(s,day,0,false)}));
  return {data,limit:effectiveDayLimit(s,data[weekday].day)};
 },[firstWeek,s,weekday]);
 const {data:chartData,limit:chartLimit}=useMemo(()=>getWeek(week),[getWeek,week]);
 const {day:selectedDay,seconds:selectedSeconds}=chartData[weekday];
 const worked=selectedDay<=today&&(selectedSeconds>0||plannedWorkday(s,selectedDay)||s.active?.day===selectedDay);
 const selectedDuration=adviceDuration(Math.floor(selectedSeconds))||'0 min';
 const firstDay=st.days[0],lastDay=st.days.at(-1)!;
 const history=useMemo(()=>{
  if(panel!=='history')return [];
  const byDay=new Map<string,{logs:Log[];seconds:number}>();
  for(const log of s.logs){
   if(log.day<firstDay||log.day>lastDay)continue;
   const group=byDay.get(log.day)??{logs:[],seconds:0};
   group.logs.push(log);
   group.seconds+=Math.max(0,(log.end-log.start)/1000);
   byDay.set(log.day,group);
  }
  return [...byDay.entries()].sort(([a],[b])=>b.localeCompare(a));
 },[panel,s.logs,firstDay,lastDay]);
 const dayLabel=(day:string)=>dateOf(day).toLocaleDateString('nl-BE',{weekday:'short',day:'numeric',month:'short'});
 const onMoveWeek=(direction:-1|1)=>{
  if(weekChart.current)weekChart.current.moveWeek(direction);
  else setWeek(current=>current+direction);
 };
 const onMoveMonth=(direction:number)=>{
  setMonth(current=>new Date(current.getFullYear(),current.getMonth()+direction,1));
  setPanel(current=>current==='more'?null:current);
 };
 const onToggle=(next:InsightsPanel)=>setPanel(value=>value===next?null:next);
 return <div className="insights-layout">
  <h1 className="insights-title">Inzichten</h1>
  <section className="surface insights-chart" aria-label="Pauzes per week">
   <InsightsPeriod unit="week" onMove={onMoveWeek}>{weekLabel(chartData[0].day,chartData[6].day,today)}</InsightsPeriod>
   <Suspense fallback={<div className="pause-chart-viewport" aria-hidden="true"/>}>
    <PauseChart ref={weekChart} week={week} getWeek={getWeek} selected={weekday}
     onSelect={setWeekday} onMoveWeek={setWeek}/>
   </Suspense>
   <div className="insights-day" role="status">
    <span>{dayLabel(selectedDay)}<strong>{worked?selectedDuration+' gepauzeerd':'Nog niet gewerkt'}</strong></span>
    <span className="insights-day-limit">Daglimiet {chartLimit/60} min</span>
   </div>
  </section>
  <section className="insights-month" aria-label="Maandcijfers">
   <InsightsPeriod unit="maand" onMove={onMoveMonth}>{month.toLocaleDateString('nl-BE',{month:'long',year:'numeric'})}</InsightsPeriod>
   <dl className="insights-metrics">
    <div>
     <dt>Maandgemiddelde</dt>
     <dd className={st.avg>averageLimit(st.past)?'warn':undefined}>{st.past.length?fmt(st.avg):'—'}
      {st.past.length>0&&<small>{st.past.length} {st.past.length===1?'werkdag':'werkdagen'}</small>}
     </dd>
    </div>
    <div><dt>Maandstatus</dt><dd className={debt>0?'warn':undefined}>{st.past.length?status:'—'}</dd></div>
   </dl>
   <div className="insights-disclosures">
    {canAdjust&&<InsightsDisclosure id="more" title="Meer cijfers" open={panel==='more'} onToggle={()=>onToggle('more')}>
     {panel==='more'&&<section className="insights-adjustment">
      <h4>Bijsturen</h4>
      <p className="muted">Nog {remaining} {remaining===1?'werkdag':'werkdagen'} gepland.</p>
      <label htmlFor="horizon">Over hoeveel werkdagen?</label>
      <select id="horizon" value={n} onChange={event=>setHorizon(+event.target.value)}>{Array.from({length:remaining},(_,i)=>i+1).map(v=><option key={v} value={v}>{v} {v===1?'werkdag':'werkdagen'}</option>)}</select>
      <dl className="insights-facts"><div><dt>Gemiddelde pauzetijd per werkdag</dt><dd className={target<0?'warn':undefined}>{target<0?'Niet haalbaar':fmt(target)}</dd></div></dl>
      <p className="muted">{target<0?'Kies meer werkdagen.':'Gemiddeld '+fmt(debt/n)+' minder per werkdag.'}</p>
      <p className="muted">Hou je aan de pauzeregels, ook als je nog tijd over hebt.</p>
     </section>}
    </InsightsDisclosure>}
    <InsightsDisclosure id="history" title="Historiek" open={panel==='history'} onToggle={()=>onToggle('history')}>
     {panel==='history'&&(history.length?history.map(([day,{logs,seconds}])=><div key={day} className="insights-history-day">
      <h4>{dayLabel(day)} <span className="muted">· {fmt(seconds+(s.active?.day===day?elapsed(s,now):0))}</span></h4>
      <InsightsHistory logs={logs} onEdit={onEdit}/>
     </div>):<p className="muted">Nog geen pauzes.</p>)}
    </InsightsDisclosure>
   </div>
  </section>
 </div>;
});
function Sheet({children,onClose,title,onBack,backLabel='Terug naar instellingen',blurBackground=false,popupClassName=''}:{children:ReactNode;onClose:()=>void;title:string;onBack?:()=>void;backLabel?:string;blurBackground?:boolean;popupClassName?:string}){
 const [open,setOpen]=useState(!blurBackground);
 useEffect(()=>{
  if(!blurBackground)return;
  const frame=requestAnimationFrame(()=>setOpen(true));
  return ()=>cancelAnimationFrame(frame);
 },[blurBackground]);
 const contentRef=useRef<HTMLDivElement>(null);const headingRef=useRef<HTMLDivElement>(null);const prevTitle=useRef(title);useEffect(()=>{if(prevTitle.current!==title){prevTitle.current=title;contentRef.current?.scrollTo({top:0});headingRef.current?.focus()}},[title]);return <Drawer.Root open={open} swipeDirection="down" onOpenChange={v=>setOpen(v)} onOpenChangeComplete={v=>{if(!v)onClose()}}><Drawer.Portal><Drawer.Backdrop className={blurBackground?"sheet-backdrop settings-backdrop":"sheet-backdrop"}/><Drawer.Viewport className="sheet-viewport"><Drawer.Popup className={'sheet-popup '+popupClassName}><div className="sheet-grip" aria-hidden="true"/><Drawer.Content className="sheet-content" ref={contentRef}><div className="row sheet-heading"><div className="sheet-title-group" ref={headingRef} tabIndex={-1}>{onBack&&<button type="button" className="smallbtn settings-back" aria-label={backLabel} onClick={onBack}><Icon name="left"/></button>}<Drawer.Title>{title}</Drawer.Title></div><Drawer.Close className="smallbtn">Sluiten</Drawer.Close></div>{children}</Drawer.Content></Drawer.Popup></Drawer.Viewport></Drawer.Portal></Drawer.Root>}
function Edit({old,mutate,onClose}:{old?:Log;mutate:Mutate;onClose:()=>void}){
 const now=Date.now(),[day,setDay]=useState(old?.day||datekey(new Date(now)));
 const originalStart=old?localTime(old.start):undefined,originalEnd=old?localTime(old.end):undefined;
 const [start,setStart]=useState((originalStart??localTime(Math.max(new Date(day+'T00:00:00').getTime(),now-300000))).slice(0,5));
 const [end,setEnd]=useState((originalEnd??localTime(now)).slice(0,5));
 const [error,setError]=useState(''),[confirmDelete,setConfirmDelete]=useState(false);
 function submit(e:FormEvent){
  e.preventDefault();
  const startValue=originalStart?.slice(0,5)===start?originalStart:start;
  const endValue=originalEnd?.slice(0,5)===end?originalEnd:end;
  const times=pauseEntryTimes(day,startValue,endValue,old);
  if(!times){setError('Kies een geldige begin- en eindtijd.');return}
  const entry:Log={id:old?.id??crypto.randomUUID(),day,...times};
  let invalid=false;
  const ok=mutate(s=>{
   if(old?.day===day&&old.start===entry.start&&old.end===entry.end)return s;
   if(!validLog(s,entry,Date.now())){invalid=true;return s}
   return {...s,logs:[...s.logs.filter(log=>log.id!==entry.id),entry]};
  });
  if(invalid)setError('Het einde moet na het begin liggen. Pauzes mogen niet overlappen of in de toekomst liggen.');
  else if(ok){toast.success(old?'Pauze aangepast':'Pauze toegevoegd');onClose()}
  else setError('Opslaan mislukt. Je gegevens zijn niet overschreven.');
 }
 function remove(){
  if(!confirmDelete){setConfirmDelete(true);return}
  if(mutate(s=>({...s,logs:s.logs.filter(log=>log.id!==old?.id)}))){
   toast.success('Pauze verwijderd');
   onClose();
  }
 }
 const timeInput={type:'time','aria-describedby':error?'pause-edit-error':undefined};
 return <Sheet onClose={onClose} title={old?'Pauze wijzigen':'Pauze toevoegen'}>
  <form onSubmit={submit}>
   <label htmlFor="date">Datum</label>
   <input id="date" type="date" value={day} onChange={e=>{setDay(e.target.value);setError('')}} required/>
   <label htmlFor="start">Begin</label>
   <input id="start" {...timeInput} value={start} onChange={e=>{setStart(e.target.value);setError('')}} required/>
   <label htmlFor="end">Einde</label>
   <input id="end" {...timeInput} value={end} onChange={e=>{setEnd(e.target.value);setError('')}} required/>
   {error&&<p className="warn" id="pause-edit-error" role="alert">{error}</p>}
   <button className="primary" type="submit">Opslaan</button>
   {old&&<button type="button" className="smallbtn danger" onClick={remove}>{confirmDelete?'Verwijder pauze':'Pauze verwijderen'}</button>}
  </form>
 </Sheet>
}
function DayEnd({s,day,mutate,onClose,onCalendar}:{s:State;day:string;mutate:Mutate;onClose:()=>void;onCalendar:()=>void}){
 const base=plannedWorkday(s,day)?shiftTimes(s.days[day].shift,day,zotteFreeDay(s,day)):null;
 const current=effectiveShiftTimes(s,day);
 const [start,setStart]=useState(current?.[0]??''),[end,setEnd]=useState(current?.[1]??''),[error,setError]=useState('');
 const errorId=error?'shift-hours-error':undefined;
 const save=(reset=false)=>{
  let problem='';
  const ok=mutate(x=>{
   try{return setShiftHours(x,day,reset?null:start,reset?null:end)}
   catch(err){problem=err instanceof Error?err.message:'Ongeldige shifturen';return x}
  });
  if(problem)setError(problem);
  else if(ok){toast.success(reset?'Standaarduren hersteld':'Shifturen opgeslagen');onClose()}
  else setError('Opslaan mislukt.');
 };
 return <Sheet onClose={onClose} title="Werkdag aanpassen">
  <p className="muted">{dateOf(day).toLocaleDateString('nl-BE',{weekday:'long',day:'numeric',month:'long'})}</p>
  {base?<form className="day-end-form" noValidate onSubmit={e=>{e.preventDefault();save()}}>
   <div className="row"><span>Geplande shift</span><strong>{base.join('–')}</strong></div>
   <label htmlFor="shift-start">Start om</label>
   <input id="shift-start" type="time" value={start} required aria-invalid={!!error} aria-describedby={errorId} onChange={e=>{setStart(e.target.value);setError('')}}/>
   <label htmlFor="shift-end">Klaar om</label>
   <input id="shift-end" type="time" value={end} required aria-invalid={!!error} aria-describedby={errorId} onChange={e=>{setEnd(e.target.value);setError('')}}/>
   <div className="end-presets" role="group" aria-label="Snelle keuze voor het einduur">
    {[30,60,120].map(v=>{
     const [h,m]=base[1].split(':').map(Number),mins=h*60+m-v;
     const time=String(Math.floor(mins/60)).padStart(2,'0')+':'+String(mins%60).padStart(2,'0');
     return <button key={v} type="button" className="secondary" disabled={!start||time<=start} aria-pressed={end===time} onClick={()=>{setEnd(time);setError('')}}>{v===120?'2u':v===60?'1u':'30 min'} eerder</button>;
    })}
   </div>
   <p className="muted">Dit geldt alleen voor deze dag. Je pauzetijd volgt je geplande werktijd zonder lunch.</p>
   {error&&<p className="warn" id={errorId} role="alert">{error}</p>}
   <button type="submit" className="primary">Opslaan</button>
   {(s.startOverrides?.[day]||s.endOverrides?.[day])&&<button type="button" className="smallbtn" onClick={()=>save(true)}>Standaarduren terugzetten</button>}
  </form>:<p className="muted">Geen werkdag ingepland. Pas je planning aan.</p>}
  <button className="secondary day-calendar-link" onClick={onCalendar}>Naar Agenda <Icon name="right"/></button>
 </Sheet>;
}
function LunchEdit({s,day,mutate,onClose}:{s:State;day:string;mutate:Mutate;onClose:()=>void}){
 const stored=s.lunches?.[day],times=lunchTimes(s,day);
 const [value,setValue]=useState(stored??''),[error,setError]=useState('');
 const save=(start:string|null)=>{
  const problem=changeLunch(mutate,day,()=>start);
  if(problem){setError(problem);return}
  toast.success(start?'Lunch opgeslagen om '+start:'Lunchtijd verwijderd');
  onClose();
 };
 return <Sheet title="Lunch vandaag" onClose={onClose}>
  <p className="muted">{stored&&!times?'Je lunch valt buiten je aangepaste shift. Kies een ander uur.':stored?'Pas het uur aan als je lunch later begint.':'Vul de lunchtijd uit je planning in.'} Je lunch duurt 30 minuten.</p>
  <form onSubmit={event=>{event.preventDefault();save(value)}}>
   <label htmlFor="lunch-start">{stored?'Starttijd':'Geplande lunchtijd'}</label><input id="lunch-start" type="time" required value={value} onChange={event=>{setValue(event.target.value);setError('')}}/>
   {error&&<p role="alert" className="warn">{error}</p>}<button type="submit" className="primary">Opslaan</button>
  </form>
  {stored&&<button type="button" className="smallbtn" onClick={()=>save(null)}>Tijd verwijderen</button>}
 </Sheet>
}
function NotificationSettings({s,mutate}:{s:State;mutate:Mutate}){
 const prefs=notificationPrefs(s),set=(f:(p:NotificationPrefs)=>NotificationPrefs)=>mutate(x=>({...x,notificationPrefs:f(notificationPrefs(x))}));
 return <section className="notification-settings"><h3>Tijdens je pauze</h3><p className="muted notice-lead-label" id="notice-lead-label">Vóór de voorgestelde tijd of je limiet</p><div className="lead-options" role="group" aria-labelledby="notice-lead-label">{ALERT_LEADS.map(v=><button key={v} type="button" aria-pressed={prefs.leads.includes(v)} onClick={()=>set(p=>({...p,leads:p.leads.includes(v)?p.leads.filter(x=>x!==v):[...p.leads,v]}))}>{v===90?'90 sec':v===30?'30 sec':v/60+' min'}</button>)}</div><label className="row notification-toggle"><span>10 minuten bereikt</span><input type="checkbox" role="switch" className="setting-switch" checked={prefs.session} onChange={e=>set(p=>({...p,session:e.target.checked}))}/></label><label className="row notification-toggle"><span>Pauzetijd voor vandaag op</span><input type="checkbox" role="switch" className="setting-switch" checked={prefs.budget} onChange={e=>set(p=>({...p,budget:e.target.checked}))}/></label><h3>Tijdens je shift</h3><label className="row notification-toggle"><span>Goed moment voor een pauze</span><input type="checkbox" role="switch" className="setting-switch" checked={prefs.smart!==false} onChange={e=>set(p=>({...p,smart:e.target.checked}))}/></label><label className="row notification-toggle"><span>Bijna klaar met werken</span><select aria-label="Melding voor einde shift" value={prefs.shiftLead} onChange={e=>set(p=>({...p,shiftLead:Number(e.target.value)}))}>{SHIFT_LEADS.map(v=><option key={v} value={v}>{v?v+' min vooraf':'Uit'}</option>)}</select></label><p className="muted">Meldingen houden rekening met je aangepaste eindtijd.</p></section>
}
function exportData(s:State){let raw:string|null=null;try{raw=localStorage.getItem(KEY)}catch{}const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([raw??JSON.stringify(s,null,2)],{type:'application/json'}));a.download='break-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
const weekDayNames=['Maandag','Dinsdag','Woensdag','Donderdag','Vrijdag'];
const officeWeekdays=[...weekDayNames,'Zaterdag'];
function OfficeDaySettings({saved,mutate}:{saved:State['officeDays'];mutate:Mutate}){
 const [draft,setDraft]=useState<number[]|null>(null);
 const selected=draft??saved??[];
 const hasChanges=selected.length!==saved?.length||selected.some(day=>!saved?.includes(day));
 const save=(days:number[]|null)=>{
  if(!mutate(state=>setOfficeDays(state,days)))return;
  setDraft(null);
  toast.success(days?'Kantoordagen opgeslagen':'Vaste kantoordagen verwijderd');
 };
 return <section className="office-day-settings">
  <h3>Vaste kantoordagen</h3>
  <p className="muted" id="office-days-help">Kies twee vaste kantoordagen. Bij het invullen van een week worden die automatisch op kantoor gezet. Je bestaande planning blijft staan.</p>
  <div className="lead-options" role="group" aria-label="Kantoordagen" aria-describedby="office-days-help">
   {officeWeekdays.map((name,index)=>{
    const day=index+1,chosen=selected.includes(day);
    return <button type="button" key={day} aria-pressed={chosen} disabled={!chosen&&selected.length===2}
     onClick={()=>setDraft(chosen?selected.filter(value=>value!==day):[...selected,day])}>{name}</button>;
   })}
  </div>
  <div className="row office-day-actions">
   <button type="button" className="secondary" disabled={selected.length!==2||!hasChanges} onClick={()=>save(selected)}>Opslaan</button>
   {saved&&<button type="button" className="smallbtn" onClick={()=>save(null)}>Vaste dagen verwijderen</button>}
  </div>
 </section>;
}
function FreeDaySelect({value,onChange}:{value:number;onChange:(v:number)=>void}){return <select aria-label="Vrije dag bij zotte shift" value={value} onChange={e=>onChange(Number(e.target.value))}>{weekDayNames.map((l,i)=><option key={l} value={i+1}>{l}</option>)}</select>}
function PrivacyDetails(){
 const available=visitCountingAvailable();
 const [allowed,setAllowed]=useState(visitCountingAllowed);
 const [error,setError]=useState(false);
 const change=(value:boolean)=>{
  if(!setVisitCounting(value)){setError(true);return}
  setError(false);
  setAllowed(value);
  if(value)startVisitCounting();
 };
 return <div className="settings-help-page">
  <section>
   <h3>Op je toestel</h3>
   <div className="settings-rule-copy"><p className="muted">Je pauzes, shiften en instellingen blijven in deze browser of app. Je hebt geen account nodig. Een back-up bewaar je zelf als bestand.</p></div>
  </section>
  <section>
   <h3>Pushmeldingen</h3>
   <div className="settings-rule-copy"><p className="muted">Als je pushmeldingen aanzet, bewaart de server tijdelijk de toestelregistratie en geplande meldingen om ze te kunnen versturen.</p></div>
  </section>
  <section>
   <h3>Bezoeken</h3>
   <div className="settings-rule-copy">
    <p className="muted">Vercel bewaart technische logs om de site te laten draaien. Als je de bezoekenteller toestaat, telt Vercel bezoeken aan de startpagina zonder cookies. Vercel kan daarbij je browser, geschatte locatie en de verwijzende site verwerken.</p>
    {!available&&<p className="muted">Je kunt dit instellen op break.jordy.beer.</p>}
   </div>
   {available&&<label className="row notification-toggle">
    <span>Bezoekenteller toestaan</span>
    <input type="checkbox" role="switch" className="setting-switch" checked={allowed} onChange={event=>change(event.target.checked)}/>
   </label>}
   {error&&<p className="muted" role="status">Je keuze kon niet worden bewaard. Probeer opnieuw.</p>}
  </section>
 </div>;
}
function Welcome({onClose,onStart,mutate}:{onClose:()=>void;onStart:()=>void;mutate:Mutate}){
 const [free,setFree]=useState<number|null>(null);
 const [privacy,setPrivacy]=useState(false);
 const start=()=>{
  if(mutate(state=>{
   const next=free===null?state:setZotteFreeDay(state,freeDayChangeDate(state,datekey(new Date())),free);
   return {...next,setupSeen:true};
  }))onStart();
 };
 return <Sheet title={privacy?'Privacy':'Welkom bij break.'} onClose={onClose} onBack={privacy?()=>setPrivacy(false):undefined} backLabel="Terug naar welkom">
  {privacy?<PrivacyDetails/>:<>
  <p className="welcome-intro">Plan je werkweek en hou je pauzetijd bij.</p>
  <div className="welcome-limits"><span><strong>15–30 min</strong><small>per werkdag</small></span><span><strong>10 min</strong><small>per pauze</small></span></div>
  <details className="welcome-setup">
   <summary>Vrije dag bij zotte shift instellen</summary>
   <label className="row notification-toggle"><span>Betaalde vrije dag</span><FreeDaySelect value={free??3} onChange={setFree}/></label>
  </details>
  <div className="row welcome-privacy">
   <p className="muted">Je pauzes en shiften blijven op dit toestel.</p>
   <button type="button" className="smallbtn" onClick={()=>setPrivacy(true)}>Privacy</button>
  </div>
  <button className="primary welcome-start" onClick={start}>Plan mijn shiften</button><button className="smallbtn welcome-skip" onClick={onClose}>Later instellen</button>
  </>}
 </Sheet>
}
function Settings({s,onClose,mutate,offline,keepAwake,setKeepAwake,awake,push}:{s:State;onClose:()=>void;mutate:Mutate;offline:string;keepAwake:boolean;setKeepAwake:(v:boolean)=>void;awake:boolean;push:ReturnType<typeof useWebPush>}){const [msg,setMsg]=useState(''),[pending,setPending]=useState<string|null>(null);const from=freeDayChangeDate(s,datekey(new Date()));const [page,setPage]=useState<'root'|'work'|'notices'|'data'|'help'|'privacy'>('root');
 const [noticesBack,setNoticesBack]=useState<'root'|'help'>('root');
 const title={root:'Instellingen',work:'Werkregeling',notices:'Meldingen',data:'App & gegevens',help:'Uitleg',privacy:'Privacy'}[page];
 const menu=[{id:'work',icon:'shifts',label:'Werkregeling',detail:s.officeDays?s.officeDays.map(day=>officeWeekdays[day-1]).join(' en ')+' op kantoor':weekDayNames[zotteFreeDay(s,from)-1]+' vrij bij zotte shift'},{id:'notices',icon:'bell',label:'Meldingen',detail:'Pauzemeldingen '+(notificationPrefs(s).smart===false?'uit':'aan')},{id:'data',icon:'phone',label:'App & gegevens',detail:'Scherm en back-up'}] as const;
 const navigate=(v:typeof page)=>{
  if(page==='data'&&v!=='data')setPending(null);
  if(v==='notices')setNoticesBack(page==='help'?'help':'root');
  setMsg('');
  setPage(v);
 };
 const back=page==='privacy'?'data':page==='notices'?noticesBack:'root';
 return <Sheet blurBackground onClose={onClose} title={title} onBack={page==='root'?undefined:()=>navigate(back)} backLabel={back==='data'?'Terug naar app en gegevens':back==='help'?'Terug naar uitleg':undefined}>
 {page==='root'&&<><div className="settings-menu">{menu.map(item=><motion.button type="button" className="settings-menu-row" key={item.id} whileTap={{scale:.98}} onClick={()=>navigate(item.id)}><span className="settings-menu-icon"><Icon name={item.icon}/></span><span className="settings-menu-copy"><strong>{item.label}</strong><span className="muted">{item.detail}</span></span><Icon name="right"/></motion.button>)}<button type="button" className="settings-menu-row settings-help-row" onClick={()=>navigate('help')}><span>Uitleg</span><Icon name="right"/></button></div><p className="muted settings-version">break. · v0.14.15</p></>}
 {page==='work'&&<><section className="notification-settings"><label className="row notification-toggle"><span>Vrije dag bij zotte shift</span><FreeDaySelect value={zotteFreeDay(s,from)} onChange={v=>{if(mutate(x=>setZotteFreeDay(x,freeDayChangeDate(x,datekey(new Date())),v)))toast.success('Vrije dag aangepast',{description:'Controleer je planning.'})}}/></label><p className="muted">Geldt vanaf {dateOf(from).toLocaleDateString('nl-BE',{weekday:'short',day:'numeric',month:'short'})}. Eerdere weken blijven ongewijzigd. Controleer je planning.</p></section><OfficeDaySettings saved={s.officeDays} mutate={mutate}/></>}
 {page==='help'&&<div className="settings-help-page">
  <section aria-labelledby="settings-help-rules">
   <h3 id="settings-help-rules">Pauzes &amp; lunch</h3>
   <div className="settings-limits">
    <div><span className="muted">Per dag</span><strong>15–30 min</strong></div>
    <div><span className="muted">Per pauze</span><strong>10 min</strong></div>
   </div>
   <div className="settings-rule-copy">
    <p className="muted">Bij maximaal 4 uur geplande werktijd krijg je 15 min pauze. Bij meer dan 4 uur krijg je 30 min. Je lunch telt niet mee als werktijd.</p>
    <h4>Lunch</h4>
    <p className="muted">Vul op Vandaag in hoe laat je lunch begint. Je lunch duurt 30 minuten. Als je gesprek uitloopt, tik je op de lunchtijd om die te verschuiven.</p>
    <h4>Wanneer mag je pauzeren?</h4>
    <p className="muted">Neem geen pauze in het eerste of laatste halfuur van je shift. Hou ook een halfuur vrij vóór en na je lunch.</p>
   </div>
  </section>
  <section aria-labelledby="settings-help-advice">
   <h3 id="settings-help-advice">Pauzes voorstellen</h3>
   <div className="settings-rule-copy">
    <p className="muted">Break kijkt naar je shift, lunch en vorige pauzes om een moment en een duur voor te stellen. Je hoeft je pauzetijd niet op te gebruiken.</p>
    <h4>Je persoonlijke ritme</h4>
    <p className="muted">Hoe vaker je pauzes bijhoudt, hoe beter de voorstellen bij je passen. Vul je lunchtijd in om voorstellen te zien.</p>
    <button type="button" className="settings-link" onClick={()=>navigate('notices')}>Pauzemeldingen aanpassen <Icon name="right"/></button>
   </div>
  </section>
 </div>}
 {page==='notices'&&<><WebPushSettings push={push}/><NotificationSettings s={s} mutate={mutate}/></>}
 {page==='data'&&<>{'wakeLock' in navigator&&<label className="row wake-option"><span>Scherm aan tijdens je pauze{keepAwake&&s.active&&!awake?' · niet actief':''}</span><input type="checkbox" role="switch" className="setting-switch" checked={keepAwake} onChange={e=>setKeepAwake(e.target.checked)}/></label>}<div className="settings-actions"><button className="secondary" onClick={()=>exportData(s)}>Back-up maken (JSON)</button><button className="secondary" onClick={()=>{try{const raw=localStorage.getItem(BACKUP_KEY);if(!raw){setMsg("Nog geen vorige versie opgeslagen.");return;}const url=URL.createObjectURL(new Blob([raw],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download="break-vorige-versie.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}catch{setMsg("Backup niet beschikbaar.")}}}>Vorige back-up downloaden</button></div><div className="import-area"><h3>Gegevens overzetten</h3><p className="muted">Safari en de beginscherm-app kunnen aparte opslag hebben. Exporteer in de oude omgeving en importeer hier. Bestaande shiften blijven behouden.</p><label className="secondary file-label">Back-up terugzetten<input type="file" accept=".json,application/json" onChange={async e=>{const file=e.target.files?.[0];e.target.value="";if(!file)return;try{if(file.size>5000000)throw Error("Bestand te groot");const raw=await file.text();parseState(raw);mergeBackup(s,raw);setPending(raw);setMsg("Backup gecontroleerd. Bevestig om ontbrekende gegevens toe te voegen.")}catch(err){setPending(null);setMsg(err instanceof Error?err.message:"Ongeldige backup")}}}/></label>{pending&&<div className="row"><button className="smallbtn" onClick={()=>{setPending(null);setMsg("Import geannuleerd.")}}>Annuleer</button><button className="secondary" onClick={()=>{let problem="";const ok=mutate(x=>{try{return mergeBackup(x,pending)}catch(err){problem=err instanceof Error?err.message:"Importconflict";return x}});setMsg(problem||(ok?"Backup toegevoegd. Bestaande gegevens behouden.":"Import mislukt."));if(ok&&!problem)setPending(null)}}>Gegevens toevoegen</button></div>}</div><p className="muted version-line">{offline}</p><button type="button" className="settings-link" onClick={()=>navigate('privacy')}>Privacy <Icon name="right"/></button></>}
 {page==='privacy'&&<PrivacyDetails/>}
 {msg&&<p className="muted settings-feedback" role="status">{msg}</p>}
 </Sheet>}
type Tab='today'|'shifts'|'insights';
const navigation=[
 {tab:'today',label:'Vandaag',text:'Van\u00addaag'},
 {tab:'shifts',label:'Agenda',text:'Agen\u00adda'},
 {tab:'insights',label:'Inzichten',text:'In\u00adzich\u00adten'},
] as const;
const currentMonth=()=>new Date(new Date().getFullYear(),new Date().getMonth(),1);
// The taller iPhone screens use a home indicator in place of a Home button.
const iPhoneStandalone = 'standalone' in navigator && navigator.standalone === true &&
 navigator.userAgent.includes('iPhone') && Math.max(screen.width,screen.height)>=2*Math.min(screen.width,screen.height);
function App(){
 const [loaded]=useState(()=>{try{const raw=localStorage.getItem(KEY);return {state:parseState(raw),error:'',fresh:raw===null}}catch{return {state:initial(),fresh:false,error:'Lokale opslag kan niet worden gelezen. Er wordt niets overschreven.'}}});
 const [s,setS]=useState(loaded.state),[error,setError]=useState(loaded.error),[now,setNow]=useState(Date.now),[tab,setTab]=useState<Tab>('today'),[month,setMonth]=useState(currentMonth),[modal,setModal]=useState<null|{kind:'welcome'}|{kind:'settings'}|{kind:'history'}|{kind:'outside';reason:string}|{kind:'day-end';day:string}|{kind:'lunch';day:string}|{kind:'edit';old?:Log} >(loaded.fresh?{kind:'welcome'}:null),[alert,setAlert]=useState('');
 const [offline,setOffline]=useState('Offline voorbereiden…'),[update,setUpdate]=useState<ServiceWorkerRegistration|null>(null),[online,setOnline]=useState(navigator.onLine),[keepAwake,setKeepAwake]=useState(false),[awake,setAwake]=useState(false);
 useEffect(()=>{void prepareOffline(setOffline,setUpdate);const sync=()=>setOnline(navigator.onLine);window.addEventListener('online',sync);window.addEventListener('offline',sync);return()=>{window.removeEventListener('online',sync);window.removeEventListener('offline',sync)}},[]);
 useEffect(()=>{if(!keepAwake||!s.active||!('wakeLock' in navigator)){setAwake(false);return;}let cancelled=false,pending=false,lock:WakeLockSentinel|null=null;const acquire=async()=>{if(cancelled||pending||document.hidden||lock&&!lock.released)return;pending=true;try{const next=await navigator.wakeLock.request('screen');if(cancelled||document.hidden){await next.release();return;}lock=next;setAwake(true);next.addEventListener('release',()=>{if(!cancelled)setAwake(false)})}catch{if(!cancelled)setAwake(false)}finally{pending=false}};void acquire();document.addEventListener('visibilitychange',acquire);return()=>{cancelled=true;document.removeEventListener('visibilitychange',acquire);void lock?.release().catch(()=>{});setAwake(false)}},[keepAwake,s.active]);
 const push=useWebPush(s,now),replacesLocalPush=push.replacesLocal;
 const ref=useRef(s);
 const mutate=useCallback<Mutate>((fn)=>{try{const next=persistChange(localStorage,fn);ref.current=next;setS(next);setError('');setNow(Date.now());return true}catch{setError('Lokale opslag niet beschikbaar of ongeldig. Je bestaande gegevens zijn niet overschreven.');return false}},[]);
 useEffect(()=>{const sync=()=>{try{const next=parseState(localStorage.getItem(KEY));ref.current=next;setS(next);setError('')}catch{setError('Lokale opslag kan niet worden gelezen.')}setNow(Date.now())};const onStorage=(e:StorageEvent)=>{if(e.key===KEY||e.key===null)sync()};const onVisible=()=>{if(!document.hidden)sync()};window.addEventListener('storage',onStorage);document.addEventListener('visibilitychange',onVisible);window.addEventListener('pageshow',sync);const id=window.setInterval(()=>setNow(Date.now()),500);return ()=>{clearInterval(id);window.removeEventListener('storage',onStorage);document.removeEventListener('visibilitychange',onVisible);window.removeEventListener('pageshow',sync)}},[]);
 useEffect(()=>{if(!s.active){setAlert('');return}const due=dueAlerts(s,now);if(!due.length)return;let deliver:typeof due=[];const ok=mutate(x=>{deliver=dueAlerts(x,Date.now());return deliver.length?{...x,alerts:[...x.alerts,...deliver.map(y=>y[0])]}:x});if(ok&&deliver.length){const latest=currentPauseAlert(ref.current,Date.now(),deliver);if(!latest)return;const msg=latest[2];setAlert(msg);if(!replacesLocalPush){const active=ref.current.active,timing=pauseAlertTiming(ref.current,now);if(active&&timing){const {title,body}=pauseTimerNotification(latest[0],active.start,timing);void showAlert(body,title)}try{navigator.vibrate?.([70,60,70])}catch{}}}},[now,s.active,s.alerts,mutate,replacesLocalPush]);
 useEffect(()=>{if(replacesLocalPush)return;const reminder=dueShiftReminder(s,now);if(!reminder)return;let deliver:ReturnType<typeof dueShiftReminder>=null;const ok=mutate(x=>{deliver=dueShiftReminder(x,Date.now());return deliver?{...x,shiftNoticeDay:deliver.day}:x});const result=deliver as ReturnType<typeof dueShiftReminder>;if(ok&&result){void showAlert(result.message,'Bijna klaar!','break-shift');if(!document.hidden)toast.info('Bijna klaar!',{description:result.message})}},[now,s,mutate,replacesLocalPush]);
 useEffect(()=>{if(replacesLocalPush)return;const a=smartPauseReminder(s,now);if(!a)return;if(document.hidden&&(!('Notification' in window)||Notification.permission!=='granted'))return;let sent:ReturnType<typeof smartPauseReminder>=null;const ok=mutate(x=>{sent=smartPauseReminder(x,Date.now());return sent?{...x,smartNotice:{day:sent.day,anchor:sent.anchor,at:Date.now()}}:x});const result=sent as ReturnType<typeof smartPauseReminder>;if(ok&&result){const {title,body}=pauseProposalNotification(result);if('Notification' in window&&Notification.permission==='granted')void showAlert(body,title,'break-suggest');else if(!document.hidden)toast.info(title,{description:body})}},[now,s,mutate,replacesLocalPush]);
 const togglePause=useCallback((expected:boolean,allowOutside=false)=>{
  let completed:Log|undefined,mismatch=false,warning:string|null=null;
  const ok=mutate(state=>{
   if(!!state.active!==expected){mismatch=true;return state}
   const at=Date.now();
   if(!expected&&!allowOutside){
    warning=pauseStartWarning(state,at);
    if(warning)return state;
   }
   const advice=expected?null:nextPause(state,at);
  const targetSeconds=pauseTargetAt(advice,at);
  const next=toggle(state,at,targetSeconds,advice?.extra);
   if(expected)completed=next.logs.at(-1);
   return next;
  });
  if(!ok)return;
  if(mismatch){toast.info(expected?'Je bent niet in pauze':'Je bent al in pauze');return}
  if(warning){setModal({kind:'outside',reason:warning});return}
  if(completed){
   const duration=(completed.end-completed.start)/1000;
   toast.success('Pauze opgeslagen',{description:fmt(duration)+' min'+(duration>SESSION?' · boven pauzelimiet':'')});
  }
 },[mutate]);
 const requestPause=()=>togglePause(!!s.active);
 const status=timerStatus(s,now),showDock=tab!=='today'&&!!s.active;
 const chromeRef=useRef<HTMLDivElement>(null);
 useEffect(()=>{const el=chromeRef.current;if(!el)return;const measure=()=>document.documentElement.style.setProperty('--chrome-height',Math.ceil(el.getBoundingClientRect().height)+'px');measure();if(typeof ResizeObserver==='undefined'){window.addEventListener('resize',measure);return()=>window.removeEventListener('resize',measure)}const observer=new ResizeObserver(measure);observer.observe(el,{box:'border-box'});return()=>observer.disconnect()},[]);
 const onMove=(n:number)=>setMonth(d=>new Date(d.getFullYear(),d.getMonth()+n,1)),edit=useCallback((old?:Log)=>setModal({kind:'edit',old}),[]),close=()=>setModal(null);
 const go=useCallback((next:Tab)=>{setTab(next);window.scrollTo({top:0,behavior:'instant'})},[]);
 useEffect(()=>{
  if(modal)return;
  const runShortcut=()=>{
   if(document.hidden)return;
   const url=new URL(location.href),action=url.searchParams.get('actie');
   if(action!=='start-pauze'&&action!=='stop-pauze'&&action!=='lunch'&&action!=='shiften'&&action!=='inzichten')return;
   url.searchParams.delete('actie');
   history.replaceState(history.state,'',url);
   if(action==='shiften'||action==='inzichten'){setMonth(currentMonth());go(action==='shiften'?'shifts':'insights');return}
   go('today');
   if(action==='lunch'){
    const day=datekey(new Date());
    if(plannedWorkday(ref.current,day))setModal({kind:'lunch',day});
    else toast.info('Plan eerst je werkdag in Agenda');
    return;
   }
   togglePause(action==='stop-pauze');
  };
  runShortcut();
  document.addEventListener('visibilitychange',runShortcut);
  return ()=>document.removeEventListener('visibilitychange',runShortcut);
 },[modal,go,togglePause]);

 return <MotionConfig reducedMotion="user"><main aria-label={tab==='shifts'?'Agenda':undefined} className={(showDock?"has-timer-dock ":"")+(tab==="today"?"today-page":"secondary-page "+tab+"-page")}>{tab==='today'&&<header><div><h1>break<span className="good">.</span></h1><p className="muted">{new Date(now).toLocaleDateString('nl-BE',{weekday:'long',day:'numeric',month:'long'})}</p></div></header>}{!online&&<p className="notice" role="status">Offline · je pauzes worden bewaard</p>}{update&&<div className="notice row"><span>Update beschikbaar</span><button className="smallbtn" onClick={()=>{const waiting=update.waiting;if(!waiting){location.reload();return;}navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload(),{once:true});waiting.postMessage('ACTIVATE_UPDATE')}}>Bijwerken</button></div>}{error&&<div className="banner" role="alert">{error} <button className="smallbtn" onClick={()=>exportData(s)}>Back-up maken</button></div>}<AnimatePresence mode="wait" initial={false}><motion.div key={tab} className={tab==='today'?'today-view':undefined} initial={{opacity:0,y:3}} animate={{opacity:1,y:0}} exit={{opacity:0,y:-3}} transition={{duration:.13,ease:'easeOut'}}>{tab==='today'?<Today s={s} now={now} mutate={mutate} onPause={requestPause} onHistory={()=>setModal({kind:'history'})} onLunch={()=>setModal({kind:'lunch',day:datekey(new Date(now))})} onEdit={edit} onPlan={()=>{const day=datekey(new Date(now));if(plannedWorkday(s,day))setModal({kind:'day-end',day});else{setMonth(currentMonth());go('shifts')}}} alert={alert}/>:tab==='shifts'?<Shifts s={s} now={now} month={month} onMove={onMove} mutate={mutate} onDayEdit={day=>setModal({kind:'day-end',day})}/>:<Insights s={s} now={insightsClock(s,now)} onEdit={edit}/>}</motion.div></AnimatePresence>{online&&offline.includes("mislukt")&&<p className="muted offline-status" role="status">{offline}</p>}</main><div className={iPhoneStandalone?"bottom-chrome iphone-standalone":"bottom-chrome"} ref={chromeRef}>{showDock&&<ActivePauseDock status={status} onStop={requestPause}/>}<nav className="nav" aria-label="Navigatie">{navigation.map(({tab:t,label,text})=><button key={t} aria-label={label} className={tab===t&&modal?.kind!=='settings'?'active':''} aria-current={tab===t&&modal?.kind!=='settings'?'page':undefined} onClick={()=>go(t)}>{tab===t&&modal?.kind!=='settings'&&<motion.span className="nav-selection" layoutId="nav-selection" transition={{type:"spring",stiffness:420,damping:38}}/>}<Icon name={t}/><span className="tab-label">{text}</span></button>)}<button type="button" className={modal?.kind==='settings'?'active':''} aria-label="Instellingen" aria-haspopup="dialog" aria-expanded={modal?.kind==='settings'} onClick={()=>setModal({kind:'settings'})}>{modal?.kind==='settings'&&<motion.span className="nav-selection" layoutId="nav-selection" transition={{type:"spring",stiffness:420,damping:38}}/>}<Icon name="settings"/><span className="tab-label">Instel&shy;lingen</span></button></nav></div><Toaster position="top-center" theme="system" visibleToasts={1} duration={2800} toastOptions={{className:"break-toast"}}/>{modal?.kind==='welcome'?<Welcome mutate={mutate} onClose={()=>{mutate(x=>({...x,setupSeen:true}));close()}} onStart={()=>{close();go('shifts')}}/>:modal?.kind==='settings'?<Settings s={s} onClose={close} mutate={mutate} offline={offline} keepAwake={keepAwake} setKeepAwake={setKeepAwake} awake={awake} push={push}/>:modal?.kind==='lunch'?<LunchEdit key={modal.day} s={s} day={modal.day} mutate={mutate} onClose={close}/>:modal?.kind==='day-end'?<DayEnd key={modal.day} s={s} day={modal.day} mutate={mutate} onClose={close} onCalendar={()=>{setMonth(dateOf(modal.day));close();go('shifts')}}/>:modal?.kind==='outside'?<Sheet onClose={close} title="Nu pauzeren?"><p className="muted">{modal.reason} Wil je toch pauzeren?</p><button className="primary outside-confirm" onClick={()=>{close();togglePause(false,true)}}>Toch starten</button></Sheet>:modal?.kind==='history'?<Sheet onClose={close} title="Vandaag · historiek"><History logs={s.logs.filter(x=>x.day===datekey(new Date(now)))} onEdit={edit}/><button className="primary history-add" onClick={()=>edit()}>+ Pauze toevoegen</button></Sheet>:modal?.kind==='edit'?<Edit old={modal.old} mutate={mutate} onClose={close}/>:null}</MotionConfig>
}
const root=createRoot(document.getElementById('root')!);
if(location.hostname==='polish.jordy.beer'&&new URLSearchParams(location.search).has('pushtest')){
 root.render(<Suspense fallback={<p role="status">Pushtest laden…</p>}><PushTestPage/></Suspense>);
}else{
 root.render(<App/>);
 startVisitCounting();
}
