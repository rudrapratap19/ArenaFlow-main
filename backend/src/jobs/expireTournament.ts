import { sports, validId, type Sport } from "../domain/draw.ts";
import { registrations } from "../commands/registration.ts";
import {
  base,
  call,
  create,
  decodeFields,
  documentRoot,
  encodeFields,
  Failure,
  read,
  type Env,
  type RecordData,
} from "../core/store.ts";

export const JOB_STATE_PATH = "systemJobs/registrationExpiry";
export const RETRY_COLLECTION = "systemJobs/registrationExpiry/retries";

export type ExpireOutcome =
  | {
      status: "closed";
      sport: Sport;
      id: string;
      revision: number;
      confirmedCount: number;
      recovered?: boolean;
    }
  | { status: "skipped_missing" | "skipped_not_open" | "skipped_future"; sport: Sport; id: string }
  | { status: "quarantined"; sport: Sport; id: string; reason: string; revision: number }
  | { status: "conflict"; sport: Sport; id: string; reason: string; revision: number };

export type ExpiryCursor = {
  deadline: string;
  document: string;
};

export type SweepReport = {
  runId: string;
  cutoff: string;
  discovered: number;
  closed: number;
  skipped: number;
  quarantined: number;
  deferred: number;
  conflicts: number;
  oldestOverdueMs: number;
  stoppedReason: "complete" | "budget" | "leased" | "systemic_error";
  cursorAdvanced: boolean;
  sweepReset: boolean;
};

const QUARANTINE_REASONS = new Set([
  "inconsistent",
  "invalid_record",
  "invalid_selection",
  "invalid_fields",
  "invalid_settings",
  "invalid_player",
  "jersey_taken",
]);

function updateDoc(path: string, data: RecordData) {
  return {
    update: { name: base + "/" + path, fields: encodeFields(data) },
    updateMask: { fieldPaths: Object.keys(data) },
    currentDocument: { exists: true },
  };
}

export function parseTournamentPath(
  docName: string,
  project: string,
): { sport: Sport; id: string; relPath: string } | null {
  const prefix = documentRoot(project) + "/";
  if (!docName.startsWith(prefix)) return null;
  const relPath = docName.slice(prefix.length);
  const parts = relPath.split("/");
  if (
    parts.length !== 4 ||
    parts[0] !== "sports" ||
    !sports.includes(parts[1] as Sport) ||
    parts[2] !== "tournaments" ||
    !validId(parts[3])
  ) {
    return null;
  }
  return { sport: parts[1] as Sport, id: parts[3], relPath };
}

export function isSystemicError(err: unknown): boolean {
  if (!(err instanceof Failure)) return true;
  return (
    err.message === "invalid_project" ||
    err.message === "invalid_method" ||
    err.message === "forbidden_query" ||
    err.message === "identity_unavailable" ||
    err.message === "invalid_query" ||
    err.message === "invalid_query_limit"
  );
}

/**
 * Authoritative single-tournament expiry closure.
 * Re-reads the private tournament inside a Firestore transaction, validates UTC deadline
 * on the server clock, and delegates atomically to registrations(..., "scheduler", "close").
 */
export async function expireEvent(
  env: Env,
  sport: Sport,
  id: string,
  options: { clock?: () => Date; auditId?: string } = {},
): Promise<ExpireOutcome> {
  if (!sports.includes(sport) || !validId(id)) {
    throw new Failure(422, "invalid_event");
  }
  const clock = options.clock ?? (() => new Date());
  const path = "sports/" + sport + "/tournaments/" + id;
  let observedRevision = 0;
  const { transaction } = await call<{ transaction: string }>(
    env,
    "beginTransaction",
    {},
  );
  let committed = false;
  try {
    const now = clock();
    const load = (...paths: string[]) => read(env, transaction, paths);
    const [event] = await load(path);
    if (!event) {
      return { status: "skipped_missing", sport, id };
    }
    observedRevision = typeof event.revision === "number" ? event.revision : 0;
    if (event.status !== "open") {
      return { status: "skipped_not_open", sport, id };
    }
    if (
      event.sport !== sport ||
      event.schemaVersion !== 2 ||
      !(event.registrationDeadline instanceof Date)
    ) {
      return {
        status: "quarantined",
        sport,
        id,
        reason: "malformed_event",
        revision: observedRevision,
      };
    }
    // At registrationDeadline exactly (<=), registration is closed.
    if (event.registrationDeadline > now) {
      return { status: "skipped_future", sport, id };
    }
    const writes: object[] = [];
    const result = await registrations(
      load,
      writes,
      sport,
      id,
      event,
      "scheduler",
      "close",
      id,
      {},
      now,
    );
    const auditId = options.auditId ?? crypto.randomUUID();
    writes.push(
      create("auditLogs/" + auditId, {
        command: "expiry",
        target: path,
        revision: result.revision,
        createdAt: now,
      }),
    );
    await call(env, "commit", { transaction, writes });
    committed = true;
    return {
      status: "closed",
      sport,
      id,
      revision: result.revision as number,
      confirmedCount: (event.confirmedCount as number) ?? 0,
    };
  } catch (err) {
    if (err instanceof Failure && QUARANTINE_REASONS.has(err.message)) {
      return {
        status: "quarantined",
        sport,
        id,
        reason: err.message,
        revision: observedRevision,
      };
    }
    if (err instanceof Failure && (err.message === "conflict" || err.message === "precondition_failed")) {
      return {
        status: "conflict",
        sport,
        id,
        reason: err.message,
        revision: observedRevision,
      };
    }
    if (err instanceof Failure && err.message === "transition") {
      return { status: "skipped_not_open", sport, id };
    }
    // On unknown commit outcome, verify business state before reporting failure.
    if (!committed && err instanceof Failure && err.message === "store_unavailable") {
      const recovered = await verifyClosedAfterAmbiguousCommit(env, path);
      if (recovered) {
        return {
          status: "closed",
          sport,
          id,
          revision: recovered.revision,
          confirmedCount: recovered.confirmedCount,
          recovered: true,
        };
      }
    }
    throw err;
  } finally {
    if (!committed) {
      await call(env, "rollback", { transaction }).catch(() => undefined);
    }
  }
}

async function verifyClosedAfterAmbiguousCommit(
  env: Env,
  path: string,
): Promise<{ revision: number; confirmedCount: number } | null> {
  try {
    const { transaction } = await call<{ transaction: string }>(
      env,
      "beginTransaction",
      {},
    );
    try {
      const [event] = await read(env, transaction, [path]);
      if (event?.status === "closed" && typeof event.revision === "number") {
        return {
          revision: event.revision,
          confirmedCount: (event.confirmedCount as number) ?? 0,
        };
      }
      return null;
    } finally {
      await call(env, "rollback", { transaction }).catch(() => undefined);
    }
  } catch {
    return null;
  }
}

export function buildDueRetriesQuery(
  project: string,
  cutoff: Date,
  limit: number,
) {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  return {
    structuredQuery: {
      from: [{ collectionId: "retries", allDescendants: true }],
      where: {
        compositeFilter: {
          op: "AND",
          filters: [
            {
              fieldFilter: {
                field: { fieldPath: "kind" },
                op: "EQUAL",
                value: { stringValue: "retry" },
              },
            },
            {
              fieldFilter: {
                field: { fieldPath: "nextAttemptAt" },
                op: "LESS_THAN_OR_EQUAL",
                value: { timestampValue: cutoff.toISOString() },
              },
            },
          ],
        },
      },
      orderBy: [
        { field: { fieldPath: "nextAttemptAt" }, direction: "ASCENDING" },
        { field: { fieldPath: "__name__" }, direction: "ASCENDING" },
      ],
      limit: safeLimit,
    },
  };
}

export function buildDueTournamentsQuery(
  project: string,
  cutoff: Date,
  limit: number,
  cursor?: ExpiryCursor,
) {
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const structuredQuery: Record<string, unknown> = {
    from: [{ collectionId: "tournaments", allDescendants: true }],
    where: {
      compositeFilter: {
        op: "AND",
        filters: [
          {
            fieldFilter: {
              field: { fieldPath: "status" },
              op: "EQUAL",
              value: { stringValue: "open" },
            },
          },
          {
            fieldFilter: {
              field: { fieldPath: "registrationDeadline" },
              op: "LESS_THAN_OR_EQUAL",
              value: { timestampValue: cutoff.toISOString() },
            },
          },
        ],
      },
    },
    orderBy: [
      { field: { fieldPath: "registrationDeadline" }, direction: "ASCENDING" },
      { field: { fieldPath: "__name__" }, direction: "ASCENDING" },
    ],
    select: {
      fields: [
        { fieldPath: "registrationDeadline" },
        { fieldPath: "status" },
        { fieldPath: "revision" },
      ],
    },
    limit: safeLimit,
  };
  if (cursor) {
    const fullName = cursor.document.startsWith("projects/")
      ? cursor.document
      : documentRoot(project) + "/" + cursor.document;
    structuredQuery.startAt = {
      before: false,
      values: [
        { timestampValue: cursor.deadline },
        { referenceValue: fullName },
      ],
    };
  }
  return { structuredQuery };
}

type QueryRow = {
  document?: { name: string; fields?: Record<string, unknown> };
};

export async function runExpirySweep(options: {
  env: Env;
  clock?: () => Date;
  maxClosuresPerTick?: number;
  pageSize?: number;
  leaseDurationMs?: number;
  maxRetries?: number;
  runnerId?: string;
  random?: () => number;
}): Promise<SweepReport> {
  const {
    env,
    clock = () => new Date(),
    maxClosuresPerTick = 1,
    pageSize = 25,
    leaseDurationMs = 55_000,
    maxRetries = 3,
    runnerId = crypto.randomUUID(),
    random = Math.random,
  } = options;
  const runId = crypto.randomUUID();
  const startNow = clock();
  const report: SweepReport = {
    runId,
    cutoff: startNow.toISOString(),
    discovered: 0,
    closed: 0,
    skipped: 0,
    quarantined: 0,
    deferred: 0,
    conflicts: 0,
    oldestOverdueMs: 0,
    stoppedReason: "complete",
    cursorAdvanced: false,
    sweepReset: false,
  };

  // 1. Read current checkpoint / lease state (empty sweep performs zero writes).
  const stateTx = await call<{ transaction: string }>(env, "beginTransaction", {});
  let existingState: RecordData | undefined;
  let acquiredGeneration = 0;
  let activeCursor: ExpiryCursor | undefined;
  let sweepCutoff = startNow;
  let acquiredLease = false;
  try {
    const [state] = await read(env, stateTx.transaction, [JOB_STATE_PATH]);
    existingState = state;
    if (
      state?.leaseExpiresAt instanceof Date &&
      state.leaseExpiresAt > startNow &&
      state.leaseOwner !== runnerId
    ) {
      report.stoppedReason = "leased";
      return report;
    }
    if (
      typeof state?.cursorDeadline === "string" &&
      typeof state?.cursorDocument === "string"
    ) {
      activeCursor = {
        deadline: state.cursorDeadline,
        document: state.cursorDocument,
      };
    }
    if (state?.sweepCutoff instanceof Date) {
      sweepCutoff = state.sweepCutoff;
      report.cutoff = sweepCutoff.toISOString();
    }
    acquiredGeneration =
      typeof state?.generation === "number" ? state.generation + 1 : 1;
    // Acquire lease only when resuming or after checking? Check query first for idle ticks!
  } finally {
    await call(env, "rollback", { transaction: stateTx.transaction }).catch(
      () => undefined,
    );
  }

  // 2. Discover due tournaments with narrowly scoped runQuery.
  const rawRows = await call<QueryRow[]>(
    env,
    "runQuery",
    buildDueTournamentsQuery(env.project, sweepCutoff, pageSize, activeCursor),
  );
  const docs = rawRows.filter((r) => r.document?.name);
  if (env.metrics) env.metrics.queryRows += docs.length;

  // 2b. Discover bounded due retries (fairness: share budget with new work).
  const retryRawRows = await call<QueryRow[]>(
    env,
    "runQuery",
    buildDueRetriesQuery(env.project, startNow, Math.max(1, maxClosuresPerTick)),
  );
  const retryDocs = retryRawRows.filter((r) =>
    r.document?.name?.includes("/" + RETRY_COLLECTION + "/"),
  );
  if (env.metrics) env.metrics.queryRows += retryDocs.length;

  // Empty sweep: reset cursor ONLY if one existed; otherwise zero writes!
  if (docs.length === 0 && retryDocs.length === 0) {
    if (activeCursor) {
      await writeCheckpoint(env, existingState ? acquiredGeneration - 1 : 0, {
        generation: acquiredGeneration,
        leaseOwner: null,
        leaseExpiresAt: null,
        cursorDeadline: null,
        cursorDocument: null,
        sweepCutoff: null,
        updatedAt: clock(),
      });
      report.sweepReset = true;
    }
    return report;
  }

  // 3. Acquire transactional fencing lease before mutating any tournament.
  const leaseNow = clock();
  acquiredLease = await acquireLease(
    env,
    runnerId,
    acquiredGeneration,
    leaseNow,
    new Date(leaseNow.getTime() + leaseDurationMs),
    sweepCutoff,
  );
  if (!acquiredLease) {
    report.stoppedReason = "leased";
    return report;
  }

  let nextCursor: ExpiryCursor | undefined = activeCursor;
  let processedAny = false;
  let hitBudget = false;
  try {
    // Explicit fairness between due retries and new due tournaments:
    // - If no new tournaments are due, retries may use the full tick budget.
    // - If maxClosuresPerTick === 1 and both queues are non-empty, alternate by generation
    //   so neither retries nor new tournaments can starve the other.
    // - If maxClosuresPerTick >= 2 and both queues are non-empty, cap retries to half the budget
    //   (at least 1 slot reserved for new tournaments).
    const retryBudget =
      retryDocs.length === 0
        ? 0
        : docs.length === 0
          ? maxClosuresPerTick
          : maxClosuresPerTick === 1
            ? acquiredGeneration % 2 === 1
              ? 1
              : 0
            : Math.max(1, Math.floor(maxClosuresPerTick / 2));

    let retriesProcessed = 0;
    for (const rRow of retryDocs) {
      if (retriesProcessed >= retryBudget) break;
      if (
        report.closed +
          report.quarantined +
          report.conflicts +
          report.deferred >=
        maxClosuresPerTick
      ) {
        hitBudget = true;
        break;
      }
      const rFields = rRow.document!.fields
        ? decodeFields(rRow.document!.fields as never)
        : {};
      const sport = rFields.sport as Sport;
      const tid = rFields.tournamentId as string;
      const rev = typeof rFields.revision === "number" ? rFields.revision : 0;
      if (!sports.includes(sport) || !validId(tid)) continue;
      const retryRelPath = `${RETRY_COLLECTION}/${sport}_${tid}_${rev}`;
      retriesProcessed++;
      const outcome = await expireEvent(env, sport, tid, { clock });
      if (outcome.status === "closed" || outcome.status === "skipped_missing" || outcome.status === "skipped_not_open" || outcome.status === "skipped_future") {
        if (outcome.status === "closed") report.closed++;
        else report.skipped++;
        await markRetryResolved(env, retryRelPath, outcome.status, clock());
      } else if (outcome.status === "quarantined") {
        report.quarantined++;
        if (outcome.revision !== rev) {
          await markRetryResolved(env, retryRelPath, "superseded", clock());
        }
        await persistRetryOrQuarantine(env, outcome, "quarantined", clock());
      } else if (outcome.status === "conflict") {
        report.deferred++;
        if (outcome.revision !== rev) {
          await markRetryResolved(env, retryRelPath, "superseded", clock());
        }
        await persistRetryOrQuarantine(env, outcome, "retry", clock());
      }
    }

    for (const row of docs) {
      const docName = row.document!.name;
      const parsed = parseTournamentPath(docName, env.project);
      if (!parsed) {
        report.quarantined++;
        continue;
      }
      const fields = row.document!.fields
        ? decodeFields(row.document!.fields as never)
        : {};
      const dl = fields.registrationDeadline;
      if (!(dl instanceof Date)) {
        report.quarantined++;
        continue;
      }
      report.discovered++;
      const overdueMs = Math.max(0, clock().getTime() - dl.getTime());
      if (overdueMs > report.oldestOverdueMs) report.oldestOverdueMs = overdueMs;

      if (
        report.closed +
          report.quarantined +
          report.conflicts +
          report.deferred >=
        maxClosuresPerTick
      ) {
        hitBudget = true;
        break;
      }

      let outcome: ExpireOutcome | undefined;
      for (let attempt = 0; attempt < maxRetries; attempt++) {
        try {
          outcome = await expireEvent(env, parsed.sport, parsed.id, { clock });
          if (outcome.status !== "conflict") break;
          report.conflicts++;
          if (attempt + 1 < maxRetries) {
            if (env.metrics) env.metrics.retries++;
            const jitterMs = 20 + Math.floor(random() * 60 * (attempt + 1));
            await new Promise((resolve) => setTimeout(resolve, jitterMs));
          }
        } catch (err) {
          if (isSystemicError(err)) {
            report.stoppedReason = "systemic_error";
            throw err;
          }
          outcome = {
            status: "conflict",
            sport: parsed.sport,
            id: parsed.id,
            reason: err instanceof Failure ? err.message : "transient_error",
            revision: typeof fields.revision === "number" ? fields.revision : 0,
          };
          if (attempt + 1 >= maxRetries) break;
          if (env.metrics) env.metrics.retries++;
        }
      }

      if (!outcome) break;
      if (outcome.status === "closed") {
        report.closed++;
      } else if (
        outcome.status === "skipped_missing" ||
        outcome.status === "skipped_not_open" ||
        outcome.status === "skipped_future"
      ) {
        report.skipped++;
      } else if (outcome.status === "quarantined") {
        report.quarantined++;
        await persistRetryOrQuarantine(env, outcome, "quarantined", clock());
      } else if (outcome.status === "conflict") {
        // Exhausted transient conflicts -> persist retry record BEFORE advancing cursor.
        report.deferred++;
        await persistRetryOrQuarantine(env, outcome, "retry", clock());
      }

      nextCursor = { deadline: dl.toISOString(), document: docName };
      processedAny = true;
    }

    const morePages = hitBudget || docs.length === pageSize;
    if (morePages && nextCursor) {
      await writeCheckpoint(env, acquiredGeneration, {
        generation: acquiredGeneration,
        leaseOwner: null,
        leaseExpiresAt: null,
        cursorDeadline: nextCursor.deadline,
        cursorDocument: nextCursor.document,
        sweepCutoff,
        updatedAt: clock(),
      });
      report.cursorAdvanced = processedAny;
      if (hitBudget) report.stoppedReason = "budget";
    } else {
      await writeCheckpoint(env, acquiredGeneration, {
        generation: acquiredGeneration,
        leaseOwner: null,
        leaseExpiresAt: null,
        cursorDeadline: null,
        cursorDocument: null,
        sweepCutoff: null,
        updatedAt: clock(),
      });
      report.sweepReset = true;
    }
    return report;
  } catch (err) {
    if (nextCursor && processedAny) {
      await writeCheckpoint(env, acquiredGeneration, {
        generation: acquiredGeneration,
        leaseOwner: null,
        leaseExpiresAt: null,
        cursorDeadline: nextCursor.deadline,
        cursorDocument: nextCursor.document,
        sweepCutoff,
        updatedAt: clock(),
      }).catch(() => undefined);
    }
    if (isSystemicError(err)) {
      report.stoppedReason = "systemic_error";
      throw err;
    }
    return report;
  }
}

async function acquireLease(
  env: Env,
  runnerId: string,
  expectedNextGeneration: number,
  now: Date,
  leaseExpiresAt: Date,
  sweepCutoff: Date,
): Promise<boolean> {
  const { transaction } = await call<{ transaction: string }>(
    env,
    "beginTransaction",
    {},
  );
  let committed = false;
  try {
    const [state] = await read(env, transaction, [JOB_STATE_PATH]);
    const currentGen = typeof state?.generation === "number" ? state.generation : 0;
    if (currentGen + 1 !== expectedNextGeneration) {
      return false;
    }
    if (
      state?.leaseExpiresAt instanceof Date &&
      state.leaseOwner &&
      state.leaseOwner !== runnerId &&
      state.leaseExpiresAt > now
    ) {
      return false;
    }
    const patch = {
      generation: expectedNextGeneration,
      leaseOwner: runnerId,
      leaseExpiresAt,
      sweepCutoff,
      updatedAt: now,
    };
    const write = state ? updateDoc(JOB_STATE_PATH, patch) : create(JOB_STATE_PATH, patch);
    await call(env, "commit", { transaction, writes: [write] });
    committed = true;
    return true;
  } catch {
    return false;
  } finally {
    if (!committed) {
      await call(env, "rollback", { transaction }).catch(() => undefined);
    }
  }
}

async function writeCheckpoint(
  env: Env,
  expectedGeneration: number,
  patch: RecordData,
): Promise<void> {
  const { transaction } = await call<{ transaction: string }>(
    env,
    "beginTransaction",
    {},
  );
  let committed = false;
  try {
    const [state] = await read(env, transaction, [JOB_STATE_PATH]);
    if (state && typeof state.generation === "number" && state.generation > expectedGeneration) {
      // Fencing guard: never let a stale runner overwrite a newer checkpoint.
      throw new Failure(409, "stale_lease");
    }
    const write = state ? updateDoc(JOB_STATE_PATH, patch) : create(JOB_STATE_PATH, patch);
    await call(env, "commit", { transaction, writes: [write] });
    committed = true;
  } finally {
    if (!committed) {
      await call(env, "rollback", { transaction }).catch(() => undefined);
    }
  }
}

async function markRetryResolved(
  env: Env,
  retryPath: string,
  resolution: string,
  now: Date,
): Promise<void> {
  const { transaction } = await call<{ transaction: string }>(
    env,
    "beginTransaction",
    {},
  );
  let committed = false;
  try {
    const [existing] = await read(env, transaction, [retryPath]);
    if (!existing) return;
    await call(env, "commit", {
      transaction,
      writes: [
        updateDoc(retryPath, {
          kind: "resolved",
          resolution,
          nextAttemptAt: null,
          resolvedAt: now,
          updatedAt: now,
        }),
      ],
    });
    committed = true;
  } finally {
    if (!committed) {
      await call(env, "rollback", { transaction }).catch(() => undefined);
    }
  }
}

async function persistRetryOrQuarantine(
  env: Env,
  outcome: { sport: Sport; id: string; reason: string; revision: number },
  kind: "retry" | "quarantined",
  now: Date,
): Promise<void> {
  const retryPath = `${RETRY_COLLECTION}/${outcome.sport}_${outcome.id}_${outcome.revision}`;
  const { transaction } = await call<{ transaction: string }>(
    env,
    "beginTransaction",
    {},
  );
  let committed = false;
  try {
    const [existing] = await read(env, transaction, [retryPath]);
    const attempts = typeof existing?.attempts === "number" ? existing.attempts + 1 : 1;
    const backoffMs = Math.min(30 * 60_000, 60_000 * 2 ** (attempts - 1));
    const data: RecordData = {
      sport: outcome.sport,
      tournamentId: outcome.id,
      revision: outcome.revision,
      kind,
      reason: outcome.reason,
      attempts,
      firstFailedAt: existing?.firstFailedAt instanceof Date ? existing.firstFailedAt : now,
      nextAttemptAt: kind === "retry" ? new Date(now.getTime() + backoffMs) : null,
      updatedAt: now,
    };
    const write = existing ? updateDoc(retryPath, data) : create(retryPath, data);
    await call(env, "commit", { transaction, writes: [write] });
    committed = true;
  } finally {
    if (!committed) {
      await call(env, "rollback", { transaction }).catch(() => undefined);
    }
  }
}
