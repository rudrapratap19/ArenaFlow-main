# Stage 6E and 6F — Database Optimization & Scheduler Report

**Status:** Verified locally on emulators (2026-12-22). Hosted cron triggers remain **disabled** (`SCHEDULER_ENABLED: "false"`). No hosted deployment or billing changes made.

---

## 1. Stage 6E — Measured Budgets & Optimization Results

### 1.1 Safe Optimization Applied
- **Request-scoped metrics (`backend/src/core/metrics.ts`):** Attached optionally to `Env.metrics` (never global mutable state). Tracks RPC calls, lookups, attempted vs committed writes by operation & PII-free collection bucket, payload/response bytes, `authCalls`, `tokenExchanges` (wired into `google.ts`, `security.ts`, `api.ts`, and `scheduler.ts`), conflicts, retries, and wall time. Machine-readable baseline captured in [baseline-6e.json](../backend/test/baseline-6e.json).
- **`GET /history` read reduction (`backend/src/commands/scoring.ts`):** Skips the 4 unused registration/version lineup doc reads on `history` requests (while retaining `isActiveUser`, `matchAccess`, `requirePublished`, `resolved.home`/`away` in-memory invariants, stale-version checks, and `events`/`timeline` pairing).
  - **Before:** `10 + 2P` lookups (`50` at `P=20`)
  - **After:** `6 + 2P` lookups (**`46`** at `P=20`, **-4 lookups / -8% per page**)
- **Scheduler OAuth scope isolation (`backend/src/hosted/google.ts`):** `schedulerStore` requests only `https://www.googleapis.com/auth/datastore` (zero `identitytoolkit` in the compiled scheduler Worker bundle). API keeps the combined scope token for zero extra cold-start token exchanges.

### 1.2 Measured T20 Budget (`backend/test/scoring-cricket-budget.mjs`, 4-team bracket semifinal)
- `eventSeq`: **286**
- `publicFixtures` bytes: **1,627 B** (well below **4,096 B** limit)
- `matches` bytes: **5,510 B**
- `GET /scoringState`: **10** lookups (`stateLookups=10`)
- Single live `POST /events` delivery: **11** lookups, **9** writes, **20,962 B** commit (`deliveryLookups=11`, `deliveryWrites=9`, `deliveryCommitBytes=20962`)
- Paginated `GET /history?limit=20` (2 pages, zero gaps/duplicates): **46** lookups strictly asserted (`historyLookups=46`, **182 ms** total across both pages)
- Early-ball `POST /events/2/amend` (strictly asserted **committed**): **573** lookups, **153** writes, **89,804 B** commit, **203 ms**
- Mid-match `POST /events/140/amend` (`midAmendStatus=committed`): **211 ms**
- `finalize` replay: **191 ms**
- Real oversized `POST /correct` (101 `voidSeqs`) on unlocked finalized semifinal rejected with `409 invalid_correction` and zero `publicFixtures` `version` or `resultRevision` mutation.
- `inspectCompetition("cricket", id)`: **0 inconsistencies**

### 1.3 Measured Closure Budgets (`backend/test/closure-budget.mjs`)
Matches the `3 + 5N` lookups and `4 + 2N` writes formula **exactly** across **all 4 sports** (`football`, `cricket`, `basketball`, `volleyball`) for **all entrant counts (`N=0,1,2,3,8,16` — 24 closures verified)**. Football detailed breakdown:

| Entrants (`N`) | RPC Calls | Lookups (`requestedDocs`) | Committed Writes (`create`/`update`) | Commit Bytes | Response Bytes | Local Wall ms |
|---:|---:|---:|---:|---:|---:|---:|
| 0 | 4 | 3 (2 found, 1 missing) | 4 (2 / 2) | 1,930 B | 4,727 B | 125 ms |
| 1 | 6 | 8 | 6 (2 / 4) | 2,746 B | 12,191 B | 136 ms |
| 2 | 6 | 13 | 8 (2 / 6) | 3,564 B | 19,365 B | 131 ms |
| 3 | 6 | 18 | 10 (2 / 8) | 4,382 B | 26,539 B | 96 ms |
| 8 | 6 | 43 | 20 (2 / 18) | 8,472 B | 62,409 B | 166 ms |
| 16 | 6 | 83 | 36 (2 / 34) | 15,018 B | 119,851 B | 134 ms |

*(Note: local emulator wall ms excludes hosted network RTT and Cloudflare Worker CPU metering. Each 16-team closure uses only **6 Firestore RPCs** — comfortably under Cloudflare Workers' 50-subrequest limit.)*

---

## 2. Composite Index Inventory (`firestore.indexes.json` — 14 Indexes + 1 Exemption)

| # | Collection Group | Scope | Fields | Primary Reader | Status |
|---|---|---|---|---|---|
| 1 | `teams` | COLLECTION | `schemaVersion, sport, ownerUid, status, createdAt DESC` | `SportsRepository.teams` | Required |
| 2 | `tournaments` | COLLECTION | `schemaVersion, sport, organizerUid, visibility, status, startsAt` | `SportsRepository.managed` | Required |
| 3 | `publicEvents` | COLLECTION | `visibility, sport, startsAt` | `SportsRepository.events` | Required |
| 4 | `publicEvents` | COLLECTION | `visibility, startsAt` | All-sports discovery | Required |
| 5 | `players` | COLLECTION | `status, createdAt` | `SportsRepository.roster` | Required |
| 6 | `registrations` | COLLECTION | `schemaVersion, sport, ownerUid, tournamentId, createdAt DESC` | `SportsRepository.history` | Required |
| 7 | `publicFixtures` | COLLECTION | `schemaVersion, sport, visibility, tournamentId, bracketVersion, round, position` | `SportsRepository.publicFixtures` | Required |
| 8 | `publicFixtures` | COLLECTION | `schemaVersion, sport, visibility, tournamentId, bracketVersion, scheduledTime` | Schedule view | Required |
| 9 | `timeline` | COLLECTION | `schemaVersion, sport, tournamentId, bracketVersion, voided, seq DESC` | Active spectator timeline | Required |
| 10 | `timeline` | COLLECTION | `schemaVersion, sport, tournamentId, bracketVersion, seq DESC` | Full spectator timeline | Required |
| 11 | `stats` | COLLECTION | `schemaVersion, sport, tournamentId, bracketVersion, teamSide, jerseyNumber` | `MatchStatsTab` | Required |
| 12 | `fixtureSummaries` | COLLECTION | `round, position` | `OrganizerBracketPage` | Required |
| 13 | `tournaments` | COLLECTION_GROUP | `status, registrationDeadline` | `expireTournament` scheduler (`runQuery`) | Required |
| 14 | `retries` | COLLECTION_GROUP | `kind, nextAttemptAt` | `expireTournament` due-retry scan (`buildDueRetriesQuery`) | Required |
| — | `versions.players` | Field exemption | `indexes: []` | Large squad snapshots | Preserved |

### 2.1 Stage 6E.4 Field-Exemption Evaluation (Staging Candidates)
A code search across `backend/src/**/*.ts` and `lib/**/*.dart` confirmed **zero queries** filter or order on the following nested map fields (all are read/written solely via document fetches/updates):

| Collection / Field | Current Index Posture | Queried in App/Backend? | Recommendation |
|---|---|---|---|
| `versions.players` | Exempt (`indexes: []`) | No | Keep exempted (large squad arrays). |
| `matches.scoringState` | Default single-field auto-index | No (only read via `get`/`scoringState`) | Candidate for `indexes: []` exemption in staging after confirming write-cost delta. |
| `events.action` | Default single-field auto-index | No (replayed by `seq` doc ID) | Candidate for `indexes: []` exemption in staging to reduce per-ball index fanout. |
| `operations.result` | Default single-field auto-index | No (fetched by idempotency key ID) | Candidate for `indexes: []` exemption in staging. |

*(No additional `fieldOverrides` were applied yet so `firestore.indexes.json` stays conservative pending staging index-size verification.)*

---

## 3. Modeled Spectator Read Costs (per 100 live score updates)

| Viewers | Fixture-only (`publicFixtures` stream) | +1 Timeline (20 rows) | +1 Stats (22 rows) | +1 Reconnect + rules `get()` overhead* | Total vs 50k Spark limit |
|---:|---:|---:|---:|---:|---:|
| 1 | 100 | 20 | 22 | 3 (1 fixture + 2 parent checks) | 145 (0.3%) |
| 10 | 1,000 | 200 | 220 | 30 | 1,450 (2.9%) |
| 100 | 10,000 | 2,000 | 2,200 | 300 | 14,500 (29.0%) |
| 500 | 50,000 | 10,000 | 11,000 | 1,500 | **72,500 — exceeds Spark** |

*(\*Firestore charges 1 billable read per query evaluation using `get()` in security rules; 1 reconnect re-reads the live fixture + 1 parent `get()` per newly opened timeline/stats listener. No hosted load test has been run yet.)*

### 3.1 Scheduler Idle & Catch-up Cost Model (`1,440` ticks/day @ 1-min cron)

| Workload | `JOB_STATE_PATH` Reads | `runQuery` Calls | Min Billable Query Reads* | Writes | Daily Total (Reads / Writes) |
|---|---:|---:|---:|---:|---:|
| Idle tick (0 due, 0 retries) | 1 | 2 (`tournaments` + `retries`) | 2 | 0 | **4,320 reads / 0 writes per day** |
| Single 16-team closure tick | 1 (check) + 1 (lease) + 1 (reset) + 83 (closure) | 2 | 2 | 1 (lease) + 1 (reset) + 36 (closure) | 88 reads / 38 writes per event |
| Backlog catch-up (100 × 16-team events) | 100 ticks × 3 + 8,300 | 200 | 200 + 100 rows | 200 + 3,600 | ~8,900 reads / ~3,800 writes |

*(\*Firestore charges a minimum of 1 document read per empty query; idle ticks perform **zero writes**, consuming **8.6%** of the 50k/day Spark read quota for 1-min cron polling.)*

---

## 4. Stage 6F — Scheduler Architecture & Rollback Runbook

- **Shared module:** `backend/src/jobs/expireTournament.ts` (zero Admin SDK imports; injected `env`, `clock`, `metrics`). Includes bounded due-retry pass with **explicit fairness** (caps retries to half the budget when `maxClosuresPerTick >= 2`, alternates by generation when `maxClosuresPerTick === 1`), **superseded retry resolution**, fixed `acquireLease` comparing against injected `now` & `clock()`, `(registrationDeadline, __name__)` cursor pagination, lease/fencing generation, jittered retries, quarantine, and systemic abort.
- **Local integration & operator rerun:** `backend/src/local/server.mjs` delegates `expireDue()` to `runExpirySweep` via an isolated `schedulerEmulatorEnv` (keeping `runQuery` disallowed on the API env) and exposes a privileged local operator rerun CLI: `node src/local/server.mjs --expire <sport> <tournamentId>`. `backend/src/local/worker.ts` forwards optional `env.metrics` to `router.fetch`.
- **Isolated Worker:** `backend/src/hosted/scheduler.ts` (`staging`) and `scheduler-production.ts` (`production`), configured via `backend/wrangler.scheduler.json`.
  - Exposes **`scheduled()` only** — zero public `fetch` handler.
  - Requires `arenaflow-scheduler@{projectId}.iam.gserviceaccount.com` (rejects `arenaflow-api@`).
  - `validateSchedulerQuery` strictly permits only bounded (`<= 100`) `tournaments` / `retries` collection-group queries with allowlisted top-level keys, `where.compositeFilter`, `orderBy`, and `select` fields.
  - Default `SCHEDULER_ENABLED: "false"`; no cron trigger enabled yet.
- **Firestore rules:** `systemJobs/registrationExpiry` and `.../retries/...` explicitly deny client reads and writes (`403` tested for unauthenticated, `other`, `scorer`, and `org` in `firebase-tests/competition.mjs`).
- **Least-privilege IAM role template:** [scheduler-role.json](../backend/config/scheduler-role.json) — `datastore.databases.get`, `datastore.entities.get`, `datastore.entities.list`, `datastore.entities.create`, `datastore.entities.update` (no `delete`, no `firebaseauth`/`identitytoolkit`, no IAM admin).
- **Bundle sizes (minified dry-run):**
  - `arenaflow-api-staging`: **148.69 KiB** (`45.37 KiB` gzip)
  - `arenaflow-api-production`: **148.69 KiB** (`45.37 KiB` gzip)
  - `arenaflow-scheduler-staging`: **50.07 KiB** (`17.91 KiB` gzip)
  - `arenaflow-scheduler-production`: **50.09 KiB** (`17.92 KiB` gzip)
- **Rollback steps:** Set `SCHEDULER_ENABLED = "false"` (or remove cron trigger), inspect `systemJobs/registrationExpiry` and `.../retries`, confirm API-side deadline enforcement remains active (manual `register`/`replace`/`withdraw` still return `deadline` at `>= registrationDeadline`), preserve all closed tournaments/audits, and resume only after read-only reconciliation passes.
