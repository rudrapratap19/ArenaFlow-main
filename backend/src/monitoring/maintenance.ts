import { call, Failure, read, type Env, type RecordData } from "../core/store.ts";
import { extractTournamentId, routeTemplate } from "./redact.ts";

export const MAINTENANCE_PATH = "systemControls/maintenance";

export type MaintenanceState = {
  apiMutationsPaused?: boolean;
  schedulerPaused?: boolean;
  pausedTournaments?: string[];
  expiresAt?: Date | null;
  reasonCode?: string;
};

export function isMutatingMethod(method: string): boolean {
  return method === "POST" || method === "PUT" || method === "PATCH";
}

export function isAlwaysAllowedRead(method: string, pathname: string): boolean {
  if (method !== "GET") return false;
  const tpl = routeTemplate(pathname);
  return tpl === "/health" || tpl === "/sports/:sport/operations/:id" || tpl.endsWith("/scoringState") || tpl.endsWith("/history");
}

/**
 * Evaluate maintenance state for an incoming HTTP request.
 * Never reads maintenance overrides from request headers, query params, or bodies.
 */
export function checkMaintenancePolicy(input: {
  method: string;
  pathname: string;
  envFlag?: unknown;
  controlDoc?: MaintenanceState | null;
  now?: Date;
}): void {
  if (!isMutatingMethod(input.method)) return;
  if (input.envFlag === "true") {
    throw new Failure(503, "maintenance_paused");
  }
  const doc = input.controlDoc;
  if (!doc) return;
  const now = input.now ?? new Date();
  if (doc.expiresAt instanceof Date && doc.expiresAt <= now) return;
  if (doc.apiMutationsPaused === true) {
    throw new Failure(503, "maintenance_paused");
  }
  const tid = extractTournamentId(input.pathname);
  if (
    tid &&
    Array.isArray(doc.pausedTournaments) &&
    doc.pausedTournaments.includes(tid)
  ) {
    throw new Failure(503, "tournament_paused");
  }
}

/**
 * Read the server-only maintenance control document inside a read-only transaction.
 * Fails closed (503 maintenance_paused) if the control lookup fails during a mutating request.
 */
export async function enforceMaintenance(
  env: Env,
  method: string,
  pathname: string,
  envFlag?: unknown,
  options: { checkDoc?: boolean; clock?: () => Date } = {},
): Promise<void> {
  if (!isMutatingMethod(method)) return;
  if (envFlag === "true") {
    throw new Failure(503, "maintenance_paused");
  }
  if (!options.checkDoc) return;
  const clock = options.clock ?? (() => new Date());
  let tx: string | undefined;
  try {
    const res = await call<{ transaction: string }>(env, "beginTransaction", {});
    tx = res.transaction;
    const [raw] = await read(env, tx, [MAINTENANCE_PATH]);
    if (!raw) return;
    const state = raw as unknown as RecordData;
    checkMaintenancePolicy({
      method,
      pathname,
      envFlag,
      controlDoc: {
        apiMutationsPaused: state.apiMutationsPaused === true,
        schedulerPaused: state.schedulerPaused === true,
        pausedTournaments: Array.isArray(state.pausedTournaments)
          ? state.pausedTournaments.filter((x): x is string => typeof x === "string")
          : [],
        expiresAt: state.expiresAt instanceof Date ? state.expiresAt : null,
      },
      now: clock(),
    });
  } catch (err) {
    if (err instanceof Failure && (err.message === "maintenance_paused" || err.message === "tournament_paused")) {
      throw err;
    }
    // Fail closed safely on control-lookup failure.
    throw new Failure(503, "maintenance_paused");
  } finally {
    if (tx) {
      await call(env, "rollback", { transaction: tx }).catch(() => undefined);
    }
  }
}
