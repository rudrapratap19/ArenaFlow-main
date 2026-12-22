# ArenaFlow 4E and 4F implementation plan

Planning only. This expands the estimates in [Day 4](DAY_4_TOURNAMENT_LIFECYCLE.md). Use fictional data and the local Firebase emulators. Keep all four sports in Release A. The existing 343 checks are the regression baseline, with expectations updated when a documented contract changes.

## Starting point and proposed decisions

- Reuse the TypeScript draw generator, transaction adapter, 4D registration snapshots, authenticated commands and receipts. The draw already persists a manifest and private fixtures. Flutter currently parses the initial graph only. Its event feed expects public fixtures with a schedule and score. An unscheduled match must render without either.
- Retain free single elimination for 2–16 confirmed teams. Zero entries allow ordinary cancellation. One entry requires operator resolution. Do not reopen, extend, reseed or reroll a committed draw. The approved organizer generates the draw once, reviews it privately and publishes it explicitly.
- A bye moves a seed directly into the next round. Never create a match, result, score or win statistic for a bye. A pending winner remains linked to its source match.
- Use the team name and roster version frozen at registration. A later team rename or player edit cannot change the tournament. Use sport-qualified references for all writes, reads, caches, receipts and navigation.
- Schedule future rounds with unresolved opponents. Require known opponents, a scheduled slot and an authorized scorer to start. Use manual start. Never start a match because the device clock reached its scheduled time.
- Proposed initial scheduling scope is one event at a time. Store a named playing area and explicit start and end instants. Prevent overlaps within the event. Do not promise venue-wide reservations across independent tournaments or sports.
- Simulate results only through an internal emulator test adapter. Never expose a choose-winner button or a test-result route to the release client. Each sport needs its own authoritative scoring validator before official finalization can be enabled.

## 4E — Backend and persistence

| Step | Work | Acceptance check | Hours |
| --- | --- | --- | --- |
| E1 | Freeze contracts and state transitions. Add shared JSON traces for all four sports, with 3, 5, 8 and 16 teams. | Initial draw, one advancement, simultaneous semifinal outcomes and completed final decode identically in TypeScript and Dart. | 3–4 |
| E2 | Harden the existing draw command and add private review and explicit publication. | One immutable draw. No public records before publication. Retries never reshuffle. | 4–6 |
| E3 | Add schedule, reschedule, scorer assignment and revocation. | Reject conflicting times, invalid dependencies, stale versions and unauthorized users. | 5–8 |
| E4 | Implement start, trusted result validation, atomic advancement and tournament completion. | Two semifinals can finish concurrently. The final has two distinct teams and exactly one champion. | 6–9 |
| E5 | Add audited corrections, consistency checks, Firestore permissions and indexes. | Earlier corrections affect only the correct slot. Changes after dependent play begins are blocked. | 4–6 |
| E6 | Run transaction, privacy, failure and scale tests. Capture measurements and refresh schema documentation. | No orphaned matches, contradictory public state, duplicate winners or private data exposure. | 4–6 |
| | **4E total** | | **26–39** |

### E1. Separate bracket structure from match progress

Keep the original home and away seed or winner references, round, position and next link immutable. Store resolved participants separately. Each resolved side references the frozen entrant and, when applicable, its source match and result revision. The public representation uses event-local seed numbers and frozen team names.

| Entity | Proposed states and invariants |
| --- | --- |
| Tournament | Registration remains closed. Separate competitionStatus moves through awaitingDraw, drawn, scheduled, inProgress and completed. A published draw can still be unscheduled. Store publication status independently. |
| Match | waiting means an opponent is missing. ready means both opponents are resolved. Schedule fields can exist in either state. Only ready can become inProgress. Only an accepted terminal result can produce finalized. An unresolved abandonment enters review and advances nobody. |
| Versions | bracketVersion identifies the immutable draw. Match version increments on each mutation. Result revision identifies each accepted result. Keep source and public revisions aligned. A schedule change never changes bracketVersion. |
| Final | Exactly one graph root has no destination. Its accepted winner becomes the champion. A replay must leave completion time and champion unchanged. |

Validate that fixture IDs, seed positions, source links and destination sides belong to this sport, event and bracket version. Reject cycles, duplicate participants, broken links, missing destinations and a second final. Existing event IDs allow 80 characters. Generated fixture IDs append a suffix. Give fixture routes an explicit, bounded validator compatible with the generated IDs. Do not widen unrelated ID validators.

### E2. Data layout and publication

Paths below are relative to sports/{sport} unless noted. Keep schemaVersion 2 and version the bracket projection separately. Use fresh test fixtures for schema changes. No production cleanup is required.

| Path | Contents and client access |
| --- | --- |
| tournaments/{event}/private/drawInput | 4D locked registration IDs and pinned versions. Backend only. Require complete version pins for new draws. |
| tournaments/{event}/draws/1 | Immutable seed order, frozen entry pointers, rules and fixture IDs. Backend only. |
| matches/{match} | Canonical graph, resolved sides, state, schedule, revisions and result reference. Backend writes only. Migrate current public fixture readers before restricting canonical reads. |
| tournaments/{event}/fixtureSummaries/{match} | Approved event organizer's bounded preview including unresolved slots. No raw registration snapshots. |
| tournaments/{event}/private/schedule | At most 15 intervals and an independent revision. Serialize concurrent edits against this document. |
| matches/{match}/assignments/{uid} | Current grant, scope, status and revision. Only the assigned verified user and authorized organizer can inspect the relevant grant. No public user identifiers. |
| matches/{match}/results/{revision} | Immutable validated sport outcome, input version, reason and actor reference. Backend only. |
| publicFixtures/{match} | Whitelisted names, seed labels, graph links, round, position, timing, venue, state and nullable sport-specific summary. No UIDs, registration IDs, team document IDs, private scoresheets or rosters. |
| publicEvents/{sport}_{event} at the database root | Existing listing plus published bracket version, fixture count, competition status and champion summary when complete. |
| operators/{uid}/operations/{key} and root auditLogs | Reuse actor-scoped receipts and audit history. Keep sensitive fields out of operation responses. |

Generate from the locked set only. Recheck active organizer approval, event ownership, count, sport, versions and eligibility holds. Reject inconsistent records before writes. Preserve the existing atomic manifest and fixture commit. Add organizer summaries and status in the same transaction. Same key and command return the original result. A new key for a committed draw returns an already-generated outcome with the existing version. Competing commands cannot regenerate it.

Publish the complete set of at most 15 sanitized fixtures with the event projection in one transaction. Read public fixtures only when the parent listing is visible and the published version matches. Deny direct client writes and unbounded lists. Keep chronological schedule queries separate from round-order queries so null dates do not hide unscheduled fixtures. Add only indexes actually used by the queries. Test with the emulator and verify hosted indexes separately.

### E3. Command contracts and scheduling

Use the existing /sports/{sport} prefix. Require verified identity, active profile, a current role or grant and an actor-scoped idempotency key. Derive ownership and winner on the server. Check authorization before receipt replay. Reject key reuse with a different target or payload. Use bounded retries with randomized backoff.

| Proposed command | Input and authority |
| --- | --- |
| POST tournaments/{event}/draw | Existing bodyless organizer command. Extend the Flutter transport to support a genuinely empty request body. |
| POST tournaments/{event}/publishBracket | Organizer provides expected event revision and bracket version. Return published fixture count. |
| PUT matches/{match}/schedule | Organizer provides match version, bracket version, start, end and playing area. Return canonical UTC times and new version. |
| PUT matches/{match}/scorer | Organizer sets or revokes a verified assignment with expected version. Use a scoped invite or approved candidate record. No public user search. |
| POST matches/{match}/start | Assigned scorer provides expected version. Validate event, opponents, locked squads and current grant. Organizers need their own explicit assignment to score. |
| Internal finalize and correct commands | Consume a trusted score record and expected versions. Correction requires organizer authorization, reason and a validated replacement result. No raw winner input. |
| GET operations/{key} | Extend the current registration-only lookup to these operations with fresh authority checks. Return committed outcome or unknown. Never expose another actor's receipt. |

Use the event zone for display and store UTC instants. Require start at or after event start, end after start, and no overlap on the normalized playing area or for a known team. Allow one slot to end exactly when the next starts. Require every scheduled predecessor to finish before its successor starts. Check both directions when moving a match. If a predecessor is unscheduled, flag the dependency and block start until resolved. Reject moves after play begins. Show affected fixtures before any reschedule. Never silently cascade changes.

### E4. Result acceptance and advancement

1. Load actor, grant, receipt, event, current match, pinned entries, authoritative score revision and destination before writing. Validate sport and version boundaries on every retry.
2. Ask the sport validator for a terminal outcome for the two resolved sides. Reject stale, incomplete, contradictory, tied or undecided results. Derive the winning side from the validated outcome.
3. Verify the destination's original source reference points back to this match and designated side. Require an empty slot or a proven replay. Preserve the opposite side, including concurrent changes. Retry a transaction conflict with fresh destination data.
4. Atomically append the result, finalize the match, advance the winner, update readiness and private and published summaries, and write the receipt and audit. Avoid using unrelated event counters as client preconditions for independent semifinals.
5. For the final, verify all required matches are finished. Store champion, runner-up, completed time and source revision together. No further starts or ordinary corrections are allowed.

| Sport | Required terminal evidence | Dedicated Flutter presentation |
| --- | --- | --- |
| Football | Finished regulation, configured extra time when applicable and a resolved shootout when required. Keep shootout goals separate. | Regulation and extra-time score, penalty line, side size and half length. |
| Cricket | Valid completed innings or successful chase, reconciled runs, wickets and legal balls, and a resolved Super Over when required. | Both innings, overs derived from legal balls, target and winning margin in runs or wickets. |
| Basketball | Completed quarters and enough completed overtime periods to resolve the tie. Period totals must reconcile. | Quarter and overtime splits, final points, configured quarter length and foul limits. |
| Volleyball | Legal completed sets using target, margin and decider rules. Stop when the required majority wins. | Sets won and individual set points, including the deciding set. |

Keep validators behind separate sport modules. A test adapter supplies fixture evidence only inside the emulator test harness. The normal command returns scoring_unavailable for any sport without its real validator. A simulated champion must never appear as an official production result.

### E5–E6. Corrections, integrity and tests

Allow a reviewed correction only before dependent play starts and before tournament completion. Append a new result revision, preserve the old one and audit the reason. Replace the matching destination side only when its source revision still matches. Recheck schedule conflicts and invalidate any affected lineup preparation. Reject a correction racing with downstream start. Escalate later disputes for operator review.

Add a read-only consistency report for missing links, count mismatches, unpinned rosters, duplicate entrants, stale projections and incorrect champions. Never repair records automatically. Exercise anonymous, suspended, unverified, revoked, unrelated and cross-sport actors, including all 12 ordered sport mismatches with reused IDs. Test lost responses, duplicate keys, simultaneous semifinals, retries of a final, schedule collisions, abandoned matches, stale corrections and visibility withdrawal.

## 4F — Flutter integration and Android acceptance

| Step | Work | Acceptance check | Hours |
| --- | --- | --- | --- |
| F1 | Extend bracket models, repository, command transport and scoped controllers. | Decode initial, scheduled, advanced and completed brackets. No state leaks during account or sport changes. | 4–6 |
| F2 | Organizer draw review, publication, schedule editor and scorer management. | One irreversible generation action. Refreshes restore committed state. Scheduling conflicts give actionable errors. | 5–8 |
| F3 | Public and participant bracket, schedule, match details and champion screens. | All four sports show real teams, byes, pending opponents and sport-specific outcomes. | 5–8 |
| F4 | Finish 4D recovery, offline handling, navigation and accessibility checks. | No false confirmation or double submission after disconnection, restart or logout. | 3–5 |
| F5 | Run four end-to-end pilots, regression, Android builds and evidence capture. | Record test totals, screenshots, timings, failed cases, fixes and open release gates. | 5–8 |
| | **4F total** | | **22–35** |

### F1. Flutter boundaries

- Extend lib/sports/bracket.dart with immutable graph slots and independent resolved participants. Validate the published fixture count and version before displaying a complete bracket. Show a loading state for partial stream updates and an explicit error for inconsistent data.
- Extend repository.dart and commands.dart with typed outcomes, bodyless draw submission, schedule changes, scoped reads and operation lookup. Keep one pending key per actor, sport, target and request fingerprint. Persist minimal recovery metadata without player lists or credentials.
- Scope controllers to account, sport, tournament and bracket version. Cancel subscriptions on disposal, sign-out, permission changes or sport switch. Discard late responses from older sessions. Reuse existing 4D registration components.
- Update home.dart, management.dart, schedule.dart and active routes. Retire the preview score assumption for unscheduled matches. Do not reconnect legacy tournamentMatches or the old dashboard.

### F2. Organizer journey

1. Open a closed event. Show frozen count and public team names, insufficient-entry guidance and any integrity hold. Do not expose other owners' player lists.
2. Confirm one-time generation with team count, draw method, expected playable matches and byes. Disable repeated taps. On uncertain response query the receipt and current draw before offering a retry.
3. Inspect rounds privately, then explicitly publish. Display which fixtures remain unscheduled. Keep generation, publication and scheduling as separate actions.
4. Choose match, event-local date and time, end time and playing area. Show predecessor and successor constraints. On stale version reload the latest fixture without overwriting another organizer action.
5. Assign or revoke an eligible scorer. Show current permission and status. Hide start and score controls when unsupported. Clearly label simulated results in test builds.

### F3–F4. Participant and spectator journey

- Event detail offers overview, bracket and schedule. Signed-in participants also see their registration and locked squad. Keep registration history private. Public access follows the listing's visibility.
- Default to a vertical round list with accessible round headings. Offer an optional horizontal bracket on wider devices. Label pending slots as Winner of Semifinal 1 or equivalent. Show byes as advancement notes. Never render an empty opponent as a played match.
- Show dates in the event zone and a separate unscheduled group. Link each card to the correctly scoped match. Render the appropriate sport summary, winner, progression and final champion. A missing score is displayed as pending.
- Retain the 4D team chooser, selection and history. Add visible pending-operation recovery after restart, retry or refresh choices, cached-data warnings, and a route to team creation when no eligible team exists. Keep destructive confirmations explicit.
- Test narrow layouts, long names, large text, screen-reader order, contrast, dark mode, reconnects, interrupted submissions, rapid taps, expired sessions and account switching. Never communicate winner or lock state by color alone.

### F5. Acceptance matrix

| Pilot | Teams | First-round byes | Played matches | Critical check |
| --- | ---: | ---: | ---: | --- |
| Football | 3 | 1 | 2 | Bye and penalty decision |
| Cricket | 5 | 3 | 4 | Chase, legal-ball display and Super Over |
| Basketball | 8 | 0 | 7 | Concurrent semifinals and overtime |
| Volleyball | 16 | 0 | 15 | Full bracket and deciding set |

Use independent organizer, participant and scorer identities. One active registration per owner requires distinct participant accounts for all entrants. Automate fixture setup through trusted registration commands. Exercise at least two clients for concurrency and permission revocation. The four pilots should produce 28 playable matches and four simulated champions. Also test 0 and 1 blocked entrants, a two-team final and every entrant count from 2 through 16 for every sport in domain tests.

Run Flutter analysis, Flutter tests, strict TypeScript checks, backend domain tests, Firestore rules tests, emulator API tests, Android debug and release builds. Capture query counts, transaction reads and writes, retries, payload sizes and elapsed times for the largest draw and publication. Update DAILY_LOG.md, IMPLEMENTATION_TRACKER.md, DATABASE_SCHEMA_V2.md, AUTHORIZATION.md and backend/README.md.

## Sequence, checkpoints and release boundary

1. First checkpoint: three-team football through real 4D registration, closure, one draw, private review, publication, one bye, two scheduled matches and simulated championship. Replay the final and prove that the champion and receipts remain consistent. Do this before expanding the UI.
2. Complete all four backend adapters and test traces, then finish the organizer screens and public readers together. Run the four pilots after privacy tests pass.
3. Budget **48–74 focused hours**, approximately **8–13 working days at six focused hours per day**. Re-estimate after the football checkpoint. This includes local verification and recovery work. It excludes live scoring engines, production hosting, payments, signing and Play Store submission.
4. Release A still requires authoritative scoring for all four sports, production identity and command hosting, scheduler and index verification, monitoring, physical-device validation, Android tooling upgrades, account deletion, privacy disclosures and release signing.
