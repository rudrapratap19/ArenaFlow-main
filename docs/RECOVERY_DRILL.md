# ArenaFlow Recovery Inventory & Drill Report (Stage 6G.6)

**Status:** Local no-billing emulator drill verified (2026-12-22). Hosted managed backup/export requires Firebase billing and remains **blocked pending approval**.

---

## 1. Recovery Objectives & Asset Inventory

| Target | Staging Drill Objective | Production Objective |
|---|---|---|
| Code rollback (RTO) | <= 15 minutes | Confirm before Stage 6J |
| Consistent fictional snapshot restore (RTO) | <= 60 minutes | Confirm before Stage 6J |
| Data loss window (RPO) | Last consistent exported snapshot | **Blocked** (requires approved hosted backup plan) |

| Asset | Recovery Source | Verification Method |
|---|---|---|
| Worker, rules, indexes, config | Tagged Git source, `package-lock.json`, dry-run bundle digests, `wrangler*.json` | Rebuild & run `check:bundles` |
| Private Firestore records | Consistent snapshot (`users`, `sports/*`, `tournaments`, `registrations/versions`, `matches/events/results`, `auditLogs`, receipts) | Collection counts, SHA-256 checksum, G4 inspector |
| Public projections | Snapshot or rebuild from authoritative private records | Parity check against `publicEvents`, `publicFixtures`, `timeline`, `stats` |
| Firebase Auth & App Check | Separate identity inventory (never reactivate suspended accounts from stale snapshots) | UID mapping & revocation check |
| Operational state | `systemJobs/registrationExpiry`, `retries`, `systemControls/maintenance` | Reconcile against current deadlines; keep `SCHEDULER_ENABLED="false"` during restore |
| Secrets & IAM | Secret references + [runtime-role.json](../backend/config/runtime-role.json) + [scheduler-role.json](../backend/config/scheduler-role.json) | Reissue credentials safely; zero plaintext secrets in Git |

---

## 2. Local No-Billing Emulator Drill Evidence (`backend/test/recovery-drill.mjs`)

- **Command:** `firebase emulators:exec --project demo-arenaflow --only "auth,firestore" "node --test backend/test/recovery-drill.mjs"`
- **Dataset:** Fictional 4-sport dataset (`football`, `cricket`, `basketball`, `volleyball` — published, opened, and closed tournaments + `systemJobs/registrationExpiry` checkpoint)
- **Measured result:** `RECOVERY_DRILL: docs=30 sha256=4cac98f1f3d2 elapsedMs=3252 status=clean`
- **Checks passed:**
  1. Exported consistent snapshot walking root collections **and** virtual `sports/{sport}` parent documents (`30` docs, SHA-256 checksum recorded).
  2. Verified restore guard **rejects wrong target project** (`arenaflow-2db49` rejected).
  3. Verified restore guard **rejects corrupted checksum** (`0000...` rejected).
  4. Verified restore guard **rejects missing required collections** (`users/`, `publicEvents/`, `sports/`).
  5. Wiped emulator database (`0` docs verified), restored strictly from snapshot, confirmed exact doc count (`30`) and identical SHA-256 checksum (`4cac98f1f3d2...`).
  6. Ran pure G4 `inspectCompetitionReadOnly` across all **4** sports: **`status: "clean"`** with zero findings.
- **Elapsed time:** **3.25 seconds** (emulator scale; hosted recovery time depends on database size and approved backup mechanism).

---

## 3. Limitations & Hosted Gate
- Firebase managed Firestore export/import requires billing (**not enabled** in `arenaflow-staging`). Production data recovery remains marked **blocked** until an approved hosted recovery path and RPO/RTO are signed off prior to Stage 6J.
- `backend/config/firestore.maintenance.rules` was authored alongside `firestore.rules`; live staging rules deployment and rollback timing remain Stage 6H checks.
