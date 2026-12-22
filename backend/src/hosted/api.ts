import { identity, admit, validateRequest } from "./security.ts";
import { Failure } from "../core/store.ts";
import { requireHostedIdentity, hostedTarget } from "../config/environment.ts";
import router from "../core/router.ts";
import { googleStore } from "./google.ts";
import { createMetrics } from "../core/metrics.ts";
export function api(stage: "production" | "staging") {
  return {
    async fetch(request: Request, bindings: Record<string, unknown>) {
      const id = crypto.randomUUID();
      let result: Response;
      try {
        const { projectId } = hostedTarget(stage, bindings);
        const url = new URL(request.url);
        if (url.pathname === "/health" && request.method === "GET") {
          result = Response.json({ status: "ok" });
        } else if (!url.pathname.startsWith("/v1/sports/")) {
          result = Response.json({ error: "unknown_route" }, { status: 404 });
        } else {
          validateRequest(request, url);
          requireHostedIdentity(stage, bindings);
          await admit(request, bindings);
          url.pathname = url.pathname.slice(3);
          const metrics = createMetrics();
          result = await router.fetch(new Request(url, request), {
            project: projectId,
            IDENTITY: identity(projectId, bindings, request, metrics),
            STORE: googleStore(
              projectId,
              bindings.FIREBASE_SERVICE_ACCOUNT_JSON as string,
              metrics,
            ),
            metrics,
          });
        }
      } catch (err) {
        if (err instanceof Failure)
          result = Response.json(
            { error: err.message },
            { status: err.status },
          );
        else result = Response.json({ error: "unavailable" }, { status: 503 });
      }
      if (result.status === 429) result.headers.set("retry-after", "60");
      result.headers.set("cache-control", "no-store");
      result.headers.set("x-request-id", id);
      return result;
    },
  };
}
