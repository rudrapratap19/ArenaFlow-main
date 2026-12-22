import assert from "node:assert/strict";
import { test, after } from "node:test";
import { auth, db } from "../tools/admin/review.mjs";

const base = "projects/demo-arenaflow/databases/(default)/documents";
const url = "http://127.0.0.1:8080/v1/" + base;
const tokens = new Map();

async function account(role = "participant", verified = true) {
  const email = crypto.randomUUID() + "@example.org";
  const password = crypto.randomUUID();
  const user = await auth.createUser({
    email,
    password,
    emailVerified: verified,
  });
  const r = await fetch(
    "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  const data = await r.json();
  tokens.set(user.uid, data.idToken);
  await db.doc("users/" + user.uid).set({
    role,
    approvedSports: role === "organizer" ? ["football"] : [],
    accountStatus: "active",
    schemaVersion: 2,
    displayName: "User",
  });
  return user.uid;
}

async function req(uid, path, expectedStatus, writeBody) {
  const headers = { "Content-Type": "application/json" };
  if (uid) headers.Authorization = "Bearer " + tokens.get(uid);
  const res = await fetch(writeBody ? url + ":commit" : url + "/" + path, {
    method: writeBody ? "POST" : "GET",
    headers,
    body: writeBody
      ? JSON.stringify({
          writes: [{ update: { name: base + "/" + path, fields: writeBody } }],
        })
      : undefined,
  });
  assert.equal(res.status, expectedStatus, `${path} returned ${res.status}`);
}

const [org, scorer, other] = await Promise.all([
  account("organizer"),
  account("participant"),
  account("participant"),
]);
after(() => db.terminate());

test("4E publicFixtures, fixtureSummaries, assignments, results and schedule permissions", async () => {
  const root = "sports/football";
  const tid = "comp-rules-cup";
  const mid = tid + "_v1_r1_m1";
  const eventPath = `${root}/tournaments/${tid}`;
  const listingPath = `publicEvents/football_${tid}`;
  const matchPath = `${root}/matches/${mid}`;
  const pubPath = `${root}/publicFixtures/${mid}`;
  const sumPath = `${eventPath}/fixtureSummaries/${mid}`;
  const assignPath = `${matchPath}/assignments/${scorer}`;
  const resultPath = `${matchPath}/results/1`;
  const schedPath = `${eventPath}/private/schedule`;

  await db.doc(eventPath).set({
    sport: "football",
    schemaVersion: 2,
    organizerUid: org,
    status: "closed",
    bracketVersion: 1,
    bracketPublished: false,
  });
  await db.doc(listingPath).set({
    sport: "football",
    visibility: "public",
    tournamentId: tid,
    bracketVersion: 1,
    bracketPublished: false,
  });
  await db.doc(matchPath).set({
    scorerUid: scorer,
    sport: "football",
    schemaVersion: 2,
    tournamentId: tid,
    visibility: "private",
  });
  await db.doc(pubPath).set({
    sport: "football",
    schemaVersion: 2,
    tournamentId: tid,
    visibility: "public",
    bracketVersion: 1,
  });
  await db.doc(sumPath).set({
    sport: "football",
    schemaVersion: 2,
    tournamentId: tid,
  });
  await db.doc(assignPath).set({
    uid: scorer,
    sport: "football",
    tournamentId: tid,
    matchId: mid,
    active: true,
    schemaVersion: 2,
  });
  await db.doc(resultPath).set({ simulated: true });
  await db.doc(schedPath).set({ intervals: [] });

  // Unpublished publicFixture denied; private match denied.
  await req(null, pubPath, 403);
  await req(other, matchPath, 403);
  // Canonical match stays denied even if visibility is accidentally set to public.
  await db.doc(matchPath).update({ visibility: "public" });
  await db.doc(listingPath).update({ bracketPublished: true });
  await req(null, matchPath, 403);
  await req(other, matchPath, 403);
  await req(scorer, matchPath, 403);
  await req(org, matchPath, 403);
  await db.doc(matchPath).update({ visibility: "private" });
  // Publish listing -> publicFixture readable by everyone, no client writes.
  await req(null, pubPath, 200);
  await req(other, pubPath, 200);
  await req(org, pubPath, 403, { status: { stringValue: "finalized" } });
  // Mismatched version hides publicFixture.
  await db.doc(listingPath).update({ bracketVersion: 2 });
  await req(null, pubPath, 403);
  await db.doc(listingPath).update({ bracketVersion: 1 });
  // Deleting listing hides publicFixture immediately.
  const listingCopy = (await db.doc(listingPath).get()).data();
  await db.doc(listingPath).delete();
  await req(null, pubPath, 403);
  await db.doc(listingPath).set(listingCopy);

  // fixtureSummaries only readable by approved organizer owner.
  await req(org, sumPath, 200);
  await req(other, sumPath, 403);
  await req(null, sumPath, 403);
  await req(org, sumPath, 403, { status: { stringValue: "finalized" } });

  // assignments readable only by assigned verified user or event organizer.
  await req(scorer, assignPath, 200);
  await db.doc(matchPath).update({ scorerUid: other });
  await req(scorer, assignPath, 403);
  await db.doc(assignPath).update({ active: false });
  await req(scorer, assignPath, 200);
  await req(other, assignPath, 403);
  await db.doc(assignPath).update({ active: true });
  await db.doc(matchPath).update({ scorerUid: scorer });
  await req(org, assignPath, 200);
  await req(other, assignPath, 403);
  await req(null, assignPath, 403);
  await req(scorer, assignPath, 403, { active: { booleanValue: false } });

  // Revoking organizer removes summary and assignment visibility.
  await db.doc("users/" + org).update({ approvedSports: [] });
  await req(org, sumPath, 403);
  await req(org, assignPath, 403);
  await db.doc("users/" + org).update({ approvedSports: ["football"] });

  // Results and private/schedule denied to all clients.
  await req(org, resultPath, 403);
  await req(scorer, resultPath, 403);
  await req(org, schedPath, 403);
  await req(other, schedPath, 403);
});

test("only verified volunteers and the organizer can see scorer applications", async () => {
  const host = await account("organizer");
  const path = "sports/football/tournaments/volunteer-test";
  await db
    .doc(path)
    .set({
      sport: "football",
      schemaVersion: 2,
      organizerUid: host,
      bracketPublished: true,
    });
  const ref = path + "/scorerCandidates/" + scorer;
  const data = {
    uid: { stringValue: scorer },
    displayName: { stringValue: "User" },
  };
  await req(other, ref, 403, data);
  await req(scorer, ref, 403, {
    ...data,
    displayName: { stringValue: "Forged" },
  });
  await req(scorer, ref, 200, data);
  await req(host, ref, 200);
  await req(other, ref, 403);
  await req(null, ref, 403);
});

test("systemJobs scheduler state, retry queue, and systemControls deny all client reads and writes", async () => {
  const jobPath = "systemJobs/registrationExpiry";
  const retryPath = "systemJobs/registrationExpiry/retries/football_cup1_1";
  const ctrlPath = "systemControls/maintenance";
  await db.doc(jobPath).set({ generation: 1, cursorDeadline: "2026-12-22T00:00:00.000Z" });
  await db.doc(retryPath).set({ sport: "football", kind: "retry", attempts: 1 });
  await db.doc(ctrlPath).set({ apiMutationsPaused: true });
  for (const actor of [null, other, scorer, org]) {
    await req(actor, jobPath, 403);
    await req(actor, jobPath, 403, { generation: { integerValue: "99" } });
    await req(actor, retryPath, 403);
    await req(actor, retryPath, 403, { kind: { stringValue: "resolved" } });
    await req(actor, ctrlPath, 403);
    await req(actor, ctrlPath, 403, { apiMutationsPaused: { booleanValue: false } });
  }
});
