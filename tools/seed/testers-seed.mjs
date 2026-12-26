import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { db, auth } from "../admin/review.mjs";
import {
  createEmulatorEnv,
  inspectCompetition,
  inspectRoster,
  localServer,
} from "../../backend/src/local/server.mjs";
import {
  TEAMS_BY_SPORT,
  TESTER_ACCOUNTS,
  validateSeedData,
} from "./testers-data.mjs";

// Safety guard: refuse production project or missing loopback emulator hosts.
if (
  process.env.FIREBASE_PROJECT_ID === "arenaflow-2db49" ||
  process.env.GCLOUD_PROJECT === "arenaflow-2db49"
) {
  throw new Error("Refusing to run tester seed against production project arenaflow-2db49.");
}
if (
  process.env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8080" ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9099"
) {
  throw new Error(
    "Set FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 and FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 first.",
  );
}

const dataErrors = validateSeedData();
assert.deepEqual(dataErrors, [], `Invalid seed data: ${dataErrors.join("; ")}`);

const server = localServer(createEmulatorEnv({ testScoring: false })).listen(
  0,
  "127.0.0.1",
);
await once(server, "listening");

async function api(path, body, { method = "POST", actor, emptyBody = false } = {}) {
  const r = await fetch(
    `http://127.0.0.1:${server.address().port}/sports/${path}`,
    {
      method,
      headers: {
        authorization: "Bearer " + actor.token,
        ...(method === "GET" ? {} : { "idempotency-key": randomUUID() }),
        ...(emptyBody || method === "GET" ? {} : { "content-type": "application/json" }),
      },
      body: emptyBody || method === "GET" ? undefined : JSON.stringify(body),
    },
  );
  const data = await r.json();
  assert.equal(r.status, 200, `${method} ${path} failed (${r.status}): ${JSON.stringify(data)}`);
  return data;
}

async function ensureAccount(spec, password) {
  let userRecord;
  try {
    userRecord = await auth.getUserByEmail(spec.email);
    await auth.updateUser(userRecord.uid, { password, emailVerified: true, disabled: false });
  } catch {
    userRecord = await auth.createUser({
      email: spec.email,
      password,
      displayName: spec.displayName,
      emailVerified: true,
    });
  }
  const uid = userRecord.uid;
  const now = new Date();
  await db.doc(`users/${uid}`).set({
    displayName: spec.displayName,
    role: spec.role,
    approvedSports: spec.approvedSports,
    accountStatus: "active",
    schemaVersion: 2,
    createdAt: now,
    updatedAt: now,
  });
  if (spec.role === "organizer") {
    await db.doc(`organizerProfiles/${uid}`).set({
      displayName: spec.displayName,
      approvedSports: spec.approvedSports,
      active: true,
      updatedAt: now,
    });
  }
  const r = await fetch(
    "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: spec.email, password, returnSecureToken: true }),
    },
  );
  const tok = await r.json();
  assert.ok(tok.idToken, `Failed sign-in for ${spec.email}`);
  return { ...spec, uid, password, token: tok.idToken };
}

async function seedTeam(sport, teamSpec, ownerActor) {
  const teamRef = db.collection(`sports/${sport}/teams`).doc();
  const now = new Date();
  await teamRef.set({
    ownerUid: ownerActor.uid,
    name: teamSpec.name,
    sport,
    status: "active",
    playerCount: 0,
    rosterVersion: 0,
    createdAt: now,
    updatedAt: now,
    schemaVersion: 2,
  });
  const players = [];
  for (const pl of teamSpec.players) {
    const added = await api(`${sport}/teams/${teamRef.id}/players`, pl, { actor: ownerActor });
    players.push({ ...pl, playerId: added.playerId ?? added.id });
  }
  const errs = await inspectRoster(await teamRef.get());
  assert.deepEqual(errs, [], `Roster check failed for ${sport}/${teamSpec.name}: ${errs.join(", ")}`);
  return { id: teamRef.id, name: teamSpec.name, owner: ownerActor, players, spec: teamSpec };
}

function makeSelection(sport, team) {
  const ids = team.players.map((p) => p.playerId);
  if (sport === "cricket") {
    return {
      starters: ids,
      bench: [],
      captain: ids[team.spec.captainIndex],
      keeper: ids[team.spec.keeperIndex],
      bowlers: team.spec.bowlerIndices.map((i) => ids[i]),
    };
  }
  if (sport === "volleyball") {
    const lib = ids[team.spec.liberoIndex];
    return {
      starters: ids.filter((id) => id !== lib),
      bench: [lib],
      libero: lib,
    };
  }
  if (sport === "football") {
    return { starters: ids.slice(0, 5), bench: ids.slice(5) };
  }
  return { starters: ids.slice(0, 5), bench: ids.slice(5) };
}

async function registerSeededTeam(sport, tournamentId, team) {
  const regRef = db.collection(`sports/${sport}/registrations`).doc();
  const eventRef = db.doc(`sports/${sport}/tournaments/${tournamentId}`);
  const ev = (await eventRef.get()).data();
  const selection = makeSelection(sport, team);
  const tSnap = (await db.doc(`sports/${sport}/teams/${team.id}`).get()).data();
  const batch = db.batch();
  batch.set(regRef, {
    registrationId: regRef.id,
    tournamentId,
    teamId: team.id,
    teamName: team.name,
    ownerUid: team.owner.uid,
    sport,
    schemaVersion: 2,
    status: "confirmed",
    locked: false,
    rosterVersion: 1,
    sourceRosterVersion: tSnap.rosterVersion,
    rulesVersion: ev.rulesVersion,
    selectedCount: team.players.length,
    revision: 1,
  });
  batch.set(regRef.collection("versions").doc("1"), {
    registrationId: regRef.id,
    sport,
    schemaVersion: 2,
    rosterVersion: 1,
    sourceRosterVersion: tSnap.rosterVersion,
    rulesVersion: ev.rulesVersion,
    players: team.players.map((pl) => ({
      playerId: pl.playerId,
      displayName: pl.displayName,
      jerseyNumber: pl.jerseyNumber,
      role: pl.role,
    })),
    selection,
  });
  batch.set(eventRef.collection("entries").doc(regRef.id), {
    sport,
    schemaVersion: 2,
    teamName: team.name,
    selectedCount: team.players.length,
    status: "confirmed",
    locked: false,
  });
  batch.set(eventRef.collection("owners").doc(team.owner.uid), { registrationId: regRef.id });
  batch.set(eventRef.collection("teams").doc(team.id), { registrationId: regRef.id });
  await batch.commit();
  return regRef.id;
}

async function createDrawTournament(sport, org, scorer, teams, name, config, venue) {
  const startMs = Date.now() + 86_400_000;
  const deadlineMs = Date.now() + 3_600_000;
  const created = await api(
    `${sport}/tournaments`,
    {
      name,
      venue,
      capacity: teams.length,
      timeZone: "Asia/Kolkata",
      config,
      registrationDeadline: deadlineMs,
      startsAt: startMs,
    },
    { actor: org },
  );
  const path = `${sport}/tournaments/${created.id}`;
  await api(`${path}/publish`, { revision: 1 }, { actor: org });
  await api(`${path}/open`, { revision: 2 }, { actor: org });
  const regIds = [];
  for (const t of teams) {
    regIds.push(await registerSeededTeam(sport, created.id, t));
  }
  const eventRef = db.doc(`sports/${path}`);
  await db.batch()
    .update(eventRef, { confirmedCount: teams.length })
    .update(db.doc(`publicEvents/${sport}_${created.id}`), { confirmedCount: teams.length })
    .set(eventRef.collection("private").doc("registrationState"), {
      registrationIds: regIds,
      revision: 3,
    })
    .set(eventRef.collection("scorerCandidates").doc(scorer.uid), {
      uid: scorer.uid,
      displayName: scorer.displayName,
    })
    .commit();
  await api(`${path}/close`, { revision: 3 }, { actor: org });
  await api(`${path}/draw`, undefined, { actor: org, emptyBody: true });
  const ev = await eventRef.get();
  await api(`${path}/publishBracket`, { revision: ev.get("revision"), bracketVersion: 1 }, { actor: org });
  const manifest = (await eventRef.collection("draws").doc("1").get()).data();
  const fids = manifest.fixtureIds;
  for (let i = 0; i < fids.length; i++) {
    const m = (await db.doc(`sports/${sport}/matches/${fids[i]}`).get()).data();
    await api(
      `${sport}/matches/${fids[i]}/schedule`,
      {
        version: m.version,
        bracketVersion: 1,
        startsAt: startMs + i * 7_200_000,
        endsAt: startMs + i * 7_200_000 + 5_400_000,
        playingArea: `${venue} ${i + 1}`,
      },
      { method: "PUT", actor: org },
    );
  }
  return { id: created.id, fixtureIds: fids };
}

async function wipeLocalEmulators() {
  const fsRes = await fetch(
    "http://127.0.0.1:8080/emulator/v1/projects/demo-arenaflow/databases/(default)/documents",
    { method: "DELETE" },
  );
  assert.equal(fsRes.status, 200, "Failed to wipe Firestore emulator");
  const authRes = await fetch(
    "http://127.0.0.1:9099/emulator/v1/projects/demo-arenaflow/accounts",
    { method: "DELETE" },
  );
  assert.equal(authRes.status, 200, "Failed to wipe Auth emulator");
}

try {
  // Always wipe previous local emulator seed data before seeding fresh.
  await wipeLocalEmulators();

  const sharedPassword = process.env.SEED_TESTER_PASSWORD;
  const accounts = [];
  for (const spec of TESTER_ACCOUNTS) {
    const pw = sharedPassword || `Af!${randomBytes(6).toString("hex")}`;
    accounts.push(await ensureAccount(spec, pw));
  }
  const byKey = (key, roleType) =>
    accounts.find((a) =>
      a.testerKey === key &&
      (roleType === "organizer"
        ? a.role === "organizer"
        : roleType === "scorer"
          ? a.isScorer === true
          : a.role === "participant" && !a.isScorer),
    );

  // Seed all 16 teams across 4 sports.
  const teams = { cricket: [], football: [], basketball: [], volleyball: [] };
  for (const sport of Object.keys(TEAMS_BY_SPORT)) {
    for (const spec of TEAMS_BY_SPORT[sport]) {
      teams[sport].push(await seedTeam(sport, spec, byKey(spec.ownerKey, "participant")));
    }
  }

  // 1. Cricket: 4-team cup (SF1 live 5-over match w/ boundary + wicket + commentary).
  const crOrg = byKey("ashutosh", "organizer");
  const crScorer = byKey("ashutosh", "scorer");
  const crCup = await createDrawTournament(
    "cricket",
    crOrg,
    crScorer,
    teams.cricket,
    "ArenaFlow Premier Cricket Cup",
    { side: 11, overs: 5, bowlerOvers: 2, tieBreak: "Super Over" },
    "Wankhede Pitch",
  );
  {
    const fid = crCup.fixtureIds[0];
    const m = (await db.doc(`sports/cricket/matches/${fid}`).get()).data();
    const a = await api(`cricket/matches/${fid}/scorer`, { version: m.version, scorerUid: crScorer.uid, action: "assign" }, { method: "PUT", actor: crOrg });
    let v = (await api(`cricket/matches/${fid}/start`, { version: a.version }, { actor: crScorer })).version;
    const st = await api(`cricket/matches/${fid}/scoringState`, undefined, { method: "GET", actor: crScorer });
    const h = st.home.starters;
    const w = st.away.starters;
    v = (await api(`cricket/matches/${fid}/events`, { version: v, action: { kind: "startMatch", tossWinnerSide: "home", decision: "bat", strikerId: h[0], nonStrikerId: h[1], bowlerId: w[w.length - 1] } }, { actor: crScorer })).version;
    const b1 = await api(`cricket/matches/${fid}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 4, wicket: null } }, { actor: crScorer });
    v = b1.version;
    v = (await api(`cricket/matches/${fid}/commentary`, { version: v, eventSeq: b1.seq, message: "Crisp cover drive for FOUR!" }, { actor: crScorer })).version;
    v = (await api(`cricket/matches/${fid}/events`, { version: v, action: { kind: "delivery", extra: "noBall", runs: 1, wicket: null } }, { actor: crScorer })).version;
    v = (await api(`cricket/matches/${fid}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 6, wicket: null } }, { actor: crScorer })).version;
    v = (await api(`cricket/matches/${fid}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 1, wicket: null } }, { actor: crScorer })).version;
    v = (await api(`cricket/matches/${fid}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "bowled", outPlayerId: h[0], crossed: false, nextBatterId: h[2] } } }, { actor: crScorer })).version;
  }

  // 2. Football: 4-team cup (SF1 live at Half Time 2-1).
  const fbOrg = byKey("manish", "organizer");
  const fbScorer = byKey("manish", "scorer");
  const fbCup = await createDrawTournament(
    "football",
    fbOrg,
    fbScorer,
    teams.football,
    "ArenaFlow Football Champions Cup",
    { side: 5, squad: 12, halfMinutes: 15, tieBreak: "Extra time then penalties" },
    "Arena Pitch",
  );
  {
    const fid = fbCup.fixtureIds[0];
    const m = (await db.doc(`sports/football/matches/${fid}`).get()).data();
    const a = await api(`football/matches/${fid}/scorer`, { version: m.version, scorerUid: fbScorer.uid, action: "assign" }, { method: "PUT", actor: fbOrg });
    let v = (await api(`football/matches/${fid}/start`, { version: a.version }, { actor: fbScorer })).version;
    const st = await api(`football/matches/${fid}/scoringState`, undefined, { method: "GET", actor: fbScorer });
    const h = st.home.starters;
    const w = st.away.starters;
    v = (await api(`football/matches/${fid}/events`, { version: v, action: { kind: "goal", side: "home", scorerPlayerId: h[4], assistPlayerId: null, minute: 4, stoppageMinute: 0, ownGoal: false } }, { actor: fbScorer })).version;
    v = (await api(`football/matches/${fid}/events`, { version: v, action: { kind: "goal", side: "away", scorerPlayerId: w[4], assistPlayerId: null, minute: 9, stoppageMinute: 0, ownGoal: false } }, { actor: fbScorer })).version;
    v = (await api(`football/matches/${fid}/events`, { version: v, action: { kind: "goal", side: "home", scorerPlayerId: h[3], assistPlayerId: null, minute: 13, stoppageMinute: 0, ownGoal: false } }, { actor: fbScorer })).version;
    v = (await api(`football/matches/${fid}/events`, { version: v, action: { kind: "period", transition: "endFirstHalf" } }, { actor: fbScorer })).version;
  }

  // 3. Basketball: 4-team cup (SF1 live Q1 with shots + foul).
  const bbOrg = byKey("ansh", "organizer");
  const bbScorer = byKey("ansh", "scorer");
  const bbCup = await createDrawTournament(
    "basketball",
    bbOrg,
    bbScorer,
    teams.basketball,
    "Hoops Night Invitational",
    { side: 5, quarterMinutes: 10, overtimeMinutes: 5, foulLimit: 5, timeouts: 3 },
    "Hoops Court",
  );
  {
    const fid = bbCup.fixtureIds[0];
    const m = (await db.doc(`sports/basketball/matches/${fid}`).get()).data();
    const a = await api(`basketball/matches/${fid}/scorer`, { version: m.version, scorerUid: bbScorer.uid, action: "assign" }, { method: "PUT", actor: bbOrg });
    let v = (await api(`basketball/matches/${fid}/start`, { version: a.version }, { actor: bbScorer })).version;
    const st = await api(`basketball/matches/${fid}/scoringState`, undefined, { method: "GET", actor: bbScorer });
    v = (await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "shot", side: "home", playerId: st.home.starters[0], points: 3, assistPlayerId: null, secondsLeft: 560 } }, { actor: bbScorer })).version;
    v = (await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "shot", side: "away", playerId: st.away.starters[0], points: 2, assistPlayerId: null, secondsLeft: 540 } }, { actor: bbScorer })).version;
    v = (await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "foul", side: "away", playerId: st.away.starters[1], secondsLeft: 525 } }, { actor: bbScorer })).version;
  }

  // 4. Volleyball: 4-team cup (SF1 live Set 1).
  const vbOrg = byKey("aman", "organizer");
  const vbScorer = byKey("aman", "scorer");
  const vbCup = await createDrawTournament(
    "volleyball",
    vbOrg,
    vbScorer,
    teams.volleyball,
    "Coastal Volley Masters",
    { side: 6, bestOf: 3, setTarget: 25, decider: 15, margin: 2 },
    "Volley Court",
  );
  {
    const fid = vbCup.fixtureIds[0];
    const m = (await db.doc(`sports/volleyball/matches/${fid}`).get()).data();
    const a = await api(`volleyball/matches/${fid}/scorer`, { version: m.version, scorerUid: vbScorer.uid, action: "assign" }, { method: "PUT", actor: vbOrg });
    let v = (await api(`volleyball/matches/${fid}/start`, { version: a.version }, { actor: vbScorer })).version;
    const st = await api(`volleyball/matches/${fid}/scoringState`, undefined, { method: "GET", actor: vbScorer });
    v = (await api(`volleyball/matches/${fid}/events`, { version: v, action: { kind: "startMatchServe", firstServingSide: "home" } }, { actor: vbScorer })).version;
    v = (await api(`volleyball/matches/${fid}/events`, { version: v, action: { kind: "rally", winnerSide: "home", rallyType: "ace", playerId: st.home.starters[0] } }, { actor: vbScorer })).version;
    v = (await api(`volleyball/matches/${fid}/events`, { version: v, action: { kind: "rally", winnerSide: "away", rallyType: "kill", playerId: st.away.starters[0] } }, { actor: vbScorer })).version;
    v = (await api(`volleyball/matches/${fid}/events`, { version: v, action: { kind: "rally", winnerSide: "home", rallyType: "block", playerId: st.home.starters[1] } }, { actor: vbScorer })).version;
  }

  // 5. Open Community Football Cup (open for participant registration tests!).
  const anuragOrg = byKey("anurag", "organizer");
  const anuragScorer = byKey("anurag", "scorer");
  const openCup = await api(
    "football/tournaments",
    {
      name: "Open Community Football Cup",
      venue: "Community Turf",
      capacity: 4,
      timeZone: "Asia/Kolkata",
      config: { side: 5, squad: 12, halfMinutes: 15, tieBreak: "Extra time then penalties" },
      registrationDeadline: Date.now() + 7 * 86_400_000,
      startsAt: Date.now() + 10 * 86_400_000,
    },
    { actor: anuragOrg },
  );
  await api(`football/tournaments/${openCup.id}/publish`, { revision: 1 }, { actor: anuragOrg });
  await api(`football/tournaments/${openCup.id}/open`, { revision: 2 }, { actor: anuragOrg });

  // 6. Paused Review Cricket Cup (under review banner test for Anurag!).
  const revCup = await createDrawTournament(
    "cricket",
    anuragOrg,
    anuragScorer,
    teams.cricket.slice(0, 2),
    "Paused Review Cricket Cup",
    { side: 11, overs: 5, bowlerOvers: 2, tieBreak: "Super Over" },
    "Review Ground",
  );
  {
    const fid = revCup.fixtureIds[0];
    const m = (await db.doc(`sports/cricket/matches/${fid}`).get()).data();
    const a = await api(`cricket/matches/${fid}/scorer`, { version: m.version, scorerUid: anuragScorer.uid, action: "assign" }, { method: "PUT", actor: anuragOrg });
    const s = await api(`cricket/matches/${fid}/start`, { version: a.version }, { actor: anuragScorer });
    await api(`cricket/matches/${fid}/review`, { version: s.version, reason: "Weather interruption check" }, { actor: anuragOrg });
  }

  // Verify every single competition passes the authoritative G4 inspector!
  for (const [sport, id] of [
    ["cricket", crCup.id],
    ["football", fbCup.id],
    ["basketball", bbCup.id],
    ["volleyball", vbCup.id],
    ["football", openCup.id],
    ["cricket", revCup.id],
  ]) {
    const errors = await inspectCompetition(sport, id);
    assert.deepEqual(errors, [], `inspectCompetition failed for ${sport}/${id}: ${errors.join(", ")}`);
  }

  // Write local-only login cheat sheet OUTSIDE the repo!
  const outDir = process.env.USERPROFILE
    ? join(process.env.USERPROFILE, "Downloads")
    : "/tmp";
  const credsPath = join(outDir, "arenaflow-tester-creds.txt");
  const lines = [
    "ArenaFlow Local Emulator Tester Accounts (DO NOT COMMIT)",
    "========================================================",
    ...accounts.map(
      (a) =>
        `${a.displayName.padEnd(24)} | ${a.email.padEnd(36)} | password: ${a.password} | sports: ${a.approvedSports.join(",") || "n/a"}`,
    ),
  ];
  writeFileSync(credsPath, lines.join("\n") + "\n", "utf8");

  console.log(
    JSON.stringify({
      seededAccounts: accounts.length,
      seededTeams: 16,
      tournaments: {
        cricket: crCup.id,
        football: fbCup.id,
        basketball: bbCup.id,
        volleyball: vbCup.id,
        openFootball: openCup.id,
        pausedReviewCricket: revCup.id,
      },
      credsFile: credsPath,
      inspectorStatus: "clean",
    }),
  );
} finally {
  server.close();
  await db.terminate();
}
