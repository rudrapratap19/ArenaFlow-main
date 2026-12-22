# ArenaFlow Staging Runbook (Stage 6H)

**Status:** Preflight ready locally; **hosted execution blocked** pending staging secrets, Android app registration, controlled route, and IAM approvals. **Production (`arenaflow-2db49`) is excluded from every command in this runbook.**

---

## 1. Staging Target Facts (H1)

| Resource | Expected Staging Value |
|---|---|
| Firebase project | `arenaflow-staging` (number `873498019005`, `asia-south1` Mumbai, billing **off**) |
| Firestore database | `(default)` (currently locked with `backend/config/firestore.locked.rules`) |
| API Worker | `arenaflow-api-staging` (`workers_dev: false`, `preview_urls: false`) |
| Scheduler Worker | `arenaflow-scheduler-staging` (`scheduled()` only, `SCHEDULER_ENABLED: "false"`) |
| API identity | `arenaflow-api@arenaflow-staging.iam.gserviceaccount.com` ([runtime-role.json](../backend/config/runtime-role.json)) |
| Scheduler identity | `arenaflow-scheduler@arenaflow-staging.iam.gserviceaccount.com` ([scheduler-role.json](../backend/config/scheduler-role.json)) |

---

## 2. Read-Only Local Preflight (Safe to Run Anytime)

```powershell
npm.cmd run check --prefix backend
npm.cmd test --prefix backend
npm.cmd run check:bundles --prefix backend
npm.cmd run preflight:staging --prefix backend
```

*Expected before live provisioning:* `readiness: "blocked"` with **0 `errors`** and the 4 known external blockers (`missing_staging_android_app_id`, `missing_api_controlled_route`, `staging_api_secret_not_provisioned`, `staging_scheduler_secret_not_provisioned`).

---

## 3. Controlled Release Sequence (H2–H6 — Requires User Approval & Live Access)

1. **H2 — Identities & App Check:**
   - Register staging Android package (confirm final app ID before replacing `com.example.arenaflow`) and populate `FIREBASE_ANDROID_APP_ID` in `backend/wrangler.json` (`env.staging`).
   - Enable staging App Check provider (note: debug token testing does not prove Play Integrity readiness).
   - Create isolated staging test accounts (participant, unrelated participant, 1-sport organizer, other-sport organizer, scorer, replacement scorer, revoked scorer, suspended user, unverified user).
   - Grant least-privilege staging roles from `runtime-role.json` (API) and `scheduler-role.json` (scheduler). Provision `FIREBASE_SERVICE_ACCOUNT_JSON` secrets via Wrangler secret manager (never Git).
2. **H3 — Ordered Deploy:**
   - Deploy `firestore.indexes.json` (**14** composite indexes + `versions.players` exemption) while locked rules remain active; wait for READY status.
   - Deploy `arenaflow-api-staging` on a controlled staging route with `MAINTENANCE_MODE="true"` and `SCHEDULER_ENABLED="false"`.
   - Run H4 checks; apply reviewed `firestore.rules` to staging only after rule checks pass.
   - Flip `MAINTENANCE_MODE="false"` for the bounded H5 pilot window.
   - Deploy `arenaflow-scheduler-staging` with `SCHEDULER_ENABLED="false"`, verify discovery read-only, then run one supervised H6 window.
3. **H7 — Recovery & Cleanup:**
   - Send one synthetic alert (verify firing, dedupe, recovery).
   - Test `MAINTENANCE_MODE="true"` + `firestore.maintenance.rules`, then restore.
   - Roll back one Worker version and redeploy candidate; record elapsed RTO.
   - Rehearse isolated restore per [RECOVERY_DRILL.md](RECOVERY_DRILL.md).
   - Turn off temporary routes, set `SCHEDULER_ENABLED="false"`, revoke temporary debug tokens/access, and verify billing posture remains unchanged.
