# Stage 5H — Final tournament and scoring stabilization

**Status — Verified locally.** Scope covers the local Flutter app, command backend, emulator rules and tests for football, cricket, basketball and volleyball. Start from [Stage 5G](STAGE_5G_STABILIZATION.md). Hosted deployment, production credentials, signing, account deletion and moderation remain separate release work.

## Outcome and design decisions

A spectator can trust the public timeline after a correction. A scorer can find an old play and repair a live mistake. An approved event organizer can investigate a paused match or preview and commit a correction to an eligible finalized result. The sport engine determines scores, statistics and winners. Keep each sport under its own sports/{sport} root with its own editor, rules and fixtures.

- Preserve immutable events, result revisions and frozen roster identities. Keep the public fixture small. Do not copy rosters or audit history into it.
- Keep live editing and finalized corrections separate. Review freezes scoring. Resumption preserves the existing score and clock. A completed tournament or started successor blocks ordinary corrections. The UI should explain the block and show the current result.
- Use the existing version, resultRevision and idempotency mechanisms. Preview never advances a team or reserves a fixture. Commit reruns every check in a transaction.
- Assume fictional data. Regenerate incompatible local fixtures through deterministic seed scripts. Do not reset any shared database. No wholesale schema rewrite.
- Estimates below are engineering hours for one developer familiar with the project. Re-estimate after the replay and transaction budget tests. The earlier 31–47 hour estimate did not separately budget a server preview, position-preserving corrections and long-match validation.

## Work order

| Work | Hours | Depends on | Deliverable |
|---|---:|---|---|
| H0 Baseline and regression examples | 2–3 | 5G | Reproducible failures and contract decisions |
| H1 Public/private separation | 2–4 | H0 | Canonical documents inaccessible to clients |
| H2 Replay and timeline consistency | 6–10 | H0 | One validated replay and projection implementation |
| H3 Private history | 4–7 | H1, H2 | Authorized cursor pagination and history UI |
| H4 Review and advancement safeguards | 4–6 | H2 | Review context and transaction guards |
| H5 Organizer corrections | 10–16 | H2–H4 | Preview, commit and four sport editors |
| H6 Refresh and session reliability | 3–5 | H0, integrate after H5 | Safe refresh and retry behavior |
| H7 UI and accessibility | 3–5 | H3–H6 | Consistent states and usable controls |
| H8 Verification and handoff | 5–8 | All | Evidence and updated documentation |
| **Total** | **39–64** | | **Approximately 5–8 working days at eight hours per day** |

### H0 — Establish the baseline

1. Record branch, tracked and untracked source, dependency locks and existing local edits. Verify that backend, tools, rules, tests and sports sources are included in a reproducible checkout. Keep secrets and emulator artifacts out of source control.
2. Run the checks under H8. The last documented baseline is 183 backend unit, 54 API, 94 rules and 143 Flutter tests. Record discrepancies separately. Avoid treating the old total as a fixed target when replacing obsolete assertions.
3. Seed a four-team knockout per sport with two semifinals and a scheduled final. Add an unpublished draw, a bye, a revoked scorer, an unrelated organizer and a completed event. Reuse match IDs across different sports to exercise scope checks.
4. Capture failing cases first. Use two volleyball timeouts followed by a void of the first, an early cricket amendment after 20 or more later actions, and an organizer preview racing a downstream start. Record expected public rows, totals, winner and revision.

### H1 — Remove the legacy match fallback

**Files** — firestore.rules, lib/sports/home.dart, lib/sports/repository.dart, firebase-tests/access.mjs, firebase-tests/competition.mjs, firebase-tests/scoring.mjs, seed scripts and firestore.indexes.json.

1. Find all direct client reads of sports/{sport}/matches/{id}. Remove the legacy fixtures query and the pre-publication results list. Render registration details and a “Bracket not published yet” state for an event without a bracket.
2. Route published schedules, bracket cards and deep links through publicFixtures using tournamentId, sport and bracketVersion. Handle withdrawn listings and invalid links gracefully.
3. Deny client get/list/write on the canonical match even if its visibility was accidentally set to public. Retain the separately scoped assignment rule, including the former scorer's own inactive notice. Keep organizer fixture summaries private.
4. Update the demo fixtures and replace the anonymous canonical-read success test with denials. Retain positive coverage on the correct public path. Remove obsolete indexes only after confirming no reader needs them.

**Pass when** anonymous users, participants, scorers and organizers cannot read the canonical document directly. Public fixtures, stats and timelines remain readable only for matching published parents. Withdrawal hides them. Scorer revocation still exits the private screen.

### H2 — Make replay and displayed history agree

**Files** — backend/src/commands/scoring.ts, backend/src/domain/scoring/projection.ts, shared.ts and the four sport engines, backend/src/local/server.mjs, backend/test/integrity.test.ts.

1. Validate immutable records in append order before sorting. Check contiguous sequence, sport, match, tournament, schema, kind and payload. Every void must refer to an earlier active action. A replacement must pair with its void and preserve the original play position. Reject duplicates, missing parents, cycles and invalid references without writes.
2. Reuse the same ordering and sport validation for live void, amendment, finalization, correction and preview. Retain the appended sequence as the stable audit ID. Do not renumber historical documents.
3. Compute expected public fields for surviving actions starting from the earliest affected play. Compare with stored rows and patch only changed labels, period, side and void status. Preserve original timestamps and valid commentary. Hide or clear public commentary on invalidated plays. Never expose private reasons.
4. Define one convention for undo notices across all paths. Use kind=void for the notice, voided=true on the invalidated action, and keep notices visible but ineligible for commentary or editing. Check the existing voided=false spectator query. Describe amended entries using the original event number.
5. Recalculate score, live metadata, stats, removed player rows and public/organizer summaries together. Advance the match version once. Keep the public timeline in documented newest-record-first order while replaying replacements at their original play positions.
6. Complete transaction reads before writes. Measure worst-case reads, changed rows, write count, bytes and latency on an early correction in a 240-ball match. Keep the existing 100-change input guard. Count derived writes separately. If an operation cannot fit the supported transaction budget, reject it before mutation with an actionable error. Treat failure on an ordinary supported match as a blocker and redesign before sign-off.
7. Extend the consistency inspector beyond row counts. Compare sampled or complete replay output, active timeline rows, stats, result revision and downstream source revision. Keep inspection read-only.

**Pass when** the second volleyball timeout correctly shows one remaining after the first is voided, a valid cricket edit updates subsequent context, repeated amendments preserve play order, and an impossible replay leaves every document unchanged.

### H3 — Add authorized private history

**Files** — backend/src/local/worker.ts, backend/src/commands/scoring.ts, backend/src/authorization/matchAccess.ts, lib/sports/repository.dart, scoring_controller.dart and a new shared scoring history screen.

- Proposed GET /sports/{sport}/matches/{id}/history?beforeSeq=N&limit=20. Use an exclusive descending sequence cursor. Default to 20, cap at 30. Return matchVersion, rows and nextBeforeSeq. Validate malformed, negative and out-of-range inputs. Preserve the existing recent-20 initial response.
- Recheck verified identity, active profile, sport, tournament, publication and current organizer or scorer authority on every page. Reject stale page versions and restart the first page when history changes. Never trust client-supplied role or team IDs.
- Derive action eligibility from the full correction chain. A page containing play 4 must know whether play 240 voided it. Use a private per-event status projection maintained in the same transaction if needed to avoid scanning an entire match per page. Keep immutable event records unchanged.
- Return only authorized editor fields, event number, period, description, amendment/void references and allowed actions. Omit tokens, request keys and actor identifiers. Use a separate organizer-only read for private reasons and result revisions.
- Provide “Older events”, refresh, jump to event number and period navigation appropriate to each sport. Period filters must search beyond the loaded page. For indexed filtering, document the required indexes and add pagination tests.
- Reuse existing live amend and void commands for eligible actions. Disable editing during review and after finalization. Clear pages on sign-out, revocation or a sport/match change.

**Pass when** a scorer reaches an early over in a long match without loading the full history, page boundaries contain no gaps or duplicates, and a revoked user cannot load the next page or submit an edit.

### H4 — Complete reviews and protect advancement

**Files** — backend/src/commands/competition.ts, backend/src/domain/competition.ts, backend/src/commands/scoring.ts, lib/sports/bracket.dart, lib/sports/competition.dart and relevant rules tests.

1. Add the current reason, review timestamp and count only to the private organizer summary. Show the reason above the resolution input. Provide prior pause/resume entries through an organizer-authorized history read. Keep private fields out of public builders and scorer receipts.
2. Require the current version and a trimmed reason. Resume the same match. Preserve original startedAt, lineups, clock, score and event sequence. Clear the active reason after resolution and retain the audit record. Test repeated pauses and a double resume.
3. Extract a shared destination validator for live and simulated advancement. Verify the next link, original result revision, matching sport/event/bracket, expected destination side and permanent start history. Check schedule constraints using the same time and area rules as scheduling, excluding the destination's own reservation.
4. Re-evaluate eligibility of the new team and frozen roster. If a team changes, invalidate only preparation tied to the replaced side. Preserve the opposite slot, independent schedule data and legitimate grants. Update schedule references if they store team identity.
5. Race correction against start and against another correction. Allow only a serially valid result. A rejected correction must leave destination, schedule, result, stats and public versions untouched.

**Pass when** organizers understand why play stopped, spectators cannot retrieve private reasons, and no correction changes an already-started successor or completed championship.

### H5 — Build the finalized-result correction workflow

**Files** — backend/src/commands/scoring.ts, backend/src/authorization/{matchAccess,operationAccess}.ts, backend/src/local/worker.ts, lib/sports/{commands,repository,competition}.dart and new sport-specific correction editors.

#### H5a. Backend contract and preview

- Keep POST /sports/{sport}/matches/{id}/correct for commits. Add a proposed POST /sports/{sport}/matches/{id}/correctionPreview routed through the same organizer authorization and validation service. Preview is read-only and creates no receipt, revision or notification.
- Retain version, resultRevision, reason and correction with voidSeqs and appendActions. Add an optional replacements array of targetSeq/action pairs for edits at the original play position. Use the existing amendment representation internally. Reject overlaps, duplicate targets, empty changes and oversized requests. Count both generated records for a replacement.
- Return original and proposed score, winner, changed statistics, affected successor and side, current source and destination versions, and any blocking reason. Reject an invalid terminal state. Never accept a user-entered winner or totals.
- On commit, validate the exact proposal again. Bind the confirmation to the reviewed input and expected source/destination versions. If the destination changes or the draft is edited, require another preview. Preserve same-key receipt recovery for an already successful commit even after the original version advances.
- Write immutable events, a superseding result revision, audit reason, corrected timeline, stats, public and private summaries and eligible downstream changes atomically. Keep old revisions readable by the authorized organizer. Return a minimal receipt.
- Test missing rights, revoked approval, cross-sport reuse, conflicting revisions, duplicate confirmation, response loss, invalid score, completed tournament, started successor and stale preview.

#### H5b. Organizer experience

1. Add a finalized fixture action outside the current non-finalized controls. Show “Correct result” only to the approved organizer. Display an explicit locked explanation for completed tournaments or started successors.
2. Show the current revision and result. Let the organizer locate a play, choose replacement or removal and optionally append valid terminal actions. Reuse typed action builders with the original frozen player identities. Do not expose raw JSON.
3. Require a reason and run preview. Present the old and new result side by side, the affected next fixture, player-stat changes and any invalidated preparation. Support editing or cancelling without writes.
4. Lock duplicate confirmation while submitting. On version conflict refresh the history and require a new preview. On timeout use the same operation key. On permission loss clear the draft and close private dialogs.
5. After success refresh bracket, fixture, stats and history. Display the corrected revision and a public “Corrected” indicator without the private reason.

| Sport | Editor behavior | Mandatory regression |
|---|---|---|
| Football | Goal, own goal, card, substitution, period and shootout actions using eligible players | Reverse a semifinal winner and verify the correct final slot. Reject an invalid shootout order. |
| Cricket | Innings, delivery, extras, dismissal and player changes using the existing engine | Edit an early delivery and verify over, strike and bowling context. Reject a sequence with an ineligible batter. |
| Basketball | Scoring plays, fouls, substitutions and quarter/overtime actions | Change a scoring play that creates a tie. Reject finalization until the required overtime is valid. |
| Volleyball | Rally, service, timeout, substitution and set transitions | Change a rally near a set boundary. Verify service, rotation, set winner and decider eligibility. |

**Pass when** each sport has a real-engine emulator test and a Flutter organizer journey covering a valid correction, an invalid correction and a blocked downstream change. Demonstrate that preview and cancellation make zero persistent changes.

### H6 — Refresh, connectivity and session safety

**Files** — lib/sports/scoring/scoring_controller.dart, scoring_shell.dart, lib/sports/commands.dart and test/scoring_integrity_test.dart.

- Track the highest observed version, request generation and one pending refresh. Coalesce version bursts. Allow one active load and a bounded automatic follow-up if its response is behind. Stop retrying on denial, disposal or session change.
- Treat stale snapshots as read-only. Disable mutations until refreshed. Show last successful synchronization and explicit retry. Do not queue scoring writes offline. Clear sensitive state immediately on confirmed access loss.
- Keep permission invalidation separate from transient connectivity failures. Recheck identity after awaits. Ignore late responses, clear sensitive dialogs and check callback disposal.
- Test delayed replies, rapid updates, pause/resume during loading, double taps, reconnect after an unknown commit, app background/foreground, logout and another account signing in.

**Pass when** a newer version arriving during a load converges without manual intervention under normal connectivity. Persistent failures show a retry option with no busy loop or duplicate write.

### H7 — UI, accessibility and smaller issues

- Check all four scorer pages, organizer views and public tabs at narrow phone widths, large text and long team/player names. Test keyboard overlap, scrollable dialogs, focus order, screen-reader labels and controls distinguishable without color.
- Provide distinct loading, empty, offline, stale, denied, retry and success states. Show event-local time zones consistently. Keep unscheduled fixtures separate.
- Distinguish amended, voided and corrected entries. Standardize reason validation, irreversible-action confirmations and disabled controls during writes. Confirm timeline/stats refresh on fixture version changes and do not mix pages from two versions.
- Record screenshots of private review, locked correction, preview differences, restored connectivity and each sport's corrected scoreboard with fictional data.

### H8 — Verification and release handoff

Run from the repository root against fresh demo emulators. Use the project's pinned Firebase CLI or equivalent local executable. Run the emulator commands sequentially. The Android walkthrough needs a separately running local demo server and seeded emulator session.

~~~powershell
npm.cmd run check --prefix backend
npm.cmd test --prefix backend
$env:LOCAL_NODE_TEST='1'
firebase emulators:exec --project demo-arenaflow --only "auth,firestore" "npm.cmd run test:local --prefix backend"
firebase emulators:exec --project demo-arenaflow --only "auth,firestore" "node --test firebase-tests/firestore.mjs firebase-tests/access.mjs firebase-tests/competition.mjs firebase-tests/scoring.mjs"
flutter analyze --no-pub
flutter test --no-pub --reporter expanded
flutter build apk --debug --dart-define=USE_EMULATORS=true --no-pub
flutter build appbundle --release --no-pub
~~~

- Wire new API and rules test files into the documented commands or existing suites. Verify each new scenario actually runs. Keep all original behavior coverage except intentionally retired legacy access. Explain any changed baseline count.
- For each sport, run registration through champion publication with a bye, a mid-match review, a live correction, a finalized semifinal correction and a rejected correction after the final starts. Use separate organizer, scorer and spectator sessions. Verify all twelve ordered cross-sport mismatches and revoked access.
- Repeat the full T20 budget test including an early amendment and paginated history. Record reads, writes, elapsed time, replay duration and bytes. Keep publicFixtures below the existing 4,096-byte test threshold. Compare against the prior 1,560-byte fixture as a reference, not a fixed requirement.
- Run node backend/src/local/server.mjs --check against the populated demo emulator with its environment variables set. Inspect public documents for private fields. Capture evidence before shutting down temporary sessions.
- Update docs/AUTHORIZATION.md, docs/DATABASE_SCHEMA_V2.md, backend/README.md, docs/DAILY_LOG.md and docs/IMPLEMENTATION_TRACKER.md. Record remaining limitations and test evidence. Keep each work package independently reviewable.

## Exit checklist

- [x] Canonical reads denied even for incorrectly marked public matches. Public projections and scoped assignments still work.
- [x] All four sports have a verified organizer preview and commit flow with private revision history.
- [x] Corrected timeline, stats, winner and downstream slot match replay. Failed operations leave no partial state.
- [x] Old events are reachable securely. Review reasons remain private. Revocation clears private state.
- [x] Race, recovery, accessibility, cross-sport and long-match checks pass.
- [x] Analyzer, TypeScript, automated suites, Android builds, emulator walkthroughs and consistency checks pass with recorded evidence.

**Handoff** — Proceed to Stage 6 staging infrastructure only after these checks pass or a specific exception is documented and accepted. A successful local release build alone does not verify hosted commands, production signing or Play Store readiness.
