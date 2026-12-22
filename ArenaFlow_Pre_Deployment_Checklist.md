# ArenaFlow — Complete Pre-Deployment & Play Store Release Checklist

**Owner:** Rudra Pratap Singh  
**Repository:** https://github.com/rudrapratap19/ArenaFlow-main  
**Companion:** [ArenaFlow_Production_Launch_Plan.md](https://chatgpt.com/library?file_id=libfile_6aca9b1f4cf08191ab08bd56f1c373b0&account_id=personal)  
**Baseline:** 21 December 2026 source audit  
**Purpose:** Verify actual release-candidate behavior, not merely whether code has been written.  
**Status:** All items intentionally unchecked. No test, build, Firebase deployment, payment or Play Console action has been performed for this checklist.

## 0. Release control

### Release details (fill in before testing)
| Field | Value |
|---|---|
| Release candidate / versionName | |
| versionCode | |
| Git branch / exact commit SHA | |
| Android applicationId | |
| Flutter / Dart / JDK versions | |
| Android target / compile SDK | |
| Firebase project / rules revision | |
| Firestore schema / index revision | |
| Worker URL / deployed revision | |
| Payment environment | Disabled / Test / Live (select one) |
| Play track | Internal / Closed / Production |
| Test dates and devices | |
| Test evidence location | |
| Release owner | Rudra Pratap Singh |
| Final decision | NOT APPROVED |

### How to use this checklist

- **[GATE]** Release blocker. No launch while an applicable gate is unchecked, failed or unverified.
- **[REQ]** Required for the functionality included in the candidate. Resolve failure or remove the feature safely before release.
- **[COND]** Conditional: required if that feature, SDK, region, account type or policy applies. Record why an item is N/A; do not just tick it.
- **[POST]** Launch-day or post-release verification, to be completed at the indicated time.

Release A = secure free tournament app. Release B = Release A plus authorized paid offline event registrations. Section 12 applies fully to Release B; the payment-disable tests apply to Release A.

Tick an item only after verifying it on the candidate commit/build. Record evidence (test name, log, screenshot, device, console confirmation or reproducible command), not secrets/customer data. Retest impacted gates if code, rules, indexes, API, secrets or configuration changes.

**Never publish with known open data access, privilege escalation, registration inconsistency, broken core tournament flows, or unverified live payments.**

---

## 1. Repository, scope and baseline

- [ ] **REL-001 [GATE]** Release scope is frozen and documented as A or B; unsupported sports/format/features are hidden, not broken placeholders.
- [ ] **REL-002 [REQ]** Release candidate is on a reviewed branch, not an unreviewed working tree.
- [ ] **REL-003 [REQ]** Exact commit SHA and source/config versions have been recorded.
- [ ] **REL-004 [REQ]** Git status is clean; no accidental local changes, merge markers, duplicate files or temporary debug code.
- [ ] **REL-005 [GATE]** Source audit findings SEC-01 through SEC-06, BUG-01 through BUG-07 and PERF-01 through PERF-05 in the launch plan have been resolved or documented as inapplicable.
- [ ] **REL-006 [REQ]** README reflects real features, setup, supported sports/format, test commands and known limitations.
- [ ] **REL-007 [REQ]** Test accounts, fixtures, random fake events, sample data and debug pages cannot leak into public production.
- [ ] **REL-008 [GATE]** All code, icons, images, fonts, screenshots and text used in production have valid distribution rights.
- [ ] **REL-009 [REQ]** Third-party notices/licenses included where required.
- [ ] **REL-010 [REQ]** No claims of 1,000 concurrent users, performance improvement, payment volume or downloads without evidence.

## 2. Environment and secrets

- [ ] **ENV-001 [GATE]** Development/test and production Firebase projects and data are isolated.
- [ ] **ENV-002 [GATE]** Production build points to the intended Firebase project and HTTPS production API.
- [ ] **ENV-003 [GATE]** Test and live Razorpay keys, webhook endpoints and merchant configurations are separate.
- [ ] **ENV-004 [GATE]** No payment secret, webhook secret, service-account private key, signing password, privileged token or private credential in source, APK/AAB, Git history, CI output or logs.
- [ ] **ENV-005 [GATE]** True exposed credentials have been rotated and access assessed; removing a key from the latest commit alone is insufficient.
- [ ] **ENV-006 [REQ]** Firebase client config is matched to the correct package and project; required API restrictions and app attestation configured.
- [ ] **ENV-007 [REQ]** Secret names and required environment variables are documented using placeholders.
- [ ] **ENV-008 [GATE]** Worker privileged credentials are held in secret storage and use the minimum required IAM permissions.
- [ ] **ENV-009 [REQ]** Release config refuses unsafe test/live combinations and missing required values.
- [ ] **ENV-010 [REQ]** Firebase emulator and test gateway are used for destructive/concurrent testing; no uncontrolled load test against production.
- [ ] **ENV-011 [REQ]** Release logs do not expose tokens, passwords, PII, payment signatures or raw gateway payloads.
- [ ] **ENV-012 [GATE]** No production debug App Check token, debug administrator bypass or mock authentication path.
- [ ] **ENV-013 [REQ]** Authorized operator accounts have strong authentication and restricted console access.

## 3. Authentication and user accounts

Audit locations: `auth_repository.dart`, `local_storage_service.dart`, `sign_up_page.dart`, `login_page.dart`, `auth_bloc.dart`, `app_router.dart`.

- [ ] **AUTH-001 [GATE]** New accounts always receive participant role; signup cannot self-assign administrator or organizer.
- [ ] **AUTH-002 [GATE]** Trusted organizer approval is required; old self-selected admin records have been reviewed.
- [ ] **AUTH-003 [GATE]** Raw passwords are never stored in SharedPreferences, logs, cache, database or network diagnostics.
- [ ] **AUTH-004 [GATE]** Upgrade removes legacy stored password and untrusted cached role values.
- [ ] **AUTH-005 [REQ]** Signup succeeds with valid unique credentials and valid profile.
- [ ] **AUTH-006 [REQ]** Duplicate email, malformed email, weak password, empty input, whitespace, excessively long input and failed network have clear errors.
- [ ] **AUTH-007 [REQ]** Failed profile creation after successful Auth account creation has an idempotent recovery path.
- [ ] **AUTH-008 [REQ]** Sign in succeeds and opens correct experience for participant and verified organizer.
- [ ] **AUTH-009 [REQ]** Wrong password, invalid account, disabled account and too-many-attempts states are handled without revealing unnecessary account information.
- [ ] **AUTH-010 [COND]** Email verification works and is enforced server-side where required for approval/payment.
- [ ] **AUTH-011 [REQ]** Password reset email and recovery tested end-to-end, including invalid/expired reset links.
- [ ] **AUTH-012 [REQ]** Remember-me behavior uses Firebase Auth session persistence, not saved password.
- [ ] **AUTH-013 [REQ]** App restart restores legitimate session; signed-out user sees login/allowed public screens.
- [ ] **AUTH-014 [GATE]** Logout clears authenticated screens, listeners, user-specific cached state and sensitive UI.
- [ ] **AUTH-015 [GATE]** Switching accounts does not reveal the previous account's registrations or private team data.
- [ ] **AUTH-016 [GATE]** Expired/invalid/revoked or wrong-project tokens fail sensitive backend operations according to the chosen revocation strategy.
- [ ] **AUTH-017 [GATE]** Organizer approval removal takes effect at privileged mutation endpoints, including with an old cached role.
- [ ] **AUTH-018 [GATE]** Direct route/deep-link navigation cannot bypass access control.
- [ ] **AUTH-019 [REQ]** Network loss and token refresh failure do not cause infinite navigation loops.
- [ ] **AUTH-020 [COND]** Google Sign-In, if included, works on release-signed device with correct SHA/OAuth configuration.
- [ ] **AUTH-021 [GATE]** Account deletion is available in-app and through the required external request mechanism; verified end-to-end (Section 16).

## 4. Firestore security and authorization

Audit location: `firestore.rules`. The previous source contained a recursive time-limited open rule; verify actual **deployed** rules, not only repository content.

- [ ] **SEC-001 [GATE]** Deployed production rules deny anonymous/unauthorized mutations and have no broad permissive development match.
- [ ] **SEC-002 [GATE]** No date-based blanket allow rule or insecure temporary rules remain.
- [ ] **SEC-003 [GATE]** Unknown or unhandled collections/subcollections default to deny.
- [ ] **SEC-004 [GATE]** Users can read only authorized private documents.
- [ ] **SEC-005 [GATE]** Profile creation validates UID, default role, allowed keys, types and bounded lengths.
- [ ] **SEC-006 [GATE]** User profile updates cannot alter role, owner, approval, account state, payment data or other privileged fields.
- [ ] **SEC-007 [GATE]** Organizer A cannot create, modify, delete, cancel or score Organizer B's private events.
- [ ] **SEC-008 [GATE]** Participant A cannot update/delete Participant B's team, players or registrations.
- [ ] **SEC-009 [GATE]** Public event reads include only published documents with intentionally public fields.
- [ ] **SEC-010 [GATE]** Draft/private/cancelled event visibility follows declared policy; no private data returned by guessed document ID.
- [ ] **SEC-011 [GATE]** Private user and player contact data are separated from public documents.
- [ ] **SEC-012 [GATE]** User dashboard no longer retrieves full private administrator profiles for discovery.
- [ ] **SEC-013 [GATE]** Team/roster access is constrained by ownership and explicitly authorized organizer membership.
- [ ] **SEC-014 [GATE]** Unauthorized spectators cannot update scores, match status, winner, commentary or stats.
- [ ] **SEC-015 [GATE]** Registration and capacity counters cannot be arbitrarily written by mobile clients.
- [ ] **SEC-016 [GATE]** Client cannot set confirmed/paid/refunded state or write another user's payment document.
- [ ] **SEC-017 [GATE]** Payment operations, webhook event IDs, audit logs and operator-only records are not publicly readable/writable.
- [ ] **SEC-018 [GATE]** Ownership fields cannot be transferred through a generic update.
- [ ] **SEC-019 [REQ]** Query predicates match rules and expected ownership/public criteria; rules are not used as a substitute for filters.
- [ ] **SEC-020 [REQ]** Appropriate list limits, validation of enum/range/field boundaries and server timestamps are enforced.
- [ ] **SEC-021 [GATE]** Firebase Emulator rules tests include positive and negative cases for signed-out, Participant A/B, Organizer A/B, scorer and trusted backend.
- [ ] **SEC-022 [GATE]** Attempted cross-tenant access tested directly against authorized emulator/test API, not just via hidden UI buttons.
- [ ] **SEC-023 [GATE]** Tested rules version matches the deployed production version.
- [ ] **SEC-024 [COND]** App Check configured with Play Integrity, tested on release build and enforced only after verifying legitimate traffic.
- [ ] **SEC-025 [GATE]** Backend independently enforces ownership because service-account IAM requests bypass Firestore rules.
- [ ] **SEC-026 [REQ]** Updated FIREBASE_SETUP.md does not recommend unsafe rules or privileged demo signup.
- [ ] **SEC-027 [GATE]** If prior open rules were deployed, access exposure has been assessed and addressed before onboarding real users.

## 5. Database model, data integrity and migration

- [ ] **DATA-001 [REQ]** Firestore schemas and status enums documented with clear field ownership and schemaVersion.
- [ ] **DATA-002 [GATE]** Canonical matches collection resolves previous regular/tournament match stream and deletion mismatch.
- [ ] **DATA-003 [REQ]** All old match references map to correct canonical IDs.
- [ ] **DATA-004 [GATE]** Real data migration has dry-run, authorized backup/recovery approach, validated counts and conflict handling.
- [ ] **DATA-005 [GATE]** Migration preserves legitimate owners; ambiguous records are quarantined rather than assigned arbitrarily.
- [ ] **DATA-006 [REQ]** Legacy document parsing handles null, missing, unknown or older fields without crashing.
- [ ] **DATA-007 [REQ]** Timestamp fields serialize consistently; authoritative times use server timestamps.
- [ ] **DATA-008 [GATE]** Fee is an integer in paise; amount and currency are validated server-side.
- [ ] **DATA-009 [GATE]** Roster count equals valid roster entries under retries and concurrent add/delete.
- [ ] **DATA-010 [GATE]** Registration counts cannot become negative or exceed event capacity.
- [ ] **DATA-011 [REQ]** Duplicate participant/team/member/match identifiers rejected where required.
- [ ] **DATA-012 [REQ]** References to deleted/missing teams/players/events handled explicitly.
- [ ] **DATA-013 [GATE]** Destructive deletion cannot erase active registrations, paid transactions or ongoing tournament data.
- [ ] **DATA-014 [REQ]** Archive/cancel flows preserve necessary history while preventing new registration.
- [ ] **DATA-015 [REQ]** Commentary and stats use stable document IDs and bounded subcollections instead of growing arrays.
- [ ] **DATA-016 [REQ]** Composite indexes deployed for every production query; no FAILED_PRECONDITION missing-index errors.
- [ ] **DATA-017 [GATE]** Production migration and rules/app rollout order are compatible; rollback does not restore open rules.
- [ ] **DATA-018 [REQ]** Cleanup and reservation expiry do not rely on paid TTL features if strict Spark operation is required.

## 6. Participant dashboard, discovery and navigation

- [ ] **UX-001 [GATE]** First launch reaches usable home/login with no fatal initialization error.
- [ ] **UX-002 [REQ]** Participant home displays relevant published tournaments, not raw administrator accounts.
- [ ] **UX-003 [REQ]** Events load with stable sort and pagination; no duplicated pages or missing items.
- [ ] **UX-004 [REQ]** Sport/date/status filtering works, reset restores correct data.
- [ ] **UX-005 [REQ]** Event detail shows name, venue, date/time, format, registration deadline, capacity, status, fee and support/organizer information.
- [ ] **UX-006 [REQ]** Empty event feed has useful empty state and refresh action.
- [ ] **UX-007 [REQ]** Slow network, error, stale cache and retry states are understandable.
- [ ] **UX-008 [REQ]** Private/draft event deep link shows authorized content or safe not-available state.
- [ ] **UX-009 [REQ]** Bottom navigation, app bar, system back and nested screens behave consistently.
- [ ] **UX-010 [REQ]** Returning from detail/checkout preserves appropriate navigation and state.
- [ ] **UX-011 [REQ]** Event date formatting and deadline use consistent timezone; boundary times tested.
- [ ] **UX-012 [COND]** Share links and Android App Links, if enabled, resolve correct event and safe fallback.
- [ ] **UX-013 [REQ]** Profile/settings, privacy, support, logout and deletion are discoverable.

## 7. Team and player management

- [ ] **TEAM-001 [REQ]** Create valid team; select supported sport and enter bounded team name.
- [ ] **TEAM-002 [REQ]** Empty, duplicate/incompatible or excessively long input handled and validated.
- [ ] **TEAM-003 [GATE]** New team ownership derives from authenticated UID.
- [ ] **TEAM-004 [REQ]** Edit team name/allowed fields and reload persisted result.
- [ ] **TEAM-005 [REQ]** Team lists show only authorized teams, paginated/filtered as intended.
- [ ] **TEAM-006 [REQ]** Add player with stable ID, valid name, jersey and position.
- [ ] **TEAM-007 [REQ]** Edit/remove player and show correct confirmed count.
- [ ] **TEAM-008 [REQ]** Two players with the same name retain different stable IDs and correct stats.
- [ ] **TEAM-009 [REQ]** Jersey uniqueness and sport-specific validation enforced where required.
- [ ] **TEAM-010 [GATE]** Private roster information never appears on public team/profile screens.
- [ ] **TEAM-011 [GATE]** Active registered team cannot be silently deleted or roster-modified when frozen.
- [ ] **TEAM-012 [REQ]** Empty roster and missing/deleted player states handled.
- [ ] **TEAM-013 [REQ]** Concurrent roster updates and duplicate taps cannot create incorrect playerCount.
- [ ] **TEAM-014 [REQ]** Organizer can inspect only eligible teams/rosters for its tournament.

## 8. Organizer dashboard and tournament lifecycle

- [ ] **ORG-001 [GATE]** Pending organizer application does not confer privileged access.
- [ ] **ORG-002 [REQ]** Trusted operator can approve/reject applicant; status shown accurately.
- [ ] **ORG-003 [REQ]** Organizer dashboard lists owned events and relevant summaries, not all private events.
- [ ] **ORG-004 [REQ]** Draft event create/update validates sport, format, venue, schedule, registration window, capacity and price.
- [ ] **ORG-005 [GATE]** Invalid capacity, negative fees, expired deadline or unsupported format cannot be published.
- [ ] **ORG-006 [REQ]** Event publish changes visibility; published event appears in participant feed.
- [ ] **ORG-007 [REQ]** Lifecycle transitions draft → registration open → closed → in progress → completed are valid and tested.
- [ ] **ORG-008 [GATE]** Invalid state transitions and unauthorized ownership changes are rejected backend-side.
- [ ] **ORG-009 [GATE]** Capacity cannot be lowered below active commitments; fee changes cannot modify existing order amount snapshots.
- [ ] **ORG-010 [REQ]** Registration closure prevents new entries and permits eligible bracket generation.
- [ ] **ORG-011 [REQ]** Organizer views confirmed/reserved/cancelled registrations without unrelated private data.
- [ ] **ORG-012 [GATE]** Event cancellation stops new orders/registrations and preserves affected transaction records.
- [ ] **ORG-013 [REQ]** Archive, cancellation and listing removal are distinct and correctly reflected to participants.
- [ ] **ORG-014 [GATE]** Unapproved organizers cannot publish paid events, even if bypassing the UI.
- [ ] **ORG-015 [REQ]** Event moderation and operator unpublish/report flow tested if organizers publish public content.

## 9. Registration and capacity management

- [ ] **REG-001 [REQ]** Authenticated participant can choose eligible owned team and register for a free published event.
- [ ] **REG-002 [GATE]** Server derives user and fee from trusted data, not arbitrary client UID/fee.
- [ ] **REG-003 [GATE]** Ownership, eligibility, deadline, event status, team and capacity are revalidated at commit.
- [ ] **REG-004 [GATE]** Free confirmation and count update occur in one transaction.
- [ ] **REG-005 [GATE]** Deterministic registration identity prevents same team registering twice for event.
- [ ] **REG-006 [GATE]** Duplicate taps, retries and same idempotency key do not increase confirmed/reserved count twice.
- [ ] **REG-007 [GATE]** Same idempotency key with a different payload returns conflict, not a new registration.
- [ ] **REG-008 [GATE]** Concurrent last-slot requests cannot oversell; test at least 20 requests competing for 10 places in emulator/staging.
- [ ] **REG-009 [REQ]** Full/closed/expired event displays appropriate message; user cannot bypass using cached screen.
- [ ] **REG-010 [REQ]** Registration history accurately shows current and prior registrations.
- [ ] **REG-011 [REQ]** Cancelling eligible registration updates state/counter exactly once.
- [ ] **REG-012 [GATE]** Participant cannot cancel another participant's registration.
- [ ] **REG-013 [REQ]** Failed network response after successful registration can recover by querying canonical registration.
- [ ] **REG-014 [REQ]** App killed/reopened during request restores status without double submission.
- [ ] **REG-015 [COND]** Paid reservation deadline, release and late payment handled as Section 12.
- [ ] **REG-016 [GATE]** Free app cannot accidentally expose functional live checkout; unsupported payment endpoints are disabled server-side.

## 10. Tournament brackets, match scheduling and live scoring

Audit locations: `tournament_repository.dart`, `match_repository.dart`, `match_model.dart`, `tournament_bloc.dart`, bracket/match/details screens.

### Brackets and progression
- [ ] **BRK-001 [GATE]** Generation begins only after authorized closure and eligible confirmed roster selection.
- [ ] **BRK-002 [GATE]** Zero/one team, missing team and duplicate team are rejected gracefully.
- [ ] **BRK-003 [GATE]** Single-elimination 2, 3, 5, 8 and 16 team scenarios pass deterministic tests.
- [ ] **BRK-004 [GATE]** Eight teams generate 4 quarterfinals, 2 semifinals and 1 final; no missing future-round nodes.
- [ ] **BRK-005 [GATE]** Non-power-of-two byes advance valid participant without phantom played match.
- [ ] **BRK-006 [REQ]** Unknown future participants render as TBD without parsing errors.
- [ ] **BRK-007 [GATE]** Match IDs/version/nextMatchId/slot identify correct lineage.
- [ ] **BRK-008 [GATE]** Match finalization advances winner atomically and only once.
- [ ] **BRK-009 [GATE]** Concurrent finalize/retry cannot create duplicate advancement or conflicting champion.
- [ ] **BRK-010 [GATE]** Knockout draw cannot finalize without a supported tie-break decision; old winner fields cleared on correction.
- [ ] **BRK-011 [REQ]** Duplicate bracket generation returns existing version or appropriate conflict.
- [ ] **BRK-012 [GATE]** Re-generation after play starts is blocked unless deliberate authorized reset procedure exists.
- [ ] **BRK-013 [GATE]** Double-elimination hidden/disabled until fully correct and tested.
- [ ] **BRK-014 [COND]** Round-robin creates n(n−1)/2 valid pairings, respects cap, computes standings/tie-break consistently.
- [ ] **BRK-015 [GATE]** Full tournament simulation finishes with correct champion/standings and completed state.

### Matches, scoring, commentary and statistics
- [ ] **MATCH-001 [REQ]** Schedule match with valid distinct teams, time, venue and tournament reference.
- [ ] **MATCH-002 [REQ]** Match list filters scheduled/live/completed and updates as match state changes.
- [ ] **MATCH-003 [GATE]** Regular and tournament match detail streams resolve correct canonical record.
- [ ] **MATCH-004 [REQ]** Missing/deleted match safe empty/error state, not endless loading.
- [ ] **MATCH-005 [GATE]** Only approved assigned scorer/owner can start, edit and finalize match.
- [ ] **MATCH-006 [GATE]** Score values validated nonnegative and within supported sport logic.
- [ ] **MATCH-007 [GATE]** Stale score-version update rejected or resolved explicitly.
- [ ] **MATCH-008 [GATE]** Success toast appears only after backend/database confirms mutation.
- [ ] **MATCH-009 [GATE]** Updating score/time/venue does not overwrite existing commentary or stats.
- [ ] **MATCH-010 [REQ]** Score update reaches multiple observer devices without manual refresh.
- [ ] **MATCH-011 [REQ]** Live screen refresh and reconnect show authoritative score and stale/offline state.
- [ ] **MATCH-012 [REQ]** Commentary append works with bounded text, timestamps, ordering and pagination.
- [ ] **MATCH-013 [GATE]** Concurrent commentary entries are not lost.
- [ ] **MATCH-014 [REQ]** Player stats attach to stable player IDs; duplicate names do not collide.
- [ ] **MATCH-015 [REQ]** Sport-specific fields and score UI match intended supported sports.
- [ ] **MATCH-016 [GATE]** Draw/correction clears stale winner/loser where applicable.
- [ ] **MATCH-017 [GATE]** Match deletion/cancellation targets correct record and prevents corrupt tournament/paid history.
- [ ] **MATCH-018 [REQ]** TournamentMatches loading emits loaded data or explicit error, not permanent spinner.

## 11. Trusted backend / Cloudflare Workers

- [ ] **API-001 [GATE]** Worker proof of concept passes Firebase ID-token verification and REST transaction tests within actual free-tier execution limits.
- [ ] **API-002 [REQ]** Production API uses HTTPS; no cleartext fallback.
- [ ] **API-003 [GATE]** Firebase token signature, issuer, audience, subject, expiration and project are validated.
- [ ] **API-004 [GATE]** Signing keys rotate/refetch safely; invalid tokens never fall back to anonymous privileged access.
- [ ] **API-005 [GATE]** Every protected endpoint derives UID and verifies role/ownership, including service-account mutations.
- [ ] **API-006 [REQ]** Request bodies, parameters, content type, size and enum values validated at runtime.
- [ ] **API-007 [REQ]** Error responses have safe code/message/requestId and appropriate HTTP status.
- [ ] **API-008 [REQ]** Client handles 400/401/403/404/409/429/5xx and network timeouts without infinite retries.
- [ ] **API-009 [GATE]** Durable idempotency protects retried registration/finalization/payment operations.
- [ ] **API-010 [REQ]** Rate limits protect per-user/IP/operation abuse; limits work across instances or documented fallback, not solely in-memory state.
- [ ] **API-011 [REQ]** Explicit CORS policy if a browser client exists; CORS isn't treated as authentication.
- [ ] **API-012 [REQ]** Logs and error reporting redact credentials/PII; stack traces not returned publicly.
- [ ] **API-013 [REQ]** /healthz contains no sensitive configuration.
- [ ] **API-014 [GATE]** Integration suite validates atomic transaction conflicts and rollback/retry.
- [ ] **API-015 [GATE]** API release revision matches expected database schema and app version contract.
- [ ] **API-016 [REQ]** Account deletion, score, finalization and organizer endpoints have least-privilege logic.
- [ ] **API-017 [GATE]** Production payment routes are disabled for Release A, and cannot be enabled by client-supplied flag.
- [ ] **API-018 [REQ]** Maintenance/kill switch prevents new risky operations while allowing authorized reconciliation/status checks.
- [ ] **API-019 [REQ]** Worker preview, local tests and limited staging smoke verified; test/live endpoints documented.

## 12. Razorpay payment checklist — Release B only

Do not check this section just because the checkout UI opens. Real paid events remain disabled until applicable gates pass. For Release A, record section N/A with evidence live payment routes and UI are disabled.

### Merchant, policy and configuration
- [ ] **PAY-001 [GATE]** Real offline sporting/event service and merchant authorization confirmed.
- [ ] **PAY-002 [GATE]** Merchant account, KYC, settlement bank, enabled payment methods and pricing confirmed.
- [ ] **PAY-003 [GATE]** No unapproved collection/distribution of unrelated organizer funds.
- [ ] **PAY-004 [GATE]** No betting, real-money gaming or entry-funded prize pools in launch scope.
- [ ] **PAY-005 [GATE]** Google Play payment policy verified for actual transaction type; digital functionality handled via compliant billing where applicable.
- [ ] **PAY-006 [GATE]** Terms, cancellation, refunds, fee display and support contact clearly published.
- [ ] **PAY-007 [GATE]** Test/live keys and webhook secrets isolated, no secret in mobile bundle.
- [ ] **PAY-008 [REQ]** Razorpay SDK version and Android release compatibility verified.

### Order and checkout
- [ ] **PAY-009 [GATE]** Reservation created atomically before checkout when capacity available.
- [ ] **PAY-010 [GATE]** Authoritative fee snapshot and INR amount in integer paise used for order.
- [ ] **PAY-011 [GATE]** Backend creates provider order; client receives only necessary checkout fields and public key ID.
- [ ] **PAY-012 [GATE]** Existing order belongs to authenticated user/registration and correct merchant environment.
- [ ] **PAY-013 [GATE]** Order creation is idempotent, including duplicate taps and repeated API requests.
- [ ] **PAY-014 [GATE]** External order API timeout marks uncertain state; reconcile before creating another order.
- [ ] **PAY-015 [REQ]** Checkout opens correct amount, event context and allowed payment methods.
- [ ] **PAY-016 [REQ]** User cancels checkout without app crash or false confirmed state.
- [ ] **PAY-017 [REQ]** Failure and pending states show actionable status/retry.
- [ ] **PAY-018 [REQ]** SDK listeners disposed; duplicate callbacks do not duplicate UI/navigation.
- [ ] **PAY-019 [REQ]** UPI/external app switch and return tested on physical Android devices.
- [ ] **PAY-020 [GATE]** App killed or disconnected during checkout resolves actual status upon reopen.

### Verification and transaction state
- [ ] **PAY-021 [GATE]** Client success callback alone cannot confirm payment or registration.
- [ ] **PAY-022 [GATE]** Signature checked server-side using stored expected order ID and supplied payment ID; invalid signature rejected.
- [ ] **PAY-023 [GATE]** Provider API verification confirms actual order/payment association, fee, currency and captured status.
- [ ] **PAY-024 [GATE]** Wrong amount, wrong currency, another user's order and reused payment ID rejected.
- [ ] **PAY-025 [GATE]** Authorized but not captured payment remains pending, not paid.
- [ ] **PAY-026 [GATE]** Confirmed capture updates payment and registration/counter atomically and idempotently.
- [ ] **PAY-027 [GATE]** Duplicate verification returns canonical state without double-confirmation.
- [ ] **PAY-028 [REQ]** User sees receipt/status only after confirmed capture; receipt amount and event reference correct.
- [ ] **PAY-029 [GATE]** User cannot directly modify payment status through Firestore or unrestricted endpoint.
- [ ] **PAY-030 [GATE]** No payment instruments, PAN/CVV, PIN or OTP stored/logged by ArenaFlow.

### Webhooks and reconciliation
- [ ] **PAY-031 [GATE]** Gateway sends to intended HTTPS test/live webhook endpoint; event subscriptions verified.
- [ ] **PAY-032 [GATE]** Raw request body used for signature verification before JSON normalization.
- [ ] **PAY-033 [GATE]** Webhook secret verification rejects invalid signature/tampered body without mutation.
- [ ] **PAY-034 [GATE]** Provider event identity deduplicated durably.
- [ ] **PAY-035 [GATE]** Older authorized event cannot downgrade captured/refunded state.
- [ ] **PAY-036 [GATE]** Duplicate and simultaneous webhook deliveries produce same final state.
- [ ] **PAY-037 [GATE]** Event marked processed only after durable safe state update; failed processing can recover.
- [ ] **PAY-038 [GATE]** Unknown/mismatched order handled by controlled review, not arbitrary confirmation.
- [ ] **PAY-039 [REQ]** Webhook retry/backlog, capture status and reconciliation monitored.
- [ ] **PAY-040 [GATE]** Pending/uncertain records can be reconciled against gateway without duplicate charge.
- [ ] **PAY-041 [GATE]** Payment gateway outage does not overwrite captured status or lose funds.

### Expiry, cancellation and refunds
- [ ] **PAY-042 [GATE]** Reservation expiry and slot release are bounded, transactional and idempotent.
- [ ] **PAY-043 [GATE]** Late capture after expiry cannot oversell; authorized resolution/refund/support path tested.
- [ ] **PAY-044 [GATE]** Failed payment releases or retains reservation strictly according to defined retry policy.
- [ ] **PAY-045 [GATE]** Refund requires authorized operator, captured payment, valid amount and policy.
- [ ] **PAY-046 [GATE]** Duplicate refund request cannot refund twice; uncertainty reconciled before retry.
- [ ] **PAY-047 [GATE]** Total refund amount cannot exceed captured amount.
- [ ] **PAY-048 [REQ]** Participant receives accurate refund pending/refunded/support status.
- [ ] **PAY-049 [GATE]** Cancellation of paid event has documented process for all affected registrants and money collected.
- [ ] **PAY-050 [GATE]** End-to-end test-mode matrix passes all success/failure/retry/timeout scenarios.
- [ ] **PAY-051 [GATE]** Authorized limited live pilot reviewed against actual settlement records before broad payment enablement.
- [ ] **PAY-052 [GATE]** Emergency paid-checkout kill switch tested; existing payment status and reconciliation remain accessible.


## 13. Performance, scalability and zero fixed-cost operations

Target: 1,000 registered accounts, not 1,000 simultaneous active users. Capacity is a verified workload hypothesis, not a guarantee.

- [ ] **PERF-001 [REQ]** Tournament, team, match and registration listing uses indexed server-side sorting and bounded cursor pagination.
- [ ] **PERF-002 [REQ]** No unbounded collection snapshot on dashboard or historical list.
- [ ] **PERF-003 [REQ]** No repeated N+1 team-name requests across match lists.
- [ ] **PERF-004 [REQ]** Match detail subscribes only to necessary document/limited data.
- [ ] **PERF-005 [GATE]** Global/route BLoC subscription lifecycle tested; rapid filter change, refresh and navigation do not accumulate duplicate listeners.
- [ ] **PERF-006 [REQ]** Match list and detail states are separated; long-running event cancellation works across relevant event types.
- [ ] **PERF-007 [REQ]** Listener disposal verified on account switch, route exit, background and reconnect.
- [ ] **PERF-008 [REQ]** List rendering is lazy; realistic history does not freeze UI or create excessive memory growth.
- [ ] **PERF-009 [REQ]** Offline cached data marked stale; network-sensitive actions require authoritative confirmation.
- [ ] **PERF-010 [REQ]** Network failures use bounded retries/backoff; no uncontrolled polling.
- [ ] **PERF-011 [REQ]** Public score caching or slower refresh policy available if spectator load threatens budget; private data never publicly cached.
- [ ] **PERF-012 [GATE]** Synthetic 1,000-account representative dataset seeded in emulator/staging.
- [ ] **PERF-013 [GATE]** Concurrent registration burst proves capacity invariant and idempotency.
- [ ] **PERF-014 [REQ]** Representative 100-viewer score updates tested or modeled with measured document-read accounting and explicit assumptions.
- [ ] **PERF-015 [REQ]** Cold/warm backend token verification and Worker execution/CPU tested at representative concurrency.
- [ ] **PERF-016 [REQ]** Baseline and final p50/p95 latency, error rate, reads/writes, test environment and sample sizes documented.
- [ ] **PERF-017 [GATE]** Verify current Firebase Spark quota, storage, bandwidth and Worker free plan limits against actual provider dashboards.
- [ ] **PERF-018 [GATE]** No billing-enabled Firebase Storage, managed backup, TTL, Functions or other unwanted paid feature silently introduced.
- [ ] **PERF-019 [REQ]** Internal warning thresholds recorded (e.g. 30–35k reads/day, 12–14k writes/day, adjust after measurement).
- [ ] **PERF-020 [REQ]** Estimated 1,000 registered workload includes active users, spectator updates, index/rule reads, reconnects, writes and backend operations.
- [ ] **PERF-021 [GATE]** Free quota exhaustion has clear user-visible failure; no false registration/payment success.
- [ ] **PERF-022 [REQ]** Quota near limit runbook allows pausing new activity while preserving reconciliation where possible; no automatic paid upgrade.
- [ ] **PERF-023 [REQ]** Operational cost sheet distinguishes fixed hosting, one-time Play account cost, transaction fees, merchant terms and possible future upgrades.
- [ ] **PERF-024 [GATE]** Any billing upgrade requires explicit owner decision; alerts not described as hard spending caps.

### Capacity evidence worksheet

| Workload | Dataset | Active users / viewers | Duration | Actual reads/writes | P95 latency | Errors | Evidence |
|---|---|---|---|---|---|---|---|
| Participant discovery | | | | | | | |
| Organizer event list | | | | | | | |
| Registration burst | | | | | | | |
| Live scoreboard | | | | | | | |
| Reconnect/listener churn | | | | | | | |
| Payment verification (test) | | | | | | | |
| Webhook replay (test) | | | | | | | |

## 14. UI quality, accessibility and platform behavior

- [ ] **UI-001 [REQ]** App branding, icons, typography, spacing and colors consistent across all screens.
- [ ] **UI-002 [REQ]** No placeholder text, lorem ipsum, unfinished screen, outdated default Flutter icon or dead navigation.
- [ ] **UI-003 [REQ]** All actionable controls have correct hit target and work; disabled/loading states meaningful.
- [ ] **UI-004 [REQ]** Forms validate near field, show errors clearly and prevent duplicate submissions.
- [ ] **UI-005 [REQ]** Keyboard does not cover inputs/buttons; correct keyboard type, focus and scroll.
- [ ] **UI-006 [REQ]** Destructive actions (delete, cancel, finalize, refund) show specific confirmation and consequences.
- [ ] **UI-007 [GATE]** No misleading success messages for failed/uncertain database or payment operations.
- [ ] **UI-008 [REQ]** Text scales on Android accessibility font settings; no clipped/wrapped-critical content.
- [ ] **UI-009 [REQ]** Sufficient contrast, semantic labels for meaningful icons, color-independent status feedback and usable TalkBack navigation.
- [ ] **UI-010 [REQ]** Small-screen, tall-screen, tablet and landscape behavior verified or supported orientation intentional.
- [ ] **UI-011 [REQ]** SafeArea/system insets, status bar and gesture navigation do not obscure content.
- [ ] **UI-012 [REQ]** Light/dark mode tested if supported; no unreadable score/fee labels.
- [ ] **UI-013 [REQ]** Currency always shows correct ₹/INR and decimal formatting; dates show intended local timezone.
- [ ] **UI-014 [REQ]** Long names and multilingual input do not cause layout overflow or data corruption.
- [ ] **UI-015 [REQ]** Error, empty, loading, offline and retry states verified for each key screen.
- [ ] **UI-016 [REQ]** Back navigation does not unexpectedly repeat payment or lose confirmation.
- [ ] **UI-017 [REQ]** App lifecycle pause/resume, multitasking and process restart do not corrupt core state.
- [ ] **UI-018 [REQ]** No ANR-like freeze or excessive spinner during normal user journey.
- [ ] **UI-019 [COND]** Notification permissions requested only when relevant; denial does not break core flow.
- [ ] **UI-020 [COND]** FCM notification links and tokens scoped to user; logout/revocation removes inappropriate targeting.
- [ ] **UI-021 [COND]** QR passes, sharing or deep links tested only if included; revoked/invalid passes handled safely.

## 15. Automated tests, device matrix and release regression

### Code quality and automated gates
- [ ] **QA-001 [GATE]** Flutter analyzer passes release acceptance policy; no unresolved critical errors.
- [ ] **QA-002 [REQ]** Dart formatting checked; lints reviewed and unresolved warnings documented.
- [ ] **QA-003 [GATE]** Unit tests cover bracket generation, outcome/tie rules, enum parsing, fee and registration domain logic.
- [ ] **QA-004 [REQ]** Widget tests cover input validation, loading/error/empty states, navigation and registration status.
- [ ] **QA-005 [GATE]** Firestore emulator allow/deny tests pass for all role/ownership boundaries.
- [ ] **QA-006 [GATE]** Backend auth, validation, transaction, idempotency and failure tests pass.
- [ ] **QA-007 [GATE]** End-to-end free tournament journey passes on a release build.
- [ ] **QA-008 [COND]** Gateway test-mode verification/webhook/refund matrix passes for Release B.
- [ ] **QA-009 [REQ]** Invalid/missing/malformed legacy documents handled safely.
- [ ] **QA-010 [REQ]** Dependencies checked for known relevant vulnerabilities and incompatible SDK changes; high-risk findings resolved or mitigated.
- [ ] **QA-011 [GATE]** Release candidate retested after last rules/schema/API/SDK change; no stale test evidence.
- [ ] **QA-012 [REQ]** All failures recorded with reproduction steps, severity, fix commit and retest evidence.
- [ ] **QA-013 [GATE]** Zero unresolved applicable P0/P1 defects in core scope; lower severity issues documented.

Example validation commands (adapt to actual project layout):

```bash
git status
git rev-parse HEAD
flutter doctor -v
flutter pub get
dart format --output=none --set-exit-if-changed lib test
flutter analyze
flutter test
flutter test integration_test

# Backend, if implemented
cd backend
npm ci
npm run typecheck
npm run lint
npm test
cd ..

# Run repository-defined Firestore emulator rules suite separately.
flutter build appbundle --release
```

Do not mark a command as passed if the directory, script or test suite is missing. Record the exact executed command and exit status. Supply environment-specific definitions via secure configuration.

### Physical device and environment matrix

Test the release-signed candidate, not only debug emulation. Replace example rows with real device/OS combinations covering the supported range.

| Device / Android version | Fresh install | Upgrade | Auth | Team / event | Registration | Bracket / scores | Offline / resume | Payment test if enabled | Result |
|---|---|---|---|---|---|---|---|---|---|
| Low-memory / oldest supported Android | | | | | | | | | |
| Mid-range Android | | | | | | | | | |
| Recent Android / gesture navigation | | | | | | | | | |
| Small-screen / large font scale | | | | | | | | | |
| Physical device with UPI app | | | | | | | | | |
| Emulator for automation | | | | | | | | | |

- [ ] **DEV-001 [GATE]** Fresh install and cold start work from actual release distribution.
- [ ] **DEV-002 [GATE]** Upgrade from prior deployed build preserves legitimate data and removes unsafe legacy credential storage.
- [ ] **DEV-003 [REQ]** Uninstall/reinstall, logout/relogin and account switch tested.
- [ ] **DEV-004 [REQ]** Wi-Fi/mobile network switch, slow internet, airplane mode and reconnect tested.
- [ ] **DEV-005 [REQ]** App background/foreground, incoming calls or interruptions and OS process death tested.
- [ ] **DEV-006 [REQ]** Low-memory/limited-storage behavior does not corrupt registration or score data.
- [ ] **DEV-007 [COND]** External UPI app/browser callbacks handle missing app or back/cancel correctly.
- [ ] **DEV-008 [REQ]** Device time/timezone changes do not bypass server-side event deadlines.
- [ ] **DEV-009 [REQ]** Internal test install from Play verifies correct signing and release config rather than only locally installed APK.

### Manual scenario sign-off

| Scenario ID | Test journey | Expected | Actual | Pass/fail | Evidence |
|---|---|---|---|---|---|
| E2E-01 | Sign up → sign in → create team → add player | Participant, correct roster | | | |
| E2E-02 | Apply organizer → trusted approval → create draft → publish | Only approved owner can publish | | | |
| E2E-03 | Discover event → select eligible team → register free | One confirmed registration | | | |
| E2E-04 | Competitor registers last slot simultaneously | At most capacity | | | |
| E2E-05 | Close → generate bracket → score all rounds → finish | Correct champion | | | |
| E2E-06 | Participant watches scores on second device | Current score, no unauthorized editing | | | |
| E2E-07 | Cancel/archive event | Correct registration and UI status | | | |
| E2E-08 | Logout and switch account | No previous user's private data | | | |
| E2E-09 | Request and complete account deletion | Access/data handling per policy | | | |
| E2E-10 | Checkout success/failure/timeout in test mode (B only) | Verified states; no duplicate capture | | | |
| E2E-11 | Duplicate/out-of-order webhook (B only) | Correct canonical state | | | |
| E2E-12 | Late capture/refund (B only) | Reconciled safely; capacity preserved | | | |

## 16. Privacy, account deletion, content and compliance

- [ ] **PRIV-001 [GATE]** Data inventory documents user identifiers, contact data, rosters, event/registration info, payment references, analytics and crash data.
- [ ] **PRIV-002 [GATE]** Data minimization applied; unnecessary physical attributes/contact details removed or made private.
- [ ] **PRIV-003 [GATE]** Privacy policy accurately describes actual data flows, providers, support, retention, deletion and user rights.
- [ ] **PRIV-004 [GATE]** Policy hosted at accessible HTTPS URL and opens inside/outside app.
- [ ] **PRIV-005 [REQ]** Terms/event conduct and organizer responsibilities available; payment cancellation/refund policy available if paid.
- [ ] **PRIV-006 [GATE]** Account deletion accessible through in-app settings and required external deletion webpage/request route.
- [ ] **PRIV-007 [GATE]** Deletion requires appropriate authentication/reconfirmation and clearly states consequences.
- [ ] **PRIV-008 [GATE]** Deletion tested against Auth, private profile, public profile, owned teams/rosters and active event ownership.
- [ ] **PRIV-009 [GATE]** Legitimate payment record retention exceptions disclosed; no claim of immediate deletion of legally required records.
- [ ] **PRIV-010 [REQ]** Failed or asynchronous deletion can retry safely; user receives accurate status/support.
- [ ] **PRIV-011 [REQ]** Support/deletion request contact monitored.
- [ ] **PRIV-012 [GATE]** Public event content has appropriate terms and moderation/report process if user-generated content applies.
- [ ] **PRIV-013 [COND]** Block/report/remove abusive content/users tested for any applicable UGC or communication features.
- [ ] **PRIV-014 [GATE]** Intended age audience and minor data handling assessed; account/event/payment age eligibility enforced where applicable.
- [ ] **PRIV-015 [GATE]** Public profiles, avatars and images have rights/consent where applicable.
- [ ] **PRIV-016 [REQ]** No unauthorized production data copied into tests, demo recordings, screenshots or public issue logs.
- [ ] **PRIV-017 [COND]** Analytics/crash reporting consent and disclosures match SDK use and jurisdictional requirements.
- [ ] **PRIV-018 [COND]** Location, contacts, camera, file, notification or other permissions requested only for implemented necessary functionality.
- [ ] **PRIV-019 [GATE]** Current applicable Play policies and local legal requirements reviewed; not assumed satisfied by template policy text.

## 17. Android build, signing and release engineering

Audit location: `android/app/build.gradle.kts` previously used `com.example.arenaflow` and debug signing.

- [ ] **AND-001 [GATE]** Permanent unique applicationId selected and matches Play Console and production Firebase.
- [ ] **AND-002 [REQ]** Android namespace, MainActivity package path and manifest references valid.
- [ ] **AND-003 [GATE]** Release build does not use debug signing configuration.
- [ ] **AND-004 [GATE]** Upload keystore created securely, backed up and excluded from source control; access credentials protected.
- [ ] **AND-005 [GATE]** Play App Signing configured per account/app requirements; upload certificate and app signing certificate distinguished.
- [ ] **AND-006 [REQ]** SHA fingerprints registered as required for Firebase/Google Sign-In/App Check.
- [ ] **AND-007 [GATE]** Current Play target API requirement checked at submission; AAB targets required level.
- [ ] **AND-008 [GATE]** Applicable native 16 KB page-size compatibility checked for Flutter engine and bundled SDK libraries using Play report/official tooling.
- [ ] **AND-009 [REQ]** Supported ABI and minSdk declared intentionally; native plugins compatible.
- [ ] **AND-010 [GATE]** Merged release manifest includes INTERNET permission and correct network security policy.
- [ ] **AND-011 [GATE]** No unnecessary permissions, exported sensitive components, debug content providers or cleartext production endpoints.
- [ ] **AND-012 [REQ]** Release manifest application label, icon, adaptive icon, theme and launcher activity correct.
- [ ] **AND-013 [GATE]** versionCode strictly increases for Play updates; versionName chosen and matches release notes.
- [ ] **AND-014 [REQ]** Dependency versions locked; pubspec.lock and backend lockfile tracked appropriately.
- [ ] **AND-015 [REQ]** Release bundle built successfully with actual production configuration and intended feature flags.
- [ ] **AND-016 [GATE]** AAB inspected for package, version, target SDK, signature and absence of private credentials.
- [ ] **AND-017 [REQ]** Release bundle size reviewed and excessive bundled assets removed.
- [ ] **AND-018 [REQ]** R8/shrinking/obfuscation settings, if used, do not break SDK callbacks or Firebase serialization.
- [ ] **AND-019 [REQ]** Symbol/mapping files retained privately for crash diagnosis where generated.
- [ ] **AND-020 [GATE]** Install release artifact through Play internal track and verify login/production API against expected environment.
- [ ] **AND-021 [REQ]** Artifact checksum, commit SHA and build command stored in release evidence.

Record artifact: `build/app/outputs/bundle/release/app-release.aab` (usual Flutter output, confirm actual build result).

## 18. Google Play Console listing and policy submission

- [ ] **PLAY-001 [GATE]** Developer account registered, identity/contact/device verification completed as applicable.
- [ ] **PLAY-002 [REQ]** One-time registration charge and account ownership recorded.
- [ ] **PLAY-003 [GATE]** App created with intended permanent package; category and developer contact correct.
- [ ] **PLAY-004 [REQ]** App name, short description and full description accurate and non-misleading.
- [ ] **PLAY-005 [REQ]** Listing does not claim unsupported payment, sports, downloads or tested scale.
- [ ] **PLAY-006 [REQ]** Required app icon, feature graphic and actual-device screenshots satisfy current Play Console requirements.
- [ ] **PLAY-007 [REQ]** Screenshots redact personal and payment data; show real release UI.
- [ ] **PLAY-008 [GATE]** Privacy policy and developer support URLs accessible and accurate.
- [ ] **PLAY-009 [GATE]** External account deletion URL provided where required.
- [ ] **PLAY-010 [GATE]** Data safety answers reflect each actual SDK and data collection/sharing/processing type.
- [ ] **PLAY-011 [GATE]** Content rating questionnaire completed truthfully.
- [ ] **PLAY-012 [GATE]** Target audience, ads, app access, permissions and applicable policy declarations completed.
- [ ] **PLAY-013 [COND]** UGC, financial/payment, health, government, location or other special declarations completed only if applicable.
- [ ] **PLAY-014 [GATE]** Reviewer can access all required features using instructions and safe test credentials if login is required.
- [ ] **PLAY-015 [GATE]** Review access does not expose real admin/production user account credentials.
- [ ] **PLAY-016 [REQ]** Release notes describe actual changes and limitations.
- [ ] **PLAY-017 [GATE]** AAB upload passes Play validation for target API, signing, ABI and other applicable checks.
- [ ] **PLAY-018 [GATE]** Pre-launch report reviewed; critical crashes, compatibility, security and accessibility blockers resolved.
- [ ] **PLAY-019 [REQ]** Countries/regions selected intentionally; payment services enabled only where permitted and supported.
- [ ] **PLAY-020 [GATE]** Paid physical-event flow and billing-policy compliance confirmed if Release B.
- [ ] **PLAY-021 [GATE]** Final app content declarations remain consistent after last SDK or feature toggle change.

## 19. Internal, closed and production testing

- [ ] **TRACK-001 [GATE]** Internal track installed by real testers on supported physical devices.
- [ ] **TRACK-002 [REQ]** Feedback collection mechanism allows issue, device, reproduction and optional screenshot.
- [ ] **TRACK-003 [REQ]** Recruit a buffer of genuine testers, e.g. 15–20, if new personal-account closed-test requirement applies.
- [ ] **TRACK-004 [GATE]** Current Play Console verifies the applicable tester count and continuous opt-in period before production application (historically at least 12 for 14 days for eligible new personal accounts).
- [ ] **TRACK-005 [REQ]** Testers exercise actual signup, team, registration, event, match and deletion flows, not merely opt in.
- [ ] **TRACK-006 [REQ]** Closed test records tester engagement, issues and corrective releases.
- [ ] **TRACK-007 [GATE]** Closed-track candidate contains no unintended live payment configuration.
- [ ] **TRACK-008 [GATE]** All critical failures discovered in closed test fixed and retested.
- [ ] **TRACK-009 [GATE]** Production access application completed honestly once eligible and approved by Google.
- [ ] **TRACK-010 [GATE]** Production review approved; no policy issue, outstanding appeal or release blocking warning.
- [ ] **TRACK-011 [REQ]** Release rollout plan chosen; use staged rollout where available/appropriate, otherwise controlled initial exposure.
- [ ] **TRACK-012 [REQ]** Support owner and active monitoring arranged for launch window.

## 20. CI/CD, observability and incident recovery

- [ ] **OPS-001 [REQ]** Flutter formatting/analyze/unit tests run automatically in CI.
- [ ] **OPS-002 [REQ]** Backend TypeScript/lint/test pipeline and Firestore emulator tests automated or reproducibly documented.
- [ ] **OPS-003 [GATE]** CI does not expose release keys, secrets, admin tokens or production data to untrusted pull requests.
- [ ] **OPS-004 [REQ]** Deployment is explicitly gated; production rules/API deployment cannot happen from accidental dev push.
- [ ] **OPS-005 [REQ]** Firebase usage dashboard and Worker request/error metrics accessible to owner.
- [ ] **OPS-006 [COND]** Crashlytics configured correctly, release symbol handling works, authorized test crash verified if SDK included.
- [ ] **OPS-007 [COND]** Analytics events only collect intended non-sensitive fields; test events not polluting production metrics.
- [ ] **OPS-008 [REQ]** Monitor registration failure, stale matches/score errors, quota threshold, API 4xx/5xx and abuse signals.
- [ ] **OPS-009 [COND]** Monitor stuck payments, webhook failures, count mismatches, refund backlog and settlements.
- [ ] **OPS-010 [GATE]** Emergency controls can stop public mutations or new paid orders without corrupting records.
- [ ] **OPS-011 [REQ]** Document incident response for rules exposure, leaked keys, quota exhaustion, payment outage and crashes.
- [ ] **OPS-012 [GATE]** Backward-compatible API/schema migration and recovery path tested; never roll back to insecure rules.
- [ ] **OPS-013 [REQ]** Previous trusted artifact/config retained; Android hotfix requires higher versionCode.
- [ ] **OPS-014 [REQ]** Restore/recovery approach tested on synthetic/staging data where feasible; costs/limits documented.
- [ ] **OPS-015 [REQ]** Admin/operator access recovery and secret rotation steps documented.
- [ ] **OPS-016 [REQ]** Support contact and issue triage available; no PII in public issue tracker.
- [ ] **OPS-017 [REQ]** Known limitations and release-specific feature flags recorded.
- [ ] **OPS-018 [GATE]** Owner accepts actual operational responsibilities for live payments before enabling them.

## 21. Final deployment sequence and go/no-go

Complete each step in order; stop on unexpected failure. Do not execute production changes merely because they appear in this document.

- [ ] **GO-001 [GATE]** Choose Release A or B and document N/A conditional items.
- [ ] **GO-002 [GATE]** Review all applicable GATE and REQ items; zero unverified blockers.
- [ ] **GO-003 [GATE]** Confirm production DB migration and compatibility plan, authorized recovery copy and release configuration.
- [ ] **GO-004 [GATE]** Deploy tested indexes/rules/backend in documented compatible order, preserving authorization at every step.
- [ ] **GO-005 [GATE]** Run limited authorized production smoke checks without exposing real data or secretly charging a user.
- [ ] **GO-006 [GATE]** Confirm exact AAB commit/build uses those production endpoints and schema.
- [ ] **GO-007 [GATE]** Install candidate through internal/closed track; verify critical E2E journeys and feature flags again.
- [ ] **GO-008 [GATE]** Verify Play listing, privacy/data safety and applicable review/production access requirements.
- [ ] **GO-009 [GATE]** Approved tester evidence and final defect register reviewed.
- [ ] **GO-010 [GATE]** Release owner explicitly approves public rollout.
- [ ] **GO-011 [GATE]** For Release A, live checkout disabled server-side; for Release B, approved merchant and payment gate evidence present.
- [ ] **GO-012 [GATE]** Know how to stop rollout, disable risky functionality, repair data and publish hotfix if needed.

### Release sign-off table

| Area | Result (PASS / FAIL / N/A) | Evidence / issue ID | Reviewed by / date |
|---|---|---|---|
| Repository and scope | | | |
| Authentication and security | | | |
| Database migration/data integrity | | | |
| Participant and organizer UI | | | |
| Rosters and registration | | | |
| Brackets, scores and stats | | | |
| Backend API and authorization | | | |
| Payment security and reconciliation | | | |
| Scalability and cost | | | |
| Privacy and account deletion | | | |
| Android release build | | | |
| Play Console and closed test | | | |
| Monitoring, support and rollback | | | |

Final decision: **NOT APPROVED** until completed.  
Approved release commit / artifact: ____________________  
Approved date: ____________________  
Owner signature/approval: ____________________

## 22. Launch-day and first-week verification

- [ ] **LIVE-001 [POST]** Production listing actually visible in intended region/account and install link works.
- [ ] **LIVE-002 [POST]** Fresh install from public Play Store opens with correct release version and backend.
- [ ] **LIVE-003 [POST]** Authorized production pilot verifies signup, team, free registration, bracket and score behavior.
- [ ] **LIVE-004 [POST]** Monitor crashes, API errors, quota, support and incident signals during first hours and days.
- [ ] **LIVE-005 [POST]** Verify no unintended feature enablement or test-to-live credential mismatch.
- [ ] **LIVE-006 [POST]** If paid feature is enabled, inspect permitted pilot payment/settlement/refund records and reconciliation.
- [ ] **LIVE-007 [POST]** Pause rollout/new paid registrations if a critical failure occurs; do not continue collecting money during unresolved reconciliation outage.
- [ ] **LIVE-008 [POST]** Collect genuine feedback and prioritize fixes with measured evidence.
- [ ] **LIVE-009 [POST]** Update README, portfolio and resume with actual verified Play link and published functionality.
- [ ] **LIVE-010 [POST]** Record real downloads/active users/transactions only from authorized verified analytics.
- [ ] **LIVE-011 [POST]** Reassess quotas after real tournament traffic; 1,000 registered target is not guaranteed by free-tier alone.
- [ ] **LIVE-012 [POST]** Schedule next security/dependency/policy review and prioritize hotfixes.

---

## 23. Defect and N/A register

Use this to document issues discovered while ticking items. Gate failures cannot be waived merely for a deadline. If a feature is removed, verify the backend and UI cannot still access it.

| Checklist ID | Status / severity | Reproduction or N/A reason | Fix commit / mitigation | Retest evidence | Owner / date |
|---|---|---|---|---|---|
| | | | | | |

### Evidence recording template

```markdown
- Checklist ID:
- Candidate commit:
- Environment / APK or AAB version:
- Device / Android version:
- Test procedure:
- Expected result:
- Actual result:
- PASS / FAIL / N/A:
- Evidence reference:
- Defect identifier / next action:
- Retest date:
```

## 24. Official references

Use the current official requirements at release time. This is a checklist, not a substitute for Play Console or merchant policy review.

- Repository: https://github.com/rudrapratap19/ArenaFlow-main
- Firebase pricing: https://firebase.google.com/docs/projects/billing/firebase-pricing-plans
- Firestore quotas: https://firebase.google.com/docs/firestore/quotas
- Firestore billing: https://firebase.google.com/docs/firestore/pricing
- Firestore security queries: https://firebase.google.com/docs/firestore/security/rules-query
- Firestore REST APIs: https://firebase.google.com/docs/firestore/use-rest-api
- Firebase emulators: https://firebase.google.com/docs/emulator-suite
- Firebase App Check: https://firebase.google.com/docs/app-check
- Firebase Storage plan changes: https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024
- Cloudflare Workers limits: https://developers.cloudflare.com/workers/platform/limits/
- Razorpay gateway docs: https://razorpay.com/docs/
- Razorpay pricing: https://razorpay.com/pricing/
- Flutter Android deployment: https://docs.flutter.dev/deployment/android
- Android page-size compatibility: https://developer.android.com/guide/practices/page-sizes
- Play account registration: https://support.google.com/googleplay/android-developer/answer/6112435
- Play testing requirements: https://support.google.com/googleplay/android-developer/answer/14151465
- Play target API policy: https://support.google.com/googleplay/android-developer/answer/16561298
- Play account deletion: https://support.google.com/googleplay/android-developer/answer/13327111
- Play payments policy: https://support.google.com/googleplay/android-developer/answer/9858738

**Limitations:** Based on the prior static audit and saved implementation plan, rather than a fresh branch audit, executed test suite or live Firebase/Play/Razorpay inspection. Optional features are explicitly conditional. Update this checklist if product scope, policies, service limits or architecture change. No repository or production environment was modified while preparing it.
