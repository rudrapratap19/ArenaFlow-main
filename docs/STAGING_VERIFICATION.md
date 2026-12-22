# ArenaFlow Staging Verification Matrix (Stage 6H)

**Status:** **H3 deployed & basic H4 smoke checks passed** (`https://arenaflow-api-staging.rpsinghiiitr.workers.dev`, version `6725e16c-8f75-48f9-859e-dab454901d1c`, `MAINTENANCE_MODE: "true"`, `SCHEDULER_ENABLED: "false"`, billing off, `arenaflow-2db49` untouched). Remaining authenticated H4–H7 rows remain `BLOCKED` until staging test accounts + App Check debug token are exercised. No skipped or blocked test is counted as a pass.

---

## 1. H1–H3 — Provisioning & Deploy Evidence
- `FIREBASE_ANDROID_APP_ID`: `1:873498019005:android:1ab5f17af0afbcfdb523d4` (`com.rudrapratap.arenaflow.staging`).
- Zero-cost staging route: `env.staging.workers_dev: true` (warning `staging_uses_temporary_workers_dev` tracked; `production` & `scheduler` stay `workers_dev: false`, `preview_urls: false`).
- IAM custom roles created in `arenaflow-staging` only: `arenaflowApiRole` (6 perms, no `list`) and `arenaflowSchedulerRole` (5 perms, no `delete`/`firebaseauth`).
- Encrypted `FIREBASE_SERVICE_ACCOUNT_JSON` secret confirmed via `wrangler secret list` on both `arenaflow-api-staging` and `arenaflow-scheduler-staging` (local key files deleted after upload).
- `firestore.indexes.json` (**14** composite indexes + `versions.players` exemption) deployed to `arenaflow-staging` while locked deny-all rules remain active.
- `arenaflow-api-staging` deployed cleanly: **156.01 KiB** (`47.75 KiB` gzip), **Worker Startup Time: 3 ms**, Version ID `6725e16c-8f75-48f9-859e-dab454901d1c`.

---

## 2. H4 — Hosted Access & Failure Matrix

| Test | Status | Evidence / Run ID |
|---|---|---|
| `GET /health` liveness + headers | **PASSED** | `200`, `cache-control: no-store`, `x-request-id: 37f0521f-90c3-459f-b4b4-df4e84b3ac87`, `{"status":"ok"}` |
| `GET /sports/football` (non-`/v1` route) | **PASSED** | `404`, `cache-control: no-store`, `x-request-id: d4cb6187-ca24-46da-96fa-f767cf1bc1af` |
| Authorized `GET /v1/sports/football/operations/{freshKey}` | BLOCKED | Needs App Check debug token + Auth test user |
| Missing/expired/wrong-app token denied | **PASSED (missing)** | Unauth `GET /v1/sports/football/operations/freshkey1234567890` → `401`, `x-request-id: fc7b1b35-4532-4586-96fa-f767cf1bc1af` |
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
