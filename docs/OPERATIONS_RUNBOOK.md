# ArenaFlow Operations Runbook (Stage 6G)

**Scope:** Local/staging backend operations for the free, single-elimination release across football, cricket, basketball, and volleyball. No hosted deployment or billing change is authorized by this document.

---

## 1. Safe Operational Telemetry (G1)
- **Modules:** [redact.ts](../backend/src/monitoring/redact.ts), [events.ts](../backend/src/monitoring/events.ts).
- **One event per request/run:**
  - API emits `event: "api_request"` with `requestId` matching `x-request-id` (including errors), low-cardinality `route` template, `sport`, `opClass`, `status`, `errorCode`, `errorCategory`, `durationMs`, and `RequestMetrics` counters.
  - Scheduler emits `scheduler_sweep`, `scheduler_disabled`, or `scheduler_error` with `runId`.
- **Forbidden fields (never logged):** raw URLs, query strings, headers, JWTs, service-account JSON, emails, player/team names, request bodies, idempotency keys, snapshots, or provider error bodies.
- **Fault isolation:** `emitEvent` swallows sink errors so logging outages never break committed writes.

---

## 2. Dashboard Views & Diagnostic Splits (G2)

| View | Key Signals | Diagnostic Split |
|---|---|---|
| API | Request count, 2xx/4xx/5xx, `durationMs` (p50/p95/p99), Worker CPU, `rpcCalls`, bytes | `env`, `buildId`, `opClass`, `sport` |
| Authentication | `401` / `403` / `429`, `authCalls`, `tokenExchanges`, `identity_unavailable` | Client denials vs upstream outage |
| Firestore | `attemptedWrites`, `committedWrites`, `requestedDocs`, `conflicts`, `retries`, bytes | API vs scheduler vs client listeners |
| Scoring | Successes, `stale`, `invalid_correction`, replay length, `scoring_not_started` | `sport`, route template |
| Scheduler | `discovered`, `closed`, `skipped`, `quarantined`, `deferred`, `oldestOverdueMs`, `stoppedReason` | Healthy empty sweep vs backlog/error |
| Recovery | Last verified restore timestamp, last rollback drill, open `inspector` findings | Owner, severity, evidence link |

*Retention & access:* Hosted log retention and operator access must be configured in Cloudflare/Firebase before Stage 6H activation. Do **not** write one Firestore telemetry document per API request.

---

## 3. Alert Thresholds & Incident Ownership (G3)
Implemented in [alerts.ts](../backend/src/monitoring/alerts.ts) with `(service, env, code)` deduplication and firing/resolved transitions.

| Code | Severity | Trigger | First Response |
|---|---|---|---|
| `access_breach` | Critical | `>= 1` confirmed unauthorized read/write or secret leak | Restrict access, preserve sanitized logs, rotate credentials |
| `scoring_integrity` | Critical | `>= 1` duplicate advance, wrong winner, or private/public drift | Pause affected tournament, run read-only inspector, compare history |
| `api_outage` | Critical | `3` failed probes OR `5xx > 5%` over 5m (`>= 20` requests) | Check latest build, Auth & Firestore status; execute rollback |
| `resource_pressure_70/85/95` | Warn/High/Crit | `>= 70% / 85% / 95%` of daily quota | Stop synthetic traffic, forecast exhaustion, defer nonessential runs |
| `scheduler_missed` | High | `>= 3` missed expected cron runs | Inspect trigger, lease, retry queue, IAM; API deadline stays active |
| `scheduler_overdue` | Warning | `oldestOverdueMs > 120,000 ms` (2 min) | Check backlog size and retry queue fairness |
| `abuse_dependency_spike` | High | Auth/429 errors `>= 25` and `>= 3×` baseline | Separate invalid clients from provider outage before tightening limits |

*Ownership:* Assign primary + backup release owner before Stage 6H staging activation. Local tests use `createMemoryAlertSink()`.

---

## 4. Read-Only Integrity Inspector (G4)
- **Module:** [inspector.ts](../backend/src/monitoring/inspector.ts) (pure, zero Admin SDK imports; accepts injected `InspectorReader`).
- **Local CLI:** `node backend/src/local/server.mjs --check`
- **Live-match safety:** Re-reads `matches/{id}.version` after loading `events`/`timeline`/`stats`; if modified mid-scan, reports `status: "inconclusive"` instead of a false positive.
- **Checks:** player count, jersey uniqueness & reservations, entrant pinning/duplicates, `N-1` fixture count, organizer summary freshness, started-match regression, timeline/event length, voided commentary clearance, private-field leak checks, full domain replay across all 4 sports, stats totals, result revisions, downstream `sourceResultRevision`, next links, final count, champion, and public listing parity.

---

## 5. Maintenance Controls (G5)
- **Module:** [maintenance.ts](../backend/src/monitoring/maintenance.ts). Never accepts override flags from headers, query params, or request bodies.
- **Global API mutation pause (zero extra RPCs):** Set `MAINTENANCE_MODE = "true"` on the Worker binding (`backend/wrangler.json`). Blocks `POST`/`PUT`/`PATCH` with `503 maintenance_paused` + `Retry-After: 60` while keeping `GET /health` and `GET .../operations/{key}` available.
- **Dynamic control doc (opt-in):** Set `MAINTENANCE_CHECK_DOC = "true"` and update `systemControls/maintenance` (server-only; client reads/writes denied) for `apiMutationsPaused`, `pausedTournaments: [id]`, and auto-expiring `expiresAt`. Control-lookup failure fails closed with `503 maintenance_paused`.
- **Direct Firestore SDK pause:** Deploy [firestore.maintenance.rules](../backend/config/firestore.maintenance.rules) (denies all client writes while keeping read-only public views and owner reads intact). Restore `firestore.rules` after maintenance completes.
- **Scheduler pause:** Keep `SCHEDULER_ENABLED = "false"` (or `MAINTENANCE_MODE = "true"`). Allow in-flight commits to finish and never reopen registrations to recover a missed run.

---

## 6. Rollback Matrix by Failure Type (G7)

| Failure | Containment & Rollback | Evidence to Resume |
|---|---|---|
| Worker regression | Set `MAINTENANCE_MODE="true"`; roll back Worker version via Cloudflare; keep first release offline if no prior version | `/health`, protected receipt lookup, 1 authorized synthetic command, duplicate replay |
| Firestore rules exposure | Deploy `firestore.maintenance.rules` or last-known restrictive `firestore.rules` immediately | Full anonymous/owner/non-owner/scorer/organizer allow/deny matrix |
| Missing index / schema drift | Pause dependent route, restore compatible reader + indexes, wait for index readiness | Query matrix across old & new fixture shapes |
| Bad score or advancement | Pause target tournament via `pausedTournaments`; preserve events/audits; investigate correction or reviewed repair | `inspectCompetitionReadOnly` returns `clean` + operator sign-off |
| Scheduler regression | Set `SCHEDULER_ENABLED="false"`, inspect `systemJobs/registrationExpiry` & `retries`, roll back compatible Worker | Zero duplicate closures, backlog drains, late entries rejected |
| Credential compromise | Disable affected account/key, rotate secret in secret manager, review IAM grants | Old credential rejected, new identity scoped properly, zero leaks |

*Note:* Worker rollback never reverses Firestore writes. Keep code, rules, indexes, and job-state versions compatible.
