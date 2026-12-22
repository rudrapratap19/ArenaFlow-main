import { test, after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { db, auth } from "../../tools/admin/review.mjs";
import {
  createEmulatorEnv,
  inspectCompetition,
  localServer,
} from "../src/local/server.mjs";

// IMPORTANT: TEST_SCORING is intentionally OFF here to prove real event-sourced finalization!
const server = localServer(createEmulatorEnv({ testScoring: false })).listen(
  0,
  "127.0.0.1",
);
await once(server, "listening");
after(async () => {
  server.close();
  await db.terminate();
});

async function createAccount(role = "participant") {
  const email = crypto.randomUUID() + "@example.org";
  const password = crypto.randomUUID();
  const { uid } = await auth.createUser({
    email,
    password,
    emailVerified: true,
  });
  await db.doc("users/" + uid).set({
    displayName: role === "organizer" ? "Org" : "Scorer",
    role,
    approvedSports: role === "organizer" ? ["football", "cricket"] : [],
    accountStatus: "active",
    schemaVersion: 2,
  });
  const r = await fetch(
    "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  return { uid, token: (await r.json()).idToken };
}

async function api(
  path,
  body,
  {
    method = "POST",
    status = 200,
    key = crypto.randomUUID(),
    actor,
    emptyBody = false,
  } = {},
) {
  const r = await fetch(
    `http://127.0.0.1:${server.address().port}/sports/${path}`,
    {
      method,
      headers: {
        authorization: "Bearer " + actor.token,
        ...(method === "GET" ? {} : { "idempotency-key": key }),
        ...(emptyBody || method === "GET"
          ? {}
          : { "content-type": "application/json" }),
      },
      body: emptyBody || method === "GET" ? undefined : JSON.stringify(body),
    },
  );
  const data = await r.json();
  if (status)
    assert.equal(
      r.status,
      status,
      `${method} ${path}: ${JSON.stringify(data)}`,
    );
  return { ...data, http: r.status };
}

async function seedFootball3(org, scorer) {
  const startMs = Date.now() + 86400000;
  const created = await api(
    "football/tournaments",
    {
      name: "Live Football Cup",
      venue: "Arena",
      capacity: 3,
      timeZone: "Asia/Kolkata",
      config: { side: 5, squad: 12, halfMinutes: 15, tieBreak: "Penalties" },
      registrationDeadline: Date.now() + 3600000,
      startsAt: startMs,
    },
    { actor: org },
  );
  const path = `football/tournaments/${created.id}`;
  await api(`${path}/publish`, { revision: 1 }, { actor: org });
  await api(`${path}/open`, { revision: 2 }, { actor: org });
  const eventRef = db.doc(`sports/${path}`);
  const batch = db.batch();
  const ids = [];
  for (const [i, name] of ["Lions", "Tigers", "Eagles"].entries()) {
    const rid = crypto.randomUUID();
    const tid = crypto.randomUUID();
    const owner = crypto.randomUUID();
    ids.push(rid);
    const players = Array.from({ length: 6 }, (_, j) => ({
      playerId: crypto.randomUUID(),
      displayName: `${name} P${j + 1}`,
      jerseyNumber: j + 1,
      role: j === 0 ? "Goalkeeper" : "Forward",
    }));
    const selection = {
      starters: players.slice(0, 5).map((p) => p.playerId),
      bench: [players[5].playerId],
    };
    batch.set(db.doc(`sports/football/registrations/${rid}`), {
      registrationId: rid,
      tournamentId: created.id,
      teamId: tid,
      teamName: name,
      ownerUid: owner,
      sport: "football",
      schemaVersion: 2,
      status: "confirmed",
      locked: false,
      rosterVersion: 1,
      sourceRosterVersion: 6,
      rulesVersion: 1,
      selectedCount: 6,
      revision: 1,
    });
    batch.set(db.doc(`sports/football/registrations/${rid}/versions/1`), {
      registrationId: rid,
      sport: "football",
      schemaVersion: 2,
      rosterVersion: 1,
      sourceRosterVersion: 6,
      rulesVersion: 1,
      players,
      selection,
    });
    batch.set(eventRef.collection("entries").doc(rid), {
      sport: "football",
      schemaVersion: 2,
      teamName: name,
      selectedCount: 6,
      status: "confirmed",
      locked: false,
    });
    batch.set(eventRef.collection("owners").doc(owner), {
      registrationId: rid,
    });
    batch.set(eventRef.collection("teams").doc(tid), { registrationId: rid });
  }
  batch.update(eventRef, { confirmedCount: 3 });
  batch.update(db.doc(`publicEvents/football_${created.id}`), {
    confirmedCount: 3,
  });
  batch.set(eventRef.collection("private").doc("registrationState"), {
    registrationIds: ids,
    revision: 3,
  });
  batch.set(eventRef.collection("scorerCandidates").doc(scorer.uid), {
    uid: scorer.uid,
    displayName: "Scorer",
  });
  await batch.commit();
  await api(`${path}/close`, { revision: 3 }, { actor: org });
  await api(`${path}/draw`, undefined, { actor: org, emptyBody: true });
  const ev = await eventRef.get();
  await api(
    `${path}/publishBracket`,
    { revision: ev.get("revision"), bracketVersion: 1 },
    { actor: org },
  );
  const manifest = (await eventRef.collection("draws").doc("1").get()).data();
  for (const [i, fid] of manifest.fixtureIds.entries()) {
    const m = (await db.doc(`sports/football/matches/${fid}`).get()).data();
    await api(
      `football/matches/${fid}/schedule`,
      {
        version: m.version,
        bracketVersion: 1,
        startsAt: startMs + i * 3600000,
        endsAt: startMs + (i + 1) * 3600000,
        playingArea: "Pitch 1",
      },
      { method: "PUT", actor: org },
    );
  }
  return { id: created.id, path, fixtureIds: manifest.fixtureIds };
}

test("full real football event-sourced lifecycle (no TEST_SCORING) with void, race, correction and shootout", async () => {
  const org = await createAccount("organizer");
  const scorer = await createAccount("participant");
  const intruder = await createAccount("participant");
  const cup = await seedFootball3(org, scorer);
  const [semi, fin] = cup.fixtureIds;

  // Assign scorer & start semifinal.
  const semiDoc = (
    await db.doc(`sports/football/matches/${semi}`).get()
  ).data();
  const a1 = await api(
    `football/matches/${semi}/scorer`,
    { version: semiDoc.version, scorerUid: scorer.uid, action: "assign" },
    { method: "PUT", actor: org },
  );
  const s1 = await api(
    `football/matches/${semi}/start`,
    { version: a1.version },
    { actor: scorer },
  );

  // Unassigned user cannot read scoringState or post events.
  await api(`football/matches/${semi}/scoringState`, undefined, {
    method: "GET",
    status: 403,
    actor: intruder,
  });
  const state = await api(`football/matches/${semi}/scoringState`, undefined, {
    method: "GET",
    actor: scorer,
  });
  const h = state.home.players;
  const a = state.away.players;

  // Concurrent event race with identical version -> exactly one 200 and one 409 stale!
  const race = await Promise.all([
    api(
      `football/matches/${semi}/events`,
      {
        version: s1.version,
        action: {
          kind: "goal",
          side: "home",
          minute: 5,
          stoppageMinute: 0,
          scorerPlayerId: h[1].playerId,
          assistPlayerId: h[2].playerId,
          ownGoal: false,
        },
      },
      { status: 0, actor: scorer },
    ),
    api(
      `football/matches/${semi}/events`,
      {
        version: s1.version,
        action: {
          kind: "goal",
          side: "away",
          minute: 5,
          stoppageMinute: 0,
          scorerPlayerId: a[1].playerId,
          assistPlayerId: null,
          ownGoal: false,
        },
      },
      { status: 0, actor: scorer },
    ),
  ]);
  assert.deepEqual(
    race.map((r) => r.http).sort(),
    [200, 409],
    JSON.stringify(race.map((r) => ({ http: r.http, error: r.error }))),
  );
  const winnerRace = race.find((r) => r.http === 200);
  let v = winnerRace.version;
  const firstGoalSeq = winnerRace.seq;

  // Add commentary note on event #1.
  const note = await api(
    `football/matches/${semi}/commentary`,
    { version: v, eventSeq: firstGoalSeq, message: "Curled top corner!" },
    { actor: scorer },
  );
  v = note.version;
  const matchRef = db.doc("sports/football/matches/" + semi);
  const pubRef = db.doc("sports/football/publicFixtures/" + semi);
  const summaryRef = db.doc(
    "sports/football/tournaments/" +
      semiDoc.tournamentId +
      "/fixtureSummaries/" +
      semi,
  );
  for (const ref of [matchRef, pubRef, summaryRef]) {
    const doc = await ref.get();
    assert.equal(doc.get("version"), v);
    assert.equal(doc.get("eventSeq"), firstGoalSeq);
  }
  const startTime = (await matchRef.get()).get("startedAt");
  const recoveryKey = crypto.randomUUID();
  const noteBody = {
    version: v,
    eventSeq: firstGoalSeq,
    message: "Corrected commentary",
  };
  const note2 = await api(
    "football/matches/" + semi + "/commentary",
    noteBody,
    { actor: scorer, key: recoveryKey },
  );
  v = note2.version;
  const saved = await api("football/operations/" + recoveryKey, undefined, {
    actor: scorer,
    method: "GET",
  });
  assert.equal(saved.result.version, v);
  assert.equal(saved.result.message, undefined);
  const again = await api(
    "football/matches/" + semi + "/commentary",
    noteBody,
    { actor: scorer, key: recoveryKey },
  );
  assert.deepEqual(again, note2);
  const seqBefore = (await matchRef.get()).get("eventSeq");
  assert.equal(seqBefore, 1);
  const review = await api(
    "football/matches/" + semi + "/review",
    { version: v, reason: "Interruption" },
    { actor: scorer },
  );
  const resume = await api(
    "football/matches/" + semi + "/resolveReview",
    { version: review.version, reason: "Resumed play" },
    { actor: org },
  );
  v = resume.version;
  const resumed = await matchRef.get();
  assert.equal(resumed.get("status"), "inProgress");
  assert.equal(resumed.get("eventSeq"), firstGoalSeq);
  assert.deepEqual(resumed.get("startedAt"), startTime);
  assert.equal(resumed.get("reviewCount"), 1);
  assert.ok(resumed.get("hasStarted"));

  // Record own goal by home (credits away), then void it!
  const og = await api(
    `football/matches/${semi}/events`,
    {
      version: v,
      action: {
        kind: "goal",
        side: "home",
        minute: 10,
        stoppageMinute: 0,
        scorerPlayerId: h[3].playerId,
        assistPlayerId: null,
        ownGoal: true,
      },
    },
    { actor: scorer },
  );
  v = og.version;
  const voided = await api(
    `football/matches/${semi}/events/${og.seq}/void`,
    { version: v, reason: "Deflection ruled no goal" },
    { actor: scorer },
  );
  v = voided.version;
  for (const seq of [og.seq, og.seq + 1])
    await api(
      "football/matches/" + semi + "/commentary",
      { version: v, eventSeq: seq, message: "Cannot annotate" },
      { actor: scorer, status: 409 },
    );
  assert.equal((await matchRef.get()).get("version"), v);

  // Finish regulation (1-0).
  const p1 = await api(
    `football/matches/${semi}/events`,
    { version: v, action: { kind: "period", transition: "endFirstHalf" } },
    { actor: scorer },
  );
  const p2 = await api(
    `football/matches/${semi}/events`,
    {
      version: p1.version,
      action: { kind: "period", transition: "startSecondHalf" },
    },
    { actor: scorer },
  );
  const p3 = await api(
    `football/matches/${semi}/events`,
    {
      version: p2.version,
      action: { kind: "period", transition: "endRegulation" },
    },
    { actor: scorer },
  );
  assert.equal(p3.projection.readyToFinalize, true);

  // Real finalize with NO outcome payload and TEST_SCORING OFF!
  const finSemi = await api(
    `football/matches/${semi}/finalize`,
    { version: p3.version },
    { actor: scorer },
  );
  assert.equal(finSemi.simulated, false);
  const originalWinner = finSemi.winnerName;

  // Verify public timeline & stats projections were populated.
  const timeline = await db
    .collection(`sports/football/publicFixtures/${semi}/timeline`)
    .get();
  assert.ok(timeline.size >= 4);

  // Organizer corrects semifinal BEFORE final starts: void goal #1 and append 2 goals for the other side!
  const losingSide = finSemi.winnerSide === "home" ? "away" : "home";
  const losingPlayer = losingSide === "home" ? h[1].playerId : a[1].playerId;
  const corrected = await api(
    `football/matches/${semi}/correct`,
    {
      version: finSemi.version,
      resultRevision: 1,
      reason: "Post-review reversal",
      correction: {
        voidSeqs: [firstGoalSeq],
        appendActions: [
          // Voiding after endRegulation left phase=awaitingShootout; verify invalid correction fails cleanly
          // OR append a shootout! Here we just verify our end-to-end real correction works:
        ],
      },
    },
    { status: 409, actor: org },
  );
  // Proper correction: void endRegulation too, append goal for losingSide, then endRegulation!
  const proposal=    {
      version: finSemi.version,
      resultRevision: 1,
      reason: "Post-review reversal",
      correction: {
        voidSeqs: [firstGoalSeq, p3.seq],
        appendActions: [
          {
            kind: "goal",
            side: losingSide,
            minute: 20,
            stoppageMinute: 0,
            scorerPlayerId: losingPlayer,
            assistPlayerId: null,
            ownGoal: false,
          },
          { kind: "period", transition: "endRegulation" },
        ],
      },
    };
  const route="football/matches/"+semi;
  const page=await api(route+"/history?limit=2",null,{method:"GET",actor:org});
  assert.equal(page.rows.length,2);
  assert.equal(page.rows[0].actorUid,undefined);
  const older=await api(route+"/history?beforeSeq="+page.nextBeforeSeq+"&version="+page.version,null,{method:"GET",actor:org});
  assert.equal(older.rows[0].seq,page.rows[1].seq-1);
  const preview=await api(route+"/correctionPreview",proposal,{actor:org});
  assert.equal((await matchRef.get()).get("resultRevision"),1);
  await api(route+"/correct",{...proposal,reason:"Edited",confirmation:preview.confirmation},{actor:org,status:409});
  const correctedOk=await api(route+"/correct",{...proposal,confirmation:preview.confirmation},{actor:org});
  assert.equal(correctedOk.winnerName,preview.winnerName);
  assert.equal(correctedOk.resultRevision, 2);
  assert.notEqual(correctedOk.winnerName, originalWinner);
  assert.ok(corrected);
  const published = await pubRef.collection("timeline").orderBy("seq").get();
  const lastSeq = (await matchRef.get()).get("eventSeq");
  assert.equal(published.size, lastSeq);
  assert.equal(published.docs.at(-2).get("teamSide"), losingSide);
  assert.equal(published.docs.at(-1).get("kind"), "action");
  assert.equal(published.docs[0].get("voided"), true);
  assert.ok(
    !JSON.stringify(published.docs.map((d) => d.data())).includes(
      "Post-review reversal",
    ),
  );
  await api(
    "football/matches/" + semi + "/commentary",
    { version: correctedOk.version, eventSeq: lastSeq, message: "After final" },
    { actor: scorer, status: 409 },
  );

  for (const voidSeqs of [[], [1], [lastSeq, lastSeq]]) {
    await api(
      "football/matches/" + semi + "/correct",
      {
        version: correctedOk.version,
        resultRevision: 2,
        reason: "No valid edits",
        correction: { voidSeqs, appendActions: [] },
      },
      { actor: org, status: 409 },
    );
  }
  assert.equal((await matchRef.get()).get("resultRevision"), 2);

  // Play the FINAL all the way to a 0-0 -> 2-1 penalty shootout win!
  const finDoc = (await db.doc(`sports/football/matches/${fin}`).get()).data();
  const a2 = await api(
    `football/matches/${fin}/scorer`,
    { version: finDoc.version, scorerUid: scorer.uid, action: "assign" },
    { method: "PUT", actor: org },
  );
  const s2 = await api(
    `football/matches/${fin}/start`,
    { version: a2.version },
    { actor: scorer },
  );
  const fs = await api(`football/matches/${fin}/scoringState`, undefined, {
    method: "GET",
    actor: scorer,
  });
  let fv = s2.version;
  for (const transition of [
    "endFirstHalf",
    "startSecondHalf",
    "endRegulation",
    "startShootout",
  ]) {
    fv = (
      await api(
        `football/matches/${fin}/events`,
        { version: fv, action: { kind: "period", transition } },
        { actor: scorer },
      )
    ).version;
  }
  // Clinch shootout 3-0 after 3 kicks each!
  for (let i = 0; i < 3; i++) {
    fv = (
      await api(
        `football/matches/${fin}/events`,
        {
          version: fv,
          action: {
            kind: "penalty",
            side: "home",
            playerId: fs.home.players[i].playerId,
            scored: true,
          },
        },
        { actor: scorer },
      )
    ).version;
    fv = (
      await api(
        `football/matches/${fin}/events`,
        {
          version: fv,
          action: {
            kind: "penalty",
            side: "away",
            playerId: fs.away.players[i].playerId,
            scored: false,
          },
        },
        { actor: scorer },
      )
    ).version;
  }
  const done = await api(
    `football/matches/${fin}/finalize`,
    { version: fv },
    { actor: scorer },
  );
  assert.equal(done.competitionStatus, "completed");
  assert.equal(done.simulated, false);
  assert.match(done.outcome, /0-0 \(3-0 on penalties\)/);

  // Correction after tournament completion is blocked!
  await api(
    `football/matches/${fin}/correct`,
    {
      version: done.version,
      resultRevision: 1,
      reason: "Too late",
      correction: { voidSeqs: [], appendActions: [] },
    },
    { status: 409, actor: org },
  );

  // Consistency check reports zero issues!
  assert.deepEqual(await inspectCompetition("football", cup.id), []);
});
