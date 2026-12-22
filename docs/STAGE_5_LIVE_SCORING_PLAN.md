# ArenaFlow Stage 5 — Live Scoring Engines & UI Implementation Plan

**Status:** Proposal / planning only — no scoring code has been written yet.  
**Baseline:** Stage 4E–4F complete locally (`371/371` tests passing, `flutter analyze` 0 issues, `tsc --noEmit` 0 errors, debug APK & 52.7 MB release AAB built, `inspectCompetition` + `inspectRoster` exit `0`, 15 Pixel 8a screenshots in `screenshots/day4ef/`).  
**Goal:** Replace the `501 scoring_unavailable` placeholder on `finalize` / `correct` with authoritative, event-sourced live scoring engines, backend commands, Firestore projections, real-time spectator views, and scorer controls for **all four Release A sports** — **Football, Volleyball, Basketball, and Cricket**.

---

## 1. Non-Negotiable Architecture Principles

1. **Event-sourced single source of truth:** Never trust client-computed scores, winners, overs, or set totals. Every scoring action appends an immutable event under `sports/{sport}/matches/{matchId}/events/{seq}` with an actor-scoped `Idempotency-Key` and expected `match.version` (optimistic concurrency).
2. **Server-derived state & replayability:** Each sport module exposes a pure, deterministic TypeScript reducer (`reduceEvents(config, home, away, events) → SportState`) with **zero Firebase/Worker imports**. The backend commits the validated event, the newly reduced compact scoreboard summary, `version`, `eventSeq`, updated `fixtureSummaries/{matchId}`, and `publicFixtures/{matchId}` in **one Firestore transaction**.
3. **Corrections never erase history:** Corrections/undos append a compensating event (`kind: "void" | "amend"`, referencing `targetSeq` + `reason`) and re-reduce the canonical match state deterministically from the event log — **zero silent overwrites**.
4. **Separate tie-breakers from regulation totals:**
   - Football shootout penalties never increment `homeGoals`/`awayGoals`.
   - Cricket Super Over runs/wickets/balls stay separate from innings 1 and innings 2.
   - Basketball overtime periods are tracked individually and reconciled into total points.
   - Volleyball match winners are decided strictly by sets won (never aggregate rally points).
5. **Free-tier read discipline (critical for Spark/50k reads/day):**
   - Spectators subscribe **only** to the single compact `publicFixtures/{matchId}` document (which holds the latest score summary, period/innings/set label, clock/status, and `eventSeq`).
   - Detailed tabs (**Timeline / Ball-by-ball**, **Box score / Stats**, **Commentary**) use **bounded paginated one-shot reads** (`limit(20)` + cursor), loaded only on tab open or manual refresh.
   - **Never** stream the entire `events` collection to spectators on every point/delivery.
6. **Keep `TEST_SCORING=emulator` isolated:** Once a sport's real event-log reducer & validator is wired, `finalize` and `correct` derive the official outcome strictly from `matches/{id}/events` for that sport. The `TEST_SCORING=emulator` path stays restricted to automated 4E regression tests until removed or separated cleanly.
7. **Manual clock & period transitions:** Never end a period, half, quarter, or match based on a device wall clock. The assigned scorer triggers explicit period/innings transitions.
8. **Shared cross-language contract:** Every sport gets a golden event-trace JSON file (`backend/test/scoring-traces/{sport}.json`) decoded and checked identically by TypeScript domain tests and Dart unit/widget tests.

---

## 2. Recommended Build Order & Effort Budget

Build from simplest state machine to most complex, proving each sport end-to-end (domain → backend → rules → Flutter UI → tests → Pixel 8a walkthrough) before starting the next.

| Sub-stage | Sport / Track | Core complexity | Est. hours | Days (6 h/day) |
|---|---|---|---:|---:|
| **5A** | Shared scoring foundation (event log, commands, rules, indexes, reusable UI shell) | Transactions, `eventSeq`, void/amend, pagination, offline retry queue | 8–12 h | 1.5–2 d |
| **5B** | **Football** live scoring engine & UI | Goals, own goals, assists, cards, subs, halves/stoppage, ET, shootout | 10–15 h | 2–2.5 d |
| **5C** | **Volleyball** live scoring engine & UI | Rally points, serving/rotation, timeouts, subs, sets, 2-pt margin, decider, clinch stop | 9–13 h | 1.5–2 d |
| **5D** | **Basketball** live scoring engine & UI | +1/+2/+3, player/team fouls, timeouts, quarters/clock, OT, box score | 11–16 h | 2–2.5 d |
| **5E** | **Cricket** live scoring engine & UI *(budgeted separately)* | Toss, striker/non-striker/bowler, runs, wides/no-balls/byes/leg-byes, wickets, strike rotation, overs, chase target/RRR, Super Over, delivery void/amend | 18–26 h | 3–4.5 d |
| **5F** | Cross-sport acceptance, concurrency, load estimate & Android pilots | 2 competing scorers, offline reconnect, 4 full tournaments on emulator, read-count measurement, docs | 8–12 h | 1.5–2 d |
| **Total** | | | **64–94 h** | **11–16 d** |

> **Checkpoint rule:** Do **not** start 5C (Volleyball) until 5B (Football) passes full end-to-end verification from signup → team → registration → draw → publish → schedule → assign scorer → live scoring → correction → shootout → finalization → champion banner on Android.

---

## 3. Data Schema & Firestore Extensions (Stage 5A)

All paths below are relative to `sports/{sport}` unless noted. Keep `schemaVersion: 2`.

| Path | Fields & purpose | Client access |
|---|---|---|
| `matches/{matchId}` *(extend)* | Add `eventSeq` (int, starts 0), `scoringState` (private full reduced state including lineup IDs, active period/innings, serving/rotation, striker/bowler, voided seq map), `scorerLineupLocked` (bool), `scoringEngineVersion` (int `1`) | Backend only (unchanged) |
| `matches/{matchId}/events/{seq}` | Zero-padded 6-digit doc ID (`000001`, …) for natural ordering. Fields: `seq`, `kind` (`"action" \| "void" \| "amend" \| "period"`), `targetSeq` (nullable), `action` (sport-specific payload), `actorUid`, `reason` (nullable), `requestKey`, `sport`, `matchId`, `tournamentId`, `createdAt`, `schemaVersion: 2` | **No direct client writes.** Public read denied on canonical path; expose sanitized projection below |
| `publicFixtures/{matchId}` *(extend)* | Existing allowlisted fields + `eventSeq`, `scoringReady` (bool), `periodLabel` (e.g. `"2nd Half"`, `"Set 3"`, `"Q4"`, `"2nd Innings"`), `score` (sport-specific typed map compatible with `lib/sports/{sport}.dart`), `scoreSummary`, `liveMeta` (allowlisted compact status: e.g. football ET/penalties, cricket target/overs/RRR, basketball fouls/timeouts/OT, volleyball set-by-set array + serving side) | Existing rule: public `get`/`list` when parent `publicEvents` is public & `bracketPublished == true` & matching `bracketVersion` |
| `publicFixtures/{matchId}/timeline/{seq}` | Sanitized public event line: `seq`, `kind`, `targetSeq`, `label` (display string, e.g. `"Goal — #9 Jordan (Rovers), 14'"`), `teamSide` (`"home" \| "away" \| null`), `periodLabel`, `voided` (bool), `createdAt`, `sport`, `tournamentId`, `bracketVersion`, `schemaVersion: 2`. **No UIDs, player doc IDs, or private contact fields.** | Public `get`/`list` (`limit <= 30`) under same parent visibility check as `publicFixtures/{matchId}` |
| `publicFixtures/{matchId}/stats/{entryId}` | Public box score keyed by `{side}_{jerseyOrHash}` (never leaking internal team/player doc IDs? Wait: evaluate whether `jerseyNumber` + `displayName` + `teamName` + `side` is sufficient!). Contains sport-specific totals matching `Sport.metrics` in `lib/sports/domain.dart` | Public `get`/`list` (`limit <= 30`) under same parent visibility check |
| `matches/{matchId}/commentary/{seq}` | Optional scorer text note linked to `eventSeq` (`authorUid`, `message` 1–240 chars, `eventSeq`, `createdAt`) — kept separate from `publicFixtures` doc so scoreboard stays tiny | Assigned scorer/organizer write via command; sanitized copy optional in `timeline` |
| `tournaments/{id}/fixtureSummaries/{matchId}` *(extend)* | Add `eventSeq`, `scoringReady`, `periodLabel` for organizer oversight | Existing rule: approved event organizer only |
| `matches/{matchId}/results/{revision}` *(unchanged)* | Now records `sourceEventSeq`, `simulated: false`, `engineVersion: 1` for real event-derived finalizations | Backend only |

### Firestore Rules & Indexes to Add
- **`firestore.rules`:**
  - `sports/{sport}/publicFixtures/{id}/timeline/{seq}` and `.../stats/{entryId}`: read-only (`get`, `list` with `request.query.limit <= 30`) gated by the exact same `visiblePublicFixture` parent check as `publicFixtures/{id}`.
  - `sports/{sport}/matches/{id}/events/{seq}` and `.../commentary/{seq}`: **denied** to direct public reads/writes (only backend reads/writes canonical events; assigned scorer may optionally `get`/`list` own match events via a tightly scoped rule or a backend `GET /matches/{id}/state` endpoint — **prefer backend `GET`** so canonical private IDs stay minimal and uniform).
- **`firestore.indexes.json`:**
  - `timeline` (`COLLECTION`): `voided ASC, seq DESC` (default public feed) + `seq DESC` (full audit timeline).
  - `stats` (`COLLECTION`): `teamSide ASC, jerseyNumber ASC` (team-grouped box score).
  - Note: zero collection-group scans needed; every query is scoped to one match.

### Size / Cost Guardrails
- Keep `publicFixtures/{matchId}` under **4 KB** even at match end (max 5 volleyball sets, max 4 quarters + OT, compact cricket innings summary).
- For **Cricket**, a 20-over match has ~240–260 deliveries. **Transaction read budget warning:** Firestore REST `batchGet` accepts up to 100 docs/call — **do not re-read all 260 event docs on every single ball!**
  - **Recommended solution:** Store the compact `scoringState` snapshot on `matches/{matchId}` (updated atomically on every normal forward event in **1 read + 1 write**!), and only re-read full `events` in bounded batches of 100 when performing a **`void` / `amend` / `finalize` audit replay** (or on `inspectCompetition --match`). Even a full 20-over cricket match replay only needs 3 `batchGet` calls inside one transaction!
  - Measure actual Firestore read/write counts and payload bytes in emulator tests for a 20-over cricket match (240+ deliveries) and verify transaction commit size stays comfortably below Firestore limits.

---

## 4. Shared Backend Command Contract (Stage 5A)

All routes stay under `/sports/{sport}/matches/{matchId}/...` using `validFixtureId(matchId)`. All mutations require:
- Valid Firebase Bearer token, verified active profile, **active scorer assignment** in `matches/{id}/assignments/{uid}` (organizer alone cannot score without assigning themselves!).
- Unique `Idempotency-Key` scoped by `sport` + `uid` + `command` + canonical payload fingerprint (reuse existing receipt pattern in `operators/{uid}/operations/{key}`).
- Expected `version` (`409 stale` if another scorer or tab committed first).

| Method & Route | Authority | Input | Effect |
|---|---|---|---|
| `GET /sports/{sport}/matches/{id}/scoringState` | Assigned scorer or event organizer | — | Returns full private `scoringState`, locked home/away lineups (from 4D `registrations/{regId}/versions/{rosterVersion}`!), `version`, `eventSeq`, and recent 20 events (including `playerId`s so scorer controls can attribute stats cleanly). |
| `POST /sports/{sport}/matches/{id}/lineup` | Assigned scorer | `{ version, side: "home" \| "away", starters: string[], bench: string[], extras? }` | Optional pre-play/toss confirmation (required for **Cricket**: toss winner, bat/bowl choice, opening striker/non-striker/bowler; optional for Football/Basketball/Volleyball to confirm match-day starting XI/5/6 from the **frozen 4D snapshot only**!). Cannot introduce players outside the pinned `rosterVersion`. |
| `POST /sports/{sport}/matches/{id}/events` | Assigned scorer | `{ version, action: <sport-specific payload> }` | Validates action against current `scoringState` and frozen rosters, appends `events/{seq}`, reduces new state, updates `matches/{id}`, `fixtureSummaries/{id}`, `publicFixtures/{id}`, `timeline/{seq}`, affected `stats/{entryId}`, receipt, and audit log atomically. |
| `POST /sports/{sport}/matches/{id}/events/{seq}/void` | Assigned scorer (while `inProgress`) | `{ version, reason }` | Appends compensating `kind: "void"` event (`targetSeq: seq`), deterministically replays non-voided events from `000001`, updates canonical state, marks `timeline/{seq}.voided = true`, recomputes `stats`, increments `version` & `eventSeq`. Blocks voiding if it would make a subsequent event illegal (returns `409 invalid_correction` with clear reason, prompting scorer to void dependent events first, e.g. latest ball first). |
| `POST /sports/{sport}/matches/{id}/commentary` | Assigned scorer | `{ version, eventSeq, message }` | Appends short sanitized note (`<= 240` chars) attached to `eventSeq`; updates `timeline/{eventSeq}` optional note if public. |
| `POST /sports/{sport}/matches/{id}/finalize` *(upgrade)* | Assigned scorer | `{ version }` *(no `outcome` or `winner` accepted for live-engine sports!)* | Replays authoritative event log through `validateTerminalState(sport, config, state, home, away)`, writes immutable `matches/{id}/results/{rev}` with `simulated: false`, finalizes match, atomically advances winner into `next.matchId` (or crowns champion on Final!), updates `fixtureSummaries`, `publicFixtures`, and `publicEvents`. |
| `POST /sports/{sport}/matches/{id}/correct` *(upgrade)* | Event organizer | `{ version, resultRevision, reason, correction: { voidSeqs?, appendActions? } }` | Only allowed while tournament is not `completed` and downstream match has not started (`409 downstream_started`). Applies compensating events atomically, re-reduces and re-validates terminal outcome, appends `results/{rev+1}` with `supersedes: rev`, replaces only `resolved[next.side]` where `sourceResultRevision === prevRev`. |
| `GET /sports/{sport}/operations/{key}` *(extend)* | Authenticated actor | — | Extend regex to cover `lineup`, `events`, `events/{seq}/void`, and `commentary` receipts for restart-safe retry recovery. |

### Shared Error Codes to Add
- `scoring_not_started` (`409`) — match is not `inProgress`.
- `lineup_required` (`409`) — Cricket toss/openers or required pre-play lineup not confirmed.
- `player_not_eligible` (`422`) — player ID not in pinned 4D roster snapshot or not currently on court/pitch.
- `period_closed` (`409`) — action attempted after period/innings/match ended (e.g. volleyball rally after clinching set).
- `invalid_action` (`422`) — illegal transition (e.g. shootout before regulation/ET tie, wicket > max wickets, duplicate sub).
- `invalid_correction` (`409`) — voiding an event breaks invariants of later events.
- `match_not_complete` (`409`) — `finalize` called before terminal condition reached (e.g. unresolved tie, incomplete quarters/sets/overs).
- `commentary_invalid` (`422`) — empty or oversized commentary note.

---

## 5. Sport-by-Sport Engine Specs

### 5.1 Stage 5B — Football (`backend/src/domain/scoring/football.ts`)

**Settings used (`FootballSettings`):** `side` (`5 | 7 | 9 | 11`), `squad` (`12 | 16 | 20`), `halfMinutes` (`15 | 20 | 30 | 45`), `tieBreak` (`"Penalties" | "Extra time then penalties"`).

**Match phases:** `firstHalf` → `halfTime` → `secondHalf` → (`extraFirst` → `extraHalf` → `extraSecond` if configured & tied) → (`shootout` if still tied) → `readyToFinalize`.

**Validated actions:**
- `period`: transition phase (`startSecondHalf`, `endRegulation`, `startExtraFirst`, `startExtraSecond`, `endExtraTime`, `startShootout`). Rejects skipping phases or starting shootout when not tied.
- `goal`: `{ side, minute, stoppageMinute, scorerPlayerId, assistPlayerId | null, ownGoal: boolean }`.
  - If `ownGoal == true`, credits the **opposing** team's goals while attributing the own goal to `scorerPlayerId` (no assist allowed on own goal).
  - Must occur during active playing phase (`firstHalf`, `secondHalf`, `extraFirst`, `extraSecond`).
- `card`: `{ side, minute, stoppageMinute, playerId, card: "yellow" | "red" }`.
  - Second yellow automatically marks player sent off / red-carded (`sentOff: true`); further events for that player are rejected.
- `substitution`: `{ side, minute, stoppageMinute, outPlayerId, inPlayerId }`.
  - `outPlayerId` must be on pitch, `inPlayerId` must be on bench and not previously subbed off/sent off.
- `penalty`: `{ side, playerId, scored: boolean }` (only during `shootout`).
  - Enforces alternating kicks; supports sudden death after 5 kicks per side; rejects kicks after mathematical clinch (unless best-of-5 clinch is already satisfied → phase becomes `readyToFinalize`).
  - **Never** modifies `homeGoals` / `awayGoals`.

**Public `score` map (matches existing `FootballScore` in `lib/sports/football.dart`):**
`{ homeGoals, awayGoals, half, minutes, homePenalties, awayPenalties }` (extend optional `liveMeta` with `phase`, `regulationHome`, `regulationAway`, `extraTimeHome`, `extraTimeAway`, `shootoutKicks[]`).

**Terminal check:** Phase must be `readyToFinalize` (non-tied after regulation/ET, or resolved shootout). Produces outcome string like `"Hill United won 2-2 (4-3 on penalties)"`.

**Stats (`Sport.football.metrics`):** `goals`, `assists`, `yellowCards`, `redCards`.

**Scorer & spectator UI (`lib/sports/scoring/football_scoring.dart`):**
- Scorer screen: phase stepper & explicit period buttons, large Home Goal / Away Goal / Own Goal / Card / Sub buttons, player picker sheet (grouped by on-pitch vs bench from frozen lineup), penalty shootout kick grid (scored/missed dots per side + live sudden death label), undo last event (void with reason), Finalize Match button (enabled only when `readyToFinalize`).
- Spectator view: compact scoreboard with regulation/ET/penalty breakdown, **Timeline** tab (goals, cards, subs with minute `45+2'`), **Stats** tab (player totals).

---

### 5.2 Stage 5C — Volleyball (`backend/src/domain/scoring/volleyball.ts`)

**Settings used (`VolleyballSettings`):** `side` (`6`), `bestOf` (`3 | 5`), `setTarget` (`25 | 21`), `decider` (`15 | 11`), `margin` (`2 | 1`).

**Match phases:** `setInProgress` → (`betweenSets` → next `setInProgress`) → `readyToFinalize`.

**Initial setup (`lineup`):** Confirm starting 6 rotation positions (`rotation: [p1..p6]`) + optional designated `libero` + initial `firstServingSide: "home" | "away"`.

**Validated actions:**
- `rally`: `{ winnerSide, kind: "point" | "ace" | "kill" | "block" | "error", playerId | null }`.
  - Credits `1` point to `winnerSide` in the current set.
  - **Side-out rotation rule:** If `winnerSide !== servingSide`, `servingSide` switches to `winnerSide` and `winnerSide`'s on-court 6 rotates clockwise by 1 position!
  - **Set clinch check:** `high >= target && high - low >= margin` (where `target = isDecidingSet ? decider : setTarget`).
  - **Match clinch check:** Once a side reaches `ceil(bestOf / 2)` sets won, phase becomes `readyToFinalize` immediately — **all further rallies are rejected with `409 period_closed`**.
- `startNextSet`: `{ homeRotation, awayRotation, firstServingSide }` (only in `betweenSets`).
- `timeout`: `{ side }` (max 2 timeouts per team per set).
- `substitution`: `{ side, outPlayerId, inPlayerId }` (bench ↔ on-court; libero tracked separately and cannot serve).

**Public `score` map (matches existing `VolleyballScore`):**
`{ homeSets, awaySets, homePoints, awayPoints, servingSide }` + `liveMeta` (`sets: [[h,a],...]`, `currentSet`, `homeTimeouts`, `awayTimeouts`, `homeRotation`, `awayRotation` jersey numbers).

**Terminal check:** One side has won exactly `ceil(bestOf / 2)` sets, every set satisfies target + margin, and no set exists past clinch.

**Stats (`Sport.volleyball.metrics`):** `aces`, `kills`, `blocks`, `errors`.

**Scorer & spectator UI (`lib/sports/scoring/volleyball_scoring.dart`):**
- Scorer screen: big **+1 Home / +1 Away** rally buttons (with quick optional attribution chips: Ace, Kill, Block, Error), live serving indicator icon (never color-only!), 6-slot rotation grid with accessible list alternative, set-by-set score table, timeout/sub buttons, undo last rally, between-sets lineup dialog, Finalize button once clinched.
- Spectator view: set score badge (`Sets 2 - 1`), active set points, serving marker, set-by-set table, **Timeline** and **Stats** tabs.

---

### 5.3 Stage 5D — Basketball (`backend/src/domain/scoring/basketball.ts`)

**Settings used (`BasketballSettings`):** `side` (`5`), `quarterMinutes` (`10 | 8 | 12`), `overtimeMinutes` (`5 | 3`), `foulLimit` (`5 | 6`), `timeouts` (`3 | 5`).

**Match phases:** `q1` → `q2` → `halfTime` → `q3` → `q4` → (`overtime` repeated while tied) → `readyToFinalize`.

**Validated actions:**
- `shot`: `{ side, playerId, points: 1 | 2 | 3, secondsLeft, assistPlayerId | null }`.
  - `playerId` must be on court and not fouled out. No assist allowed on free throw (`points == 1`).
- `rebound`: `{ side, playerId, secondsLeft }` (non-scoring stat event).
- `foul`: `{ side, playerId, secondsLeft }`.
  - Increments player fouls & current-period team fouls. When player fouls reach `config.foulLimit`, marks player `fouledOut: true` (must be subbed out before next shot/play or warned clearly; blocks further play actions for that player? Decide: force sub or allow explicit warning — **strict rule: reject next action if fouled-out player attempts to score/assist/rebound**).
- `timeout`: `{ side, secondsLeft }` (checks team has remaining timeouts from `config.timeouts`).
- `substitution`: `{ side, outPlayerId, inPlayerId, secondsLeft }`.
- `period`: `{ action: "endPeriod" | "startNextPeriod" }`.
  - End of `q4` (or `otN`): if scores are **not tied**, transitions to `readyToFinalize`. If **tied**, transitions to `awaitingOvertime` → `overtime` (`period = 5, 6, ...`).
  - Finalizing a tied game is **always rejected with `409 match_not_complete`**.

**Public `score` map (matches existing `BasketballScore`):**
`{ period, secondsLeft, homePoints, awayPoints, homeFouls, awayFouls }` + `liveMeta` (`quarters: [[h,a],...]`, `overtimes: [[h,a],...]`, `homeTimeoutsLeft`, `awayTimeoutsLeft`, `phase`).

**Terminal check:** All 4 quarters complete, any OT periods only started after ties, final `homePoints !== awayPoints`, period sums reconcile exactly to total score.

**Stats (`Sport.basketball.metrics`):** `points`, `rebounds`, `assists`, `fouls`.

**Scorer & spectator UI (`lib/sports/scoring/basketball_scoring.dart`):**
- Scorer screen: period & manual clock display (with quick clock input on each event), team foul & timeout indicators, on-court starting 5 cards per team, large **`+1 FT` / `+2` / `+3`** buttons, Foul / Rebound / Timeout / Sub controls, foul-out warning badge, quarter-by-quarter box grid, undo last event, Finalize button when `readyToFinalize`.
- Spectator view: scoreboard with `Q4` / `OT 1`, team points, team fouls, quarter/OT split table, **Play-by-play** and **Box score** tabs.

---

### 5.4 Stage 5E — Cricket (`backend/src/domain/scoring/cricket.ts`) *(Dedicated Sub-Stage)*

**Settings used (`CricketSettings`):** `side` (`6 | 8 | 11`), `overs` (`5 | 10 | 20`), `bowlerOvers` (`1 | 2 | 4`), `tieBreak` (`"Super Over"`).

**Match phases:** `awaitingToss` → `innings1` → `inningsBreak` → `innings2` → (`superOver1` → `superOver2` if tied) → `readyToFinalize`.

**Initial setup (`lineup`):**
- `tossWinnerSide`: `"home" | "away"`, `decision`: `"bat" | "bowl"`.
- Opening `strikerId`, `nonStrikerId` (from batting team's pinned 4D XI/side), opening `bowlerId` (from bowling team's eligible `bowlers` list from 4D snapshot!).

**Delivery model (strictly integer balls — NEVER decimal overs!):**
- `legalBalls` increments by `1` **only** on legal deliveries (dot, runs off bat, bye, leg-bye, wicket on legal ball).
- `wide` and `noBall`: add `1 + extraRuns` to team total & extras, do **not** increment `legalBalls` (and free-hit / bowler ball count handled consistently: `noBall`/`wide` credited against bowler runs, not legal balls).
- **Strike rotation:**
  - Odd completed runs (1, 3, 5) swap `strikerId` ↔ `nonStrikerId`.
  - End of every 6 legal balls: `oversCompleted++`, swap `strikerId` ↔ `nonStrikerId`, clear current `bowlerId` (require `selectBowler` before next delivery; reject same bowler bowling consecutive overs; reject bowler exceeding `config.bowlerOvers` legal overs!).
- **Wickets:** `{ kind: "bowled" | "caught" | "lbw" | "runOut" | "stumped" | "hitWicket", outPlayerId, crossed?: boolean, nextBatterId | null }`.
  - `runOut` allowed on `wide` / `noBall`; other dismissals rejected on `wide`/`noBall` (except `stumped`/`hitWicket` on `wide` if enabled — keep preset rule explicit and documented!).
  - Increments `wickets` (max `side - 1`). If `wickets === side - 1`, innings ends immediately (no `nextBatterId` required). Otherwise `nextBatterId` must be an unbatted player from the pinned lineup.
  - Note: bowler wicket credit excludes `runOut`.
- **Innings transitions:**
  - `innings1` ends when `legalBalls === overs * 6` OR `wickets === side - 1`. Sets `target = innings1.runs + 1`.
  - `innings2` starts via `startInnings2` with opening striker, non-striker, and bowler.
  - `innings2` ends **immediately** when `runs >= target` (successful chase!) OR `legalBalls === overs * 6` OR `wickets === side - 1`.
  - If tied after `innings2`: transitions to `superOver1` (max 6 legal balls, max 2 wickets; bowling side of innings 2 bats first in Super Over by convention). Then `superOver2` chases `superOver1.runs + 1`. If a Super Over itself ties, allow `superOver` repeat (`superOverRound++`) until decided — **never** finalize a tie!

**Public `score` map (matches existing `CricketScore`):**
`{ innings, runs, wickets, legalBalls, target }` + `liveMeta` (`firstInnings: { side, runs, wickets, legalBalls }`, `secondInnings: { ... } | null`, `requiredRate` computed server-side from integer balls, `superOver` summary if played, `thisOver[]` compact strings like `["0","1","4","Wd","W","6"]`).

**Terminal check:** Valid resolved chase (margin in wickets), defended total (margin in runs), or resolved Super Over. Rejects incomplete innings or unresolved ties.

**Stats (`Sport.cricket.metrics`):** `runs`, `balls`, `wickets`, `extras` (plus internal batter/bowler split inside `stats` docs: `fours`, `sixes`, `runsConceded`, `legalBallsBowled`, `wides`, `noBalls`, `out`).

**Scorer & spectator UI (`lib/sports/scoring/cricket_scoring.dart`):**
- Scorer screen:
  - Toss & Openers wizard (before first ball).
  - Compact scoreboard header: `Runs/Wickets (Overs)` + `Target` + `RRR` + `This over` chips.
  - Current batters (striker highlighted with `*` and text label, never color-only!) & current bowler (`overs-runs-wickets`).
  - Large delivery pad: **`0`, `1`, `2`, `3`, `4`, `6`**, **`Wd`**, **`Nb`**, **`B`**, **`Lb`**, **`Wicket`** (opens dismissal sheet with type + fielder/next batter picker).
  - Over-end bowler picker modal (shows eligible bowlers with remaining overs; prevents consecutive bowler!).
  - **Undo last delivery** (`void` with reason) — re-computes exact strike, bowler, over, runs, wickets, and target!
  - Innings break & Super Over setup modals.
- Spectator view: innings scoreboard, `Target` & `RRR`, `This over` strip, **Ball-by-ball** tab (paginated `timeline`), **Scorecard** tab (batting & bowling tables from `stats`).

---

## 6. Offline Resilience & Competing Scorers

- Reuse `LocalCommands` (`Idempotency-Key` + actor-scoped `SharedPreferences` digest) for every scoring action.
- **Sequential write lock in Flutter:** Disable scoring buttons only while an in-flight action awaits server confirmation (or show `"Sending…"`), preventing accidental double-taps on `+1` / `Goal` / `4`. Never show a score as officially recorded until the server returns `200`.
- **Conflict recovery (`409 stale`):** If two tabs/devices submit simultaneously with the same `version`, the loser immediately fetches `GET /matches/{id}/scoringState`, displays `"Score updated elsewhere — refreshed to latest state"`, and lets the scorer review before re-tapping.
- **Network drop / timeout:** Keep the original `Idempotency-Key` persisted in `SharedPreferences` and offer `"Retry pending action"` (which checks `GET /operations/{key}` first before replaying!). Never silently discard or auto-reissue with a new key.
- **Permission revocation mid-match:** If the organizer revokes a scorer's assignment or the account is suspended while the scoring screen is open, the next command returns `403 scorer_required` / `403 forbidden`, and the `myAssignment` stream immediately hides scoring controls and pops a clear message.

---

## 7. Verification & Acceptance Matrix (Stage 5F)

| Layer | Required Tests |
|---|---|
| **Pure TS domain** (`backend/test/scoring/*.test.ts`) | **Football:** own goal credits opponent, 2nd yellow = red, invalid sub, regulation draw → ET → shootout, shootout clinch, shootout separate from regulation goals. **Volleyball:** side-out rotation, 24–24 continues, 26–24 closes set, deciding set target 15, clinch stops scoring, timeout cap. **Basketball:** FT/2PT/3PT, no assist on FT, foul-out enforcement, timeout cap, tied Q4 → OT, reject tied finalize. **Cricket:** wide/no-ball do not consume legal ball, strike swap on odd & over end, no consecutive bowler, bowler over cap, run-out on wide, all-out ends innings, chase stops at target, tied match → Super Over, repeat Super Over tie. **Void/amend:** replay invariance (voiding last event returns exact previous state) for all 4 sports. |
| **Shared traces** (`backend/test/scoring-traces/*.json` + Dart) | One complete match trace per sport (including at least one correction/void and tie-break) decoded identically in TS and Dart. |
| **Emulator API integration** (`backend/test/scoring.mjs`) | Real 4D signup → team → roster lock → registration → close → draw → publish → schedule → assign scorer → start → full live event log → void/amend → real `finalize` (with **`TEST_SCORING` OFF**!) → winner advances → Final crowns champion → `inspectCompetition()` exit `0`. Negative: unassigned scorer, revoked scorer, stale version race (2 parallel scorers), wrong sport player ID, non-roster player, double retry same key. |
| **Firestore rules** (`firebase-tests/scoring.mjs`) | `publicFixtures/{id}/timeline` and `stats` denied before publish / after delete / version mismatch, allowed bounded (`<= 30`) after publish, no client writes; canonical `events` & `commentary` denied to direct client reads/writes. |
| **Flutter unit & widget** (`test/scoring_*_test.dart`) | All 4 scorer pads + spectator scorecards, dark mode, 320px width, 1.5x text scale, no color-only indicators, conflict toast, disabled double-tap during write, pending retry UI, Finalize enabled only when `readyToFinalize`. |
| **Android Pixel 8a pilots** | Run 1 live-scored match (with 1 void/undo + tie-break) in **each of the 4 sports** on Pixel 8a against the local emulators (no `TEST_SCORING` flag!), verify live spectator updates in a second session, save screenshots to `screenshots/day5/`. |
| **Read/write budget measurement** | Record exact Firestore reads/writes/commit bytes for: Football 90-min typical (~15 events), Volleyball 5-set (~180 rallies), Basketball 4Q+OT (~140 events), **Cricket 20-over (~250 deliveries + 1 mid-match void)**; confirm transaction sizes and extrapolate Spark free-tier spectator usage. |

---

## 8. File Map (Proposed Changes)

### Backend (`backend/`)
- `src/domain/scoring/shared.ts` *(new)* — event envelope, void/amend replay driver, common errors
- `src/domain/scoring/football.ts` *(new)*
- `src/domain/scoring/volleyball.ts` *(new)*
- `src/domain/scoring/basketball.ts` *(new)*
- `src/domain/scoring/cricket.ts` *(new)*
- `src/domain/scoring/index.ts` *(new)* — sport dispatcher + `reduceMatchEvents`
- `src/commands/scoring.ts` *(new)* — `scoringState`, `lineup`, `events`, `void`, `commentary`, real `finalize`, real `correct`
- `src/commands/competition.ts` *(edit)* — route real `finalize`/`correct` through `scoring.ts` (keep `TEST_SCORING` isolated for legacy 4E test harness only)
- `src/local/worker.ts` *(edit)* — add routes + extend `GET /operations/{key}` regex
- `src/local/server.mjs` *(edit)* — extend `inspectCompetition` to validate `eventSeq` & replay spot-check + orphaned-assignment check
- `test/scoring/*.test.ts`, `test/scoring-traces/*.json`, `test/scoring.mjs` *(new)*

### Firebase Config
- `firestore.rules` *(edit)* — read-only allowlisted `publicFixtures/{id}/timeline` and `stats`
- `firestore.indexes.json` *(edit)* — `timeline` & `stats` indexes

### Flutter (`lib/sports/`)
- `scoring/scoring_controller.dart` *(new)* — scoped state controller, `Idempotency-Key` retry handling, `409 stale` reload, permission-loss listener
- `scoring/scoring_shell.dart` *(new)* — shared header, event timeline tab, stats tab, void-with-reason sheet, offline/conflict banner
- `scoring/football_scoring.dart` *(new)*
- `scoring/volleyball_scoring.dart` *(new)*
- `scoring/basketball_scoring.dart` *(new)*
- `scoring/cricket_scoring.dart` *(new)*
- `repository.dart` & `commands.dart` *(edit)* — add `getScoringState`, `confirmLineup`, `postEvent`, `voidEvent`, `postCommentary`, `finalizeMatch`, `timelineQuery`, `statsQuery`, new error messages
- `competition.dart` *(edit)* — replace `"Official live scoring is not yet available"` banner on `PublicFixturePage` with **Open live scorer** (assigned scorer when `inProgress`) and **Timeline / Stats** tabs (spectators)
- `test/scoring_*_test.dart` *(new)*

---

## 9. Decisions to Confirm Before Starting 5A

1. **Public stats anonymity:** Confirm whether `publicFixtures/{id}/stats` should display player **first/display name + jersey number + team name** (matching existing public roster/tournament consent) without exposing any internal `playerId` / `teamId` / `ownerUid`.
2. **Lineup confirmation strictness:** Mandatory pre-play for **Cricket** (toss + openers + bowler), optional quick-confirm for **Football / Basketball / Volleyball** (defaulting automatically to the pinned 4D `starters`/`bench` snapshot so casual games start in one tap).
3. **Cricket rule variants for Release A:** Confirm keeping **wides/no-balls = 1 extra + batter runs**, **bowler cannot bowl consecutive overs**, and **no DRS/DLS/retired-hurt edge cases** in v1 (abandoned/rain-affected games use the existing `review` / `resolveReview` operator path).
4. **Execution start:** Begin with **5A + 5B (Shared Foundation + Football)** as the first coding milestone and stop for a full test + Pixel 8a checkpoint before moving to Volleyball.
