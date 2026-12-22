# Stage 6A — ArenaFlow backend architecture audit

**Decision on 22 December 2026** — Proceed to isolated staging setup (6B). Keep hosted traffic disabled. Retain TypeScript, Firestore, Firebase Auth and the four engines. Evaluate a single Cloudflare Worker in staging. Hosting capacity and cost remain unproven.

Scope covers the checked-out backend, API consumers for contract comparison, Firestore rules and index declarations, local tests and deployment configuration. This is a design and code review plus local verification. No hosted project, IAM configuration, secrets, billing or production records were inspected.

## Deployment gates

| Priority | Finding and evidence | Required change and proof |
|---|---|---|
| Blocker · 6B–C | `backend/src/local/store.ts:19` builds document names for demo-arenaflow. The server calls loopback emulators. The Worker rejects other modes at `local/worker.ts:260`. No hosted entry point or Wrangler config exists. | Inject a validated project/database binding into all reads, creates, updates and deletes. Separate staging and production identities and secrets. Fail startup on missing, demo or mismatched hosted IDs. Test generated document names in both adapters. |
| Blocker · 6C | Draw and receipt handlers live in the local router. The simulated outcome branch in `local/worker.ts:375` and `commands/competition.ts:624` is gated for emulator tests. | Move real handlers to shared commands. Keep simulated outcomes and local bindings outside the deployed import graph. Prove all sports reject submitted winners and finalize from replay. Keep the emulator guard intact. |
| Blocker · 6D | The identity binding is emulator-only. Firestore service-account requests use IAM. Client rules cannot authorize those commands. | Verify Firebase token signature, issuer, audience, expiry, UID and email verification for the selected project. Define revocation and disablement handling. Verify App Check against the registered app before enforcement. Use minimum database permissions and independent admin credentials. Test wrong project, revoked account, stale assignment and cross-sport requests. |
| Blocker · 6F | `local/server.mjs:53–123,449` scans up to 100 due events sequentially every 30 seconds. No hosted trigger exists. A persistent failing first page can delay later events. | Scheduled handler only. Budget each run, page by deadline and document ID, persist progress, retry failed IDs separately and alert on oldest overdue event. Keep transactional deadline checks on registration and closure. Test 101+ due events, overlap, failed first page and duplicate delivery. |
| High · 6C–D | Router buffers text before checking 8192 JS code units. Local Node ingress has its own guard. No hosted admission control. | Limit actual streamed bytes before JSON parsing, including absent content length. Bound nesting and field sizes, allow known methods and paths only, throttle by actor and operation, return stable 4xx/429 codes. Keep empty draw requests valid. |
| High · 6C | `local/store.ts:65–103` conflates failed preconditions and conflicts, maps other storage errors to 503, and treats unmatched batch rows as missing. The router retries conflicts up to three times. | Require an explicit found or missing result per requested document, validate decoded types, distinguish transient from permanent errors and cap elapsed time. Use the same operation key after ambiguous commits. Inject missing rows, retry exhaustion, lost commit responses and revoked receipt access in tests. |
| High · 6E–I | Replay, reconciliation, listener fan-out and repeated lineup reads dominate variable cost. Existing tests measure local elapsed time. | Record CPU, subrequests, bytes and document operations by route, sport and attempt in staging. Require the largest valid correction and concurrent scoring to fit with headroom before adopting a plan. |
| High · 6G | Local checks use full scans. No hosted rollback, recovery drill, retention process or monitoring established by this repository. | Build paginated read-only checks, alert on projection drift and failed deadlines, exercise a restore in isolation and roll back one deployment. Never log bearer tokens, player snapshots or raw command bodies. |
| Medium · 6C | Commands and domain types import local/store. Management, competition and scoring repeat transaction setup, fingerprints and receipt handling. `commands/shared.ts` canonicalizes objects but serializes arrays directly. | Extract shared types, errors, transaction runner and versioned fingerprint helper. Recursively normalize object keys inside ordered arrays. Test semantic retries, altered payload rejection and authorization on replay. Preserve command-specific invariants. |

## API inventory and permissions

All paths below are relative to `/sports/{sport}`. Preserve the current path contract until client migration. Require verified users and active profiles. Mutations use Idempotency-Key scoped by sport and UID. The current preview POST also requires the header despite being read-only. Keep old unsupported paths rejected.

| Method and relative path | Authority and invariants |
|---|---|
| POST teams/{team}/players, PATCH teams/{team}/players/{player}, POST teams/{team}/players/{player}/archive | Team owner. Maintain roster version, player count and jersey reservation together. |
| POST tournaments, PATCH tournaments/{id} | Approved organizer for the sport. Ownership and editable lifecycle state for updates. |
| POST tournaments/{id}/{publish,open,close,cancel} | Organizer owner. Check deadlines, lifecycle, counts and public listing. |
| POST tournaments/{id}/registrations, PUT tournaments/{id}/registrations/{registration}/roster, POST tournaments/{id}/registrations/{registration}/withdraw | Team owner. Check capacity, active entry, roster pins, lock and deadline. |
| POST tournaments/{id}/{draw,publishBracket} | Organizer owner. Draw uses no body, 2–16 frozen entries and creates N−1 fixtures. Publication must preserve bracket version. |
| PUT matches/{id}/{schedule,scorer} | Organizer owner. Validate schedule conflicts, eligibility and assignment revision. |
| GET matches/{id}/{scoringState,history} | Organizer owner or assigned scorer with current access. Enforce publication, history pagination and requested version. |
| POST matches/{id}/{start,lineup,events,commentary,finalize} | Assigned scorer. Check current state and command-specific version, use selected sport engine. |
| POST matches/{id}/events/{seq}/{void,amend} | Assigned scorer during live play. Replay and reconcile public projections atomically. |
| POST matches/{id}/review | Authorized organizer or scorer. Preserve review hold. |
| POST matches/{id}/{resolveReview,correctionPreview,correct} | Organizer owner. Check result locks, preview freshness and downstream progression where applicable. |
| GET operations/{key} | Current actor only. Revalidate resource access before returning a receipt. |

Dispatch evidence comes from `local/worker.ts`, `commands/{management,competition,scoring}.ts` and `authorization/{matchAccess,operationAccess}.ts`. Keep direct Firestore flows in the threat model. Rules permit constrained self-profile writes, organizer applications, team creation/updates and scorer candidacy. API throttles alone cannot govern these. Retest field allowlists, ownership, status changes and list limits with client SDKs. Keep organizer approval in separate privileged tooling.

## Data and cost decisions

Retain schema v2 for now. Use a sport root for football, cricket, basketball and volleyball. Keep shared lifecycle commands and independent presets, lineup checks, scoring reducers and projections. Preserve immutable roster versions, event history, receipts, audit records and result revisions. No data reset is required for the audit.

* Keep private matches, grants, registration snapshots and contact data separate from publicEvents and publicFixtures. Publish allowlisted projections only. Rules deny direct match reads. Timeline and stats check the parent. Include anonymous public-read checks and revoked visibility in staging.
* The 13 composite definitions in `firestore.indexes.json` cover teams, managed tournaments, two public listings, players, registrations, two fixture orderings, two timeline variants, stats, fixture summaries and the collection-group deadline scan. Compare with `lib/sports/repository.dart` and `local/server.mjs`. Verify every query against deployed staging indexes, including both timeline filters and the scheduled sweep. Retain the scheduled fixture index until consumer usage is confirmed.
* Only versions.players has an explicit field exemption. Evaluate exemptions for large scoringState maps, receipt results and event payloads after documenting their query use. Keep ordered and filtered fields indexed. Require query parity and smaller measured index footprint before changing defaults.
* Ledger retention must preserve correction replay and downstream locks. Set receipt retention beyond the supported offline retry window. Never silently expire receipts while a retry can still duplicate a command. Document user deletion, audit retention and restore behavior before production.

### Static cost model

Counts describe code paths per successful attempt, excluding retries, authentication, spectator reads and billing adjustments. A batch request can touch many documents.

| Operation | Work | Decision |
|---|---|---|
| Published scoring action | 3 profile/match/receipt + 2 tournament/grant + 2 listing/fixture + 4 registration/version lookups. Writes private event, match, fixture summary, public fixture, timeline, receipt and audit plus changed stats. | 11 lookups and 7 + D writes. For 240 such actions that is 2,640 lookups and 1,680 base writes before extras. Measure D by sport. Preserve current authorization checks. |
| History | 10 base lookups plus one private and one public document per requested row, up to 30 rows. | At 20 rows expect 50 document lookups. Keep cursor and version checks. Avoid polling full history during live play. |
| Replay | `commands/scoring.ts:231–251,481–494,690,823,1031` reads E events in batches of 100. Reconciliation can read R timeline rows in batches of 80. | Extra calls can reach ceil(E/100) + ceil(R/80) per attempt. Measure early and late corrections. Check serialized request size as well as the existing 500-write application guard. Reject oversized work before mutation. |
| Closure and draw | Close reads active registrations and pinned roster versions. Draw rechecks entries and creates fixtures in one transaction. | Keep capacity 16. Test 2, 3, 8 and 16 entrants, concurrent closure and retries. |
| Spectators | Each visible projection update can reach multiple active listeners. | Measure fixture-only, timeline and stats subscriptions separately at 1, 10, 100 and 500 viewers. Count first load and reconnect reads too. |

Consider a compact immutable lineup snapshot only after profiling. Keep current grant, lock and version validation. For football test cards and substitutions, volleyball long deuce sets and rotations, basketball overtime and lineup churn, cricket extras, free hits, super overs and first-ball amendments. Never split result and advancement commits to fit a hosting tier.

## Target architecture and handoff

1. **6B** — Create separate staging and production configuration contracts. Confirm existing Firebase project ownership and location first. Use fictional staging data, separate credentials and explicit project selection. No production writes.
2. **6C–D** — Thin HTTP adapter → verified identity and request validation → shared command transaction → sport-specific domain engine → Firestore REST adapter. Keep read models compatible. Use runtime dependencies declared by backend itself. Current package has development tooling only. Pin lockfile builds and run the same contract suite in Node and native Workers runtime.
3. **6E–G** — Profile cost, prove scheduler correctness, rehearse restore and rollback, monitor p95/p99, error codes, retry counts, transaction sizes and backlog age. Record opaque request IDs without secrets.
4. **6H–I** — Test isolated hosted end-to-end lifecycles and worst cases. Compare measured CPU and subrequests with [Worker limits](https://developers.cloudflare.com/workers/platform/limits/). Evaluate a different plan or Cloud Run only if needed and approved. No billing changes assumed.
5. **6J** — Require passing hosted authorization, query, recovery and load gates plus explicit release approval. The app's demo-only command transport remains a separate integration dependency.

References for later implementation include [Firestore REST authorization](https://firebase.google.com/docs/firestore/use-rest-api), [index guidance](https://firebase.google.com/docs/firestore/best-practices), [token verification](https://firebase.google.com/docs/auth/admin/verify-id-tokens), [App Check](https://firebase.google.com/docs/app-check/custom-resource-backend) and [scheduled Workers](https://developers.cloudflare.com/workers/configuration/cron-triggers/).

## Local verification record

Node 24.18.0, TypeScript check clean. All 331 tests passed. Backend unit suite 183, emulator command suites 54, Firestore rules 94. Used LOCAL_NODE_TEST=1 with demo-arenaflow and fresh Auth and Firestore emulators. This exercised Node dispatch only. Native workerd CPU, production credentials, hosted IAM, index readiness and real latency remain unverified. The local CLI warned of upcoming Java 25 requirements. Pin a compatible CI toolchain.

Cricket T20 sample recorded 284 events, 1,558 public fixture bytes and 5,440 private match bytes. History 232 ms, amendment committed in 319 ms, finalization replay 169 ms. These are single-run local elapsed times. The budget test also permits a controlled correction_too_large rejection. Assert the expected outcome for each supported staging fixture explicitly.

Reproduce from the repository root with the prerequisites in [backend README](../backend/README.md) and the Firebase CLI on PATH.

```powershell
npm.cmd run check --prefix backend
npm.cmd test --prefix backend
$env:LOCAL_NODE_TEST='1'
firebase.cmd emulators:exec --project demo-arenaflow --only "auth,firestore" "npm.cmd run test:local --prefix backend && node --test firebase-tests/firestore.mjs firebase-tests/access.mjs firebase-tests/competition.mjs firebase-tests/scoring.mjs"
```
