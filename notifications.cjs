
const {initializeApp}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
const {getMessaging}=require('firebase-admin/messaging');

initializeApp({projectId:'mes-controles-techniques'});
const db=getFirestore(), messaging=getMessaging();
const uid='qMwMoKB9x8gn7k3lAmW1OpzklPI3';

const day=(s,n)=>new Date(Date.parse(s)+n*86400000).toISOString().slice(0,10);

function month(s,n){
 const [y,m,d]=s.split('-').map(Number),t=new Date(Date.UTC(y,m-1-n,1));
 t.setUTCDate(Math.min(d,new Date(Date.UTC(t.getUTCFullYear(),t.getUTCMonth()+1,0)).getUTCDate()));
 return t.toISOString().slice(0,10);
}

const valid=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s));
const fr=s=>s.split('-').reverse().join('/');

async function main(){
 const now=new Date(), today=new Intl.DateTimeFormat('fr-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(now), hour=Number(new Intl.DateTimeFormat('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',hourCycle:'h23'}).format(now));

 const devices=(await db.collection('notifications_formations').get()).docs.filter(d=>d.data().actif===true&&d.data().uid===uid&&typeof d.data().token==='string');

 // ENVOI D'UNE NOTIFICATION DE TEST
 if(process.env.TEST_NOTIFICATION==='true'){
  console.log('Test connexion :',devices.length,'appareils');

  if(devices.length===0){
   throw new Error('Aucun appareil actif détecté.');
  }

  for(const device of devices){
   try{
    const result=await messaging.send({
     token:device.data().token,
     webpush:{headers:{TTL:'3600'}},
     data:{
      title:'🔔 Notification de test',
      body:'Les notifications de votre application Mes Formations Salariés fonctionnent correctement !',
      tag:'test-formations-'+Date.now()
     }
    });
    console.log('Notification de test acceptée par Firebase :',result);
   }catch(e){
    console.error('Erreur envoi notification :',e.code,e.message);
    process.exitCode=1;
   }
  }
  return;
 }

 // RAPPELS AUTOMATIQUES DES FORMATIONS
 for(const doc of (await db.collection('formations_salaries').get()).docs){
 try{
 const r=doc.data();if(!valid(r.date))continue;
 const booked=r.rdvPris===true&&valid(r.rdvDate), name=r.name+' — '+r.category, appointment=booked?r.rdvDate+' '+(r.rdvTime||''):'';
 const state=db.collection('suivi_notifications_formations').doc(doc.id), old=(await state.get()).data()||{};
 const version=old.appointment===appointment&&old.date===r.date?(old.version||0):(old.version||0)+1;
 await state.set({appointment,date:r.date,version},{merge:true});
 const events=[];
 if(booked)events.push(['confirmation-'+version,'Formation programmée : '+name,'Rendez-vous le '+fr(r.rdvDate)+' à '+r.rdvTime]);
 const slot=hour>=16?16:hour>=10?10:0;
 if(slot&&r.date<today&&(!booked||slot===10))events.push(['retard-'+today+'-'+slot+'-'+r.date,'⚠️ ATTENTION – Formation dépassée : '+name,'Date limite : '+fr(r.date)+'. '+(booked?'Rendez-vous le '+fr(r.rdvDate):'Veuillez programmer la formation.')]);
 if(!booked&&slot){for(let n=6;n>=0;n--)if(month(r.date,n)===today)events.push(['mensuel-'+r.date+'-'+n+'-'+slot,'Formation à programmer : '+name,n?'Échéance dans '+n+' mois, le '+fr(r.date):'Date limite aujourd’hui.']);}
 if(booked&&hour>=10&&hour<24&&(today===day(r.rdvDate,-7)||today===r.rdvDate))events.push(['rdv-'+version+'-'+today,'Rappel formation : '+name,'Formation '+(today===r.rdvDate?'aujourd’hui':'dans 7 jours')+' à '+r.rdvTime+' ('+fr(r.rdvDate)+').']);
 for(const [key,title,body] of events)for(const device of devices){
 const marker=state.collection('envois').doc(key+'-'+device.id);if((await marker.get()).exists)continue;
 const fresh=(await doc.ref.get()).data();if(!fresh||['date','rdvPris','rdvDate','rdvTime','name','category'].some(k=>fresh[k]!==r[k]))break;
 try{await messaging.send({token:device.data().token,webpush:{headers:{TTL:'3600'}},data:{title,body,tag:doc.id+'-'+key}});await marker.set({sentAt:new Date()});}catch(e){if(['messaging/registration-token-not-registered','messaging/invalid-registration-token'].includes(e.code))await device.ref.update({actif:false});else throw e;}
 }
 }catch(e){console.error(doc.id,e.message);process.exitCode=1;}
 }
}

main().catch(e=>{console.error(e.message);process.exitCode=1;});
