# ArenaFlow Staging Verification Matrix (Stage 6H)

**Status:** **Not yet executed against hosted staging.** Every row requiring live Firebase/Cloudflare services is honestly marked `BLOCKED` until H2 prerequisites are supplied. No skipped or blocked test is counted as a pass.

---

## 1. H1 — Read-Only Preflight Evidence
- Command: `npm.cmd run preflight:staging --prefix backend`
- Latest local result recorded in [DAILY_LOG.md](DAILY_LOG.md): `errors: []`, `readiness: "blocked"` (expected external prerequisites listed below).

| Blocker | Action Needed | Owner |
|---|---|---|
| `missing_staging_android_app_id` | Register staging Android app in `arenaflow-staging`, set `FIREBASE_ANDROID_APP_ID`, update `environment.test.ts` | Release owner |
| `missing_api_controlled_route` | Attach controlled staging route/domain in Cloudflare | Release owner |
| `staging_api_secret_not_provisioned` | Grant `runtime-role.json` to `arenaflow-api@arenaflow-staging` and upload secret via Wrangler | Release owner |
| `staging_scheduler_secret_not_provisioned` | Create `arenaflow-scheduler@arenaflow-staging`, grant `scheduler-role.json`, and upload secret via Wrangler | Release owner |

---

## 2. H4 — Hosted Access & Failure Matrix

| Test | Status | Evidence / Run ID |
|---|---|---|
| `GET /health` liveness + headers | BLOCKED | Needs staging deploy |
| Authorized `GET /v1/sports/football/operations/{freshKey}` | BLOCKED | Needs App Check + Auth + secret |
| Missing/expired/wrong-app token denied | BLOCKED | Needs staging deploy |
| Disabled/revoked/suspended account denied | BLOCKED | Needs staging test accounts |
| Cross-sport / wrong organizer / replaced scorer denied | BLOCKED | Needs staging test accounts |
| Duplicate mutation idempotency replay | BLOCKED | Needs staging deploy |
| Direct Firestore allow/deny matrix | BLOCKED | Needs staging rules release |
| Controlled `429` + `Retry-After` | BLOCKED | Needs staging deploy |

---

## 3. H5 — Four-Sport Hosted Pilots (4-team knockout, 12 matches, 4 champions)

| Sport | Status | Run ID | Notes |
|---|---|---|---|
| Football (goals, cards, sub, added time, shootout) | BLOCKED | — | Passed locally on emulators |
| Cricket (deliveries, extras, free hit, retired hurt, wicket, amend, T20) | BLOCKED | — | Passed locally on emulators |
| Basketball (subs, fouls, timeouts, quarters, OT) | BLOCKED | — | Passed locally on emulators |
| Volleyball (side-out, rotations, deuce, decider) | BLOCKED | — | Passed locally on emulators |

---

## 4. H6–H7 — Scheduler, Recovery & Decision for 6I

| Gate | Status | Evidence |
|---|---|---|
| Scheduler discovery dry-run & 2-min healthy closure target | BLOCKED | Local unit & 24-closure emulator tests passed |
| Native Cloudflare Worker CPU profiling | BLOCKED | Local Node timings only (Windows `workerd` failed on Day 4B) |
| Staging-verified `scoringState` / `events.action` / `operations.result` exemptions | BLOCKED | Candidate evaluation in [STAGE_6E_6F_REPORT.md](STAGE_6E_6F_REPORT.md) |
| Hosted alert firing/recovery & Worker rollback drill | BLOCKED | Local tests passed in `stage6g.test.ts` |
| **Decision for Stage 6I** | **HOLD** | Complete H2–H7 before aggressive performance testing |
