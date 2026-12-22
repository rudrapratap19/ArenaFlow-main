import { test } from "node:test";
import assert from "node:assert/strict";
import { createMetrics } from "../src/core/metrics.ts";
import { documentRoot, encodeFields, Failure, type Env } from "../src/core/store.ts";
import { api } from "../src/hosted/api.ts";
import { schedulerWorker } from "../src/hosted/scheduler.ts";
import {
  allowlistEvent,
  extractSport,
  routeTemplate,
  sanitizeErrorCode,
} from "../src/monitoring/redact.ts";
import {
  buildApiEvent,
  buildSchedulerEvent,
  emitEvent,
} from "../src/monitoring/events.ts";
import {
  createMemoryAlertSink,
  evaluateAlerts,
} from "../src/monitoring/alerts.ts";
import {
  checkMaintenancePolicy,
  enforceMaintenance,
  MAINTENANCE_PATH,
} from "../src/monitoring/maintenance.ts";
import {
  inspectCompetitionReadOnly,
  inspectRosterData,
  type DocSnapshot,
  type InspectorReader,
} from "../src/monitoring/inspector.ts";

test("6G.1: redaction strips secrets, emails, JWTs, URLs, raw IDs, and player names", () => {
  const dirty = {
    ts: "2026-12-22T12:00:00.000Z",
    env: "staging",
    service: "arenaflow-api",
    event: "api_request",
    requestId: "req-1",
    email: "alice@example.com",
    playerName: "SECRET_PLAYER",
    teamName: "SECRET_TEAM",
    authorization: "Bearer eyJhbGciOiJSUzI1NiJ9.secret",
    url: "https://example.com/v1/sports/football/matches/m1?secret=1",
    errorCode: "alice@example.com",
    route: "https://evil.test/leak",
    sport: "eyJhbGciOi.fake.jwt",
    status: 500,
    rpcCalls: 4,
    commitBytes: 512,
  };
  const clean = allowlistEvent(dirty);
  const serialized = JSON.stringify(clean);
  assert.ok(!serialized.includes("alice@example.com"));
  assert.ok(!serialized.includes("SECRET_PLAYER"));
  assert.ok(!serialized.includes("SECRET_TEAM"));
  assert.ok(!serialized.includes("eyJ"));
  assert.ok(!serialized.includes("https://"));
  assert.equal(clean.status, 500);
  assert.equal(clean.rpcCalls, 4);

  assert.equal(
    routeTemplate("/v1/sports/cricket/matches/abc_v1_r1_m1/events/12/amend"),
    "/sports/:sport/matches/:id/events/:seq/amend",
  );
  assert.equal(routeTemplate("/v1/sports/football/operations/secretKey99"), "/sports/:sport/operations/:id");
  assert.equal(extractSport("/v1/sports/volleyball/tournaments/cup1/draw"), "volleyball");
  assert.equal(sanitizeErrorCode("google oauth private key leak", 503), "unavailable");
  assert.equal(sanitizeErrorCode("maintenance_paused", 503), "maintenance_paused");
});

test("6G.1: terminal API/scheduler events isolate parallel requests and swallow logger failures", async () => {
  const m1 = createMetrics(1000);
  const m2 = createMetrics(2000);
  m1.requestedDocs = 11;
  m2.requestedDocs = 4;
  const e1 = buildApiEvent({
    env: "staging",
    requestId: "r1",
    method: "POST",
    pathname: "/v1/sports/football/matches/secretMatchId/events",
    status: 200,
    metrics: m1,
    nowMs: 1050,
  });
  const e2 = buildApiEvent({
    env: "staging",
    requestId: "r2",
    method: "GET",
    pathname: "/v1/sports/cricket/operations/secretIdemKey",
    status: 403,
    errorCode: "forbidden",
    metrics: m2,
    nowMs: 2020,
  });
  assert.equal(e1.requestedDocs, 11);
  assert.equal(e1.route, "/sports/:sport/matches/:id/events");
  assert.ok(!JSON.stringify(e1).includes("secretMatchId"));
  assert.equal(e2.requestedDocs, 4);
  assert.equal(e2.errorCategory, "forbidden");
  assert.ok(!JSON.stringify(e2).includes("secretIdemKey"));

  // Throwing sink must never crash request handling.
  assert.doesNotThrow(() =>
    emitEvent(e1, () => {
      throw new Error("sink down");
    }),
  );
  const worker = api("staging", () => {
    throw new Error("sink down");
  });
  const res = await worker.fetch(new Request("https://api.example/health"), {
    ARENA_ENV: "staging",
    FIREBASE_PROJECT_ID: "arenaflow-staging",
    FIRESTORE_DATABASE_ID: "(default)",
  });
  assert.equal(res.status, 200);
  assert.ok(res.headers.get("x-request-id"));

  // Scheduler disabled event uses allowlisted schema.
  const schedEvents: Record<string, unknown>[] = [];
  const sw = schedulerWorker("staging", (ev) => schedEvents.push(ev));
  await sw.scheduled({ scheduledTime: 1234 }, { SCHEDULER_ENABLED: "false" });
  assert.equal(schedEvents.length, 1);
  assert.equal(schedEvents[0].event, "scheduler_disabled");
  assert.equal(schedEvents[0].errorCode, "none");

  const errEv = buildSchedulerEvent({
    env: "staging",
    event: "scheduler_error",
    errorCode: "secret database password",
  });
  assert.equal(errEv.errorCode, "unavailable");
});

test("6G.3: alert evaluator fires, deduplicates, and emits recovery transitions", () => {
  const sink = createMemoryAlertSink();
  const firing = evaluateAlerts({
    env: "staging",
    unauthorizedDisclosures: 1,
    integrityFindings: 2,
    totalRequests5m: 40,
    serverErrors5m: 4,
    dailyBudgetRatio: 0.88,
    missedSchedulerRuns: 3,
    oldestOverdueMs: 180_000,
    baselineAuthOrRateErrors: 5,
    currentAuthOrRateErrors: 30,
  });
  sink.receive(firing);
  const firstCount = sink.delivered.length;
  assert.equal(sink.active.size, 8); // 70% + 85% + breach + integrity + outage + missed + overdue + abuse

  // Repeating identical firing signals deduplicates (zero new deliveries).
  sink.receive(firing);
  assert.equal(sink.delivered.length, firstCount);

  // Healthy state resolves all active alerts and emits recovery transitions.
  const recovered = evaluateAlerts({
    env: "staging",
    totalRequests5m: 40,
    serverErrors5m: 0,
    dailyBudgetRatio: 0.2,
  });
  sink.receive(recovered);
  assert.equal(sink.active.size, 0);
  assert.equal(sink.delivered.length, firstCount * 2);
  assert.ok(sink.delivered.slice(firstCount).every((s) => s.state === "resolved"));
});

test("6G.4: read-only inspector detects corrupt fixtures and reports inconclusive on live version drift", async () => {
  // Roster corruptions.
  const badRoster = inspectRosterData({
    playerCount: 3,
    players: [
      { id: "p1", data: { jerseyNumber: 7 } },
      { id: "p2", data: { jerseyNumber: 7 } },
    ],
    jerseySlots: [{ id: "9", data: { playerId: "p9" } }],
  });
  assert.ok(badRoster.includes("count mismatch"));
  assert.ok(badRoster.includes("duplicate jersey 7"));
  assert.ok(badRoster.includes("invalid reservation 9"));

  // Competition corruptions: invalid fixture count, private leak on public fixture, broken next link.
  const docs = new Map<string, Record<string, unknown>>([
    [
      "sports/football/tournaments/cup1",
      { drawStatus: "committed", bracketPublished: true, bracketVersion: 1, competitionStatus: "active" },
    ],
    [
      "publicEvents/football_cup1",
      { bracketPublished: true, bracketVersion: 2 },
    ],
    [
      "sports/football/tournaments/cup1/draws/1",
      {
        fixtureIds: ["f1", "f2"],
        entrants: [
          { teamId: "t1", registrationId: "r1", rosterVersion: 1 },
          { teamId: "t2", registrationId: "r2", rosterVersion: 1 },
          { teamId: "t3", registrationId: "r3", rosterVersion: 1 },
          { teamId: "t3", registrationId: "r4", rosterVersion: 0 },
        ],
      },
    ],
    [
      "sports/football/matches/f1",
      { version: 2, status: "ready", hasStarted: true, eventSeq: 0, next: { matchId: "missing", side: "home" } },
    ],
    [
      "sports/football/tournaments/cup1/fixtureSummaries/f1",
      { version: 1, status: "waiting" },
    ],
    [
      "sports/football/publicFixtures/f1",
      { version: 1, scorerUid: "leaked" },
    ],
    [
      "sports/football/matches/f2",
      { version: 1, status: "waiting", eventSeq: 0 },
    ],
    [
      "sports/football/tournaments/cup1/fixtureSummaries/f2",
      { version: 1, status: "waiting" },
    ],
  ]);
  const reader: InspectorReader = {
    getDoc: async (p) => docs.get(p),
    listCollection: async () => [],
  };
  const res = await inspectCompetitionReadOnly(reader, "football", "cup1");
  assert.equal(res.status, "issues");
  assert.ok(res.errors.some((e) => e.includes("duplicate entrant")));
  assert.ok(res.errors.some((e) => e.includes("invalid fixture count")));
  assert.ok(res.errors.some((e) => e.includes("stale organizer summary")));
  assert.ok(res.errors.some((e) => e.includes("started match reverted")));
  assert.ok(res.errors.some((e) => e.includes("private field leaked")));
  assert.ok(res.errors.some((e) => e.includes("broken next link")));
  assert.ok(res.errors.some((e) => e.includes("stale listing bracket state")));

  // Live-match mid-scan version change -> inconclusive (not false positive!).
  let matchReads = 0;
  const liveDocs = new Map<string, Record<string, unknown>>([
    ["sports/football/tournaments/live1", { drawStatus: "committed", bracketPublished: true, bracketVersion: 1 }],
    ["publicEvents/football_live1", { bracketPublished: true, bracketVersion: 1 }],
    [
      "sports/football/tournaments/live1/draws/1",
      { fixtureIds: ["m1"], entrants: [{ teamId: "a", registrationId: "r1", rosterVersion: 1 }, { teamId: "b", registrationId: "r2", rosterVersion: 1 }] },
    ],
    ["sports/football/tournaments/live1/fixtureSummaries/m1", { version: 3, status: "inProgress" }],
    ["sports/football/publicFixtures/m1", { version: 3 }],
  ]);
  const liveReader: InspectorReader = {
    getDoc: async (p) => {
      if (p === "sports/football/matches/m1") {
        matchReads++;
        return { version: matchReads === 1 ? 3 : 4, status: "inProgress", eventSeq: 2 };
      }
      return liveDocs.get(p);
    },
    listCollection: async (): Promise<DocSnapshot[]> => [],
  };
  const liveRes = await inspectCompetitionReadOnly(liveReader, "football", "live1");
  assert.equal(liveRes.status, "inconclusive");
  assert.deepEqual(liveRes.inconclusiveMatches, ["m1"]);
  assert.equal(liveRes.errors.length, 0);
});

test("6G.5: maintenance controls block mutations, allow safe reads, ignore request overrides, and fail closed", async () => {
  // Env flag pauses POST/PUT/PATCH, allows GET health & receipts.
  assert.throws(
    () =>
      checkMaintenancePolicy({
        method: "POST",
        pathname: "/v1/sports/football/matches/m1/events",
        envFlag: "true",
      }),
    (e: unknown) => e instanceof Failure && e.status === 503 && e.message === "maintenance_paused",
  );
  assert.doesNotThrow(() =>
    checkMaintenancePolicy({
      method: "GET",
      pathname: "/v1/sports/football/operations/key1",
      envFlag: "true",
    }),
  );

  // Per-tournament pause blocks only the paused tournament.
  assert.throws(
    () =>
      checkMaintenancePolicy({
        method: "POST",
        pathname: "/v1/sports/cricket/tournaments/pausedCup/open",
        controlDoc: { pausedTournaments: ["pausedCup"] },
      }),
    (e: unknown) => e instanceof Failure && e.status === 503 && e.message === "tournament_paused",
  );
  assert.doesNotThrow(() =>
    checkMaintenancePolicy({
      method: "POST",
      pathname: "/v1/sports/cricket/tournaments/otherCup/open",
      controlDoc: { pausedTournaments: ["pausedCup"] },
    }),
  );

  // Expired maintenance window auto-clears.
  const now = new Date("2026-12-22T12:00:00Z");
  assert.doesNotThrow(() =>
    checkMaintenancePolicy({
      method: "POST",
      pathname: "/v1/sports/football/tournaments/c1/close",
      controlDoc: { apiMutationsPaused: true, expiresAt: new Date(now.getTime() - 1000) },
      now,
    }),
  );

  // Control-lookup failure fails closed with 503 maintenance_paused.
  const failEnv: Env = {
    project: "demo-arenaflow",
    IDENTITY: { fetch: async () => new Response(null, { status: 403 }) },
    STORE: {
      fetch: async () => new Response(JSON.stringify({ error: { status: "UNAVAILABLE" } }), { status: 503 }),
    },
  };
  await assert.rejects(
    () =>
      enforceMaintenance(failEnv, "POST", "/v1/sports/football/tournaments/c1/close", "false", {
        checkDoc: true,
      }),
    (e: unknown) => e instanceof Failure && e.status === 503 && e.message === "maintenance_paused",
  );

  // Control doc read returning apiMutationsPaused=true blocks mutation.
  const root = documentRoot("demo-arenaflow");
  const pausedEnv: Env = {
    project: "demo-arenaflow",
    IDENTITY: { fetch: async () => new Response(null, { status: 403 }) },
    STORE: {
      fetch: async (req) => {
        const m = new URL(req.url).pathname.slice(1);
        if (m === "beginTransaction") return Response.json({ transaction: "t1" });
        if (m === "rollback") return Response.json({});
        return Response.json([
          { found: { name: `${root}/${MAINTENANCE_PATH}`, fields: encodeFields({ apiMutationsPaused: true }) } },
        ]);
      },
    },
  };
  await assert.rejects(
    () =>
      enforceMaintenance(pausedEnv, "POST", "/v1/sports/football/tournaments/c1/close", "false", {
        checkDoc: true,
      }),
    (e: unknown) => e instanceof Failure && e.status === 503 && e.message === "maintenance_paused",
  );
});
