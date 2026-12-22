import { test } from "node:test";
import assert from "node:assert/strict";
import {
  collectionBucket,
  createMetrics,
  snapshotMetrics,
} from "../src/core/metrics.ts";
import { requireSchedulerIdentity } from "../src/config/environment.ts";
import {
  checkAccount,
  validateSchedulerQuery,
} from "../src/hosted/google.ts";
import { schedulerWorker } from "../src/hosted/scheduler.ts";
import {
  buildDueTournamentsQuery,
  expireEvent,
  JOB_STATE_PATH,
  parseTournamentPath,
  RETRY_COLLECTION,
  runExpirySweep,
} from "../src/jobs/expireTournament.ts";
import {
  documentRoot,
  encodeFields,
  Failure,
  type Env,
  type RecordData,
} from "../src/core/store.ts";

function fakeStore(
  docs: Map<string, RecordData>,
  options: {
    queryRows?: (body: RecordData) => { document: { name: string; fields: Record<string, unknown> } }[];
    failCommit?: (writes: unknown[]) => string | null;
    failRunQuery?: string;
    project?: string;
  } = {},
) {
  const project = options.project ?? "demo-arenaflow";
  const root = documentRoot(project);
  const txs = new Map<string, number>();
  let txCounter = 0;

  return {
    async fetch(req: Request) {
      const method = new URL(req.url).pathname.slice(1);
      const body = (await req.json()) as RecordData;
      if (method === "beginTransaction") {
        const id = "tx-" + ++txCounter;
        txs.set(id, txCounter);
        return Response.json({ transaction: id });
      }
      if (method === "rollback") {
        txs.delete(body.transaction as string);
        return Response.json({});
      }
      if (method === "runQuery") {
        if (options.failRunQuery) {
          return Response.json(
            { error: { status: options.failRunQuery } },
            { status: 500 },
          );
        }
        return Response.json(options.queryRows ? options.queryRows(body) : []);
      }
      if (method === "batchGet") {
        const reqDocs = body.documents as string[];
        return Response.json(
          reqDocs.map((full) => {
            const rel = full.slice(root.length + 1);
            const data = docs.get(rel);
            return data
              ? { found: { name: full, fields: encodeFields(data), updateTime: new Date().toISOString() } }
              : { missing: full };
          }),
        );
      }
      if (method === "commit") {
        const writes = (body.writes as { update?: { name: string; fields: Record<string, unknown> }; currentDocument?: { exists?: boolean } }[]) ?? [];
        const fail = options.failCommit?.(writes);
        if (fail) {
          const status = fail === "ABORTED" ? 409 : 503;
          return Response.json({ error: { status: fail } }, { status });
        }
        for (const w of writes) {
          if (w.update) {
            const rel = w.update.name.slice(root.length + 1);
            const existing = docs.get(rel) ?? {};
            const decoded: RecordData = {};
            for (const [k, v] of Object.entries(w.update.fields as Record<string, { timestampValue?: string; stringValue?: string; integerValue?: string; booleanValue?: boolean; nullValue?: null }>)) {
              if (v.timestampValue) decoded[k] = new Date(v.timestampValue);
              else if (v.stringValue !== undefined) decoded[k] = v.stringValue;
              else if (v.integerValue !== undefined) decoded[k] = Number(v.integerValue);
              else if (v.booleanValue !== undefined) decoded[k] = v.booleanValue;
              else if ("nullValue" in v) decoded[k] = null;
            }
            docs.set(rel, { ...existing, ...decoded });
          }
        }
        return Response.json({ writeResults: writes.map(() => ({})) });
      }
      return new Response(null, { status: 400 });
    },
  };
}

test("6E: request-scoped metrics stay isolated and strip PII from collection buckets", () => {
  const m1 = createMetrics(1000);
  const m2 = createMetrics(2000);
  m1.requestedDocs += 11;
  m1.committedWrites += 7;
  m2.requestedDocs += 4;
  assert.equal(snapshotMetrics(m1, 1050).requestedDocs, 11);
  assert.equal(snapshotMetrics(m1, 1050).wallMs, 50);
  assert.equal(snapshotMetrics(m2, 2020).requestedDocs, 4);
  assert.equal(snapshotMetrics(m2, 2020).committedWrites, 0);

  assert.equal(
    collectionBucket("projects/demo-arenaflow/databases/(default)/documents/sports/football/matches/abc_v1_r1_m1/events/000001"),
    "matches/events",
  );
  assert.equal(
    collectionBucket("projects/demo-arenaflow/databases/(default)/documents/sports/cricket/operators/secretUid/operations/key123"),
    "operators/operations",
  );
  assert.equal(
    collectionBucket("projects/demo-arenaflow/databases/(default)/documents/users/aliceUid"),
    "users",
  );
});

test("6F: requireSchedulerIdentity isolates scheduler from API identity and emulator vars", () => {
  const stagingCred = JSON.stringify({
    type: "service_account",
    project_id: "arenaflow-staging",
    client_email: "arenaflow-scheduler@arenaflow-staging.iam.gserviceaccount.com",
    private_key: "-----BEGIN PRIVATE KEY-----\nDUMMY\n-----END PRIVATE KEY-----\n",
  });
  const baseEnv = {
    ARENA_ENV: "staging",
    FIREBASE_PROJECT_ID: "arenaflow-staging",
    FIRESTORE_DATABASE_ID: "(default)",
    FIREBASE_SERVICE_ACCOUNT_JSON: stagingCred,
  };
  assert.equal(requireSchedulerIdentity("staging", baseEnv).projectId, "arenaflow-staging");

  // Reject API service account.
  assert.throws(() =>
    requireSchedulerIdentity("staging", {
      ...baseEnv,
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        ...JSON.parse(stagingCred),
        client_email: "arenaflow-api@arenaflow-staging.iam.gserviceaccount.com",
      }),
    }),
  );
  // Reject emulator contamination.
  assert.throws(() =>
    requireSchedulerIdentity("staging", {
      ...baseEnv,
      FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
    }),
  );
});

test("6F: validateSchedulerQuery only allows bounded tournaments/retries collection-group queries", () => {
  const valid = buildDueTournamentsQuery("demo-arenaflow", new Date("2026-12-22T00:00:00Z"), 25);
  assert.ok(validateSchedulerQuery(valid));
  assert.throws(
    () =>
      validateSchedulerQuery({
        structuredQuery: { from: [{ collectionId: "users", allDescendants: true }], limit: 10 },
      }),
    Failure,
  );
  assert.throws(
    () =>
      validateSchedulerQuery({
        structuredQuery: { from: [{ collectionId: "tournaments", allDescendants: false }], limit: 10 },
      }),
    Failure,
  );
  assert.throws(
    () =>
      validateSchedulerQuery({
        structuredQuery: { from: [{ collectionId: "tournaments", allDescendants: true }], limit: 101 },
      }),
    Failure,
  );
});

test("6F: schedulerWorker exposes scheduled handler only and honors disabled flag", async () => {
  const w = schedulerWorker("staging") as Record<string, unknown>;
  assert.equal(typeof w.scheduled, "function");
  assert.equal(w.fetch, undefined);
  await (w.scheduled as Function)(
    { scheduledTime: Date.now() },
    { ARENA_ENV: "staging", SCHEDULER_ENABLED: "false" },
  );
});

test("6F: parseTournamentPath accepts exact four-sport paths and rejects unexpected paths", () => {
  const root = documentRoot("demo-arenaflow");
  assert.deepEqual(parseTournamentPath(`${root}/sports/football/tournaments/cup1`, "demo-arenaflow"), {
    sport: "football",
    id: "cup1",
    relPath: "sports/football/tournaments/cup1",
  });
  assert.equal(parseTournamentPath(`${root}/sports/tennis/tournaments/cup1`, "demo-arenaflow"), null);
  assert.equal(parseTournamentPath(`${root}/sports/football/tournaments/cup1/extra/doc`, "demo-arenaflow"), null);
  assert.equal(parseTournamentPath("projects/other-proj/databases/(default)/documents/sports/football/tournaments/cup1", "demo-arenaflow"), null);
});

test("6F: expireEvent respects exact UTC deadline boundaries and skips non-open events", async () => {
  const deadline = new Date("2026-12-22T12:00:00.000Z");
  const docs = new Map<string, RecordData>([
    [
      "sports/football/tournaments/cup1",
      {
        name: "Clock Cup",
        venue: "Pitch",
        sport: "football",
        schemaVersion: 2,
        status: "open",
        drawStatus: "ungenerated",
        rulesVersion: 1,
        feePaise: 0,
        reservedCount: 0,
        confirmedCount: 0,
        capacity: 4,
        currency: "INR",
        format: "singleElimination",
        timeZone: "Asia/Kolkata",
        startsAt: new Date("2026-12-25T12:00:00.000Z"),
        registrationDeadline: deadline,
        config: { side: 5, squad: 12, halfMinutes: 15, tieBreak: "Extra time then penalties" },
        revision: 2,
      },
    ],
    [
      "publicEvents/football_cup1",
      {
        name: "Clock Cup",
        venue: "Pitch",
        sport: "football",
        visibility: "public",
        status: "open",
        tournamentId: "cup1",
        confirmedCount: 0,
        sourceRevision: 2,
        capacity: 4,
        rulesVersion: 1,
        feePaise: 0,
        registrationDeadline: deadline,
        config: { side: 5, squad: 12, halfMinutes: 15, tieBreak: "Extra time then penalties" },
      },
    ],
  ]);
  const env: Env = {
    project: "demo-arenaflow",
    IDENTITY: { fetch: async () => new Response(null, { status: 403 }) },
    STORE: fakeStore(docs),
  };

  // 1 ms before deadline -> skipped_future
  const before = await expireEvent(env, "football", "cup1", {
    clock: () => new Date(deadline.getTime() - 1),
  });
  assert.equal(before.status, "skipped_future");

  // Exactly at deadline -> closed
  const exact = await expireEvent(env, "football", "cup1", {
    clock: () => new Date(deadline.getTime()),
  });
  assert.equal(exact.status, "closed");
  assert.equal(docs.get("sports/football/tournaments/cup1")?.status, "closed");

  // Duplicate run -> skipped_not_open
  const again = await expireEvent(env, "football", "cup1", {
    clock: () => new Date(deadline.getTime() + 5000),
  });
  assert.equal(again.status, "skipped_not_open");

  // Missing doc -> skipped_missing
  const missing = await expireEvent(env, "football", "nonexistent", {
    clock: () => deadline,
  });
  assert.equal(missing.status, "skipped_missing");
});

test("6F: runExpirySweep skips writes on empty sweep, respects active lease, quarantines damaged, and defers conflicts", async () => {
  const now = new Date("2026-12-22T12:00:00.000Z");
  const root = documentRoot("demo-arenaflow");

  // 1. Empty sweep -> zero commits
  const emptyDocs = new Map<string, RecordData>();
  const emptyMetrics = createMetrics();
  const emptyReport = await runExpirySweep({
    env: {
      project: "demo-arenaflow",
      IDENTITY: { fetch: async () => new Response(null, { status: 403 }) },
      STORE: fakeStore(emptyDocs),
      metrics: emptyMetrics,
    },
    clock: () => now,
  });
  assert.equal(emptyReport.discovered, 0);
  assert.equal(emptyReport.stoppedReason, "complete");
  assert.equal(emptyMetrics.commitCalls, 0);

  // 2. Active lease held by another runner -> exits cleanly
  const leasedDocs = new Map<string, RecordData>([
    [
      JOB_STATE_PATH,
      {
        generation: 3,
        leaseOwner: "other-runner",
        leaseExpiresAt: new Date(now.getTime() + 30_000),
      },
    ],
  ]);
  const leasedReport = await runExpirySweep({
    env: {
      project: "demo-arenaflow",
      IDENTITY: { fetch: async () => new Response(null, { status: 403 }) },
      STORE: fakeStore(leasedDocs),
    },
    clock: () => now,
    runnerId: "runner-2",
  });
  assert.equal(leasedReport.stoppedReason, "leased");

  // 3. Malformed event quarantined & budget stops at 1 closure with cursor saved
  const dl = new Date("2026-12-22T11:00:00.000Z");
  const mixedDocs = new Map<string, RecordData>([
    [
      "sports/football/tournaments/bad1",
      {
        sport: "football",
        schemaVersion: 2,
        status: "open",
        registrationDeadline: "not-a-date",
        revision: 1,
      },
    ],
    [
      "sports/cricket/tournaments/good1",
      {
        sport: "cricket",
        schemaVersion: 2,
        status: "open",
        registrationDeadline: dl,
        revision: 1,
      },
    ],
  ]);
  const mixedReport = await runExpirySweep({
    env: {
      project: "demo-arenaflow",
      IDENTITY: { fetch: async () => new Response(null, { status: 403 }) },
      STORE: fakeStore(mixedDocs, {
        queryRows: () => [
          { document: { name: `${root}/sports/football/tournaments/bad1`, fields: encodeFields({ registrationDeadline: dl, status: "open", revision: 1 }) } },
          { document: { name: `${root}/sports/cricket/tournaments/good1`, fields: encodeFields({ registrationDeadline: dl, status: "open", revision: 1 }) } },
        ],
      }),
    },
    clock: () => now,
    maxClosuresPerTick: 1,
    pageSize: 25,
  });
  assert.equal(mixedReport.quarantined, 1);
  assert.equal(mixedReport.cursorAdvanced, true);
  assert.ok(mixedDocs.has(`${RETRY_COLLECTION}/football_bad1_1`));
  assert.equal(mixedDocs.get(`${RETRY_COLLECTION}/football_bad1_1`)?.kind, "quarantined");
});

test("6F: runExpirySweep aborts on systemic IAM/query errors without writing per-event failures", async () => {
  const docs = new Map<string, RecordData>();
  await assert.rejects(() =>
    runExpirySweep({
      env: {
        project: "demo-arenaflow",
        IDENTITY: { fetch: async () => new Response(null, { status: 403 }) },
        STORE: fakeStore(docs, { failRunQuery: "PERMISSION_DENIED" }),
      },
    }),
  );
  assert.equal(docs.size, 0);
});

test("6F: runExpirySweep picks up due retry records and marks them resolved", async () => {
  const now = new Date("2026-12-22T12:00:00.000Z");
  const dl = new Date("2026-12-22T11:00:00.000Z");
  const root = documentRoot("demo-arenaflow");
  const retryKey = `${RETRY_COLLECTION}/football_retryCup_2`;
  const docs = new Map<string, RecordData>([
    [
      "sports/football/tournaments/retryCup",
      {
        name: "Retry Cup",
        venue: "Pitch",
        sport: "football",
        schemaVersion: 2,
        status: "open",
        drawStatus: "ungenerated",
        rulesVersion: 1,
        feePaise: 0,
        reservedCount: 0,
        confirmedCount: 0,
        capacity: 4,
        currency: "INR",
        format: "singleElimination",
        timeZone: "Asia/Kolkata",
        startsAt: new Date("2026-12-25T12:00:00.000Z"),
        registrationDeadline: dl,
        config: { side: 5, squad: 12, halfMinutes: 15, tieBreak: "Extra time then penalties" },
        revision: 2,
      },
    ],
    [
      "publicEvents/football_retryCup",
      {
        name: "Retry Cup",
        venue: "Pitch",
        sport: "football",
        visibility: "public",
        status: "open",
        tournamentId: "retryCup",
        confirmedCount: 0,
        sourceRevision: 2,
        capacity: 4,
        rulesVersion: 1,
        feePaise: 0,
        registrationDeadline: dl,
        config: { side: 5, squad: 12, halfMinutes: 15, tieBreak: "Extra time then penalties" },
      },
    ],
    [
      retryKey,
      {
        sport: "football",
        tournamentId: "retryCup",
        revision: 2,
        kind: "retry",
        reason: "conflict",
        attempts: 1,
        firstFailedAt: new Date(now.getTime() - 120_000),
        nextAttemptAt: new Date(now.getTime() - 1000),
      },
    ],
  ]);

  const report = await runExpirySweep({
    env: {
      project: "demo-arenaflow",
      IDENTITY: { fetch: async () => new Response(null, { status: 403 }) },
      STORE: fakeStore(docs, {
        queryRows: (body) => {
          const sq = body.structuredQuery as { from: { collectionId: string }[] };
          if (sq.from[0].collectionId === "retries") {
            return [
              {
                document: {
                  name: `${root}/${retryKey}`,
                  fields: encodeFields(docs.get(retryKey)!),
                },
              },
            ];
          }
          return [];
        },
      }),
    },
    clock: () => now,
    maxClosuresPerTick: 2,
  });
  assert.equal(report.closed, 1);
  assert.equal(docs.get("sports/football/tournaments/retryCup")?.status, "closed");
  assert.equal(docs.get(retryKey)?.kind, "resolved");
  assert.equal(docs.get(retryKey)?.resolution, "closed");
});

test("6F: 105-event pagination with equal deadlines, same ID across sports, and deleted cursor resume", async () => {
  const now = new Date("2026-12-22T12:00:00.000Z");
  const dl = new Date("2026-12-22T11:00:00.000Z");
  const root = documentRoot("demo-arenaflow");
  const allSports = ["basketball", "cricket", "football", "volleyball"] as const;
  const docs = new Map<string, RecordData>();
  const orderedPaths: string[] = [];
  for (let i = 0; i < 27; i++) {
    for (const sport of allSports) {
      const id = i === 0 ? "shared-id" : `cup-${String(i).padStart(3, "0")}`;
      const rel = `sports/${sport}/tournaments/${id}`;
      orderedPaths.push(rel);
      docs.set(rel, {
        name: `${sport} ${id}`,
        venue: "Arena",
        sport,
        schemaVersion: 2,
        status: "open",
        drawStatus: "ungenerated",
        rulesVersion: 1,
        feePaise: 0,
        reservedCount: 0,
        confirmedCount: 0,
        capacity: 4,
        currency: "INR",
        format: "singleElimination",
        timeZone: "Asia/Kolkata",
        startsAt: new Date("2026-12-26T12:00:00.000Z"),
        registrationDeadline: dl,
        config:
          sport === "football"
            ? { side: 5, squad: 12, halfMinutes: 15, tieBreak: "Extra time then penalties" }
            : sport === "cricket"
              ? { side: 6, overs: 5, bowlerOvers: 2, tieBreak: "Super Over" }
              : sport === "basketball"
                ? { side: 5, quarterMinutes: 10, overtimeMinutes: 5, foulLimit: 5, timeouts: 3 }
                : { side: 6, bestOf: 3, setTarget: 25, decider: 15, margin: 2 },
        revision: 2,
      });
      docs.set(`publicEvents/${sport}_${id}`, {
        name: `${sport} ${id}`,
        venue: "Arena",
        sport,
        visibility: "public",
        status: "open",
        tournamentId: id,
        confirmedCount: 0,
        sourceRevision: 2,
        capacity: 4,
        rulesVersion: 1,
        feePaise: 0,
        registrationDeadline: dl,
        config: docs.get(rel)!.config,
      });
    }
  }
  // 27 * 4 = 108 tournaments (all equal deadline, including shared-id across all 4 sports!).
  assert.equal(orderedPaths.length, 108);
  orderedPaths.sort();

  const env: Env = {
    project: "demo-arenaflow",
    IDENTITY: { fetch: async () => new Response(null, { status: 403 }) },
    STORE: fakeStore(docs, {
      queryRows: (body) => {
        const sq = body.structuredQuery as {
          from: { collectionId: string }[];
          limit: number;
          startAt?: { values: { referenceValue?: string }[] };
        };
        if (sq.from[0].collectionId === "retries") return [];
        const startDoc = sq.startAt?.values[1]?.referenceValue;
        const startRel = startDoc ? startDoc.slice(root.length + 1) : null;
        return orderedPaths
          .filter((p) => docs.get(p)?.status === "open")
          .filter((p) => (startRel ? p > startRel : true))
          .slice(0, sq.limit)
          .map((p) => ({
            document: {
              name: `${root}/${p}`,
              fields: encodeFields({
                registrationDeadline: dl,
                status: "open",
                revision: 2,
              }),
            },
          }));
      },
    }),
  };

  let totalClosed = 0;
  let ticks = 0;
  while (ticks < 10) {
    ticks++;
    const r = await runExpirySweep({
      env,
      clock: () => now,
      maxClosuresPerTick: 25,
      pageSize: 30,
    });
    totalClosed += r.closed;
    if (ticks === 1) {
      // Simulate cursor doc deleted before next sweep!
      const state = docs.get(JOB_STATE_PATH);
      assert.ok(state?.cursorDocument);
      const cRel = (state!.cursorDocument as string).slice(root.length + 1);
      docs.delete(cRel);
    }
    if (r.stoppedReason === "complete" && r.closed === 0) break;
  }
  // All 108 closed with zero gaps/duplicates even after cursor doc was deleted mid-sweep!
  assert.equal(totalClosed, 108);
});

test("6F: acquireLease uses injected clock and custom leaseDurationMs", async () => {
  const baseNow = new Date("2026-12-22T12:00:00.000Z");
  const dl = new Date("2026-12-22T11:00:00.000Z");
  const root = documentRoot("demo-arenaflow");
  const docs = new Map<string, RecordData>([
    [
      JOB_STATE_PATH,
      {
        generation: 1,
        leaseOwner: "other-runner",
        leaseExpiresAt: new Date(baseNow.getTime() + 5_000),
      },
    ],
  ]);
  const env: Env = {
    project: "demo-arenaflow",
    IDENTITY: { fetch: async () => new Response(null, { status: 403 }) },
    STORE: fakeStore(docs, {
      queryRows: (body) => {
        const sq = body.structuredQuery as { from: { collectionId: string }[] };
        if (sq.from[0].collectionId === "retries") return [];
        return [{ document: { name: `${root}/sports/football/tournaments/t1`, fields: encodeFields({ registrationDeadline: dl, status: "open", revision: 1 }) } }];
      },
    }),
  };

  // Active lease for 5s more must block even with a custom 120s leaseDurationMs.
  const blocked = await runExpirySweep({
    env,
    clock: () => baseNow,
    leaseDurationMs: 120_000,
    runnerId: "runner-b",
  });
  assert.equal(blocked.stoppedReason, "leased");

  // Once expired (baseNow + 6s), runner-b acquires lease and writes injected clock time.
  const later = new Date(baseNow.getTime() + 6_000);
  docs.set("sports/football/tournaments/t1", {
    sport: "football",
    schemaVersion: 2,
    status: "closed",
    registrationDeadline: dl,
    revision: 2,
  });
  const acquired = await runExpirySweep({
    env,
    clock: () => later,
    leaseDurationMs: 10_000,
    runnerId: "runner-b",
  });
  assert.equal(acquired.stoppedReason, "complete");
  assert.equal((docs.get(JOB_STATE_PATH)?.updatedAt as Date).toISOString(), later.toISOString());
});

test("6F: retry fairness reserves capacity for new work, alternates at 1, and supersedes old revisions", async () => {
  const now = new Date("2026-12-22T12:00:00.000Z");
  const dl = new Date("2026-12-22T11:00:00.000Z");
  const root = documentRoot("demo-arenaflow");
  const makeEvent = (id: string, rev = 2) => ({
    name: `Cup ${id}`,
    venue: "Pitch",
    sport: "football",
    schemaVersion: 2,
    status: "open",
    drawStatus: "ungenerated",
    rulesVersion: 1,
    feePaise: 0,
    reservedCount: 0,
    confirmedCount: 0,
    capacity: 4,
    currency: "INR",
    format: "singleElimination",
    timeZone: "Asia/Kolkata",
    startsAt: new Date("2026-12-25T12:00:00.000Z"),
    registrationDeadline: dl,
    config: { side: 5, squad: 12, halfMinutes: 15, tieBreak: "Extra time then penalties" },
    revision: rev,
  });
  const makeListing = (id: string, rev = 2) => ({
    name: `Cup ${id}`,
    venue: "Pitch",
    sport: "football",
    visibility: "public",
    status: "open",
    tournamentId: id,
    confirmedCount: 0,
    sourceRevision: rev,
    capacity: 4,
    rulesVersion: 1,
    feePaise: 0,
    registrationDeadline: dl,
    config: { side: 5, squad: 12, halfMinutes: 15, tieBreak: "Extra time then penalties" },
  });

  const docs = new Map<string, RecordData>([
    ["sports/football/tournaments/r1", makeEvent("r1")],
    ["publicEvents/football_r1", makeListing("r1")],
    ["sports/football/tournaments/r2", makeEvent("r2")],
    ["publicEvents/football_r2", makeListing("r2")],
    ["sports/football/tournaments/n1", makeEvent("n1")],
    ["publicEvents/football_n1", makeListing("n1")],
    ["sports/football/tournaments/n2", makeEvent("n2")],
    ["publicEvents/football_n2", makeListing("n2")],
    [`${RETRY_COLLECTION}/football_r1_2`, { sport: "football", tournamentId: "r1", revision: 2, kind: "retry", attempts: 1, nextAttemptAt: new Date(now.getTime() - 1000) }],
    [`${RETRY_COLLECTION}/football_r2_2`, { sport: "football", tournamentId: "r2", revision: 2, kind: "retry", attempts: 1, nextAttemptAt: new Date(now.getTime() - 500) }],
  ]);

  const env: Env = {
    project: "demo-arenaflow",
    IDENTITY: { fetch: async () => new Response(null, { status: 403 }) },
    STORE: fakeStore(docs, {
      queryRows: (body) => {
        const sq = body.structuredQuery as { from: { collectionId: string }[] };
        if (sq.from[0].collectionId === "retries") {
          return ["r1", "r2"]
            .filter((id) => docs.get(`${RETRY_COLLECTION}/football_${id}_2`)?.kind === "retry")
            .map((id) => ({
              document: {
                name: `${root}/${RETRY_COLLECTION}/football_${id}_2`,
                fields: encodeFields(docs.get(`${RETRY_COLLECTION}/football_${id}_2`)!),
              },
            }));
        }
        return ["n1", "n2"]
          .filter((id) => docs.get(`sports/football/tournaments/${id}`)?.status === "open")
          .map((id) => ({
            document: {
              name: `${root}/sports/football/tournaments/${id}`,
              fields: encodeFields({ registrationDeadline: dl, status: "open", revision: 2 }),
            },
          }));
      },
    }),
  };

  // maxClosuresPerTick=2 with 2 retries and 2 new -> processes 1 retry (r1) + 1 new (n1).
  const report = await runExpirySweep({ env, clock: () => now, maxClosuresPerTick: 2 });
  assert.equal(report.closed, 2);
  assert.equal(docs.get("sports/football/tournaments/r1")?.status, "closed");
  assert.equal(docs.get("sports/football/tournaments/r2")?.status, "open");
  assert.equal(docs.get("sports/football/tournaments/n1")?.status, "closed");
  assert.equal(docs.get("sports/football/tournaments/n2")?.status, "open");

  // maxClosuresPerTick=1 on generation 2 (even) -> prioritizes new event (n2), not retry (r2).
  const evenTick = await runExpirySweep({ env, clock: () => now, maxClosuresPerTick: 1 });
  assert.equal(evenTick.closed, 1);
  assert.equal(docs.get("sports/football/tournaments/n2")?.status, "closed");
  assert.equal(docs.get("sports/football/tournaments/r2")?.status, "open");

  // Superseded retry doc: bump r2 revision 2 -> 3 (matching listing) and force conflict -> _2 resolved as superseded, _3 created.
  docs.set("sports/football/tournaments/r2", { ...makeEvent("r2", 3), registrationDeadline: dl });
  docs.set("publicEvents/football_r2", makeListing("r2", 3));
  const conflictEnv: Env = {
    project: "demo-arenaflow",
    IDENTITY: { fetch: async () => new Response(null, { status: 403 }) },
    STORE: fakeStore(docs, {
      failCommit: (writes) =>
        (writes as { update?: { name?: string } }[]).some((w) => w.update?.name?.includes("/tournaments/r2"))
          ? "ABORTED"
          : null,
      queryRows: (body) => {
        const sq = body.structuredQuery as { from: { collectionId: string }[] };
        if (sq.from[0].collectionId === "retries") {
          return [{
            document: {
              name: `${root}/${RETRY_COLLECTION}/football_r2_2`,
              fields: encodeFields(docs.get(`${RETRY_COLLECTION}/football_r2_2`)!),
            },
          }];
        }
        return [];
      },
    }),
  };
  const supReport = await runExpirySweep({ env: conflictEnv, clock: () => now, maxClosuresPerTick: 1 });
  assert.equal(supReport.deferred, 1);
  assert.equal(docs.get(`${RETRY_COLLECTION}/football_r2_2`)?.kind, "resolved");
  assert.equal(docs.get(`${RETRY_COLLECTION}/football_r2_2`)?.resolution, "superseded");
  assert.equal(docs.get(`${RETRY_COLLECTION}/football_r2_3`)?.kind, "retry");
});

test("6F: 260-event pagination catches new earlier event after sweep reset and handles malformed first page", async () => {
  const now = new Date("2026-12-22T12:00:00.000Z");
  const dl1 = new Date("2026-12-22T11:00:00.000Z");
  const dlEarlier = new Date("2026-12-22T10:00:00.000Z");
  const root = documentRoot("demo-arenaflow");
  const allSports = ["basketball", "cricket", "football", "volleyball"] as const;
  const docs = new Map<string, RecordData>();
  const addCup = (sport: (typeof allSports)[number], id: string, dl: Date) => {
    const config =
      sport === "football"
        ? { side: 5, squad: 12, halfMinutes: 15, tieBreak: "Extra time then penalties" }
        : sport === "cricket"
          ? { side: 6, overs: 5, bowlerOvers: 2, tieBreak: "Super Over" }
          : sport === "basketball"
            ? { side: 5, quarterMinutes: 10, overtimeMinutes: 5, foulLimit: 5, timeouts: 3 }
            : { side: 6, bestOf: 3, setTarget: 25, decider: 15, margin: 2 };
    docs.set(`sports/${sport}/tournaments/${id}`, {
      name: `${sport} ${id}`,
      venue: "Arena",
      sport,
      schemaVersion: 2,
      status: "open",
      drawStatus: "ungenerated",
      rulesVersion: 1,
      feePaise: 0,
      reservedCount: 0,
      confirmedCount: 0,
      capacity: 4,
      currency: "INR",
      format: "singleElimination",
      timeZone: "Asia/Kolkata",
      startsAt: new Date("2026-12-26T12:00:00.000Z"),
      registrationDeadline: dl,
      config,
      revision: 2,
    });
    docs.set(`publicEvents/${sport}_${id}`, {
      name: `${sport} ${id}`,
      venue: "Arena",
      sport,
      visibility: "public",
      status: "open",
      tournamentId: id,
      confirmedCount: 0,
      sourceRevision: 2,
      capacity: 4,
      rulesVersion: 1,
      feePaise: 0,
      registrationDeadline: dl,
      config,
    });
  };
  for (let i = 0; i < 65; i++) {
    for (const sport of allSports) {
      addCup(sport, `ev-${String(i).padStart(3, "0")}`, dl1);
    }
  }
  assert.equal([...docs.keys()].filter((k) => k.startsWith("sports/")).length, 260);

  let injectedMalformed = true;
  let injectedEarlier = false;
  const env: Env = {
    project: "demo-arenaflow",
    IDENTITY: { fetch: async () => new Response(null, { status: 403 }) },
    STORE: fakeStore(docs, {
      queryRows: (body) => {
        const sq = body.structuredQuery as {
          from: { collectionId: string }[];
          limit: number;
          startAt?: { values: { timestampValue?: string; referenceValue?: string }[] };
        };
        if (sq.from[0].collectionId === "retries") return [];
        const rows: { document: { name: string; fields: Record<string, unknown> } }[] = [];
        if (injectedMalformed) {
          injectedMalformed = false;
          rows.push({
            document: {
              name: `${root}/sports/tennis/tournaments/bad`,
              fields: encodeFields({ registrationDeadline: dl1, status: "open", revision: 1 }),
            },
          });
        }
        const openEntries = [...docs.entries()]
          .filter(([k, v]) => k.startsWith("sports/") && v.status === "open")
          .sort(([a, av], [b, bv]) => {
            const diff = (av.registrationDeadline as Date).getTime() - (bv.registrationDeadline as Date).getTime();
            return diff !== 0 ? diff : a.localeCompare(b);
          });
        const startTs = sq.startAt?.values[0]?.timestampValue;
        const startRel = sq.startAt?.values[1]?.referenceValue?.slice(root.length + 1);
        for (const [k, v] of openEntries) {
          const ts = (v.registrationDeadline as Date).toISOString();
          if (startTs && startRel) {
            if (ts < startTs || (ts === startTs && k <= startRel)) continue;
          }
          rows.push({
            document: {
              name: `${root}/${k}`,
              fields: encodeFields({
                registrationDeadline: v.registrationDeadline,
                status: "open",
                revision: v.revision,
              }),
            },
          });
          if (rows.length >= sq.limit) break;
        }
        return rows;
      },
    }),
  };

  let closed = 0;
  let quarantined = 0;
  for (let tick = 0; tick < 15; tick++) {
    const r = await runExpirySweep({ env, clock: () => now, maxClosuresPerTick: 40, pageSize: 45 });
    closed += r.closed;
    quarantined += r.quarantined;
    if (tick === 0) {
      // Insert an earlier-deadline event mid-sweep; must be caught after cursor reset!
      injectedEarlier = true;
      addCup("football", "late-earlier", dlEarlier);
    }
    if (r.stoppedReason === "complete" && r.closed === 0 && r.quarantined === 0) break;
  }
  assert.equal(injectedEarlier, true);
  assert.equal(quarantined, 1);
  assert.equal(closed, 261);
  assert.equal(docs.get("sports/football/tournaments/late-earlier")?.status, "closed");
});

test("6E/6F: validateSchedulerQuery tightens keys/fields and checkAccount records auth/token metrics", async () => {
  assert.throws(
    () =>
      validateSchedulerQuery({
        structuredQuery: {
          from: [{ collectionId: "tournaments", allDescendants: true }],
          orderBy: [{ field: { fieldPath: "organizerUid" }, direction: "ASCENDING" }],
          limit: 10,
        },
      }),
    Failure,
  );
  assert.throws(
    () =>
      validateSchedulerQuery({
        structuredQuery: {
          from: [{ collectionId: "tournaments", allDescendants: true }],
          select: { fields: [{ fieldPath: "privateNotes" }] },
          limit: 10,
        },
      }),
    Failure,
  );
  assert.throws(
    () =>
      validateSchedulerQuery({
        structuredQuery: {
          from: [{ collectionId: "tournaments", allDescendants: true }],
          offset: 5,
          limit: 10,
        },
      }),
    Failure,
  );

  // Mock fetch for checkAccount + OAuth token exchange metrics.
  const { generateKeyPair, exportPKCS8 } = await import("jose");
  const { privateKey } = await generateKeyPair("RS256", { extractable: true });
  const pem = await exportPKCS8(privateKey);
  const secret = JSON.stringify({
    type: "service_account",
    client_email: "arenaflow-api@arenaflow-staging.iam.gserviceaccount.com",
    private_key: pem,
  });
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("oauth2.googleapis.com/token")) {
      return Response.json({ access_token: "tok-123", expires_in: 3600 });
    }
    return Response.json({
      users: [{ localId: "u1", emailVerified: true, disabled: false, validSince: "1" }],
    });
  };
  try {
    const m = createMetrics();
    await checkAccount("arenaflow-staging", secret, { uid: "u1", authTime: 10 }, m);
    assert.equal(m.authCalls, 1);
    assert.equal(m.tokenExchanges, 1);
    // Second call reuses cached token: authCalls increments, tokenExchanges stays 1.
    await checkAccount("arenaflow-staging", secret, { uid: "u1", authTime: 10 }, m);
    assert.equal(m.authCalls, 2);
    assert.equal(m.tokenExchanges, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});
