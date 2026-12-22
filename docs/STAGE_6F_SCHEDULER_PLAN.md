# Stage 6F — Trusted deadline processing plan

Status — proposed, backend only. Start the shared closure extraction after [6E](STAGE_6E_DATABASE_OPTIMIZATION_PLAN.md) records the closure baseline. Final invocation sizing depends on those measurements. Keep hosted triggers off until staging approval. No automatic draws, winner selection, tournament starts, payment jobs, player changes or history cleanup.

## F1. Extract one authoritative closure operation

The local harness in backend/src/local/server.mjs runs every 30 seconds. It already uses a process-local overlap flag and a cursor over pages of 100 due tournaments. Its state disappears on restart. It calls registrations in backend/src/commands/registration.ts inside a transaction. Retain that business logic.

- Move the deadline operation into a shared TypeScript module, for example backend/src/jobs/expireTournament.ts. Inject project-scoped storage and a trusted clock. Keep the local Node runner for development. Avoid importing local Admin SDK credentials into the hosted bundle.
- Use UTC timestamps. At registrationDeadline exactly, register, replace and withdraw must return the existing deadline error. Preserve the current policy for manual early closure. Calculate fresh server time on every transaction attempt. Reject client-supplied scheduler identities and times.
- Discovery is advisory. Inside the transaction re-read the tournament, verify the exact sport path, schema, open status and deadline. Skip missing, future, cancelled and already closed events without writing. Report malformed state separately. Use the private tournament as authority. Test the existing close-time repair of a stale public deadline and reject other invalid projections.
- Reuse closure validation for counts, owner and team reservations, active IDs, pinned versions, selected players, jersey uniqueness and sport rules. Atomically lock registrations and entries, update the tournament and public listing with matching revisions, freeze private/drawInput and emit one audit record. Keep manual operation receipts unchanged. Never generate the bracket here. Zero and one confirmed team still close with drawReady false.
- Use the open-to-closed transition and create-only frozen input as the primary idempotency guard. On unknown commit outcome read back the business state before retrying. Verify one frozen input, one closure audit and one revision increment. Concurrent organizer close and duplicate scheduler events must converge.

## F2. Build an isolated scheduled entry point

Propose a dedicated Worker with only a scheduled handler and no public fetch route. This separates query/list privileges from the existing HTTP API. Use a separate Wrangler configuration with explicit environments, disabled public previews and no production cron until activation. Bind stage, database and dedicated scheduler identity independently. Reuse the project validation and Google token client with an explicit role-specific identity check. Never broaden accepted identities on the command API.

Prepare a separate least-privilege role template. Review datastore.databases.get, datastore.entities.get, datastore.entities.list, datastore.entities.create and datastore.entities.update against actual operations. Prefer updating retry status over deleting documents. Do not give this job Firebase Auth administration, deployment or IAM-management rights. Review effective grants before provisioning. Keep service secrets separate. See [Firestore IAM](https://firebase.google.com/docs/firestore/security/iam).

Implement a narrowly scoped [Firestore runQuery adapter](https://firebase.google.com/docs/firestore/reference/rest/v1/projects.databases.documents/runQuery) for discovery. Keep the existing transaction method allowlist intact. Query the tournaments collection group with status equal to open and registrationDeadline at or before a fixed sweep cutoff. Order by registrationDeadline ascending, then full document name ascending. Project only needed fields. Reject unexpected paths outside sports/{supportedSport}/tournaments/{id}. Handle empty results with read metadata. Verify the existing composite index and its implicit document-name ordering in staging.

## F3. Bound and resume work

1. Start with a proposed once-per-minute UTC cron in staging only. Use actual server time for closing, scheduled time for lag metrics and a fixed cutoff for each sweep. No assumption of punctual or exactly-once delivery. The API enforces deadlines even if the cron stops.
2. Keep private, versioned progress under a server-only path such as systemJobs/registrationExpiry. Store cursor timestamp with full Firestore precision and document reference, cutoff, lease owner, lease expiry and fencing generation. Use a transactional lease for coordination. A stale runner cannot overwrite a newer checkpoint. Avoid unnecessary writes on empty sweeps.
3. Resume strictly after the saved pair, including when the cursor document was closed or removed. Each page must checkpoint only the last fully resolved or durably deferred entry. Never skip the unprocessed tail on budget exhaustion. At end of sweep reset progress. A new sweep catches backdated events added behind the cursor.
4. Start sequentially with one closure per invocation until profiling proves room for more. Budget discovery, authentication, coordination, transaction, rollback, retries, deferred work and checkpoint writes together. Use a conservative reserve for cleanup. Count each external request separately from document lookups. A 16-team closure can request 83 documents in batches. This does not imply 83 Worker subrequests.
5. Verify throughput against simultaneous deadlines. At one closure per minute, 100 due events would take about 100 minutes. That starting limit is unsuitable for a busy launch. Measure sustainable batch size and lag before acceptance. If a single supported closure exceeds CPU or backlogs cannot drain, block rollout and evaluate another runtime or separately approved worker fan-out. Do not break atomicity or silently enable billing.

For planning, Cloudflare documents 10 ms CPU per Free Cron invocation and 50 subrequests on Free. Recheck the actual plan before staging. Use native runtime or hosted CPU measurements, not Node elapsed times. See [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/).

## F4. Failure handling, privacy and operations

- Transient conflicts and network failures receive bounded retry with jitter and refreshed state. On exhaustion persist a retry record keyed by sport, event and observed revision. Store next attempt, count, safe reason code and first failure time. Do not advance the cursor if deferral fails.
- Use a separate due-retry query, bounded quota and explicit fairness between new and retried work. Add any required retry index and deny client access to job state. On rediscovery honor backoff instead of duplicating work. Resolve obsolete records after a successful or superseded closure.
- Quarantine inconsistent rosters, broken counts, missing snapshots and malformed data for operator review. Never force-close damaged records. Stop a run on systemic authentication, IAM, index or configuration errors. Do not create one failure record for every event during an outage.
- Report discovered, closed, skipped, quarantined, deferred, conflict, missed-run, oldest-overdue and budget metrics. Include a run ID and safe reason. Exclude participant data and credentials. Test a dashboard and alerts during 6G. Calculate idle cost for 1,440 ticks/day including queries, lease and cursor reads and writes. Include retry scans and catch-up cost.
- Provide a read-only consistency report and a privileged operator rerun using the same transactional operation. No public repair endpoint. No automatic purge of command receipts, audit logs or player data. Any future retention policy requires separate approval and restore tests.

## F5. Verification matrix

| Area | Required tests and evidence |
|---|---|
| Clock | Before, exactly at and after deadline, local timezone display, delayed trigger, deadline moved after discovery, stale cutoff |
| Entrants | 0, 1, 2, 3, 8 and 16 confirmed teams, all four sports, invalid roster, wrong sport, stale version and damaged counters |
| Races | Last slot, roster replacement, withdrawal, manual close, cancellation, overlapping invocations, expired lease and ambiguous commit |
| Pagination | 101+ and 250+ events, equal deadlines, same IDs across sports, deleted cursor, new earlier event, malformed first page and process restart |
| Recovery | Retry queue outage, persistent failure, transient failures, recovery after IAM error, budget exhaustion mid-page and trigger disabled |
| Security | Anonymous, participant, scorer and organizer cannot read/write progress or invoke a job. Reject wrong-project identity. Verify API role still lacks list permission. |
| Load | Measure isolated busy and idle cycles, CPU, calls, bytes, database operations, closure lag and per-sport fairness. All supported closures must fit one atomic transaction. |

## F6. Rollout and rollback

First run deterministic local tests with virtual time, then actual emulator transactions, rules tests, existing 6D regression suites and both Worker builds. Use a staging-only discovery dry run on fictional data before enabling controlled closure. Verify no private records reach public projections. Test one event per sport, then a bounded backlog, replay and outage recovery. Proposed staging target is closure within two minutes for an isolated healthy event. Establish a measured backlog target before launch.

For rollback disable the trigger and job execution flag, account for in-flight work and inspect checkpoints. Keep API deadline enforcement enabled. Preserve completed closures, audit and locked inputs. Do not reopen automatically. Resume only after read-only reconciliation and a successful staging retry. Deliver code, index and IAM proposals, test report, measured budget, trigger configuration and operator runbook. Production activation remains a separate release decision.
