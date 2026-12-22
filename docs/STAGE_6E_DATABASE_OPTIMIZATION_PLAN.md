# Stage 6E — Database optimization plan

Status — proposed, backend only. Start after the 6D local baseline. No hosted login, credentials, schema changes or deployment required for planning. Keep the four sport roots, shared lifecycle, distinct engines, public/private boundary and existing /v1 response shapes. Keep capacity at 16. Use only fictional records for benchmarking.

## E1. Establish reproducible budgets before changing data

Work in backend/src/core/store.ts, hosted/google.ts, commands/scoring.ts and backend/test. Add a request-scoped optional metrics collector and a test-only reporting harness. Do not share mutable counters between requests. Record by route, sport, success or failure and transaction attempt.

- Count requested paths, unique paths sent per batch, found and missing documents, rows returned, writes by operation and collection, commit payload bytes and response bytes. Separate attempted and committed writes. Count Google token exchange, JWKS, account lookup, Firestore RPCs, rollbacks and retries separately.
- Record wall time, cold versus warm caches, and replay length. Measure actual Worker CPU in native or hosted tests separately. Never collect player data, raw paths, JWTs, bodies, email addresses, private keys or full receipts.
- Capture a baseline JSON and summary table from fixed fixtures. Compare identical seeds and operations before and after each change. Use repeated runs for timings and deterministic assertions for document counts. Separate client listeners, rules-dependent reads and index-entry costs from backend operations. Prices must come from the actual target region and plan.
- Cover success, stale version, duplicate key, revoked grant, simultaneous scorers, dropped response after commit and conflict retry. Require no second mutation after a successful replay.

### Working estimates to verify

| Path | Current successful attempt | Proposed acceptance criterion |
|---|---|---|
| Published scoring action | 11 document lookups, 7 writes plus D changed stats | No regression. Try 9 lookups only if equivalent roster validation is proven. Keep D incremental. |
| Scoring state | 10 base plus up to 20 recent events, organizer revisions and optional next match | Bound repeated refresh cost without returning stale authorization or versions. |
| History | 10 + 2P lookups for P rows, 50 for P=20 | Aim for 46 at P=20 if moving lineup loading preserves required consistency checks. Keep page maximum 30. |
| Void, amend, preview and correction | E private events in batches of 100, reconciliation can load public rows in batches of 80 | Bound bytes and subrequests before writes. Compare identical event streams and corrections. |
| Scheduled closure | 3 + 5N lookups and 4 + 2N writes including the audit, for N confirmed entrants | Verify N=0,1,2,3,8,16. At 16 expect 83 lookups and 36 writes. Exclude discovery, cursor and retry overhead. |

These are code-derived counts, not invoices. For example, 240 ordinary actions are 2,640 lookups and 1,680 base writes plus changed stats. A complete T20 also includes non-delivery actions and spectator traffic. Use [Firestore pricing](https://firebase.google.com/docs/firestore/pricing) when converting observed operations to cost.

## E2. Reduce redundant reads safely

1. Map getScoringState, loadLineups, requirePublished, matchAccess and registration locking. Write characterization tests first. Preserve the order of authentication and authorization, especially before returning operation receipts.
2. History currently loads two registration and two version documents before returning private event and public timeline pairs. Verify whether lineup integrity is a required read precondition. Only defer lineup loading for history if an equivalent trusted invariant exists. Preserve stale-version checks, row pairing, sport, tournament and match checks, void flags, commentary behavior and cursor semantics. Never expose private actions in public documents to save a read.
3. Evaluate request-local reuse of immutable reads within the same transaction. Discard cache at each retry. Never cache grants, user status or mutable match state across requests. Existing batchGet already deduplicates identical paths within a call.
4. Prototype a compact, private, versioned lineup snapshot only if E1 shows sufficient benefit. Bind it to match, sport, team IDs, registration IDs, source and pinned roster versions, bracket and rule version. Build at a valid lineup freeze point, invalidate on eligible lineup or upstream changes and recheck live registration locks. Compare bytes, extra writes and risk against two avoided version reads. Reject the prototype if damaged pins or stale eligibility are accepted.
5. Keep schema v2 as default. For an approved new field use an explicit version, old-record fallback and test fixtures for both formats. A compact snapshot is optional. No reset, bulk rewrite or permanent migration in this stage.

## E3. Keep scoring writes and replay bounded

- Preserve the existing dirtyStats comparison. Assert unchanged players produce no ordinary stats write. Audit void/amend/finalize paths separately. Diff changed public labels and player stats, including deletions of obsolete entries. Keep event, match, summary, required projections, result, receipt, advancement and audit writes atomic.
- Check branch-specific costs before full replay. Track remaining network calls across attempts, encoded commit size and existing application write guards. Test an amendment at the first, middle and last action. A valid supported early-ball T20 amendment must commit. Split the current benchmark that permits either outcome into success and deliberately oversized fixtures. Oversized work must leave all versions, receipts and projections unchanged.
- Keep full replay as the reference. Consider private checkpoints only after a measured bottleneck. A checkpoint must predate the earliest affected event, match the engine and lineup version and be discarded on incompatible corrections. Require exact parity with full replay for results, timeline, stats, revision history and advancement. Reject any optimization that makes a supported match impossible to finalize.

## E4. Review indexes and public read costs

Inventory each of the 13 composite declarations against lib/sports/repository.dart, public pages and scheduler queries. Mark each as required, pending evidence or unused. Capture exact filters, sort directions, scope, page limit, reader and owning test. Preserve the deadline collection-group index and versions.players exemption.

Evaluate field exemptions for unqueried nested scoring state, event action payloads and receipt results. Change one category at a time. Verify old and new query shapes in isolated staging before retiring any index. An emulator pass alone does not prove hosted index readiness. Keep a restoration file and allow rebuild time. See [Firestore indexing guidance](https://firebase.google.com/docs/firestore/best-practices).

Model fixture-only, timeline-open and stats-open spectators separately. Include initial reads, reconnects, update volume and parent checks at 1, 10, 100 and 500 modeled viewers. Use emulators for load. Report listener lifecycle changes as a separate Flutter task. Keep public fixture JSON below the existing 4,096-byte T20 guard and measure serialized Firestore sizes separately.

## E5. Four-sport regression and release gate

| Sport | Required fixture coverage |
|---|---|
| Football | Cards, substitutions, added time, shootout, scorer replacement and corrected winner |
| Cricket | T20 with extras, free hit, retired hurt, wicket, bowling restrictions, super over and early amendment |
| Basketball | Frequent points, fouls, substitutions, timeouts, overtime and lineup changes |
| Volleyball | Long deuce, side-out, rotation, set boundaries, final set and corrected rally |

For every sport compare ordinary and corrected outcomes, roster privacy, bracket advances, locked downstream matches, replays and duplicate operations. Include one cross-sport and revoked-access case per API family. Preserve auditable history. Do not add automatic deletion to receipts, snapshots, events or audit records.

Deliver a benchmark report, query-to-index matrix, accepted and rejected experiments, schema compatibility notes, restoration steps and per-sport cost estimates. Run TypeScript, unit tests, both Worker dry builds and local emulator and rules suites using [6C](STAGE_6C_HOSTED_API.md) and [6A](STAGE_6A_BACKEND_AUDIT.md). Run Flutter contract tests if any serialized shape changes. Require parity, no unaccounted cost increase and a measured improvement or explicit decision to keep the safer implementation. Pass measured closure and retry budgets to [6F](STAGE_6F_SCHEDULER_PLAN.md). Live CPU, billing and index verification remain staging gates.
