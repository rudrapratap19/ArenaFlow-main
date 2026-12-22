import { test, after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { db, auth } from "../../tools/admin/review.mjs";
import { createMetrics, snapshotMetrics } from "../src/core/metrics.ts";
import {
  createEmulatorEnv,
  inspectCompetition,
  localServer,
} from "../src/local/server.mjs";

// O2 + 6E: 20-over T20 read/write/payload budget benchmark (240+ balls + metrics + oversized guard).
let currentMetrics;
const baseEnv = createEmulatorEnv({ testScoring: false });
const measuredEnv = {
  ...baseEnv,
  get metrics() {
    return currentMetrics;
  },
};
const server = localServer(measuredEnv).listen(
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
  return data;
}

test("O2: 20-over T20 match (240+ balls + void replay) keeps publicFixtures under 4 KB", async () => {
  const org = await createAccount("organizer");
  const scorer = await createAccount("participant");
  const startMs = Date.now() + 86400000;
  const created = await api(
    "cricket/tournaments",
    {
      name: "T20 Budget Cup",
      venue: "Stadium",
      capacity: 4,
      timeZone: "Asia/Kolkata",
      config: { side: 11, overs: 20, bowlerOvers: 4, tieBreak: "Super Over" },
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
  for (const name of ["Lions", "Tigers", "Eagles", "Wolves"]) {
    const rid = crypto.randomUUID();
    const tid = crypto.randomUUID();
    const owner = crypto.randomUUID();
    ids.push(rid);
    const players = Array.from({ length: 11 }, (_, j) => ({
      playerId: crypto.randomUUID(),
      displayName: `${name} P${j + 1}`,
      jerseyNumber: j + 1,
      role: j === 0 ? "Wicketkeeper" : j < 6 ? "Batter" : "Bowler",
    }));
    const selection = {
      starters: players.map((p) => p.playerId),
      bench: [],
      captain: players[0].playerId,
      keeper: players[0].playerId,
      bowlers: players.slice(6).map((p) => p.playerId),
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
      sourceRosterVersion: 11,
      rulesVersion: 1,
      selectedCount: 11,
      revision: 1,
    });
    batch.set(db.doc(`sports/cricket/registrations/${rid}/versions/1`), {
      registrationId: rid,
      sport: "cricket",
      schemaVersion: 2,
      rosterVersion: 1,
      sourceRosterVersion: 11,
      rulesVersion: 1,
      players,
      selection,
    });
    batch.set(eventRef.collection("entries").doc(rid), {
      sport: "cricket",
      schemaVersion: 2,
      teamName: name,
      selectedCount: 11,
      status: "confirmed",
      locked: false,
    });
    batch.set(eventRef.collection("owners").doc(owner), { registrationId: rid });
    batch.set(eventRef.collection("teams").doc(tid), { registrationId: rid });
  }
  batch.update(eventRef, { confirmedCount: 4 });
  batch.update(db.doc(`publicEvents/cricket_${created.id}`), { confirmedCount: 4 });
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
  const fid = manifest.fixtureIds[0];
  const m = (await db.doc(`sports/cricket/matches/${fid}`).get()).data();
  await api(`cricket/matches/${fid}/schedule`, { version: m.version, bracketVersion: 1, startsAt: startMs, endsAt: startMs + 14400000, playingArea: "Stadium" }, { method: "PUT", actor: org });
  const a = await api(`cricket/matches/${fid}/scorer`, { version: m.version + 1, scorerUid: scorer.uid, action: "assign" }, { method: "PUT", actor: org });
  const s = await api(`cricket/matches/${fid}/start`, { version: a.version }, { actor: scorer });
  currentMetrics = createMetrics();
  const st = await api(`cricket/matches/${fid}/scoringState`, undefined, { method: "GET", actor: scorer });
  const stateMetrics = snapshotMetrics(currentMetrics);
  currentMetrics = undefined;
  const h = st.home.starters;
  const w = st.away.starters;
  const hBowlers = h.slice(6);
  const wBowlers = w.slice(6);
  let v = s.version;

  // Play full 20-over 1st innings (120 legal balls + 2 extras + 1 mid-match void).
  v = (await api(`cricket/matches/${fid}/events`, { version: v, action: { kind: "startMatch", tossWinnerSide: "home", decision: "bat", strikerId: h[0], nonStrikerId: h[1], bowlerId: wBowlers[0] } }, { actor: scorer })).version;
  for (let ov = 0; ov < 20; ov++) {
    if (ov > 0) {
      v = (await api(`cricket/matches/${fid}/events`, { version: v, action: { kind: "selectBowler", bowlerId: wBowlers[ov % 5] } }, { actor: scorer })).version;
    }
    for (let b = 0; b < 6; b++) {
      const runs = b === 0 ? 1 : b === 3 ? 2 : 0;
      const measureOne = ov === 5 && b === 1;
      if (measureOne) currentMetrics = createMetrics();
      const res = await api(`cricket/matches/${fid}/events`, { version: v, action: { kind: "delivery", extra: "none", runs, wicket: null } }, { actor: scorer });
      if (measureOne) {
        globalThis.__deliveryMetrics = snapshotMetrics(currentMetrics);
        currentMetrics = undefined;
      }
      v = res.version;
      if (ov === 10 && b === 2) {
        v = (await api(`cricket/matches/${fid}/events/${res.seq}/void`, { version: v, reason: "Replay test" }, { actor: scorer })).version;
        v = (await api(`cricket/matches/${fid}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 0, wicket: null } }, { actor: scorer })).version;
      }
    }
  }
  // Innings 2: 20 overs chasing -> 120 legal balls (total 240+ balls across match!).
  v = (await api(`cricket/matches/${fid}/events`, { version: v, action: { kind: "startInnings2", strikerId: w[0], nonStrikerId: w[1], bowlerId: hBowlers[0] } }, { actor: scorer })).version;
  for (let ov = 0; ov < 20; ov++) {
    if (ov > 0) {
      v = (await api(`cricket/matches/${fid}/events`, { version: v, action: { kind: "selectBowler", bowlerId: hBowlers[ov % 5] } }, { actor: scorer })).version;
    }
    for (let b = 0; b < 6; b++) {
      v = (await api(`cricket/matches/${fid}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: b === 0 ? 1 : 0, wicket: null } }, { actor: scorer })).version;
    }
  }
  // Paginated GET /history check across 2 pages (zero gaps/duplicates) + exact lookup assertion.
  const ht0 = Date.now();
  currentMetrics = createMetrics();
  const hPage1 = await api(`cricket/matches/${fid}/history?limit=20&version=${v}`, undefined, { method: "GET", actor: scorer });
  const historyMetrics = snapshotMetrics(currentMetrics);
  currentMetrics = undefined;
  assert.equal(historyMetrics.requestedDocs, 46, `Expected 46 lookups (6 + 2*20) for history?limit=20, got ${historyMetrics.requestedDocs}`);
  const hPage2 = await api(`cricket/matches/${fid}/history?limit=20&beforeSeq=${hPage1.nextBeforeSeq}&version=${v}`, undefined, { method: "GET", actor: scorer });
  const historyPageMs = Date.now() - ht0;
  assert.equal(hPage1.rows.length, 20);
  assert.equal(hPage2.rows.length, 20);
  const seenSeqs = new Set([...hPage1.rows, ...hPage2.rows].map((r) => r.seq));
  assert.equal(seenSeqs.size, 40);
  assert.equal(hPage1.rows.at(-1).seq - 1, hPage2.rows[0].seq);

  // Early-ball amendment after 240+ balls (ball 2: over 0.1, flipping runs 1 -> 0).
  const at0 = Date.now();
  currentMetrics = createMetrics();
  const amendRes = await api(
    `cricket/matches/${fid}/events/2/amend`,
    {
      version: v,
      reason: "Overthrow ruled out",
      action: { kind: "delivery", extra: "none", runs: 0, wicket: null },
    },
    { actor: scorer },
  );
  const amendMetrics = snapshotMetrics(currentMetrics);
  currentMetrics = undefined;
  const amendMs = Date.now() - at0;
  assert.equal(amendRes.version, v + 1, `Expected early amend commit: ${JSON.stringify(amendRes)}`);
  v = amendRes.version;

  // Middle-ball amendment (~seq 140) check.
  const midSeq = 140;
  const mt0 = Date.now();
  let midAmendStatus = "skipped";
  await api(
    `cricket/matches/${fid}/events/${midSeq}/amend`,
    {
      version: v,
      reason: "Mid-match scorer check",
      action: { kind: "delivery", extra: "none", runs: 0, wicket: null },
    },
    { status: 0, actor: scorer },
  ).then((r) => {
    if (r.version === v + 1) {
      v = r.version;
      midAmendStatus = "committed";
    } else {
      midAmendStatus = r.error ?? "rejected";
    }
  });
  const midAmendMs = Date.now() - mt0;

  const t0 = Date.now();
  const fin = await api(`cricket/matches/${fid}/finalize`, { version: v }, { actor: scorer });
  const finalizeMs = Date.now() - t0;
  assert.equal(fin.simulated, false);
  v = fin.version;

  // Real oversized POST /correct (>100 targets) on an unlocked finalized semifinal MUST reject cleanly without mutating version or publicFixtures.
  const pubBefore = (await db.doc(`sports/cricket/publicFixtures/${fid}`).get()).data();
  const overRes = await api(
    `cricket/matches/${fid}/correct`,
    {
      version: v,
      resultRevision: 1,
      reason: "Deliberately oversized correction test",
      correction: {
        voidSeqs: Array.from({ length: 101 }, (_, i) => i + 1),
        appendActions: [],
      },
    },
    { status: 409, actor: org },
  );
  assert.equal(overRes.error, "invalid_correction");
  const pubAfter = (await db.doc(`sports/cricket/publicFixtures/${fid}`).get()).data();
  assert.equal(pubAfter.version, pubBefore.version);
  assert.equal(pubAfter.resultRevision, pubBefore.resultRevision);

  const pubSnap = (await db.doc(`sports/cricket/publicFixtures/${fid}`).get()).data();
  const matchSnap = (await db.doc(`sports/cricket/matches/${fid}`).get()).data();
  const pubBytes = Buffer.byteLength(JSON.stringify(pubSnap), "utf8");
  const matchBytes = Buffer.byteLength(JSON.stringify(matchSnap), "utf8");
  console.log(`T20 budget: eventSeq=${matchSnap.eventSeq} pubBytes=${pubBytes} matchBytes=${matchBytes} stateLookups=${stateMetrics.requestedDocs} deliveryLookups=${globalThis.__deliveryMetrics?.requestedDocs} deliveryWrites=${globalThis.__deliveryMetrics?.committedWrites} deliveryCommitBytes=${globalThis.__deliveryMetrics?.commitBytes} historyLookups=${historyMetrics.requestedDocs} historyPageMs=${historyPageMs} amendLookups=${amendMetrics.requestedDocs} amendWrites=${amendMetrics.committedWrites} amendCommitBytes=${amendMetrics.commitBytes} amendStatus=committed amendMs=${amendMs} midAmendStatus=${midAmendStatus} midAmendMs=${midAmendMs} finalizeReplayMs=${finalizeMs}`);
  assert.ok(pubBytes < 4096, `publicFixtures exceeded 4 KB: ${pubBytes}`);
  assert.deepEqual(await inspectCompetition("cricket", created.id), []);
});
