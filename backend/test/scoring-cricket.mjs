import { test, after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { db, auth } from "../../tools/admin/review.mjs";
import {
  createEmulatorEnv,
  inspectCompetition,
  localServer,
} from "../src/local/server.mjs";

// TEST_SCORING intentionally OFF — proves real Cricket event-sourced lifecycle!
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
    approvedSports: role === "organizer" ? ["cricket"] : [],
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

async function seedCricket3(org, scorer) {
  const startMs = Date.now() + 86400000;
  const created = await api(
    "cricket/tournaments",
    {
      name: "Live Cricket Cup",
      venue: "Main Oval",
      capacity: 3,
      timeZone: "Asia/Kolkata",
      config: { side: 6, overs: 5, bowlerOvers: 2, tieBreak: "Super Over" },
      registrationDeadline: Date.now() + 3600000,
      startsAt: startMs,
    },
    { actor: org },
  );
  const path = `cricket/tournaments/${created.id}`;
  await api(`${path}/publish`, { revision: 1 }, { actor: org });
  await api(`${path}/open`, { revision: 2 }, { actor: org });
  const eventRef = db.doc(`sports/${path}`);
  const batch = db.batch();
  const ids = [];
  for (const name of ["Kings", "Titans", "Royals"]) {
    const rid = crypto.randomUUID();
    const tid = crypto.randomUUID();
    const owner = crypto.randomUUID();
    ids.push(rid);
    const players = [
      { playerId: crypto.randomUUID(), displayName: `${name} K`, jerseyNumber: 1, role: "Wicketkeeper" },
      { playerId: crypto.randomUUID(), displayName: `${name} B2`, jerseyNumber: 2, role: "Batter" },
      { playerId: crypto.randomUUID(), displayName: `${name} B3`, jerseyNumber: 3, role: "Batter" },
      { playerId: crypto.randomUUID(), displayName: `${name} P4`, jerseyNumber: 4, role: "Bowler" },
      { playerId: crypto.randomUUID(), displayName: `${name} P5`, jerseyNumber: 5, role: "Bowler" },
      { playerId: crypto.randomUUID(), displayName: `${name} P6`, jerseyNumber: 6, role: "All-rounder" },
    ];
    const selection = {
      starters: players.map((p) => p.playerId),
      bench: [],
      captain: players[0].playerId,
      keeper: players[0].playerId,
      bowlers: [players[3].playerId, players[4].playerId, players[5].playerId],
    };
    batch.set(db.doc(`sports/cricket/registrations/${rid}`), {
      registrationId: rid,
      tournamentId: created.id,
      teamId: tid,
      teamName: name,
      ownerUid: owner,
      sport: "cricket",
      schemaVersion: 2,
      status: "confirmed",
      locked: false,
      rosterVersion: 1,
      sourceRosterVersion: 6,
      rulesVersion: 1,
      selectedCount: 6,
      revision: 1,
    });
    batch.set(db.doc(`sports/cricket/registrations/${rid}/versions/1`), {
      registrationId: rid,
      sport: "cricket",
      schemaVersion: 2,
      rosterVersion: 1,
      sourceRosterVersion: 6,
      rulesVersion: 1,
      players,
      selection,
    });
    batch.set(eventRef.collection("entries").doc(rid), {
      sport: "cricket",
      schemaVersion: 2,
      teamName: name,
      selectedCount: 6,
      status: "confirmed",
      locked: false,
    });
    batch.set(eventRef.collection("owners").doc(owner), { registrationId: rid });
    batch.set(eventRef.collection("teams").doc(tid), { registrationId: rid });
  }
  batch.update(eventRef, { confirmedCount: 3 });
  batch.update(db.doc(`publicEvents/cricket_${created.id}`), { confirmedCount: 3 });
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
    const m = (await db.doc(`sports/cricket/matches/${fid}`).get()).data();
    await api(
      `cricket/matches/${fid}/schedule`,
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
  return { id: created.id, fixtureIds: manifest.fixtureIds };
}

test("full real cricket lifecycle (no TEST_SCORING) with race, amend, void, free hit, retired hurt, Super Over", async () => {
  const org = await createAccount("organizer");
  const scorer = await createAccount("participant");
  const intruder = await createAccount("participant");
  const cup = await seedCricket3(org, scorer);
  const [semi, fin] = cup.fixtureIds;

  // Match 1 (Semifinal): tie -> Super Over win with race, amend, free hit, retired hurt.
  {
    const doc = (await db.doc(`sports/cricket/matches/${semi}`).get()).data();
    const a = await api(`cricket/matches/${semi}/scorer`, { version: doc.version, scorerUid: scorer.uid, action: "assign" }, { method: "PUT", actor: org });
    const s = await api(`cricket/matches/${semi}/start`, { version: a.version }, { actor: scorer });
    await api(`cricket/matches/${semi}/scoringState`, undefined, { method: "GET", status: 403, actor: intruder });
    const st = await api(`cricket/matches/${semi}/scoringState`, undefined, { method: "GET", actor: scorer });
    const h = st.home.starters;
    const w = st.away.starters;
    let v = s.version;

    v = (await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "startMatch", tossWinnerSide: "home", decision: "bat", strikerId: h[0], nonStrikerId: h[1], bowlerId: w[3] } }, { actor: scorer })).version;
    // Competing scorer race -> [200, 409].
    const race = await Promise.all([
      api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 1, wicket: null } }, { status: 0, actor: scorer }),
      api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 4, wicket: null } }, { status: 0, actor: scorer }),
    ]);
    assert.deepEqual(race.map((r) => r.http).sort(), [200, 409]);
    const won = race.find((r) => r.http === 200);
    v = won.version;
    // D6: Amend raced ball in-place to 6 runs!
    const amended = await api(`cricket/matches/${semi}/events/${won.seq}/amend`, { version: v, reason: "Cleared rope", action: { kind: "delivery", extra: "none", runs: 6, wicket: null } }, { actor: scorer });
    v = amended.version;
    // D1: No-ball triggers Free Hit; bowled rejected!
    v = (await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "delivery", extra: "noBall", runs: 0, wicket: null } }, { actor: scorer })).version;
    await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "bowled", outPlayerId: h[0], crossed: false, nextBatterId: h[2] } } }, { status: 422, actor: scorer });
    // Void the no-ball -> score back to 6/0!
    const nbSeq = amended.seq;
    v = (await api(`cricket/matches/${semi}/events/${nbSeq + 1}/void`, { version: v, reason: "Fair delivery" }, { actor: scorer })).version;
    // Finish home innings all-out at 6/5.
    v = (await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "bowled", outPlayerId: h[0], crossed: false, nextBatterId: h[2] } } }, { actor: scorer })).version;
    v = (await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "bowled", outPlayerId: h[2], crossed: false, nextBatterId: h[3] } } }, { actor: scorer })).version;
    v = (await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "bowled", outPlayerId: h[3], crossed: false, nextBatterId: h[4] } } }, { actor: scorer })).version;
    v = (await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "bowled", outPlayerId: h[4], crossed: false, nextBatterId: h[5] } } }, { actor: scorer })).version;
    v = (await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "bowled", outPlayerId: h[5], crossed: false, nextBatterId: null } } }, { actor: scorer })).version;
    // Innings 2: away ties at 6/5!
    v = (await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "startInnings2", strikerId: w[0], nonStrikerId: w[1], bowlerId: h[3] } }, { actor: scorer })).version;
    v = (await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 6, wicket: null } }, { actor: scorer })).version;
    v = (await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "caught", outPlayerId: w[0], crossed: false, nextBatterId: w[2] } } }, { actor: scorer })).version;
    v = (await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "caught", outPlayerId: w[2], crossed: false, nextBatterId: w[3] } } }, { actor: scorer })).version;
    v = (await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "caught", outPlayerId: w[3], crossed: false, nextBatterId: w[4] } } }, { actor: scorer })).version;
    v = (await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "caught", outPlayerId: w[4], crossed: false, nextBatterId: w[5] } } }, { actor: scorer })).version;
    v = (await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "caught", outPlayerId: w[5], crossed: false, nextBatterId: null } } }, { actor: scorer })).version;
    // Cannot finalize while tied!
    await api(`cricket/matches/${semi}/finalize`, { version: v }, { status: 409, actor: scorer });
    // Super Over: away 0/2, home chases 4 on ball 1!
    v = (await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "startSuperOver", firstSide: "away", strikerId: w[0], nonStrikerId: w[1], bowlerId: h[4] } }, { actor: scorer })).version;
    v = (await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "bowled", outPlayerId: w[0], crossed: false, nextBatterId: w[2] } } }, { actor: scorer })).version;
    v = (await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "bowled", outPlayerId: w[2], crossed: false, nextBatterId: null } } }, { actor: scorer })).version;
    v = (await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "startSuperOver", strikerId: h[0], nonStrikerId: h[1], bowlerId: w[4] } }, { actor: scorer })).version;
    v = (await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 4, wicket: null } }, { actor: scorer })).version;
    // Cannot bowl after Super Over clinch!
    await api(`cricket/matches/${semi}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 1, wicket: null } }, { status: 409, actor: scorer });
    const finSemi = await api(`cricket/matches/${semi}/finalize`, { version: v }, { actor: scorer });
    assert.equal(finSemi.simulated, false);
    const route="cricket/matches/"+semi;
    const page=await api(route+"/history",null,{method:"GET",actor:org});
    const play=page.rows.find(e=>e.action?.kind==="delivery"&&!e.voided);
    const correction={voidSeqs:[],appendActions:[],replacements:[{targetSeq:play.seq,action:{...play.action,runs:6}}]};
    const draft={version:page.version,resultRevision:1,reason:"Review official record",correction};
    await api(route+"/correctionPreview",draft,{actor:scorer,status:403});
    const preview=await api(route+"/correctionPreview",draft,{actor:org});
    const committed=await api(route+"/correct",{...draft,confirmation:preview.confirmation},{actor:org});
    assert.equal(committed.resultRevision,2);
    assert.equal(committed.winnerName,preview.winnerName);
    await api(route+"/history?version="+page.version,null,{actor:org,method:"GET",status:409});

    assert.match(finSemi.outcome, /Super Over/);
  }

  // Match 2 (Final): clean win by wickets!
  {
    const doc = (await db.doc(`sports/cricket/matches/${fin}`).get()).data();
    const a = await api(`cricket/matches/${fin}/scorer`, { version: doc.version, scorerUid: scorer.uid, action: "assign" }, { method: "PUT", actor: org });
    const s = await api(`cricket/matches/${fin}/start`, { version: a.version }, { actor: scorer });
    const st = await api(`cricket/matches/${fin}/scoringState`, undefined, { method: "GET", actor: scorer });
    const h = st.home.starters;
    const w = st.away.starters;
    let v = s.version;
    v = (await api(`cricket/matches/${fin}/events`, { version: v, action: { kind: "startMatch", tossWinnerSide: "home", decision: "bat", strikerId: h[0], nonStrikerId: h[1], bowlerId: w[3] } }, { actor: scorer })).version;
    v = (await api(`cricket/matches/${fin}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 4, wicket: null } }, { actor: scorer })).version;
    for (let k = 0; k < 4; k++) {
      v = (await api(`cricket/matches/${fin}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "bowled", outPlayerId: k === 0 ? h[0] : h[k + 1], crossed: false, nextBatterId: h[k + 2] } } }, { actor: scorer })).version;
    }
    v = (await api(`cricket/matches/${fin}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "bowled", outPlayerId: h[5], crossed: false, nextBatterId: null } } }, { actor: scorer })).version;
    v = (await api(`cricket/matches/${fin}/events`, { version: v, action: { kind: "startInnings2", strikerId: w[0], nonStrikerId: w[1], bowlerId: h[3] } }, { actor: scorer })).version;
    v = (await api(`cricket/matches/${fin}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 6, wicket: null } }, { actor: scorer })).version;
    const done = await api(`cricket/matches/${fin}/finalize`, { version: v }, { actor: scorer });
    assert.equal(done.competitionStatus, "completed");
    assert.match(done.outcome, /5 wickets/);
  }

  assert.deepEqual(await inspectCompetition("cricket", cup.id), []);
});
