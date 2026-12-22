import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validateStagingPreflight,
  STAGING_TARGET,
  type PreflightInput,
} from "../src/config/preflight.ts";

function validInput(): PreflightInput {
  return {
    apiWrangler: {
      workers_dev: false,
      preview_urls: false,
      env: {
        staging: {
          name: STAGING_TARGET.apiWorker,
          vars: {
            ARENA_ENV: "staging",
            FIREBASE_PROJECT_ID: STAGING_TARGET.projectId,
            FIRESTORE_DATABASE_ID: "(default)",
            FIREBASE_ANDROID_APP_ID: `1:${STAGING_TARGET.projectNumber}:android:abcdef123456`,
            MAINTENANCE_MODE: "true",
          },
          secrets: { required: ["FIREBASE_SERVICE_ACCOUNT_JSON"] },
          ratelimits: [{}, {}, {}],
          routes: [{ pattern: "staging-api.example.invalid/*" }],
        },
      },
    },
    schedulerWrangler: {
      workers_dev: false,
      preview_urls: false,
      env: {
        staging: {
          name: STAGING_TARGET.schedulerWorker,
          vars: {
            ARENA_ENV: "staging",
            FIREBASE_PROJECT_ID: STAGING_TARGET.projectId,
            FIRESTORE_DATABASE_ID: "(default)",
            SCHEDULER_ENABLED: "false",
          },
          secrets: { required: ["FIREBASE_SERVICE_ACCOUNT_JSON"] },
        },
      },
    },
    firebaserc: { projects: { staging: STAGING_TARGET.projectId } },
    hasStagingServiceAccountSecret: true,
    hasSchedulerServiceAccountSecret: true,
  };
}

test("6H.1: validateStagingPreflight passes a fully configured staging manifest", () => {
  const report = validateStagingPreflight(validInput());
  assert.equal(report.readiness, "ready");
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.blockers, []);
  assert.deepEqual(report.warnings, []);
});

test("6H.1: validateStagingPreflight rejects production IDs, emulator vars, defaults, and open previews", () => {
  const bad = validInput();
  bad.apiWrangler.workers_dev = true;
  bad.apiWrangler.preview_urls = true;
  bad.apiWrangler.env!.staging.vars!.FIREBASE_PROJECT_ID = "arenaflow-2db49";
  bad.apiWrangler.env!.staging.vars!.TEST_SCORING = "emulator";
  bad.apiWrangler.env!.staging.vars!.FIREBASE_ANDROID_APP_ID = "1:811838786938:android:wrong";
  bad.firebaserc.projects!.default = "arenaflow-staging";
  bad.hasStagingServiceAccountSecret = false;
  bad.hasSchedulerServiceAccountSecret = false;

  const report = validateStagingPreflight(bad);
  assert.equal(report.readiness, "blocked");
  assert.ok(report.errors.includes("api_workers_dev_enabled"));
  assert.ok(report.errors.includes("api_preview_urls_enabled"));
  assert.ok(report.errors.includes("api_wrong_project_id"));
  assert.ok(report.errors.includes("api_references_production"));
  assert.ok(report.errors.includes("api_emulator_var_TEST_SCORING"));
  assert.ok(report.errors.includes("invalid_staging_android_app_id"));
  assert.ok(report.errors.includes("firebaserc_has_default_alias"));
  assert.ok(report.blockers.includes("staging_api_secret_not_provisioned"));
  assert.ok(report.blockers.includes("staging_scheduler_secret_not_provisioned"));
});

test("6H.1: validateStagingPreflight flags missing Android App ID and route as blockers", () => {
  const input = validInput();
  input.apiWrangler.env!.staging.vars!.FIREBASE_ANDROID_APP_ID = "";
  input.apiWrangler.env!.staging.routes = [];
  input.apiWrangler.env!.staging.vars!.MAINTENANCE_MODE = "false";
  input.schedulerWrangler.env!.staging.vars!.SCHEDULER_ENABLED = "true";

  const report = validateStagingPreflight(input);
  assert.equal(report.readiness, "blocked");
  assert.deepEqual(report.errors, []);
  assert.ok(report.blockers.includes("missing_staging_android_app_id"));
  assert.ok(report.blockers.includes("missing_api_controlled_route"));
  assert.ok(report.warnings.includes("api_initial_maintenance_mode_is_false"));
  assert.ok(report.warnings.includes("scheduler_enabled_before_h6_gate"));
});

test("6H.1: validateStagingPreflight accepts zero-cost staging-only workers_dev with warning", () => {
  const input = validInput();
  input.apiWrangler.env!.staging.routes = [];
  input.apiWrangler.env!.staging.workers_dev = true;

  const report = validateStagingPreflight(input);
  assert.equal(report.readiness, "ready");
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.blockers, []);
  assert.ok(report.warnings.includes("staging_uses_temporary_workers_dev"));
});
