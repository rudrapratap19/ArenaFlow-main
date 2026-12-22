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
import {
  inspectCompetitionReadOnly,
  inspectRosterData,
} from "../monitoring/inspector.ts";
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
  return inspectRosterData({
    playerCount: team.get("playerCount"),
    players: players.docs.map((d) => ({ id: d.id, data: d.data() })),
    jerseySlots: slots.docs.map((d) => ({ id: d.id, data: d.data() })),
  });
}

const adminInspectorReader = {
  async getDoc(path) {
    const snap = await db.doc(path).get();
    return snap.exists ? snap.data() : undefined;
  },
  async listCollection(path) {
    const snap = await db.collection(path).get();
    return snap.docs.map((d) => ({ id: d.id, data: d.data() }));
  },
};

export async function inspectCompetition(sport, tournamentId) {
  const result = await inspectCompetitionReadOnly(
    adminInspectorReader,
    sport,
    tournamentId,
  );
  if (result.status === "inconclusive") {
    return result.inconclusiveMatches.map((fid) => "inconclusive live match " + fid);
  }
  return result.errors;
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
