import { test, after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { db, auth } from "../../tools/admin/review.mjs";
import { createMetrics, snapshotMetrics } from "../src/core/metrics.ts";
import { expireEvent } from "../src/jobs/expireTournament.ts";
import { createEmulatorEnv, localServer } from "../src/local/server.mjs";

// Stage 6E/6F closure cost benchmark: measures exact Firestore lookups, writes, and bytes
// for closing N = 0, 1, 2, 3, 8, and 16 confirmed entrants.
const server = localServer(createEmulatorEnv({ testScoring: false })).listen(
  0,
  "127.0.0.1",
);
await once(server, "listening");
after(async () => {
  server.close();
  await db.terminate();
});

async function createOrg(sport = "football") {
  const email = crypto.randomUUID() + "@example.org";
  const password = crypto.randomUUID();
  const { uid } = await auth.createUser({ email, password, emailVerified: true });
  await db.doc("users/" + uid).set({
    displayName: "Org",
    role: "organizer",
    approvedSports: [sport],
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

async function api(path, body, actor) {
  const r = await fetch(`http://127.0.0.1:${server.address().port}/sports/${path}`, {
    method: "POST",
    headers: {
      authorization: "Bearer " + actor.token,
      "idempotency-key": crypto.randomUUID(),
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  assert.equal(r.status, 200, `${path}: ${JSON.stringify(data)}`);
  return data;
}

test("6E/6F closure budgets match 3+5N lookups and 4+2N writes for N=0,1,2,3,8,16", async () => {
  const org = await createOrg("football");
  const results = [];
  for (const n of [0, 1, 2, 3, 8, 16]) {
    const startMs = Date.now() + 86400000;
    const deadlineMs = Date.now() + 3600000;
    const created = await api(
      "football/tournaments",
      {
        name: `Closure ${n}`,
        venue: "Pitch",
        capacity: Math.max(2, n),
        timeZone: "Asia/Kolkata",
        config: { side: 5, squad: 12, halfMinutes: 15, tieBreak: "Extra time then penalties" },
        registrationDeadline: deadlineMs,
        startsAt: startMs,
      },
      org,
    );
    const path = `football/tournaments/${created.id}`;
    await api(`${path}/publish`, { revision: 1 }, org);
    await api(`${path}/open`, { revision: 2 }, org);
    const eventRef = db.doc(`sports/${path}`);
    if (n > 0) {
      const batch = db.batch();
      const ids = [];
      for (let i = 0; i < n; i++) {
        const rid = crypto.randomUUID();
        const tid = crypto.randomUUID();
        const owner = crypto.randomUUID();
        ids.push(rid);
        const players = Array.from({ length: 5 }, (_, j) => ({
          playerId: crypto.randomUUID(),
          displayName: `P${i}_${j}`,
          jerseyNumber: j + 1,
          role: j === 0 ? "Goalkeeper" : "Forward",
        }));
        const selection = { starters: players.map((p) => p.playerId), bench: [] };
        batch.set(db.doc(`sports/football/registrations/${rid}`), {
          registrationId: rid,
          tournamentId: created.id,
          teamId: tid,
          teamName: `Team ${i + 1}`,
          ownerUid: owner,
          sport: "football",
          schemaVersion: 2,
          status: "confirmed",
          locked: false,
          rosterVersion: 1,
          sourceRosterVersion: 5,
          rulesVersion: 1,
          selectedCount: 5,
          revision: 1,
        });
        batch.set(db.doc(`sports/football/registrations/${rid}/versions/1`), {
          registrationId: rid,
          sport: "football",
          schemaVersion: 2,
          rosterVersion: 1,
          sourceRosterVersion: 5,
          rulesVersion: 1,
          players,
          selection,
        });
        batch.set(eventRef.collection("entries").doc(rid), {
          sport: "football",
          schemaVersion: 2,
          teamName: `Team ${i + 1}`,
          selectedCount: 5,
          status: "confirmed",
          locked: false,
        });
        batch.set(eventRef.collection("owners").doc(owner), { registrationId: rid });
        batch.set(eventRef.collection("teams").doc(tid), { registrationId: rid });
      }
      batch.update(eventRef, { confirmedCount: n });
      batch.update(db.doc(`publicEvents/football_${created.id}`), { confirmedCount: n });
      batch.set(eventRef.collection("private").doc("registrationState"), {
        registrationIds: ids,
        revision: 3,
      });
      await batch.commit();
    }
    // Move deadline past server clock using shared clock injection.
    const metrics = createMetrics();
    const env = { ...createEmulatorEnv({ testScoring: false }), metrics };
    const outcome = await expireEvent(env, "football", created.id, {
      clock: () => new Date(deadlineMs + 1000),
    });
    assert.equal(outcome.status, "closed");
    const snap = snapshotMetrics(metrics);
    results.push({ n, ...snap });
    // Expected closure writes: tournament + listing + drawInput + audit + 2*N (reg+entry).
    // At n=0, registrationState is missing (1 missing doc) so requestedDocs = 3.
    const expectedWrites = 4 + 2 * n;
    assert.equal(snap.committedWrites, expectedWrites, `N=${n} writes`);
    assert.equal(snap.requestedDocs, 3 + 5 * n, `N=${n} lookups`);
  }
  console.log("CLOSURE_BUDGETS:", JSON.stringify(results));
});

test("6F: expiry closure matches 3+5N lookups and 4+2N writes across cricket, basketball, and volleyball", async () => {
  const sportConfigs = [
    {
      sport: "cricket",
      config: { side: 6, overs: 5, bowlerOvers: 2, tieBreak: "Super Over" },
      makeRoster: () => {
        const players = [
          { playerId: crypto.randomUUID(), displayName: "Keeper", jerseyNumber: 1, role: "Wicketkeeper" },
          { playerId: crypto.randomUUID(), displayName: "Bat2", jerseyNumber: 2, role: "Batter" },
          { playerId: crypto.randomUUID(), displayName: "Bat3", jerseyNumber: 3, role: "Batter" },
          { playerId: crypto.randomUUID(), displayName: "Bowl4", jerseyNumber: 4, role: "Bowler" },
          { playerId: crypto.randomUUID(), displayName: "Bowl5", jerseyNumber: 5, role: "Bowler" },
          { playerId: crypto.randomUUID(), displayName: "AR6", jerseyNumber: 6, role: "All-rounder" },
        ];
        return {
          players,
          selection: {
            starters: players.map((p) => p.playerId),
            bench: [],
            captain: players[0].playerId,
            keeper: players[0].playerId,
            bowlers: [players[3].playerId, players[4].playerId, players[5].playerId],
          },
        };
      },
    },
    {
      sport: "basketball",
      config: { side: 5, quarterMinutes: 10, overtimeMinutes: 5, foulLimit: 5, timeouts: 3 },
      makeRoster: () => {
        const players = Array.from({ length: 5 }, (_, j) => ({
          playerId: crypto.randomUUID(),
          displayName: `B${j + 1}`,
          jerseyNumber: j + 1,
          role: j < 2 ? "Guard" : "Forward",
        }));
        return { players, selection: { starters: players.map((p) => p.playerId), bench: [] } };
      },
    },
    {
      sport: "volleyball",
      config: { side: 6, bestOf: 3, setTarget: 25, decider: 15, margin: 2 },
      makeRoster: () => {
        const players = [
          ...Array.from({ length: 6 }, (_, j) => ({
            playerId: crypto.randomUUID(),
            displayName: `V${j + 1}`,
            jerseyNumber: j + 1,
            role: j === 0 ? "Setter" : "Outside hitter",
          })),
          { playerId: crypto.randomUUID(), displayName: "Lib", jerseyNumber: 99, role: "Libero" },
        ];
        return {
          players,
          selection: {
            starters: players.slice(0, 6).map((p) => p.playerId),
            bench: [players[6].playerId],
            libero: players[6].playerId,
          },
        };
      },
    },
  ];
  for (const sc of sportConfigs) {
    const org = await createOrg(sc.sport);
    for (const n of [0, 1, 2, 3, 8, 16]) {
      const startMs = Date.now() + 86400000;
      const deadlineMs = Date.now() + 3600000;
      const created = await api(
        `${sc.sport}/tournaments`,
        {
          name: `${sc.sport} Expiry ${n}`,
          venue: "Arena",
          capacity: Math.max(2, n),
          timeZone: "Asia/Kolkata",
          config: sc.config,
          registrationDeadline: deadlineMs,
          startsAt: startMs,
        },
        org,
      );
      const path = `${sc.sport}/tournaments/${created.id}`;
      await api(`${path}/publish`, { revision: 1 }, org);
      await api(`${path}/open`, { revision: 2 }, org);
      const eventRef = db.doc(`sports/${path}`);
      if (n > 0) {
        const batch = db.batch();
        const ids = [];
        for (let i = 0; i < n; i++) {
          const rid = crypto.randomUUID();
          const tid = crypto.randomUUID();
          const owner = crypto.randomUUID();
          ids.push(rid);
          const { players, selection } = sc.makeRoster();
          batch.set(db.doc(`sports/${sc.sport}/registrations/${rid}`), {
            registrationId: rid,
            tournamentId: created.id,
            teamId: tid,
            teamName: `T${i + 1}`,
            ownerUid: owner,
            sport: sc.sport,
            schemaVersion: 2,
            status: "confirmed",
            locked: false,
            rosterVersion: 1,
            sourceRosterVersion: players.length,
            rulesVersion: 1,
            selectedCount: players.length,
            revision: 1,
          });
          batch.set(db.doc(`sports/${sc.sport}/registrations/${rid}/versions/1`), {
            registrationId: rid,
            sport: sc.sport,
            schemaVersion: 2,
            rosterVersion: 1,
            sourceRosterVersion: players.length,
            rulesVersion: 1,
            players,
            selection,
          });
          batch.set(eventRef.collection("entries").doc(rid), {
            sport: sc.sport,
            schemaVersion: 2,
            teamName: `T${i + 1}`,
            selectedCount: players.length,
            status: "confirmed",
            locked: false,
          });
          batch.set(eventRef.collection("owners").doc(owner), { registrationId: rid });
          batch.set(eventRef.collection("teams").doc(tid), { registrationId: rid });
        }
        batch.update(eventRef, { confirmedCount: n });
        batch.update(db.doc(`publicEvents/${sc.sport}_${created.id}`), { confirmedCount: n });
        batch.set(eventRef.collection("private").doc("registrationState"), {
          registrationIds: ids,
          revision: 3,
        });
        await batch.commit();
      }
      const metrics = createMetrics();
      const env = { ...createEmulatorEnv({ testScoring: false }), metrics };
      const outcome = await expireEvent(env, sc.sport, created.id, {
        clock: () => new Date(deadlineMs + 1000),
      });
      assert.equal(outcome.status, "closed", `${sc.sport} N=${n}`);
      const snap = snapshotMetrics(metrics);
      assert.equal(snap.requestedDocs, 3 + 5 * n, `${sc.sport} N=${n} lookups`);
      assert.equal(snap.committedWrites, 4 + 2 * n, `${sc.sport} N=${n} writes`);
    }
  }
});
