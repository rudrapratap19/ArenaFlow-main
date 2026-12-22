// review.mjs checks both emulator endpoints before initializing Firebase.
import {db} from './review.mjs';
import {pathToFileURL} from 'node:url';

const presets={
  "football": {
    "side": 5,
    "squad": 12,
    "halfMinutes": 45,
    "tieBreak": "Penalties"
  },
  "cricket": {
    "side": 11,
    "overs": 5,
    "bowlerOvers": 1,
    "tieBreak": "Super Over"
  },
  "basketball": {
    "side": 5,
    "quarterMinutes": 10,
    "overtimeMinutes": 5,
    "foulLimit": 5,
    "timeouts": 3
  },
  "volleyball": {
    "side": 6,
    "bestOf": 3,
    "setTarget": 25,
    "decider": 15,
    "margin": 2
  }
};
export async function seedSports(){
  const batch=db.batch();
  for(const [sport,config] of Object.entries(presets)){
    const root='sports/'+sport;
    const tournamentId='local-cup';
    if ((await db.doc(root+'/tournaments/'+tournamentId).get()).exists) continue;
    const base={sport,schemaVersion:2,visibility:'public',rulesVersion:1};
    const startsAt=new Date(Date.now()+86400000);
    const listing={...base,config,timeZone:'Asia/Kolkata',registrationDeadline:new Date(Date.now()+43200000),status:'open',capacity:8,confirmedCount:0,sourceRevision:1,format:'singleElimination',feePaise:0,tournamentId,name:sport[0].toUpperCase()+sport.slice(1)+' Cup',venue:'Pune Arena',startsAt};
    batch.set(db.doc('publicEvents/'+sport+'_'+tournamentId),listing);
    batch.set(db.doc(root+'/tournaments/'+tournamentId),{...listing,visibility:'private',revision:1,drawStatus:'ungenerated',organizerUid:'local-demo',config,
      status:'open',format:'singleElimination',capacity:8,confirmedCount:0,reservedCount:0,feePaise:0,currency:'INR',
      createdAt:new Date(),updatedAt:new Date()});

  }
  await batch.commit();
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{await seedSports();}finally{await db.terminate();}
}
