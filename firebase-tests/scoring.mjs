import assert from "node:assert/strict";
import { test, after } from "node:test";
import { auth, db } from "../tools/admin/review.mjs";

const base = "projects/demo-arenaflow/databases/(default)/documents";
const url = "http://127.0.0.1:8080/v1/" + base;
const tokens = new Map();

async function account(role = "participant") {
  const email = crypto.randomUUID() + "@example.org";
  const password = crypto.randomUUID();
  const user = await auth.createUser({ email, password, emailVerified: true });
  const r = await fetch(
    "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  tokens.set(user.uid, (await r.json()).idToken);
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

const [org, user] = await Promise.all([
  account("organizer"),
  account("participant"),
]);
after(() => db.terminate());

test("Stage 5 timeline and stats projections are read-only and visibility-gated; raw events stay private", async () => {
  const root = "sports/football";
  const tid = "scoring-rules-cup";
  const mid = `${tid}_v1_r1_m1`;
  const listing = `publicEvents/football_${tid}`;
  const pubMatch = `${root}/publicFixtures/${mid}`;
  const timelineDoc = `${pubMatch}/timeline/000001`;
  const statsDoc = `${pubMatch}/stats/home_9`;
  const rawEvent = `${root}/matches/${mid}/events/000001`;
  const rawComment = `${root}/matches/${mid}/commentary/000001`;

  await db.doc(listing).set({
    sport: "football",
    visibility: "public",
    tournamentId: tid,
    bracketVersion: 1,
    bracketPublished: false,
  });
  await db.doc(pubMatch).set({
    sport: "football",
    schemaVersion: 2,
    visibility: "public",
    tournamentId: tid,
    bracketVersion: 1,
  });
  await db.doc(timelineDoc).set({
    sport: "football",
    schemaVersion: 2,
    tournamentId: tid,
    bracketVersion: 1,
    seq: 1,
    voided: false,
    label: "Goal!",
  });
  await db.doc(statsDoc).set({
    sport: "football",
    schemaVersion: 2,
    tournamentId: tid,
    bracketVersion: 1,
    teamSide: "home",
    jerseyNumber: 9,
    totals: { goals: 1 },
  });
  await db.doc(rawEvent).set({ seq: 1, actorUid: org });
  await db
    .doc(rawComment)
    .set({ eventSeq: 1, authorUid: org, message: "Note" });

  // Denied before bracket publication.
  await req(null, timelineDoc, 403);
  await req(null, statsDoc, 403);
  // Publish -> readable by public, no client writes.
  await db.doc(listing).update({ bracketPublished: true });
  await req(null, timelineDoc, 200);
  await req(user, statsDoc, 200);
  await req(org, timelineDoc, 403, { label: { stringValue: "Hacked" } });
  await req(user, statsDoc, 403, { jerseyNumber: { integerValue: "1" } });
  await db.doc(timelineDoc).update({ tournamentId: "unrelated" });
  await req(null, timelineDoc, 403);
  await db.doc(timelineDoc).update({ tournamentId: tid });
  await db.doc(statsDoc).update({ sport: "cricket" });
  await req(null, statsDoc, 403);
  await db.doc(statsDoc).update({ sport: "football" });
  // Version mismatch hides projections.
  await db.doc(listing).update({ bracketVersion: 2 });
  await req(null, timelineDoc, 403);
  await req(null, statsDoc, 403);
  // Raw events & commentary always denied to clients!
  await req(org, rawEvent, 403);
  await req(user, rawEvent, 403);
  await req(org, rawComment, 403);
  await req(user, rawComment, 403);
});
