# ArenaFlow Stage 5H — Remaining Work & Fix Plan

**Status:** Proposal / planning only — no code changed yet.  
**Context:** ~80–85% of [STAGE_5H_IMPLEMENTATION_PLAN.md](STAGE_5H_IMPLEMENTATION_PLAN.md) is already implemented in the codebase (`matchAccess.ts`, `operationAccess.ts`, `advancement.ts`, `projection.ts`, `/history`, `/correctionPreview`, `confirmation` binding, `action_editor.dart`, `play_history.dart`, `integrity.test.ts`, `stage_5h_test.dart`, and `scoring*.mjs` API coverage).  
**Goal:** Close every remaining partial item, bug, stale doc, test gap, and Android verification check required to mark **Stage 5H** complete and hand off cleanly to Stage 6.

---

## Summary & Effort Estimate

| Phase | Items | Est. hours |
|---|---|---:|
| **P1 — Backend & Rules Fixes (H1, H2, H4)** | Explicit public-visibility canonical denial test, `inspectCompetition` replay/stats/downstream check, T20 early-amendment + `/history` budget test | 2.5–3.5 h |
| **P2 — Flutter Fixes & Polish (H1, H4, H5, H6, H7)** | Remove legacy `FixturePage` route, keep `reviewHistory` visible after resolution, add public `"Corrected"` badge, harden `ScoringController` coalescing refresh (`_generation` + `_pendingRefresh`), show `lastSync`, add `PlayHistory` / `action_editor` narrow-screen `320px + 1.5x` dark tests | 2.5–4 h |
| **P3 — Full Verification & Pixel 8a Walkthrough (H7, H8)** | Run complete H8 matrix (`tsc`, backend unit, `test:local`, `firebase-tests`, `flutter analyze`, `flutter test`, debug APK, release AAB), `server.mjs --check`, capture `screenshots/day5h/` | 2–3 h |
| **P4 — Documentation Sync (H8)** | Fix stale `AUTHORIZATION.md` line 15 + sync `DATABASE_SCHEMA_V2.md`, `backend/README.md`, `STAGE_5H_IMPLEMENTATION_PLAN.md`, `DAILY_LOG.md`, `IMPLEMENTATION_TRACKER.md` | 1–1.5 h |
| **Total** | | **8–12 h (~1–1.5 days)** |

---

## P1 — Backend & Rules Gaps to Finish

### 1.1 H1 — Strengthen canonical `matches/{id}` denial test
- **Current state:** `firestore.rules` lines 121–123 already set `allow read, write: if false;` on `sports/{sport}/matches/{id}`, and `firebase-tests/competition.mjs` line 119 checks `other` against a `visibility: "private"` doc.
- **Gap:** No test explicitly sets `visibility: "public"` on a canonical `matches/{id}` doc and verifies **anonymous, participant, scorer, and organizer** are all denied (`403`), nor verifies `assignments` inactive revocation read after reassignment alongside canonical denial.
- **Fix in `firebase-tests/competition.mjs`:**
  - Temporarily set `visibility: "public"` on `matchPath` after publishing `listingPath`.
  - Assert `403` for `null` (anon), `other` (participant), `scorer`, and `org`.
  - Restore `visibility: "private"` and re-assert `publicFixtures/{id}` remains `200` and scoped `assignments` still behaves as designed.

### 1.2 H2 — Upgrade `inspectCompetition` beyond timeline count
- **Current state:** `backend/src/local/server.mjs` lines 235–239 only compare `timeline.count().get() !== m.eventSeq`.
- **Gap:** Does not verify replay output (`scoreSummary`, `periodLabel`, `winnerName`), active `timeline` labels/`voided` flags, `stats` rows, `results/{resultRevision}`, or downstream `resolved[side].sourceResultRevision`.
- **Fix in `backend/src/local/server.mjs` (read-only!):**
  - For each published match with `eventSeq > 0`:
    - Load `events` (100-doc chunks), `timeline`, `stats`, and pinned 4D registration snapshots.
    - Replay using `getScoringEngine(sport)` + `orderEventsForReplay` / `replayCorrection` (same domain helpers!).
    - Assert replayed `scoreSummary`, `periodLabel`, and `stats` count/totals match stored `publicFixtures/{id}` and `matches/{id}`.
    - Assert every `timeline` doc matches expected `voided` state and contains no private `reason`, `requestKey`, or `actorUid`.
    - For `status === "finalized"`: verify `results/{resultRevision}` exists and matches `winnerName` / `scoreSummary`; if `next` exists and `dest.resolved[next.side]?.sourceMatchId === fid`, verify `sourceResultRevision === m.resultRevision`.
  - Keep `inspectCompetition` strictly read-only (zero writes).

### 1.3 H2 — Expand T20 budget benchmark (`backend/test/scoring-cricket-budget.mjs`)
- **Current state:** Lines 178–181 only **void** ball `10.3` and immediately re-deliver; never exercises an **early amendment** after 20+ plays or paginated `GET /history`.
- **Fix in `backend/test/scoring-cricket-budget.mjs`:**
  - After both innings complete (240+ deliveries, `eventSeq ~ 280+`), call:
    1. `GET /history?limit=20` and follow `nextBeforeSeq` across 2+ pages (verifying zero gaps/duplicates and `limit <= 30`).
    2. Early-ball `POST /events/4/amend` (or `POST /correctionPreview` + `POST /correct` replacing ball 4 after 240+ later balls), confirming it either commits cleanly within the `<= 500` write guard or cleanly rejects with `409 correction_too_large` without mutating any doc.
  - Log `eventSeq`, `pubBytes` (assert `< 4096`), `matchBytes`, `amendMs`, `historyPageMs`, and `finalizeReplayMs`.
  - *(Note: inspect `reconcile` in `scoring.ts` lines 481–493 — it already skips unchanged rows; also verify in the test that `publicFixtures` stays `< 4 KB` after correction.)*

### 1.4 H2 — Verify `void` notice / `commentary` consistency edge case
- **Current state:** `scoring.ts` lines 934 & 1117 clear `commentary: null` on invalidated plays during `amend` and `correct`. Also check line 740 (`void` path) to confirm `commentary: null` is written on `targetSeq` during live `void`, and that `reconcile` checks/clears stray `commentary` on any `voided === true` row.
- **Action:** Verify lines 750–805 of `backend/src/commands/scoring.ts` during implementation; add assertion in `backend/test/scoring.mjs` (or `integrity.test.ts`) that voiding a commented play removes its public `commentary`.

---

## P2 — Flutter Fixes & Accessibility Polish

### 2.1 H1 — Remove dead legacy `FixturePage` & route
- **Current state:** `EventPage` in `lib/sports/home.dart` lines 378–380 no longer navigates to `/sports/{sport}/matches/{id}`, **but**:
  - `FixturePage` class still exists in `lib/sports/home.dart` lines 525–568 (reads canonical `${sport.root}/matches/$id`, which rules now deny).
  - `/sports/{sport}/matches/{id}` case still exists in `lib/core/routing/app_router.dart` lines 55–62.
- **Fix:**
  - Delete `FixturePage` from `lib/sports/home.dart` (confirm zero remaining references via search).
  - Remove the `['sports', final key, 'matches', final id]` branch from `lib/core/routing/app_router.dart` so invalid/old links fall through safely to `"Page unavailable."`.
  - Add a quick route test confirming `/sports/football/matches/foo` renders `"Page unavailable."` and `/sports/football/publicFixtures/foo` still opens `PublicFixturePage`.

### 2.2 H4 — Show `reviewHistory` even after review is resolved
- **Current state:** In `lib/sports/competition.dart` lines 853–873, `reviewHistory` is nested *inside* `rows.where((r) => r['id'] == f.id && r['reviewReason'] != null)`. Once an organizer resolves a review, `reviewReason` becomes `null`, hiding past review history!
- **Fix in `lib/sports/competition.dart`:**
  - Change the filter to `r['id'] == f.id && (r['reviewReason'] != null || ((r['reviewHistory'] as List?)?.isNotEmpty ?? false))`.
  - Only render `"Review N · reason"` and `reviewedAt` when `summary['reviewReason'] != null`.
  - Always render `"Previous review · reason → resolution"` entries for `summary['reviewHistory']` (visible strictly inside the private organizer view — never on `PublicFixturePage`).

### 2.3 H5 — Public `"Corrected"` indicator (no private reason)
- **Current state:** `PublicFixturePage` (`lib/sports/competition.dart` lines 975–1060) parses `f.resultRevision`, but displays no public indicator when a finalized result has been corrected (`resultRevision > 1`).
- **Fix in `lib/sports/competition.dart`:**
  - In the `PublicFixturePage` card header, when `f.status == 'finalized' && f.resultRevision > 1`, render an icon+text chip: `Icons.history_edu` + `'Corrected • Rev ${f.resultRevision}'`.
  - Never display `reason`, `reviewReason`, or `reviewHistory` on `PublicFixturePage`.

### 2.4 H6 — Harden `ScoringController` coalescing refresh & `lastSync`
- **Current state:** `lib/sports/scoring/scoring_controller.dart`:
  - Line 39 skips `load()` when `_fetching == true` or `busy == true`, and `_refresh(remaining = 2)` checks `_observedVersion` inside one call chain.
  - There is no explicit `_generation` counter to ignore stale responses after logout/reset, and `_pendingRefresh` isn't queued when a newer version arrives during `busy`.
- **Fix in `lib/sports/scoring/scoring_controller.dart`:**
  - Add `int _generation = 0;` (incremented in `_deny()` and `dispose()`). Drop any async response whose captured generation no longer matches.
  - Add `bool _pendingRefresh = false;`: when `_fixture` delivers `_observedVersion > version` while `loading || busy`, set `_pendingRefresh = true`, and drain it once in `finally` (bounded by retry limit so persistent failures stop cleanly with explicit retry and never loop!).
  - Expose formatted sync status (or reuse `lastSync` in `scoring_shell.dart` / scorer headers) so users see `"Synced HH:MM"` vs `"Stale — refresh to continue"`.
  - Add tests in `test/stage_5h_test.dart` (or `test/scoring_integrity_test.dart`) covering: newer version arriving while `busy`, late response discarded after `_deny()`, and persistent failure showing explicit retry without busy-looping.

### 2.5 H7 — Accessibility & narrow-screen tests for `PlayHistory` + `action_editor.dart`
- **Current state:** `test/stage_5h_test.dart` tests all 4 sports' preview/cancel/commit and locked flows at default viewport only (no `320px + 1.5x + dark mode`, no long names, no `PublicFixturePage` `"Corrected"` chip test, no resolved `reviewHistory` test).
- **Fix:**
  - Add widget tests in `test/stage_5h_test.dart` covering:
    - `PlayHistory` at `320px` width + `1.5x` text scale + dark mode with long team/player names (zero `RenderFlex` overflow!).
    - `action_editor.dart` dialog scrollability at `320px + 1.5x`.
    - `PublicFixturePage` shows `"Corrected • Rev 2"` when `resultRevision == 2` and never shows private reason.
    - Organizer card displays `reviewHistory` when `reviewReason == null`.
    - Legacy route `/sports/football/matches/x` shows `"Page unavailable."`.
  - Verify `PlayHistory` search/filter cancellation safety if popped mid-pagination (`!mounted || denied` already guards the loop; double-check `error` state cleanup).

---

## P3 — Full H8 Verification & Pixel 8a Walkthrough

1. **Sequential automated suite (from repo root, fresh emulators):**
   ```powershell
   npm.cmd run check --prefix backend
   npm.cmd test --prefix backend
   $env:LOCAL_NODE_TEST='1'
   firebase emulators:exec --project demo-arenaflow --only "auth,firestore" "npm.cmd run test:local --prefix backend"
   firebase emulators:exec --project demo-arenaflow --only "auth,firestore" "node --test firebase-tests/firestore.mjs firebase-tests/access.mjs firebase-tests/competition.mjs firebase-tests/scoring.mjs"
   flutter analyze --no-pub
   flutter test --no-pub --reporter expanded
   flutter build apk --debug --dart-define=USE_EMULATORS=true --no-pub
   flutter build appbundle --release --no-pub
   ```
2. **Seeded Pixel 8a walkthrough (`screenshots/day5h/`):**
   - Start Auth + Firestore emulators + `node backend/src/local/server.mjs` (with `TEST_SCORING` off) + Pixel 8a (`adb reverse` `8080`, `9099`, `8787`).
   - Capture screenshots covering:
     1. Organizer card showing active **private review reason**, then **resolved review history** (`01-review-active.png`, `02-review-history.png`).
     2. **Locked finalized result** explanation after downstream match starts (`03-locked-correction.png`).
     3. **Organizer correction preview diff** (original vs proposed score, winner, destination, updated stats) (`04-preview-diff.png`).
     4. **Corrected public scoreboard** showing `"Corrected • Rev 2"` badge with no private reason (`05-public-corrected.png`).
     5. **PlayHistory** pagination & search view on live/finalized match (`06-play-history.png`).
     6. **Stale / offline retry state** (stop command server briefly, tap refresh, confirm retry message, restart server, confirm recovery) (`07-retry-recovered.png`).
   - Run `node backend/src/local/server.mjs --check` against the populated demo emulator (must exit `0`).
   - Stop all temporary daemons cleanly (Firebase emulators, command server, Pixel 8a).

---

## P4 — Documentation Sync (H8)

1. **`docs/AUTHORIZATION.md`:**
   - **Fix stale line 15:** currently states `sports/{sport}/matches/{id}` is public-readable! Move it to denied (matching `firestore.rules` lines 121–123).
   - Document `publicFixtures/{id}/timeline` and `stats` (parent `publicFixtures` check, `limit <= 30`, read-only).
   - Document `GET /sports/{sport}/matches/{id}/history` and `POST /sports/{sport}/matches/{id}/correctionPreview`.
2. **`docs/DATABASE_SCHEMA_V2.md`:**
   - Add `reviewReason`, `reviewCount`, `reviewedAt`, `reviewHistory` (private organizer summary only).
   - Document `timeline` / `stats` projection fields and `resultRevision` / `confirmation` preview flow.
3. **`backend/README.md`:**
   - Document `/history`, `/correctionPreview`, `replacements`, `confirmation` token, updated `inspectCompetition` replay checks, and T20 early-amendment benchmark metrics.
4. **`docs/STAGE_5H_IMPLEMENTATION_PLAN.md`:**
   - Mark status **Verified locally** and check off all 6 exit checklist boxes.
5. **`docs/IMPLEMENTATION_TRACKER.md` & `docs/DAILY_LOG.md`:**
   - Record exact final test counts, T20 early-amendment budget numbers, build sizes, `screenshots/day5h/` links, and confirm Stage 5H complete (ready for Stage 6 staging infrastructure).

---

## Scope & Decisions to Confirm

1. **T20 early-amendment budget:** If amending ball 4 after 240+ deliveries fits inside Firestore's `500`-write transaction limit, assert commit succeeds; if `reconcile` detects `> 498` writes due to changed downstream ball labels, confirm whether rejecting cleanly with `409 correction_too_large` (zero partial writes) is acceptable or whether you'd like batching/chunking designed instead. *(Recommended: verify actual changed-row count first — our `reconcile` only writes changed rows!)*
2. **Legacy `/sports/{sport}/matches/{id}` route:** Confirm deleting `FixturePage` and that route outright (since rules already deny all reads on canonical `matches/{id}`).
3. **Public `"Corrected"` badge wording:** Confirm `'Corrected • Rev N'` (icon + text, no private reason).
