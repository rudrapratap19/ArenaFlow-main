export type AlertCode =
  | "access_breach"
  | "scoring_integrity"
  | "api_outage"
  | "resource_pressure_70"
  | "resource_pressure_85"
  | "resource_pressure_95"
  | "scheduler_missed"
  | "scheduler_overdue"
  | "abuse_dependency_spike";

export type AlertSeverity = "critical" | "high" | "warning";

export type AlertSignal = {
  service: "arenaflow-api" | "arenaflow-scheduler" | "arenaflow-inspector";
  env: string;
  code: AlertCode;
  severity: AlertSeverity;
  state: "firing" | "resolved";
  dedupeKey: string;
  owner: string;
  observed: number;
  threshold: number;
  ts: string;
};

export type AlertInputs = {
  env: string;
  owner?: string;
  nowMs?: number;
  unauthorizedDisclosures?: number;
  integrityFindings?: number;
  consecutiveFailedProbes?: number;
  totalRequests5m?: number;
  serverErrors5m?: number;
  dailyBudgetRatio?: number;
  missedSchedulerRuns?: number;
  oldestOverdueMs?: number;
  baselineAuthOrRateErrors?: number;
  currentAuthOrRateErrors?: number;
};

export const ALERT_THRESHOLDS = {
  apiErrorRate: 0.05,
  apiMinRequests: 20,
  consecutiveFailedProbes: 3,
  schedulerMissedRuns: 3,
  schedulerOverdueMs: 120_000,
  abuseMultiplier: 3,
  abuseMinAbsolute: 25,
} as const;

export function evaluateAlerts(input: AlertInputs): AlertSignal[] {
  const ts = new Date(input.nowMs ?? Date.now()).toISOString();
  const owner = input.owner ?? "release-owner";
  const env = input.env;
  const out: AlertSignal[] = [];
  const push = (
    service: AlertSignal["service"],
    code: AlertCode,
    severity: AlertSeverity,
    firing: boolean,
    observed: number,
    threshold: number,
  ) => {
    out.push({
      service,
      env,
      code,
      severity,
      state: firing ? "firing" : "resolved",
      dedupeKey: `${service}:${env}:${code}`,
      owner,
      observed,
      threshold,
      ts,
    });
  };

  push(
    "arenaflow-api",
    "access_breach",
    "critical",
    (input.unauthorizedDisclosures ?? 0) >= 1,
    input.unauthorizedDisclosures ?? 0,
    1,
  );
  push(
    "arenaflow-inspector",
    "scoring_integrity",
    "critical",
    (input.integrityFindings ?? 0) >= 1,
    input.integrityFindings ?? 0,
    1,
  );

  const reqs = input.totalRequests5m ?? 0;
  const errs = input.serverErrors5m ?? 0;
  const ratio = reqs > 0 ? errs / reqs : 0;
  const apiOutage =
    (input.consecutiveFailedProbes ?? 0) >= ALERT_THRESHOLDS.consecutiveFailedProbes ||
    (reqs >= ALERT_THRESHOLDS.apiMinRequests && ratio > ALERT_THRESHOLDS.apiErrorRate);
  push(
    "arenaflow-api",
    "api_outage",
    "critical",
    apiOutage,
    Math.max(input.consecutiveFailedProbes ?? 0, Number((ratio * 100).toFixed(2))),
    ALERT_THRESHOLDS.apiErrorRate * 100,
  );

  const budget = input.dailyBudgetRatio ?? 0;
  push("arenaflow-api", "resource_pressure_70", "warning", budget >= 0.7, budget, 0.7);
  push("arenaflow-api", "resource_pressure_85", "high", budget >= 0.85, budget, 0.85);
  push("arenaflow-api", "resource_pressure_95", "critical", budget >= 0.95, budget, 0.95);

  push(
    "arenaflow-scheduler",
    "scheduler_missed",
    "high",
    (input.missedSchedulerRuns ?? 0) >= ALERT_THRESHOLDS.schedulerMissedRuns,
    input.missedSchedulerRuns ?? 0,
    ALERT_THRESHOLDS.schedulerMissedRuns,
  );
  push(
    "arenaflow-scheduler",
    "scheduler_overdue",
    "warning",
    (input.oldestOverdueMs ?? 0) > ALERT_THRESHOLDS.schedulerOverdueMs,
    input.oldestOverdueMs ?? 0,
    ALERT_THRESHOLDS.schedulerOverdueMs,
  );

  const baseErr = Math.max(1, input.baselineAuthOrRateErrors ?? 1);
  const curErr = input.currentAuthOrRateErrors ?? 0;
  const spike =
    curErr >= ALERT_THRESHOLDS.abuseMinAbsolute &&
    curErr >= baseErr * ALERT_THRESHOLDS.abuseMultiplier;
  push(
    "arenaflow-api",
    "abuse_dependency_spike",
    "high",
    spike,
    curErr,
    Math.max(ALERT_THRESHOLDS.abuseMinAbsolute, baseErr * ALERT_THRESHOLDS.abuseMultiplier),
  );
  return out;
}

/**
 * In-memory deduplicating alert sink for local tests and staging rehearsals.
 * Suppresses repeated identical firing alerts and emits transitions on recovery.
 */
export function createMemoryAlertSink() {
  const active = new Map<string, AlertSignal>();
  const delivered: AlertSignal[] = [];
  return {
    delivered,
    active,
    receive(signals: AlertSignal[]) {
      for (const s of signals) {
        const prev = active.get(s.dedupeKey);
        if (s.state === "firing") {
          if (!prev) {
            active.set(s.dedupeKey, s);
            delivered.push(s);
          }
        } else if (prev) {
          active.delete(s.dedupeKey);
          delivered.push(s);
        }
      }
    },
  };
}
