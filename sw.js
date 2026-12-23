self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('push',e=>{let p;try{p=e.data.json()}catch{return}const d=p.data||p.notification||{};if(!d.title)return;e.waitUntil(self.registration.showNotification(d.title,{body:d.body,tag:d.tag,icon:'icon-192.png'}));});
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil(self.clients.openWindow(self.registration.scope));});
