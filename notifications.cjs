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

const valid=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s));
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

    // Confirmation de prise ou modification du RDV

    if(r.rdvDate>=today){
     events.push([
      'confirmation-'+version,
      '📅 Formation programmée : '+name,
      'Rendez-vous le '+appointmentText+'.'
     ]);
    }

    // Rappel 7 jours avant le rendez-vous

    if(hour>=10&&today===day(r.rdvDate,-7)){
     events.push([
      'rdv-7j-'+version+'-'+today,
      '🔔 Rappel formation dans 7 jours : '+name,
      'Rendez-vous le '+appointmentText+'.'
     ]);
    }

    // Rappel le jour du rendez-vous

    if(hour>=10&&today===r.rdvDate){
     events.push([
      'rdv-jour-j-'+version+'-'+today,
      '📅 Formation aujourd’hui : '+name,
      'Rendez-vous le '+appointmentText+'.'
     ]);
    }

    // Aucun rappel d'echeance si un RDV existe

   }else{

    // FORMATION SANS RENDEZ-VOUS

    if(hour>=10){

     let reminder=null;

     // Rappels mensuels : 6, 5, 4, 3, 2 et 1 mois

     for(let n=6;n>=1;n--){
      if(month(r.date,n)===today){
       reminder=[
        'echeance-'+r.date+'-'+today,
        '📋 Formation à programmer : '+name,
        'Échéance dans '+n+' mois, le '+fr(r.date)+'.'
       ];
      }
     }

     // Rappels hebdomadaires : 3, 2 et 1 semaines

     for(let n=3;n>=1;n--){
      if(day(r.date,-7*n)===today){
       reminder=[
        'echeance-'+r.date+'-'+today,
        '⚠️ Formation à programmer : '+name,
        'Échéance dans '+n+' semaine'+(n>1?'s':'')+', le '+fr(r.date)+'.'
       ];
      }
     }

     // Jour J de l'echeance

     if(today===r.date){
      reminder=[
       'echeance-'+r.date+'-'+today,
       '⚠️ Formation à renouveler aujourd’hui : '+name,
       'Date limite aujourd’hui. Veuillez programmer la formation.'
      ];
     }

     if(reminder)events.push(reminder);

     // Formation depassee sans rendez-vous
     // Rappel du matin

     if(r.date<today&&hour<16){
      events.push([
       'retard-'+today+'-10-'+r.date,
       '🚨 ATTENTION – Formation dépassée : '+name,
       'Date limite : '+fr(r.date)+'. Veuillez programmer la formation.'
      ]);
     }

     // Rappel de l'apres-midi

     if(r.date<today&&hour>=16){
      events.push([
       'retard-'+today+'-16-'+r.date,
       '🚨 ATTENTION – Formation dépassée : '+name,
       'Date limite : '+fr(r.date)+'. Veuillez programmer la formation.'
      ]);
     }

    }
   }

   // ENVOI ET PROTECTION CONTRE LES DOUBLONS

   for(const [key,title,body] of events){

    for(const device of devices){

     const marker=state.collection('envois').doc(key+'-'+device.id);

     if((await marker.get()).exists)continue;

     // Verification des donnees avant envoi

     const fresh=(await doc.ref.get()).data();

     if(!fresh||[
      'date',
      'rdvPris',
      'rdvDate',
      'rdvTime',
      'name',
      'category'
     ].some(k=>fresh[k]!==r[k]))break;

     try{

      await messaging.send({
       token:device.data().token,
       webpush:{headers:{TTL:'3600'}},
       data:{
        title,
        body,
        tag:doc.id+'-'+key
       }
      });

      await marker.set({sentAt:new Date()});

      console.log('Notification envoyee :',title);

     }catch(e){

      if([
       'messaging/registration-token-not-registered',
       'messaging/invalid-registration-token'
      ].includes(e.code)){

       await device.ref.update({actif:false});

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

 console.log('Verification des formations terminee.');

}

main().catch(e=>{
 console.error(e.message);
 process.exitCode=1;
});
