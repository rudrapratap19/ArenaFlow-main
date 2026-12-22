import assert from 'node:assert/strict';
import {test,after} from 'node:test';
import {auth,db,review} from '../tools/admin/review.mjs';

const base='projects/demo-arenaflow/databases/(default)/documents';
const url='http://127.0.0.1:8080/v1/'+base;
const token=new Map();
async function account(verified=true){
  const email=crypto.randomUUID()+'@example.org';
  const password=crypto.randomUUID();
  const user=await auth.createUser({email,password,emailVerified:verified});
  const r=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});
  const data=await r.json();
  assert.ok(data.idToken);
  token.set(user.uid,data.idToken);
  await db.doc('users/'+user.uid).set({role:'participant',accountStatus:'active',schemaVersion:2,displayName:'Player'});
  return user.uid;
}
const [a,b,c]=await Promise.all([account(),account(),account(false)]);
after(()=>db.terminate());
async function client(uid,path,status,data,times=[],patch=false,extra=[]){
  const headers={'Content-Type':'application/json'};
  if(uid)headers.Authorization='Bearer '+token.get(uid);
  const fields={};
  for(const [k,v] of Object.entries(data??{})){
    fields[k]=Array.isArray(v)?{arrayValue:{values:v.map(stringValue=>({stringValue}))}}:v instanceof Date?{timestampValue:v.toISOString()}:typeof v==='object'?{mapValue:{fields:Object.fromEntries(Object.entries(v).map(([key,x])=>[key,typeof x==='number'?{integerValue:String(x)}:{stringValue:x}]))}}:typeof v==='number'?{integerValue:String(v)}:{stringValue:v};
  }
  const write={update:{name:base+'/'+path,fields},
    updateTransforms:times.map(fieldPath=>({fieldPath,setToServerValue:'REQUEST_TIME'}))};
  if(patch)write.updateMask={fieldPaths:Object.keys(fields)};
  const result=await fetch(data?url+':commit':url+'/'+path,{
    method:data?'POST':'GET',headers,body:data?JSON.stringify({writes:[write,...extra]}):undefined});
  assert.equal(result.status,status,path+' returned '+result.status);
}
const created=['createdAt','updatedAt'];
const submitted=['termsAcceptedAt','submittedAt'];
const team={ownerUid:a,name:'Local team',sport:'football',status:'active',playerCount:0,rosterVersion:0,schemaVersion:2};
const application={applicationId:'a'.repeat(20),organizationName:'Local club',organizationType:'Sports club',
 city:'Pune',requestedSports:['football','cricket'],experience:'',reason:'Host a local football tournament.',termsVersion:1,status:'pending'};
const path='organizerApplications/'+a;
const configs={"football":{"side":5,"squad":12,"halfMinutes":15,"tieBreak":"Penalties"},"cricket":{"side":11,"overs":5,"bowlerOvers":1,"tieBreak":"Super Over"},"basketball":{"side":5,"quarterMinutes":10,"overtimeMinutes":5,"foulLimit":5,"timeouts":3},"volleyball":{"side":6,"bestOf":3,"setTarget":25,"decider":15,"margin":2}};
const draft={config:configs.football,venue:'Ground',rulesVersion:1,startsAt:new Date(Date.now()+86400000),organizerUid:a,status:'draft',visibility:'private',name:'Local tournament',sport:'football',
 format:'singleElimination',capacity:8,confirmedCount:0,reservedCount:0,feePaise:0,currency:'INR',schemaVersion:2};
const teamPath='sports/football/teams/'+a;
const event='sports/football/tournaments/'+a;
const attempt=(name,...args)=>test(name,()=>client(...args));
attempt('deny unsigned team',null,teamPath,403,team,created);
attempt('deny unverified team',c,teamPath,403,{...team,ownerUid:c},created);
attempt('deny forged owner',b,teamPath,403,team,created);
attempt('create owned team',a,teamPath,200,team,created);
attempt('deny foreign read',b,teamPath,403);
attempt('deny transfer',a,teamPath,403,{ownerUid:b},['updatedAt'],true);
attempt('deny player count change',a,teamPath,403,{playerCount:99},['updatedAt'],true);
attempt('rename own team',a,teamPath,200,{name:'Team two'},['updatedAt'],true);
attempt('deny other team rename',b,teamPath,403,{name:'Other'},['updatedAt'],true);
test('roster is private',async()=>{
  await db.doc(teamPath+'/players/p').set({displayName:'Player'});
  await client(a,teamPath+'/players/p',200);
  await client(b,teamPath+'/players/p',403);
});
function pair(role,count,status,uid=a){
 const player={update:{name:base+'/'+teamPath+'/players/9',fields:{
   role:{stringValue:role},sport:{stringValue:'football'},displayName:{stringValue:'Alex'},
   schemaVersion:{integerValue:'2'},status:{stringValue:'active'}}},
   updateTransforms:[{fieldPath:'createdAt',setToServerValue:'REQUEST_TIME'}]};
 return client(uid,teamPath,status,{playerCount:count,lastPlayerId:'9'},['updatedAt'],true,[player]);
}
test('reject unpaired count',()=>client(a,teamPath,403,{playerCount:1,lastPlayerId:'9'},['updatedAt'],true));
test('reject foreign roster update',()=>pair('Goalkeeper',1,403,b));
test('reject wrong role',()=>pair('Bowler',1,403));
test('reject wrong count',()=>pair('Goalkeeper',2,403));
test('deny legacy paired player writes',()=>pair('Goalkeeper',1,403));
test('deny duplicate jersey',()=>pair('Forward',2,403));
attempt('participant cannot create tournament',a,event,403,draft,created);
attempt('unverified application denied',c,'organizerApplications/'+c,403,application,submitted);
attempt('reject injected review',a,path,403,{...application,reviewedBy:a},submitted);
attempt('reject short reason',a,path,403,{...application,reason:'short'},submitted);
attempt('reject missing consent',a,path,403,{...application,termsVersion:0},submitted);
for(const requestedSports of [[],['tennis'],['football','football']]) attempt('deny invalid sports '+requestedSports,a,path,403,{...application,requestedSports},submitted);
attempt('submit application',a,path,200,application,submitted);
attempt('read own request',a,path,200);
attempt('deny foreign review read',b,path,403);
attempt('deny overwrite pending',a,path,403,application,submitted);
attempt('deny self approval',a,path,403,{status:'approved'},[],true);
attempt('deny reviewer field change',a,path,403,{reviewedBy:a},[],true);
attempt('withdraw pending',a,path,200,{status:'withdrawn'},[],true);
test('withdrawn request cannot be approved',()=>assert.rejects(review('approve',a,application.applicationId)));
const second={...application,applicationId:'b'.repeat(20)};
attempt('submit again',a,path,200,second,submitted);
test('stale reviewer cannot approve replacement',()=>assert.rejects(review('approve',a,application.applicationId)));
test('reject with reason',async()=>{
  await review('reject',a,second.applicationId,'Provide a venue');
  assert.equal((await db.doc(path).get()).data().rejectionReason,'Provide a venue');
});
const third={...application,applicationId:'c'.repeat(20)};
attempt('reapply after rejection',a,path,200,third,submitted);
test('deny unrequested approval',()=>assert.rejects(review('approve',a,third.applicationId,'',['volleyball'])));
test('approve once and publish only public fields',async()=>{
  assert.equal(await review('approve',a,third.applicationId),'changed');
  assert.equal(await review('approve',a,third.applicationId),'unchanged');
  assert.equal((await db.collection('auditLogs').where('uid','==',a).get()).size,2);
  const profile=(await db.doc('organizerProfiles/'+a).get()).data();
  assert.deepEqual(Object.keys(profile).sort(),['active','approvedAt','approvedSports','city','displayName','organizationName','updatedAt']);
});
attempt('public directory readable',null,'organizerProfiles/'+a,200);
attempt('organizer cannot bypass draft API',a,event,403,draft,created);
test('organizer can read private draft',async()=>{await db.doc(event).set(draft);await client(a,event,200);});
attempt('deny private draft get',b,event,403);
attempt('deny foreign draft update',b,event,403,{name:'Title'},['updatedAt'],true);
attempt('deny direct publication',a,event,403,{visibility:'public'},['updatedAt'],true);
attempt('deny capacity changes',a,event,403,{confirmedCount:3},['updatedAt'],true);
attempt('deny payment changes',a,'payments/one',403,{status:'captured'});
attempt('deny audit injection',a,'auditLogs/one',403,{status:'approved'});
for(const sport of Object.keys(configs)){
 if(sport!=='football')attempt('create '+sport+' team',a,'sports/'+sport+'/teams/'+a,200,{...team,sport},created);
 for(const other of Object.keys(configs)) if(other!==sport)attempt('deny '+other+' under '+sport,a,'sports/'+sport+'/teams/new',403,{...team,sport:other},created);
}
const cricket='sports/cricket/tournaments/game';
attempt('reject football config in cricket',a,cricket,403,{...draft,sport:'cricket'},created);
attempt('reject unauthorized basketball',a,'sports/basketball/tournaments/game',403,{...draft,sport:'basketball',config:configs.basketball},created);
test('allow owner to read cricket',async()=>{await db.doc(cricket).set({...draft,sport:'cricket',config:configs.cricket});await client(a,cricket,200);});
test('revoke only cricket',async()=>{
 await review('revoke',a,third.applicationId,'',['cricket']);
 assert.equal(await review('revoke',a,third.applicationId,'',['cricket']),'unchanged');
 await client(a,cricket,403);
 await client(a,event,200);
 assert.deepEqual((await db.doc('organizerProfiles/'+a).get()).data().approvedSports,['football']);
});
test('revoke and remove listing',async()=>{
  await review('revoke',a,third.applicationId);
  assert.equal((await db.doc('users/'+a).get()).data().role,'participant');
  assert.equal((await db.doc('organizerProfiles/'+a).get()).exists,false);
});
attempt('revoked organizer cannot edit draft',a,event,403,{name:'Title'},['updatedAt'],true);
attempt('second participant applies',b,'organizerApplications/'+b,200,application,submitted);
test('suspend pending applicant and block approval',async()=>{
  await review('suspend',b);
  await assert.rejects(review('approve',b,application.applicationId));
});
attempt('suspended participant cannot write',b,'sports/football/teams/b',403,{...team,ownerUid:b},created);

test('approve a subset and keep other sports private',async()=>{
 const owner=await account();
 const request={...application,requestedSports:Object.keys(configs)};
 await client(owner,'organizerApplications/'+owner,200,request,submitted);
 await review('approve',owner,request.applicationId,'',['basketball','volleyball']);
 for(const [sport,config] of Object.entries(configs)){
   const approved=['basketball','volleyball'].includes(sport);
   const path='sports/'+sport+'/tournaments/same-id';
   const payload={...draft,organizerUid:owner,sport,config};
   await client(owner,path,403,{...payload,config:{...config,extra:0}},created);
   await client(owner,path,403,payload,created);await db.doc(path).set(payload);await client(owner,path,approved?200:403);
 }
 await review('suspend',owner);
 await client(owner,'sports/basketball/tournaments/same-id',403);
});
test('public discovery and fixture reads never grant score writes',async()=>{
 const {seedSports}=await import('../tools/admin/seed-sports.mjs');
 await seedSports();
 for(const sport of Object.keys(configs)){
   await client(null,'publicEvents/'+sport+'_local-cup',200);
   const match='sports/'+sport+'/matches/final';
   await db.doc(match).set({sport,schemaVersion:2,visibility:"public",tournamentId:"local-cup"});
   await client(null,match,403);
   await client(a,match,403);
   await client(a,match,403,{status:'completed'},[],true);
   const listing=db.doc('publicEvents/'+sport+'_local-cup');
   const copy=(await listing.get()).data();
   assert.equal(copy.organizerUid,undefined);
   await client(null,'sports/'+sport+'/tournaments/local-cup',403);
   await listing.delete();
   await client(null,match,403);
   await listing.set(copy);
   await db.doc(match).update({visibility:'private'});
   await client(a,match,403);
 }
});

test('draw inputs, audit, manifests and receipts stay private on a public tournament',async()=>{
 const uid=await account();
 await db.doc('users/'+uid).update({role:'organizer',approvedSports:['football']});
 const root='sports/football';
 const tournament=root+'/tournaments/public-cup';
 await db.doc(tournament).set({schemaVersion:2,sport:'football',organizerUid:uid,status:'closed',visibility:'public'});
 await client(null,tournament,403);await client(uid,tournament,200);
 for(const path of [tournament+'/private/drawInput',tournament+'/draws/1',tournament+'/audit/draw-1',root+'/operators/'+uid+'/operations/test']){
   await db.doc(path).set({status:'private'});
   await client(null,path,403);
   await client(uid,path,403);
   await client(uid,path,403,{status:'changed'},[],true);
 }
 await client(uid,root+'/matches/new-game',403,{status:'ready'});
});

test('registration snapshots are private, summaries require current organizer rights',async()=>{
 const participant=await account(),host=await account()
 const scope={sport:'football',schemaVersion:2}
 const root='sports/football/'
 const registration=root+'registrations/'+participant
 const version=registration+'/versions/1'
 const cup=root+'tournaments/'+host
 const summary=cup+'/entries/'+participant
 await db.doc(registration).set({...scope,ownerUid:participant})
 await db.doc(version).set(scope)
 await db.doc(cup).set({...scope,organizerUid:host})
 await db.doc(summary).set(scope)
 await db.doc('users/'+host).update({role:'organizer',approvedSports:['football']})
 for(const path of [registration,version]){
 await client(participant,path,200)
 for(const id of [null,c,host,b])await client(id,path,403)
 await client(participant,path,403,scope)
 }
 await client(host,summary,200)
 await client(participant,summary,403)
 await db.doc('users/'+host).update({approvedSports:[]})
 await client(host,summary,403)
 await db.doc('users/'+participant).update({accountStatus:'suspended'})
 await client(participant,version,403)
})
