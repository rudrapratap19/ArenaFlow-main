import { test, after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { db, auth } from "../../tools/admin/review.mjs";
import {
  createEmulatorEnv,
  inspectCompetition,
  localServer,
} from "../src/local/server.mjs";

// TEST_SCORING intentionally OFF — proves real Volleyball event-sourced lifecycle!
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
    approvedSports: role === "organizer" ? ["volleyball"] : [],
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

async function seedVolleyball3(org, scorer) {
  const startMs = Date.now() + 86400000;
  const created = await api(
    "volleyball/tournaments",
    {
      name: "Live Volleyball Cup",
      venue: "Indoor Court",
      capacity: 3,
      timeZone: "Asia/Kolkata",
      config: { side: 6, bestOf: 3, setTarget: 21, decider: 11, margin: 2 },
      registrationDeadline: Date.now() + 3600000,
      startsAt: startMs,
    },
    { actor: org },
  );
  const path = `volleyball/tournaments/${created.id}`;
  await api(`${path}/publish`, { revision: 1 }, { actor: org });
  await api(`${path}/open`, { revision: 2 }, { actor: org });
  const eventRef = db.doc(`sports/${path}`);
  const batch = db.batch();
  const ids = [];
  for (const name of ["Spikers", "Setters", "Blockers"]) {
    const rid = crypto.randomUUID();
    const tid = crypto.randomUUID();
    const owner = crypto.randomUUID();
    ids.push(rid);
    const players = [
      ...Array.from({ length: 7 }, (_, j) => ({
        playerId: crypto.randomUUID(),
        displayName: `${name} P${j + 1}`,
        jerseyNumber: j + 1,
        role: j === 0 ? "Setter" : "Outside hitter",
      })),
      {
        playerId: crypto.randomUUID(),
        displayName: `${name} Libero`,
        jerseyNumber: 99,
        role: "Libero",
      },
    ];
    const selection = {
      starters: players.slice(0, 6).map((p) => p.playerId),
      bench: [players[6].playerId, players[7].playerId],
      libero: players[7].playerId,
    };
    batch.set(db.doc(`sports/volleyball/registrations/${rid}`), {
      registrationId: rid,
      tournamentId: created.id,
      teamId: tid,
      teamName: name,
      ownerUid: owner,
      sport: "volleyball",
      schemaVersion: 2,
      status: "confirmed",
      locked: false,
      rosterVersion: 1,
      sourceRosterVersion: 8,
      rulesVersion: 1,
      selectedCount: 8,
      revision: 1,
    });
    batch.set(db.doc(`sports/volleyball/registrations/${rid}/versions/1`), {
      registrationId: rid,
      sport: "volleyball",
      schemaVersion: 2,
      rosterVersion: 1,
      sourceRosterVersion: 8,
      rulesVersion: 1,
      players,
      selection,
    });
    batch.set(eventRef.collection("entries").doc(rid), {
      sport: "volleyball",
      schemaVersion: 2,
      teamName: name,
      selectedCount: 8,
      status: "confirmed",
      locked: false,
    });
    batch.set(eventRef.collection("owners").doc(owner), { registrationId: rid });
    batch.set(eventRef.collection("teams").doc(tid), { registrationId: rid });
  }
  batch.update(eventRef, { confirmedCount: 3 });
  batch.update(db.doc(`publicEvents/volleyball_${created.id}`), { confirmedCount: 3 });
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
    const m = (await db.doc(`sports/volleyball/matches/${fid}`).get()).data();
    await api(
      `volleyball/matches/${fid}/schedule`,
      {
        version: m.version,
        bracketVersion: 1,
        startsAt: startMs + i * 3600000,
        endsAt: startMs + (i + 1) * 3600000,
        playingArea: "Court 1",
      },
      { method: "PUT", actor: org },
    );
  }
  return { id: created.id, fixtureIds: manifest.fixtureIds };
}

test("full real volleyball lifecycle (no TEST_SCORING) with race, side-out, timeout, sub, void and decider", async () => {
  const org = await createAccount("organizer");
  const scorer = await createAccount("participant");
  const intruder = await createAccount("participant");
  const cup = await seedVolleyball3(org, scorer);
  const [semi, fin] = cup.fixtureIds;

  const playMatch = async (fid, withChecks = false) => {
    const doc = (await db.doc(`sports/volleyball/matches/${fid}`).get()).data();
    const a = await api(`volleyball/matches/${fid}/scorer`, { version: doc.version, scorerUid: scorer.uid, action: "assign" }, { method: "PUT", actor: org });
    const s = await api(`volleyball/matches/${fid}/start`, { version: a.version }, { actor: scorer });
    if (withChecks) {
      await api(`volleyball/matches/${fid}/scoringState`, undefined, { method: "GET", status: 403, actor: intruder });
    }
    const st = await api(`volleyball/matches/${fid}/scoringState`, undefined, { method: "GET", actor: scorer });
    let v = s.version;
    v = (await api(`volleyball/matches/${fid}/events`, { version: v, action: { kind: "startMatchServe", firstServingSide: "home" } }, { actor: scorer })).version;

    if (withChecks) {
      // Competing scorer race on identical version -> [200, 409].
      const race = await Promise.all([
        api(`volleyball/matches/${fid}/events`, { version: v, action: { kind: "rally", winnerSide: "home", rallyType: "ace", playerId: st.home.starters[0] } }, { status: 0, actor: scorer }),
        api(`volleyball/matches/${fid}/events`, { version: v, action: { kind: "rally", winnerSide: "away", rallyType: "point", playerId: null } }, { status: 0, actor: scorer }),
      ]);
      assert.deepEqual(race.map((r) => r.http).sort(), [200, 409]);
      const won = race.find((r) => r.http === 200);
      v = won.version;
      // Void the first rally, then record a timeout and a sub.
      v = (await api(`volleyball/matches/${fid}/events/${won.seq}/void`, { version: v, reason: "Replay rally" }, { actor: scorer })).version;
      const timeout = () => api("volleyball/matches/"+fid+"/events",{version:v,action:{kind:"timeout",side:"home"}},{actor:scorer});
      const first=await timeout(); v=first.version;
      const second=await timeout(); v=second.version;
      v=(await api("volleyball/matches/"+fid+"/events/"+first.seq+"/void",{version:v,reason:"Duplicate timeout"},{actor:scorer})).version;
      const history=await api("volleyball/matches/"+fid+"/history",null,{method:"GET",actor:scorer});
      assert.match(history.rows.find(row=>row.seq===second.seq).label,/1 left/);
      v = (await api(`volleyball/matches/${fid}/events`, { version: v, action: { kind: "substitution", side: "home", outPlayerId: st.home.starters[0], inPlayerId: st.home.bench[0] } }, { actor: scorer })).version;
    }

    // Set 1: home wins 21-0.
    for (let i = 0; i < 21; i++) {
      v = (await api(`volleyball/matches/${fid}/events`, { version: v, action: { kind: "rally", winnerSide: "home", rallyType: "point", playerId: null } }, { actor: scorer })).version;
    }
    // Set 2: away wins 21-0.
    v = (await api(`volleyball/matches/${fid}/events`, { version: v, action: { kind: "startNextSet", firstServingSide: "away" } }, { actor: scorer })).version;
    for (let i = 0; i < 21; i++) {
      v = (await api(`volleyball/matches/${fid}/events`, { version: v, action: { kind: "rally", winnerSide: "away", rallyType: "point", playerId: null } }, { actor: scorer })).version;
    }
    // Set 3 (decider target 11): home wins 11-0.
    v = (await api(`volleyball/matches/${fid}/events`, { version: v, action: { kind: "startNextSet", firstServingSide: "home" } }, { actor: scorer })).version;
    for (let i = 0; i < 11; i++) {
      v = (await api(`volleyball/matches/${fid}/events`, { version: v, action: { kind: "rally", winnerSide: "home", rallyType: "point", playerId: null } }, { actor: scorer })).version;
    }
    if (withChecks) {
      // Clinch stops further rallies!
      await api(`volleyball/matches/${fid}/events`, { version: v, action: { kind: "rally", winnerSide: "home", rallyType: "point", playerId: null } }, { status: 409, actor: scorer });
    }
    const finRes = await api(`volleyball/matches/${fid}/finalize`, { version: v }, { actor: scorer });
    assert.equal(finRes.simulated, false);
    assert.match(finRes.outcome, /2-1 in sets \(21-0, 0-21, 11-0\)/);
    return finRes;
  };

  await playMatch(semi, true);
    const route="volleyball/matches/"+semi;
    const page=await api(route+"/history",null,{method:"GET",actor:org});
    const play=page.rows.find(e=>e.action?.kind==="rally"&&!e.voided);
    const correction={voidSeqs:[],appendActions:[],replacements:[{targetSeq:play.seq,action:{...play.action,rallyType:"kill"}}]};
    const draft={version:page.version,resultRevision:1,reason:"Review official record",correction};
    await api(route+"/correctionPreview",draft,{actor:scorer,status:403});
    const preview=await api(route+"/correctionPreview",draft,{actor:org});
    const committed=await api(route+"/correct",{...draft,confirmation:preview.confirmation},{actor:org});
    assert.equal(committed.resultRevision,2);
    assert.equal(committed.winnerName,preview.winnerName);
    await api(route+"/history?version="+page.version,null,{actor:org,method:"GET",status:409});

  const done = await playMatch(fin, false);
  assert.equal(done.competitionStatus, "completed");
  assert.deepEqual(await inspectCompetition("volleyball", cup.id), []);
});
