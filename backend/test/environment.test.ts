import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  projects,
  hostedTarget,
  requireHostedIdentity,
} from "../src/config/environment.ts";
import disabled from "../src/config/disabled.ts";

const json = (path: string) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const config = json("../wrangler.json");

test("no default deployment or project crossover", () => {
  assert.deepEqual(json("../../.firebaserc").projects, projects);
  assert.equal(new Set(Object.values(projects)).size, 3);
  assert.equal(projects.local, "demo-arenaflow");
  assert.equal(
    projects.production,
    json("../../firebase.json").flutter.platforms.android.default.projectId,
  );
  assert.deepEqual(Object.keys(config.env).sort(), ["production", "staging"]);
  const limits = Object.values(config.env).flatMap((v: any) => v.ratelimits);
  assert.equal(new Set(limits.map((l) => l.namespace_id)).size, 6);
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  for (const name of ["main", "name", "routes", "route", "triggers", "vars"])
    assert.ok(!(name in config));
  assert.equal(disabled.fetch().status, 503);
});
for (const stage of ["staging", "production"] as const) {
  const entry = config.env[stage];
  const other = stage === "production" ? "staging" : "production";
  const credential = (id: string) =>
    JSON.stringify({
      type: "service_account",
      project_id: id,
      client_email: "arenaflow-api@" + id + ".iam.gserviceaccount.com",
      private_key: "dummy",
    });
  test(
    stage + " pins bindings and rejects local or crossed environments",
    () => {
      assert.equal(entry.name, "arenaflow-api-" + stage);
      const expectedKeys =
        stage === "staging"
          ? ["name", "ratelimits", "secrets", "vars", "workers_dev"]
          : ["name", "ratelimits", "secrets", "vars"];
      assert.deepEqual(Object.keys(entry).sort(), expectedKeys);
      if (stage === "staging") assert.equal(entry.workers_dev, true);
      else assert.equal(entry.workers_dev, undefined);
      assert.deepEqual(entry.secrets.required, [
        "FIREBASE_SERVICE_ACCOUNT_JSON",
      ]);
      const vars = entry.vars;
      assert.deepEqual(vars, {
        FIREBASE_ANDROID_APP_ID:
          stage === "production"
            ? json("../../firebase.json").flutter.platforms.android.default
                .appId
            : "1:873498019005:android:1ab5f17af0afbcfdb523d4",
        ARENA_ENV: stage,
        FIREBASE_PROJECT_ID: projects[stage],
        FIRESTORE_DATABASE_ID: "(default)",
        MAINTENANCE_MODE: stage === "staging" ? "true" : "false",
        MAINTENANCE_CHECK_DOC: "false",
      });
      assert.equal(hostedTarget(stage, vars).projectId, projects[stage]);
      for (const overrides of [
        { ARENA_ENV: other },
        { FIREBASE_PROJECT_ID: projects[other] },
        { FIREBASE_PROJECT_ID: projects.local },
        { FIRESTORE_DATABASE_ID: "test" },
        { TEST_SCORING: "emulator" },
        { FIRESTORE_EMULATOR_HOST: "localhost" },
        { MODE: "emulator" },
        { FIREBASE_AUTH_EMULATOR_HOST: "localhost" },
      ]) {
        assert.throws(
          () => hostedTarget(stage, { ...vars, ...overrides }),
          /Invalid hosted/,
        );
      }
      assert.throws(() => hostedTarget(stage, {}));
    },
  );
  test(
    stage + " requires a matching identity and redacts parser errors",
    () => {
      const check = (value: unknown) =>
        requireHostedIdentity(stage, {
          ...entry.vars,
          FIREBASE_SERVICE_ACCOUNT_JSON: value,
        });
      for (const value of [
        undefined,
        "secret-fragment",
        "{}",
        credential(projects[other]),
        credential(projects.local),
      ]) {
        assert.throws(() => check(value), {
          message: "Invalid backend identity",
        });
      }
      assert.equal(
        check(credential(projects[stage])).projectId,
        projects[stage],
      );
    },
  );
}

test("API runtime role has no list, admin, or user mutation permissions", () => {
  const role = json("../config/runtime-role.json");
  assert.deepEqual(role.includedPermissions.slice().sort(), [
    "datastore.databases.get",
    "datastore.entities.create",
    "datastore.entities.delete",
    "datastore.entities.get",
    "datastore.entities.update",
    "firebaseauth.users.get",
  ]);
});
