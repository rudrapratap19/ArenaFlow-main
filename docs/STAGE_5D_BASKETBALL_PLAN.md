# ArenaFlow Stage 5D — Basketball Live Scoring Implementation Plan

**Status:** Proposal / planning only — no Basketball scoring code has been written yet.  
**Baseline:** Stage 5A–5C complete locally (**Football** + **Volleyball** live engines complete; `tsc --noEmit` 0 errors, backend domain `124/124`, emulator API `50/50`, `flutter analyze` 0 issues, Flutter `119/119`, Firestore rules `94/94` unchanged since 5B).  
**Goal:** Plug the authoritative event-sourced **Basketball** scoring engine into the existing `ScoringEngine<TState>` adapter registry, build `BasketballLiveScorerPage` and spectator quarter/OT/foul views, and verify a full live Basketball tournament end-to-end with `TEST_SCORING` off.

---

## 1. Existing Contracts to Reuse (Zero Schema / Rules Breakage)

- **Settings (`BasketballSettings` in `lib/sports/domain.dart` & `backend/src/domain/presets.ts`):**
  - `side`: `5`
  - `quarterMinutes`: `10 | 8 | 12` (`480 | 600 | 720` seconds per regulation quarter; fits `BasketballScore.parse` max `720`)
  - `overtimeMinutes`: `5 | 3` (`300 | 180` seconds per OT period)
  - `foulLimit`: `5 | 6` (personal fouls before foul-out)
  - `timeouts`: `3 | 5` (per team for regulation; see Section 6 Decision #1 on OT timeouts)
- **4D Frozen Squad Selection (`backend/src/domain/squad.ts`):**
  - `starters`: `5` distinct players from the pinned `rosterVersion`.
  - `bench`: remaining players (`0–25`). No extra sport-specific fields (`extras` empty).
- **Public `score` map (must match `BasketballScore.parse` in `lib/sports/basketball.dart` exactly):**
  - Exact 6 integer keys (`>= 0`): `{ period, secondsLeft, homePoints, awayPoints, homeFouls, awayFouls }`
  - `period >= 1` (`1..4` = Q1–Q4, `5+` = `OT 1`, `OT 2`, ...)
  - `0 <= secondsLeft <= 720`
- **Public `Sport.basketball.metrics`:** `points`, `rebounds`, `assists`, `fouls`.
- **Shared Stage 5A/5C infrastructure reused unchanged:**
  - `backend/src/commands/scoring.ts` (zero changes required — already dispatches via `getScoringEngine(sport)`)
  - `backend/src/local/worker.ts` (zero changes required — `isScoringRoute` & `isLiveFinalizeOrCorrect` automatically enable Basketball once registered in `index.ts`)
  - `firestore.rules` & `firestore.indexes.json` (already parameterized by `{sport}`)
  - `publicFixtures/{matchId}`, `timeline/{seq}`, `stats/{entryId}`, `results/{rev}` (`simulated: false`, `engineVersion: 1`)
  - **Firestore compatibility rule (learned in Stage 5C):** Store `quarters` and `overtimes` as `{ home: number; away: number }[]` — **never** nested `[[h, a]]` arrays (Firestore rejects nested arrays with `INVALID_ARGUMENT`).

---

## 2. Step-by-Step Scope & Effort Budget (11–16 h)

| Step | Work | Est. hours |
|---|---|---:|
| **5D.1** | Pure TypeScript Basketball reducer (`backend/src/domain/scoring/basketball.ts`) + plug into `backend/src/domain/scoring/index.ts` (extract shared 5-starter/N-starter `validateSimpleLineup` helper if clean) | 3–4 h |
| **5D.2** | Domain unit tests (`backend/test/basketball-scoring.test.ts`) + optional cross-language golden trace (`backend/test/scoring-traces/basketball.json`) | 2–2.5 h |
| **5D.3** | Emulator API integration test (`backend/test/scoring-basketball.mjs`) + append to `backend/package.json` `test:local` (full 3-team live Basketball tournament with `TEST_SCORING` off, competing race, foul-out, timeout cap, void replay, OT tie-break, `inspectCompetition()` clean) | 1.5–2 h |
| **5D.4** | Flutter `BasketballLiveScorerPage` (`lib/sports/scoring/basketball_scoring.dart`) + `PublicFixturePage` switch dispatch (`lib/sports/competition.dart`) with quarter/OT breakdown & team-foul/timeout chips + `home.dart` import if needed | 3–4.5 h |
| **5D.5** | Widget tests (`test/scoring_basketball_test.dart`: dark mode, `320px + 1.5x` text scale, no overflow, foul-out badge, OT & Finalize gating) + full regression suite + doc updates (`IMPLEMENTATION_TRACKER.md`, `DAILY_LOG.md`) | 1.5–3 h |

---

## 3. Pure Basketball Domain Spec (`backend/src/domain/scoring/basketball.ts`)

### Phases
`q1` → `q1End` → `q2` → `halfTime` → `q3` → `q3End` → `q4` → (`awaitingOvertime` → `overtime` → ... while tied) → `readyToFinalize`

*(Simplified UX alternative: keep `period` numeric `1..4, 5+` and use clean phase enum: `"playing" | "periodBreak" | "halfTime" | "awaitingOvertime" | "readyToFinalize"`, mirroring `volleyball.ts`.)*

Recommended phase enum:
```ts
export type BasketballPhase =
  | "playing"          // Q1..Q4 or OT N active
  | "periodBreak"      // after Q1 or Q3
  | "halfTime"         // after Q2
  | "awaitingOvertime" // after Q4 or OT N while tied
  | "readyToFinalize"; // after Q4 or OT N with homePoints !== awayPoints
```
- `initBasketballState` starts directly in `phase: "playing"`, `period: 1`, `secondsLeft: quarterMinutes * 60` so casual games start immediately in one tap (matching Football's `firstHalf` UX).

### State Structure (`BasketballState`)
```ts
export type PeriodScore = { home: number; away: number };

export type BasketballTeamState = {
  teamName: string;
  onCourt: string[];              // length 5
  bench: string[];                // remaining eligible squad players
  periodFouls: number;            // current-period team fouls (resets each Q/OT; shown in BasketballScore)
  totalFouls: number;             // cumulative match team fouls
  timeoutsUsed: number;           // checked against maxTimeouts (config.timeouts + OT bonus if enabled)
  points: Record<string, number>;
  rebounds: Record<string, number>;
  assists: Record<string, number>;
  fouls: Record<string, number>;  // personal fouls per playerId
  fouledOut: string[];            // players where fouls[id] >= config.foulLimit
};

export type BasketballState = {
  engineVersion: 1;
  phase: BasketballPhase;
  period: number;                 // 1..4 = Q1..Q4, 5+ = OT (period - 4)
  secondsLeft: number;            // manual clock, 0..maxPeriodSeconds
  quarterMinutes: number;         // 8 | 10 | 12
  overtimeMinutes: number;        // 3 | 5
  foulLimit: number;              // 5 | 6
  timeoutsLimit: number;          // 3 | 5
  homePoints: number;
  awayPoints: number;
  quarters: PeriodScore[];        // up to 4 entries; index period-1 updated live during Q1..Q4
  overtimes: PeriodScore[];       // appended when OT N starts; index (period-5) updated live during OT
  home: BasketballTeamState;
  away: BasketballTeamState;
};
```
**Invariant:** `sum(quarters.home) + sum(overtimes.home) === homePoints` and `sum(quarters.away) + sum(overtimes.away) === awayPoints` at **every** event step! (Verified in unit tests and `validateBasketballTerminal`.)

### Validated Actions
Every in-play action validates `secondsLeft`: integer, `0 <= secondsLeft <= maxPeriodSeconds` (where `maxPeriodSeconds = period <= 4 ? quarterMinutes * 60 : overtimeMinutes * 60`). Updates `s.secondsLeft = secondsLeft` (manual clock; never relies on device wall clock, and rejects values above period max; see Decision #2 on backwards clock validation).

1. **`shot`** (`{ kind: "shot", side: Side, playerId: string, points: 1 | 2 | 3, secondsLeft: number, assistPlayerId: string | null }`)
   - Only in `phase === "playing"` (`409 period_closed` otherwise).
   - `points` must be `1`, `2`, or `3` (`422 invalid_action`).
   - `playerId` must be in `onCourt` and **not** in `fouledOut` (`422 player_not_eligible`).
   - If `points === 1` (free throw): `assistPlayerId` **must be `null`** (`422 invalid_action`).
   - If `assistPlayerId !== null`: must be in same team's `onCourt`, not `fouledOut`, and `assistPlayerId !== playerId` (`422 player_not_eligible`).
   - Updates `homePoints`/`awayPoints`, active `quarters[period - 1]` or `overtimes[period - 5]`, `team.points[playerId] += points`, and `team.assists[assistPlayerId] += 1` (if present).

2. **`rebound`** (`{ kind: "rebound", side: Side, playerId: string, secondsLeft: number }`)
   - Only in `phase === "playing"`.
   - `playerId` must be in `onCourt` and not in `fouledOut`.
   - Increments `team.rebounds[playerId]`.

3. **`foul`** (`{ kind: "foul", side: Side, playerId: string, secondsLeft: number }`)
   - Only in `phase === "playing"`.
   - `playerId` must be in `onCourt` and not already in `fouledOut`.
   - Increments `team.fouls[playerId]`, `team.periodFouls`, and `team.totalFouls`.
   - If `team.fouls[playerId] >= s.foulLimit`: pushes `playerId` to `team.fouledOut` and appends `" (FOULED OUT)"` to timeline label.
   - Note: A fouled-out player **cannot** score, assist, rebound, or commit another foul; they remain replaceable via `substitution`.

4. **`timeout`** (`{ kind: "timeout", side: Side, secondsLeft: number }`)
   - Only in `phase === "playing"`.
   - Enforces `team.timeoutsUsed < s.timeoutsLimit` (`409 invalid_action` when exhausted).
   - Increments `team.timeoutsUsed`.

5. **`substitution`** (`{ kind: "substitution", side: Side, outPlayerId: string, inPlayerId: string, secondsLeft: number }`)
   - Allowed in `playing`, `periodBreak`, `halfTime`, and `awaitingOvertime` (so coaches can swap between periods or immediately after a foul-out!).
   - `outPlayerId` must be in `onCourt`; `inPlayerId` must be in `bench` and **not** in `fouledOut` (`422 player_not_eligible`).
   - Replaces `outPlayerId` in place in `onCourt`, moves `outPlayerId` to `bench` (note: fouled-out player stays in `fouledOut`, so they can **never** re-enter).

6. **`period`** (`{ kind: "period", transition: "endPeriod" | "startNextPeriod" }`)
   - **`endPeriod`** (only in `playing`): sets `secondsLeft = 0`.
     - `period === 1` or `period === 3` → `phase = "periodBreak"`
     - `period === 2` → `phase = "halfTime"`
     - `period >= 4`:
       - If `homePoints === awayPoints` → `phase = "awaitingOvertime"`
       - Else → `phase = "readyToFinalize"`
   - **`startNextPeriod`** (only in `periodBreak`, `halfTime`, or `awaitingOvertime`):
     - Increments `period`, sets `phase = "playing"`, sets `secondsLeft = period <= 4 ? quarterMinutes * 60 : overtimeMinutes * 60`, resets `home.periodFouls = 0` and `away.periodFouls = 0`.
     - If `period <= 4`: pushes `{ home: 0, away: 0 }` to `quarters`.
     - If `period > 4` (OT): pushes `{ home: 0, away: 0 }` to `overtimes` (and optionally grants `+1` OT timeout if Decision #1 confirms it).

### Public Projection (`liveMeta`)
Strictly allowlisted — **zero** internal `playerId`s, `teamId`s, or UIDs:
```ts
{
  phase: state.phase,
  quarterMinutes: state.quarterMinutes,
  overtimeMinutes: state.overtimeMinutes,
  foulLimit: state.foulLimit,
  timeoutsLimit: state.timeoutsLimit,
  quarters: state.quarters.map((q) => ({ home: q.home, away: q.away })),
  overtimes: state.overtimes.map((ot) => ({ home: ot.home, away: ot.away })),
  homeTotalFouls: state.home.totalFouls,
  awayTotalFouls: state.away.totalFouls,
  homeTimeoutsLeft: state.timeoutsLimit - state.home.timeoutsUsed,
  awayTimeoutsLeft: state.timeoutsLimit - state.away.timeoutsUsed,
  homeFouledOutCount: state.home.fouledOut.length,
  awayFouledOutCount: state.away.fouledOut.length,
}
```
`periodLabel`:
- `playing`: `period <= 4 ? "Q${period}" : "OT ${period - 4}"`
- `periodBreak`: `"End of Q${period}"`
- `halfTime`: `"Halftime"`
- `awaitingOvertime`: `"End of ${period <= 4 ? "Q4" : "OT ${period - 4}"} (Tied)"`
- `readyToFinalize`: `"Ready to Finalize"`

`scoreSummary`:
- Regular / in-progress: `"${homePoints} - ${awayPoints}"`
- With OT: `"${homePoints} - ${awayPoints} (${overtimes.length} OT)"`

### Terminal Validation (`validateBasketballTerminal`)
- `phase === "readyToFinalize"` (`409 match_not_complete`)
- `quarters.length === 4` (`409 invalid_action`)
- For each OT period `i`, cumulative score strictly before OT `i` **must have been tied** (`409 invalid_action` — prevents redundant OT after a decided Q4/OT)
- `sum(quarters) + sum(overtimes)` equals `homePoints` / `awayPoints` (`409 invalid_action`)
- `homePoints !== awayPoints` (`409 unresolved_tie`)
- Outcome string example: `"Falcons won 78-74"` or `"Falcons won 86-82 (1 OT)"` (matches `competition.ts` `validateOutcome` format!).

### Compensation / Voiding
- Uses Stage 5A's exact `void` replay driver: voiding a shot, rebound, foul, timeout, sub, or period transition deterministically restores exact points, quarter/OT splits, team fouls, `fouledOut` flags, and `secondsLeft`.
- Voiding a `period` transition when events exist in the next period fails cleanly with `409 invalid_correction` (when replay hits illegal phase/state).

---

## 4. Flutter UI Spec (`lib/sports/scoring/basketball_scoring.dart`)

Reuses `ScoringController` and `scoring_shell.dart` directly (zero duplicate network, retry, or pagination logic).

- **Header card:**
  - Period label + manual clock (`Q2 • 06:45 • v12`), `homeName vs awayName`, large `homePoints - awayPoints`.
  - Team foul & timeout summary (`Fouls: H 3 • A 2`, `TO left: H 2 • A 3`) — wrapped cleanly on `320px + 1.5x`.
  - Quarter & OT breakdown chips (`Q1: 18-16`, `Q2: 20-18`, `OT1: 10-6`).
- **Manual clock stepper (`Wrap`, never overflowing `Row`!):**
  - Editable `mm:ss` / quick step buttons (`-1m`, `-10s`, `+10s`, `0:00`) clamped to `[0, maxPeriodSeconds]`, carried with each action.
- **Scoring & stat pad (`phase == 'playing'`):**
  - Side-segmented or dual wrapped buttons: **`+1 FT`**, **`+2`**, **`+3`** per team (opens on-court player picker excluding fouled-out players; for `+2`/`+3`, offers optional **Assist** picker).
  - **`Rebound`**, **`Foul`** (warns clearly with icon + `"Fouled out"` text badge when a player hits `foulLimit` — never color-only!), **`Timeout`** (disabled at 0 left), **`Sub`** (on-court ↔ bench, blocks fouled-out players from coming back on).
- **On-court 5 cards per team:**
  - Shows jersey number, name, personal foul count (`4/5 fouls`), and icon+text **`Fouled out`** badge if applicable (prompts sub cleanly).
- **Period transition button:**
  - `playing`: `End Q1` / `End Q2 (Halftime)` / `End Q3` / `End Q4` / `End OT N`
  - `periodBreak` / `halfTime`: `Start Q2` / `Start Q3` / `Start Q4`
  - `awaitingOvertime`: `Start OT N` (with tied-score banner)
- **Finalize match button:**
  - Disabled until `controller.isReadyToFinalize` (`phase == 'readyToFinalize'`).
  - Confirmation dialog displays final score + OT tag.
- **Recent events:** Undo (`void` with reason) & Add note (`commentary`) matching Football & Volleyball.

### Spectator Updates in `lib/sports/competition.dart`
- Replace `hasLiveScoring` boolean check with a helper or `widget.sport != Sport.cricket` (explicitly listing `football`, `volleyball`, `basketball`).
- Replace ternary on `Open live scorer` with a clean `switch (widget.sport)` returning `FootballLiveScorerPage`, `VolleyballLiveScorerPage`, or `BasketballLiveScorerPage`.
- On `PublicFixturePage` summary card when `widget.sport == Sport.basketball`:
  - Show **team fouls** & **timeouts remaining** (`Fouls H-A • TO left H-A`).
  - Show **quarter & OT split chips** (`Q1: 18-16`, `OT1: 8-8`, etc.) from `f.liveMeta`.
- Keep **Cricket** gated at `501 scoring_unavailable` until Stage 5E.

---

## 5. Verification & Acceptance Checklist

| Layer | File | Required Cases |
|---|---|---|
| Pure TS domain | `backend/test/basketball-scoring.test.ts` | `+1 FT` / `+2` / `+3` shots; **no assist on FT**; no self-assist; rebound tracking; **foul-out at `foulLimit` (5 and 6)** blocks scoring/assist/rebound/foul while allowing sub-out and blocking re-entry; `periodFouls` resets each Q/OT while `totalFouls` accumulates; **timeout cap (3 and 5)** enforced; `quarters`/`overtimes` sum invariant; **tied Q4 → `awaitingOvertime` → OT 1 → tied → OT 2 → winner**; reject finalize when tied or before Q4 end; reject redundant OT; **void replay** rolls back points, quarter/OT splits, fouls, `fouledOut`, and phase; voiding `period` transition with events inside next period fails cleanly (`409`); `liveMeta` leaks zero `playerId`s and contains **no nested arrays**; `score` matches exact 6-key `BasketballScore` contract (`0 <= secondsLeft <= 720`). |
| Shared trace *(optional)* | `backend/test/scoring-traces/basketball.json` | Complete 4Q + OT1 game (incl. foul-out, timeout, voided shot) decoded identically in TS & Dart. |
| Emulator API | `backend/test/scoring-basketball.mjs` | Full 3-team Basketball tournament with **`TEST_SCORING` off**: 4D 5-starter signup → draw → publish → schedule → assign scorer → start → live `+1/+2/+3` + assist + rebound + foul + foul-out + sub + timeout + **void shot** + Q1→Q4 tied → **OT 1** → real `finalize` (`simulated: false`, `outcome` includes `(1 OT)`) → winner advances → Final crowns champion → `inspectCompetition()` exit `0`. Negative: unassigned `403`, competing scorer race `[200, 409]`, finalized-while-tied `409`, shot after `readyToFinalize` `409`, fouled-out player shot `422`. |
| Flutter widget | `test/scoring_basketball_test.dart` | `BasketballLiveScorerPage` on **dark mode + `320px` + `1.5x` text scale** (zero overflow!), manual clock stepper, `+2` shot dispatches cleanly, foul-out badge uses icon+text, `Start OT 1` shown in `awaitingOvertime`, `Finalize match` disabled until `readyToFinalize`. |
| Regression | Full matrix | `tsc --noEmit`, `npm.cmd test --prefix backend`, `flutter analyze --no-pub`, `flutter test --no-pub`, `npm.cmd run test:local --prefix backend` (auth+firestore emulators, incl. `scoring-basketball.mjs`). |

---

## 6. Decisions to Confirm Before Coding

1. **OT timeouts:** Should each overtime period grant **+1 extra timeout per team** (e.g., `timeoutsLimit` increases by 1 when entering OT), or keep the configured `config.timeouts` (`3` or `5`) flat for the whole match? *(Recommended: keep `config.timeouts` flat in Release A for simplicity, or +1 per OT — let me know your preference.)*
2. **Manual clock direction:** Allow any `0 <= secondsLeft <= maxPeriodSeconds` (flexible for scorers catching up or correcting typos), rather than rejecting a clock value slightly higher than the previous event? *(Recommended: allow any valid `0..maxPeriodSeconds`.)*
3. **Subbing fouled-out players:** Allow foul-out player to remain in `onCourt` only until the scorer taps `Sub` (blocking any shot/assist/rebound/foul by that player in the meantime), rather than forcing an inline modal inside `foul`? *(Recommended: matches Football red-card UX and keeps atomic single-event logging.)*
4. **Scope boundary:** Keep **Cricket (5E)** gated at `501 scoring_unavailable` until Stage 5D is fully verified.
