import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import {
  inspectCompetitionReadOnly,
  inspectRosterData,
} from "../../backend/src/monitoring/inspector.ts";
import router from "../../backend/src/core/router.ts";
import { base, documentRoot, encodeFields, decodeFields } from "../../backend/src/core/store.ts";
import {
  TEAMS_BY_SPORT,
  TESTER_ACCOUNTS,
  validateSeedData,
} from "./testers-data.mjs";

const TARGET_PROJECT = "arenaflow-staging";
const confirmIdx = process.argv.indexOf("--confirm-staging");
const confirmed = confirmIdx >= 0 ? process.argv[confirmIdx + 1] : null;
if (confirmed !== TARGET_PROJECT) {
  throw new Error(
    `Refusing to seed without explicit flag: --confirm-staging ${TARGET_PROJECT}`,
  );
}
if (
  process.env.FIREBASE_PROJECT_ID === "arenaflow-2db49" ||
  process.env.GCLOUD_PROJECT === "arenaflow-2db49" ||
  process.env.FIRESTORE_EMULATOR_HOST ||
  process.env.FIREBASE_AUTH_EMULATOR_HOST
) {
  throw new Error(
    "Refusing to run staging seed with production project or emulator env vars set.",
  );
}
if (!process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  throw new Error(
    "Set GOOGLE_APPLICATION_CREDENTIALS to a temporary staging admin JSON key outside the repo.",
  );
}

const sharedPassword = process.env.SEED_TESTER_PASSWORD ?? "";
if (sharedPassword && (sharedPassword.length < 10 || sharedPassword === "123456")) {
  throw new Error("SEED_TESTER_PASSWORD for hosted staging must be at least 10 characters and not '123456'.");
}

const dataErrors = validateSeedData();
assert.deepEqual(dataErrors, [], `Invalid seed data: ${dataErrors.join("; ")}`);

const require = createRequire(import.meta.url);
const admin = require("../admin/node_modules/firebase-admin");
const app = admin.initializeApp({ projectId: TARGET_PROJECT });
const db = admin.firestore(app);
const auth = admin.auth(app);

// Minimal Firestore REST-like adapter backed by firebase-admin Transaction API
// so we run the EXACT authoritative backend router/commands against arenaflow-staging.
const root = documentRoot(TARGET_PROJECT);
function toRestFields(obj) {
  return encodeFields(obj);
}
function fromAdminData(data) {
  const conv = (v) => {
    if (v && typeof v.toDate === "function") return v.toDate();
    if (Array.isArray(v)) return v.map(conv);
    if (v && typeof v === "object" && !(v instanceof Date)) {
      return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, conv(val)]));
    }
    return v;
  };
  return conv(data);
}
function fromRestFields(fields) {
  return decodeFields(fields ?? {});
}
const pendingTx = new Map();
const adminEnv = {
  project: TARGET_PROJECT,
  IDENTITY: {
    async fetch(req) {
      const uid = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
      if (!uid) return new Response(null, { status: 401 });
      return Response.json({ uid, verified: true });
    },
  },
  STORE: {
    async fetch(req) {
      const method = new URL(req.url).pathname.slice(1);
      const body = await req.json();
      if (method === "beginTransaction") {
        const txId = randomUUID();
        pendingTx.set(txId, new Map());
        return Response.json({ transaction: txId });
      }
      if (method === "rollback") {
        pendingTx.delete(body.transaction);
        return Response.json({});
      }
      if (method === "batchGet") {
        const cache = pendingTx.get(body.transaction);
        const rows = [];
        for (const full of body.documents) {
          const rel = full.slice(root.length + 1);
          const snap = await db.doc(rel).get();
          cache?.set(rel, snap.exists ? snap.updateTime : null);
          rows.push(
            snap.exists
              ? { found: { name: full, fields: toRestFields(fromAdminData(snap.data())), updateTime: snap.updateTime.toDate().toISOString() } }
              : { missing: full },
          );
        }
        return Response.json(rows);
      }
      if (method === "commit") {
        const batch = db.batch();
        for (const w of body.writes ?? []) {
          if (w.update) {
            const rel = w.update.name.slice(root.length + 1);
            const data = fromRestFields(w.update.fields);
            if (w.updateMask?.fieldPaths) {
              const patch = {};
              for (const fp of w.updateMask.fieldPaths) patch[fp] = data[fp];
              batch.update(db.doc(rel), patch);
            } else if (w.currentDocument?.exists === false) {
              batch.create(db.doc(rel), data);
            } else {
              batch.set(db.doc(rel), data);
            }
          } else if (w.delete) {
            const rel = w.delete.slice(root.length + 1);
            batch.delete(db.doc(rel));
          }
        }
        await batch.commit();
        pendingTx.delete(body.transaction);
        return Response.json({ writeResults: (body.writes ?? []).map(() => ({})) });
      }
      return new Response(JSON.stringify({ error: { status: "INVALID_ARGUMENT" } }), { status: 400 });
    },
  },
};

const adminReader = {
  async getDoc(path) {
    const snap = await db.doc(path).get();
    return snap.exists ? fromAdminData(snap.data()) : undefined;
  },
  async listCollection(path) {
    const snap = await db.collection(path).get();
    return snap.docs.map((d) => ({ id: d.id, data: fromAdminData(d.data()) }));
  },
};

async function api(path, body, { method = "POST", actor, emptyBody = false } = {}) {
  const req = new Request(`https://seed.internal/sports/${path}`, {
    method,
    headers: {
      authorization: "Bearer " + actor.uid,
      ...(method === "GET" ? {} : { "idempotency-key": randomUUID() }),
      ...(emptyBody || method === "GET" ? {} : { "content-type": "application/json" }),
    },
    body: emptyBody || method === "GET" ? undefined : JSON.stringify(body),
  });
  const res = await router.fetch(req, adminEnv);
  const data = await res.json();
  assert.equal(res.status, 200, `${method} ${path} failed (${res.status}): ${JSON.stringify(data)}`);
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
  return { ...spec, uid, password };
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
  const snap = await teamRef.get();
  const [pSnap, sSnap] = await Promise.all([
    teamRef.collection("players").where("status", "==", "active").get(),
    teamRef.collection("jerseyNumbers").get(),
  ]);
  const errs = inspectRosterData({
    playerCount: snap.get("playerCount"),
    players: pSnap.docs.map((d) => ({ id: d.id, data: d.data() })),
    jerseySlots: sSnap.docs.map((d) => ({ id: d.id, data: d.data() })),
  });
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
    return { starters: ids.filter((id) => id !== lib), bench: [lib], libero: lib };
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
    { name, venue, capacity: teams.length, timeZone: "Asia/Kolkata", config, registrationDeadline: deadlineMs, startsAt: startMs },
    { actor: org },
  );
  const path = `${sport}/tournaments/${created.id}`;
  await api(`${path}/publish`, { revision: 1 }, { actor: org });
  await api(`${path}/open`, { revision: 2 }, { actor: org });
  const regIds = [];
  for (const t of teams) regIds.push(await registerSeededTeam(sport, created.id, t));
  const eventRef = db.doc(`sports/${path}`);
  await db.batch()
    .update(eventRef, { confirmedCount: teams.length })
    .update(db.doc(`publicEvents/${sport}_${created.id}`), { confirmedCount: teams.length })
    .set(eventRef.collection("private").doc("registrationState"), { registrationIds: regIds, revision: 3 })
    .set(eventRef.collection("scorerCandidates").doc(scorer.uid), { uid: scorer.uid, displayName: scorer.displayName })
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
      { version: m.version, bracketVersion: 1, startsAt: startMs + i * 7_200_000, endsAt: startMs + i * 7_200_000 + 5_400_000, playingArea: `${venue} ${i + 1}` },
      { method: "PUT", actor: org },
    );
  }
  return { id: created.id, fixtureIds: fids };
}

try {
  const accounts = [];
  for (const spec of TESTER_ACCOUNTS) {
    const pw = sharedPassword || `Af!${randomBytes(8).toString("hex")}`;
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

  const teams = { cricket: [], football: [], basketball: [], volleyball: [] };
  for (const sport of Object.keys(TEAMS_BY_SPORT)) {
    for (const spec of TEAMS_BY_SPORT[sport]) {
      teams[sport].push(await seedTeam(sport, spec, byKey(spec.ownerKey, "participant")));
    }
  }

  const crOrg = byKey("ashutosh", "organizer");
  const crScorer = byKey("ashutosh", "scorer");
  const crCup = await createDrawTournament("cricket", crOrg, crScorer, teams.cricket, "ArenaFlow Premier Cricket Cup", { side: 11, overs: 5, bowlerOvers: 2, tieBreak: "Super Over" }, "Wankhede Pitch");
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
    v = (await api(`cricket/matches/${fid}/commentary`, { version: b1.version, eventSeq: b1.seq, message: "Crisp cover drive for FOUR!" }, { actor: crScorer })).version;
    v = (await api(`cricket/matches/${fid}/events`, { version: v, action: { kind: "delivery", extra: "noBall", runs: 1, wicket: null } }, { actor: crScorer })).version;
    v = (await api(`cricket/matches/${fid}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 6, wicket: null } }, { actor: crScorer })).version;
    v = (await api(`cricket/matches/${fid}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 1, wicket: null } }, { actor: crScorer })).version;
    await api(`cricket/matches/${fid}/events`, { version: v, action: { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "bowled", outPlayerId: h[0], crossed: false, nextBatterId: h[2] } } }, { actor: crScorer });
  }

  const fbOrg = byKey("manish", "organizer");
  const fbScorer = byKey("manish", "scorer");
  const fbCup = await createDrawTournament("football", fbOrg, fbScorer, teams.football, "ArenaFlow Football Champions Cup", { side: 5, squad: 12, halfMinutes: 15, tieBreak: "Extra time then penalties" }, "Arena Pitch");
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
    await api(`football/matches/${fid}/events`, { version: v, action: { kind: "period", transition: "endFirstHalf" } }, { actor: fbScorer });
  }

  const bbOrg = byKey("ansh", "organizer");
  const bbScorer = byKey("ansh", "scorer");
  const bbCup = await createDrawTournament("basketball", bbOrg, bbScorer, teams.basketball, "Hoops Night Invitational", { side: 5, quarterMinutes: 10, overtimeMinutes: 5, foulLimit: 5, timeouts: 3 }, "Hoops Court");
  {
    const fid = bbCup.fixtureIds[0];
    const m = (await db.doc(`sports/basketball/matches/${fid}`).get()).data();
    const a = await api(`basketball/matches/${fid}/scorer`, { version: m.version, scorerUid: bbScorer.uid, action: "assign" }, { method: "PUT", actor: bbOrg });
    let v = (await api(`basketball/matches/${fid}/start`, { version: a.version }, { actor: bbScorer })).version;
    const st = await api(`basketball/matches/${fid}/scoringState`, undefined, { method: "GET", actor: bbScorer });
    v = (await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "shot", side: "home", playerId: st.home.starters[0], points: 3, assistPlayerId: null, secondsLeft: 560 } }, { actor: bbScorer })).version;
    v = (await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "shot", side: "away", playerId: st.away.starters[0], points: 2, assistPlayerId: null, secondsLeft: 540 } }, { actor: bbScorer })).version;
    await api(`basketball/matches/${fid}/events`, { version: v, action: { kind: "foul", side: "away", playerId: st.away.starters[1], secondsLeft: 525 } }, { actor: bbScorer });
  }

  const vbOrg = byKey("aman", "organizer");
  const vbScorer = byKey("aman", "scorer");
  const vbCup = await createDrawTournament("volleyball", vbOrg, vbScorer, teams.volleyball, "Coastal Volley Masters", { side: 6, bestOf: 3, setTarget: 25, decider: 15, margin: 2 }, "Volley Court");
  {
    const fid = vbCup.fixtureIds[0];
    const m = (await db.doc(`sports/volleyball/matches/${fid}`).get()).data();
    const a = await api(`volleyball/matches/${fid}/scorer`, { version: m.version, scorerUid: vbScorer.uid, action: "assign" }, { method: "PUT", actor: vbOrg });
    let v = (await api(`volleyball/matches/${fid}/start`, { version: a.version }, { actor: vbScorer })).version;
    const st = await api(`volleyball/matches/${fid}/scoringState`, undefined, { method: "GET", actor: vbScorer });
    v = (await api(`volleyball/matches/${fid}/events`, { version: v, action: { kind: "startMatchServe", firstServingSide: "home" } }, { actor: vbScorer })).version;
    v = (await api(`volleyball/matches/${fid}/events`, { version: v, action: { kind: "rally", winnerSide: "home", rallyType: "ace", playerId: st.home.starters[0] } }, { actor: vbScorer })).version;
    v = (await api(`volleyball/matches/${fid}/events`, { version: v, action: { kind: "rally", winnerSide: "away", rallyType: "kill", playerId: st.away.starters[0] } }, { actor: vbScorer })).version;
    await api(`volleyball/matches/${fid}/events`, { version: v, action: { kind: "rally", winnerSide: "home", rallyType: "block", playerId: st.home.starters[1] } }, { actor: vbScorer });
  }

  const anuragOrg = byKey("anurag", "organizer");
  const anuragScorer = byKey("anurag", "scorer");
  const openCup = await api("football/tournaments", { name: "Open Community Football Cup", venue: "Community Turf", capacity: 4, timeZone: "Asia/Kolkata", config: { side: 5, squad: 12, halfMinutes: 15, tieBreak: "Extra time then penalties" }, registrationDeadline: Date.now() + 7 * 86_400_000, startsAt: Date.now() + 10 * 86_400_000 }, { actor: anuragOrg });
  await api(`football/tournaments/${openCup.id}/publish`, { revision: 1 }, { actor: anuragOrg });
  await api(`football/tournaments/${openCup.id}/open`, { revision: 2 }, { actor: anuragOrg });

  const revCup = await createDrawTournament("cricket", anuragOrg, anuragScorer, teams.cricket.slice(0, 2), "Paused Review Cricket Cup", { side: 11, overs: 5, bowlerOvers: 2, tieBreak: "Super Over" }, "Review Ground");
  {
    const fid = revCup.fixtureIds[0];
    const m = (await db.doc(`sports/cricket/matches/${fid}`).get()).data();
    const a = await api(`cricket/matches/${fid}/scorer`, { version: m.version, scorerUid: anuragScorer.uid, action: "assign" }, { method: "PUT", actor: anuragOrg });
    const s = await api(`cricket/matches/${fid}/start`, { version: a.version }, { actor: anuragScorer });
    await api(`cricket/matches/${fid}/review`, { version: s.version, reason: "Weather interruption check" }, { actor: anuragOrg });
  }

  for (const [sport, id] of [
    ["cricket", crCup.id],
    ["football", fbCup.id],
    ["basketball", bbCup.id],
    ["volleyball", vbCup.id],
    ["football", openCup.id],
    ["cricket", revCup.id],
  ]) {
    const res = await inspectCompetitionReadOnly(adminReader, sport, id);
    assert.equal(res.status, "clean", `inspectCompetition failed for ${sport}/${id}: ${JSON.stringify(res)}`);
  }

  const outDir = process.env.USERPROFILE ? join(process.env.USERPROFILE, "Downloads") : "/tmp";
  const credsPath = join(outDir, "arenaflow-staging-tester-creds.txt");
  const lines = [
    "ArenaFlow STAGING Tester Accounts (arenaflow-staging ONLY — DO NOT COMMIT)",
    "==========================================================================",
    ...accounts.map((a) => `${a.displayName.padEnd(24)} | ${a.email.padEnd(36)} | password: ${a.password} | sports: ${a.approvedSports.join(",") || "n/a"}`),
  ];
  writeFileSync(credsPath, lines.join("\n") + "\n", "utf8");

  console.log(JSON.stringify({ project: TARGET_PROJECT, seededAccounts: accounts.length, seededTeams: 16, tournaments: 6, credsFile: credsPath, inspectorStatus: "clean" }));
} finally {
  await db.terminate();
}
