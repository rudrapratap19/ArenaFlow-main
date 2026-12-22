import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { auth, db } from "../../../tools/admin/review.mjs";
import { registrations } from "../commands/registration.ts";
import {
  expireEvent as expireEventShared,
  runExpirySweep,
} from "../jobs/expireTournament.ts";
import { call, read, create } from "./store.ts";
import { sports, validId } from "../domain/draw.ts";
import { getScoringEngine } from "../domain/scoring/index.ts";
import { orderEventsForReplay } from "../commands/scoring.ts";
import { padSeq } from "../domain/scoring/shared.ts";
import worker from "./worker.ts";

const env = {
  MODE: "emulator",
  project: "demo-arenaflow",
  IDENTITY: {
    async fetch(request) {
      try {
        const token = await auth.verifyIdToken(
          request.headers.get("authorization").slice(7),
        );
        const user = await auth.getUser(token.uid);
        if (user.disabled || token.exp * 1000 <= Date.now()) throw Error();
        return Response.json({
          uid: user.uid,
          verified: user.emailVerified && token.email_verified === true,
        });
      } catch {
        return new Response(null, { status: 401 });
      }
    },
  },
  STORE: {
    async fetch(request) {
      const method = new URL(request.url).pathname.slice(1);
      if (
        !["beginTransaction", "batchGet", "commit", "rollback"].includes(method)
      )
        throw Error("Invalid transaction method");
      return fetch(
        "http://127.0.0.1:8080/v1/projects/demo-arenaflow/databases/(default)/documents:" +
          method,
        {
          method: "POST",
          headers: {
            authorization: "Bearer owner",
            "content-type": "application/json",
          },
          body: await request.text(),
        },
      );
    },
  },
};
// Internal emulator job. No HTTP parameter grants scheduler access.
export async function expireEvent(sport, id, customEnv = env, options = {}) {
  const outcome = await expireEventShared(customEnv, sport, id, options);
  if (outcome.status === "quarantined" || outcome.status === "conflict") {
    throw Error(outcome.reason);
  }
  return outcome.status === "closed";
}
const schedulerEmulatorEnv = {
  ...env,
  STORE: {
    async fetch(request) {
      const method = new URL(request.url).pathname.slice(1);
      if (
        ![
          "beginTransaction",
          "batchGet",
          "commit",
          "rollback",
          "runQuery",
        ].includes(method)
      )
        throw Error("Invalid scheduler method");
      return fetch(
        "http://127.0.0.1:8080/v1/projects/demo-arenaflow/databases/(default)/documents:" +
          method,
        {
          method: "POST",
          headers: {
            authorization: "Bearer owner",
            "content-type": "application/json",
          },
          body: await request.text(),
        },
      );
    },
  },
};
let running = false;
export async function expireDue() {
  if (running) return;
  running = true;
  try {
    return await runExpirySweep({
      env: schedulerEmulatorEnv,
      maxClosuresPerTick: 25,
      pageSize: 100,
    });
  } finally {
    running = false;
  }
}
export function localServer(customEnv = env) {
  return createServer(async (req, res) => {
    try {
      const chunks = [];
      let length = 0;
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 8192) {
          res.writeHead(413).end();
          return;
        }
        chunks.push(chunk);
      }
      const result = await worker.fetch(
        new Request("http://127.0.0.1" + req.url, {
          method: req.method,
          headers: req.headers,
          body: length ? Buffer.concat(chunks) : undefined,
        }),
        customEnv,
      );
      res.writeHead(result.status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(await result.text());
    } catch {
      res.writeHead(400).end();
    }
  });
}

export function createEmulatorEnv(options = {}) {
  return {
    ...env,
    ...(options.testScoring ? { TEST_SCORING: "emulator" } : {}),
  };
}

export async function inspectRoster(team) {
  const [players, slots] = await Promise.all([
    team.ref.collection("players").where("status", "==", "active").get(),
    team.ref.collection("jerseyNumbers").get(),
  ]);
  const errors = [];
  if (team.get("playerCount") !== players.size) errors.push("count mismatch");
  const expected = new Map();
  for (const player of players.docs) {
    const number = String(player.get("jerseyNumber"));
    if (expected.has(number)) errors.push("duplicate jersey " + number);
    expected.set(number, player.id);
  }
  for (const slot of slots.docs) {
    if (expected.get(slot.id) !== slot.get("playerId"))
      errors.push("invalid reservation " + slot.id);
    else expected.delete(slot.id);
  }
  for (const number of expected.keys())
    errors.push("missing reservation " + number);
  return errors;
}

export async function inspectCompetition(sport, tournamentId) {
  const root = "sports/" + sport;
  const eventRef = db.doc(root + "/tournaments/" + tournamentId);
  const listingRef = db.doc("publicEvents/" + sport + "_" + tournamentId);
  const [eventSnap, listingSnap, drawSnap] = await Promise.all([
    eventRef.get(),
    listingRef.get(),
    eventRef.collection("draws").doc("1").get(),
  ]);
  const errors = [];
  if (!eventSnap.exists) return ["missing tournament"];
  const event = eventSnap.data();
  if (event.drawStatus !== "committed") return errors;
  if (!drawSnap.exists) return ["missing draw manifest"];
  const manifest = drawSnap.data();
  const fixtureIds = manifest.fixtureIds ?? [];
  const entrants = manifest.entrants ?? [];
  const teamSet = new Set();
  for (const e of entrants) {
    if (
      !e.registrationId ||
      !Number.isInteger(e.rosterVersion) ||
      e.rosterVersion < 1
    ) {
      errors.push("unpinned entrant " + e.teamId);
    }
    if (teamSet.has(e.teamId)) errors.push("duplicate entrant " + e.teamId);
    teamSet.add(e.teamId);
  }
  const byId = new Map();
  for (const fid of fixtureIds) {
    const [mSnap, sSnap, pSnap] = await Promise.all([
      db.doc(root + "/matches/" + fid).get(),
      eventRef.collection("fixtureSummaries").doc(fid).get(),
      db.doc(root + "/publicFixtures/" + fid).get(),
    ]);
    if (!mSnap.exists) {
      errors.push("missing match " + fid);
      continue;
    }
    const m = mSnap.data();
    byId.set(fid, m);
    if (!sSnap.exists) errors.push("missing summary " + fid);
    else if (
      sSnap.get("version") !== m.version ||
      sSnap.get("status") !== m.status
    )
      errors.push("stale organizer summary " + fid);
    if (m.hasStarted && ["waiting", "ready"].includes(m.status))
      errors.push("started match reverted " + fid);
    if (event.bracketPublished && m.eventSeq > 0) {
      const [tlSnap, evSnap, stSnap] = await Promise.all([
        pSnap.ref.collection("timeline").get(),
        mSnap.ref.collection("events").get(),
        pSnap.ref.collection("stats").get(),
      ]);
      if (tlSnap.size !== m.eventSeq)
        errors.push("timeline length mismatch " + fid);
      const voidedTargets = new Set();
      for (const td of tlSnap.docs) {
        const t = td.data();
        if (t.reason !== undefined && t.reason !== null)
          errors.push("private reason leaked in timeline " + fid + "/" + td.id);
        if (t.requestKey !== undefined || t.actorUid !== undefined)
          errors.push("private audit leaked in timeline " + fid + "/" + td.id);
        if (t.kind === "void" && typeof t.targetSeq === "number")
          voidedTargets.add(t.targetSeq);
        if (t.voided === true && t.commentary !== null && t.commentary !== undefined)
          errors.push("commentary visible on voided play " + fid + "/" + td.id);
      }
      for (const td of tlSnap.docs) {
        const t = td.data();
        if (t.kind === "action" && voidedTargets.has(t.seq) && t.voided !== true)
          errors.push("timeline voided flag mismatch " + fid + "/" + td.id);
      }
      const events = evSnap.docs.map((d) => d.data());
      if (events.length !== m.eventSeq) {
        errors.push("event log length mismatch " + fid);
      } else {
        const homeSide = m.resolved?.home;
        const awaySide = m.resolved?.away;
        if (homeSide?.registrationId && awaySide?.registrationId) {
          const [homeReg, awayReg] = await Promise.all([
            db.doc(`${root}/registrations/${homeSide.registrationId}/versions/${homeSide.rosterVersion}`).get(),
            db.doc(`${root}/registrations/${awaySide.registrationId}/versions/${awaySide.rosterVersion}`).get(),
          ]);
          const toLineup = (side, snap) => {
            const d = snap.data() ?? {};
            const sel = d.selection ?? {};
            const saved = m.lineups?.[side === homeSide ? "home" : "away"];
            const extras =
              sport === "volleyball"
                ? { libero: sel.libero ?? null }
                : sport === "cricket"
                  ? {
                      captain: sel.captain ?? null,
                      keeper: sel.keeper ?? null,
                      bowlers: Array.isArray(sel.bowlers) ? sel.bowlers : [],
                    }
                  : undefined;
            return {
              teamName: side.teamName,
              players: (d.players ?? []).map((p) => ({
                playerId: String(p.playerId),
                displayName: String(p.displayName),
                jerseyNumber: Number(p.jerseyNumber),
                role: String(p.role),
              })),
              starters: (saved?.starters ?? sel.starters ?? []).slice(),
              bench: (saved?.bench ?? sel.bench ?? []).slice(),
              ...(saved?.extras ? { extras: saved.extras } : extras ? { extras } : {}),
            };
          };
          if (homeReg.exists && awayReg.exists) {
            const engine = getScoringEngine(sport);
            const homeLineup = toLineup(homeSide, homeReg);
            const awayLineup = toLineup(awaySide, awayReg);
            const ordered = orderEventsForReplay(events);
            try {
              const reduced = engine.reduceEvents({
                config: event.config,
                homeLineup,
                awayLineup,
                events: ordered,
              });
              const proj = engine.project(reduced.state, homeLineup, awayLineup);
              if (proj.scoreSummary !== m.scoreSummary)
                errors.push("replay score mismatch " + fid);
              if (proj.periodLabel !== m.periodLabel)
                errors.push("replay period mismatch " + fid);
              const expectedStats = engine.stats({
                state: reduced.state,
                homeLineup,
                awayLineup,
                tournamentId,
                bracketVersion: m.bracketVersion,
              });
              if (expectedStats.length !== stSnap.size)
                errors.push("stats count mismatch " + fid);
              const actualById = new Map(stSnap.docs.map((d) => [d.id, d.data()]));
              for (const es of expectedStats) {
                const act = actualById.get(es.entryId);
                if (!act) {
                  errors.push("missing stat row " + fid + "/" + es.entryId);
                  continue;
                }
                for (const [k, v] of Object.entries(es.totals)) {
                  if (act.totals?.[k] !== v) {
                    errors.push(`stat mismatch ${fid}/${es.entryId}.${k}`);
                  }
                }
              }
            } catch {
              errors.push("replay failed " + fid);
            }
          }
        }
      }
      if (m.status === "finalized" && m.resultRevision > 0) {
        const resSnap = await mSnap.ref
          .collection("results")
          .doc(String(m.resultRevision))
          .get();
        if (!resSnap.exists) {
          errors.push("missing result revision " + fid + "/" + m.resultRevision);
        } else if (
          resSnap.get("summary") !== m.scoreSummary ||
          resSnap.get("winnerSide") !== m.winnerSide
        ) {
          errors.push("stale result revision " + fid + "/" + m.resultRevision);
        }
      }
      // Verify downstream sourceResultRevision matches finalized source match.
      if (m.status === "finalized" && m.next) {
        const destSnap = await db.doc(root + "/matches/" + m.next.matchId).get();
        const sideData = destSnap.exists ? destSnap.data()?.resolved?.[m.next.side] : null;
        if (
          sideData?.sourceMatchId === fid &&
          sideData.sourceResultRevision !== m.resultRevision
        ) {
          errors.push("stale downstream sourceResultRevision " + fid);
        }
      }
      // Spot-check continuity key existence for latest event doc.
      if (!(await mSnap.ref.collection("events").doc(padSeq(m.eventSeq)).get()).exists) {
        errors.push("missing latest event doc " + fid);
      }
    }
    if (event.bracketPublished && !pSnap.exists) {
      errors.push("missing public fixture " + fid);
    }
    if (!event.bracketPublished && pSnap.exists) {
      errors.push("leaked public fixture " + fid);
    }
    if (pSnap.exists) {
      const p = pSnap.data();
      if (p.version !== m.version)
        errors.push("stale public projection " + fid);
      if (p.homeTeamId || p.awayTeamId || p.scorerUid || p.organizerUid) {
        errors.push("private field leaked in public fixture " + fid);
      }
    }
    if (m.next && !fixtureIds.includes(m.next.matchId)) {
      errors.push("broken next link " + fid);
    }
  }
  const finals = [...byId.values()].filter((m) => !m.next);
  if (finals.length !== 1) errors.push("invalid final count " + finals.length);
  if (event.competitionStatus === "completed") {
    const fin = finals[0];
    if (
      !fin ||
      fin.status !== "finalized" ||
      fin.winnerName !== event.championName
    ) {
      errors.push("invalid champion state");
    }
  }
  if (event.bracketPublished && listingSnap.exists) {
    const listing = listingSnap.data();
    if (
      listing.bracketPublished !== true ||
      listing.bracketVersion !== event.bracketVersion
    ) {
      errors.push("stale listing bracket state");
    }
    if (
      event.competitionStatus === "completed" &&
      listing.championName !== event.championName
    ) {
      errors.push("stale listing champion");
    }
  }
  return errors;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv.includes("--expire")) {
    const idx = process.argv.indexOf("--expire");
    const sport = process.argv[idx + 1];
    const id = process.argv[idx + 2];
    if (!sports.includes(sport) || !validId(id)) {
      console.error("Usage: node src/local/server.mjs --expire <sport> <tournamentId>");
      process.exitCode = 1;
    } else {
      const outcome = await expireEventShared(env, sport, id);
      console.log(JSON.stringify(outcome));
      if (outcome.status === "quarantined" || outcome.status === "conflict") {
        process.exitCode = 1;
      }
    }
    await db.terminate();
  } else if (process.argv.includes("--check")) {
    for (const team of (await db.collectionGroup("teams").get()).docs) {
      if (team.ref.path.split("/").length !== 4) continue;
      const errors = await inspectRoster(team);
      if (errors.length) {
        console.error(team.ref.path, errors);
        process.exitCode = 1;
      }
    }
    for (const tournament of (await db.collectionGroup("tournaments").get())
      .docs) {
      const parts = tournament.ref.path.split("/");
      if (parts.length !== 4 || parts[0] !== "sports") continue;
      const errors = await inspectCompetition(parts[1], parts[3]);
      if (errors.length) {
        console.error(tournament.ref.path, errors);
        process.exitCode = 1;
      }
    }
    await db.terminate();
  } else {
    setInterval(() => expireDue().catch(console.error), 30000).unref();
    localServer().listen(8787, "127.0.0.1", () =>
      console.log("Demo commands ready on 127.0.0.1:8787"),
    );
  }
}
