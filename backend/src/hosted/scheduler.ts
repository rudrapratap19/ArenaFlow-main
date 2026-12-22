import { requireSchedulerIdentity } from "../config/environment.ts";
import { createMetrics, snapshotMetrics } from "../core/metrics.ts";
import { schedulerStore } from "./google.ts";
import { runExpirySweep } from "../jobs/expireTournament.ts";

export function schedulerWorker(stage: "staging" | "production") {
  // Isolated scheduled-only Worker: intentionally exposes NO public fetch handler.
  return {
    async scheduled(
      controller: { scheduledTime?: number },
      bindings: Record<string, unknown>,
    ) {
      if (bindings.SCHEDULER_ENABLED !== "true") {
        console.log(
          JSON.stringify({
            event: "scheduler_disabled",
            stage,
            scheduledTime: controller?.scheduledTime ?? null,
          }),
        );
        return;
      }
      const { projectId } = requireSchedulerIdentity(stage, bindings);
      const metrics = createMetrics();
      const report = await runExpirySweep({
        env: {
          project: projectId,
          IDENTITY: {
            fetch: async () => new Response(null, { status: 403 }),
          },
          STORE: schedulerStore(
            projectId,
            bindings.FIREBASE_SERVICE_ACCOUNT_JSON as string,
            metrics,
          ),
          metrics,
        },
        maxClosuresPerTick: 1,
        pageSize: 25,
      });
      console.log(
        JSON.stringify({
          event: "scheduler_sweep",
          stage,
          scheduledTime: controller?.scheduledTime ?? null,
          report,
          metrics: snapshotMetrics(metrics),
        }),
      );
    },
  };
}

export default schedulerWorker("staging");
