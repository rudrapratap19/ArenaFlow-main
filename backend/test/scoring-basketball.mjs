import { test, after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { db, auth } from "../../tools/admin/review.mjs";
import {
  createEmulatorEnv,
  inspectCompetition,
  localServer,
} from "../src/local/server.mjs";

// TEST_SCORING intentionally OFF — proves real Basketball event-sourced lifecycle!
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
  const { uid } = await auth.createUser({ email, password, emailVerified: true });
  await db.doc("users/" + uid).set({
    displayName: role === "organizer" ? "Org" : "Scorer",
    role,
    approvedSports: role === "organizer" ? ["basketball"] : [],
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

async function api(path, body, { method = "POST", status = 200, key = crypto.randomUUID(), actor, emptyBody = false } = {}) {
  const r = await fetch(
    `http://127.0.0.1:${server.address().port}/sports/${path}`,
    {
      method,
      headers: {
        authorization: "Bearer " + actor.token,
        ...(method === "GET" ? {} : { "idempotency-key": key }),
        ...(emptyBody || method === "GET" ? {} : { "content-type": "application/json" }),
      },
      body: emptyBody || method === "GET" ? undefined : JSON.stringify(body),
    },
  );
  const data = await r.json();
  if (status) assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(data)}`);
  return { ...data, http: r.status };
}

async function seedBasketball3(org, scorer) {
  const startMs = Date.now() + 86400000;
  const created = await api(
    "basketball/tournaments",
    {
      name: "Live Basketball Cup",
      venue: "Main Arena",
      capacity: 3,
      timeZone: "Asia/Kolkata",
      config: { side: 5, quarterMinutes: 10, overtimeMinutes: 5, foulLimit: 5, timeouts: 3 },
      registrationDeadline: Date.now() + 3600000,
      startsAt: startMs,
    },
    { actor: org },
  );
  const path = `basketball/tournaments/${created.id}`;
  await api(`${path}/publish`, { revision: 1 }, { actor: org });
  await api(`${path}/open`, { revision: 2 }, { actor: org });
  const eventRef = db.doc(`sports/${path}`);
  const batch = db.batch();
  const ids = [];
  for (const name of ["Falcons", "Hawks", "Eagles"]) {
    const rid = crypto.randomUUID();
    const tid = crypto.randomUUID();
    const owner = crypto.randomUUID();
    ids.push(rid);
    const players = Array.from({ length: 7 }, (_, j) => ({
      playerId: crypto.randomUUID(),
      displayName: `${name} P${j + 1}`,
      jerseyNumber: j + 1,
      role: j < 2 ? "Guard" : j < 5 ? "Forward" : "Center",
    }));
    const selection = {
      starters: players.slice(0, 5).map((p) => p.playerId),
      bench: [players[5].playerId, players[6].playerId],
    };
    batch.set(db.doc(`sports/basketball/registrations/${rid}`), {
      registrationId: rid,
      tournamentId: created.id,
      teamId: tid,
      teamName: name,
      ownerUid: owner,
      sport: "basketball",
      schemaVersion: 2,
      status: "confirmed",
      locked: false,
      rosterVersion: 1,
      sourceRosterVersion: 7,
      rulesVersion: 1,
      selectedCount: 7,
      revision: 1,
    });
    batch.set(db.doc(`sports/basketball/registrations/${rid}/versions/1`), {
      registrationId: rid,
      sport: "basketball",
      schemaVersion: 2,
      rosterVersion: 1,
      sourceRosterVersion: 7,
      rulesVersion: 1,
      players,
      selection,
    });
    batch.set(eventRef.collection("entries").doc(rid), {
      sport: "basketball",
      schemaVersion: 2,
      teamName: name,
      selectedCount: 7,
      status: "confirmed",
      locked: false,
    });
    batch.set(eventRef.collection("owners").doc(owner), { registrationId: rid });
    batch.set(eventRef.collection("teams").doc(tid), { registrationId: rid });
  }
  batch.update(eventRef, { confirmedCount: 3 });
  batch.update(db.doc(`publicEvents/basketball_${created.id}`), { confirmedCount: 3 });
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
  await api(`${path}/publishBracket`, { revision: ev.get("revision"), bracketVersion: 1 }, { actor: org });
  const manifest = (await eventRef.collection("draws").doc("1").get()).data();
  for (const [i, fid] of manifest.fixtureIds.entries()) {
    const m = (await db.doc(`sports/basketball/matches/${fid}`).get()).data();
    await api(
      `basketball/matches/${fid}/schedule`,
      {
        version: m.version,
        bracketVersion: 1,
        startsAt: startMs + i * 3600000,
        endsAt: startMs + (i + 1) * 3600000,
        playingArea: "Court A",
      },
      { method: "PUT", actor: org },
    );
  }
  return { id: created.id, fixtureIds: manifest.fixtureIds };
}

test("full real basketball lifecycle (no TEST_SCORING) with race, foul-out, timeout, void and OT", async () => {
  const org = await createAccount("organizer");
  const scorer = await createAccount("participant");
  const intruder = await createAccount("participant");
  const cup = await seedBasketball3(org, scorer);
  const [semi, fin] = cup.fixtureIds;

  const playMatch = async (fid, withOtAndChecks = false) => {
    const doc = (await db.doc(`sports/basketball/matches/${fid}`).get()).data();
    const a = await api(`basketball/matches/${fid}/scorer`, { version: doc.version, scorerUid: scorer.uid, action: "assign" }, { method: "PUT", actor: org });
    const s = await api(`basketball/matches/${fid}/start`, { version: a.version }, { actor: scorer });
    if (withOtAndChecks) {
      await api(`basketball/matches/${fid}/scoringState`, undefined, { method: "GET", status: 403, actor: intruder });
    }
    const st = await api(`basketball/matches/${fid}/scoringState`, undefined, { method: "GET", actor: scorer });
    let v = s.version;

    if (withOtAndChecks) {
      // Competing scorer race on identical version -> [200, 409].
      const race = await Promise.all([
        api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "shot", side: "home", playerId: st.home.starters[0], points: 2, secondsLeft: 560, assistPlayerId: st.home.starters[1] } }, { status: 0, actor: scorer }),
        api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "shot", side: "away", playerId: st.away.starters[0], points: 3, secondsLeft: 550, assistPlayerId: null } }, { status: 0, actor: scorer }),
      ]);
      assert.deepEqual(race.map((r) => r.http).sort(), [200, 409]);
      const won = race.find((r) => r.http === 200);
      v = won.version;
      // Void the raced shot, add rebound, foul-out h[0], sub h[0] -> bench[0], timeout.
      v = (await api(`basketball/matches/${fid}/events/${won.seq}/void`, { version: v, reason: "Replay" }, { actor: scorer })).version;
      v = (await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "rebound", side: "home", playerId: st.home.starters[2], secondsLeft: 540 } }, { actor: scorer })).version;
      for (let f = 0; f < 5; f++) {
        v = (await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "foul", side: "home", playerId: st.home.starters[0], secondsLeft: 530 - f * 5 } }, { actor: scorer })).version;
      }
      // Fouled-out player cannot shoot.
      await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "shot", side: "home", playerId: st.home.starters[0], points: 2, secondsLeft: 500, assistPlayerId: null } }, { status: 422, actor: scorer });
      // Sub fouled-out player out.
      v = (await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "substitution", side: "home", outPlayerId: st.home.starters[0], inPlayerId: st.home.bench[0], secondsLeft: 500 } }, { actor: scorer })).version;
      v = (await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "timeout", side: "away", secondsLeft: 490 } }, { actor: scorer })).version;
    }

    // Q1 -> Q4 tied 3-3 if withOtAndChecks, else home wins 3-0.
    v = (await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "shot", side: "home", playerId: st.home.starters[1], points: 3, secondsLeft: 400, assistPlayerId: st.home.starters[2] } }, { actor: scorer })).version;
    if (withOtAndChecks) {
      v = (await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "shot", side: "away", playerId: st.away.starters[1], points: 3, secondsLeft: 380, assistPlayerId: null } }, { actor: scorer })).version;
    }
    for (let q = 1; q <= 3; q++) {
      v = (await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "period", transition: "endPeriod" } }, { actor: scorer })).version;
      v = (await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "period", transition: "startNextPeriod" } }, { actor: scorer })).version;
    }
    v = (await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "period", transition: "endPeriod" } }, { actor: scorer })).version;

    if (withOtAndChecks) {
      // Cannot finalize while tied after Q4.
      await api(`basketball/matches/${fid}/finalize`, { version: v }, { status: 409, actor: scorer });
      // Play OT 1 -> home wins 5-3.
      v = (await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "period", transition: "startNextPeriod" } }, { actor: scorer })).version;
      v = (await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "shot", side: "home", playerId: st.home.starters[1], points: 2, secondsLeft: 90, assistPlayerId: null } }, { actor: scorer })).version;
      v = (await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "period", transition: "endPeriod" } }, { actor: scorer })).version;
      // Cannot shoot after readyToFinalize.
      await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "shot", side: "home", playerId: st.home.starters[1], points: 2, secondsLeft: 10, assistPlayerId: null } }, { status: 409, actor: scorer });
    }

    const finRes = await api(`basketball/matches/${fid}/finalize`, { version: v }, { actor: scorer });
    assert.equal(finRes.simulated, false);
    if (withOtAndChecks) {
      assert.match(finRes.outcome, /5-3 \(1 OT\)/);
    } else {
      assert.match(finRes.outcome, /3-0/);
    }
    return finRes;
  };

  await playMatch(semi, true);
    const route="basketball/matches/"+semi;
    const page=await api(route+"/history",null,{method:"GET",actor:org});
    const play=page.rows.find(e=>e.action?.kind==="shot"&&!e.voided);
    const correction={voidSeqs:[],appendActions:[],replacements:[{targetSeq:play.seq,action:{...play.action,points:3}}]};
    const draft={version:page.version,resultRevision:1,reason:"Review official record",correction};
    await api(route+"/correctionPreview",draft,{actor:scorer,status:403});
    const preview=await api(route+"/correctionPreview",draft,{actor:org});
    const committed=await api(route+"/correct",{...draft,confirmation:preview.confirmation},{actor:org});
    assert.equal(committed.resultRevision,2);
    assert.equal(committed.winnerName,preview.winnerName);
    await api(route+"/history?version="+page.version,null,{actor:org,method:"GET",status:409});

  const done = await playMatch(fin, false);
  assert.equal(done.competitionStatus, "completed");
  assert.deepEqual(await inspectCompetition("basketball", cup.id), []);
});
