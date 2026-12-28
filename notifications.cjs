
const {initializeApp}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
const {getMessaging}=require('firebase-admin/messaging');

initializeApp({projectId:'mes-controles-techniques'});

const db=getFirestore();
const messaging=getMessaging();
const uid='qMwMoKB9x8gn7k3lAmW1OpzklPI3';

const day=(s,n)=>new Date(Date.parse(s)+n*86400000).toISOString().slice(0,10);

function month(s,n){
 const [y,m,d]=s.split('-').map(Number);
 const t=new Date(Date.UTC(y,m-1-n,1));
 t.setUTCDate(Math.min(d,new Date(Date.UTC(t.getUTCFullYear(),t.getUTCMonth()+1,0)).getUTCDate()));
 return t.toISOString().slice(0,10);
}

const valid=s=>typeof s==='string'&&
 /^\d{4}-\d{2}-\d{2}$/.test(s)&&
 Number.isFinite(Date.parse(s))&&
 new Date(s).toISOString().slice(0,10)===s;

const fr=s=>s.split('-').reverse().join('/');

async function main(){

 const now=new Date();

 // CALCUL DE LA DATE ET DE L'HEURE FRANCAISES

 const parts=new Intl.DateTimeFormat('fr-FR',{
  timeZone:'Europe/Paris',
  year:'numeric',
  month:'2-digit',
  day:'2-digit',
  hour:'2-digit',
  minute:'2-digit',
  hourCycle:'h23'
 }).formatToParts(now);

 const part=type=>parts.find(p=>p.type===type)?.value;

 const today=part('year')+'-'+part('month')+'-'+part('day');
 const hour=Number(part('hour'));
 const minute=Number(part('minute'));

 if(
  !valid(today)||
  !Number.isInteger(hour)||
  hour<0||
  hour>23||
  !Number.isInteger(minute)||
  minute<0||
  minute>59
 ){
  throw new Error('Impossible de calculer la date ou l heure francaise.');
 }

 console.log(
  'Date locale :',
  today,
  'Heure :',
  String(hour).padStart(2,'0')+':'+String(minute).padStart(2,'0')
 );

 const devices=(await db.collection('notifications_formations').get()).docs.filter(d=>
  d.data().actif===true&&
  d.data().uid===uid&&
  typeof d.data().token==='string'
 );

 console.log('Appareils actifs :',devices.length);

 // MODE TEST

 if(process.env.TEST_NOTIFICATION==='true'){

  if(devices.length===0){
   throw new Error('Aucun appareil actif detecte.');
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

    console.log('Notification de test acceptee par Firebase :',result);

   }catch(e){

    console.error('Erreur envoi notification :',e.code,e.message);
    process.exitCode=1;

   }
  }

  return;
 }

 // RAPPELS AUTOMATIQUES

 if(devices.length===0)return;

 const formations=await db.collection('formations_salaries').get();

 console.log('Formations a verifier :',formations.size);

 let sent=0;
 let duplicates=0;
 let caughtUp=0;

 const disabledDevices=new Set();

 for(const doc of formations.docs){

  try{

   const r=doc.data();

   if(!valid(r.date))continue;

   const booked=r.rdvPris===true&&valid(r.rdvDate);
   const name=r.name+' — '+r.category;
   const time=r.rdvTime||'';
   const appointment=booked?r.rdvDate+' '+time:'';

   const appointmentText=booked
    ?fr(r.rdvDate)+(time?' à '+time:'')
    :'';

   const state=db.collection('suivi_notifications_formations').doc(doc.id);
   const old=(await state.get()).data()||{};

   const version=old.appointment===appointment&&old.date===r.date
    ?(old.version||0)
    :(old.version||0)+1;

   if(old.appointment!==appointment||old.date!==r.date){

    await state.set({
     appointment,
     date:r.date,
     version
    },{merge:true});

   }

   const events=[];

   // FORMATION AVEC RENDEZ-VOUS

   if(booked){

    // CONFIRMATION DU RENDEZ-VOUS

    if(r.rdvDate>=today){

     events.push([
      'confirmation-'+version,
      '📅 Formation programmée : '+name,
      'Rendez-vous le '+appointmentText+'.',
      today
     ]);

    }

    // RAPPEL 7 JOURS AVANT LE RENDEZ-VOUS
    // AVEC RATTRAPAGE

    const reminderDate=day(r.rdvDate,-7);

    if(
     today<r.rdvDate&&
     (
      today>reminderDate||
      (today===reminderDate&&hour>=10)
     )
    ){

     const remaining=Math.round(
      (Date.parse(r.rdvDate)-Date.parse(today))/86400000
     );

     events.push([
      'rdv-7j-'+version+'-'+reminderDate,
      '🔔 Rappel formation dans '+remaining+' jour'+(remaining>1?'s':'')+' : '+name,
      'Rendez-vous le '+appointmentText+'.',
      reminderDate
     ]);

    }

    // RAPPEL LE JOUR DU RENDEZ-VOUS

    if(hour>=10&&today===r.rdvDate){

     events.push([
      'rdv-jour-j-'+version+'-'+today,
      '📅 Formation aujourd’hui : '+name,
      'Rendez-vous le '+appointmentText+'.',
      today
     ]);

    }

    // AUCUN RAPPEL D'ECHEANCE SI UN RDV EXISTE

   }else{

    // FORMATION SANS RENDEZ-VOUS

    if(r.date>=today){

     const reminders=[];

     // RAPPELS MENSUELS

     for(let n=6;n>=1;n--){

      const planned=month(r.date,n);

      reminders.push([
       'echeance-'+r.date+'-'+planned,
       '📋 Formation à programmer : '+name,
       'Échéance le '+fr(r.date)+'. Veuillez programmer la formation.',
       planned
      ]);

     }

     // RAPPELS HEBDOMADAIRES

     for(let n=3;n>=1;n--){

      const planned=day(r.date,-7*n);

      reminders.push([
       'echeance-'+r.date+'-'+planned,
       '⚠️ Formation à programmer : '+name,
       'Échéance le '+fr(r.date)+'. Veuillez programmer la formation.',
       planned
      ]);

     }

     // JOUR J DE L'ECHEANCE

     reminders.push([
      'echeance-'+r.date+'-'+r.date,
      '⚠️ Formation à renouveler aujourd’hui : '+name,
      'Date limite aujourd’hui. Veuillez programmer la formation.',
      r.date
     ]);

     // SELECTION DU DERNIER RAPPEL PERTINENT

     const eligible=reminders.filter(event=>
      event[3]<today||
      (event[3]===today&&hour>=10)
     );

     eligible.sort((a,b)=>b[3].localeCompare(a[3]));

     if(eligible.length>0){

      events.push(eligible[0]);

     }

    }

    // FORMATION DEPASSEE SANS RENDEZ-VOUS
    // MAXIMUM DEUX RAPPELS PAR JOUR

    if(r.date<today&&hour>=10){

     const slot=hour>=16?'16':'10';

     events.push([
      'retard-'+today+'-'+slot+'-'+r.date,
      '🚨 ATTENTION – Formation dépassée : '+name,
      'Date limite : '+fr(r.date)+'. Veuillez programmer la formation.',
      today
     ]);

    }
   }

   // ENVOI ET PROTECTION CONTRE LES DOUBLONS

   for(const [key,title,body,planned] of events){

    for(const device of devices){

     if(disabledDevices.has(device.id))continue;

     const marker=state.collection('envois').doc(key+'-'+device.id);

     if((await marker.get()).exists){

      duplicates++;
      continue;

     }

     // VERIFICATION DES DONNEES AVANT ENVOI

     const fresh=(await doc.ref.get()).data();

     if(!fresh||[
      'date',
      'rdvPris',
      'rdvDate',
      'rdvTime',
      'name',
      'category'
     ].some(k=>fresh[k]!==r[k]))break;

     // VERIFICATION DE L'APPAREIL

     const activeDevice=(await device.ref.get()).data();

     if(
      !activeDevice||
      activeDevice.actif!==true||
      activeDevice.uid!==uid||
      activeDevice.token!==device.data().token
     )continue;

     try{

      await messaging.send({
       token:activeDevice.token,
       webpush:{headers:{TTL:'3600'}},
       data:{
        title,
        body,
        tag:doc.id+'-'+key
       }
      });

      await marker.set({
       sentAt:new Date(),
       plannedDate:planned
      });

      sent++;

      if(planned<today){

       caughtUp++;

       console.log(
        'Rappel rattrape :',
        planned,
        title
       );

      }else{

       console.log('Notification envoyee :',title);

      }

     }catch(e){

      if([
       'messaging/registration-token-not-registered',
       'messaging/invalid-registration-token'
      ].includes(e.code)){

       await device.ref.update({actif:false});

       disabledDevices.add(device.id);

      }else{

       throw e;

      }
     }
    }
   }

  }catch(e){

   console.error(doc.id,e.message);
   process.exitCode=1;

  }
 }

 // BILAN DE L'EXECUTION

 console.log('--------------------------------');
 console.log('Notifications envoyees :',sent);
 console.log('Rappels rattrapes :',caughtUp);
 console.log('Doublons evites :',duplicates);
 console.log('Verification des formations terminee.');

}

main().catch(e=>{

 console.error(e.message);
 process.exitCode=1;

});
