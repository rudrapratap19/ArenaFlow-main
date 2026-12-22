import { identity, admit, validateRequest } from "./security.ts";
import { Failure } from "../core/store.ts";
import { requireHostedIdentity, hostedTarget } from "../config/environment.ts";
import router from "../core/router.ts";
import { googleStore } from "./google.ts";
import { createMetrics } from "../core/metrics.ts";
import { buildApiEvent, emitEvent, type EventSink } from "../monitoring/events.ts";
import { enforceMaintenance } from "../monitoring/maintenance.ts";

export function api(stage: "production" | "staging", sink?: EventSink) {
  return {
    async fetch(request: Request, bindings: Record<string, unknown>) {
      const id = crypto.randomUUID();
      const metrics = createMetrics();
      const url = new URL(request.url);
      let result: Response;
      let errorCode: unknown;
      try {
        const { projectId } = hostedTarget(stage, bindings);
        if (url.pathname === "/health" && request.method === "GET") {
          result = Response.json({ status: "ok" });
        } else if (!url.pathname.startsWith("/v1/sports/")) {
          errorCode = "unknown_route";
          result = Response.json({ error: "unknown_route" }, { status: 404 });
        } else {
          validateRequest(request, url);
          requireHostedIdentity(stage, bindings);
          await admit(request, bindings);
          const store = googleStore(
            projectId,
            bindings.FIREBASE_SERVICE_ACCOUNT_JSON as string,
            metrics,
          );
          const env = {
            project: projectId,
            IDENTITY: identity(projectId, bindings, request, metrics),
            STORE: store,
            metrics,
          };
          await enforceMaintenance(
            env,
            request.method,
            url.pathname,
            bindings.MAINTENANCE_MODE,
            { checkDoc: bindings.MAINTENANCE_CHECK_DOC === "true" },
          );
          const routed = new URL(url.toString());
          routed.pathname = routed.pathname.slice(3);
          result = await router.fetch(new Request(routed, request), env);
          if (!result.ok) {
            const payload = (await result
              .clone()
              .json()
              .catch(() => null)) as { error?: unknown } | null;
            errorCode = payload?.error;
          }
        }
      } catch (err) {
        if (err instanceof Failure) {
          errorCode = err.message;
          result = Response.json(
            { error: err.message },
            { status: err.status },
          );
        } else {
          errorCode = "unavailable";
          result = Response.json({ error: "unavailable" }, { status: 503 });
        }
      }
      if (result.status === 429 || errorCode === "maintenance_paused" || errorCode === "tournament_paused") {
        result.headers.set("retry-after", "60");
      }
      result.headers.set("cache-control", "no-store");
      result.headers.set("x-request-id", id);
      emitEvent(
        buildApiEvent({
          env: stage,
          buildId: typeof bindings.BUILD_ID === "string" ? bindings.BUILD_ID : "local",
          requestId: id,
          method: request.method,
          pathname: url.pathname,
          status: result.status,
          errorCode,
          metrics,
        }),
        sink,
      );
      return result;
    },
  };
}
