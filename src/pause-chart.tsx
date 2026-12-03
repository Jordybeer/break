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
import {useRef,type CSSProperties,type PointerEvent} from 'react';
import {motion,useReducedMotion} from 'motion/react';
import {Bar,BarChart,CartesianGrid,Rectangle,ReferenceDot,ReferenceLine,ResponsiveContainer,XAxis,YAxis} from 'recharts';
import {dateOf} from './model';

type ChartDay={day:string;seconds:number};
type Gesture={id:number;x:number;y:number};
const yAxisWidth=34;
const rightMargin=4;
const tapTolerance=8;
const swipeDistance=44;
const fullDate=new Intl.DateTimeFormat('nl-BE',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
const chartStyle={
 '--chart-axis-width':yAxisWidth+'px',
 '--chart-right-margin':rightMargin+'px',
} as CSSProperties;

export default function PauseChart({data,selected,onSelect,limit,direction,onMoveWeek}:{
 data:ChartDay[];selected:number;onSelect:(weekday:number)=>void;limit:number;direction:number;onMoveWeek:(direction:number)=>void;
}){
 const gesture=useRef<Gesture|null>(null);
 const suppressTap=useRef(false);
 const reduced=useReducedMotion();
 const chartMax=Math.ceil(Math.max(40*60,...data.map(({seconds})=>seconds))/600)*600;
 const selectedEntry=data[selected];

 function startGesture(event:PointerEvent){
  if(!event.isPrimary||event.button!==0){
   gesture.current=null;
   suppressTap.current=true;
   return;
  }
  suppressTap.current=false;
  gesture.current={id:event.pointerId,x:event.clientX,y:event.clientY};
 }
 function moveGesture(event:PointerEvent){
  const start=gesture.current;
  if(start?.id===event.pointerId&&Math.hypot(event.clientX-start.x,event.clientY-start.y)>tapTolerance) suppressTap.current=true;
 }
 function endGesture(event:PointerEvent){
  const start=gesture.current;
  if(start?.id!==event.pointerId)return;
  moveGesture(event);
  gesture.current=null;
  const horizontal=event.clientX-start.x,vertical=event.clientY-start.y;
  if(Math.abs(horizontal)>=swipeDistance&&Math.abs(horizontal)>Math.abs(vertical)*1.4)onMoveWeek(horizontal<0?1:-1);
 }

 return <div className="pause-chart-viewport" style={chartStyle}
  onPointerDown={startGesture} onPointerMove={moveGesture} onPointerUp={endGesture}
  onPointerCancel={()=>{gesture.current=null;suppressTap.current=true}}
  onClickCapture={event=>{if(suppressTap.current&&event.detail>0)event.stopPropagation()}}>
  <motion.div key={data[0].day} className="pause-chart" data-slot="chart"
   initial={direction&&!reduced?{x:direction*24,opacity:.75}:false}
   animate={{x:0,opacity:1}} transition={{duration:reduced?0:.18,ease:[.2,.7,.25,1]}}>
   <div className="pause-chart-drawing" aria-hidden="true">
    <span className="pause-chart-unit">min</span>
    <ResponsiveContainer initialDimension={{width:320,height:150}}>
     <BarChart data={data} accessibilityLayer={false} barCategoryGap="32%" margin={{top:22,right:rightMargin,bottom:0,left:0}}>
      <CartesianGrid vertical={false} stroke="var(--line)"/>
      <XAxis dataKey="day" tickFormatter={(day:string)=>String(Number(day.slice(-2)))}
       tick={{fill:'var(--muted)',fontSize:12}} tickLine={false} tickMargin={7} height={26} interval={0}
       axisLine={{stroke:'var(--line)'}}/>
      <YAxis type="number" domain={[0,chartMax]} ticks={[0,chartMax/2,chartMax]}
       tickFormatter={(seconds:number)=>String(seconds/60)}
       width={yAxisWidth} tick={{fill:'var(--muted)',fontSize:12}} axisLine={false} tickLine={false}/>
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
    {data.map(({day},weekday)=><button key={day} type="button" aria-pressed={weekday===selected}
     aria-label={fullDate.format(dateOf(day))} onClick={()=>onSelect(weekday)}/>)}
   </div>
  </motion.div>
 </div>;
}
