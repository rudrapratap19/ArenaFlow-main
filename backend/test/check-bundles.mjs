// Run the actual Wrangler bundles locally. Never use hosted credentials here.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const config = JSON.parse(
  await readFile(new URL("../wrangler.json", import.meta.url), "utf8"),
);
for (const stage of ["staging", "production"]) {
  const file = new URL(
    "../.wrangler/build/" + stage + "/" + stage + ".js",
    import.meta.url,
  );
  const code = await readFile(file, "utf8");
  assert.doesNotMatch(
    code,
    /simulated:\s*(?:true|!0)|127\.0\.0\.1:8080|Bearer owner|projects\/demo-arenaflow\//,
  );
  const worker = (await import(file.href)).default;
  const vars = config.env[stage].vars;
  const wrong =
    config.env[stage === "production" ? "staging" : "production"].vars;
  const check = (path, env) =>
    worker.fetch(new Request("https://test.invalid" + path), env);
  assert.equal((await check("/health", vars)).status, 200);
  assert.equal((await check("/health", wrong)).status, 503);
  for (const sport of ["football", "basketball", "cricket", "volleyball"]) {
    const path = "/v1/sports/" + sport + "/operations/test";
    assert.equal((await check(path, vars)).status, 503);
    const fake = {
      ...vars,
      EDGE_LIMIT: { limit: async () => ({ success: true }) },
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        type: "service_account",
        project_id: vars.FIREBASE_PROJECT_ID,
        client_email:
          "arenaflow-api@" +
          vars.FIREBASE_PROJECT_ID +
          ".iam.gserviceaccount.com",
        private_key: "dummy",
      }),
    };
    assert.equal((await check(path, fake)).status, 401);
    assert.equal(
      (await check(path, { ...fake, TEST_SCORING: "emulator" })).status,
      503,
    );
  }
  console.log(stage + " bundle passed");
}
const schedulerConfig = JSON.parse(
  await readFile(new URL("../wrangler.scheduler.json", import.meta.url), "utf8"),
);
for (const stage of ["staging", "production"]) {
  const entry = stage === "staging" ? "scheduler.js" : "scheduler-production.js";
  const file = new URL(
    "../.wrangler/build/scheduler-" + stage + "/" + entry,
    import.meta.url,
  );
  const code = await readFile(file, "utf8");
  assert.doesNotMatch(
    code,
    /simulated:\s*(?:true|!0)|127\.0\.0\.1:8080|Bearer owner|projects\/demo-arenaflow\/|identitytoolkit/,
  );
  const worker = (await import(file.href)).default;
  assert.equal(typeof worker.scheduled, "function");
  assert.equal(worker.fetch, undefined, "scheduler worker must not expose fetch");
  const vars = schedulerConfig.env[stage].vars;
  assert.equal(vars.SCHEDULER_ENABLED, "false");
  // Disabled by default -> returns cleanly with no credentials.
  await worker.scheduled({ scheduledTime: Date.now() }, vars);
  // Rejects API service account identity when enabled.
  await assert.rejects(() =>
    worker.scheduled(
      { scheduledTime: Date.now() },
      {
        ...vars,
        SCHEDULER_ENABLED: "true",
        FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
          type: "service_account",
          project_id: vars.FIREBASE_PROJECT_ID,
          client_email:
            "arenaflow-api@" + vars.FIREBASE_PROJECT_ID + ".iam.gserviceaccount.com",
          private_key: "dummy",
        }),
      },
    ),
  );
  console.log("scheduler " + stage + " bundle passed");
}
