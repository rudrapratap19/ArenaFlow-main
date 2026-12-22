import { snapshotMetrics, type RequestMetrics } from "../core/metrics.ts";
import type { SweepReport } from "../jobs/expireTournament.ts";
import {
  allowlistEvent,
  errorCategory,
  extractSport,
  operationClass,
  routeTemplate,
  sanitizeErrorCode,
} from "./redact.ts";

export type EventSink = (event: Record<string, unknown>) => void;

export const defaultConsoleSink: EventSink = (event) => {
  console.log(JSON.stringify(event));
};

export function buildApiEvent(input: {
  env: string;
  buildId?: string;
  requestId: string;
  method: string;
  pathname: string;
  status: number;
  errorCode?: unknown;
  metrics: RequestMetrics;
  nowMs?: number;
}): Record<string, unknown> {
  const template = routeTemplate(input.pathname);
  const safeCode = sanitizeErrorCode(input.errorCode, input.status);
  const snap = snapshotMetrics(input.metrics, input.nowMs);
  return allowlistEvent({
    ts: new Date(input.nowMs ?? Date.now()).toISOString(),
    env: input.env,
    buildId: input.buildId ?? "dev",
    service: "arenaflow-api",
    event: "api_request",
    requestId: input.requestId,
    method: input.method,
    route: template,
    sport: extractSport(input.pathname),
    opClass: operationClass(input.method, template),
    status: input.status,
    errorCode: safeCode,
    errorCategory: errorCategory(input.status, safeCode),
    durationMs: snap.wallMs,
    rpcCalls: snap.rpcCalls,
    requestedDocs: snap.requestedDocs,
    uniqueDocs: snap.uniqueDocs,
    foundDocs: snap.foundDocs,
    missingDocs: snap.missingDocs,
    attemptedWrites: snap.attemptedWrites,
    committedWrites: snap.committedWrites,
    commitBytes: snap.commitBytes,
    responseBytes: snap.responseBytes,
    authCalls: snap.authCalls,
    tokenExchanges: snap.tokenExchanges,
    conflicts: snap.conflicts,
    retries: snap.retries,
  });
}

export function buildSchedulerEvent(input: {
  env: string;
  buildId?: string;
  event: "scheduler_sweep" | "scheduler_disabled" | "scheduler_error";
  scheduledTime?: number | null;
  report?: SweepReport;
  metrics?: RequestMetrics;
  errorCode?: unknown;
  nowMs?: number;
}): Record<string, unknown> {
  const snap = input.metrics ? snapshotMetrics(input.metrics, input.nowMs) : undefined;
  const safeCode =
    input.event === "scheduler_error"
      ? sanitizeErrorCode(input.errorCode, 503)
      : "none";
  return allowlistEvent({
    ts: new Date(input.nowMs ?? Date.now()).toISOString(),
    env: input.env,
    buildId: input.buildId ?? "dev",
    service: "arenaflow-scheduler",
    event: input.event,
    runId: input.report?.runId ?? null,
    scheduledTime: input.scheduledTime ?? null,
    errorCode: safeCode,
    errorCategory: input.event === "scheduler_error" ? errorCategory(503, safeCode) : "none",
    durationMs: snap?.wallMs ?? 0,
    rpcCalls: snap?.rpcCalls ?? 0,
    requestedDocs: snap?.requestedDocs ?? 0,
    attemptedWrites: snap?.attemptedWrites ?? 0,
    committedWrites: snap?.committedWrites ?? 0,
    commitBytes: snap?.commitBytes ?? 0,
    tokenExchanges: snap?.tokenExchanges ?? 0,
    conflicts: snap?.conflicts ?? 0,
    retries: snap?.retries ?? 0,
    discovered: input.report?.discovered ?? 0,
    closed: input.report?.closed ?? 0,
    skipped: input.report?.skipped ?? 0,
    quarantined: input.report?.quarantined ?? 0,
    deferred: input.report?.deferred ?? 0,
    oldestOverdueMs: input.report?.oldestOverdueMs ?? 0,
    stoppedReason: input.report?.stoppedReason ?? "disabled",
    cursorAdvanced: input.report?.cursorAdvanced ?? false,
    sweepReset: input.report?.sweepReset ?? false,
  });
}

/**
 * Emit an allowlisted operational event. Logger errors are swallowed so logging
 * failures can never turn a committed write into a reported failure.
 */
export function emitEvent(
  event: Record<string, unknown>,
  sink: EventSink = defaultConsoleSink,
): void {
  try {
    sink(allowlistEvent(event));
  } catch {
    // Deliberately ignore telemetry sink failures.
  }
}
