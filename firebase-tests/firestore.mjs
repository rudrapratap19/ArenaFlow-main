import assert from 'node:assert/strict';
import { test } from 'node:test';

const project = 'demo-arenaflow';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8080');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:9099');
const db = 'projects/' + project + '/databases/(default)/documents';
const base = 'http://127.0.0.1:8080/v1/' + db;
async function request(url, token, body, expected) {
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: {'Content-Type':'application/json', ...(token && {Authorization:'Bearer '+token})},
    body: JSON.stringify(body)
  });
  const result = await response.json();
  assert.equal(response.status, expected, JSON.stringify(result.error));
  return result;
}
const signup = () => request('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo',
  null, {returnSecureToken:true}, 200);
const a = await signup(), b = await signup();
const profile = 'users/' + a.localId;
const fields = {displayName:{stringValue:'Captain'},role:{stringValue:'participant'},
  schemaVersion:{integerValue:'2'},accountStatus:{stringValue:'active'}};
function write(path, token, data, expected, update=false) {
  const write = {update:{name:db+'/'+path, fields:data},
    updateTransforms:(update ? ['updatedAt'] : ['createdAt','updatedAt'])
      .map(fieldPath=>({fieldPath,setToServerValue:'REQUEST_TIME'}))};
  if (update) write.updateMask = {fieldPaths:Object.keys(data)};
  return request(base+':commit',token,{writes:[write]},expected);
}
const admin = {role:{stringValue:'organizer'}};
test('deny unsigned write',()=>write(profile,null,fields,403));
test('deny another owner',()=>write(profile,b.idToken,fields,403));
test('deny organizer signup',()=>write(profile,a.idToken,{...fields,...admin},403));
test('deny extra keys',()=>write(profile,a.idToken,{...fields,ownerUid:{stringValue:'b'}},403));
test('deny whitespace name',()=>write(profile,a.idToken,{...fields,displayName:{stringValue:'   '}},403));
test('allow own participant signup',()=>write(profile,a.idToken,fields,200));
test('allow owner get',()=>request(base+'/'+profile,a.idToken,undefined,200));
test('deny private read',()=>request(base+'/'+profile,b.idToken,undefined,403));
test('deny profile listing',()=>request(base+'/users',a.idToken,undefined,403));
test('deny promotion',()=>write(profile,a.idToken,admin,403,true));
test('deny ownership field',()=>write(profile,a.idToken,{ownerUid:{stringValue:'b'}},403,true));
test('allow display name update',()=>write(profile,a.idToken,{displayName:{stringValue:'New name'}},200,true));
test('deny unknown paths',()=>write('unknown/doc',a.idToken,fields,403));
test('deny publishing organizer profile',()=>write('organizerProfiles/'+a.localId,a.idToken,fields,403));
test('allow bounded active directory',()=>request(base+':runQuery',null,{structuredQuery:{
  from:[{collectionId:'organizerProfiles'}],where:{fieldFilter:{field:{fieldPath:'active'},op:'EQUAL',value:{booleanValue:true}}},limit:30}},200));
test('deny unrestricted directory',()=>request(base+'/organizerProfiles',null,undefined,403));
