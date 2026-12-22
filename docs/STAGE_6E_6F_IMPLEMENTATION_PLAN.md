# ArenaFlow Stage 6E and 6F implementation plan

**Status** — Verified locally (2026-12-22). Backend only. Hosted cron triggers remain disabled (`SCHEDULER_ENABLED: "false"`). See [STAGE_6E_6F_REPORT.md](STAGE_6E_6F_REPORT.md).

## Execution checklist

- [x] **6E.1** Measure per-request Firestore operations, retries, payload sizes and latency on fixed fixtures.
- [x] **6E.2?6E.3** Reduce redundant reads and writes while preserving authorization, roster locks and atomic results.
- [x] **6E.4?6E.5** Compare all four sport engines against full replay, including early cricket corrections.
- [x] **6E.6?6E.7** Audit schema, indexes and spectator costs, including reconnects.
- [x] **6E.8** Run the regression suites and publish the before-and-after report.
- [x] **6F.1?6F.2** Share deadline enforcement and tournament closure between local and scheduled execution.
- [x] **6F.3?6F.4** Package an isolated scheduler and persist its progress across interruptions.
- [x] **6F.5?6F.6** Add bounded retries, recovery and separate scheduler permissions.
- [x] **6F.7?6F.8** Measure idle and backlog costs, exercise failures and document rollback.

## Handoff from 6E to 6F

Record the cost of closing tournaments with 0, 1, 2, 3, 8 and 16 entrants in each sport. Include discovery, successful closure, conflicts and recovery as separate measurements. Use the largest observed cost to size scheduler batches. Keep the hosted trigger disabled until staging proves that a full closure fits the runtime budget.

The detailed work packages below consolidate the [database plan](STAGE_6E_DATABASE_OPTIMIZATION_PLAN.md) and [scheduler plan](STAGE_6F_SCHEDULER_PLAN.md).

## Stage 6E — Database optimization plan

Status — proposed, backend only. Start after the 6D local baseline. No hosted login, credentials, schema changes or deployment required for planning. Keep the four sport roots, shared lifecycle, distinct engines, public/private boundary and existing /v1 response shapes. Keep capacity at 16. Use only fictional records for benchmarking.

### E1. Establish reproducible budgets before changing data

Work in backend/src/core/store.ts, hosted/google.ts, commands/scoring.ts and backend/test. Add a request-scoped optional metrics collector and a test-only reporting harness. Do not share mutable counters between requests. Record by route, sport, success or failure and transaction attempt.

- Count requested paths, unique paths sent per batch, found and missing documents, rows returned, writes by operation and collection, commit payload bytes and response bytes. Separate attempted and committed writes. Count Google token exchange, JWKS, account lookup, Firestore RPCs, rollbacks and retries separately.
- Record wall time, cold versus warm caches, and replay length. Measure actual Worker CPU in native or hosted tests separately. Never collect player data, raw paths, JWTs, bodies, email addresses, private keys or full receipts.
- Capture a baseline JSON and summary table from fixed fixtures. Compare identical seeds and operations before and after each change. Use repeated runs for timings and deterministic assertions for document counts. Separate client listeners, rules-dependent reads and index-entry costs from backend operations. Prices must come from the actual target region and plan.
- Cover success, stale version, duplicate key, revoked grant, simultaneous scorers, dropped response after commit and conflict retry. Require no second mutation after a successful replay.

#### Working estimates to verify

| Path | Current successful attempt | Proposed acceptance criterion |
|---|---|---|
| Published scoring action | 11 document lookups, 7 writes plus D changed stats | No regression. Try 9 lookups only if equivalent roster validation is proven. Keep D incremental. |
| Scoring state | 10 base plus up to 20 recent events, organizer revisions and optional next match | Bound repeated refresh cost without returning stale authorization or versions. |
| History | 10 + 2P lookups for P rows, 50 for P=20 | Aim for 46 at P=20 if moving lineup loading preserves required consistency checks. Keep page maximum 30. |
| Void, amend, preview and correction | E private events in batches of 100, reconciliation can load public rows in batches of 80 | Bound bytes and subrequests before writes. Compare identical event streams and corrections. |
| Scheduled closure | 3 + 5N lookups and 4 + 2N writes including the audit, for N confirmed entrants | Verify N=0,1,2,3,8,16. At 16 expect 83 lookups and 36 writes. Exclude discovery, cursor and retry overhead. |

These are code-derived counts, not invoices. For example, 240 ordinary actions are 2,640 lookups and 1,680 base writes plus changed stats. A complete T20 also includes non-delivery actions and spectator traffic. Use [Firestore pricing](https://firebase.google.com/docs/firestore/pricing) when converting observed operations to cost.

### E2. Reduce redundant reads safely

1. Map getScoringState, loadLineups, requirePublished, matchAccess and registration locking. Write characterization tests first. Preserve the order of authentication and authorization, especially before returning operation receipts.
2. History currently loads two registration and two version documents before returning private event and public timeline pairs. Verify whether lineup integrity is a required read precondition. Only defer lineup loading for history if an equivalent trusted invariant exists. Preserve stale-version checks, row pairing, sport, tournament and match checks, void flags, commentary behavior and cursor semantics. Never expose private actions in public documents to save a read.
3. Evaluate request-local reuse of immutable reads within the same transaction. Discard cache at each retry. Never cache grants, user status or mutable match state across requests. Existing batchGet already deduplicates identical paths within a call.
4. Prototype a compact, private, versioned lineup snapshot only if E1 shows sufficient benefit. Bind it to match, sport, team IDs, registration IDs, source and pinned roster versions, bracket and rule version. Build at a valid lineup freeze point, invalidate on eligible lineup or upstream changes and recheck live registration locks. Compare bytes, extra writes and risk against two avoided version reads. Reject the prototype if damaged pins or stale eligibility are accepted.
5. Keep schema v2 as default. For an approved new field use an explicit version, old-record fallback and test fixtures for both formats. A compact snapshot is optional. No reset, bulk rewrite or permanent migration in this stage.

### E3. Keep scoring writes and replay bounded

- Preserve the existing dirtyStats comparison. Assert unchanged players produce no ordinary stats write. Audit void/amend/finalize paths separately. Diff changed public labels and player stats, including deletions of obsolete entries. Keep event, match, summary, required projections, result, receipt, advancement and audit writes atomic.
- Check branch-specific costs before full replay. Track remaining network calls across attempts, encoded commit size and existing application write guards. Test an amendment at the first, middle and last action. A valid supported early-ball T20 amendment must commit. Split the current benchmark that permits either outcome into success and deliberately oversized fixtures. Oversized work must leave all versions, receipts and projections unchanged.
- Keep full replay as the reference. Consider private checkpoints only after a measured bottleneck. A checkpoint must predate the earliest affected event, match the engine and lineup version and be discarded on incompatible corrections. Require exact parity with full replay for results, timeline, stats, revision history and advancement. Reject any optimization that makes a supported match impossible to finalize.

### E4. Review indexes and public read costs

Inventory each of the 13 composite declarations against lib/sports/repository.dart, public pages and scheduler queries. Mark each as required, pending evidence or unused. Capture exact filters, sort directions, scope, page limit, reader and owning test. Preserve the deadline collection-group index and versions.players exemption.

Evaluate field exemptions for unqueried nested scoring state, event action payloads and receipt results. Change one category at a time. Verify old and new query shapes in isolated staging before retiring any index. An emulator pass alone does not prove hosted index readiness. Keep a restoration file and allow rebuild time. See [Firestore indexing guidance](https://firebase.google.com/docs/firestore/best-practices).

Model fixture-only, timeline-open and stats-open spectators separately. Include initial reads, reconnects, update volume and parent checks at 1, 10, 100 and 500 modeled viewers. Use emulators for load. Report listener lifecycle changes as a separate Flutter task. Keep public fixture JSON below the existing 4,096-byte T20 guard and measure serialized Firestore sizes separately.

### E5. Four-sport regression and release gate

| Sport | Required fixture coverage |
|---|---|
| Football | Cards, substitutions, added time, shootout, scorer replacement and corrected winner |
| Cricket | T20 with extras, free hit, retired hurt, wicket, bowling restrictions, super over and early amendment |
| Basketball | Frequent points, fouls, substitutions, timeouts, overtime and lineup changes |
| Volleyball | Long deuce, side-out, rotation, set boundaries, final set and corrected rally |

For every sport compare ordinary and corrected outcomes, roster privacy, bracket advances, locked downstream matches, replays and duplicate operations. Include one cross-sport and revoked-access case per API family. Preserve auditable history. Do not add automatic deletion to receipts, snapshots, events or audit records.

Deliver a benchmark report, query-to-index matrix, accepted and rejected experiments, schema compatibility notes, restoration steps and per-sport cost estimates. Run TypeScript, unit tests, both Worker dry builds and local emulator and rules suites using [6C](STAGE_6C_HOSTED_API.md) and [6A](STAGE_6A_BACKEND_AUDIT.md). Run Flutter contract tests if any serialized shape changes. Require parity, no unaccounted cost increase and a measured improvement or explicit decision to keep the safer implementation. Pass measured closure and retry budgets to [6F](STAGE_6F_SCHEDULER_PLAN.md). Live CPU, billing and index verification remain staging gates.

## Stage 6F — Trusted deadline processing plan

Status — proposed, backend only. Start the shared closure extraction after [6E](STAGE_6E_DATABASE_OPTIMIZATION_PLAN.md) records the closure baseline. Final invocation sizing depends on those measurements. Keep hosted triggers off until staging approval. No automatic draws, winner selection, tournament starts, payment jobs, player changes or history cleanup.

### F1. Extract one authoritative closure operation

The local harness in backend/src/local/server.mjs runs every 30 seconds. It already uses a process-local overlap flag and a cursor over pages of 100 due tournaments. Its state disappears on restart. It calls registrations in backend/src/commands/registration.ts inside a transaction. Retain that business logic.

- Move the deadline operation into a shared TypeScript module, for example backend/src/jobs/expireTournament.ts. Inject project-scoped storage and a trusted clock. Keep the local Node runner for development. Avoid importing local Admin SDK credentials into the hosted bundle.
- Use UTC timestamps. At registrationDeadline exactly, register, replace and withdraw must return the existing deadline error. Preserve the current policy for manual early closure. Calculate fresh server time on every transaction attempt. Reject client-supplied scheduler identities and times.
- Discovery is advisory. Inside the transaction re-read the tournament, verify the exact sport path, schema, open status and deadline. Skip missing, future, cancelled and already closed events without writing. Report malformed state separately. Use the private tournament as authority. Test the existing close-time repair of a stale public deadline and reject other invalid projections.
- Reuse closure validation for counts, owner and team reservations, active IDs, pinned versions, selected players, jersey uniqueness and sport rules. Atomically lock registrations and entries, update the tournament and public listing with matching revisions, freeze private/drawInput and emit one audit record. Keep manual operation receipts unchanged. Never generate the bracket here. Zero and one confirmed team still close with drawReady false.
- Use the open-to-closed transition and create-only frozen input as the primary idempotency guard. On unknown commit outcome read back the business state before retrying. Verify one frozen input, one closure audit and one revision increment. Concurrent organizer close and duplicate scheduler events must converge.

### F2. Build an isolated scheduled entry point

Propose a dedicated Worker with only a scheduled handler and no public fetch route. This separates query/list privileges from the existing HTTP API. Use a separate Wrangler configuration with explicit environments, disabled public previews and no production cron until activation. Bind stage, database and dedicated scheduler identity independently. Reuse the project validation and Google token client with an explicit role-specific identity check. Never broaden accepted identities on the command API.

Prepare a separate least-privilege role template. Review datastore.databases.get, datastore.entities.get, datastore.entities.list, datastore.entities.create and datastore.entities.update against actual operations. Prefer updating retry status over deleting documents. Do not give this job Firebase Auth administration, deployment or IAM-management rights. Review effective grants before provisioning. Keep service secrets separate. See [Firestore IAM](https://firebase.google.com/docs/firestore/security/iam).

Implement a narrowly scoped [Firestore runQuery adapter](https://firebase.google.com/docs/firestore/reference/rest/v1/projects.databases.documents/runQuery) for discovery. Keep the existing transaction method allowlist intact. Query the tournaments collection group with status equal to open and registrationDeadline at or before a fixed sweep cutoff. Order by registrationDeadline ascending, then full document name ascending. Project only needed fields. Reject unexpected paths outside sports/{supportedSport}/tournaments/{id}. Handle empty results with read metadata. Verify the existing composite index and its implicit document-name ordering in staging.

### F3. Bound and resume work

1. Start with a proposed once-per-minute UTC cron in staging only. Use actual server time for closing, scheduled time for lag metrics and a fixed cutoff for each sweep. No assumption of punctual or exactly-once delivery. The API enforces deadlines even if the cron stops.
2. Keep private, versioned progress under a server-only path such as systemJobs/registrationExpiry. Store cursor timestamp with full Firestore precision and document reference, cutoff, lease owner, lease expiry and fencing generation. Use a transactional lease for coordination. A stale runner cannot overwrite a newer checkpoint. Avoid unnecessary writes on empty sweeps.
3. Resume strictly after the saved pair, including when the cursor document was closed or removed. Each page must checkpoint only the last fully resolved or durably deferred entry. Never skip the unprocessed tail on budget exhaustion. At end of sweep reset progress. A new sweep catches backdated events added behind the cursor.
4. Start sequentially with one closure per invocation until profiling proves room for more. Budget discovery, authentication, coordination, transaction, rollback, retries, deferred work and checkpoint writes together. Use a conservative reserve for cleanup. Count each external request separately from document lookups. A 16-team closure can request 83 documents in batches. This does not imply 83 Worker subrequests.
5. Verify throughput against simultaneous deadlines. At one closure per minute, 100 due events would take about 100 minutes. That starting limit is unsuitable for a busy launch. Measure sustainable batch size and lag before acceptance. If a single supported closure exceeds CPU or backlogs cannot drain, block rollout and evaluate another runtime or separately approved worker fan-out. Do not break atomicity or silently enable billing.

For planning, Cloudflare documents 10 ms CPU per Free Cron invocation and 50 subrequests on Free. Recheck the actual plan before staging. Use native runtime or hosted CPU measurements, not Node elapsed times. See [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/).

### F4. Failure handling, privacy and operations

- Transient conflicts and network failures receive bounded retry with jitter and refreshed state. On exhaustion persist a retry record keyed by sport, event and observed revision. Store next attempt, count, safe reason code and first failure time. Do not advance the cursor if deferral fails.
- Use a separate due-retry query, bounded quota and explicit fairness between new and retried work. Add any required retry index and deny client access to job state. On rediscovery honor backoff instead of duplicating work. Resolve obsolete records after a successful or superseded closure.
- Quarantine inconsistent rosters, broken counts, missing snapshots and malformed data for operator review. Never force-close damaged records. Stop a run on systemic authentication, IAM, index or configuration errors. Do not create one failure record for every event during an outage.
- Report discovered, closed, skipped, quarantined, deferred, conflict, missed-run, oldest-overdue and budget metrics. Include a run ID and safe reason. Exclude participant data and credentials. Test a dashboard and alerts during 6G. Calculate idle cost for 1,440 ticks/day including queries, lease and cursor reads and writes. Include retry scans and catch-up cost.
- Provide a read-only consistency report and a privileged operator rerun using the same transactional operation. No public repair endpoint. No automatic purge of command receipts, audit logs or player data. Any future retention policy requires separate approval and restore tests.

### F5. Verification matrix

| Area | Required tests and evidence |
|---|---|
| Clock | Before, exactly at and after deadline, local timezone display, delayed trigger, deadline moved after discovery, stale cutoff |
| Entrants | 0, 1, 2, 3, 8 and 16 confirmed teams, all four sports, invalid roster, wrong sport, stale version and damaged counters |
| Races | Last slot, roster replacement, withdrawal, manual close, cancellation, overlapping invocations, expired lease and ambiguous commit |
| Pagination | 101+ and 250+ events, equal deadlines, same IDs across sports, deleted cursor, new earlier event, malformed first page and process restart |
| Recovery | Retry queue outage, persistent failure, transient failures, recovery after IAM error, budget exhaustion mid-page and trigger disabled |
| Security | Anonymous, participant, scorer and organizer cannot read/write progress or invoke a job. Reject wrong-project identity. Verify API role still lacks list permission. |
| Load | Measure isolated busy and idle cycles, CPU, calls, bytes, database operations, closure lag and per-sport fairness. All supported closures must fit one atomic transaction. |

### F6. Rollout and rollback

First run deterministic local tests with virtual time, then actual emulator transactions, rules tests, existing 6D regression suites and both Worker builds. Use a staging-only discovery dry run on fictional data before enabling controlled closure. Verify no private records reach public projections. Test one event per sport, then a bounded backlog, replay and outage recovery. Proposed staging target is closure within two minutes for an isolated healthy event. Establish a measured backlog target before launch.

For rollback disable the trigger and job execution flag, account for in-flight work and inspect checkpoints. Keep API deadline enforcement enabled. Preserve completed closures, audit and locked inputs. Do not reopen automatically. Resume only after read-only reconciliation and a successful staging retry. Deliver code, index and IAM proposals, test report, measured budget, trigger configuration and operator runbook. Production activation remains a separate release decision.
