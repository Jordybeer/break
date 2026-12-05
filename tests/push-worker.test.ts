import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../scripts/sw-template.js',import.meta.url),'utf8');
const id='7cf470e0-488c-4ee9-b541-123456789012', origin='https://example.com';
const allowed='/.break-push/allowed';
const now=Number(new Date('2026-12-01T11:00:00Z'));

function worker(displayError=false){
 const store=new Map<string,Response>();
 const notifications:Array<{title:string;options:NotificationOptions}>=[];
 const opened:string[]=[];
 let time=now;
 let listeners:Record<string,(event:any)=>void>;
 const match=async(key:string|Request)=>store.get(typeof key==='string'?new URL(key,origin).href:key.url)?.clone();
 function start(){
  listeners={};
  vm.runInNewContext(source,{
   __CACHE__:'reported-shell',__ASSETS__:[],Response,URL,Request,
   Date:class extends Date{static now(){return time}},
   caches:{
    open:async()=>({
     match,put:async (key:string,value:Response)=>{store.set(new URL(key,origin).href,value.clone())},
     keys:async()=>[...store.keys()].map(url=>new Request(url)),
     delete:async (key:string|Request)=>store.delete(typeof key==='string'?new URL(key,origin).href:key.url),
    }),
   },
   self:{
    location:{origin},
    clients:{matchAll:async()=>[],openWindow:async(path:string)=>{opened.push(path)}},
    addEventListener:(name:string,handler:(event:any)=>void)=>{listeners[name]=handler},
    registration:{showNotification:async (title:string,options:NotificationOptions)=>{if(displayError)throw Error("Synthetic display failure");notifications.push({title,options})}},
   },
  });
 }
 start();
 return {
  start,notifications,opened,goTo:(timestamp:number)=>{time=timestamp},
  click:(data?:unknown)=>new Promise<void>((resolve,reject)=>listeners.notificationclick({
   notification:{data,close:()=>{}},
   waitUntil:(task:Promise<void>)=>task.then(resolve,reject),
  })),
  receipt:()=>match("/.break-push/seen/"+id),
  permit:(value:Record<string,unknown>)=>store.set(new URL(allowed,origin).href,new Response(JSON.stringify(value))),
  push:(payload:unknown)=>new Promise<void>((resolve,reject)=>listeners.push({
   data:{json:()=>payload},waitUntil:(task:Promise<void>)=>task.then(resolve,reject),
  })),
  check:()=>new Promise(resolve=>listeners.message({data:'BREAK_PUSH_CHECK',ports:[{postMessage:resolve}]})),
 };
}

test('push worker recognises one authorised message, including across worker restarts',async()=>{
 const sw=worker(), payload={id,title:'Goed moment voor een pauze',body:'Nu past een pauze van 8 min.',expiresAt:now+30_000};
 assert.equal(await sw.check(),'BREAK_PUSH_READY');
 sw.permit({[id]:{expiresAt:payload.expiresAt,title:payload.title,body:payload.body}});
 await Promise.all([sw.push(payload),sw.push(payload)]);
 sw.start();
 await sw.push(payload);
 assert.equal(sw.notifications.length,1);
 assert.equal(sw.notifications[0].options.body,payload.body);
 assert.match(JSON.stringify(sw.notifications[0]),/Goed moment voor een pauze/);
});

test('drop expired, malformed, rescheduled and offline-canceled messages',async()=>{
 const sw=worker(), payload={id,title:'Goed moment voor een pauze',body:'Nu past een pauze van 8 min.',expiresAt:now+30_000};
 sw.permit({[id]:{expiresAt:now+60_000}});
 await sw.push(payload);
 await sw.push({...payload,expiresAt:now-1});
 await sw.push({...payload,body:'a'.repeat(300)});
 sw.permit({[id]:{expiresAt:payload.expiresAt,title:payload.title,body:'Nu past een pauze van 6 min.'}});
 await sw.push(payload);
 sw.permit({});
 await sw.push(payload);
 assert.deepEqual(sw.notifications,[]);
});

test('permit exactly the requested short-lived test ID',async()=>{
 const sw=worker(), payload={id,title:'Meldingen werken',body:'Dit is een testmelding.',expiresAt:now+30_000};
 sw.permit({[id]:{expiresAt:now+60_000,test:true}});
 await sw.push({...payload,id:id.replace('9','7')});
 await sw.push({...payload,expiresAt:now+120_000});
 await sw.push(payload);
 assert.equal(sw.notifications.length,1);
});

test('records whether the worker displayed a diagnostic push',async()=>{
 const payload={id,title:'break. · directe pushtest',body:'Dit is een testmelding.',expiresAt:now+30_000};
 const permit={[id]:{expiresAt:now+60_000,test:true,probe:true}};
 const displayed=worker();
 displayed.permit(permit);
 await displayed.push(payload);
 assert.equal((await displayed.receipt())?.headers.get('x-break-probe'),'shown');
 const rejected=worker(true);
 rejected.permit(permit);
 await assert.rejects(rejected.push(payload),/Synthetic display failure/);
 assert.equal((await rejected.receipt())?.headers.get('x-break-probe'),'display_error');
});

test('records a diagnostic tap after the delivery window and opens the test page',async()=>{
 const sw=worker(),payload={id,title:'break. · directe pushtest',body:'Dit is een testmelding.',expiresAt:now+30_000};
 sw.permit({[id]:{expiresAt:now+90_000,test:true,probe:true}});
 await sw.push(payload);
 sw.goTo(now+60_000);
 await sw.click(sw.notifications[0].options.data);
 assert.equal((await sw.receipt())?.headers.get('x-break-probe'),'opened');
 assert.deepEqual(sw.opened,['/?pushtest']);
});

test('ordinary notification taps still open Today without a diagnostic receipt',async()=>{
 const sw=worker();
 await sw.click();
 assert.deepEqual(sw.opened,['/']);
 assert.equal(await sw.receipt(),undefined);
});

test('shows actual receipt time for a test push without changing the permit payload',async()=>{
 const sw=worker(),payload={id,title:'Testmelding',body:'Meldingen werken op dit toestel.',expiresAt:now+30_000};
 const receipt=now+11_000;
 sw.goTo(receipt);
 sw.permit({[id]:{expiresAt:now+60_000,test:true}});
 await sw.push(payload);
 const clock=new Date(receipt).toLocaleTimeString('nl-BE',{
  hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',
 });
 assert.equal(sw.notifications[0].options.body,'Meldingen werken op dit toestel. Ontvangen om '+clock+'.');
});
