# ArenaFlow Stage 6G and 6H implementation plan

**Status — Planned.** Backend scope for the free, single-elimination release across football, cricket, basketball and volleyball. This document authorizes no deployment, billing change, role grant or production access.

[6G monitoring and recovery](#stage-6g--monitoring-and-recovery) · [6H hosted staging](#stage-6h--hosted-staging) · [Decision for 6I](#decision-for-6i)

## Starting point and dependencies

| Evidence | Consequence for this plan |
|---|---|
| [6B environments](STAGE_6B_ENVIRONMENTS.md) | The last verified staging project was arenaflow-staging in Mumbai, with billing off and client access locked. Recheck before use. The production candidate arenaflow-2db49 is in the US and excluded from all drills. |
| [6C API](STAGE_6C_HOSTED_API.md) and [6D security](STAGE_6D_BACKEND_SECURITY.md) | Local baseline of 343 tests. The hosted API checks credentials, Firebase identity, current account status, App Check and rate limits. Both Worker bundles were tested locally. GET /health checks liveness only. |
| [6E and 6F](STAGE_6E_6F_IMPLEMENTATION_PLAN.md) | Both are planned. Use their measured per-operation costs, scheduler budget, cursor design, retry semantics and integrity fixtures. If scheduler implementation is pending, record its tests as blocked. |
| Current backend and client | backend/wrangler.json has no public route, staging app ID is empty and the runtime role is a template. lib/sports/commands.dart allows only demo emulator commands. A real attested client or separate staging harness is a dependency for live tests. |

### Execution checklist

- [x] G1–G2 Define safe logs, metrics and dashboards for the API and scheduler *(verified locally 2026-12-22; see [OPERATIONS_RUNBOOK.md](OPERATIONS_RUNBOOK.md))*.
- [x] G3–G4 Test alerts, incident ownership and read-only consistency checks *(verified locally 2026-12-22; `stage6g.test.ts` + `competition.mjs`)*.
- [x] G5–G6 Implement maintenance controls, recovery artifacts and isolated restore drills *(verified locally 2026-12-22; `recovery-drill.mjs` + [RECOVERY_DRILL.md](RECOVERY_DRILL.md))*.
- [x] G7–G8 Rehearse rollback locally and prepare the staging evidence package *(local deliverables ready; hosted rollback timing remains H7)*.
- [ ] H1–H2 Revalidate target accounts, establish test identities and prepare staging access.
- [ ] H3–H4 Publish a restricted candidate, then verify its dependencies and access boundaries.
- [ ] H5–H6 Run four sport lifecycles and scheduled closure on fictional fixtures.
- [ ] H7–H8 Exercise hosted recovery, remove temporary access and decide readiness for 6I.

**Ordering.** Build G1–G4 alongside 6E measurement and 6F development. Complete local recovery before the first hosted mutation. H7 validates the hosted portions of 6G. The release owner records each gate as passed, failed or blocked, with a dated evidence link. A skipped test is never a pass.

## Stage 6G — Monitoring and recovery

### G1. Define safe operational events

Proposed modules under backend/src/monitoring include events.ts, counters.ts and redact.ts. Integrate at hosted/api.ts, hosted/security.ts, hosted/google.ts, core/router.ts, core/store.ts and the planned scheduled entry. Reuse 6E request-local counters. Avoid a second instrumentation system.

1. Generate one request ID at entry and preserve the existing x-request-id response header, including errors. Generate separate run IDs for scheduled invocations. Record a terminal outcome once per request or run. Tag retries as attempts.
2. Use an allowlist of UTC time, environment, build ID, service, route template, sport, operation class, status, safe error code, duration, retry count, byte counts and document-operation totals. Keep correlation IDs out of metric labels. Use available platform telemetry for CPU.
3. Never log raw URLs, headers, tokens, credential JSON, emails, player details, team names, request bodies, idempotency keys, snapshots or Google error bodies. Normalize unexpected exceptions to a bounded category. Review automatic invocation logs and trace capture for the same restrictions before enabling persistence.
4. Keep transactional business audit records separate. Sampling or logger failure must never lose a required audit entry, block a commit or turn a committed score into a reported failure.
5. Test nested synthetic secrets, query strings, invalid bodies, account lookup failures, unexpected exceptions, parallel requests and retries. Search captured outputs for fixture markers. Require zero leakage and no cross-request counter contamination.

### G2. Build dashboards and establish baselines

| View | Measurements | Diagnostic split |
|---|---|---|
| API | Traffic, 2xx/4xx/5xx, p50/p95/p99 elapsed time, CPU, subrequests, payload bytes | Environment, release, command family, sport |
| Authentication | Missing or invalid attestation, invalid token, revoked or disabled account, lookup failure, 429 | Separate client denials from provider outages |
| Firestore | Attempted and committed writes, requested documents, conflicts, retries, bytes, daily project usage | Separate API estimates, client listeners, scheduler and provider totals |
| Scoring | Successful actions, stale versions, replay length, correction failures, locked results, advancement mismatches | Sport and action type, including early versus late corrections |
| Scheduler | Last successful sweep, scanned, closed, deferred, quarantined, oldest overdue, lease contention and idle cost | Empty healthy cycle versus missed cycle or exhausted budget |
| Recovery | Last verified restore, last successful rollback drill, unresolved integrity findings | Owner, severity, due date and evidence reference |

Prefer existing provider metrics and aggregated operational events. Avoid one Firestore telemetry write per API call. Record log retention, access owner and expected volume. Confirm the selected plans support required retention and alerting. If a manual review is used during a supervised pilot, document its hours and blind spots. Do not claim continuous monitoring.

### G3. Define alerts and incident ownership

Initial thresholds are proposals for staging calibration. Use unsampled counts for ratios, exclude deliberate failure fixtures from normal baselines and test a firing and recovery signal for every alert.

| Signal | Proposed trigger | First response |
|---|---|---|
| Access or privacy breach | One confirmed unauthorized read/write or disclosed secret | Restrict affected access, preserve sanitized evidence and rotate exposed credentials |
| Scoring integrity | One duplicate advancement, incorrect official winner or private/public drift after consistent recheck | Freeze affected mutations and compare authoritative history |
| API outage | Three consecutive failed authorized probes or 5xx above 5% over five minutes with at least 20 requests | Check latest build, upstream auth and Firestore. Use rollback matrix |
| Resource pressure | 70%, 85% and 95% of applicable daily budget, or approaching per-invocation CPU/subrequest limits | Forecast exhaustion, stop synthetic traffic and defer nonessential work |
| Scheduler | Three missed expected runs, or an isolated healthy event overdue by more than two minutes | Check trigger, lease, retry state and permissions. Preserve deadline checks |
| Abuse or dependency failure | Sustained increase in 401/403/429 or account lookup failures against measured baseline | Separate invalid clients from a provider incident before tightening limits |

Assign a primary and backup operator before activation. Define acknowledgment, escalation and recovery notification paths. Deduplicate repeated alerts by service, environment and incident code. Store incident timestamps, affected scope, first safe action, owner, verification result and follow-up. Use a local test sink until a notification destination is approved.

### G4. Extract a read-only integrity inspector

Start with inspectRoster and inspectCompetition in backend/src/local/server.mjs. Separate pure checks from the emulator-only connection. Build a paginated inspector with a staging-only target guard, document and time ceilings, resumable cursor and an independent read-only operator identity. Default to one tournament. Do not add listing privileges to the command API.

- Check player counts, jersey uniqueness, team ownership, registration counters, locked entries, roster version pins and frozen draw inputs.
- Validate bracket version and N−1 fixtures for N entrants, scorer grants, round links, public fixture allowlists, byes, winner propagation, champion and runner-up.
- Recompute scores from private history with the correct sport and engine version. Compare voids, amendments, commentary links, timeline, dirty stats, results and revisions. Check receipts and audit records for duplicate effects.
- Avoid false positives on live matches by comparing versions before and after inspection. Retry changed snapshots within budget or report inconclusive. Distinguish incomplete scans from clean scans.
- Create one corrupt emulator fixture per invariant plus valid cases for all sports. Require exact detection, zero mutations and redacted reporting. Keep repair as a separately reviewed operation.

### G5. Establish maintenance controls

Propose independent controls for API mutations, individual tournament writes and scheduled execution. Document the control owner, propagation delay, expiry and last known safe state. The control plane must be operator-only. No request parameter may grant maintenance privileges.

- Reject paused commands before mutation with a stable 503 code and retry guidance. Keep safe reads and authorized receipt lookup available when possible. Preserve operation keys on client retry.
- Explicitly cover direct Firestore writers, including team edits, organizer applications and scorer candidacy. Pausing a Worker does not stop SDK writes. Maintain a tested restrictive rules artifact and a known-good restoration artifact.
- Stop new scheduler work, allow in-flight transactions to settle and reconcile ambiguous commits. Keep server deadline enforcement active. Never reopen registrations to recover a missed run.
- Test partial outages, control lookup failure, stale control state, concurrent requests at activation and cancellation of maintenance. Verify no lost event, duplicate receipt or automatic winner change.

### G6. Define backup scope and prove recovery

Maintain a recovery inventory with owner, sensitivity, storage location, encryption, retention, access review and last verified restore. Track separate recovery point objectives (acceptable data loss) and recovery time objectives (time to restore service). Proposed staging drills target restoring the last consistent fictional snapshot within 60 minutes and code rollback within 15 minutes. Agree production objectives separately before 6J.

| Asset | Recovery source | Verification |
|---|---|---|
| Worker, rules, indexes and configuration | Tagged source, locked dependencies, artifact digest, deployment IDs and configuration manifest | Rebuild, compare versions and verify dependencies |
| Private records | Consistent snapshot covering users, teams, organizer approvals, tournaments, registration versions, events, results, grants, receipts and audit | Count by collection, reconcile references, replay and inspect |
| Public projections | Consistent snapshot or tested rebuild from complete private records | Compare visible fields, versions, scores, listings, schedules and standings |
| Firebase Auth and App Check | Separate identity recovery procedure and app registration inventory | Validate UID mapping, account status, revocations and attestation. Never reactivate a suspended identity from stale data |
| Operational state | Scheduler checkpoints, retry inventory, release history and incident notes | Reconcile against current deadlines and prevent duplicate transitions |
| Secrets and IAM | Secret references, rotation instructions and permission templates | Reissue credentials safely. No plaintext secret archives in Git or test evidence |

**No-billing path.** Use a consistent emulator export from a paused fictional dataset and restore into a clean, isolated emulator. Recreating seed data proves repeatability only. Firebase [managed export/import](https://firebase.google.com/docs/firestore/manage-data/export-import) requires billing. Review [backup and restore costs](https://firebase.google.com/docs/firestore/pricing) before choosing a hosted recovery method. Do not upgrade the project. If a durable, approved hosted recovery path is unavailable, mark production data recovery blocked.

**Drill sequence.** Record cutoff, source versions, checksums and expected counts. Preserve the source. Restore into a different isolated target with access locked and triggers disabled. Verify users and grants against the current identity source, apply compatible indexes, run G4, replay all sports, check duplicate keys and compare public projections. Record actual restore time and data gap. Fail safely on missing collections, stale grants, corrupted artifacts or wrong target. Never overwrite a live database during a rehearsal.

### G7. Rehearse rollback by failure type

| Failure | Containment and rollback | Evidence required to resume |
|---|---|---|
| Worker regression | Pause affected writes. Restore the previous compatible build or keep the first release offline | Liveness, protected receipt lookup, one authorized synthetic command, duplicate replay |
| Firestore rules exposure | Restore known restrictive rules independently | Anonymous, owner, non-owner, scorer and organizer allow/deny matrix |
| Missing index or incompatible schema | Stop dependent feature, restore compatible reader and required indexes, wait for readiness | Query matrix and old/new fixture compatibility |
| Bad score or advancement | Freeze affected tournament, preserve events and audit, investigate supported correction or reviewed repair | Full replay, downstream lock checks and operator sign-off |
| Scheduler regression | Stop trigger and execution flag, inspect in-flight jobs, roll back compatible code and resume from verified progress | No duplicate closure, backlog drains and late entries stay rejected |
| Credential compromise | Disable affected access, rotate the exposed credential and inspect grants | Old access denied, new identity scoped correctly, no secret leakage |

A Worker rollback does not reverse database writes. Preserve a compatibility matrix across code, rules, schema, bindings and job state. Exercise rollback followed by forward recovery. Consult [Worker rollback guidance](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/) and [Workers Logs configuration](https://developers.cloudflare.com/workers/observability/logs/workers-logs/).

### G8. Local acceptance and handoff

- [ ] Event contracts, redaction tests, dashboard definitions, alert routing, maintenance controls and read-only inspector pass locally.
- [ ] Simulate Auth failure, missing grant, transaction conflict, lost commit response, exhausted retry budget, damaged snapshot and interrupted scheduled execution.
- [ ] Restore the fictional snapshot and run all four sport inspectors. Record elapsed recovery, gaps and reconciliation results.
- [ ] Run TypeScript, unit, emulator API, security rules, Worker bundle and relevant contract tests. Record actual totals, versions and skipped tests.
- [ ] Deliver proposed docs/OPERATIONS_RUNBOOK.md, docs/RECOVERY_DRILL.md and a sanitized baseline report. Assign owners for unresolved hosted checks.

## Stage 6H — Hosted staging

### H1. Establish a deployment preflight

Create a separate staging-only preflight and release manifest. Default to read-only inspection. Require a clean reviewed source revision, exact build artifacts, named environment and explicit staging project. Reject implicit defaults, demo bindings, production identifiers, mixed credentials, wrong app/project numbers or unexpected account selection.

| Expected target | Check before any change |
|---|---|
| Firebase | arenaflow-staging, project number 873498019005, default database in asia-south1, billing unchanged |
| API | arenaflow-api-staging on the verified Cloudflare account, independent rate-limit namespaces and staging-only secret references |
| Scheduler | Separate staging Worker and identity, no public HTTP handler, trigger off initially |
| Client | Registered staging Android app, matching Firebase App ID and stage-specific App Check provider |
| Recovery | Saved prior Worker version or first-deployment shutdown procedure, original rules, index definitions, trigger state and tested maintenance path |

Review outstanding 6E/6F gates. Verify native Worker compatibility, CPU budget assumptions and data limits before running any hosted fixture. Record a maximum request, document-operation and time budget for each run. Stop on unexpected billing prompts, production references, unexplained permissions or missing recovery artifacts.

### H2. Establish staging identities and realistic access

1. Confirm the staging Android package before registering it. The current example package is provisional. Populate FIREBASE_ANDROID_APP_ID and update the matching configuration tests together. Configure staging App Check and keep any debug credentials restricted to staging. A debug attestation test does not establish Play Integrity readiness.
2. Use a controlled test client capable of sending real Firebase ID and App Check tokens, or coordinate a separate Flutter staging integration. Never relax production or staging authentication to compensate for the emulator-only app. Record device integration as blocked if unavailable.
3. Recheck email/password configuration. Prepare fictional verified participant, unrelated participant, approved organizer for one sport, other-sport organizer, assigned scorer, replacement scorer, revoked scorer, suspended user and unverified account. Include anonymous spectator scenarios. Assign permissions through reviewed staging-only administration.
4. Review backend/config/runtime-role.json against actual API operations. Apply the minimum approved staging permissions only during authorized provisioning. Keep scheduler, read-only inspection, administration and deployment identities separate. Review inherited permissions, project boundaries and absence of production grants without touching production data.
5. Provision secrets through the approved secret manager. Verify project identity and rotation with safe canaries. Record only secret reference names and versions. Never copy production service-account material or user data into staging.

### H3. Build and release in a controlled order

From the repository root, verify the existing local gates before any hosted change.

```powershell
npm.cmd ci --prefix backend
npm.cmd run check --prefix backend
npm.cmd test --prefix backend
npm.cmd run check:bundles --prefix backend
```

Use the [6A emulator procedure](STAGE_6A_BACKEND_AUDIT.md) for Auth, Firestore and rules regression. Include the new scheduler build and recovery suites when available. These commands do not deploy the API.

1. Capture original staging configuration and candidate artifact digests. Keep restrictive rules active while provisioning required indexes. Wait for all indexes and execute the 6E query matrix using an authorized test harness.
2. Publish the API candidate only through a staging-specific controlled route. Ensure the smoke client can reach it. Confirm no production route, public preview or accidental default environment. Start in maintenance mode with scheduled execution disabled.
3. Verify H4 dependency checks and server-side access. Transition to reviewed application rules only on staging after rule tests pass. Grant only intended public projections and authorized direct writes. Use fictional records throughout.
4. Switch off mutation maintenance for the bounded test window. Seed deterministic fixtures through sanctioned commands and direct SDK paths where intended. Verify each release step before continuing. On failure stop traffic and follow G7.
5. Publish the independent scheduler in discovery-only mode after API tests pass. Compare predicted closures with the fixture manifest before enabling controlled execution. Record the API build, job build, rules release and index readiness separately.

### H4. Prove hosted access and failure behaviour

| Test | Expected result |
|---|---|
| GET /health | Correct build and expected response metadata. Dependency readiness still unproven |
| Authorized GET /v1/sports/football/operations/{freshKey} | Verified App Check, Firebase token, Google account lookup, OAuth exchange and Firestore transaction. Unknown receipt, no mutation |
| Missing, expired or wrong-app token | Request denied before business writes. No token or provider detail in logs |
| Disabled account, revoked session or suspended profile | Denied even with a previously valid session. Verify reauthentication flow |
| Wrong organizer, replaced scorer or cross-sport command | No restricted data, receipt disclosure or state change |
| Repeat identical mutation after simulated lost response | Same committed result and exactly one logical change. Reusing the key with a different payload fails |
| Direct Firestore queries | Published projections accessible as designed. Private match data, jobs, grants outside allowed scope and forged writes denied |
| Malformed payload, duplicate query parameter, invalid method | Stable safe error, request ID and no mutation |
| Controlled rate-limit test | 429 and Retry-After observed with a bounded test fixture. No uncontrolled traffic burst |
| Unavailable dependency | Safe failure, actionable alert and successful recovery. Use isolated fault injection for provider outages |

Capture sanitized request IDs, status, before/after versions and relevant counters. Avoid real cross-project operations. Use test identities, policy inspection and isolated negative fixtures. Confirm each result against the public read model and authoritative private state.

### H5. Run complete four-sport tournament pilots

Use a run ID, UTC seed time and known expected winners. Begin with one four-team event per sport. A completed four-team knockout produces three played matches, so the minimum happy-path set is 12 matches and four champions. Use additional fixtures for byes, cancellation, incomplete registration, review and corrected results. Run 16-team capacity locally first and only within an approved staging budget.

For each sport create teams and valid players, publish the tournament, open registration, replace a roster, withdraw and re-enter, close, verify locks, draw, publish the bracket, schedule fixtures, assign scorers, start, score, review, finalize, advance winners and verify the champion. Repeat one command with the original key. Check history pagination, spectator privacy and read-only integrity results after each tournament.

| Sport | Required pilot | Independent verification |
|---|---|---|
| Football | Goals, cards, substitution, added time and shootout | Team score, player stats, shootout winner and successor |
| Cricket | Legal deliveries, extras, free hit, retirement, wicket, innings change and an early amendment | Legal-ball count, over display, totals, scorecards and replay. Run a full T20 and super-over variant separately within budget |
| Basketball | Substitutions, fouls, timeouts, quarters and overtime | On-court eligibility, team and player totals, period and winner |
| Volleyball | Side-out, rotations, extended deuce, set completion and deciding set | Serving side, rotation, rally history, set tally and winner |

For every sport compare the expected result with a private replay and the public fixture, timeline, statistics and bracket. Exercise a correction before downstream play and rejection once the successor is locked. Confirm no stale winner or duplicate advancement. Snapshot before and after revision counts. Do not use the local simulated-outcome switch.

### H6. Validate real deadline processing

- Start with discovery only. Create future, due, already closed, cancelled, empty, one-team and fully enrolled fixtures. Ensure the predicted list contains only eligible events, including identical timestamps across sports.
- Enable one supervised window. Confirm late registration is rejected even when processing is delayed. Confirm exactly one closure revision, audit entry and frozen draw input. Verify public listing and private counters agree. The scheduler must never initiate a draw.
- Test manual close racing the scheduler, duplicate invocation, restart after a checkpoint, deferred work and recovery. Keep malformed-data injection, large backlogs and deliberate faults in isolated emulators unless specifically approved for staging.
- Compare idle and busy traces to 6F budgets. Verify an isolated healthy deadline against the proposed two-minute staging target. Observe heartbeat, oldest overdue, cursor progress, retry and lease metrics. Stop on CPU exhaustion, unexpected account access or lost progress.
- Disable scheduled execution after the window unless a supervised follow-up is planned. Reconcile late or in-flight work and save the final cursor state.

### H7. Rehearse hosted recovery and cleanup

1. Send a synthetic incident through the approved test destination. Verify receipt, acknowledgment, deduplication and resolution. Test maintenance controls with both an API user and a direct Firestore client.
2. Roll back one compatible staging Worker revision and redeploy the candidate. If no previous version exists, rehearse route shutdown and recovery first. Record the actual time, state and smoke results. Independently verify the restrictive rules fallback and restoration.
3. Rehearse an isolated restore using the approved recovery method. Run G4 and compare locked rosters, identity references, event history, official results, operation receipts and public projections. Document untested hosted recovery explicitly.
4. Stop temporary routes and triggers as appropriate. Revoke temporary access and debug credentials. Inventory seeded records by run ID. Review a cleanup dry run before any deletion. Preserve audit and recovery evidence according to the agreed retention policy.
5. Confirm billing posture, remaining budgets, active permissions, original production exclusion and final staging exposure. Record all unresolved failures with owners and retest steps.

### H8. Assemble the evidence package

Proposed deliverables include docs/STAGING_RUNBOOK.md, docs/STAGING_VERIFICATION.md, a sanitized release manifest, per-sport pilot records, dashboard and alert evidence, cost deltas, IAM review, rollback timings and issue register.

Each case records the run ID, environment, revision, fixture, actor role, expected and observed outcome, sanitized evidence, time and owner. Separate emulator results, native runtime results and genuine hosted observations. Store no credentials or raw personal data in the report.

## Decision for 6I

| Gate | Required evidence |
|---|---|
| Security | Real attested requests and authorized commands succeed. Denied requests cause no unintended changes. No cross-project grants or sensitive logs |
| Correctness | All four hosted tournament pilots and negative cases pass. No unexplained differences in G4 |
| Reliability | Scheduler work fits measured limits, duplicate delivery is harmless, alerts and rollback have been exercised |
| Recovery | Local restore verified, staging reset or recovery rehearsed, remaining production recovery gaps explicitly recorded |
| Cost | Baseline reads, writes, CPU, subrequests and account lookup overhead measured. Separate traffic ceilings and stop conditions prepared for 6I |
| Decision | No unresolved critical access, data-loss, score-integrity or isolation issue. Owner records go, hold or limited emulator-only work |

**6I is a separate performance stage.** Do not run aggressive tests against live services during 6H. A successful staging pilot does not authorize production activation. Keep production release in 6J and require separate review of any region, billing, migration or recovery decision.
