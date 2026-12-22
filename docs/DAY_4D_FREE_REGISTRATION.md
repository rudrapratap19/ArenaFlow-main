# ArenaFlow 4D — Free registration and roster locking

**Status** — Implemented for local Firebase emulators. Production registration remains disabled. See the verification notes below.

**Goal** — A verified team owner can choose an eligible squad, obtain a confirmed place, amend or withdraw before closure and see the exact locked squad afterward. An approved organizer can monitor entries and close registration. The existing draw engine can consume the resulting registrations without hand-seeded input.

## 1. Baseline before 4D

| Existing behavior | Required change |
| --- | --- |
| EventPage in lib/sports/home.dart previews team size. Settings.accepts compares the entire football roster with the squad cap. | Check minimum team size during team selection. Apply the cap to selected players. A 22-player club can submit a 12-player squad. |
| backend/src/commands/management.ts requires zero confirmed teams for every transition and publishes a zero count. | Separate closing from publishing and cancellation. Preserve the real count on close and update the public listing atomically. |
| backend/src/local/worker.ts expects a closed event, private/drawInput and confirmed, locked records with positive rosterVersion. | Write those records at registration and closure. Exercise the draw handler using actual test registrations. |
| The command client returns no result and keeps retry keys in memory. | Add typed outcomes and recover pending operations across restarts, isolated by user. |
| DeadlineView changes the display when time expires. | Enforce server deadlines on every write and implement a repeatable closure job for overdue events. |
| Registration documents currently have no client permissions. | Add narrowly scoped reads and bounded queries. Keep all writes backend-only. |

## 2. Proposed Release A policies

- Allow one active team per owner per event and one entry per team per event. The same owner can enter other events. No organizer role is required to participate. Organizers entering their own events receive no special privileges.
- Confirm free entries immediately. Capacity remains 2–16 teams. No payments, reserved slots, waitlist or approval queue. Full events still permit amendments and withdrawal while open.
- Allow submission, complete squad replacement and withdrawal only while open and strictly before the deadline. An early organizer close ends all three actions. Withdrawal must remain possible for the original owner if the team later becomes ineligible.
- Re-entry after withdrawal requires a fresh eligible submission and available capacity. Keep previous records. Never let an old withdrawal remove a new entry.
- Edits to the live team never silently rewrite the submitted squad. If the team changes, warn the owner and offer resubmission before closure. Preserve historical snapshots. Escalate disputed eligibility or suspension for operator review before drawing.
- Zero or one confirmed team at closure blocks the draw. Allow ordinary cancellation with zero. With one, preserve history and show an operator-resolution state. Reopening, extensions, forced removal and cancellation with confirmed entrants require a separate reviewed policy.

## 3. Four sport-specific selection flows

Use stable player IDs. The client submits IDs and assignments. The server reads player names, roles, jerseys, team membership and competition settings from authoritative records. Reject inactive players, duplicates, wrong sports, missing assignments and unknown fields.

| Sport | Proposed eligibility | Participant experience |
| --- | --- | --- |
| Football | Exact configured 5, 7, 9 or 11 starters, exactly one starting goalkeeper, total selected within the squad cap. Reserve keepers allowed. | Position groups, starters and substitutes, goalkeeper warning and remaining places. |
| Cricket | Exactly 6, 8 or 11 according to the preset. A captain and designated wicketkeeper from the side. Proposed policy allows a keeper-captain. Select eligible bowlers from bowlers and all-rounders. Require ceiling of overs divided by overs per bowler. | Show captain, keeper and bowling capacity. Ten overs with a two-over limit requires five bowlers. Toss and batting order belong to match setup. |
| Basketball | Five distinct starters. Remaining selected players form the bench. Valid roles are guard, forward and center. No mandatory position mix. | Starting five and bench with quarter, overtime, foul and timeout settings. |
| Volleyball | Six distinct starters in ordered positions 1–6. Proposed preset permits one designated libero with the libero role outside the initial six. Other selected players form the bench. | Numbered rotation slots, accessible list controls, libero selection, set targets and winning margin. |

Use the existing 30-player team ceiling where a smaller squad cap is unspecified. Version these policies and validate cricket and volleyball examples before enabling registration. Keep backend validation authoritative and share positive and negative examples with Flutter.

## 4. Data contract and privacy

Paths below are relative to sports/{sportId} except the shared publicEvents and auditLogs collections. Use schemaVersion 2 and server-generated UUID registration IDs compatible with the existing 80-character draw ID validator. Deterministic lock documents enforce uniqueness without concatenating arbitrary IDs.

| Record | Contents and access |
| --- | --- |
| registrations/{registrationId} | Sport, event, team, ownerUid, teamName snapshot, status, revision, rosterVersion, sourceRosterVersion, rulesVersion, locked, selectedCount and timestamps. Owner history only. |
| registrations/{id}/versions/{rosterVersion} | Immutable player IDs, names, jerseys, roles and assignments. Owner-readable. No email, phone, tokens or unrelated profile data. |
| tournaments/{id}/teams/{teamId} | Private active registration pointer for this team. |
| tournaments/{id}/owners/{uid} | Private active registration pointer for this owner. |
| tournaments/{id}/private/registrationState | Backend-only active IDs, maximum 16, and membership revision. Check against confirmedCount. |
| tournaments/{id}/entries/{registrationId} | Organizer summary with team name, count, status, submission time and lock state. Only the authorized event owner can read it. Omit participant UID and personal roster details. |
| tournaments/{id}/private/drawInput | Immutable registrationIds, pinned roster versions, closure reason and timestamp. Preserve the existing draw field name. |
| operators/{uid}/operations/{key} | Existing receipt pattern with command, target, normalized request fingerprint and committed outcome. Recovery through authenticated API only. |
| publicEvents/{sportId}_{tournamentId} | Update confirmedCount, status and sourceRevision with the source transaction. Never publish roster data or registration IDs. |
| auditLogs/{id} | Actor, operation, target, revision, time and outcome. No raw roster or credentials. |

**Versioning** — Copy the team's rosterVersion to sourceRosterVersion. The registration rosterVersion starts at 1 and increases only on replacement. Its revision changes on every state change. Lock the exact registration version at closure.

**Schema adjustment** — Prefer one bounded document per squad version over the previously proposed mutable roster rows. This lets closure pin at most 16 versions without rewriting up to 480 players. Measure the largest serialized snapshot and transaction size. Exempt player arrays from indexing. If measurements require splitting the data, put player documents under the immutable version. Stage 4E resolves lineups from that version.

## 5. Backend operations

Reuse identity verification, current profile checks, REST transactions, bounded retries and receipts. Routes begin with /sports/{sport}. Never trust a supplied owner UID, fee, counter, eligibility result or lock state.

| Method and path | Input and result |
| --- | --- |
| POST /tournaments/{event}/registrations | Sport-qualified team reference, expected team roster and rules versions, selected IDs and assignments. Return confirmed registration ID, versions and count. |
| PUT /tournaments/{event}/registrations/{id}/roster | Expected registration revision, current team version and complete replacement squad. Return new revision and version. |
| POST /tournaments/{event}/registrations/{id}/withdraw | Expected revision and explicit confirmation. Return withdrawn status and new count. |
| POST /tournaments/{event}/close | Reuse organizer command. Require approved owner, expected revision and confirmation. Return locked count and draw readiness. |
| GET /operations/{key} | Verified actor only. Return their committed registration result or an explicit unknown state. Other commands recover through authenticated same-key replay. |

### Registration transaction

1. Validate request shape and sport. Verify identity and current active account. Reauthorize on every retry. An identical receipt returns the original outcome before checking business conditions changed by that commit. Reject changed input using the same key.
2. Before writing, read the canonical event, public listing, active-ID record, team, both locks and selected players. Bind every relationship to the requested sport and tournament. Verify ownership, active status, rules, roles, membership and source roster version.
3. Require free entry, zero reservations, open status, no committed draw, server time before deadline and available capacity. Verify unique active IDs and agreement among list size, source count and listing count. Stop on inconsistent state and flag reconciliation.
4. Atomically create the registration, immutable snapshot, owner and team locks, organizer summary, updated active list, source and listing counts, receipt and audit. Retry conflicts within a bounded budget. Recheck server time and mutable conditions each attempt.
5. Return confirmation after commit. On uncertainty save actor-scoped pending key, event and request fingerprint. Recover the receipt before retrying. Avoid storing names, raw rosters or tokens in ordinary preferences. Refresh history separately if the original outcome was later superseded.

### Amend and withdraw

- Replace the entire squad for the same registered team. Validate current player records and expected versions. Preserve prior snapshots and update the selected version, organizer summary and audit. Count and locks stay unchanged.
- Withdrawal verifies both lock pointers match the active registration. Mark withdrawn, remove both locks and the active ID, update organizer status and decrement source and listing once. Preserve history and prevent stale requests from affecting a later entry.
- Return actionable errors for full, duplicate owner, duplicate team, changed roster, stale edit, closed event, invalid lineup, lost access or temporary failure.

### Closure and draw handoff

1. Allow closing with 0–16 confirmed teams. Read source, listing, active IDs, registrations, unique locks and pinned versions. Reject mismatched identity, counts or versions. Keep the zero-count guard for ordinary cancellation.
2. Commit closed source and listing, unchanged count, locked registration and summary flags, immutable drawInput, receipt and audit together. Identify early or deadline closure. Do not mark a draw ready below two entrants.
3. Add a trusted, bounded local job that scans overdue open listings by deadline with a cursor, rereads the canonical event and invokes the same closure logic. Never accept a client-supplied scheduler privilege. Test repeat runs and manual closure races. Require hosted scheduling before release.
4. Prove each competing mutation either commits before closure and is reflected in the frozen set, or fails. Compare pinned roster versions inside the draw handler before generation. Run the existing local draw command with real test entries. Leave official scheduling, scoring, bracket publication and advancement for later stages.

## 6. Flutter integration

**Participant flow** — Discover → review rules → choose owned team → select squad → assign roles → review → confirm → My registrations.

- Replace the size preview in lib/sports/home.dart. Show eligible teams first, explain unavailable teams and offer team creation. Preserve selections across paginated player lists. Clear stale selections on sport or account changes.
- Display live counts and specific validation messages. Keep selection when navigating back from review. Show event-zone dates, free entry, chosen players, assignments and locking rules before confirming.
- Prevent double submission. Display pending recovery after an interrupted request. Never show confirmed from an offline cache alone. Scope pending recovery to the original user.
- Add sport-filtered confirmed, locked and withdrawn history. Display saved snapshots. Warn that withdrawal immediately releases a place. Show eligible edit and withdrawal actions only while open.

**Organizer flow** — Review event → monitor confirmed teams → acknowledge early closure → close → inspect frozen count and readiness.

- Paginate private summaries. Display capacity, remaining places, deadline and locked count. Show a stronger warning below two entrants. Remove access after revocation or suspension.
- Distinguish unavailable events from network errors. Keep registration controls gated in distribution builds until the hosted backend is qualified.

## 7. Work packages and estimates

| Stage | Work and files | Completion gate | Hours |
| --- | --- | --- | --- |
| 4D.1 | Policy fixtures, typed models and eligibility in backend/src/domain, lib/sports and docs/DATABASE_SCHEMA_V2.md | Both languages agree on accepted and rejected squads for every sport. | 3–5 |
| 4D.2 | Commands, capacity, uniqueness and recovery in backend/src/commands, backend/src/local/worker.ts and lib/sports/commands.dart | Two owners racing for one place produce exactly one confirmation. Replaying a key returns the original result. | 6–9 |
| 4D.3 | Replacement, withdrawal, manual and deadline closure, draw compatibility | Prior snapshots survive edits. Closing produces valid input for the existing draw engine. | 6–9 |
| 4D.4 | Private reads, indexes, seeds and reconciliation in firestore.rules, firestore.indexes.json and tools/admin | Data stays isolated and counts, snapshots and locks agree. | 3–5 |
| 4D.5 | Participant and organizer screens, role assignment, history and recovery | Separate accounts complete each sport's journey. | 8–12 |
| 4D.6 | Regression, race tests, Android pilots, measurements, builds and daily log | Record results, screenshots and outstanding deployment gates. | 5–8 |
| | **Total** | **About 6–8 working days at six focused hours per day** | **31–48** |

The earlier 10–15 hour estimate covered a narrower transaction. This includes versioned replacement, withdrawal, restart recovery, deadline processing and registration screens moved forward from 4F. Re-estimate after 4D.2 and remove overlapping UI work from 4F. Hosted rollout is excluded.

## 8. Acceptance tests

Preserve the 273 existing test scenarios. Adapt expectations that assumed registration was a preview or only empty events could close.

| Area | Required cases |
| --- | --- |
| Eligibility | Every supported preset, too few starters, duplicate players, archived or foreign players, invalid roles and jerseys, captain and keeper selection, bowling shortage, rotation duplication and a large club selecting a smaller eligible squad. |
| Privacy | Anonymous, unverified, suspended and foreign users, revoked organizer, forged writes, unauthorized history reads, public listing inspection and all 12 ordered sport mismatches including identical IDs. |
| Concurrency | Two owners claim the final slot, one owner submits two teams, simultaneous replacements, withdrawal versus re-entry, submit versus closure, scheduled versus manual closure, changed request with reused key. |
| Recovery | Immediately before, at and after deadline, lost response, restart with pending operation, expired session, repeated withdrawal and stale cached status. |
| Integrity | Full event, capacity restored on withdrawal, renamed team, reused jersey, immutable snapshots, missing lock or version, counter mismatch, idempotent closure and blocked reroll. |
| Draw | Close with 0, 1, 2, 3, 5, 8 and 16 entrants. Block 0 and 1. Verify N minus one playable matches for each eligible size. |
| Android | Organizer and two participants, rapid taps, narrow display, large text, dark mode, long names, pagination, offline retry, logout mid-request and all four sports through roster lock. |
| Performance | Measure transaction reads, writes, request bytes, elapsed time and retries for 30-player submissions, repeated amendments and closure with 16 entrants. Verify hosted indexes separately. |

**First checkpoint** — Use a five-a-side football event with two places, one already confirmed team and two competing owners. Verify one success, one full response, consistent private and public counts, no orphaned locks and safe recovery after losing the success response. Include all four sports in the contract fixtures from day one.

**Release boundary** — Stage 4D is locally complete when the four journeys and draw handoff pass. Hosting, production identity, trusted scheduling, operational recovery, final signing and store approval remain separate.

## 9. Local verification and remaining checks

The debug app uses the emulator command server. Run it with USE_EMULATORS=true and see [backend setup](../backend/README.md). Registration remains unavailable in release builds until the authenticated hosted service is configured. A successful bundle build only verifies compilation.

- [Android evidence](../screenshots/day4d/) covers an independent participant submitting football, cricket, basketball and volleyball squads. The demo organizer closed all four through the command API. Each event had one entry, so each draw was blocked. The pilot preceded the final change hiding the team picker after confirmation.
- Shared fixtures cover every supported starting side size. The editor loads up to 30 active players in one bounded read. The selection screen serves as the review screen. Replacement starts with a fresh selection.
- Recovery stores an opaque actor-scoped digest and operation key. Retrying the same request checks its receipt. History independently shows committed entries. There is no automatic pending-request inbox or restoration of an unsubmitted selection.
- The emulator scan reads up to 100 canonical events per pass with a cursor and a non-overlap guard. The hosted scheduler, staging indexes and operational alerts remain open.
- Local tests cover the two-place race and versioned replacement through withdrawal, re-entry, closure and draw. Larger draw tests use synthetic confirmed squads of 30 players each. One measured 16-team closure took 120 ms. The serialized players and selection occupied 6,671 bytes per synthetic squad before Firestore encoding. These figures are local observations.
- Still verify process death, logout during submission, offline reconnect, physical devices, simultaneous replacements, and sustained contention under staging conditions.
