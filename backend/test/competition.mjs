import { test, after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { db, auth } from "../../tools/admin/review.mjs";
import {
  createEmulatorEnv,
  inspectCompetition,
  localServer,
} from "../src/local/server.mjs";

const prodGatedServer = localServer(
  createEmulatorEnv({ testScoring: false }),
).listen(0, "127.0.0.1");
const testScoringServer = localServer(
  createEmulatorEnv({ testScoring: true }),
).listen(0, "127.0.0.1");
await Promise.all([
  once(prodGatedServer, "listening"),
  once(testScoringServer, "listening"),
]);
after(async () => {
  prodGatedServer.close();
  testScoringServer.close();
  await db.terminate();
});

const configs = {
  football: { side: 5, squad: 12, halfMinutes: 15, tieBreak: "Penalties" },
  cricket: { side: 11, overs: 5, bowlerOvers: 1, tieBreak: "Super Over" },
  basketball: {
    side: 5,
    quarterMinutes: 10,
    overtimeMinutes: 5,
    foulLimit: 5,
    timeouts: 3,
  },
  volleyball: { side: 6, bestOf: 3, setTarget: 25, decider: 15, margin: 2 },
};

async function createAccount(role = "participant") {
  const email = crypto.randomUUID() + "@example.org";
  const password = crypto.randomUUID();
  const { uid } = await auth.createUser({
    email,
    password,
    emailVerified: true,
  });
  await db.doc("users/" + uid).set({
    role,
    approvedSports: role === "organizer" ? Object.keys(configs) : [],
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

async function callApi(
  server,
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
  const headers = {
    authorization: "Bearer " + actor.token,
    "idempotency-key": key,
    ...(emptyBody ? {} : { "content-type": "application/json" }),
  };
  const r = await fetch(
    "http://127.0.0.1:" + server.address().port + "/sports/" + path,
    {
      method,
      headers,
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

async function volunteer(event, scorer) {
  await db
    .doc("sports/" + event.path + "/scorerCandidates/" + scorer.uid)
    .set({ uid: scorer.uid, displayName: "Pilot scorer" });
}

async function publish(event, org) {
  const revision = (await db.doc("sports/" + event.path).get()).get("revision");
  await callApi(
    testScoringServer,
    event.path + "/publishBracket",
    { revision, bracketVersion: 1 },
    { actor: org },
  );
}

function outcomeFor(sport, isFinal = false) {
  if (sport === "football") {
    return isFinal
      ? {
          sport,
          regulationHome: 2,
          regulationAway: 2,
          extraTimeHome: 0,
          extraTimeAway: 0,
          shootoutHome: 4,
          shootoutAway: 3,
          half: 2,
          minutes: 30,
        }
      : {
          sport,
          regulationHome: 2,
          regulationAway: 1,
          extraTimeHome: 0,
          extraTimeAway: 0,
          shootoutHome: null,
          shootoutAway: null,
          half: 2,
          minutes: 30,
        };
  }
  if (sport === "cricket") {
    return isFinal
      ? {
          sport,
          firstInnings: { side: "home", runs: 54, wickets: 4, legalBalls: 30 },
          secondInnings: { side: "away", runs: 54, wickets: 6, legalBalls: 30 },
          superOver: {
            firstSide: "away",
            firstRuns: 10,
            firstWickets: 1,
            secondRuns: 12,
            secondWickets: 0,
          },
        }
      : {
          sport,
          firstInnings: { side: "home", runs: 42, wickets: 5, legalBalls: 30 },
          secondInnings: { side: "away", runs: 43, wickets: 3, legalBalls: 25 },
          superOver: null,
        };
  }
  if (sport === "basketball") {
    return isFinal
      ? {
          sport,
          quarters: [
            [18, 20],
            [22, 18],
            [16, 18],
            [20, 20],
          ],
          overtimes: [[10, 7]],
          homeFouls: 14,
          awayFouls: 16,
        }
      : {
          sport,
          quarters: [
            [20, 14],
            [18, 16],
            [19, 15],
            [15, 18],
          ],
          overtimes: [],
          homeFouls: 10,
          awayFouls: 12,
        };
  }
  return isFinal
    ? {
        sport,
        sets: [
          [25, 22],
          [23, 25],
          [16, 14],
        ],
      }
    : {
        sport,
        sets: [
          [25, 20],
          [25, 18],
        ],
      };
}

async function seedClosedEventWithEntrants(sport, count, organizer) {
  const startMs = Date.now() + 172800000;
  const created = await callApi(
    testScoringServer,
    `${sport}/tournaments`,
    {
      name: `Pilot ${sport} ${count}`,
      venue: "Arena",
      capacity: count < 2 ? 2 : count,
      timeZone: "Asia/Kolkata",
      config: configs[sport],
      registrationDeadline: Date.now() + 86400000,
      startsAt: startMs,
    },
    { actor: organizer },
  );
  const path = `${sport}/tournaments/${created.id}`;
  await callApi(
    testScoringServer,
    `${path}/publish`,
    { revision: 1 },
    { actor: organizer },
  );
  await callApi(
    testScoringServer,
    `${path}/open`,
    { revision: 2 },
    { actor: organizer },
  );

  // Seed confirmed registrations directly via Admin SDK (real 4D format) for fast multi-team setup.
  const root = `sports/${sport}`;
  const eventRef = db.doc(`${root}/tournaments/${created.id}`);
  const batch = db.batch();
  const ids = [];
  for (let i = 0; i < count; i++) {
    const rid = crypto.randomUUID();
    const tid = crypto.randomUUID();
    const owner = crypto.randomUUID();
    ids.push(rid);
    const side = configs[sport].side;
    const players = Array.from({ length: side }, (_, j) => ({
      playerId: crypto.randomUUID(),
      displayName: `Player ${i}-${j}`,
      jerseyNumber: j + 1,
      role:
        sport === "football"
          ? j === 0
            ? "Goalkeeper"
            : "Forward"
          : sport === "cricket"
            ? j === 0
              ? "Wicketkeeper"
              : "Bowler"
            : sport === "volleyball"
              ? "Setter"
              : "Guard",
    }));
    const selection = { starters: players.map((p) => p.playerId), bench: [] };
    if (sport === "cricket") {
      Object.assign(selection, {
        captain: players[0].playerId,
        keeper: players[0].playerId,
        bowlers: players.slice(1, 6).map((p) => p.playerId),
      });
    }
    if (sport === "volleyball") selection.libero = null;
    batch.set(db.doc(`${root}/registrations/${rid}`), {
      registrationId: rid,
      tournamentId: created.id,
      teamId: tid,
      teamName: `Club ${i + 1}`,
      ownerUid: owner,
      sport,
      schemaVersion: 2,
      status: "confirmed",
      locked: false,
      rosterVersion: 1,
      sourceRosterVersion: side,
      rulesVersion: 1,
      selectedCount: side,
      revision: 1,
    });
    batch.set(db.doc(`${root}/registrations/${rid}/versions/1`), {
      registrationId: rid,
      sport,
      schemaVersion: 2,
      rosterVersion: 1,
      sourceRosterVersion: side,
      rulesVersion: 1,
      players,
      selection,
    });
    batch.set(eventRef.collection("entries").doc(rid), {
      sport,
      schemaVersion: 2,
      teamName: `Club ${i + 1}`,
      selectedCount: side,
      status: "confirmed",
      locked: false,
    });
    batch.set(eventRef.collection("owners").doc(owner), {
      registrationId: rid,
    });
    batch.set(eventRef.collection("teams").doc(tid), { registrationId: rid });
  }
  batch.update(eventRef, { confirmedCount: count });
  batch.update(db.doc(`publicEvents/${sport}_${created.id}`), {
    confirmedCount: count,
  });
  batch.set(eventRef.collection("private").doc("registrationState"), {
    registrationIds: ids,
    revision: count,
  });
  await batch.commit();
  const closed = await callApi(
    testScoringServer,
    `${path}/close`,
    { revision: 3 },
    { actor: organizer },
  );
  return { id: created.id, path, startMs, closedRevision: closed.revision };
}

test("unpublished play, forged outcomes and obsolete grants are rejected", async () => {
  const org = await createAccount("organizer");
  const scorer = await createAccount("participant");
  const event = await seedClosedEventWithEntrants("cricket", 2, org);
  await volunteer(event, scorer);
  await callApi(prodGatedServer, `${event.path}/draw`, undefined, {
    emptyBody: true,
    actor: org,
  });
  const fid = `${event.id}_v1_r1_m1`;
  await callApi(
    prodGatedServer,
    `cricket/matches/${fid}/schedule`,
    {
      version: 1,
      bracketVersion: 1,
      startsAt: event.startMs,
      endsAt: event.startMs + 3600000,
      playingArea: "Pitch 1",
    },
    { method: "PUT", actor: org },
  );
  await callApi(
    prodGatedServer,
    `cricket/matches/${fid}/scorer`,
    { version: 2, scorerUid: scorer.uid, action: "assign" },
    { method: "PUT", actor: org },
  );
  await callApi(
    prodGatedServer,
    "cricket/matches/" + fid + "/start",
    { version: 3 },
    { actor: scorer, status: 409 },
  );
  await publish(event, org);
  // All 4 Release A sports now have live engines: forged direct outcome is rejected!
  const res = await callApi(
    prodGatedServer,
    `cricket/matches/${fid}/finalize`,
    { version: 3, outcome: outcomeFor("cricket", true) },
    { status: 422, actor: scorer },
  );
  assert.equal(res.error, "invalid_fields");
  const path = "cricket/matches/" + fid;
  const current = await db.doc("sports/" + path).get();
  assert.equal(current.get("status"), "ready");
  const replacement = await createAccount();
  await volunteer(event, replacement);
  await callApi(
    testScoringServer,
    path + "/scorer",
    { version: 3, scorerUid: replacement.uid, action: "assign" },
    { method: "PUT", actor: org },
  );
  assert.equal(
    (await current.ref.collection("assignments").doc(scorer.uid).get()).get(
      "active",
    ),
    false,
  );
  await callApi(
    testScoringServer,
    path + "/start",
    { version: 4 },
    { actor: scorer, status: 403 },
  );
  const staleGrant = current.ref.collection("assignments").doc(scorer.uid);
  await staleGrant.update({ active: true });
  await callApi(testScoringServer, path + "/scoringState", undefined, {
    method: "GET",
    actor: scorer,
    status: 403,
  });
  await callApi(
    testScoringServer,
    path + "/events",
    { version: 4, action: {} },
    { actor: scorer, status: 403 },
  );
  const key = crypto.randomUUID();
  await callApi(
    testScoringServer,
    path + "/start",
    { version: 4 },
    { actor: replacement, key },
  );
  await callApi(
    testScoringServer,
    path + "/scorer",
    { version: 5, scorerUid: replacement.uid, action: "revoke" },
    { method: "PUT", actor: org },
  );
  await callApi(testScoringServer, "cricket/operations/" + key, undefined, {
    method: "GET",
    actor: replacement,
    status: 403,
  });
  await callApi(
    testScoringServer,
    path + "/start",
    { version: 4 },
    { actor: replacement, key, status: 403 },
  );
});

test("all four pilots complete full 4E lifecycle (28 playable matches, 4 champions)", async () => {
  const pilots = [
    ["football", 3],
    ["cricket", 5],
    ["basketball", 8],
    ["volleyball", 16],
  ];
  let totalPlayed = 0;
  for (const [sport, count] of pilots) {
    const org = await createAccount("organizer");
    const scorer = await createAccount("participant");
    const event = await seedClosedEventWithEntrants(sport, count, org);
    await volunteer(event, scorer);

    // Draw once (bodyless).
    const drawKey = crypto.randomUUID();
    const drawRes = await callApi(
      testScoringServer,
      `${event.path}/draw`,
      undefined,
      { emptyBody: true, actor: org, key: drawKey },
    );
    assert.equal(drawRes.matchCount, count - 1);
    // Replay draw returns same receipt; new key blocked.
    assert.deepEqual(
      await callApi(testScoringServer, `${event.path}/draw`, undefined, {
        emptyBody: true,
        actor: org,
        key: drawKey,
      }),
      drawRes,
    );
    await callApi(testScoringServer, `${event.path}/draw`, undefined, {
      emptyBody: true,
      actor: org,
      status: 409,
    });
    // Public fixtures must NOT exist before publishBracket.
    const eventSnap = await db.doc(`sports/${event.path}`).get();
    assert.equal(eventSnap.get("bracketPublished"), false);
    const manifest = (
      await db.doc(`sports/${event.path}/draws/1`).get()
    ).data();
    assert.equal(
      (
        await db
          .doc(`sports/${sport}/publicFixtures/${manifest.fixtureIds[0]}`)
          .get()
      ).exists,
      false,
    );

    // Receipt lookup returns committed draw.
    const receipt = await callApi(
      testScoringServer,
      `${sport}/operations/${drawKey}`,
      undefined,
      { method: "GET", actor: org },
    );
    assert.equal(receipt.state, "committed");

    // Publish bracket explicitly.
    const pubRes = await callApi(
      testScoringServer,
      `${event.path}/publishBracket`,
      { revision: eventSnap.get("revision"), bracketVersion: 1 },
      { actor: org },
    );
    assert.equal(pubRes.publishedFixtureCount, count - 1);
    // Double publish blocked.
    await callApi(
      testScoringServer,
      `${event.path}/publishBracket`,
      { revision: pubRes.revision, bracketVersion: 1 },
      { actor: org, status: 409 },
    );

    // Schedule every match sequentially on normalized area.
    for (const [i, fid] of manifest.fixtureIds.entries()) {
      const m = (await db.doc(`sports/${sport}/matches/${fid}`).get()).data();
      await callApi(
        testScoringServer,
        `${sport}/matches/${fid}/schedule`,
        {
          version: m.version,
          bracketVersion: 1,
          startsAt: event.startMs + i * 3600000,
          endsAt: event.startMs + (i + 1) * 3600000,
          playingArea: "Main Court",
        },
        { method: "PUT", actor: org },
      );
    }

    // Play matches round by round; run concurrent semifinals for basketball.
    const rounds = [
      ...new Set(
        (
          await Promise.all(
            manifest.fixtureIds.map((fid) =>
              db.doc(`sports/${sport}/matches/${fid}`).get(),
            ),
          )
        ).map((d) => d.get("round")),
      ),
    ].sort((a, b) => a - b);
    const maxRound = rounds.at(-1);

    for (const round of rounds) {
      const roundMatches = (
        await Promise.all(
          manifest.fixtureIds.map((fid) =>
            db.doc(`sports/${sport}/matches/${fid}`).get(),
          ),
        )
      ).filter((d) => d.get("round") === round);

      const playOne = async (doc) => {
        const fid = doc.id;
        let m = doc.data();
        assert.equal(m.status, "ready");
        // Organizer without explicit scorer assignment cannot start.
        await callApi(
          testScoringServer,
          `${sport}/matches/${fid}/start`,
          { version: m.version },
          { actor: org, status: 403 },
        );
        const assigned = await callApi(
          testScoringServer,
          `${sport}/matches/${fid}/scorer`,
          { version: m.version, scorerUid: scorer.uid, action: "assign" },
          { method: "PUT", actor: org },
        );
        const started = await callApi(
          testScoringServer,
          `${sport}/matches/${fid}/start`,
          { version: assigned.version },
          { actor: scorer },
        );
        const finKey = crypto.randomUUID();
        const finalized = await callApi(
          testScoringServer,
          `${sport}/matches/${fid}/finalize`,
          {
            version: started.version,
            outcome: outcomeFor(sport, round === maxRound),
          },
          { actor: scorer, key: finKey },
        );
        totalPlayed++;
        if (round === maxRound) {
          // Replay final idempotently leaves champion unchanged.
          const replay = await callApi(
            testScoringServer,
            `${sport}/matches/${fid}/finalize`,
            { version: started.version, outcome: outcomeFor(sport, true) },
            { actor: scorer, key: finKey },
          );
          assert.deepEqual(replay, finalized);
          assert.equal(finalized.competitionStatus, "completed");
          assert.ok(finalized.championName);
        }
      };

      if (sport === "basketball" && round === maxRound - 1) {
        // Concurrent semifinal completion!
        await Promise.all(roundMatches.map(playOne));
      } else {
        for (const doc of roundMatches) await playOne(doc);
      }
    }

    assert.deepEqual(await inspectCompetition(sport, event.id), []);
    const listing = (
      await db.doc(`publicEvents/${sport}_${event.id}`).get()
    ).data();
    assert.equal(listing.competitionStatus, "completed");
    assert.ok(listing.championName);
    assert.ok(listing.runnerUpName);
  }
  assert.equal(totalPlayed, 28);
});

test("schedule conflicts, corrections before/after downstream start and review hold", async () => {
  const org = await createAccount("organizer");
  const scorer = await createAccount("participant");
  const event = await seedClosedEventWithEntrants("football", 3, org);
  await volunteer(event, scorer);
  await callApi(testScoringServer, `${event.path}/draw`, undefined, {
    emptyBody: true,
    actor: org,
  });
  const manifest = (await db.doc(`sports/${event.path}/draws/1`).get()).data();
  const [semi, fin] = manifest.fixtureIds;

  await publish(event, org);
  // Schedule semi.
  await callApi(
    testScoringServer,
    `football/matches/${semi}/schedule`,
    {
      version: 1,
      bracketVersion: 1,
      startsAt: event.startMs,
      endsAt: event.startMs + 3600000,
      playingArea: "Pitch 1",
    },
    { method: "PUT", actor: org },
  );
  // Overlap on whitespace/case-normalized area rejected.
  await callApi(
    testScoringServer,
    `football/matches/${fin}/schedule`,
    {
      version: 1,
      bracketVersion: 1,
      startsAt: event.startMs + 1800000,
      endsAt: event.startMs + 5400000,
      playingArea: "  pitch   1 ",
    },
    { method: "PUT", actor: org, status: 409 },
  );
  // Different area but before predecessor ends rejected by dependency check.
  await callApi(
    testScoringServer,
    `football/matches/${fin}/schedule`,
    {
      version: 1,
      bracketVersion: 1,
      startsAt: event.startMs + 1800000,
      endsAt: event.startMs + 5400000,
      playingArea: "Pitch 2",
    },
    { method: "PUT", actor: org, status: 409 },
  );
  // Touching slot after semi succeeds.
  await callApi(
    testScoringServer,
    `football/matches/${fin}/schedule`,
    {
      version: 1,
      bracketVersion: 1,
      startsAt: event.startMs + 3600000,
      endsAt: event.startMs + 7200000,
      playingArea: "Pitch 1",
    },
    { method: "PUT", actor: org },
  );

  // Assign scorer, start and finalize semi.
  const a1 = await callApi(
    testScoringServer,
    `football/matches/${semi}/scorer`,
    { version: 2, scorerUid: scorer.uid, action: "assign" },
    { method: "PUT", actor: org },
  );
  const s1 = await callApi(
    testScoringServer,
    `football/matches/${semi}/start`,
    { version: a1.version },
    { actor: scorer },
  );
  const f1 = await callApi(
    testScoringServer,
    `football/matches/${semi}/finalize`,
    { version: s1.version, outcome: outcomeFor("football", false) },
    { actor: scorer },
  );

  // Correction BEFORE downstream start succeeds and updates final's resolved slot.
  const c1 = await callApi(
    testScoringServer,
    `football/matches/${semi}/correct`,
    {
      version: f1.version,
      resultRevision: 1,
      reason: "Goal reversed after review",
      outcome: {
        sport: "football",
        regulationHome: 1,
        regulationAway: 2,
        extraTimeHome: 0,
        extraTimeAway: 0,
        shootoutHome: null,
        shootoutAway: null,
        half: 2,
        minutes: 30,
      },
    },
    { actor: org },
  );
  assert.equal(c1.resultRevision, 2);
  const semiDoc = (
    await db.doc(`sports/football/matches/${semi}`).get()
  ).data();
  const finDoc = (await db.doc(`sports/football/matches/${fin}`).get()).data();
  const nextSide = semiDoc.next.side;
  assert.equal(finDoc.resolved[nextSide].sourceResultRevision, 2);
  assert.equal(finDoc.resolved[nextSide].teamName, c1.winnerName);

  // Start final (scorer assigned).
  const a2 = await callApi(
    testScoringServer,
    `football/matches/${fin}/scorer`,
    { version: finDoc.version, scorerUid: scorer.uid, action: "assign" },
    { method: "PUT", actor: org },
  );
  const s2 = await callApi(
    testScoringServer,
    `football/matches/${fin}/start`,
    { version: a2.version },
    { actor: scorer },
  );
  // Correction on semi AFTER final started is blocked!
  await callApi(
    testScoringServer,
    `football/matches/${semi}/correct`,
    {
      version: c1.version,
      resultRevision: 2,
      reason: "Too late",
      outcome: outcomeFor("football", false),
    },
    { actor: org, status: 409 },
  );
  // Abandoning final puts it in review and advances nobody.
  const rev = await callApi(
    testScoringServer,
    `football/matches/${fin}/review`,
    { version: s2.version, reason: "Heavy rain" },
    { actor: scorer },
  );
  assert.equal(rev.status, "review");
  const resolution = {
    version: rev.version,
    reason: "Pitch cleared for restart",
  };
  const route = "football/matches/" + fin + "/resolveReview";
  await callApi(testScoringServer, route, resolution, {
    actor: scorer,
    status: 403,
  });
  const restored = await callApi(testScoringServer, route, resolution, {
    actor: org,
  });
  assert.equal(restored.status, "inProgress");
  const late = {
    version: c1.version,
    resultRevision: 2,
    reason: "Already started",
    outcome: outcomeFor("football", false),
  };
  const blocked = await callApi(
    testScoringServer,
    "football/matches/" + semi + "/correct",
    late,
    { actor: org, status: 409 },
  );
  assert.equal(blocked.error, "downstream_started");
  const pub = await db.doc("sports/football/publicFixtures/" + fin).get();
  assert.equal(pub.get("status"), "inProgress");
  assert.equal(pub.get("reviewResolution"), undefined);
  assert.equal(pub.get("reviewResolvedBy"), undefined);
  assert.equal(
    (await db.doc(`sports/${event.path}`).get()).get("championName"),
    undefined,
  );
});
