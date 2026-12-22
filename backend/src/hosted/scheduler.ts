import { requireSchedulerIdentity } from "../config/environment.ts";
import { createMetrics } from "../core/metrics.ts";
import { schedulerStore } from "./google.ts";
import { runExpirySweep } from "../jobs/expireTournament.ts";
import { buildSchedulerEvent, emitEvent, type EventSink } from "../monitoring/events.ts";

export function schedulerWorker(stage: "staging" | "production", sink?: EventSink) {
  // Isolated scheduled-only Worker: intentionally exposes NO public fetch handler.
  return {
    async scheduled(
      controller: { scheduledTime?: number },
      bindings: Record<string, unknown>,
    ) {
      const buildId = typeof bindings.BUILD_ID === "string" ? bindings.BUILD_ID : "local";
      if (bindings.SCHEDULER_ENABLED !== "true" || bindings.MAINTENANCE_MODE === "true") {
        emitEvent(
          buildSchedulerEvent({
            env: stage,
            buildId,
            event: "scheduler_disabled",
            scheduledTime: controller?.scheduledTime ?? null,
          }),
          sink,
        );
        return;
      }
      const metrics = createMetrics();
      try {
        const { projectId } = requireSchedulerIdentity(stage, bindings);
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
        emitEvent(
          buildSchedulerEvent({
            env: stage,
            buildId,
            event: "scheduler_sweep",
            scheduledTime: controller?.scheduledTime ?? null,
            report,
            metrics,
          }),
          sink,
        );
      } catch (err) {
        emitEvent(
          buildSchedulerEvent({
            env: stage,
            buildId,
            event: "scheduler_error",
            scheduledTime: controller?.scheduledTime ?? null,
            metrics,
            errorCode: err instanceof Error ? err.message : "internal_error",
          }),
          sink,
        );
        throw err;
      }
    },
  };
}

export default schedulerWorker("staging");
