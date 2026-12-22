# Day 1 | 21 December 2026

Development branch `release/arenaflow-v2`. No remote database, Firebase settings, production signing, or published builds changed.

## Checks

| Check | Result |
| --- | --- |
| flutter test --no-pub --reporter expanded | 11 passed. Profile contract, email validation, credential cleanup, duplicate submission, safe errors, recovery, logout, session invalidation, signup form and access guards. |
| Auth and Firestore emulator suite | 16 passed using Firebase CLI 15.40.0 and a demo project. [Reproduction instructions](../FIREBASE_SETUP.md). |
| flutter analyze --no-pub | 0 errors, 0 warnings, 192 informational findings. Strict analysis still returns nonzero. |
| Android debug | Normal and emulator-specific APK builds succeeded. |
| Android release | Local AAB compatibility build succeeded. Signed with the existing debug configuration. Do not distribute. |
| git diff --check | No whitespace errors. |

## Follow-up

Remaining analysis items include 137 deprecated API uses, 39 print diagnostics, nine asynchronous context warnings and seven style findings. Prioritize context safety and log redaction. Verify the live rule posture independently, since emulator results say nothing about hosted access.

The initial device test identified a cleartext denial for the Android emulator host. Debug resources now allow HTTP to 10.0.2.2 only. Production remains on its original network policy.

## Pixel 7a smoke test

The read-only Android virtual device passed startup, participant signup, dashboard access, process restart with session restoration, sign-out and repeat login. The test used fictional data in demo-arenaflow. The debug network exception is absent from the merged release manifest. The emulator services and virtual device were stopped. No physical device or hosted account flow was tested.

[Login](../screenshots/day1/login.png) | [Signup](../screenshots/day1/signup.png) | [Participant](../screenshots/day1/participant.png)

## Day 2 | 21 December 2026

Local changes on release/arenaflow-v2. Both google-services.json copies parsed to the same content. Gradle uses the android/app copy. The root copy remains untracked. No package rename, signing change, remote deployment, billing action or production data change occurred.

- Flutter tests passed 20 of 20. Coverage includes resend cooldown, delivery failure recovery, verification on restart, restricted states, password reset validation and live role changes.
- Auth and Firestore emulators passed 57 of 57 tests using demo-arenaflow. The local operator tool requires both loopback emulator hosts and records decisions transactionally.
- Flutter analysis reported no issues. Removed debug print statements and updated deprecated color APIs, widget lifetime checks and dropdown initialization.
- Pixel 8a verification used a fictional email and the Auth emulator action code. The unverified gate survived process restart. The dashboard opened after verification. Verified restoration, sign-out, reset request confirmation and sign-in passed. No real email was sent. Password reset completion via a hosted email link remains untested.
- The first role test exposed a stale organizer dashboard after revocation. The listener now stays subscribed through changes and compares consecutive server snapshots. A regression test asserts one subscription across promotion and demotion. The BLoC releases its busy flag before asynchronous cleanup to permit immediate retries.

See [authentication](AUTHENTICATION.md), [authorization](AUTHORIZATION.md), [organizer workflow](ORGANIZER_WORKFLOW.md) and [operator testing](ADMIN_OPERATIONS.md).

### Final Android verification

Keeping the subscription alone failed the Android revocation check. The final implementation separates profile changes from Firebase identity reloads. It refreshes the ID token when verification changes, without forcing token rotation for a role update. The final isolated Pixel 8a run used a verified test identity and a pending fixture. It observed participant, approved organizer, revoked participant, suspended account and signed-out screens in sequence. The operator checked the server role after revocation. The previous device run separately verified form submission and pending review. The temporary emulator was stopped. No physical device was used.

[Verification](../screenshots/day2/verify.png) | [Password reset](../screenshots/day2/reset.png) | [Application](../screenshots/day2/organizer.png) | [Pending](../screenshots/day2/pending.png) | [Approved](../screenshots/day2/approved.png) | [Revoked](../screenshots/day2/revoked.png) | [Suspended](../screenshots/day2/suspended.png)

Debug APK and release bundle built successfully. The 53.5 MB AAB targets SDK 36 and still has the example package and debug signing. Flutter warns about future Gradle, Android Gradle Plugin and Kotlin support. No Play submission is authorized by this check.

## Day 3 | Four sports | 21 December 2026

The new dashboard loads mixed public event listings and scoped sport panels. The active sports repository uses bounded queries with document cursors. Switching sports disposes the previous panel. Organizer permissions participate in session identity. Changes to approvedSports reset protected screens. The old sports screens and BLoCs are disconnected and remain in source for reference.

All four sports support private team creation and renaming, jersey-based player additions, scoped organizer drafts and fixture previews. The local preset uses immutable jersey IDs 1 through 99 and at most 30 players per team. Roster selection checks size only. No edits to player records, registration writes, tournament publishing, official scoring, bracket advancement or hosted operations were added. Resolve player lifecycle and jersey reassignment before introducing roster snapshots.

### Local checks

- Flutter analysis reported no issues. All 53 Flutter tests and 88 Firebase emulator tests passed. These include the original 77 scenarios, twelve ordered sport mismatches with identical IDs, preset round trips, invalid roles and scores, dark draft forms, player forms at 1.5x text on a 320 logical pixel screen, atomic roster checks, subset approval, revocation and private fixture denial.
- A read-only Pixel 8a emulator displayed the mixed participant feed, a football and basketball organizer account, the football draft and each sport's fixture preview. The Android walkthrough used fictional data from the demo project. Automated form submission tests use a fake repository. Firestore write tests use the local emulator.
- [Home](../screenshots/day3/home.png) | [Draft](../screenshots/day3/draft.png) | [Football](../screenshots/day3/Football-score.png) | [Cricket](../screenshots/day3/Cricket-score.png) | [Basketball](../screenshots/day3/Basketball-score.png) | [Volleyball](../screenshots/day3/Volleyball-score.png)
- Hosted indexes, production read volumes, physical devices, external links and TalkBack remain unverified. Before release, finish the trusted backend, run a tournament in each sport and replace the example package and debug signing.
- The [individual scoreboard](../screenshots/day3/fixture.png) opened from the corrected football fixture after a clean emulator restart. The debug APK and 51.7 MB release AAB built locally with target SDK 36. The temporary Android device was stopped.

## Day 4A and 4B | Knockout generation and local API proof

The [TypeScript draw engine](../backend/src/domain/draw.ts) produces initial fixtures and a separate private manifest. The [Dart decoder](../lib/sports/bracket.dart) reads the same fixture examples. Every draw from 2 through 16 teams was simulated for all four sports. Three, five, eight and sixteen team examples are checked across both languages. An explicit seed order is deterministic. The local command uses a server shuffle and atomically commits only one draw.

Verification passed for 79 backend domain tests, 9 local transaction tests, 89 Firebase rules tests and 61 Flutter tests. TypeScript strict checking and Flutter analysis passed. The native Linux workerd smoke check passed separately in WSL. Both tested Windows workerd builds crashed before startup. The Firebase integration ran the same handler through Node 24, using emulator-only identity and REST bindings. No hosted services were changed.

A 16-team sample requested 20 document reads and 19 writes across 4 REST calls, with 20,694 request body bytes. One local run measured 257 ms for the first command and 28 ms for a replay. Concurrent test pairs took approximately 2–4 seconds. These timings include emulator overhead and exclude a real player snapshot workflow. They do not establish hosted latency, CPU or cost. See [repeatable checks](../backend/README.md).

Continue with stable player IDs and publication. Keep the official draw action disabled until the registration service freezes eligible entrants, the hosted runtime is validated and the app has a bracket view. No Android UI changed in this milestone.

## Stage 4C | 21 December 2026

Stable player IDs, transactional jersey reservations and archiving, full private draft editing, preview, publication, opening, closing and cancellation are implemented for the four sports. Public event details now come from allowlisted projections. The source tournament, private cancellation reason and roster stay protected. Use the [local setup](../backend/README.md) with fresh fictional data.

### Verification

- 70 Flutter tests, 79 TypeScript domain tests, 90 Firestore rules cases and 34 local integration tests passed, for 273 total. The Flutter analyzer and strict TypeScript checks passed. A separate Linux workerd smoke check passed. The management API integration used Node and Firebase emulators.
- The emulator contention scenarios for jersey and capacity races and for competing publish and cancellation each took about 4.3 seconds in the final run. These are test durations, not hosted performance measurements.
- The temporary Pixel 8a ran the football player add, jersey change, archive, draft create and edit, publication and open controls. The local HTTP client prepared and transitioned cricket, basketball and volleyball records. The organizer viewed all four rosters, editors and previews on Android. A second participant session opened all four public events. The local API closed and cancelled all four. The open participant view lost access and discovery emptied. The roster consistency check reported no discrepancies. The isolated device and local services were stopped.
- The device run used the initial working debug build. Minor follow-up changes to form data binding and deadline refresh were verified through the final build and Flutter checks. No physical device or hosted provider was tested. Android debug and release builds succeeded. The 52.4 MB AAB retains the example package and debug signing. Management writes are gated to debug emulator sessions. Registration is a preview. The closure job, registration writes, hosted operations and production signing are pending.
- The cancellation screen currently uses the same unavailable message as a connection failure. Retry keys are session-local. No previous jersey-based data was migrated.

[Player before edit](../screenshots/day4c/football-roster.png) | [Changed jersey](../screenshots/day4c/football-edit.png) | [Archive](../screenshots/day4c/football-archived.png) | [Cricket editor](../screenshots/day4c/cricket-draft.png) | [Basketball preview](../screenshots/day4c/basketball-preview.png) | [Volleyball details](../screenshots/day4c/volleyball-public.png) | [Discovery](../screenshots/day4c/participant.png) | [Removed event](../screenshots/day4c/withdrawn.png) | [After cancellation](../screenshots/day4c/after-cancellation.png)

## 2026-12-21 — Stage 4D local registration

Implemented free registration, sport-specific squad selection, version history, withdrawal, private organizer summaries, expiry, closure and draw handoff. [Verification and limitations](DAY_4D_FREE_REGISTRATION.md#9-local-verification-and-remaining-checks) and [Android evidence](../screenshots/day4d/).

Flutter analysis and strict TypeScript checks passed. All 343 tests passed across Flutter (101), backend domain (106), Firestore access (91) and emulator API (45). Two earlier contention failures prompted randomized retry delays. Final checks covered the last place, repeat submissions, deadline scan, concurrent closure and draws through 16 teams. Debug APK and release bundle (52.5 MB) built with Android tooling upgrade warnings. No production deployment or signing changes.

## 2026-12-21 — Stage 4E–4F local bracket publication, progression and UI

Implemented draw hardening (`fixtureSummaries`, `resolved`, `competitionStatus`, `bracketPublished`), explicit bracket publication (`publicFixtures`), normalized playing-area/team/dependency scheduling (`private/schedule`), scorer assignment/revocation + opt-in `scorerCandidates` volunteer flow, match start, gated finalize/correct (`501 scoring_unavailable` unless `TEST_SCORING=emulator`), abandonment review (`review`/`resolveReview`), read-only `inspectCompetition` check, extended `GET /operations/{key}`, Firestore rules/indexes, shared cross-language traces (`backend/test/traces.json`), and Flutter `LiveBracket`/`ScheduleView`/`OrganizerBracketPage`/`PublicFixturePage` UI.

### Verification

- **371 / 371 tests passed:** Flutter (114), backend domain (116), Firestore rules/access (93), emulator API (48: `local.mjs` 9, `management.mjs` 36, `competition.mjs` 3).
- `flutter analyze --no-pub`: 0 issues (fixed 6 info lints in `lib/sports/competition.dart`).
- `npm.cmd run check --prefix backend` (`tsc --noEmit`): 0 errors.
- Four-sport pilot matrix passed end-to-end on local emulators: football (3 teams, 1 bye, 2 matches, penalty shootout), cricket (5 teams, 3 byes, 4 matches, chase + Super Over), basketball (8 teams, 0 byes, 7 matches, concurrent semifinals + OT), volleyball (16 teams, 0 byes, 15 matches, deciding set) — **28 playable matches and 4 simulated champions**, `inspectCompetition()` clean for all four.
- Observed local 16-team draw metrics (`local.mjs`): 240 ms cold, 28 ms warm replay, 4 REST calls, 20 reads, 34 writes, 58,547 request body bytes (includes emulator overhead, not hosted CPU/latency).
- Fixes caught during verification: updated `test/competition_test.dart` (`Builder` context + `Winner of Semifinal 2` for 3-team bye seed layout) and `backend/test/competition.mjs` (`finDoc.resolved[semiDoc.next.side]` instead of assuming `home`).

### Remaining items before Release A / next pass

- Authoritative live scoring engines/UI for all four sports (finalize/correct remain gated to `TEST_SCORING=emulator`).
- Extra hardening items: `inspectCompetition` orphaned-assignment check, schedule overlap re-verification on winner advancement into pre-scheduled unrelated rounds, and hosted backend/scheduler/signing/App Check/deletion/Play Store gates.

### Stage 4E–4F wrap-up — Android builds, docs sync and Pixel 8a walkthrough

- Synced [DATABASE_SCHEMA_V2.md](DATABASE_SCHEMA_V2.md), [AUTHORIZATION.md](AUTHORIZATION.md) and [backend/README.md](../backend/README.md) with `publicFixtures`, `fixtureSummaries`, `private/schedule`, `scorerCandidates`, `assignments`, `results` and `resolveReview`.
- **Real bug caught & fixed during Pixel 8a walkthrough:** switching from the mixed `All events` feed into a sport filter triggered a Flutter `GlobalKey` ink-renderer collision inside `SportsHome`'s `ListView` (`lib/sports/home.dart`). Keyed both branches (`Column(key: const ValueKey('all-sports'))` vs `Column(key: ValueKey(sport))`); verified rapid switching `Volleyball → Cricket → Football` with zero crash.
- Re-ran `flutter analyze --no-pub` (0 issues), `flutter test --no-pub` (114/114 passed), `flutter build apk --debug --dart-define=USE_EMULATORS=true --no-pub`, and `flutter build appbundle --release --no-pub` (**52.7 MB**, still example package + debug signing with expected Gradle/AGP/Kotlin upgrade warnings and cross-drive incremental cache warning).
- Live Android consistency check (`node backend/src/local/server.mjs --check`) exited `0` after generating the draw and publishing `Winter Draw Cup` directly from the Pixel 8a organizer UI.
- Temporary Firebase emulators, command server and Pixel 8a virtual device were stopped cleanly.
- [Home](../screenshots/day4ef/01-home.png) | [Champion overview](../screenshots/day4ef/02-champion-overview.png) | [Football bracket](../screenshots/day4ef/03-football-bracket.png) | [Football schedule](../screenshots/day4ef/04-football-schedule.png) | [Public match](../screenshots/day4ef/05-public-match.png) | [Basketball 8 bracket](../screenshots/day4ef/06-basketball-bracket.png) | [Organizer closed](../screenshots/day4ef/07-organizer-closed.png) | [Private review](../screenshots/day4ef/10-private-review.png) | [Published](../screenshots/day4ef/12-published.png) | [Schedule dialog](../screenshots/day4ef/13-schedule-dialog.png) | [Scorer dialog](../screenshots/day4ef/14-scorer-dialog.png)

## 2026-12-21 — Stage 5A–5B shared foundation and Football live scoring

Implemented event-sourced scoring foundation (`backend/src/domain/scoring/shared.ts`, `index.ts`, `commands/scoring.ts`), complete Football reducer (`backend/src/domain/scoring/football.ts`: goals, own goals crediting opponent without assist, yellow/2nd-yellow-red cards, substitutions, regulation → extra time → best-of-5/sudden-death penalty shootout kept separate from regulation totals, deterministic void replay), worker routes (`GET scoringState`, `POST lineup`, `POST events`, `POST events/{seq}/void`, `POST commentary`, real `finalize`/`correct`), read-only visibility-gated `publicFixtures/{id}/timeline` and `stats` rules/indexes, and Flutter `ScoringController`, `MatchTimelineTab`, `MatchStatsTab`, `FootballLiveScorerPage`, and updated `PublicFixturePage`.

### Bugs caught & fixed during Stage 5A–5B verification

- **Firestore REST empty-map decoding (`backend/src/local/store.ts`):** empty maps returned `{ mapValue: {} }` without `fields`; fixed `fields(v.mapValue.fields ?? {})`.
- **Real football start gating (`backend/src/commands/competition.ts`):** allowed `start` when `TEST_SCORING === "emulator" || hasLiveScoringEngine(sport)`. Updated `backend/test/competition.mjs` `scoring_unavailable` test to verify `cricket`.
- **Small-screen overflow & async context (`lib/sports/scoring/football_scoring.dart`):** replaced `Row` minute/stoppage steppers with `Wrap` (fixing a 74px overflow on 320px width + 1.5x text scale) and captured `Navigator.of(this.context)` before awaiting `finalize()`.

### Verification

- **380 / 380 tests passed:** backend domain (120), Firestore rules/access (94), backend emulator API (49: `local.mjs` 9, `management.mjs` 36, `competition.mjs` 3, `scoring.mjs` 1 — full real Football lifecycle with `TEST_SCORING` off, competing scorer race `[200, 409]`, own-goal void, commentary, correction before/after completion, shootout clinch, `inspectCompetition()` clean), Flutter (117).
- `tsc --noEmit`: 0 errors. `flutter analyze --no-pub`: 0 issues.
- Next sub-stages: **5C Volleyball**, **5D Basketball**, **5E Cricket**, **5F Pixel 8a pilots + read/write budget measurement**.

## 2026-12-21 — Stage 5C Volleyball live scoring

Refactored `backend/src/commands/scoring.ts` to dispatch exclusively through a typed `ScoringEngine<TState>` registry in `backend/src/domain/scoring/index.ts`. Implemented the pure Volleyball reducer (`backend/src/domain/scoring/volleyball.ts`: `awaitingFirstServe` → `setInProgress` ↔ `betweenSets` → `readyToFinalize`, clockwise side-out rotation, strict server-only `ace` and losing-side `error` attribution, libero excluded from standard rotation/sub, max 2 timeouts/team/set resetting each set, deuce/margin/decider checks, immediate clinch stop `409 period_closed`, void replay, allowlisted `liveMeta`), wired `lib/sports/scoring/volleyball_scoring.dart` (`VolleyballLiveScorerPage`), and updated `lib/sports/competition.dart` (`PublicFixturePage` now supports `hasLiveScoring` for Football and Volleyball with icon+text serving indicator and set-by-set chips).

### Bugs caught & fixed during Stage 5C verification

- **Firestore nested-array rejection (`completedSets`):** Firestore rejects nested arrays (`[[21, 0]]`) with `INVALID_ARGUMENT` (surfaced as `503 store_unavailable` on the 21st rally closing Set 1). Converted `completedSets` to `{ home, away }[]` across `volleyball.ts`, `volleyball-scoring.test.ts`, `volleyball_scoring.dart`, `competition.dart`, and `scoring_volleyball_test.dart`.
- **Small-screen overflow (`320px + 1.5x`):** wrapped the serving-indicator `Text` in `Flexible` in `volleyball_scoring.dart` (fixing a 114px `Row` overflow) and `competition.dart`.
- **Lazy `ListView` widget assertion (`test/scoring_volleyball_test.dart`):** scrolled `Finalize match` into view with `scrollUntilVisible` after tapping `+1 Spikers`.

### Verification

- **Re-run in 5C — 293 / 293 tests passed:** backend domain (`124 / 124`, incl. 4 new `volleyball-scoring.test.ts` suites), backend emulator API (`50 / 50`: `local.mjs` 9, `management.mjs` 36, `competition.mjs` 3, `scoring.mjs` 1, `scoring-volleyball.mjs` 1 — full real 3-team Volleyball lifecycle with `TEST_SCORING` off, competing race `[200, 409]`, unassigned `403`, void rally, timeout, sub, decider clinch, rally after clinch `409`, `inspectCompetition()` clean), Flutter (`119 / 119`).
- `tsc --noEmit`: 0 errors. `flutter analyze --no-pub`: 0 issues.
- Firestore rules (`firebase-tests/`): unchanged in 5C (94 / 94 verified in Stage 5B).
- Optional item deferred from plan: cross-language golden trace `backend/test/scoring-traces/volleyball.json`.
- Next sub-stages: **5D Basketball**, **5E Cricket**, **5F Pixel 8a pilots + read/write budget measurement**.

## 2026-12-21 — Stage 5D Basketball live scoring

Implemented the pure Basketball reducer (`backend/src/domain/scoring/basketball.ts`: `playing` ↔ `periodBreak`/`halfTime`/`awaitingOvertime` → `readyToFinalize`, `+1 FT`/`+2`/`+3` shots with no assist on FT or self-assists, rebounds, personal/period/total fouls, foul-out enforcement at `foulLimit` allowing sub-out and blocking re-entry, flat `config.timeouts` cap, Firestore-safe `{ home, away }[]` `quarters`/`overtimes` arrays, manual clock `0..maxPeriodSeconds`, OT tie-break validation, deterministic void replay, exact 6-key `BasketballScore` projection, allowlisted `liveMeta`) and registered it in `backend/src/domain/scoring/index.ts` (extracting shared `validateSimpleLineup` for Football and Basketball; zero changes needed to `commands/scoring.ts`, `worker.ts`, `firestore.rules`, or `firestore.indexes.json`). Added `lib/sports/scoring/basketball_scoring.dart` (`BasketballLiveScorerPage`) and updated `lib/sports/competition.dart` (`switch (widget.sport)` dispatch with Basketball team fouls, timeouts remaining, and quarter/OT chips).

### Verification

- **Re-run in 5D — 300 / 300 tests passed on the first run:** backend domain (`128 / 128`, incl. 4 new `basketball-scoring.test.ts` suites), backend emulator API (`51 / 51`: `local.mjs` 9, `management.mjs` 36, `competition.mjs` 3, `scoring.mjs` 1, `scoring-volleyball.mjs` 1, `scoring-basketball.mjs` 1 — full real 3-team Basketball lifecycle with `TEST_SCORING` off, competing race `[200, 409]`, unassigned `403`, void shot, rebound, foul-out + `422` play block + sub-out, timeout, tied Q4 `409` finalize block, OT 1 win, post-clinch `409`, `inspectCompetition()` clean), Flutter (`121 / 121`, incl. dark mode `320px + 1.5x` `BasketballLiveScorerPage` tests).
- `tsc --noEmit`: 0 errors. `flutter analyze --no-pub`: 0 issues.
- Firestore rules (`firebase-tests/`): unchanged in 5D (94 / 94 verified in Stage 5B).
- Optional item deferred from plan: cross-language golden trace `backend/test/scoring-traces/basketball.json`.
- Next sub-stages: **5E Cricket**, **5F Pixel 8a pilots + read/write budget measurement**.

## 2026-12-21 — Stage 5E Cricket live scoring (all 4 Release A sports live)

Implemented the pure Cricket reducer (`backend/src/domain/scoring/cricket.ts`) and registered it in `backend/src/domain/scoring/index.ts`, plus all agreed optional upgrades and audit fixes:
- **Core + audit fixes:** integer `legalBalls`, strike rotation (odd runs + end of over), `bowlerOvers` cap & no consecutive overs, `thisOver` kept visible until `selectBowler`, all 6 dismissals (`runOut` honors `crossed` & keeps completed runs), `noBall` counts boundaries/`batterBalls`, Super Over repeat loop keeping `score.innings == 2` anchored to regulation totals for `CricketScore.parse`, and `correct` zero-stat row deletion cleanup in `backend/src/commands/scoring.ts`.
- **O1–O6:** incremental `dirtyStats` comparison on `POST /events` (zero extra reads), 20-over T20 budget test (`scoring-cricket-budget.mjs`), cross-language golden trace (`backend/test/scoring-traces/cricket.json` decoded in both TS and Dart), `competition.mjs` updated while preserving the scorer-reassignment `403` security check (plus `501` unknown-sport domain test), quick `Undo #N` button in `cricket_scoring.dart`, and `validateCricketLineup` `extras` check (`captain`, `keeper`, `bowlers`).
- **D1–D7 & D9:** Free Hit after no-ball (`freeHitNext`, persists on wide/nb, blocks non-runOut wickets), split **Batting / Bowling** scorecard tables in `MatchStatsTab` (`scoring_shell.dart`), compact Fall of Wickets (`fallOfWickets`), Retired Hurt (`retire` action allowing return on later wicket), optional `widePenalty`/`noBallPenalty` config defaults (`0 | 1 | 2`), atomic `POST /events/{seq}/amend` with chronological replay ordering (`orderEventsForReplay` in `commands/scoring.ts` + `amendEvent` on `ScoringController`/`SportsRepository`), compact `overRuns` Manhattan bar visual on `PublicFixturePage`, and quick commentary template chips (`cricket_scoring.dart`). *(D8 DLS rain math stays explicitly deferred; abandoned/rain matches use `review` / `resolveReview`.)*

### Verification

- **Re-run in 5E — 310 / 310 tests passed:** backend domain (`133 / 133`, incl. 5 new `cricket-scoring.test.ts` suites), backend emulator API (`53 / 53`: `local.mjs` 9, `management.mjs` 36, `competition.mjs` 3, `scoring.mjs` 1, `scoring-volleyball.mjs` 1, `scoring-basketball.mjs` 1, `scoring-cricket.mjs` 1, `scoring-cricket-budget.mjs` 1), Flutter (`124 / 124`, incl. Dart `cricket.json` trace + dark mode `320px + 1.5x` `CricketLiveScorerPage` tests).
- **20-over T20 budget (`scoring-cricket-budget.mjs`):** `eventSeq=282` (240+ balls + mid-match void), `publicFixtures/{id}` = **1,558 bytes** (`< 4 KB`), `matches/{id}` = **5,404 bytes**, full `finalize` replay = **195 ms**.
- `tsc --noEmit`: 0 errors. `flutter analyze --no-pub`: 0 issues (removed dead pre-5E `scoring_unavailable` banner in `lib/sports/competition.dart`).
- Firestore rules (`firebase-tests/`): unchanged in 5E (94 / 94 verified in Stage 5B).
- Next sub-stage: **5F Pixel 8a 4-sport live pilots, APK/AAB rebuild & Release A hardening**.

## 2026-12-21 — Stage 5F cross-sport verification, Pixel 8a 4-sport pilots and Android builds

Added inline **Amend delivery** (`Icons.edit_outlined`) in `lib/sports/scoring/cricket_scoring.dart` wired to `controller.amendEvent(...)`, rebuilt debug & release Android artifacts, ran the full **404 / 404** test suite, and performed a live 4-sport Pixel 8a walkthrough against real local emulators with `TEST_SCORING` OFF.

### Real-device bug caught & fixed during Pixel 8a walkthrough

- **Firestore rules blocking real `timeline` & `stats` reads (`firestore.rules`):** `visiblePublicFixture(resource.data)` checked `data.visibility == 'public'` on the `timeline`/`stats` subdocuments themselves, which backend scoring writes do not duplicate (while `firebase-tests/scoring.mjs` had manually added `visibility: 'public'` on its synthetic fixtures). Real Android spectators received `PERMISSION_DENIED` on both tabs. Updated `timeline` and `stats` rules to validate `visiblePublicFixture(get(.../publicFixtures/$(id)).data)` against the **parent** public fixture document (stricter, zero extra indexes, immediately covers all 4 sports), updated `firebase-tests/scoring.mjs` to create the parent doc, and verified both **94 / 94** rules tests and live populated Cricket **Batting / Bowling** split scorecard & ball-by-ball timeline on Pixel 8a.

### Verification

- **404 / 404 total tests passing:**
  - `npm.cmd run check --prefix backend` (`tsc --noEmit`): 0 errors
  - Backend domain (`npm.cmd test --prefix backend`): **133 / 133**
  - Backend emulator API (`npm.cmd run test:local --prefix backend`): **53 / 53** (all 8 suites, incl. `scoring.mjs`, `scoring-volleyball.mjs`, `scoring-basketball.mjs`, `scoring-cricket.mjs`, `scoring-cricket-budget.mjs`)
  - Firestore rules/access (`firebase-tests/`): **94 / 94** (re-verified after `firestore.rules` fix!)
  - `flutter analyze --no-pub`: 0 issues; `flutter test --no-pub`: **124 / 124**
- **Android builds:** `build/app/outputs/flutter-apk/app-debug.apk` (`--dart-define=USE_EMULATORS=true`, 19.5s) and `build/app/outputs/bundle/release/app-release.aab` (**52.8 MB**, 59.6s, still example package + debug signing with expected Gradle 8.12 / AGP 8.9.1 / Kotlin 2.1.0 warnings).
- **Live integrity check:** `node backend/src/local/server.mjs --check` exited `0` across all 4 live seeded tournaments (`Monsoon Football Cup`, `Coastal Volley Cup`, `Hoops Night Cup`, `Premier Cricket Cup`).
- All temporary daemons (Firebase emulators, command server, Pixel 8a) stopped cleanly.
- [Launch](../screenshots/day5/01-launch.png) | [Home](../screenshots/day5/02-home.png) | [Football match](../screenshots/day5/03-fb-match.png) | [Football scorer](../screenshots/day5/04-fb-scorer.png) | [Volleyball match](../screenshots/day5/05-vb-match.png) | [Volleyball scorer](../screenshots/day5/06-vb-scorer.png) | [Basketball match](../screenshots/day5/07-bb-match.png) | [Basketball scorer](../screenshots/day5/08-bb-scorer.png) | [Cricket match](../screenshots/day5/09-cr-match.png) | [Cricket Batting/Bowling stats](../screenshots/day5/10-cr-stats.png) | [Cricket timeline](../screenshots/day5/10b-cr-timeline.png) | [Cricket scorer](../screenshots/day5/11-cr-scorer.png)

### Remaining before Play Store Release A

- Hosted backend deployment (Cloudflare Workers / Cloud Run decision + scheduler for deadline expiry)
- Android package rename (`com.example.arenaflow` → production ID), release keystore signing, and Gradle/AGP/Kotlin upgrade
- Hosted Firebase App Check registration & enforcement, account deletion flow, moderation/safety controls, privacy policy & Play Store disclosures, crash/analytics monitoring, and physical device QA.

## 22 December 2026 — Stage 5G

Implemented [the stabilization plan](STAGE_5G_STABILIZATION.md). Kept separate sport roots, engines and scoring screens. New draw inputs require exact frozen roster versions. Old demo fixtures without complete metadata may need fresh fictional entries. No hosted migrations or deployments ran.

The Pixel 8a emulator opened all four live scorers against local Firebase emulators. With a separate organizer session, football paused at 1–0 and resumed at 1–0 with the same two plays. The first revocation returned a store error while the private screen remained visible. After allowing scoped reads of the user's own inactive assignment, a repeat assignment and revocation succeeded. The private state request returned 403 and the app returned to the public fixture. The consistency inspector exited successfully. [Screenshots](../screenshots/day5g/) precede the last wording changes.

Release work remains open. The Android project still uses com.example.arenaflow and debug signing. Review the Gradle, Android Gradle Plugin and Kotlin warnings before store submission. Production commands, hosted access rules, physical devices, deletion and store disclosures remain outside this local verification.

Final checks passed with 183 backend unit tests, 54 emulator API tests, 94 rules tests and 143 Flutter tests (474 total). TypeScript checking and Flutter analysis passed. The T20 test produced 282 records and a 1,560-byte public fixture against a 4,096-byte limit. Debug APK and 52.8 MB release AAB builds succeeded.

## Stage 5H completion and verification — 2026-12-22

Completed the remaining Stage 5H gaps documented in [STAGE_5H_COMPLETION_PLAN.md](STAGE_5H_COMPLETION_PLAN.md):

- **Backend & Rules (P1):** Exported `orderEventsForReplay` from `backend/src/commands/scoring.ts` (verified live `void`, `amend`, and `correct` clear `commentary: null` on invalidated plays). Strengthened `firebase-tests/competition.mjs` to explicitly test `visibility: "public"` canonical `matches/{id}` denial (`403` for anon, participant, scorer, organizer). Upgraded read-only `inspectCompetition` in `backend/src/local/server.mjs` to verify `events`/`timeline` length, private-field leak checks, voided commentary clearance, full domain replay (`scoreSummary`, `periodLabel`, `stats` counts & totals), `results/{resultRevision}`, and downstream `sourceResultRevision`. Expanded `backend/test/scoring-cricket-budget.mjs` with paginated `GET /history?limit=20` across 2 pages and early-ball `POST /events/2/amend` after 240+ deliveries.
- **Flutter & Tests (P2):** Removed dead `FixturePage` (`lib/sports/home.dart`) and legacy `/sports/{sport}/matches/{id}` route (`lib/core/routing/app_router.dart`). Decoupled organizer `reviewHistory` from active `reviewReason` and added public `Corrected • Rev N` chip on `PublicFixturePage` (`lib/sports/competition.dart`). Hardened `ScoringController` with `_generation`, `_pendingRefresh` coalescing, and `syncStatus` (`lib/sports/scoring/scoring_controller.dart`). Added narrow-screen `320px + 1.5x` dark `PlayHistory` + `action_editor` test, legacy route denial test, and post-dispose stale-response test in `test/stage_5h_test.dart`.
- **Verification (P3):**
  - `npm.cmd run check --prefix backend` (`tsc --noEmit`): **0 errors**
  - `npm.cmd test --prefix backend`: **183 / 183 passed**
  - `backend` `test:local` (fresh emulators): **54 / 54 passed** (`T20 budget: eventSeq=284 pubBytes=1558 matchBytes=5441 historyPageMs=265 amendStatus=committed amendMs=369 finalizeReplayMs=223`)
  - `firebase-tests` (fresh emulators): **94 / 94 passed**
  - `flutter analyze --no-pub`: **0 issues**
  - `flutter test --no-pub --reporter expanded`: **155 / 155 passed**
  - **Total automated tests:** **486 / 486**
  - Debug APK (`USE_EMULATORS=true`): **184.8 MB** (`build/app/outputs/flutter-apk/app-debug.apk`)
  - Release AAB: **52.9 MB** (`build/app/outputs/bundle/release/app-release.aab`)
  - `node backend/src/local/server.mjs --check` against seeded Stage 5H emulator tournaments (resolved-review + Rev-2 corrected semifinal, unlocked finalized semifinal, active review hold, locked semifinal after Final started, live Cricket): **exit `0`**
- **Pixel 8a walkthrough (`screenshots/day5h/`):** `01-review-active.png`, `02-review-history.png`, `03-locked-correction.png`, `04-preview-diff.png`, `05-public-corrected.png`, `06-play-history.png`, `07-retry-error.png`, `07-retry-recovered.png`. Temporary emulators, server, and Pixel 8a were cleanly shut down after capture.
- **Docs (P4):** Synced `docs/AUTHORIZATION.md` (fixed stale line 15 canonical match rule), `docs/DATABASE_SCHEMA_V2.md`, `backend/README.md`, `docs/STAGE_5H_IMPLEMENTATION_PLAN.md` (marked Verified locally + 6/6 exit checklist items), `docs/IMPLEMENTATION_TRACKER.md`, and this log. Ready to proceed to Stage 6 staging infrastructure.

## Stages 6E and 6F — Database optimization & isolated scheduler — 2026-12-22

Implemented [STAGE_6E_6F_IMPLEMENTATION_PLAN.md](STAGE_6E_6F_IMPLEMENTATION_PLAN.md) locally (backend only, hosted cron triggers disabled). Full report in [STAGE_6E_6F_REPORT.md](STAGE_6E_6F_REPORT.md).

- **6E (Optimization & Budgets):** Added request-scoped PII-free `backend/src/core/metrics.ts`, wired optional `Env.metrics` into `core/store.ts` and forwarded it in `local/worker.ts`, reduced `GET /history` by 4 redundant registration/version reads (`50` → `46` lookups at `P=20`, strictly asserted), isolated `schedulerStore` OAuth scope to `datastore` only, evaluated `scoringState` / `events.action` / `operations.result` as staging field-exemption candidates, expanded `scoring-cricket-budget.mjs` (4-team semifinal so 101-target `POST /correct` hits `409 invalid_correction` cleanly + mid-ball amend + exact metrics), and added 4-sport `closure-budget.mjs` (football `N=0,1,2,3,8,16` + cricket/basketball/volleyball `N=2`).
- **6F (Shared Closure & Isolated Scheduler Worker):** Extracted `backend/src/jobs/expireTournament.ts` (UTC deadline checks, ambiguous-commit read-back, lease + fencing generation under `systemJobs/registrationExpiry`, `(registrationDeadline, __name__)` cursor, bounded due-retry pass with `markRetryResolved`, jittered retries, quarantine, systemic abort), added `retries` `COLLECTION_GROUP` index (**14** total in `firestore.indexes.json`), delegated `local/server.mjs` `expireDue()` to it via isolated `schedulerEmulatorEnv`, added explicit `systemJobs/**` `403` rules test in `firebase-tests/competition.mjs`, added `requireSchedulerIdentity` & `validateSchedulerQuery`, created `backend/src/hosted/scheduler.ts`, `scheduler-production.ts`, and `wrangler.scheduler.json` (`SCHEDULER_ENABLED: "false"`, no `fetch` handler), and extended `check-bundles.mjs`.
- **Verification (356 / 356 backend & rules + 4 / 4 bundles):**
  - `npm.cmd run check --prefix backend` (`tsc --noEmit`): **0 errors**
  - `npm.cmd test --prefix backend`: **205 / 205 passed** (incl. 10 `stage6ef.test.ts` tests covering due-retry recovery & 108-event equal-deadline pagination)
  - Emulator API (all 9 suites, fresh emulators): **56 / 56 passed** (`local` 10, `management` 36, `competition` 3, `scoring` 1, `scoring-volleyball` 1, `scoring-basketball` 1, `scoring-cricket` 1, `scoring-cricket-budget` 1, `closure-budget` 2; `T20 budget: eventSeq=286 pubBytes=1627 matchBytes=5510 stateLookups=10 deliveryLookups=11 deliveryWrites=9 deliveryCommitBytes=20962 historyLookups=46 historyPageMs=182 amendLookups=573 amendWrites=153 amendCommitBytes=89804 amendStatus=committed amendMs=203 midAmendStatus=committed midAmendMs=211 finalizeReplayMs=191`; `closure-budget.mjs` matched `3+5N` lookups & `4+2N` writes exactly: `N=16` → `83` lookups, `36` writes, `6` RPCs, `15,018 B` commit, `81 ms`)
  - `firebase-tests` (fresh emulators): **95 / 95 passed** (incl. `systemJobs/**` denial)
  - `npm.cmd run check:bundles --prefix backend`: **4 / 4 passed** (`arenaflow-api-staging` **147.42 KiB**, `arenaflow-api-production` **147.43 KiB**, `arenaflow-scheduler-staging` **49.12 KiB**, `arenaflow-scheduler-production` **49.13 KiB**)

### Stage 6E–6F audit fix pass — 2026-12-22
- Fixed `acquireLease` hardcoded `55_000` / `new Date()` to use injected `now` & `clock()`; added retry fairness (half-budget cap when `maxClosuresPerTick >= 2`, generation alternation at `1`) and superseded-revision resolution (`resolution: "superseded"`).
- Wired `metrics.authCalls` & `metrics.tokenExchanges` into `hosted/google.ts`, `security.ts`, `api.ts`, and `scheduler.ts`; tightened `validateSchedulerQuery` to allowlist query keys, `where.compositeFilter`, `orderBy`, and `select` fields.
- Added [scheduler-role.json](../backend/config/scheduler-role.json) (incl. `datastore.databases.get`, no `delete` / `firebaseauth`), `--expire <sport> <id>` local operator CLI in `local/server.mjs`, [baseline-6e.json](../backend/test/baseline-6e.json), `1,440` ticks/day idle cost model, and reconnect + rules `get()` spectator overhead in [STAGE_6E_6F_REPORT.md](STAGE_6E_6F_REPORT.md).
- Re-verified: `tsc --noEmit` **0 errors**, backend unit **209 / 209** (incl. custom lease clock, retry fairness, superseded retry, 260-event pagination + mid-sweep earlier event + malformed first page, `checkAccount` metrics), `closure-budget.mjs` **2 / 2** (**24 closures**: all 4 sports × `N=0,1,2,3,8,16` matching `3+5N` / `4+2N`), `management.mjs` **36 / 36**, and `check:bundles` **4 / 4** (`api` **148.69 KiB** / **45.37 KiB** gzip, `scheduler` **50.07 / 50.09 KiB** / **17.91 / 17.92 KiB** gzip). Remaining emulator suites (`local` 10, `competition` 3, `scoring*` 5) and `firebase-tests` (`95 / 95`) were unchanged and passed immediately prior (**360 / 360** total backend & rules).

## Stage 6G — Monitoring, alerts, maintenance, inspector & recovery drill — 2026-12-22

Implemented G1–G8 locally (zero hosted deployments or billing changes; `SCHEDULER_ENABLED: "false"`, `MAINTENANCE_MODE: "false"`, `MAINTENANCE_CHECK_DOC: "false"`). Deliverables: [OPERATIONS_RUNBOOK.md](OPERATIONS_RUNBOOK.md) and [RECOVERY_DRILL.md](RECOVERY_DRILL.md).

- **Monitoring (`backend/src/monitoring/`):** `redact.ts` (strict allowlist, low-cardinality route templates, safe error categories), `events.ts` (one terminal event per API request/scheduler run; sink failures swallowed), `alerts.ts` (6 alert categories, deduplication, recovery transitions, memory sink), `maintenance.ts` (env-var edge pause + opt-in `systemControls/maintenance` doc failing closed with `503 maintenance_paused`), and `inspector.ts` (pure Admin-SDK-free read-only inspector with `N-1` fixture check and live-match `inconclusive` guard).
- **Wiring:** Integrated into `hosted/api.ts`, `hosted/scheduler.ts`, `wrangler.json` (`MAINTENANCE_MODE` & `MAINTENANCE_CHECK_DOC`), and delegated `local/server.mjs` `inspectRoster`/`inspectCompetition` to `inspector.ts`. Added `backend/config/firestore.maintenance.rules` for pausing direct SDK writes.
- **Verification:**
  - `npm.cmd run check --prefix backend` (`tsc --noEmit`): **0 errors**
  - `npm.cmd test --prefix backend`: **214 / 214 passed** (incl. 5 new `stage6g.test.ts` suites; updated `environment.test.ts` for maintenance vars)
  - `npm.cmd run check:bundles --prefix backend`: **4 / 4 passed** (`arenaflow-api-staging` **156.01 KiB** / **47.75 KiB** gzip, `arenaflow-api-production` **156.01 KiB** / **47.75 KiB** gzip, `arenaflow-scheduler-staging` **53.70 KiB** / **19.07 KiB** gzip, `arenaflow-scheduler-production` **53.72 KiB** / **19.07 KiB** gzip)
  - Emulator tests re-run this pass: `recovery-drill.mjs` **1 / 1 passed** (`RECOVERY_DRILL: docs=30 sha256=4cac98f1f3d2 elapsedMs=3252 status=clean`), `firebase-tests` **95 / 95 passed** (incl. `systemControls/maintenance` denial), `competition.mjs` **3 / 3 passed** (4 full sport pilots via extracted `inspector.ts`).
  - Unchanged emulator suites from prior Stage 6E–6F runs: `local.mjs` (**10**), `management.mjs` (**36**), `scoring*.mjs` (**5**), `closure-budget.mjs` (**2**). Combined total: **366 / 366** backend & rules tests.

## Stage 6H (H1 preflight & runbooks) — 2026-12-22

Built read-only staging preflight tooling and H8 documentation templates (zero live deployments, zero billing changes, zero cloud secret/IAM mutations; production `arenaflow-2db49` excluded).

- Added `backend/src/config/preflight.ts`, `backend/test/stage6h-preflight.mjs` (`npm.cmd run preflight:staging --prefix backend`), `backend/test/stage6h.test.ts`, [STAGING_RUNBOOK.md](STAGING_RUNBOOK.md), and [STAGING_VERIFICATION.md](STAGING_VERIFICATION.md).
- Verification: `tsc --noEmit` **0 errors**, backend unit **217 / 217 passed**, `preflight:staging` reported `errors: []`, `readiness: "blocked"` with exact SHA-256 digests and 4 external blockers: `missing_staging_android_app_id`, `missing_api_controlled_route`, `staging_api_secret_not_provisioned`, `staging_scheduler_secret_not_provisioned` (plus warning `api_initial_maintenance_mode_is_false`).

### Stage 6H H3 — Controlled staging deploy — 2026-12-22
- Cleared all 4 external blockers at **₹0** cost (`arenaflow-2db49` untouched, billing off):
  - Registered `com.rudrapratap.arenaflow.staging` (`1:873498019005:android:1ab5f17af0afbcfdb523d4`) in `arenaflow-staging`, updated `backend/wrangler.json` (`MAINTENANCE_MODE: "true"`, staging-only `workers_dev: true`), `preflight.ts`, `environment.test.ts`, and `stage6h.test.ts` (**218 / 218** unit tests, `check:env` **6 / 6**, `check:bundles` **4 / 4**).
  - Created least-privilege IAM roles `arenaflowApiRole` (6 perms, no `list`) and `arenaflowSchedulerRole` (5 perms, no `delete`/`firebaseauth`) in `arenaflow-staging`, uploaded `FIREBASE_SERVICE_ACCOUNT_JSON` to both Workers via Wrangler (verified secret names only; local keys deleted).
- Deployed `firestore.indexes.json` (**14** composite indexes + `versions.players` exemption) to `arenaflow-staging` (locked rules still active).
- Deployed `arenaflow-api-staging` to `https://arenaflow-api-staging.rpsinghiiitr.workers.dev` (Version ID `6725e16c-8f75-48f9-859e-dab454901d1c`, **156.01 KiB** / **47.75 KiB** gzip, **Worker Startup Time: 3 ms**, `preview_urls: false`, `SCHEDULER_ENABLED: "false"`).
- Live smoke probes passed: `GET /health` → `200` (`cache-control: no-store`, `x-request-id: 37f0521f-90c3-459f-b4b4-df4e84b3ac87`, `{"status":"ok"}`), `GET /sports/football` → `404`, unauthenticated `GET /v1/sports/football/operations/freshkey1234567890` → `401`.
