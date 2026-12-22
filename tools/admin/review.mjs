import {initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore, FieldValue} from 'firebase-admin/firestore';
import {pathToFileURL} from 'node:url';

if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080' ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099') {
  throw Error('This tool only runs with both local ArenaFlow emulators.');
}
const app = initializeApp({projectId:'demo-arenaflow'});
export const db = getFirestore(app);
export const auth = getAuth(app);
const decisions = {approve:'approved', reject:'rejected', revoke:'revoked'};

export async function review(action, uid, applicationId, reason='', selection) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) throw Error('Invalid UID');
  if (!Object.hasOwn(decisions,action) && action !== 'suspend') throw Error('Invalid action');
  if (action === 'reject' && (!reason.trim() || reason.length > 300)) throw Error('Supply a short public rejection reason');
  const identity = await auth.getUser(uid);
  const user = db.doc('users/'+uid);
  const application = db.doc('organizerApplications/'+uid);
  const directory = db.doc('organizerProfiles/'+uid);
  const audit = db.collection('auditLogs').doc();
  return db.runTransaction(async tx => {
    const [u,a] = await tx.getAll(user, application);
    const profile = u.data();
    const request = a.data();
    if (profile?.schemaVersion !== 2) throw Error('Missing v2 profile');
    const now = FieldValue.serverTimestamp();
    let approvedSports = profile.approvedSports ?? (profile.role==='organizer'?['football']:[]);
    if (action === 'suspend') {
      if (profile.accountStatus === 'suspended') return 'unchanged';
      if (profile.accountStatus !== 'active') throw Error('Account unavailable');
      tx.update(user,{accountStatus:'suspended',updatedAt:now});
      tx.delete(directory);
    } else {
      if (!request || request.applicationId !== applicationId) throw Error('Application changed');
      if (request.status === decisions[action]) return 'unchanged';
      if (action === 'revoke') {
        if (request.status !== 'approved' || profile.role !== 'organizer') throw Error('No approval');
        const remove=selection ?? approvedSports;
        const remaining=approvedSports.filter(s=>!remove.includes(s));
        if (remaining.length===approvedSports.length) return 'unchanged';
        approvedSports=remaining;
        tx.update(user,{role:remaining.length?'organizer':'participant',approvedSports,updatedAt:now});
        if(remaining.length) tx.update(directory,{approvedSports,updatedAt:now});
        else tx.delete(directory);
      } else {
        if (profile.accountStatus !== 'active' || profile.role !== 'participant' ||
            !identity.emailVerified || identity.disabled || request.status !== 'pending' ||
            request.termsVersion !== 1) throw Error('Ineligible application');
        if (action === 'approve') {
          const requested=request.requestedSports ?? (request.sport==='football'?['football']:[]);
          approvedSports=selection ?? requested;
          if (!Array.isArray(approvedSports) || !approvedSports.length ||
              new Set(approvedSports).size!==approvedSports.length ||
              !approvedSports.every(s=>requested.includes(s)&&['football','cricket','basketball','volleyball'].includes(s)))
            throw Error('Invalid approval scope');
          tx.update(user,{role:'organizer',approvedSports,updatedAt:now});
          tx.set(directory,{displayName:request.organizationName,organizationName:request.organizationName,
            approvedSports,city:request.city,active:true,approvedAt:now,updatedAt:now});
        }
      }
      tx.update(application,{approvedSports,status:approvedSports.length?'approved':decisions[action],reviewedAt:now,
        ...(action==='reject'?{rejectionReason:reason.trim()}:{})});
    }
    tx.create(audit,{approvedSports,actor:'local-operator',action,uid,applicationId:request?.applicationId??null,createdAt:now});
    return 'changed';
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [action,uid,id,...reason]=process.argv.slice(2);
    if(action==='pending'){
      const pending=await db.collection('organizerApplications').where('status','==','pending').limit(30).get();
      console.table(pending.docs.map(d=>({uid:d.id,...d.data()})));
    } else {
      console.log(await review(action,uid,id,reason.join(' '),['approve','revoke'].includes(action)&&reason.length?reason:undefined));
    }
  } catch (e) {
    console.error(e.message);
    process.exitCode=1;
  } finally {
    await db.terminate();
  }
}
