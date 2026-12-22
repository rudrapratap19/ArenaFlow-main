# ArenaFlow 2.0 — Production Engineering & Play Store Launch Plan

**Owner:** Rudra Pratap Singh  
**Repository:** https://github.com/rudrapratap19/ArenaFlow-main  
**Baseline:** Repository source audit, 21 December 2026  
**Document status** | Days 1 and 2 implemented locally. See the [implementation tracker](docs/IMPLEMENTATION_TRACKER.md).
**Target:** A secure, independently published Flutter app for real offline sports tournaments, with capacity planning for 1,000 registered users and no fixed monthly infrastructure bill under free-tier limits.

---

## 1. Executive decision

Keep the existing Flutter/BLoC/Firebase codebase. Do not rebuild the application or switch databases merely to improve the resume. Repair the security and functional defects, make the participant experience useful, and introduce a small trusted TypeScript backend for sensitive operations.

**Launch strategy: two independently shippable releases.**

- **Release A** includes football, cricket, basketball and volleyball. Each ships with dedicated rules, data contracts, registration, live scoring, results and screens. Free tournament management, public discovery, brackets and account deletion are required for launch. See the [four-sport implementation plan](docs/DAY_3_FOUR_SPORTS.md).
- **Release B:** secure paid registration for authorized real-world events, with Razorpay, server verification, capacity reservations, webhooks and refunds. Develop in test mode initially; activate live mode only after approval and operational testing.

The goal is a credible production product, not a collection of features optimized only for a resume. You should be able to explain every important implementation decision in an interview.

### Non-negotiable release gates

- [ ] No anonymous or unauthorized database mutations.
- [ ] Users cannot grant themselves organizer privileges or modify privileged fields.
- [ ] No passwords stored in local preferences, and no privileged keys in the app or Git.
- [ ] Different tournament organizers cannot modify each other's data.
- [ ] Single-elimination bracket progression and score updates pass deterministic tests.
- [ ] Real registration cannot exceed event capacity, even under concurrent requests.
- [ ] Only authenticated, verified, captured payments confirm paid registrations.
- [ ] Release build, privacy policy, data deletion flow and Play requirements are validated.
- [ ] Free event release is not held hostage by gateway approval.
- [ ] Scalability statements are based on measured workloads, not merely the free-tier quotas.

## 2. Scope and priorities

| Priority | Meaning | Examples |
|---|---|---|
| P0 | Blocker; fix before sharing real user data | Open rules, role escalation, stored passwords, cross-tenant writes, invalid brackets |
| P1 | Required for the initial public release | Registration, data consistency, pagination, release signing, deletion, monitoring, tests |
| P2 | Required before enabling real paid registration | Gateway verification, webhooks, reconciliation, refund handling, merchant approval |
| P3 | Optional after launch | QR check-in, Google login, event sharing, notification improvements |

### MVP scope

Participant:
- Create account, verify email as appropriate, sign in, recover password, sign out, delete account.
- Discover published tournaments using sport and date filters.
- View event venue, registration dates, format, team capacity, rules and applicable fee.
- Create/manage own team and register a team for an event.
- See registration status, match schedules, bracket and live score.
- View payment status and receipts for paid events when enabled.

Organizer:
- Apply for organizer access; approval performed by trusted operator.
- Create draft event, configure details and maximum teams, publish, open/close registration.
- Review registrations, finalize roster, generate bracket, schedule and score matches.
- Cancel events and follow applicable refund workflow.

Operational:
- Inspect security and error logs, payment discrepancies, quota usage and tournament state.
- Support account deletion and event cancellation; respond to user support issues.

**Deferred work** includes double elimination, multi-tenant marketplace payouts, digital subscriptions, betting or entry-funded prize pools, chat, video streaming, paid media uploads, automatic location tracking, microservices, Redis and Kubernetes. All four sports are required for Release A.

---

## 3. Baseline audit: observed source issues

These are static findings on the audited main branch. Recheck them before editing because the branch may have changed. Production Firestore rules and actual runtime behavior were not verified.

| ID | Severity | Existing location | Observed defect / risk | Required resolution |
|---|---|---|---|---|
| SEC-01 | P0 | [firestore.rules](https://github.com/rudrapratap19/ArenaFlow-main/blob/main/firestore.rules) | Recursive time-limited rule allows reads/writes until Jan 30, 2027, without authentication | Verify deployed rules immediately; deny unauthorized access; deploy tested rules only after approval |
| SEC-02 | P0 | [sign_up_page.dart](https://github.com/rudrapratap19/ArenaFlow-main/blob/main/lib/presentation/views/auth/sign_up_page.dart#L29-L91), [auth_repository.dart](https://github.com/rudrapratap19/ArenaFlow-main/blob/main/lib/data/repositories/auth/auth_repository.dart#L61-L78) | Signup selects Admin/User and writes role directly | Default participant; controlled grant; immutable privilege fields |
| SEC-03 | P0 | [local_storage_service.dart](https://github.com/rudrapratap19/ArenaFlow-main/blob/main/lib/data/services/firebase/local_storage_service.dart#L24-L40), auth_repository.dart:42–49 | Password stored in SharedPreferences | Remove password persistence and delete legacy stored values, including on upgrades |
| SEC-04 | P0 | [app_router.dart](https://github.com/rudrapratap19/ArenaFlow-main/blob/main/lib/core/routing/app_router.dart#L46-L109) | Routes do not independently authorize privileged actions | Route guards for UX; server/database enforcement for security |
| SEC-05 | P0 | player_model.dart; user_panel.dart:30–33 | Full admin profiles fetched; player documents include contact information | Separate public directory from private user data; minimize data collection |
| SEC-06 | P0 | FIREBASE_SETUP.md | Example permits user writes to own profile without protecting role | Replace stale examples and remove demo admin instructions/credentials |
| BUG-01 | P0 | [tournament_repository.dart:121–175](https://github.com/rudrapratap19/ArenaFlow-main/blob/main/lib/data/repositories/tournament/tournament_repository.dart#L121-L175) | Knockout future-round placeholders are not created properly | Deterministic complete bracket graph and advancement |
| BUG-02 | P0 | tournament_repository.dart:178–209 | Double elimination uses starting teams instead of actual losers | Hide/remove from MVP |
| BUG-03 | P1 | [match_repository.dart:25–29](https://github.com/rudrapratap19/ArenaFlow-main/blob/main/lib/data/repositories/match/match_repository.dart#L25-L29) and :339–342 | Match stream and deletion only target regular matches | Canonical match collection or explicit transitional source reference |
| BUG-04 | P1 | match_repository.dart:294–299; tournament_repository.dart:334–340 | Draw may retain old winner/loser IDs | Explicitly clear winner fields and validate final outcome |
| BUG-05 | P1 | [match_details_page.dart:64–95](https://github.com/rudrapratap19/ArenaFlow-main/blob/main/lib/presentation/views/match/match_details_page.dart#L64-L95) | Constructs replacement model without commentary/stats; displays success before confirmed write | Partial patch; preserve related data; confirmed state |
| BUG-06 | P1 | [tournament_bloc.dart:118–135](https://github.com/rudrapratap19/ArenaFlow-main/blob/main/lib/presentation/blocs/tournament/tournament_bloc.dart#L118-L135) | Stream handler emits loading after data arrives | Emit actual loaded state |
| BUG-07 | P1 | match_repository.dart:562–586; match_model.dart:83–107 | Stats use player name, not stable player ID | Use immutable ID and per-player stats document |
| PERF-01 | P1 | team_repository.dart:41–59; tournament_repository.dart:26–64 | Unbounded snapshots; client-side sorting | Indexed queries, pagination, bounded subscriptions |
| PERF-02 | P1 | match_repository.dart:32–60, :376–448 | Regular match updates re-fetch tournament matches, but tournament-only changes may not refresh list | Single canonical collection; dedicated live stream |
| PERF-03 | P1 | match_repository.dart:492–586 | Growing arrays rewritten; concurrent updates can be lost | Separate commentary/stat documents with transactions where needed |
| PERF-04 | P1 | team_repository.dart:127–135 | Full roster reread to update count | Atomic count adjustment with create/delete operation |
| PERF-05 | P1 | lib/main.dart; match_bloc.dart; tournament_bloc.dart | Global long-lived BLoCs and repeated loading events risk overlapping listeners | Screen-scoped BLoCs; cancellation; event concurrency rules |
| REL-01 | P1 | android/app/build.gradle.kts | Example package namespace/application ID; release signed with debug key | Permanent package ID, production signing, current target SDK |
| REL-02 | P1 | AndroidManifest.xml | Internet permission not explicitly declared in main manifest | Verify merged release manifest and add if required |
| REL-03 | P1 | pubspec.yaml | No Razorpay, Dio, App Check, Crashlytics in audited dependencies | Add only needed, compatible packages; lock versions |
| QA-01 | P1 | test/widget_test.dart | Not present at checked path | Establish rules, unit, widget, integration and backend tests |

**Urgent note:** if SEC-01 matches the deployed rules, secure the live project before enrolling new users. Use the owner's Firebase console, assess existing exposure, and avoid testing against live user records. If you cannot safely migrate the live project, temporarily restrict access while preparing a new production Firebase project. Never publish the development rules.

---

## 4. Development workflow and environment

### 4.1 Baseline and branch discipline

Run locally in a development clone, not directly on main:

```bash
git clone https://github.com/rudrapratap19/ArenaFlow-main.git
cd ArenaFlow-main
git status
git rev-parse HEAD
git switch -c release/arenaflow-v2
flutter doctor -v
flutter --version
flutter pub get
flutter analyze
flutter test
```

Record the baseline commit SHA, SDK versions, analyzer issues and build result in a local engineering log. If no test suite exists, record that as a gap rather than saying tests passed.

- [ ] Inspect AGENTS.md/project instructions if present.
- [ ] Run current app on Android emulator and physical device; verify login, both dashboards, team creation, roster, tournament creation and scores.
- [ ] Capture baseline screenshots and list reproducible defects.
- [ ] Inventory collections, indexes and deployed security rules using authorized console access.
- [ ] Search the repository and Git history for merchant secrets, service account keys and private credentials; rotate any true leaked secrets before continuing. Firebase client config is not equivalent to a service-account private key.
- [ ] Decide whether existing data is test-only. Never delete real user data without authorization.
- [ ] Keep separate development/test and production Firebase projects and separate Razorpay test/live credentials.
- [ ] Set a stable Android package ID (e.g. com.rudrapratap.arenaflow; check availability and choose before first upload).
- [ ] Define development/staging/production config and prevent test keys from reaching production mode.
- [ ] Make one small, reviewable commit per logical task; a feature branch can be merged only after tests pass.

### 4.2 Suggested commit sequence

1. chore: baseline tests and release configuration
2. fix(auth): remove password storage and self-granted roles
3. fix(security): enforce user and organizer ownership
4. refactor(data): canonical match schema and migration tooling
5. fix(tournaments): correct knockout bracket and result advancement
6. perf(data): paginate queries and scope listeners
7. feat(events): publish and discover tournaments
8. feat(registration): transactional team registration
9. feat(backend): authenticated Worker and Firestore REST adapter
10. feat(payments): test checkout, order verification and reconciliation
11. feat(account): deletion and privacy requirements
12. test: concurrency, rules, payment and regression coverage
13. chore(release): signed AAB and store listing

---

## 5. Target architecture: keep it simple

```mermaid
flowchart TD
  App[Flutter / BLoC / Dio] --> Auth[Firebase Authentication]
  App -->|Bounded authorized reads| FS[(Cloud Firestore)]
  App -->|Firebase ID token + HTTPS| Worker[Cloudflare Worker / TypeScript / Hono]
  App -->|Checkout UI| RP[Razorpay Standard Checkout]
  Worker -->|Trusted IAM + Firestore REST| FS
  Worker -->|Create order / fetch status / refund| RP
  RP -->|Signed webhooks| Worker
  App --> Monitoring[Crashlytics + Analytics]
  Worker --> Logs[Redacted structured logs]
```

### Architectural decisions

- Retain Flutter BLoC and repositories. Add Dio API client, not an unnecessary duplicate application architecture.
- Use Firestore as the canonical database; do not simultaneously introduce PostgreSQL or D1 for payment state unless a demonstrated requirement warrants it.
- User-owned low-risk writes can use the Firebase SDK with tightly scoped rules. Sensitive mutations (roles, event capacity, finalization, payment state) go through a trusted backend.
- Use one Cloudflare Worker with small route/services modules. Start with Hono or plain TypeScript, not multiple deployed services.
- Use a vetted Firebase ID-token verification implementation compatible with the Worker runtime. Validate signature, issuer, audience, subject and expiry; refresh keys appropriately.
- A Worker accessing Firestore with Google service-account OAuth credentials bypasses Firestore rules and must enforce every permission itself. Use minimum necessary IAM, isolated production credentials, and documented rotation.
- Never accept a client-selected UID as proof of identity.
- Use Worker secret storage; no shared secrets, private keys, service-account JSON or merchant secrets in Flutter, screenshots, logs, repository or CI artifacts.
- Validate Worker CPU/runtime limits, Firestore REST authentication and transaction behavior in a proof of concept before committing to this architecture. If unsuitable, decide between controlled billing-enabled Cloud Functions and another approved deployment target; do not silently enable billing.
- FCM is optional for the first release. Local app notification or cached polling is enough until trusted notification sending is needed.

---

## 6. Phase 1 — security and authentication (6–10 hours)

### 6.1 Replace development rules

**Files:** firestore.rules, firestore.indexes.json, FIREBASE_SETUP.md, firebase.json.

- [ ] Define each collection's allowed reads and writes explicitly; unknown paths denied.
- [ ] Restrict private user documents to the authenticated owner and authorized backend.
- [ ] Validate profile creation keys, UID, default role, expected field types and lengths.
- [ ] Permit profile updates only to allowed fields. Deny changes to role, owner, payment fields, timestamps and approval state from clients.
- [ ] Public tournament reads only for published documents; drafts accessible to the organizer.
- [ ] Do not expose sensitive information in a public document: Firestore reads return the whole document.
- [ ] Restrict teams/rosters to authorized members, organizer access to only its event, and score writes to assigned authorized scorer.
- [ ] Deny direct client writes to registration capacity, confirmed registration/payment state, webhook records and audit logs.
- [ ] Require bounded list queries where practical and align client query predicates with rules.
- [ ] Use default deny for all unmatched documents.
- [ ] Test rules with the Firebase Emulator Suite before deployment. Do not paste untested rule examples into production.

Illustrative rule fragment — incomplete and deliberately denies unmatched access:

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function signedIn() { return request.auth != null; }
    function owns(uid) { return signedIn() && request.auth.uid == uid; }

    match /users/{uid} {
      allow read: if owns(uid);
      allow create: if owns(uid)
        && request.resource.data.keys().hasAll(['uid', 'name', 'role'])
        && request.resource.data.keys().hasOnly(['uid', 'name', 'role'])
        && request.resource.data.uid == uid
        && request.resource.data.role == 'User'
        && request.resource.data.name is string
        && request.resource.data.name.size() <= 100;
      allow update: if owns(uid)
        && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['name'])
        && request.resource.data.name is string
        && request.resource.data.name.size() <= 100;
    }

    match /payments/{id} {
      allow read: if signedIn() && resource.data.userId == request.auth.uid;
      allow write: if false;
    }

    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

The final user schema may differ; align allowed profile fields and creation flow before using these examples.

### 6.2 Authentication changes

**Files:**
- lib/data/repositories/auth/auth_repository.dart
- lib/data/services/firebase/local_storage_service.dart
- lib/data/models/auth/user_model.dart
- lib/core/constants/app_constants.dart
- lib/presentation/views/auth/sign_up_page.dart
- lib/presentation/views/auth/login_page.dart
- lib/presentation/blocs/auth/auth_bloc.dart
- lib/core/routing/app_router.dart

Tasks:
- [ ] Remove role selector from signup. Set role from trusted provisioning or an enforced participant default.
- [ ] Remove saveCredentials/getSavedPassword and all storage of actual passwords. Retain only harmless UI preference or an opt-in email hint.
- [ ] On upgrade, clear the old password preference and any cached local role that might be treated as authority.
- [ ] Use Firebase Auth's persisted session and verified token state; not a locally stored UID/role as proof of authorization.
- [ ] Handle auth account creation followed by failed profile creation with an idempotent retry/recovery flow.
- [ ] Introduce email verification requirement where appropriate before organizer application or payment.
- [ ] Add explicit auth state routing. Show sign-in/forbidden states gracefully and prevent stale protected screens after logout.
- [ ] Reconcile existing Admin records manually. Do not assume anyone who previously selected Admin should retain organizer rights.
- [ ] For approval, keep a restricted operator list or custom claims set from trusted admin code; refresh tokens on permission changes.
- [ ] Use consistent generic login errors, sanitized diagnostics, and appropriate rate limits.
- [ ] Implement Firebase App Check with Android Play Integrity after monitoring legitimate traffic; distinguish attestation from user authorization. Plan emulator/debug tokens for development only.

**Acceptance tests:** no password in SharedPreferences; new accounts always participant; edited local role does not grant access; unauthorized route navigation does not allow writes; auth state persists as designed; logout clears sensitive screen state; stale or revoked credentials fail privileged operations.

---

## 7. Phase 2 — data model, migration and domain repairs (12–20 hours)

### 7.1 Canonical data model (schema v2)

The [Day 3 contracts](docs/DAY_3_FOUR_SPORTS.md) govern sport-specific fields, rules, paths, indexes and UI throughout this plan. The following tables describe shared concepts. Football scoring examples apply to football only. Use a fresh v2 dataset with no legacy conversion job.

| Collection / path | Fields and invariants |
|---|---|
| users/{uid} | uid, displayName, role/approved status, createdAt, deletionStatus; private by default; role server-controlled |
| organizerProfiles/{uid} | displayName, approved public metadata, active flag; no email/phone unless intentionally public and consented |
| teams/{teamId} | ownerUid, name, sport, playerCount, createdAt, updatedAt; ownership immutable except authorized transfer |
| teams/{teamId}/players/{playerId} | displayName, jerseyNumber, position, status; stable document ID; minimal fields |
| playerPrivate/{playerId} | Only necessary private fields, owner/team references, restricted access |
| tournaments/{tournamentId} | organizerUid, name, sport, format, status, visibility, venue, startDate, registrationDeadline, capacity, confirmedCount, reservedCount, feePaise, currency, bracketVersion, schemaVersion |
| matches/{matchId} | tournamentId (nullable for standalone), organizerUid, team1Id/team2Id (nullable until known), names, score, version, round, position, status, nextMatchId, nextMatchSlot, winnerId, loserId, timestamps |
| matches/{id}/commentary/{eventId} | authorUid, message, event timestamp, event type; immutable event or audited correction |
| matches/{id}/stats/{playerId} | playerId, teamId, goals/assists or validated sport-specific statistics, version |
| registrations/{registrationId} | tournamentId, teamId, userId, status, feePaise snapshot, currency, reservedUntil, currentOrderId, timestamps; unique tournament/team registration |
| payments/{orderId} | registrationId, userId, providerOrderId, providerPaymentId, feePaise, currency, status, capturedAt, refund IDs, timestamps; backend-controlled |
| paymentOperations/{operationId} | UID + idempotency key + operation scope, request digest, resolved order reference, status; restricted |
| webhookEvents/{eventId} | eventType, status, receivedAt, processedAt, minimal non-sensitive metadata; restricted |
| auditLogs/{id} | actorUid, action, resourceId, timestamp, requestId, redacted outcome; restricted |

Use server timestamps, integer paise, stable identifiers, explicit enums and schema version. Separate app reservation expiry from gateway payment attempt status. Do not publish raw gateway webhook payloads to user-readable documents.

Example event:

```json
{
  "name": "Varanasi Football Cup",
  "organizerUid": "example-organizer-id",
  "sport": "football",
  "format": "single_elimination",
  "status": "registration_open",
  "visibility": "public",
  "venue": "Example sports ground",
  "capacity": 16,
  "confirmedCount": 0,
  "reservedCount": 0,
  "feePaise": 50000,
  "currency": "INR",
  "bracketVersion": 0,
  "schemaVersion": 2
}
```

Registration status: pending/reserved, confirmed, waitlisted (optional), cancelled, expired, refunded. Payment attempt status: creating, created, pending, authorized, captured, failed, refund_pending, refunded, needs_reconciliation. A cancelled/expired reservation can still receive a late payment; never silently lose that payment.

Invariants:
- confirmedCount + reservedCount <= capacity (enforce transactionally).
- A registration has one confirmed team/event association; retries cannot confirm twice.
- A pending reservation has a finite expiry.
- A fee is locked at order creation; later fee changes apply to future orders only.
- No public score document stores private participant contact details.
- A finalized match has a valid outcome; advancing a winner is idempotent.

### 7.2 Migration procedure

**Files:** team_model.dart, player_model.dart, match_model.dart, tournament_model.dart, firebase_service.dart; add scripts/migrate_v2.* with dry-run support.

1. Inspect development data and record counts by collection. Confirm which fields actually exist, not just documentation.
2. For a brand-new production environment with no real data, create fresh v2 schema and seed only fictional demo data.
3. If preserving existing users/data, freeze or coordinate writes, export/backup with authorized access (managed Firestore backups may require billing, so confirm method and cost).
4. Keep a mapping from createdBy to verified ownerUid/organizerUid. Do not invent owner IDs; quarantine ambiguous records.
5. Move tournamentMatches into canonical matches using stable deterministic IDs and old-to-new mapping. Check references and collisions; preserve scores and timestamps.
6. Move growing commentary/stats arrays into subcollections; preserve IDs where possible. Investigate duplicate names rather than conflating players.
7. Separate private player fields and discard unneeded data according to the retention policy.
8. Dry-run migration, print counts and validation reports, then execute in small bounded batches in development.
9. Validate counts, foreign references, sample events and ownership. Keep original dataset until migration and rollback strategy have been approved.
10. Deploy compatible application and rules in a coordinated release. Retire legacy reads/writes only after verification; never rely on a destructive automatic cleanup.

### 7.3 Repair knockout algorithm

**Files:** lib/data/repositories/tournament/tournament_repository.dart, lib/data/models/match/match_model.dart, create_tournament_page.dart, bracket_view_page.dart, tournament_details_page.dart; add pure bracket domain service and unit tests.

- [ ] Generate a deterministic bracket when registration closes, not at draft creation.
- [ ] Validate unique eligible team IDs and number of entrants.
- [ ] Compute bracket size as next power of two. For 8 teams create 7 match nodes: 4 QF, 2 SF, 1 final.
- [ ] For non-power-of-two teams, allocate byes so they advance correctly without imaginary played matches; define skipped/bye nodes consistently.
- [ ] Assign deterministic match IDs using tournament ID, bracket version, round and position.
- [ ] Create future-slot matches even if both team IDs are TBD. Update UI to display TBD.
- [ ] Record nextMatchId and slot for every non-final winning result.
- [ ] Only the organizer or assigned scorer may finalize; validate legal outcome and match version.
- [ ] In transaction, update final result and the next slot once. Same request retries return existing result; conflicting updates fail clearly.
- [ ] Reject draw finalization in knockout unless a legitimate sport-specific tie-break result is recorded; clear stale winner/loser fields if correcting a score.
- [ ] Prevent generating another bracket after matches have started without explicit authorized reset workflow.
- [ ] Limit round-robin entries before generation: n(n-1)/2 matches; chunk operations within Firestore limits. Initially cap team count to a practical number and document it.
- [ ] Disable double elimination option until actual loser routing and grand-final behavior are correct.

Test cases: 2, 3, 5, 8, 16 teams; empty/one team; duplicate team; byes; repeat generation; concurrent finalization; final result; ties; missing next slot; correcting a finalized result. A full 8-team simulation must produce exactly one champion and seven legitimate completed matches.

### 7.4 Repair score and roster updates

**Files:** match_repository.dart, match_details_page.dart, live_match_panel.dart, scheduled_matches_page.dart, match_model.dart, team_repository.dart.

- [ ] Use one collection and typed document references for match get/watch/update/delete.
- [ ] Use narrow field patches instead of replacing entire documents with stale local models.
- [ ] Return not-found/permission/conflict errors rather than silently returning success.
- [ ] Show success toast only after confirmed repository/backend operation.
- [ ] Use score version / transaction to detect conflicting simultaneous updates; validate nonnegative score and allowed status transitions.
- [ ] Split commentary into independent timestamped documents and pagination.
- [ ] Persist stats keyed by actual playerId, not playerName or array index.
- [ ] Atomically create/delete roster entries and increment/decrement playerCount; prevent double increment on retried operation.
- [ ] Prevent deletion of active registered teams and referenced matches; prefer archive/cancel to destructive delete. Implement scoped cleanup separately.

---

## 8. Phase 3 — performance and free-tier capacity (4–7 hours)

### 8.1 Query design

**Files:** lib/data/repositories/team/team_repository.dart, tournament/tournament_repository.dart, match/match_repository.dart, firestore.indexes.json.

- [ ] Fetch published tournaments by date/sport with limit(20), server ordering and startAfterDocument cursor.
- [ ] Fetch organizer-owned records using organizerUid/ownerUid predicates, not broad queries followed by client filters.
- [ ] Use one-shot paginated reads for historical matches, tournaments and rosters.
- [ ] Subscribe only to visible active match document(s), not all scores.
- [ ] Use denormalized team display names in matches; avoid N+1 name lookups on every refresh. Update display copies deliberately when necessary.
- [ ] Store stable query cursors and prevent duplicate load-more requests.
- [ ] Keep Firestore's supported offline cache for read UX. Display stale/offline state; sensitive registration and payments require network verification.
- [ ] Optimize standings: compute on demand for small tournaments or maintain transactionally updated materialized standings if measured reads justify it.
- [ ] Avoid unlimited exports, large batch deletes, unbounded arrays and repeated full collection scans.

Example bounded public query:

```dart
final query = FirebaseFirestore.instance
    .collection('tournaments')
    .where('visibility', isEqualTo: 'public')
    .orderBy('startDate')
    .limit(20);

// Next page: query.startAfterDocument(lastDocument).get()
```

Suggested indexes (create only for implemented queries):

| Collection | Indexed fields |
|---|---|
| tournaments | visibility ASC, startDate ASC |
| tournaments | visibility ASC, sport ASC, startDate ASC |
| tournaments | organizerUid ASC, createdAt DESC |
| teams | ownerUid ASC, createdAt DESC |
| matches | tournamentId ASC, round ASC, position ASC |
| matches | tournamentId ASC, status ASC, scheduledTime ASC |
| matches | organizerUid ASC, scheduledTime DESC |
| registrations | userId ASC, createdAt DESC |
| registrations | tournamentId ASC, status ASC |

### 8.2 BLoC subscription lifecycle

**Files:** lib/main.dart, lib/presentation/blocs/match/match_bloc.dart, tournament/tournament_bloc.dart, team/team_bloc.dart, associated list/detail screens.

- [ ] Move feature BLoCs to routes or well-defined feature containers.
- [ ] Separate MatchListState, MatchDetailState and operation state, or distinct Cubits.
- [ ] Cancel old subscriptions on changing filter, replacing ID, logout or dispose.
- [ ] For long-running load events choose equivalent restartable/cancellable behavior. Be aware restartable applies within the same registered event type; explicitly coordinate competing event types.
- [ ] For writes use sequential processing or a state-dependent disable/retry policy; do not treat client event ordering as database concurrency protection.
- [ ] Fix TournamentMatchesLoadRequested to emit a proper success or error state.
- [ ] Test rapid tab switching, app background/foreground, navigation and reconnects. Record active listener count in debug instrumentation.

### 8.3 Free-tier operating budget

| Component | Planning allowance | Policy |
|---|---|---|
| Firestore | 50,000 reads/day; 20,000 writes/day; 20,000 deletes/day; 1 GiB; 10 GiB outbound/month | Stay on Spark if strict no-billing is required. Verify current quotas. |
| Firebase Auth | Standard email/Google methods under applicable limits | No SMS OTP in MVP |
| Cloudflare Workers Free | 100,000 requests/day, separate execution limits | Reserve backend capacity for payment webhooks; benchmark crypto and REST transaction paths |
| Crashlytics / App Check / FCM | Available no-cost services, subject to usage terms | Validate configuration and consent/disclosures |
| Asset storage | Bundled images/icons | Avoid Cloud Storage on Spark; it requires Blaze now |
| Play Console | US$25 one-time registration | Not a monthly infrastructure cost |
| Razorpay | Standard transaction fees + taxes, merchant-specific terms | Test mode first; fees on real payments |

Planning workload (not measured capacity):

| Scenario | Normal reads | Live updates | Approx. daily reads |
|---|---:|---:|---:|
| Pilot: 30 DAU × 60 reads, 10 viewers × 100 score updates | 1,800 | 1,000 | 2,800 |
| 1,000 registered, 200 DAU × 60, 100 viewers × 100 updates | 12,000 | 10,000 | 22,000 |
| Event spike: 200 DAU × 60, 500 viewers × 100 updates | 12,000 | 50,000 | 62,000 — exceeds quota |

These estimates exclude some index entries, rules reads, initial snapshots, reconnects, registrations, backend reads, retries and bandwidth. Treat 30–35k reads/day and 12–14k writes/day as internal warning targets, not provider limits. Verify actual usage in console and under tests.

Operating policy:
- [ ] Monitor reads/writes, errors, billing tier and Worker requests.
- [ ] Cache public score responses or increase refresh interval when spectator demand would exceed budget. Never cache private or user-specific responses publicly.
- [ ] Do not simply upgrade to Blaze to solve a quota issue without approval. A spending alert is not a guaranteed hard cap.
- [ ] Avoid abuse with authentication/App Check, bound request limits, server-side rate controls and safe data validation. A per-instance in-memory rate limit is not globally reliable.
- [ ] Have a mode to temporarily disable new registrations/paid orders while preserving existing payment reconciliation.
- [ ] At exhaustion, fail gracefully and explain retry later; never report an unconfirmed payment as confirmed.

---

## 9. Phase 4 — discovery and registration (8–12 hours)

### 9.1 Participant UX

**Existing files:** lib/presentation/views/dashboard/user_panel.dart, tournament/tournaments_list_page.dart, tournament/tournament_details_page.dart, app_router.dart.
**New feature files:** registration_model.dart, registration_repository.dart, registration_bloc.dart (events/states), registration_page.dart, my_registrations_page.dart.

Replace the generic admin directory with participant-centered discovery. Existing organizer directory widgets can be retained only if they use safe public records.

- [ ] Public event list with sport/date/status filters, loading/empty/error/offline states.
- [ ] Tournament detail with venue, date, format, capacity, registration deadline, fee and organizer contact/support.
- [ ] Select an owned, eligible team. Validate that the team exists and belongs to caller.
- [ ] Show roster and clear confirmation; disable duplicate taps while operation is processing.
- [ ] Free registration makes one atomic confirmation, updates count, and returns explicit registration ID.
- [ ] Paid registration creates a reservation and proceeds to checkout only when payments are enabled.
- [ ] Show confirmed, pending payment, cancelled and expired states based on server/database truth.
- [ ] User can view own registrations and cancel within event policy.
- [ ] Hide paid buttons or return maintenance status until the authorized merchant arrangement is ready.

### 9.2 Organizer UX

**Existing files:** admin_panel.dart, create_tournament_page.dart, tournament_details_page.dart, tournament_model.dart, tournament_bloc.dart.
**New:** organizer_apply_page.dart, organizer_registrations_page.dart.

- [ ] Application starts in pending; trusted approval grants organizer privileges.
- [ ] Draft event form: name, venue, dates, sport, format, capacity, fee and visibility.
- [ ] Validate details on server as well as UI; no published event with expired/invalid registration window.
- [ ] Draft → published/open → closed → in progress → completed, with explicit cancelled path.
- [ ] Freeze roster and fee changes appropriately when registration closes or orders exist.
- [ ] View registered teams and counts without reading private unrelated user documents.
- [ ] Generate bracket only after registrations are closed and confirmed entries are locked.
- [ ] Archive events rather than destructively deleting paid event records.

### 9.3 Capacity algorithm

Free reservation/confirmation:
1. Authenticate caller and derive UID.
2. Validate tournament status/deadline, team ownership and eligibility.
3. Use deterministic registration key derived from event and team to prevent duplicate registration.
4. Transaction reads tournament, registration and necessary authorization information.
5. If existing compatible confirmed registration, return same record.
6. If capacity exhausted, return structured conflict and do not create confirmation.
7. Otherwise create confirmed record and increment confirmedCount exactly once.
8. Return after commit, not before.

Paid reservation:
1. Same validation.
2. Check available capacity and existing active attempt.
3. Atomically create reservation with reservedUntil and increment reservedCount.
4. Create or reconcile payment order outside database transaction; never call Razorpay inside a retriable Firestore transaction callback.
5. On captured payment, atomically transition eligible reserved registration to confirmed, decrement reservedCount, increment confirmedCount.
6. On expiry, release reservation only if conditions indicate it is safe. Reconcile ambiguous gateway state separately.
7. If a late capture occurs and capacity has been released, do not overbook; flag for manual review/refund under policy.
8. Use bounded scheduled or opportunistic expiry cleanup. Firestore TTL is not a free-tier solution and does not update counters atomically.

**Acceptance:** 20 simultaneous unique requests for an event with 10 remaining places must produce at most 10 valid reservations/confirmations; repeated identical requests must not increase counters twice.

---

## 10. Phase 5 — trusted backend implementation (5–8 hours)

### 10.1 Proposed new directory

```text
backend/
  package.json
  package-lock.json
  tsconfig.json
  wrangler.toml
  .dev.vars.example
  src/
    index.ts
    config.ts
    middleware/
      auth.ts
      authorize.ts
      validate.ts
      rateLimit.ts
      errorHandler.ts
      requestId.ts
    routes/
      organizers.ts
      tournaments.ts
      registrations.ts
      matches.ts
      payments.ts
      webhooks.ts
      account.ts
    services/
      firebase.ts
      firebaseAuth.ts
      registration.ts
      bracket.ts
      razorpay.ts
      payments.ts
      reconciliation.ts
      accountDeletion.ts
    domain/
      models.ts
      paymentState.ts
    utils/
      money.ts
      idempotency.ts
      redaction.ts
  tests/
    auth.test.ts
    registration.test.ts
    payment.test.ts
    webhook.test.ts
  README.md
```

Files above are proposed, not currently verified to exist in the repository.

### 10.2 Backend steps

- [ ] Initialize isolated Node/TypeScript tooling and Cloudflare Worker project; pin dependencies.
- [ ] Add Hono or a minimal router; central request/error handling and typed runtime input validation.
- [ ] Build GET /healthz that returns non-sensitive version/health.
- [ ] Add Firebase JWT validation middleware and authenticated UID derivation. Reject invalid, expired and wrong-project tokens.
- [ ] Resolve role/ownership server-side for each sensitive action. Revalidate critical account/approval status for payment/refunds.
- [ ] Build Firestore REST adapter with trusted credential exchange/caching, transactions and typed serialization. Restrict service account permissions and configure secrets.
- [ ] Set request-size and per-user/per-operation rate limits with retry-after responses. Keep webhook route separately authenticated by signature.
- [ ] Use request IDs and redacted logs; return safe errors without stack traces/internal IDs unless safe.
- [ ] Separate test/live project config. Reject mixed gateway environments.
- [ ] Test on Worker preview and local tooling; validate CPU limits, key refresh behavior and transaction concurrency.
- [ ] Deploy only to development environment until all release gates pass.

### 10.3 Proposed API contract

Base: /v1, HTTPS only. Protected routes require Firebase bearer token; public read routes can remain on Firestore SDK. Payment/registration creation requires Idempotency-Key. API request bodies contain resource references, not trusted user IDs or payment success claims.

| Method | Endpoint | Authorization / behavior |
|---|---|---|
| GET | /healthz | Public minimal status, no secrets |
| POST | /v1/organizers/apply | Authenticated participant; idempotently create application |
| POST | /v1/tournaments | Approved organizer; validated draft |
| PATCH | /v1/tournaments/:id | Owner; permitted state/fields only |
| POST | /v1/tournaments/:id/register | Owner of team; capacity transaction and duplicate prevention |
| GET | /v1/registrations/me | Own records, paginated |
| GET | /v1/registrations/:id | Owner or authorized organizer view |
| POST | /v1/registrations/:id/cancel | Owner/authorized organizer, subject to policy |
| POST | /v1/payments/orders | Registration owner; create/reconcile authorized order |
| POST | /v1/payments/verify | Registration owner; verify signed checkout and provider status |
| GET | /v1/payments/:orderId | Owner; authoritative current status |
| POST | /v1/webhooks/razorpay | Gateway signature, raw body verification, deduplication |
| POST | /v1/payments/:orderId/refund | Approved authorized operator; idempotent refund |
| POST | /v1/tournaments/:id/bracket | Owner; closed registrations; generate versioned bracket |
| PATCH | /v1/matches/:id/score | Authorized scorer; version and valid status |
| POST | /v1/matches/:id/finalize | Authorized scorer; transaction and advancement |
| DELETE | /v1/account | Owner, recent reauthentication; initiate deletion |

Example create registration:

```http
POST /v1/tournaments/tournament_123/register
Authorization: Bearer <firebase-id-token>
Idempotency-Key: <client-generated-uuid>
Content-Type: application/json

{"teamId":"team_123"}
```

Example success (paid event):

```json
{
  "registrationId": "example_registration_id",
  "status": "reserved",
  "feePaise": 50000,
  "currency": "INR",
  "reservedUntil": "2027-01-01T12:15:00Z"
}
```

Representative error envelope:

```json
{
  "error": {
    "code": "EVENT_FULL",
    "message": "No registration slots remain.",
    "retryable": false,
    "requestId": "example_request_id"
  }
}
```

Use HTTP 400 for invalid inputs, 401 for invalid identity, 403 for unauthorized access, 404 for missing resource (and where hiding existence is appropriate), 409 for conflict/duplicate incompatible request/version mismatch, 429 for rate limiting, 5xx for transient server failures. An idempotent replay with the same request returns the saved result; reusing the key with a different payload returns conflict.

---

## 11. Phase 6 — Razorpay (16–27 hours including verification and capacity/refund work)

**Goal:** demonstrate a complete trustworthy payment workflow, not just SDK checkout.

### 11.1 Gate before live transactions

- [ ] Confirm what real service/event is being purchased and who owns it.
- [ ] Confirm merchant eligibility, KYC, bank account, settlement, refund policy, support contact and current pricing.
- [ ] Restrict paid event creation to an approved merchant/authorized organizer relationship.
- [ ] Do not collect payments for unrelated organizers into a personal account and distribute manually.
- [ ] No real-money games, betting or entry-fee-funded prize pool.
- [ ] Use Razorpay for real offline event registration; do not use ordinary gateway checkout for paid digital-only functionality without verifying Play billing policy.
- [ ] Live payment capability is off by default. A public free-events app should not expose test-mode checkout as if it were live.

### 11.2 Flutter integration

**New files:** lib/data/services/api_client.dart, payment_service.dart; lib/data/models/payment_model.dart; lib/data/repositories/payment_repository.dart; lib/presentation/blocs/payment/*; lib/presentation/views/payments/*.

- [ ] Add compatible razorpay_flutter and dio versions; review SDK support and Android build requirements.
- [ ] Dio attaches the current Firebase ID token, handles controlled refresh and timeouts. Do not automatically retry non-idempotent POSTs without a stable operation key.
- [ ] Create/resume a backend order using registration ID.
- [ ] Use returned key ID, order ID, amount in paise and INR. Never include key secret in app.
- [ ] Register success, error and external wallet callbacks; dispose listeners correctly.
- [ ] On success callback, submit provider order/payment IDs and signature to verification endpoint.
- [ ] On failure, app kill or timeout, display pending/failed attempt as appropriate and query backend status on resume.
- [ ] Do not display payment confirmed from client success alone.
- [ ] Show receipt/registration confirmation only after backend confirmed state. Include event, registration reference, amount and status; never store card data.
- [ ] Handle payment retries, already-paid registration, cancellation, no network, service unavailable and delayed webhooks.

### 11.3 Order creation

```http
POST /v1/payments/orders
Authorization: Bearer <firebase-id-token>
Idempotency-Key: <stable-operation-uuid>

{"registrationId":"example_registration_id"}
```

The server:
1. Verifies caller is the registration owner and event is payable.
2. Loads the immutable fee snapshot from trusted registration data.
3. Checks current status, reservation and allowed merchant config.
4. Claims an idempotency operation in durable storage.
5. Creates a provider order using backend credentials, with internal operation reference when supported.
6. Stores order reference and links it to the registration; returns key ID, provider order ID, amount and currency.
7. If the provider request has an uncertain outcome, record needs_reconciliation and inspect existing gateway orders using supported provider mechanisms before retrying. A single database transaction cannot atomically cover an external payment API.
8. Returns same order for repeated compatible requests. Do not assume provider's order creation supports the same idempotency mechanism as unrelated APIs; check documentation.

### 11.4 Signature verification and payment capture

Endpoint receives provider checkout order ID, payment ID and signature. Retrieve the persisted expected order for this caller; do not trust a supplied order or amount.

- [ ] Verify gateway signature using the documented HMAC-SHA256 formula over stored expected order ID + "|" + payment ID, using gateway key secret.
- [ ] Use timing-safe signature verification or Web Crypto verification; reject malformed values.
- [ ] Fetch actual payment/order status using backend Razorpay API credentials.
- [ ] Confirm payment belongs to expected order, amount/currency match and status is captured.
- [ ] If authorized but not yet captured, keep pending and reconcile.
- [ ] Apply confirmation atomically with registration capacity update and payment ID uniqueness.
- [ ] Return canonical status; duplicate callbacks cannot double-confirm.

### 11.5 Webhooks

- [ ] Subscribe to relevant payment/order/refund events in test mode first.
- [ ] Receive raw request body before any JSON normalization.
- [ ] Verify X-Razorpay-Signature against raw bytes with webhook secret (distinct from gateway key secret).
- [ ] Use provider event identifier (e.g. x-razorpay-event-id when supplied) for durable deduplication; verify current header documentation.
- [ ] Verify expected order/payment linkage and amount/currency. Fetch authoritative status for ambiguity.
- [ ] Process event and associated payment/registration updates in a transaction where possible. Mark event processed only when durable state safely recorded.
- [ ] Duplicate valid delivery returns success without duplicate state mutation.
- [ ] Out-of-order older states must not move captured payment backwards to authorized.
- [ ] Invalid signature returns error with no mutation. Transient processing failure returns retryable error where provider retry semantics permit.
- [ ] Keep minimal redacted operational logs and reconciliation status. Do not store or log payment instrument details.
- [ ] Protect webhook capacity; monitor errors and delivery retries; provide operator reconciliation action.

### 11.6 Refunds, expiry and recovery

- [ ] Create explicit refund request state before external call, tied to authorized operator and reason.
- [ ] Check captured amount, prior refunds and applicable refund policy; prevent accidental over-refund.
- [ ] Reconcile uncertain refund result; store provider refund ID.
- [ ] Update registration status and release slot according to event policy, not automatically on every refund event.
- [ ] Handle late captures after reservation expiry: if no capacity remains, flag review/refund; never oversell or ignore money received.
- [ ] Reconcile stuck orders and webhook failures from bounded queries. Implement manual operator runbook before assuming automation is reliable.
- [ ] Provide participant-visible support instructions and status; do not promise refund timings not controlled by you.

Payment test matrix:
| Scenario | Expected result |
|---|---|
| Valid test payment captured | Exactly one confirmation |
| Client tampers amount | Server uses stored fee; invalid mismatch rejected |
| Wrong order/payment combination | Rejected, no registration change |
| Invalid signature or tampered raw body | Rejected |
| Duplicate checkout callback | Same canonical status; no double count |
| Duplicate webhook | Same canonical status; event deduplicated |
| Captured then older authorized | Remains captured |
| Network timeout during order creation | Reconcile uncertain result before any new order |
| App killed during checkout | Resume from authoritative backend status |
| Reservation expires before late capture | Review/refund or authorized confirmation only if capacity allows |
| Concurrent users compete for same slot | At most capacity reservations/confirmations |
| Refund request retried | No duplicate refund |
| Payment secrets scanned in AAB/repo | Absent |

### 11.7 Fees example

Standard domestic gateway fee around 2% plus applicable GST, subject to merchant terms. At ₹500 × 100 successful registrations = ₹50,000 collected; illustrative 2% fee ₹1,000 + 18% GST on fee ₹180 = ₹1,180; ₹48,820 remaining before other expenses. Check live approved pricing. This is event collection, not profit. Fixed infrastructure ₹0 does not mean free payment processing.

---

## 12. Phase 7 — production configuration and Play Store (7–11 hours)

### 12.1 Flutter and Android release

**Files:** pubspec.yaml, android/app/build.gradle.kts, android/app/src/main/AndroidManifest.xml, Android Kotlin package path if namespace changes, Firebase configuration files, .gitignore.

- [ ] Check compatible Flutter stable, Android Gradle Plugin, Kotlin, JDK and dependencies. Do not upgrade every dependency at once.
- [ ] Add only required packages: firebase_app_check, firebase_crashlytics, firebase_analytics (if used), dio and razorpay_flutter; add bloc_concurrency or equivalent where required.
- [ ] Choose stable applicationId and register matching Android app in production Firebase.
- [ ] Configure upload signing via local key.properties/secret CI variables; replace release debug signing.
- [ ] Generate upload key securely and back it up. Never commit keystore/password.
- [ ] Verify app label, launcher icon, adaptive icon, version number and monotonically increasing versionCode.
- [ ] Verify merged release manifest: INTERNET permission and only necessary platform permissions. No unnecessary location, contacts or storage.
- [ ] Confirm current target API and native SDK compatibility (including applicable page-size requirements) in Play Console before upload.
- [ ] Run release tests on physical Android devices, including lower-memory device and recent Android version.
- [ ] Test production Firebase package fingerprints and app integrity config. Do not use debug App Check provider in production.

Build commands after configuration:

```bash
flutter pub get
dart format --set-exit-if-changed lib test
flutter analyze
flutter test
flutter build appbundle --release
```

Inspect generated AAB via Play Console/bundletool, confirm correct package, version, target SDK and release signature, test installing a release build via internal testing.

### 12.2 Privacy, account deletion and user safety

- [ ] Audit every field, SDK and external transmission; remove unnecessary contact/physical attributes.
- [ ] Write accurate privacy policy: identity/contact data, team/event info, payment provider data, analytics if present, retention, support and deletion rights.
- [ ] Publish privacy policy and external deletion-request page via free static hosting with HTTPS.
- [ ] In-app settings includes Delete account. Reauthenticate before destructive or sensitive request.
- [ ] Deletion service disables or removes account access, handles associated data and ownership of active events, removes private profile/roster/contact records as appropriate and anonymizes retained records when legitimate.
- [ ] Document retention exceptions for payment/accounting records and do not claim immediate total deletion if records must legally be retained.
- [ ] Implement retryable deletion workflow and confirmation; clearly explain impact before final request.
- [ ] Provide user report/support mechanism for inappropriate event listings if public user-generated content is allowed; moderate or restrict public organizer publishing accordingly.
- [ ] Address age eligibility and privacy for minors; restrict initial paid organizer usage to eligible users and verify applicable policies.

### 12.3 Play Console checklist

- [ ] Register developer account; complete identity, contact and applicable device verification requirements.
- [ ] Pay one-time $25 fee (not included in recurring infrastructure cost).
- [ ] Create app listing with unique package and correct category.
- [ ] App description accurately lists supported features; no misleading payment, download or scale claims.
- [ ] Prepare original icon, feature graphic and screenshots of actual release candidate.
- [ ] Complete Data safety, content rating, target audience, ads and permissions declarations as applicable.
- [ ] Provide reviewer access instructions/test account when necessary, without privileged production credentials.
- [ ] Add privacy and external deletion links.
- [ ] Upload signed AAB to internal testing, review pre-launch report and resolve issues.
- [ ] Recruit 15–20 real testers to provide buffer for applicable minimum. For new personal accounts subject to testing policy, maintain at least 12 continuously opted-in testers for the required 14 days.
- [ ] Track feedback; fix crashes and severe usability issues. Keep testers engaged rather than using artificial accounts.
- [ ] Apply for production access when eligible and respond accurately to testing questions.
- [ ] Publish only after approval and go/no-go checklist. Google review and merchant onboarding duration are outside your control.

---

## 13. Test plan (8–15 hours)

Start automated tests early, not at the end.

| Layer | Tests | Pass criteria |
|---|---|---|
| Pure Dart domain | bracket generation, winner advancement rules, enum parsing, money display, fee validation | Known inputs produce documented results |
| Flutter widgets | login errors, registration CTA, pending/success/fail/expired states, empty/loading/error lists | No premature success or broken state |
| Flutter integration | auth flow, create team, select event, register, watch scores, logout/relogin | Complete free event journey on release build |
| Firestore emulator | signed-out write, own/other profile, changing role, other organizer mutation, private roster access, direct payment update | Every unauthorized attempt denied; legitimate flows work |
| Backend unit | token checks, input validation, ownership, idempotency, HMAC, payment state transition | Deterministic and repeatable |
| Backend integration | transaction conflicts, capacity, already-paid, gateway timeout, webhook duplicate, out-of-order event | Correct database state after each scenario |
| Android release | cold start, background/foreground, network switch, low-memory test, review login, API level | No release-blocking crash or navigation defect |
| Operational smoke | staging deploy, secret isolation, error redaction, rollback steps, quota monitoring | No test/live crossover or exposed secrets |

Rules test fixtures should include participant A, participant B, approved organizer A and organizer B, one published and one draft event, public/private records and a payment for A. Assert both allow and deny cases. Test privilege escalation via direct client API, not only through Flutter buttons.

### Load test plan

Do not run aggressive tests against live Firebase or payment endpoints. Use local emulators and provider test mode, and stage limited authorized traffic only after accounting for quotas.

1. Generate synthetic dataset: 1,000 users, representative teams/events, 100–200 match records and realistic registration distribution. Do not use actual personal data.
2. Define workloads rather than equating 1,000 accounts with concurrent users: paginated discovery, single-match watcher, registration bursts, retries, webhook replay.
3. Simulate 20–50 concurrent registration attempts against a limited-capacity event; test invariants and conflicting requests.
4. Simulate 100 spectators watching a score document in staging/emulator; verify listener disposal and operation accounting. Extrapolate free-tier usage cautiously.
5. Record p50/p95 duration, success/error rates, throughput, billed or estimated reads/writes, active subscriptions and app memory.
6. Test cold path and warm path for Worker token verification; verify CPU execution limits and no 1102 errors under realistic usage.
7. Test offline/reconnect and Dart UI performance with realistic history size.
8. Capture test environment, commit SHA, script, workload, date, sample size and actual results in docs/LOAD_TEST_RESULTS.md.

Suggested engineering targets (not achieved metrics): zero unauthorized writes in security tests; zero oversold slots or duplicate confirmations; no release-blocking crash; 100% expected results for deterministic bracket tests. Choose latency targets after baseline and document them rather than fabricating results.

---

## 14. File-level implementation checklist

Existing paths are from the source audit; new paths are proposals. Confirm current branch before edits.

| Priority | File or group (relative to repo root) | Change |
|---|---|---|
| P0 | firestore.rules | Strict ownership/field validation and default deny |
| P0 | FIREBASE_SETUP.md | Safe setup guide; no open rules/demo privileged signup |
| P0 | lib/data/repositories/auth/auth_repository.dart | Default role, safe auth session, profile recovery |
| P0 | lib/data/services/firebase/local_storage_service.dart | Remove password methods and migrate stored credentials |
| P0 | lib/core/constants/app_constants.dart | Remove password key usage, role and status consistency |
| P0 | lib/data/models/auth/user_model.dart | Verified role/account status; avoid public PII |
| P0 | lib/presentation/views/auth/sign_up_page.dart | Remove self-selected admin |
| P0 | lib/presentation/views/auth/login_page.dart | Session-safe remember-me |
| P0 | lib/presentation/blocs/auth/auth_bloc.dart | Authentic account state, logout flow |
| P0 | lib/core/routing/app_router.dart | Auth-aware route guards |
| P0 | lib/data/repositories/tournament/tournament_repository.dart | Deterministic bracket, no broken double-elimination |
| P1 | lib/data/models/match/match_model.dart | Nullable future teams, stable IDs, version, no growing arrays |
| P1 | lib/data/models/tournament/tournament_model.dart | Ownership, visibility, capacity, fee, deadline, version |
| P1 | lib/data/models/team/team_model.dart | Explicit owner and consistent timestamps |
| P1 | lib/data/models/team/player_model.dart | Minimal public data, private fields separated |
| P1 | lib/data/repositories/team/team_repository.dart | Bounded queries, ownership, atomic roster count |
| P1 | lib/data/repositories/match/match_repository.dart | Canonical matches, narrow patches, correct stream/delete |
| P1 | lib/data/services/firebase/firebase_service.dart | Revised references |
| P1 | lib/presentation/blocs/match/match_bloc.dart | Separate list/detail state, cancel listeners |
| P1 | lib/presentation/blocs/tournament/tournament_bloc.dart | Emit loaded data; subscribe with lifecycle |
| P1 | lib/presentation/blocs/team/team_bloc.dart | Filter changes and bounded listeners |
| P1 | lib/presentation/views/dashboard/user_panel.dart | Published event discovery |
| P1 | lib/presentation/views/dashboard/admin_panel.dart | Approved organizer event controls |
| P1 | lib/presentation/views/tournament/create_tournament_page.dart | Draft event and registration settings |
| P1 | lib/presentation/views/tournament/tournaments_list_page.dart | Pagination and filters |
| P1 | lib/presentation/views/tournament/tournament_details_page.dart | Registration and lifecycle controls |
| P1 | lib/presentation/views/tournament/bracket_view_page.dart | Correct future rounds and byes |
| P1 | lib/presentation/views/match/match_details_page.dart | Preserve data, authorized result updates and confirmed UX |
| P1 | lib/presentation/views/match/scheduled_matches_page.dart | Proper query/lifecycle and confirmed operation results |
| P1 | lib/presentation/views/match/live_match_panel.dart | Separate commentary/stats, scorer UI authorization |
| P1 | firestore.indexes.json, firebase.json | Scoped index/rule/emulator config |
| P1 | lib/main.dart, pubspec.yaml, pubspec.lock | DI, monitoring, package changes |
| P1 | android/app/build.gradle.kts, AndroidManifest.xml | Production identity, release signing, manifest |
| P2 | backend/ (new) | Trusted Firestore/API/payment implementation |
| P2 | lib/data/services/api_client.dart, payment_service.dart (new) | Authenticated HTTPS/checkout |
| P2 | lib/data/models/registration_model.dart, payment_model.dart (new) | Typed lifecycle models |
| P2 | lib/data/repositories/registration_repository.dart, payment_repository.dart (new) | Registration and payments |
| P2 | lib/presentation/blocs/registration/, payment/ (new) | UI state machines |
| P1/P2 | lib/presentation/views/registration/, payments/, settings/ (new) | Registration, payment history, account deletion |
| P1 | test/, integration_test/, backend/tests/ (new) | Test coverage |
| P1 | scripts/migrate_v2.*; docs/ (new) | Migration, architecture, ops, load report |
| P1 | .github/workflows/ci.yml (new or update existing) | Enforce Flutter and backend checks |

Free registration/UI and trusted capacity backend are P1 even if Razorpay is delayed. Implement only payment-specific portions as P2.

---

## 15. Day-by-day execution plan

**Schedule revision** — The original sequence and estimates below are historical. The [revised work sequence](docs/DAY_3_FOUR_SPORTS.md#delivery-sequence) includes four sports in Release A and supersedes the earlier hour totals and launch forecast. Re-estimate after measuring the four sport workflows in emulators.

Assumption: 6 focused hours/day, AI tools used for scaffolding and review, solo developer, existing code reusable. These are engineering estimates, not commitments.

| Day | Focus | Concrete end-of-day deliverable |
|---|---|---|
| 1 | Baseline, Firebase security | Recorded baseline, development environment, live-rule risk review, rules test skeleton |
| 2 | Auth roles/password | Participant-only signup, old credential removal, auth guards and negative tests |
| 3 | Schema + rules | v2 schema, ownership, privacy boundaries and emulator rules passing |
| 4 | Bracket domain | Pure knockout generation tested for 2/3/5/8/16 teams |
| 5 | Match finalization | Canonical matches, score version, atomic advancement, duplicate protection |
| 6 | Migration + roster | Dry-run migration, stable player IDs, count consistency and commentary separation |
| 7 | Performance + Worker foundation | Paginated queries, indexes, scoped subscriptions; authenticated Worker proof of concept |
| 8 | Tournament discovery + capacity API | Participant list/details, organizer draft/publish workflow and trusted transaction adapter |
| 9 | Free registration | Trusted capacity and duplicate protection, registration history; end-to-end free pilot |
| 10 | Worker hardening | Finalize authenticated API, Firestore REST authorization, rate limits and measured Worker feasibility |
| 11 | Order creation | Razorpay test-mode backend orders, stable idempotency operations |
| 12 | Flutter checkout | Pending/success/failure UI, verification endpoint, no premature confirmation |
| 13 | Webhooks | Signature validation, duplicate/out-of-order handling, reconciliation |
| 14 | Refund and expiry | Tested reservation expiry, late capture and refund paths |
| 15 | Release config + privacy | Stable package, signing, account deletion, policy pages |
| 16 | Integration/security/load | Rules, regression, concurrent capacity and payment tests passing |
| 17 | Release candidate | Signed AAB, screenshots/listing, reviewer access and pilot feedback |
| 18–31 | Closed test if applicable | 12+ continuously opted-in testers, feedback, actual use, bug fixes |
| 32+ | Production access | Apply when eligible, review, staged rollout and support |

**Dependency warning:** Trusted capacity API work must be implemented before day 9 free registration. Start the Worker feasibility spike during baseline setup if possible; day 7–8 complete the foundation and day 10 hardens it. If the spike fails, re-estimate before continuing. Move tasks as needed to preserve the security and capacity gates.

### Hour budget

| Task | Low | High |
|---|---:|---:|
| Security rules, roles, auth | 6 | 10 |
| Bracket and match fixes | 8 | 14 |
| Schema migration | 4 | 6 |
| Pagination and subscriptions | 4 | 7 |
| Discovery and registration | 8 | 12 |
| Backend foundation | 5 | 8 |
| Checkout/order creation | 4 | 7 |
| Verification/webhooks/reconciliation | 7 | 12 |
| Capacity and refund handling | 5 | 8 |
| Release configuration + deletion | 4 | 6 |
| Store assets and policy pages | 3 | 5 |
| Testing | 8 | 15 |
| **Total** | **66** | **110** |

At 6 hours/day: about 11–19 focused development days, with contingency for unexpected integration issues. Free-events-only release is roughly 40–65 hours if the scope is trimmed. A new personal Play Console account may require 14 days of continuous closed testing plus production access/review. Some test and polish work can overlap with the testing window.

**Practical target:** roughly 4–7 weeks from start for the paid-capable public app if account, merchant and review gates are satisfied. Do not wait for merchant approval to publish a secure free-events release. Live payments may take longer.

---

## 16. CI/CD, monitoring and operational runbook

### CI

- [ ] Pull request/branch check: Dart formatting, flutter analyze, Flutter tests.
- [ ] Backend check: npm ci, TypeScript type check, lint, unit tests.
- [ ] Emulator rules and integration tests with non-production config.
- [ ] Secret scan and dependency advisory checks.
- [ ] Build AAB from protected release branch; ensure build/version reproducibility.
- [ ] Production deploy is a deliberate gated action with a documented commit/version.

### Monitoring

Dashboard/weekly notes should capture daily reads/writes/deletes, storage, outgoing traffic, Worker request/error/CPU counters, crash-free usage (if available), payment discrepancies, active reservations, outstanding refunds and support incidents. Monitor quota approaching warning thresholds. Do not log full email, phone, tokens, secret, card, bank or webhook payload details.

### Incident actions

| Incident | Immediate response |
|---|---|
| Unauthorized access or evidence of rules exposure | Restrict affected access, preserve evidence, inspect authorized logs, rotate actual leaked credentials, investigate scope and required notification |
| Firestore quota near/exceeded | Disable nonessential reads/new event activity, increase cache interval, investigate abusive requests; preserve payment reconciliation |
| Razorpay order timeout | Mark uncertain; reconcile provider records before retrying |
| Webhook processing outage | Disable new paid orders if needed, monitor provider retries, reconcile captured payments, repair and replay safely |
| Oversold capacity or duplicate registration | Stop affected registration flow; reconcile records and support impacted users; do not silently remove confirmed payments |
| Crash after release | Diagnose using release logs, fix and publish higher versionCode; limit/halt rollout where supported |
| Secrets leaked | Rotate affected keys, invalidate access as appropriate, remove secret from history only via coordinated procedure, assess use |
| Account deletion failure | Queue retry/handle manually, notify user accurately, avoid deleting payment records contrary to required retention |

Rollback strategy: keep backward-compatible reads during migration; version schema and API; do not redeploy previous permissive security rules; use feature flags/disable paid checkout to mitigate; maintain a protected previous release artifact and a higher-version hotfix path. Record any data migrations and how to recover.

---

## 17. Go/no-go checklist

### Release A: free events

- [ ] Football, cricket, basketball and volleyball each pass the [sport acceptance matrix](docs/DAY_3_FOUR_SPORTS.md#release-a-acceptance-matrix), including their own player forms, scoring, corrections, results and statistics.
- [ ] Cross-sport registration, mismatched data writes and stale UI after sport switching are covered by automated tests.

- [ ] Security suite passes; no open rules, no self-elevated roles, no stored password.
- [ ] Existing data ownership/migration verified; staging and production separate.
- [ ] Participant can register a team and organizer can run full tournament.
- [ ] Brackets and live scores reliable, capacity invariant passes concurrency test.
- [ ] Listing matches actual supported functionality.
- [ ] Account deletion and privacy policy usable.
- [ ] Signed release AAB works against production config; no debug/test credentials.
- [ ] Testers/review requirements complete, no known P0/P1 release defects.
- [ ] Monitoring and support owner available.
- [ ] Paid feature is disabled or absent.

### Release B: paid events

All Release A items plus:
- [ ] Approved merchant relationship, event permissions, live gateway credentials and current policy checked.
- [ ] Test payment, invalid signature, amount mismatch, duplicate requests, late capture, webhook retry and refund tests pass.
- [ ] Captured payment is only path to paid confirmation.
- [ ] Reservation and payment counters reconcile; no orphaned confirmed payment.
- [ ] Operational refund/reconciliation and participant support flow documented.
- [ ] Limited authorized real event pilot verified before broader paid rollout.

---

## 18. Portfolio and adoption

- Recruit one actual local organizer or college sports group. Start with one event, 4–16 teams and a limited spectator cohort.
- Use your existing sports and college network to arrange feedback without assuming institutional endorsement.
- Collect opt-in test feedback and prioritize friction in registration/score flows.
- Keep screenshots, changelog, architecture diagram, ADRs, test evidence, load results and a concise demo video.
- Update README with actual app link, architecture, local setup using dummy credentials, feature list, tests and security model. Remove stale claims and incomplete features.
- Add measured metrics only when substantiated: registered users, completed tournaments, successful payments, p95 latency, observed read reduction and test workload.
- Do not claim 1,000 simultaneous users, production transaction volume or a latency improvement without evidence.

Potential resume entry after implementation and verified launch:

**ArenaFlow | Flutter, BLoC, Firebase, TypeScript, Razorpay**

- Independently built and published a sports event platform featuring event discovery, team registration, automated tournament brackets and live scoring.
- Implemented secure server-side payment order creation, signature verification, idempotent webhook processing and reconciliation for offline event registration.
- Improved Firestore efficiency with cursor pagination, selective real-time subscriptions and transactional updates; validated ownership and capacity with automated tests.

Replace these with actual quantitative evidence when available. The payment bullet belongs on the resume only after the corresponding implementation exists; distinguish test integration from live transactions.

---

## 19. Daily developer log template

Copy into docs/DAILY_LOG.md as you execute.

```markdown
### Date / sprint day
- Planned tasks:
- Completed tasks:
- Commit SHA(s):
- Changed files:
- Tests run and results:
- Screenshots or recording:
- Firebase/Worker operation counts:
- Known regressions:
- Blockers:
- Next smallest task:
- Release gate affected:
```

## 20. References and limitations

Repository audit source: https://github.com/rudrapratap19/ArenaFlow-main (main branch, audited 21 December 2026). The file links in Section 3 refer to the observed baseline; line numbers may move in later commits.

Official documentation to consult before implementing or submitting:
- Firebase plans: https://firebase.google.com/docs/projects/billing/firebase-pricing-plans
- Firestore quotas: https://firebase.google.com/docs/firestore/quotas
- Firestore billing: https://firebase.google.com/docs/firestore/pricing
- Firestore query authorization: https://firebase.google.com/docs/firestore/security/rules-query
- Firestore REST API and IAM: https://firebase.google.com/docs/firestore/use-rest-api
- Firebase emulator: https://firebase.google.com/docs/emulator-suite
- Cloud Storage billing requirements: https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024
- Cloudflare Workers limits: https://developers.cloudflare.com/workers/platform/limits/
- Razorpay Flutter documentation: https://razorpay.com/docs/payments/payment-gateway/flutter-integration/
- Razorpay documentation: https://razorpay.com/docs/
- Razorpay pricing: https://razorpay.com/pricing/
- Play Console registration: https://support.google.com/googleplay/android-developer/answer/6112435
- Personal account testing: https://support.google.com/googleplay/android-developer/answer/14151465
- Play payments policy: https://support.google.com/googleplay/android-developer/answer/9858738
- Play target API policy: https://support.google.com/googleplay/android-developer/answer/16561298
- Play account deletion: https://support.google.com/googleplay/android-developer/answer/13327111

This plan derives from the prior static code audit, not a successful build, production Firebase inspection, payment deployment or measured load test. Official limits and policy requirements may change; verify against provider dashboards/documentation at the time of release. No code or remote repository was modified while producing this document. New folder names, architecture, capacity thresholds, rollout order and estimates are proposed decisions, not existing functionality.

**Start with SEC-01, SEC-02 and SEC-03. Nothing involving real users or real money should precede fixing those issues.**
