import router from "../core/router.ts";
import type { Env } from "../core/store.ts";
export default {
  async fetch(request: Request, env: Omit<Env, "project"> & { MODE: string }) {
    if (env.MODE !== "emulator")
      return Response.json({ error: "disabled" }, { status: 503 });
    return router.fetch(request, {
      project: "demo-arenaflow",
      IDENTITY: env.IDENTITY,
      STORE: env.STORE,
      TEST_SCORING: env.TEST_SCORING,
      ...(env.metrics ? { metrics: env.metrics } : {}),
    });
  },
};
