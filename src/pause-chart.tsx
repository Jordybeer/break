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
import type {ComponentProps,CSSProperties} from 'react';
import {Bar,BarChart,Rectangle,ReferenceDot,ReferenceLine,ResponsiveContainer,XAxis,YAxis} from 'recharts';
import {LIMIT} from './model';

type ChartConfig=Record<string,{color:string}>;
type ChartDay={day:string;seconds:number};

const chartConfig={
 pause:{color:'color-mix(in srgb, var(--indicator) 28%, var(--paper))'},
 selected:{color:'var(--indicator)'},
} satisfies ChartConfig;

function ChartContainer({config,children}:{
 config:ChartConfig;
 children:ComponentProps<typeof ResponsiveContainer>['children'];
}){
 const colors=Object.fromEntries(Object.entries(config).map(([key,{color}])=>['--color-'+key,color])) as CSSProperties;
 return <div data-slot="chart" className="pause-chart" style={colors} aria-hidden="true">
  <ResponsiveContainer width="100%" height="100%" initialDimension={{width:320,height:120}}>
   {children}
  </ResponsiveContainer>
 </div>;
}

export default function PauseChart({data,selected,onSelect,limit=LIMIT}:{
 data:ChartDay[];
 selected:string|null;
 onSelect:(day:string)=>void;
 limit?:number|null;
}){
 const chartMax=Math.ceil(Math.max(40*60,...data.map(({seconds})=>seconds))/600)*600;
 const selectedEntry=data.find(({day})=>day===selected);
 const ticks=data.length>1?[data[0].day,data[data.length-1].day]:data.map(({day})=>day);
 return <ChartContainer config={chartConfig}>
  <BarChart data={data} accessibilityLayer={false} barCategoryGap="12%" margin={{top:6,right:1,bottom:0,left:1}}>
   <XAxis dataKey="day" ticks={ticks} tickFormatter={(day:string)=>String(Number(day.slice(-2)))}
    tick={{fill:'var(--muted)',fontSize:12}} tickLine={false} tickMargin={6} height={23} interval={0}
    axisLine={{stroke:'var(--line)'}}/>
   <YAxis type="number" domain={[0,chartMax]} hide/>
   {limit!==null&&<ReferenceLine y={limit} stroke="var(--control-border)" strokeDasharray="3 3"
    label={{value:limit/60+' min',position:'insideTopRight',fill:'var(--muted)',fontSize:11}}/>}
   <Bar dataKey="seconds" isAnimationActive={false} background={{fill:'transparent'}}
    onClick={(_entry,index)=>{const entry=data[index];if(entry)onSelect(entry.day)}}
    shape={({x,y,width,height,originalDataIndex})=>{
     const day=data[originalDataIndex]?.day;
     const fill=day===selected?'var(--color-selected)':'var(--color-pause)';
     return <g data-day={day} fill={fill}><Rectangle x={x} y={y} width={width} height={height} radius={[3,3,0,0]}/></g>;
    }}/>
   {selectedEntry?.seconds===0&&<ReferenceDot x={selectedEntry.day} y={0} r={2}
    fill="var(--color-selected)" stroke="none" ifOverflow="visible"/>}
  </BarChart>
 </ChartContainer>;
}
