import { sports, type Sport } from "../domain/draw.ts";

export type SafeErrorCategory =
  | "none"
  | "auth"
  | "forbidden"
  | "validation"
  | "conflict"
  | "rate_limit"
  | "maintenance"
  | "dependency"
  | "not_found"
  | "internal";

const SAFE_ERROR_CODES = new Set([
  "unauthenticated",
  "unverified",
  "reauthenticate",
  "account_unavailable",
  "forbidden",
  "origin_denied",
  "invalid_request",
  "invalid_method",
  "invalid_query",
  "invalid_fields",
  "invalid_record",
  "invalid_selection",
  "invalid_settings",
  "invalid_player",
  "invalid_correction",
  "unsupported_encoding",
  "json_required",
  "too_large",
  "transaction_too_large",
  "conflict",
  "precondition_failed",
  "stale",
  "key_reused",
  "transition",
  "deadline",
  "rate_limited",
  "maintenance",
  "maintenance_paused",
  "tournament_paused",
  "limiter_unavailable",
  "identity_unavailable",
  "store_unavailable",
  "app_unconfigured",
  "unknown_route",
  "not_found",
  "scoring_unavailable",
  "scoring_not_started",
  "period_closed",
  "draw_unavailable",
  "jersey_taken",
  "internal_error",
  "unavailable",
  "invalid_event",
  "stale_lease",
  "forbidden_query",
  "invalid_query_limit",
  "invalid_project",
]);

/** Map any thrown error or code string to a bounded safe error code (never echoes messages/bodies). */
export function sanitizeErrorCode(code: unknown, status = 500): string {
  if (typeof code === "string" && SAFE_ERROR_CODES.has(code)) return code;
  if (status >= 200 && status < 400) return "none";
  if (status === 401) return "unauthenticated";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 422 || status === 400 || status === 413 || status === 415) {
    return "invalid_request";
  }
  if (status === 429) return "rate_limited";
  if (status === 503) return "unavailable";
  return "internal_error";
}

export function errorCategory(status: number, safeCode: string): SafeErrorCategory {
  if (status >= 200 && status < 400) return "none";
  if (safeCode === "maintenance" || safeCode === "maintenance_paused" || safeCode === "tournament_paused") {
    return "maintenance";
  }
  if (status === 401) return "auth";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 429) return "rate_limit";
  if (status === 400 || status === 405 || status === 413 || status === 415 || status === 422) {
    return "validation";
  }
  if (status === 503) return "dependency";
  return "internal";
}

/**
 * Strip IDs, query strings, tokens, and raw paths into a fixed low-cardinality route template.
 */
export function routeTemplate(pathname: string): string {
  if (pathname === "/health") return "/health";
  const clean = pathname.split("?")[0];
  const parts = clean.split("/").filter(Boolean);
  const offset = parts[0] === "v1" ? 1 : 0;
  if (parts[offset] !== "sports" || !sports.includes(parts[offset + 1] as Sport)) {
    return "/unknown";
  }
  const rest = parts.slice(offset + 2);
  if (rest.length === 0) return "/sports/:sport";
  const resource = rest[0];
  if (!["teams", "tournaments", "matches", "operations"].includes(resource)) {
    return "/sports/:sport/unknown";
  }
  if (rest.length === 1) return `/sports/:sport/${resource}`;
  if (rest.length === 2) return `/sports/:sport/${resource}/:id`;
  const action = rest[2];
  if (
    resource === "matches" &&
    action === "events" &&
    rest.length === 4 &&
    ["void", "amend"].includes(rest[3])
  ) {
    return `/sports/:sport/matches/:id/events/:seq/${rest[3]}`;
  }
  if (
    resource === "matches" &&
    action === "events" &&
    rest.length === 5 &&
    ["void", "amend"].includes(rest[4])
  ) {
    return `/sports/:sport/matches/:id/events/:seq/${rest[4]}`;
  }
  const allowedActions = new Set([
    "players",
    "publish",
    "open",
    "close",
    "cancel",
    "draw",
    "publishBracket",
    "register",
    "replace",
    "withdraw",
    "schedule",
    "scorer",
    "start",
    "review",
    "resolveReview",
    "lineup",
    "events",
    "commentary",
    "scoringState",
    "history",
    "finalize",
    "correctionPreview",
    "correct",
  ]);
  if (allowedActions.has(action)) {
    return `/sports/:sport/${resource}/:id/${action}`;
  }
  return `/sports/:sport/${resource}/:id/:action`;
}

export function extractSport(pathname: string): Sport | "none" {
  const clean = pathname.split("?")[0];
  const parts = clean.split("/").filter(Boolean);
  const offset = parts[0] === "v1" ? 1 : 0;
  if (parts[offset] === "sports" && sports.includes(parts[offset + 1] as Sport)) {
    return parts[offset + 1] as Sport;
  }
  return "none";
}

export function extractTournamentId(pathname: string): string | null {
  const clean = pathname.split("?")[0];
  const parts = clean.split("/").filter(Boolean);
  const offset = parts[0] === "v1" ? 1 : 0;
  if (
    parts[offset] === "sports" &&
    sports.includes(parts[offset + 1] as Sport) &&
    parts[offset + 2] === "tournaments" &&
    typeof parts[offset + 3] === "string" &&
    /^[a-zA-Z0-9_-]{1,80}$/.test(parts[offset + 3])
  ) {
    return parts[offset + 3];
  }
  return null;
}

export function operationClass(method: string, template: string): string {
  if (template === "/health") return "health";
  if (template.endsWith("/operations/:id")) return "receipt_lookup";
  if (template.endsWith("/scoringState") || template.endsWith("/history")) {
    return "scoring_read";
  }
  if (template.includes("/matches/:id/")) return "scoring_write";
  if (template.includes("/tournaments/")) return "tournament_write";
  if (template.includes("/teams/")) return "roster_write";
  return method === "GET" ? "read" : "write";
}

/**
 * Redact arbitrary object keys by keeping only safe primitive telemetry fields.
 * Strips strings matching emails, JWTs, URLs, or high-entropy bearer/key patterns.
 */
const ALLOWED_EVENT_KEYS = new Set([
  "ts",
  "env",
  "buildId",
  "service",
  "event",
  "requestId",
  "runId",
  "method",
  "route",
  "sport",
  "opClass",
  "status",
  "errorCode",
  "errorCategory",
  "durationMs",
  "rpcCalls",
  "requestedDocs",
  "uniqueDocs",
  "foundDocs",
  "missingDocs",
  "attemptedWrites",
  "committedWrites",
  "commitBytes",
  "responseBytes",
  "authCalls",
  "tokenExchanges",
  "conflicts",
  "retries",
  "discovered",
  "closed",
  "skipped",
  "quarantined",
  "deferred",
  "oldestOverdueMs",
  "stoppedReason",
  "cursorAdvanced",
  "sweepReset",
  "scheduledTime",
]);

function isSuspiciousString(value: string): boolean {
  if (value.length > 120) return true;
  if (value.includes("@")) return true;
  if (value.includes("://")) return true;
  if (value.startsWith("eyJ")) return true;
  if (/bearer\s+/i.test(value)) return true;
  if (/private key/i.test(value)) return true;
  return false;
}

export function allowlistEvent(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!ALLOWED_EVENT_KEYS.has(k)) continue;
    if (v === null || typeof v === "boolean") {
      out[k] = v;
    } else if (typeof v === "number" && Number.isFinite(v)) {
      out[k] = v;
    } else if (typeof v === "string" && !isSuspiciousString(v)) {
      out[k] = v;
    }
  }
  return out;
}
