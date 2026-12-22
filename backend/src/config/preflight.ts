import { projects } from "./environment.ts";

export const STAGING_TARGET = {
  env: "staging",
  projectId: projects.staging,
  projectNumber: "873498019005",
  databaseId: "(default)",
  region: "asia-south1",
  apiWorker: "arenaflow-api-staging",
  schedulerWorker: "arenaflow-scheduler-staging",
  apiServiceAccount: "arenaflow-api@arenaflow-staging.iam.gserviceaccount.com",
  schedulerServiceAccount:
    "arenaflow-scheduler@arenaflow-staging.iam.gserviceaccount.com",
} as const;

export type PreflightInput = {
  apiWrangler: {
    workers_dev?: boolean;
    preview_urls?: boolean;
    env?: Record<
      string,
      {
        name?: string;
        workers_dev?: boolean;
        vars?: Record<string, unknown>;
        secrets?: { required?: string[] };
        ratelimits?: unknown[];
        triggers?: { crons?: string[] };
        routes?: unknown[];
      }
    >;
  };
  schedulerWrangler: {
    workers_dev?: boolean;
    preview_urls?: boolean;
    env?: Record<
      string,
      {
        name?: string;
        vars?: Record<string, unknown>;
        secrets?: { required?: string[] };
        triggers?: { crons?: string[] };
      }
    >;
  };
  firebaserc: { projects?: Record<string, string> };
  gitRevision?: string;
  digests?: Record<string, string>;
  hasStagingServiceAccountSecret?: boolean;
  hasSchedulerServiceAccountSecret?: boolean;
};

export type PreflightReport = {
  stage: "staging";
  target: typeof STAGING_TARGET;
  gitRevision: string;
  readiness: "ready" | "blocked";
  errors: string[];
  blockers: string[];
  warnings: string[];
  digests: Record<string, string>;
};

export function validateStagingPreflight(
  input: PreflightInput,
): PreflightReport {
  const errors: string[] = [];
  const blockers: string[] = [];
  const warnings: string[] = [];

  const apiCfg = input.apiWrangler.env?.staging;
  const schedCfg = input.schedulerWrangler.env?.staging;

  if (!apiCfg) errors.push("missing_api_staging_env");
  if (!schedCfg) errors.push("missing_scheduler_staging_env");

  if (input.apiWrangler.workers_dev !== false) errors.push("api_workers_dev_enabled");
  if (input.apiWrangler.preview_urls !== false) errors.push("api_preview_urls_enabled");
  if (input.schedulerWrangler.workers_dev !== false) {
    errors.push("scheduler_workers_dev_enabled");
  }
  if (input.schedulerWrangler.preview_urls !== false) {
    errors.push("scheduler_preview_urls_enabled");
  }

  if (input.firebaserc.projects?.staging !== STAGING_TARGET.projectId) {
    errors.push("firebaserc_staging_mismatch");
  }
  if ("default" in (input.firebaserc.projects ?? {})) {
    errors.push("firebaserc_has_default_alias");
  }

  const checkVars = (prefix: string, vars?: Record<string, unknown>) => {
    if (!vars) {
      errors.push(`${prefix}_missing_vars`);
      return;
    }
    if (vars.ARENA_ENV !== "staging") errors.push(`${prefix}_wrong_arena_env`);
    if (vars.FIREBASE_PROJECT_ID !== STAGING_TARGET.projectId) {
      errors.push(`${prefix}_wrong_project_id`);
    }
    if (vars.FIREBASE_PROJECT_ID === projects.production) {
      errors.push(`${prefix}_references_production`);
    }
    if (vars.FIRESTORE_DATABASE_ID !== STAGING_TARGET.databaseId) {
      errors.push(`${prefix}_wrong_database_id`);
    }
    for (const forbidden of [
      "FIRESTORE_EMULATOR_HOST",
      "FIREBASE_AUTH_EMULATOR_HOST",
      "TEST_SCORING",
      "MODE",
    ]) {
      if (forbidden in vars) errors.push(`${prefix}_emulator_var_${forbidden}`);
    }
  };

  if (apiCfg) {
    if (apiCfg.name !== STAGING_TARGET.apiWorker) errors.push("api_worker_name_mismatch");
    checkVars("api", apiCfg.vars);
    const appId = apiCfg.vars?.FIREBASE_ANDROID_APP_ID;
    if (typeof appId !== "string" || !appId) {
      blockers.push("missing_staging_android_app_id");
    } else if (
      !appId.startsWith(`1:${STAGING_TARGET.projectNumber}:android:`) ||
      !/^1:\d+:android:[a-f0-9]+$/.test(appId)
    ) {
      errors.push("invalid_staging_android_app_id");
    }
    if (!apiCfg.secrets?.required?.includes("FIREBASE_SERVICE_ACCOUNT_JSON")) {
      errors.push("api_missing_required_secret_decl");
    }
    if (!Array.isArray(apiCfg.ratelimits) || apiCfg.ratelimits.length < 3) {
      errors.push("api_missing_rate_limits");
    }
    if (!Array.isArray(apiCfg.routes) || apiCfg.routes.length === 0) {
      if (apiCfg.workers_dev === true) {
        warnings.push("staging_uses_temporary_workers_dev");
      } else {
        blockers.push("missing_api_controlled_route");
      }
    }
    if (apiCfg.vars?.MAINTENANCE_MODE !== "true") {
      warnings.push("api_initial_maintenance_mode_is_false");
    }
  }

  if (schedCfg) {
    if (schedCfg.name !== STAGING_TARGET.schedulerWorker) {
      errors.push("scheduler_worker_name_mismatch");
    }
    checkVars("scheduler", schedCfg.vars);
    if (!schedCfg.secrets?.required?.includes("FIREBASE_SERVICE_ACCOUNT_JSON")) {
      errors.push("scheduler_missing_required_secret_decl");
    }
    if (schedCfg.vars?.SCHEDULER_ENABLED !== "false") {
      warnings.push("scheduler_enabled_before_h6_gate");
    }
    if (Array.isArray(schedCfg.triggers?.crons) && schedCfg.triggers!.crons!.length > 0) {
      warnings.push("scheduler_cron_trigger_already_configured");
    }
  }

  if (!input.hasStagingServiceAccountSecret) {
    blockers.push("staging_api_secret_not_provisioned");
  }
  if (!input.hasSchedulerServiceAccountSecret) {
    blockers.push("staging_scheduler_secret_not_provisioned");
  }

  return {
    stage: "staging",
    target: STAGING_TARGET,
    gitRevision: input.gitRevision ?? "unknown",
    readiness: errors.length === 0 && blockers.length === 0 ? "ready" : "blocked",
    errors,
    blockers,
    warnings,
    digests: input.digests ?? {},
  };
}
