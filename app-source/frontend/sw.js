const CACHE='byd-shell-desktop-18';
const SHELL=['/','/index.html','/styles.css','/app.js','/sync.js','/dashboard-utils.mjs','/statistics.mjs','/crm-vehicle-colors.mjs','/customer-overview.mjs','/manifest.webmanifest','/vehicles/dolphin.png','/vehicles/atto3.png','/vehicles/seal.png','/vehicles/sealion7.png','/vehicles/sealion6.png','/vehicle-default.svg','/icon.svg','/icon-192.png','/icon-512.png'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
 const u=new URL(event.request.url);
 if(u.origin!==self.location.origin||event.request.method!=='GET'||u.pathname.startsWith('/api/'))return;
 event.respondWith(fetch(event.request).then(response=>{if(response.ok&&SHELL.includes(u.pathname)){const copy=response.clone();caches.open(CACHE).then(c=>c.put(event.request,copy));}return response}).catch(()=>caches.match(event.request).then(r=>r||(event.request.mode==='navigate'?caches.match('/'):Response.error()))));
});
