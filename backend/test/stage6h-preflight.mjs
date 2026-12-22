import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { validateStagingPreflight } from "../src/config/preflight.ts";

const root = resolve(import.meta.dirname, "../..");
const readJson = (rel) => JSON.parse(readFileSync(resolve(root, rel), "utf8"));
const sha256 = (rel) =>
  createHash("sha256")
    .update(readFileSync(resolve(root, rel)))
    .digest("hex")
    .slice(0, 16);

let gitRevision = "unknown";
try {
  gitRevision = execSync("git rev-parse --short HEAD", { cwd: root, encoding: "utf8" }).trim();
} catch {
  // Ignore git lookup errors outside a repo.
}

const report = validateStagingPreflight({
  apiWrangler: readJson("backend/wrangler.json"),
  schedulerWrangler: readJson("backend/wrangler.scheduler.json"),
  firebaserc: readJson(".firebaserc"),
  gitRevision,
  digests: {
    "firestore.rules": sha256("firestore.rules"),
    "firestore.indexes.json": sha256("firestore.indexes.json"),
    "backend/config/firestore.locked.rules": sha256("backend/config/firestore.locked.rules"),
    "backend/config/firestore.maintenance.rules": sha256("backend/config/firestore.maintenance.rules"),
    "backend/config/runtime-role.json": sha256("backend/config/runtime-role.json"),
    "backend/config/scheduler-role.json": sha256("backend/config/scheduler-role.json"),
  },
  // Read-only local preflight never inspects or prints live cloud secrets.
  hasStagingServiceAccountSecret: false,
  hasSchedulerServiceAccountSecret: false,
});

console.log(JSON.stringify(report, null, 2));

const reportOnly = process.argv.includes("--report");
if (report.errors.length > 0 || (!reportOnly && report.readiness !== "ready")) {
  process.exitCode = 1;
}
