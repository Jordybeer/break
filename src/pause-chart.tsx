/*
 * ChartContainer adapted from shadcn/ui (MIT), Copyright (c) 2023 shadcn.
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import {memo,useEffect,useImperativeHandle,useMemo,useRef,useState,type CSSProperties,type PointerEvent,type Ref} from 'react';
import {animate,motion,useMotionValue,useMotionValueEvent,useReducedMotion,useTransform} from 'motion/react';
import {Bar,BarChart,CartesianGrid,Rectangle,ReferenceDot,ReferenceLine,ResponsiveContainer,XAxis,YAxis} from 'recharts';
import {dateOf} from './model';
import {adviceDuration} from './pause-advice';

type ChartDay={day:string;seconds:number};
type WeekData={data:ChartDay[];limit:number};
type Direction=-1|1;
type ChartHint={weekday:number;source:'mouse'|'focus'|'touch'};
type Gesture={id:number;x:number;y:number;width:number;origin:number;axis?:'horizontal'|'vertical'};
export type PauseChartActions={moveWeek:(direction:Direction)=>void};

const yAxisWidth=34;
const rightMargin=4;
const tapTolerance=8;
const swipeDistance=44;
const fullDate=new Intl.DateTimeFormat('nl-BE',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
const shortDate=new Intl.DateTimeFormat('nl-BE',{weekday:'short',day:'numeric',month:'short'});
const durationLabel=(seconds:number)=>adviceDuration(Math.floor(seconds))||'0 min';
const chartStyle={
 '--chart-axis-width':yAxisWidth+'px',
 '--chart-right-margin':rightMargin+'px',
} as CSSProperties;

const axisMax=(data:ChartDay[])=>Math.ceil(Math.max(40*60,...data.map(({seconds})=>seconds))/600)*600;

function WeekSlide({week,getWeek,selected,active,hint,onSelect,onTap,onHint,onHideHint}:{
 week:number;getWeek:(week:number)=>WeekData;selected:number;active:boolean;hint:ChartHint|null;onSelect:(weekday:number)=>void;
 onTap:(weekday:number,event:PointerEvent<HTMLButtonElement>)=>void;
 onHint:(hint:ChartHint)=>void;onHideHint:(hint:ChartHint)=>void;
}){
 const {data,limit}=useMemo(()=>getWeek(week),[getWeek,week]);
 const chartMax=axisMax(data);
 const selectedEntry=data[selected];
 const hintEntry=hint&&data[hint.weekday];

 return <div className="pause-chart" data-slot="chart" style={{left:week*100+'%'}} inert={!active} aria-hidden={!active}>
   <div className="pause-chart-drawing" aria-hidden="true">
    <ResponsiveContainer initialDimension={{width:320,height:150}}>
     <BarChart data={data} accessibilityLayer={false} barCategoryGap="32%" margin={{top:22,right:rightMargin,bottom:0,left:0}}>
      <CartesianGrid vertical={false} stroke="var(--line)"/>
      <XAxis dataKey="day" tickFormatter={(day:string)=>String(Number(day.slice(-2)))}
       tick={{fill:'var(--muted)',fontSize:12}} tickLine={false} tickMargin={7} height={26} interval={0}
       axisLine={{stroke:'var(--line)'}}/>
      <YAxis type="number" domain={[0,chartMax]} ticks={[0,chartMax/2,chartMax]}
       width={0} tick={false} axisLine={false} tickLine={false}/>
      <ReferenceLine y={limit} stroke="var(--control-border)" strokeDasharray="3 3"/>
      <Bar dataKey="seconds" isAnimationActive={false} maxBarSize={34}
       shape={({x,y,width,height,originalDataIndex})=>{
        const fill=originalDataIndex===selected?'var(--color-selected)':'var(--color-pause)';
        return <g data-day={data[originalDataIndex]?.day} fill={fill}>
         <Rectangle x={x} y={y} width={width} height={height} radius={[4,4,0,0]}/>
        </g>;
       }}/>
      {selectedEntry.seconds===0&&<ReferenceDot x={selectedEntry.day} y={0} r={2}
       fill="var(--color-selected)" stroke="none" ifOverflow="visible"/>}
     </BarChart>
    </ResponsiveContainer>
   </div>
   <div className="pause-chart-columns" role="group" aria-label="Kies een dag">
    <div className="pause-chart-selection" aria-hidden="true" style={{transform:'translateX('+selected*100+'%)'}}/>
    {data.map(({day,seconds},weekday)=><button key={day} type="button" aria-pressed={weekday===selected}
     aria-label={fullDate.format(dateOf(day))+', '+durationLabel(seconds)}
     onPointerEnter={event=>{if(event.pointerType==='mouse'&&!event.buttons)onHint({weekday,source:'mouse'})}}
     onPointerLeave={event=>{if(event.pointerType==='mouse')onHideHint({weekday,source:'mouse'})}}
     onFocus={event=>{if(event.currentTarget.matches(':focus-visible'))onHint({weekday,source:'focus'})}}
     onBlur={()=>onHideHint({weekday,source:'focus'})}
     onPointerUp={event=>onTap(weekday,event)} onClick={()=>onSelect(weekday)}/>)}
    {hint&&hintEntry&&<div className="pause-chart-hint" aria-hidden="true" style={{
     '--hint-x':(hint.weekday+.5)/7*100+'%',
     '--hint-height':Math.min(1,hintEntry.seconds/chartMax),
    } as CSSProperties}>
     <span>{shortDate.format(dateOf(hintEntry.day))}</span>
     <strong>{durationLabel(hintEntry.seconds)}</strong>
    </div>}
   </div>
 </div>;
}

const PauseChart=memo(function PauseChart({ref,week,getWeek,selected,onSelect,onMoveWeek}:{
 ref:Ref<PauseChartActions>;week:number;getWeek:(week:number)=>WeekData;selected:number;
 onSelect:(weekday:number)=>void;onMoveWeek:(week:number)=>void;
}){
 const reduced=useReducedMotion();
 const position=useMotionValue(week);
 const x=useTransform(position,value=>-value*100+'%');
 const destination=useRef(week);
 const gesture=useRef<Gesture|null>(null);
 const suppressTap=useRef(false);
 const centre=useRef(week);
 const [visibleWeek,setVisibleWeek]=useState(week);
 const [hint,setHint]=useState<ChartHint|null>(null);

 // Keep the weeks next to the physical position mounted, even when rapid controls
 // have already requested a destination further away.
 useMotionValueEvent(position,'change',value=>{
  const nearest=Math.round(value);
  if(nearest===centre.current)return;
  centre.current=nearest;
  setVisibleWeek(nearest);
 });
 useEffect(()=>{
  if(reduced)position.jump(destination.current);
  return ()=>position.stop();
 },[position,reduced]);

 function settle(){
  const target=destination.current;
  const distance=Math.abs(target-position.get());
  if(reduced||distance<.001)position.jump(target);
  else animate(position,target,{duration:.14+.08*Math.min(distance,1.5),ease:[.2,.7,.25,1]});
 }
 function moveWeek(direction:Direction){
  setHint(null);
  const next=destination.current+direction;
  destination.current=next;
  onMoveWeek(next);
  settle();
 }
 useImperativeHandle(ref,()=>({moveWeek}));

 function startGesture(event:PointerEvent<HTMLDivElement>){
  if(!event.isPrimary||event.button!==0)return;
  suppressTap.current=false;
  gesture.current={
   id:event.pointerId,x:event.clientX,y:event.clientY,width:event.currentTarget.clientWidth-yAxisWidth,origin:position.get(),
  };
 }
 function moveGesture(event:PointerEvent<HTMLDivElement>){
  const start=gesture.current;
  if(start?.id!==event.pointerId)return;
  const horizontal=event.clientX-start.x,vertical=event.clientY-start.y;
  if(Math.hypot(horizontal,vertical)>tapTolerance&&!suppressTap.current){
   suppressTap.current=true;
   setHint(null);
  }
  if(!start.axis&&suppressTap.current){
   if(Math.abs(horizontal)>Math.abs(vertical)*1.4){
    start.axis='horizontal';
    start.origin=position.get();
    position.stop();
    event.currentTarget.setPointerCapture(event.pointerId);
   }else if(Math.abs(vertical)>=Math.abs(horizontal))start.axis='vertical';
  }
  if(start.axis==='horizontal'&&!reduced){
   const distance=horizontal/Math.max(1,start.width);
   position.set(start.origin-Math.max(-1,Math.min(1,distance)));
  }
 }
 function tapDay(weekday:number,event:PointerEvent<HTMLButtonElement>){
  const start=gesture.current;
  if(event.pointerType!=='touch'||start?.id!==event.pointerId||suppressTap.current)return;
  if(Math.hypot(event.clientX-start.x,event.clientY-start.y)>tapTolerance)return;
  // A tap just after a swipe can arrive without a native click.
  suppressTap.current=true;
  setHint({weekday,source:'touch'});
  onSelect(weekday);
 }
 function endGesture(event:PointerEvent<HTMLDivElement>,cancelled=false){
  const start=gesture.current;
  if(start?.id!==event.pointerId)return;
  gesture.current=null;
  if(cancelled)setHint(null);
  const horizontal=event.clientX-start.x,vertical=event.clientY-start.y;
  if(cancelled||Math.hypot(horizontal,vertical)>tapTolerance)suppressTap.current=true;
  if(start.axis!=='vertical'&&!cancelled&&Math.abs(horizontal)>=swipeDistance&&Math.abs(horizontal)>Math.abs(vertical)*1.4){
   moveWeek(horizontal<0?1:-1);
  }else if(start.axis==='horizontal')settle();
 }

 const chartMax=useMemo(()=>axisMax(getWeek(week).data),[getWeek,week]);
 const slides=[...new Set([visibleWeek-1,visibleWeek,visibleWeek+1,week])].sort((a,b)=>a-b);
 return <div className="pause-chart-viewport" style={chartStyle}
  onPointerDown={startGesture} onPointerMove={moveGesture} onPointerUp={endGesture}
  onPointerCancel={event=>endGesture(event,true)}
  onLostPointerCapture={event=>{
   // Touch initially belongs to the column button, then transfers to the viewport.
   if(event.target===event.currentTarget)endGesture(event,true);
  }}
  onPointerLeave={event=>{if(!event.currentTarget.hasPointerCapture(event.pointerId))endGesture(event,true)}}
  onClickCapture={event=>{if(suppressTap.current&&event.detail>0)event.stopPropagation()}}>
  <div className="pause-chart-axis" aria-hidden="true">
   <span className="pause-chart-unit">min</span>
   <div className="pause-chart-ticks"><span>{chartMax/60}</span><span>{chartMax/120}</span><span>0</span></div>
  </div>
  <div className="pause-chart-plot">
   <motion.div className="pause-chart-track" style={{x}}>
    {slides.map(index=><WeekSlide key={index} week={index} getWeek={getWeek} selected={selected}
     onSelect={onSelect} onTap={tapDay} active={week===index} hint={week===index?hint:null}
     onHint={setHint} onHideHint={previous=>setHint(current=>current?.weekday===previous.weekday&&current.source===previous.source?null:current)}/>)}
   </motion.div>
  </div>
 </div>;
});

export default PauseChart;
