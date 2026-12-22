# ArenaFlow Stage 4C — Player identity and tournament publication

**Status** — Implemented locally for the Android emulator. See [verification](DAILY_LOG.md) and [local backend instructions](../backend/README.md). Hosted operations, full registration and production credentials remain pending.

**Outcome** — A verified team owner can manage players without losing identity when jerseys change. An approved organizer can edit a private draft, preview exactly what participants will see, publish it, and manage availability. Participants can discover valid events across football, cricket, basketball and volleyball. Registration submission belongs to 4D.

## 1. Starting point and sequencing

| Current implementation | Consequence for 4C |
| --- | --- |
| Player documents use jersey numbers as IDs. The roster UI parses those IDs as integers. Team rules couple count changes to lastPlayerId. | Change the model, reader, writer, rules, seed data and tests together. Changing only the form breaks the roster. |
| Draft edits currently rename the event. Start dates default to midnight. | Add a full editor with local date, time, time zone and a registration deadline. |
| EventPage reads a source event once. Public discovery reads publicEvents. Fixtures are readable based on their own visibility. | Refresh open screens after lifecycle changes. Remove stale listing and fixture access on cancellation. |
| The Stage 4B Worker only handles a local draw command. Its identity and storage bindings run inside a test harness. | Build a reusable command layer and a local HTTP entry point before connecting Flutter buttons. |
| The draw prototype expects a closed event, confirmed registrations and private/drawInput. | Closing an empty event in 4C must never create registrations, fabricate a frozen input or enable a draw. |

Keep the existing Firebase project layout and four sport roots. Use fictional emulator fixtures. Because there is no real data, update the local fixture contract directly. Do not delete hosted records. Preserve all 238 existing test scenarios, replacing obsolete jersey-ID expectations with equivalent protections.

## 2. Proposed product decisions

- Keep 1–99 as the jersey range, with a 30-active-player team limit. Jerseys are unique per active team. A number may be reused after release. Archived players remain identifiable. Restore and bulk imports are outside this stage.
- Keep the current free single-elimination format with 2–16 teams. Show the event time zone on every date. Suggest Asia/Kolkata for new drafts and let the organizer confirm or change it. Store UTC instants and the IANA zone.
- Publication makes the event discoverable. Opening registration is a separate deliberate action. Before 4D, exercise opening and closing locally with a clear preview label. Keep public registration actions disabled in distribution builds.
- Freeze sport, rules, capacity, time, venue and format on publication. Review corrections before publishing. In 4C, a material change requires cancellation and a fresh draft. Do not silently reopen closed events.
- Permit organizer cancellation before play only while there are no confirmed entrants, no reservations and no committed draw. Once registrations exist, defer to a reviewed cancellation workflow. Preserve private history and record a reason.

## 3. Data contract

All paths in this table are relative to sports/{sportId}, except the shared publicEvents projection. Keep schemaVersion 2 and add explicit revision counters for concurrency. Reject legacy jersey-derived documents missing the new fields. Distinguish document revisions from competitive rulesVersion and bracketVersion.

| Record | Required change | Invariant |
| --- | --- | --- |
| teams/{teamId} | Keep ownerUid, sport, status, playerCount. Add rosterVersion and retire lastPlayerId. | Count equals active players. Every roster mutation increments rosterVersion exactly once. |
| teams/{teamId}/players/{playerId} | Permanent generated ID, displayName, role, jerseyNumber, sport, status, revision, createdAt, updatedAt, archivedAt when applicable | Team, sport, ID and creation time are immutable. Archive retains the last jersey as history. |
| teams/{teamId}/jerseyNumbers/{number} | Canonical decimal jersey key, playerId, updatedAt | Exactly one reservation per active jersey. No reservation for archived players. |
| tournaments/{id} | Add revision, timeZone, registrationDeadline, startsAt, rulesVersion, drawStatus and lifecycle timestamps. Preserve counters, format, venue and typed config. | Source of lifecycle truth. Private notes, actor IDs beyond required ownership, audit data and registration IDs stay outside public documents. |
| tournaments/{id}/private/management | Store private cancellation reason and administrative metadata | No public reads. Restrict operator access and retain history. |
| publicEvents/{sportId}_{tournamentId} | Explicitly copy tournamentId, sport, name, venue, timeZone, startsAt, registrationDeadline, status, capacity, confirmedCount, format, rulesVersion, visibility and sourceRevision | Write the listing and canonical event together. Omit UID, applications, private notes and roster information. |
| operators/{uid}/operations/{key} | Command, target, normalized payload fingerprint, actor, committed outcome and timestamp | A retry returns the saved outcome only after fresh authorization. Different input with the same key fails. |
| auditLogs/{id} | Actor, sport, target ID, operation ID, action, server time, prior and resulting revision | Trusted writes only. Exclude tokens and raw player profiles. |

**Privacy decision** — The current rules allow reading entire public tournament documents. A safe listing alone cannot conceal organizerUid or other fields on the source. Make canonical tournaments owner-readable only and serve participants from a complete, explicitly allowlisted public detail projection including validated config and a public organizer display name when available. Replace the participant source read accordingly. In 4D the server must reread the private source before accepting any registration. Preserve the existing public status and rules information in participant views.

## 4. Implementation work packages

### 4C.1 — Contract and backend foundations, 4–6 hours

1. Extract identity checks, bounded transaction retries, Firestore REST values, operation receipts and error mapping from backend/src/local/worker.ts. Retain the draw behavior and all nine existing transaction cases. Extend the value codec for timestamps.
2. Add typed commands under backend/src/domain and handlers under backend/src/commands. Keep emulator credentials confined to local bindings. Reject unknown fields, invalid IDs, mismatched sport, client-supplied owner IDs and forged counters.
3. Provide an emulator-only HTTP adapter with an explicit demo-project guard. Connect Flutter through an injected command client with Firebase ID tokens, request IDs, timeouts and response parsing. A debug build may reach the local host through the Android emulator bridge. Never embed Admin credentials or enable this endpoint in release builds.
4. Define business errors for unauthenticated, forbidden, stale revision, jersey taken, team full, invalid settings, invalid transition and retryable failure. Preserve the original operation key after uncertain responses. Generate a new key when the user changes the request.
5. Keep team creation and team renaming under existing owner rules. Route all roster mutations and tournament creation, editing and lifecycle changes through commands so every write path applies the same validation. Switch direct writes off when the replacement is connected.

**Exit** — An authenticated debug app can reach a local command. Unauthorized and wrong-project calls fail. Existing draw tests still pass. Production hosting is a separate gate.

### 4C.2 — Stable roster operations, 4–6 hours

All mutations derive the user from the session, verify a current active and verified account, and check team ownership, sport and active status. Participants do not need organizer approval to manage their own teams.

| Command under /sports/{sport}/teams/{team}/players | Read and validate | Atomic changes |
| --- | --- | --- |
| POST collection | Team, receipt, requested jersey and permitted role. Require available capacity. | Allocate one persistent ID, create player and reservation, increment count and rosterVersion, save receipt and audit. |
| PATCH /{player} | Current player revision, old reservation and proposed new reservation. Require active player and matching owner. | Update allowed fields, move reservation only if jersey changed, increment revisions, preserve count. |
| POST /{player}/archive | Current player, expected revision, reservation ownership and nonzero team count | Mark archived, release reservation, decrement count once, increment versions, save receipt and audit. |

- Read all transaction inputs before writes. A conflict must leave the old reservation intact. Never claim another player's slot or silently fix a broken index.
- Provide a read-only local consistency check comparing active players, reservations and counts. Report missing, duplicate or orphaned records. Any production repair requires a separate reviewed operation.
- Retain stable player references for the upcoming 4D roster snapshots. Subsequent edits must never rewrite a historical registration.

**Exit** — Race two requests for the same number, rename a player, change a jersey, archive twice and reuse the number. Identity remains stable and counts agree.

### 4C.3 — Flutter roster management, 3–5 hours

- Update lib/sports/domain.dart and repository.dart to read playerId independently from jerseyNumber. Use typed player snapshots and paginated active and archived queries. Remove numeric parsing of document IDs in home.dart.
- Extend forms.dart with prefilled editing, explicit save state, role and jersey validation, unsaved-change confirmation and conflict recovery. Preserve the user's input after a rejected save.
- Show name, jersey, role, active count and an archived tab. Confirm archiving with the player's name and number. Explain that prior tournament history is preserved. Offer read-only details for archived players.
- Key state by authenticated UID, sport and team. Cancel stale subscriptions on navigation, permission change or logout. Recheck current revision when returning from a long edit.

**Exit** — Perform the complete roster journey in each sport. An archived player never appears in the active lineup. Back navigation, network failure and a simultaneous edit do not lose committed data.

### 4C.4 — Draft editor and sport-specific validation, 4–6 hours

Add create and update commands under /sports/{sport}/tournaments. A draft may be fully edited by its verified owner while their organizer approval covers that sport. Validate the expected revision. Reject unknown configuration keys and preserve entered values on failure. Use the existing Flutter presets as the starting contract and share JSON examples with backend tests.

| Sport | Draft controls | Additional validation |
| --- | --- | --- |
| Football | 5, 7, 9 or 11 players, squad size, half length, tie-break | Squad covers starters and fits roster cap. Show penalty policy separately from regulation. |
| Cricket | Playing side, 5, 10 or 20 overs, overs per bowler, tie-break | Reject combinations where even the whole side cannot cover the innings. Show minimum required bowlers. Actual player eligibility belongs to 4D. |
| Basketball | Five starters, quarter duration, overtime, foul limit, timeouts | Exactly five on court, allowed clock presets and valid positive limits. |
| Volleyball | Six starters, best of three or five, regular and deciding targets, winning margin | Validate supported set combinations and deciding target. Display sets needed to win. |

Provide date and time pickers for start and registration deadline, venue, time zone, capacity and a free-entry label. Validate server time before publication and opening. Reject nonexistent local times and resolve ambiguous times explicitly. Show both dates in the event zone. Add a participant preview showing only intended public fields.

**Exit** — Reopening a saved draft reproduces every setting. A stale editor cannot overwrite a newer revision. A football settings payload sent to a cricket endpoint fails before writing.

### 4C.5 — Publication, discovery and lifecycle, 5–8 hours

Accept POST actions under /sports/{sport}/tournaments/{id}. Each command reads the current profile and event inside the transaction. Check owner, approved sport, account status, expected revision and allowed transition before mutation. Replaying a successful command must not create another listing or audit event.

| Action | Allowed state | Effect |
| --- | --- | --- |
| publish | draft | Revalidate all fields, require server time before deadline before start, freeze settings, mark published, create public detail projection. |
| open | published | Require time remaining and valid capacity. Set open and update listing. Registration submission stays disabled until 4D. |
| close | open | Mark closed and update listing. Stop new submissions. Frozen registration input will be added in 4D. |
| cancel | draft, published, open or closed | Require reason, no active registrations, no reservations and no draw. Archive privately, remove listing and withdraw fixture visibility. |

- Compute effective registration availability from status and server deadline. Never rely on an organizer keeping the app open. At expiry show closed in the UI and reject subsequent submissions even if the stored status still says open. Define an idempotent closure job before enabling 4D registrations.
- Add organizer views for private drafts, published, open, closed and cancelled events. Show status, next allowed action and a read-only preview. Prevent double taps and show server-confirmed success only.
- Update mixed and sport-filtered discovery, detail screens and fixture links to observe withdrawal. Guard direct fixture reads with a current public parent or a backend-managed public projection. A stale cached card cannot authorize a mutation.
- Update firestore.rules, firestore.indexes.json and tools/admin/seed-sports.mjs together. Preserve the existing 30-document rules cap and 10-row UI pages. Test ownership, status and timestamp filters plus cursors with identical timestamps. Verify deployed index availability separately in staging.

**Exit** — An organizer approved for two sports can publish only those sports. A participant sees correct settings and dates. Cancellation removes public access to the listing, details and fixture links. A cached copy remains clearly marked until refreshed.

### 4C.6 — Regression, device checks and evidence, 4–6 hours

| Area | Required tests |
| --- | --- |
| Rosters | Concurrent last slot, duplicate jersey, unchanged jersey edit, failed move, archive retry, slot reuse, archived edit denial, foreign owner and suspended user. |
| Drafts | All supported preset round trips, unknown keys, impossible cricket combinations, unsupported formats, fees, invalid time zone, past deadline and simultaneous edits. |
| Authorization | Participant, unverified account, wrong organizer, partial revocation, suspension, stale session, direct Firestore writes and all 12 ordered sport mismatches with identical IDs. |
| Lifecycle | Double publish, close versus open, cancel versus publish, post-publication edit, lost response, receipt reuse with changed payload and expiry at exact deadline. |
| Privacy | No UID, roster, application, registration IDs or operator notes in any public view. Confirm old direct links lose server access on cancellation. |
| Flutter | Dark mode, 320-pixel width, 1.5× text, long names, keyboard, accessible actions, offline retry, navigation during writes, account switch and pagination reset. |
| Android | Separate organizer and participant sessions. Run one complete draft-to-cancellation pilot for each sport and retain screenshots of roster, edit, preview, publication, participant detail and withdrawal. |

Run Flutter analysis and tests, strict TypeScript checks, domain tests, emulator rules and command tests, native Worker smoke checks and Android debug and release builds. Record actual totals, observed latency, operation counts, failures and screenshots in DAILY_LOG.md. A local release build still needs production signing and a hosted API before distribution.

## 5. Delivery order and estimate

| Milestone | Effort | Dependency |
| --- | --- | --- |
| 4C.1 Shared backend and local client | 4–6 h | Existing local proof |
| 4C.2 Roster operations | 4–6 h | 4C.1 |
| 4C.3 Roster UI | 3–5 h | 4C.2 |
| 4C.4 Draft editor and validators | 4–6 h | 4C.1 |
| 4C.5 Publication and discovery | 5–8 h | 4C.4 |
| 4C.6 Verification | 4–6 h | Roster and event workflows complete |
| **Total** | **24–37 focused hours** | **Approximately 4–7 working days at six focused hours per day** |

The earlier 8–12 hour estimate covered a narrower backend and schema change. This estimate includes a runnable local adapter, two Flutter workflows, direct-link privacy, concurrency and four Android pilots. It moves roster and publication UI work forward from 4F. Avoid counting those tasks a second time. Hosting qualification, full registration, player snapshots, bracket publication, scoring engines, payments and Play Store submission remain separate.

**First implementation checkpoint** — Complete the local command adapter and prove one team can add, renumber and archive a player with safe retries. Verify a second owner cannot modify that team. Continue with the other sport roles and the draft workflow only after that transaction contract is reliable.
