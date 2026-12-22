export type WriteOp = "create" | "update" | "delete";

export type RequestMetrics = {
  rpcCalls: number;
  beginTransactionCalls: number;
  batchGetCalls: number;
  commitCalls: number;
  rollbackCalls: number;
  runQueryCalls: number;
  queryRows: number;
  requestedDocs: number;
  uniqueDocs: number;
  foundDocs: number;
  missingDocs: number;
  attemptedWrites: number;
  committedWrites: number;
  writesByOp: Record<WriteOp, number>;
  writesByCollection: Record<string, number>;
  commitBytes: number;
  responseBytes: number;
  authCalls: number;
  tokenExchanges: number;
  conflicts: number;
  retries: number;
  startedAtMs: number;
};

export function createMetrics(nowMs = Date.now()): RequestMetrics {
  return {
    rpcCalls: 0,
    beginTransactionCalls: 0,
    batchGetCalls: 0,
    commitCalls: 0,
    rollbackCalls: 0,
    runQueryCalls: 0,
    queryRows: 0,
    requestedDocs: 0,
    uniqueDocs: 0,
    foundDocs: 0,
    missingDocs: 0,
    attemptedWrites: 0,
    committedWrites: 0,
    writesByOp: { create: 0, update: 0, delete: 0 },
    writesByCollection: {},
    commitBytes: 0,
    responseBytes: 0,
    authCalls: 0,
    tokenExchanges: 0,
    conflicts: 0,
    retries: 0,
    startedAtMs: nowMs,
  };
}

/**
 * Bucket a Firestore document path into a PII-free collection label.
 * Never returns user IDs, tournament IDs, match IDs, emails, or raw paths.
 */
export function collectionBucket(path: string): string {
  const parts = path.split("/");
  const docIdx = parts.indexOf("documents");
  const rel = docIdx >= 0 ? parts.slice(docIdx + 1) : parts;
  if (rel[0] === "sports" && rel.length >= 3) {
    if (rel[2] === "matches" && rel.length >= 5) {
      return `matches/${rel[4]}`;
    }
    if (rel[2] === "publicFixtures" && rel.length >= 5) {
      return `publicFixtures/${rel[4]}`;
    }
    if (rel[2] === "tournaments" && rel.length >= 5) {
      return `tournaments/${rel[4]}`;
    }
    if (rel[2] === "registrations" && rel.length >= 5) {
      return `registrations/${rel[4]}`;
    }
    if (rel[2] === "operators") {
      return "operators/operations";
    }
    return `sports/${rel[2]}`;
  }
  return rel[0] || "unknown";
}

export function snapshotMetrics(m: RequestMetrics, nowMs = Date.now()) {
  return {
    rpcCalls: m.rpcCalls,
    beginTransactionCalls: m.beginTransactionCalls,
    batchGetCalls: m.batchGetCalls,
    commitCalls: m.commitCalls,
    rollbackCalls: m.rollbackCalls,
    runQueryCalls: m.runQueryCalls,
    queryRows: m.queryRows,
    requestedDocs: m.requestedDocs,
    uniqueDocs: m.uniqueDocs,
    foundDocs: m.foundDocs,
    missingDocs: m.missingDocs,
    attemptedWrites: m.attemptedWrites,
    committedWrites: m.committedWrites,
    writesByOp: { ...m.writesByOp },
    writesByCollection: { ...m.writesByCollection },
    commitBytes: m.commitBytes,
    responseBytes: m.responseBytes,
    authCalls: m.authCalls,
    tokenExchanges: m.tokenExchanges,
    conflicts: m.conflicts,
    retries: m.retries,
    wallMs: Math.max(0, nowMs - m.startedAtMs),
  };
}
