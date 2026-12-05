const CACHE=__CACHE__, ASSETS=__ASSETS__;
self.addEventListener('install',event=>event.waitUntil((async()=>{const cache=await caches.open(CACHE);try{await cache.addAll(ASSETS.map(url=>new Request(url,{cache:'reload'})));}catch(e){await caches.delete(CACHE);throw e;}})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith('break-shell-')&&key!==CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('fetch',event=>{const req=event.request,u=new URL(req.url);if(req.method!=='GET'||u.origin!==self.location.origin)return;
 if(req.mode==='navigate'&&u.pathname==='/'){event.respondWith((async()=>{const cache=await caches.open(CACHE);return await cache.match('/index.html')||fetch(req);})());return;}
 if(ASSETS.includes(u.pathname)){event.respondWith((async()=>{const cache=await caches.open(CACHE);return await cache.match(u.pathname)||fetch(req);})());}
});
self.addEventListener('message',e=>{if(e.data==='ACTIVATE_UPDATE')self.skipWaiting();});

// Keep notification metadata separate from the versioned offline shell.
const PUSH_CACHE='break-push-v1', PUSH_ALLOWLIST='/.break-push/allowed', PUSH_SEEN='/.break-push/seen/';
let deliveries=Promise.resolve();
const PROBE_PATH='/?pushtest';
const PROBE_TTL=24*60*60*1000;
const probeReceipt=status=>new Response(String(Date.now()+PROBE_TTL),{headers:{'x-break-probe':status}});

self.addEventListener('notificationclick',event=>{
 event.notification.close();
 const id=event.notification.data?.probeId;
 const probe=typeof id==='string'&&/^[\w-]{16,64}$/.test(id);
 const recorded=probe?deliveries.catch(()=>{}).then(async()=>{
  const cache=await caches.open(PUSH_CACHE);
  await cache.put(PUSH_SEEN+id,probeReceipt('opened'));
 }):null;
 if(recorded)deliveries=recorded;
 const opened=(async()=>{
  const path=probe?PROBE_PATH:'/';
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  const existing=(probe&&windows.find(client=>client.url===self.location.origin+path))||
   windows.find(client=>new URL(client.url).origin===self.location.origin);
  if(!existing)return self.clients.openWindow(path);
  if(probe&&existing.url!==self.location.origin+path){
   const target=await existing.navigate(path).catch(()=>null);
   if(target)return target.focus();
  }
  return existing.focus();
 })();
 event.waitUntil(Promise.all([opened,recorded]).then(([client])=>{
  if(probe)client?.postMessage('BREAK_PUSH_PROBE_OPENED');
 }));
});

self.addEventListener('message',event=>{
 if(event.data==='BREAK_PUSH_CHECK')event.ports[0]?.postMessage('BREAK_PUSH_READY');
});

self.addEventListener('push',event=>{
 const deliver=async()=>{
  let message;
  try{message=event.data?.json()}catch{return}
  if(!message||typeof message.id!=='string'||!/^[\w-]{16,64}$/.test(message.id)
     ||typeof message.title!=='string'||!message.title||message.title.length>80
     ||typeof message.body!=='string'||message.body.length>220
     ||!Number.isSafeInteger(message.expiresAt)||message.expiresAt<=Date.now())return;

  const cache=await caches.open(PUSH_CACHE);
  const allowed=await cache.match(PUSH_ALLOWLIST);
  const permit=allowed&&(await allowed.json())[message.id];
  if(!permit||permit.expiresAt<=Date.now()
     ||(permit.test?message.expiresAt>permit.expiresAt
        :message.expiresAt!==permit.expiresAt||message.title!==permit.title||message.body!==permit.body))return;
  const seen=PUSH_SEEN+message.id;
  const previous=await cache.match(seen);
  if((previous&&previous.headers.get('x-break-probe')!=='display_error')||message.expiresAt<=Date.now())return;

  const expiration=String(message.expiresAt);
  await cache.put(seen,permit.probe?probeReceipt('received'):new Response(expiration));
  try{
   const received=permit.test?' Ontvangen om '+new Date(Date.now()).toLocaleTimeString('nl-BE',{
    hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',
   })+'.':'';
   await self.registration.showNotification(message.title,{
    body:message.body+received,tag:'break-push-'+message.id,icon:'/icon-192.png',renotify:false,
    ...(permit.probe&&{data:{probeId:message.id}}),
   });
  }catch(error){
   if(permit.probe)await cache.put(seen,probeReceipt('display_error'));
   else await cache.delete(seen);
   throw error;
  }
  if(permit.probe)await cache.put(seen,probeReceipt('shown'));
  for(const key of await cache.keys()){
   if(!new URL(key.url).pathname.startsWith(PUSH_SEEN))continue;
   const entry=await cache.match(key);
   if(entry&&Number(await entry.text())<=Date.now())await cache.delete(key);
  }
 };
 deliveries=deliveries.catch(()=>{}).then(deliver);
 event.waitUntil(deliveries);
});
