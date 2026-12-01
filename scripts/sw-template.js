const CACHE=__CACHE__, ASSETS=__ASSETS__;
self.addEventListener('install',event=>event.waitUntil((async()=>{const cache=await caches.open(CACHE);try{await cache.addAll(ASSETS.map(url=>new Request(url,{cache:'reload'})));}catch(e){await caches.delete(CACHE);throw e;}})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith('break-shell-')&&key!==CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('fetch',event=>{const req=event.request,u=new URL(req.url);if(req.method!=='GET'||u.origin!==self.location.origin)return;
 if(req.mode==='navigate'&&u.pathname==='/'){event.respondWith((async()=>{const cache=await caches.open(CACHE);return await cache.match('/index.html')||fetch(req);})());return;}
 if(ASSETS.includes(u.pathname)){event.respondWith((async()=>{const cache=await caches.open(CACHE);return await cache.match(u.pathname)||fetch(req);})());}
});
self.addEventListener('message',e=>{if(e.data==='ACTIVATE_UPDATE')self.skipWaiting();});
self.addEventListener('notificationclick',event=>{event.notification.close();event.waitUntil((async()=>{const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});const existing=clients.find(c=>new URL(c.url).origin===self.location.origin);if(existing){await existing.focus();return;}await self.clients.openWindow('/');})());});
