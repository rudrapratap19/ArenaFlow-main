# ArenaFlow Stage 5C — Volleyball Live Scoring Implementation Plan

**Status:** Proposal / planning only — no Volleyball scoring code has been written yet.  
**Baseline:** Stage 5A–5B complete locally (`380/380` tests passing, `flutter analyze` 0 issues, `tsc --noEmit` 0 errors, real Football event-sourced `finalize`/`correct` verified with `TEST_SCORING` off).  
**Goal:** Refactor `backend/src/commands/scoring.ts` to dispatch through a clean sport-engine adapter registry, implement the complete authoritative **Volleyball** event-sourced scoring engine, wire the Flutter **VolleyballLiveScorerPage** & spectator views, and verify a full live Volleyball tournament end-to-end with `TEST_SCORING` off.

---

## 1. Existing Contracts to Reuse (No Schema Breakage)

- **Settings (`VolleyballSettings` in `lib/sports/domain.dart` & `backend/src/domain/presets.ts`):**
  - `side`: `6`
  - `bestOf`: `3 | 5` (`setsNeeded = ceil(bestOf / 2)` → `2` or `3`)
  - `setTarget`: `25 | 21`
  - `decider`: `15 | 11` (applies only when `currentSet === bestOf`)
  - `margin`: `2 | 1` (minimum lead to close a set; e.g., `24–24` continues, `26–24` closes, `25–24` rejected when `margin === 2`)
- **4D Frozen Squad Selection (`backend/src/domain/squad.ts`):**
  - `starters`: 6 distinct ordered rotation positions `[p1, p2, p3, p4, p5, p6]` (index `0` = Position 1 / server).
  - `bench`: remaining players; optional `libero: string | null` (must be in `bench` with role `"Libero"`).
- **Public `score` map (matches `VolleyballScore` in `lib/sports/volleyball.dart`):**
  `{ homeSets, awaySets, homePoints, awayPoints, servingSide }` where `servingSide` is `1` (home) or `2` (away).
- **Public `Sport.volleyball.metrics`:** `aces`, `kills`, `blocks`, `errors`.
- **Shared Stage 5A paths (zero new Firestore collections needed!):**
  - `sports/volleyball/matches/{id}/events/{seq}` (canonical private append-only log)
  - `sports/volleyball/publicFixtures/{id}` (compact live summary + `liveMeta`)
  - `sports/volleyball/publicFixtures/{id}/timeline/{seq}` (bounded paginated feed, `<= 30`)
  - `sports/volleyball/publicFixtures/{id}/stats/{entryId}` (bounded box score, `<= 30`)
  - `sports/volleyball/matches/{id}/results/{rev}` (`simulated: false`, `engineVersion: 1`)
  - Existing `firestore.rules` & `firestore.indexes.json` already cover `volleyball` via `{sport}`!

---

## 2. Step-by-Step Scope & Effort Budget (9–13 h)

| Step | Work | Est. hours |
|---|---|---:|
| **5C.1** | Extract sport-engine adapter interface in `backend/src/domain/scoring/index.ts` and plug Football into it (zero behavior change) | 1.5–2 h |
| **5C.2** | Pure TypeScript Volleyball reducer (`backend/src/domain/scoring/volleyball.ts`) + unit tests (`backend/test/volleyball-scoring.test.ts`) + shared trace (`backend/test/scoring-traces/volleyball.json`) | 2.5–3.5 h |
| **5C.3** | Wire Volleyball into `commands/scoring.ts` (including `firstServingSide` setup, `startNextSet` rotation & libero rules, real `finalize`/`correct`) + `competition.mjs` update (`scoring_unavailable` moves to `cricket`, already done!) + emulator API test (`backend/test/scoring-volleyball.mjs`) | 1.5–2 h |
| **5C.4** | Flutter `VolleyballLiveScorerPage` (`lib/sports/scoring/volleyball_scoring.dart`) + Volleyball set-by-set & serving marker UI on `PublicFixturePage` + widget tests (`test/scoring_volleyball_test.dart`) | 2.5–4 h |
| **5C.5** | Run full regression suite, verify `320px + 1.5x` dark mode, and update docs (`IMPLEMENTATION_TRACKER.md`, `DAILY_LOG.md`) | 1–1.5 h |

---

## 3. Sport-Engine Adapter Refactor (Step 5C.1)

Create a typed `ScoringEngine<TState>` interface in `backend/src/domain/scoring/index.ts` so `commands/scoring.ts` becomes completely sport-agnostic (preparing cleanly for **5D Basketball** and **5E Cricket** too):

```ts
export interface ScoringEngine<TState = unknown> {
  sport: Sport;
  engineVersion: 1;
  initState(params: { config: RecordData; home: FrozenLineup; away: FrozenLineup }): TState;
  validateLineup(params: {
    config: RecordData;
    side: Side;
    target: FrozenLineup;
    starters: string[];
    bench: string[];
    extras?: RecordData;
  }): { starters: string[]; bench: string[]; extras?: RecordData };
  applyAction(params: {
    state: TState;
    config: RecordData;
    homeLineup: FrozenLineup;
    awayLineup: FrozenLineup;
    action: unknown;
  }): { next: TState; label: string; teamSide: Side | null };
  reduceEvents(params: {
    config: RecordData;
    homeLineup: FrozenLineup;
    awayLineup: FrozenLineup;
    events: ScoringEvent[];
  }): { state: TState; voided: Set<number> };
  project(state: TState): LiveProjection;
  stats(params: {
    state: TState;
    homeLineup: FrozenLineup;
    awayLineup: FrozenLineup;
    tournamentId: string;
    bracketVersion: number;
  }): StatEntry[];
  validateTerminal(state: TState): TerminalResult;
}
```

- Move `football` into `engineRegistry.football` and verify all **380 existing tests** still pass before adding Volleyball.
- Allow optional `extras?: RecordData` in `POST /lineup` (Football accepts none/omitted; Volleyball accepts `{ firstServingSide?: "home" | "away", libero?: string | null }`).

---

## 4. Pure Volleyball Domain Spec (Step 5C.2)

**File:** `backend/src/domain/scoring/volleyball.ts`

### Phases
`awaitingServeChoice` → `setInProgress` → (`betweenSets` → `setInProgress`) → `readyToFinalize`

*(Alternatively, default `firstServingSide` to `"home"` on `initState` and allow `setFirstServer` before `eventSeq === 0` / via `POST lineup` so casual matches can start immediately without an extra modal — recommended: explicit `awaitingServeChoice` or `lineup` confirmation for exact toss parity!)*

Let's use:
- **`awaitingFirstServe`**: forces explicit opening serve choice (`firstServingSide: "home" | "away"`) before Set 1 Rally 1 (single tap button: `Home serves first` / `Away serves first`), guaranteeing accurate rotation tracking!
- **`setInProgress`**: rallies, timeouts, substitutions active.
- **`betweenSets`**: triggered automatically when a set closes without clinching the match. Requires `startNextSet` (with optional updated 6-player rotation + opening server for the new set).
- **`readyToFinalize`**: triggered **immediately** when one side reaches `ceil(bestOf / 2)` sets won. **All further rallies/timeouts/subs rejected with `409 period_closed`.**

### State Structure (`VolleyballState`)
```ts
type VolleyballTeamState = {
  teamName: string;
  rotation: string[];     // length 6; index 0 = Position 1 (current server)
  bench: string[];
  liberoId: string | null;
  timeoutsUsed: number;   // reset to 0 each set (max 2 per team per set)
  aces: Record<string, number>;
  kills: Record<string, number>;
  blocks: Record<string, number>;
  errors: Record<string, number>;
};

type VolleyballState = {
  engineVersion: 1;
  phase: "awaitingFirstServe" | "setInProgress" | "betweenSets" | "readyToFinalize";
  currentSet: number;             // 1..bestOf
  homeSets: number;
  awaySets: number;
  homePoints: number;
  awayPoints: number;
  servingSide: Side;              // "home" | "away"
  completedSets: [number, number][]; // e.g. [[25, 22], [23, 25]]
  home: VolleyballTeamState;
  away: VolleyballTeamState;
};
```

### Validated Actions
1. **`startMatchServe`** (`{ kind: "startMatchServe", firstServingSide: "home" | "away" }`)
   - Only in `awaitingFirstServe`. Sets `servingSide`, moves to `setInProgress`.
2. **`rally`** (`{ kind: "rally", winnerSide: Side, rallyType: "point" | "ace" | "kill" | "block" | "error", playerId: string | null }`)
   - Only in `setInProgress`.
   - Validation rules for `rallyType` & `playerId`:
     - `point`: `playerId` must be `null` (unattributed rally point).
     - `ace`: `winnerSide` **must equal** `servingSide`! (You can only score an ace on your own serve.) `playerId`, if provided, must be the current server (`rotation[0]`) — or on-court player from `servingSide` if unpinned. Prefer strict: **if provided, must be `servingSide`'s `rotation[0]`** (and never the libero!).
     - `kill` / `block`: `playerId`, if provided, must be on-court (`rotation`) of `winnerSide`.
     - `error`: `playerId`, if provided, must be on-court (`rotation`) of the **losing** side (error gave the point to `winnerSide`!), attributing `errors[playerId] += 1` to that player.
   - Scoring: increment `homePoints` or `awayPoints` by `1`.
   - **Side-out rotation rule:** If `winnerSide !== servingSide`:
     - Switch `servingSide = winnerSide`.
     - Rotate `winnerSide.rotation` clockwise by 1 position: `[r1, r2, r3, r4, r5, r6]` → `[r2, r3, r4, r5, r6, r1]` (Position 2 moves to Position 1 / server!).
   - **Set clinch check:**
     - `target = (currentSet === bestOf) ? config.decider : config.setTarget`
     - `high = max(homePoints, awayPoints)`, `low = min(homePoints, awayPoints)`
     - If `high >= target && high - low >= config.margin`:
       - Push `[homePoints, awayPoints]` to `completedSets`
       - Increment `homeSets` or `awaySets`
       - Check match clinch: if `setsWon === ceil(bestOf / 2)` → `phase = "readyToFinalize"` (do **not** reset points so final scoreboard displays the clinching set score cleanly in `VolleyballScore`, plus full `completedSets` array in `liveMeta`!)
       - Else → `phase = "betweenSets"`, reset `homePoints = 0`, `awayPoints = 0`, reset `timeoutsUsed = 0` for both sides, keep previous set's `completedSets` visible.
3. **`startNextSet`** (`{ kind: "startNextSet", firstServingSide: Side, homeRotation?: string[], awayRotation?: string[] }`)
   - Only in `betweenSets`.
   - Increments `currentSet`, sets `servingSide`, validates optional updated rotations (must be 6 distinct players from the team's frozen 4D roster, excluding the designated libero!).
   - Moves to `setInProgress`.
4. **`timeout`** (`{ kind: "timeout", side: Side }`)
   - Only in `setInProgress`.
   - Enforces `timeoutsUsed < 2` per team per set.
5. **`substitution`** (`{ kind: "substitution", side: Side, outPlayerId: string, inPlayerId: string }`)
   - Only in `setInProgress`.
   - `outPlayerId` must be in `rotation`, `inPlayerId` must be in `bench` and **not** the designated `liberoId` (libero replacements are separate from standard rotation substitutions; libero cannot serve!).
   - Preserves exact rotation slot index: replaces `outPlayerId` with `inPlayerId` **in place** in `rotation`, moves `outPlayerId` to `bench`.

### Public Projection (`liveMeta`)
```ts
{
  phase,
  currentSet,
  bestOf,
  setTarget,
  decider,
  margin,
  completedSets,           // [[25, 22], [23, 25]]
  homeTimeoutsLeft,        // 2 - home.timeoutsUsed
  awayTimeoutsLeft,
  homeRotation: [{ position: 1, jerseyNumber, displayName }, ...],
  awayRotation: [{ position: 1, jerseyNumber, displayName }, ...],
  homeLibero: { jerseyNumber, displayName } | null,
  awayLibero: { jerseyNumber, displayName } | null,
}
```
Notice: **zero** internal `playerId`s or `teamId`s leaked in `publicFixtures`!

### Terminal Validation (`validateTerminal`)
- `phase === "readyToFinalize"`
- `homeSets === needed || awaySets === needed`
- Every set in `completedSets` satisfies target & margin (and only the deciding set uses `decider`).
- `completedSets.length <= bestOf` and no set played after clinch.
- Outcome string example: `"Spikers won 2-1 in sets (25-22, 23-25, 16-14)"`.

### Compensation / Voiding
- Uses Stage 5A's exact `void` replay mechanism: voiding a rally rolls back points, sets, rotation, serving side, timeouts, and match clinch deterministically!
- Voiding a set-starting `startNextSet` when a rally already happened in that set fails cleanly with `409 invalid_correction`.

---

## 5. Flutter UI Spec (Step 5C.4)

### Scorer Screen: `lib/sports/scoring/volleyball_scoring.dart`
Reuses `ScoringController` and `scoring_shell.dart` directly (zero duplicate network/retry logic!).

- **Header card:** Sets won (`Sets 1 - 1`), current set label (`Set 3 (Decider · target 15, margin 2)`), active points (`14 - 14`), **Serving indicator with icon + text label** (e.g., `Serving: Home (#4 Alex)` — never color-only!), version badge.
- **Opening serve bar (`awaitingFirstServe`):** Two large buttons: `Home serves first` | `Away serves first`.
- **Rally scoring pad (`setInProgress`):**
  - Big side-by-side **`+1 Home`** / **`+1 Away`** buttons (wrapped cleanly on `320px + 1.5x` text scale!).
  - Optional attribution selector chips (`Point`, `Ace`, `Kill`, `Block`, `Error`) — selecting `Ace` / `Kill` / `Block` / `Error` opens the player picker sheet; `Point` records immediately in one tap!
  - `Timeout` buttons showing remaining count (`TO Home (2 left)`, `TO Away (2 left)`).
  - `Sub` buttons opening in-place rotation substitution picker.
- **Rotation view:** Accessible 6-position grid/list per team showing `Pos 1 (Server)` → `Pos 6` with jersey numbers & names, plus Libero badge when assigned.
- **Set-by-set table:** Clean horizontal/wrapped rows for completed sets (`Set 1: 25-22`, `Set 2: 23-25`).
- **Between-sets action (`betweenSets`):** `Start Set N` button opening a quick dialog to pick the opening server (defaulting to alternating server!) and optionally adjust rotations.
- **Finalize button:** Disabled until `phase === "readyToFinalize"`, with confirmation dialog displaying sets won & all set scores.
- **Recent events:** Undo (`void`) & Add note (`commentary`) buttons (identical UX to Football).

### Spectator Updates in `lib/sports/competition.dart`
- Enable `Summary / Timeline / Stats` tabs and `Open live scorer` button when `widget.sport == Sport.volleyball` (change `liveFootball` → `hasLiveScoring`).
- Display Volleyball **set-by-set table**, **serving side badge** (icon + text, never color-only!), and **timeout indicators** from `f.liveMeta`.
- Remove `"Official live scoring is not yet available"` banner for Volleyball (keep it for Basketball & Cricket until 5D/5E!).

---

## 6. Verification & Acceptance Checklist (Step 5C.5)

| Layer | File | Required Cases |
|---|---|---|
| Pure TS domain | `backend/test/volleyball-scoring.test.ts` | Best-of-3 & best-of-5; **24–24 continues**, **25–24 rejected when margin=2**, **26–24 closes set**; deciding set target **15** (and **11** preset) with margin **2** (and **1** preset); **side-out rotates clockwise**, **hold serve does not rotate**; `ace` rejected for receiving side; `error` attributed to losing side; libero cannot serve or be subbed in via standard sub; **max 2 timeouts per team per set** (reset each set); **clinch stops scoring** (`409 period_closed`); **void replay rolls back points, sets, and rotation**; cannot finalize before clinch; **cannot win by aggregate rally points** (e.g. losing 1–2 with more total rallies). |
| Shared trace | `backend/test/scoring-traces/volleyball.json` | Full best-of-3 match (incl. deuce `26–24`, voided rally, deciding set `15–13`) decoded identically in TS & Dart. |
| Emulator API | `backend/test/scoring-volleyball.mjs` | Full 3-team Volleyball tournament with **`TEST_SCORING` off**: real 4D lineup/libero → draw → publish → schedule → scorer assign → start → live rallies, side-out, timeout, sub, **void rally**, between-sets transition, deciding set clinch → real `finalize` (`simulated: false`) → winner advances → Final crowns champion → `inspectCompetition()` exit `0`. Negative: competing scorers `[200, 409]`, unassigned scorer `403`, rally after clinch `409`. |
| Flutter widget | `test/scoring_volleyball_test.dart` | `VolleyballLiveScorerPage` on **320px + 1.5x text scale + dark mode** (zero overflow!), serving indicator text/icon present, `+1` point dispatches cleanly, `Finalize match` disabled until `readyToFinalize`, `Start Set 2` shown in `betweenSets`, shared trace decoded cleanly. |
| Regression | Full matrix | `tsc --noEmit`, `backend` domain tests, `firebase-tests` rules tests (94+), `backend` `test:local` (incl. `scoring-volleyball.mjs`), `flutter analyze` (0 issues), `flutter test`. |

---

## 7. Decisions Confirmed / Open Before Coding

1. **Serving choice at match start:** Confirm explicit `awaitingFirstServe` (`Home serves first` / `Away serves first` one-tap) so rotation tracking is always accurate.
2. **Ace attribution:** Strict (`rotation[0]` current server only) when a player is chosen; unattributed `point` always stays one tap.
3. **Standard timeouts:** Cap at **2 per team per set**, resetting between sets.
4. **Libero tracking:** Track designated libero separately (cannot rotate into server `Pos 1` or be subbed via standard rotation sub). Detailed libero front/back-row swap tracking can be added post-Release A if needed.
5. **Scope boundary:** Keep **Basketball (5D)** and **Cricket (5E)** gated at `501 scoring_unavailable` until their stages land.
