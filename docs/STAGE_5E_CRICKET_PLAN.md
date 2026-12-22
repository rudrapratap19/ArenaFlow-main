# ArenaFlow Stage 5E — Cricket Live Scoring Implementation Plan

**Status:** Proposal / planning only — no Cricket scoring code has been written yet.  
**Baseline:** Stage 5A–5D complete locally (**Football**, **Volleyball**, and **Basketball** live engines complete; `tsc --noEmit` 0 errors, backend domain `128/128`, emulator API `51/51`, `flutter analyze` 0 issues, Flutter `121/121`, Firestore rules `94/94` unchanged since 5B).  
**Goal:** Deliver the authoritative event-sourced **Cricket** scoring engine (the 4th and final Release A sport), Flutter `CricketLiveScorerPage` and spectator Ball-by-ball / Scorecard views, Spark free-tier write optimizations for 20-over matches (~240–260 deliveries), and a full end-to-end live Cricket tournament verified with `TEST_SCORING` off.

---

## 1. Existing Contracts to Reuse (Zero Schema / Rules Breakage)

- **Settings (`CricketSettings` in `lib/sports/domain.dart` & `backend/src/domain/presets.ts`):**
  - `side`: `11 | 8 | 6` (max wickets per innings = `side - 1`)
  - `overs`: `5 | 10 | 20` (max legal balls per innings = `overs * 6` → `30 | 60 | 120`)
  - `bowlerOvers`: `1 | 2 | 4` (max legal overs per bowler; `presets.ts` already enforces `side * bowlerOvers >= overs`)
  - `tieBreak`: `"Super Over"`
- **4D Frozen Squad Selection (`backend/src/domain/squad.ts`):**
  - `starters`: `side` players (`bench` is always `[]`).
  - `extras` (**already wired** in `buildLineupFromSnapshot` in `backend/src/commands/scoring.ts`):
    - `captain`: `string` (must be in `starters`)
    - `keeper`: `string` (must be in `starters`, role `"Wicketkeeper"`)
    - `bowlers`: `string[]` (subset of `starters`, roles `"Bowler" | "All-rounder"`, satisfies `bowlers.length * bowlerOvers >= overs`)
- **Public `score` map (must match `CricketScore.parse` in `lib/sports/cricket.dart` EXACTLY):**
  - Exact 5 non-negative integer keys: `{ innings, runs, wickets, legalBalls, target }`
  - **`innings` must be `1` or `2`** — during a Super Over, keep `score.innings = 2` (and `runs`/`wickets`/`legalBalls` equal to the **regulation 2nd innings**, never mutating them!) while carrying Super Over live state in `liveMeta.superOvers` and `periodLabel`. This guarantees both `CricketScore.parse` compatibility and strict separation of Super Over totals from regulation totals!
  - `wickets <= 10`, `legalBalls <= 120`.
- **Public `Sport.cricket.metrics`:** `runs`, `balls`, `wickets`, `extras`.
- **Shared Stage 5A/5C/5D infrastructure reused unchanged:**
  - `firestore.rules` & `firestore.indexes.json` (already parameterized by `{sport}`)
  - `backend/src/local/worker.ts` (automatically enables Cricket once registered in `backend/src/domain/scoring/index.ts`)
  - **Firestore compatibility rule (learned in Stage 5C):** Zero nested arrays anywhere in `CricketState` or `liveMeta` — use arrays of primitives (`thisOver: string[]`) or objects (`superOvers: SuperOverSummary[]`).
  - **Read-budget check:** Forward balls read only `matches/{id}` (compact `scoringState` snapshot) — **zero** `events` reads per ball! Full replay (`loadAllEvents`) already chunks `batchGet` in slices of 100 docs, so a 250-delivery T20 replay takes only 3 `batchGet` calls inside one transaction.

---

## 2. Step-by-Step Scope & Effort Budget (Core + Optional)

### Core Release A Steps (18–26 h)

| Step | Work | Est. hours |
|---|---|---:|
| **5E.1** | Pure TypeScript Cricket reducer (`backend/src/domain/scoring/cricket.ts`) + plug into `backend/src/domain/scoring/index.ts` | 5–7 h |
| **5E.2** | Domain unit tests (`backend/test/cricket-scoring.test.ts`): toss/openers, legal/extra balls, strike rotation, over-end bowler rules, all 6 dismissal types, all-out, immediate chase stop, Super Over loop, repeat Super Over tie, void replay, `CricketScore` 5-key invariants, no nested arrays | 3–4 h |
| **5E.3** | Emulator API test (`backend/test/scoring-basketball` pattern → `backend/test/scoring-cricket.mjs`) + update `backend/test/competition.mjs` (`scoring_unavailable` check, since all 4 sports now have live engines!) + append to `backend/package.json` `test:local` | 2.5–3.5 h |
| **5E.4** | Flutter `CricketLiveScorerPage` (`lib/sports/scoring/cricket_scoring.dart`: toss/openers wizard, scoreboard header + target/RRR + `This over` strip, batter/bowler cards with icon+`*` striker marker, delivery pad, wicket modal, over-end bowler modal, innings break & Super Over setup modals, undo/note, Finalize gated on `readyToFinalize`) + `PublicFixturePage` Cricket section & `switch` dispatch in `lib/sports/competition.dart` | 5–8 h |
| **5E.5** | Flutter widget tests (`test/scoring_cricket_test.dart`: dark mode, `320px + 1.5x` text scale, no overflow, toss/openers, delivery dispatch, striker `*` + text indicator, wicket modal, `Ready to Finalize` gating) + full regression suite + doc updates | 2.5–3.5 h |

---

## 3. Pure Cricket Domain Spec (`backend/src/domain/scoring/cricket.ts`)

### Phases
```ts
export type CricketPhase =
  | "awaitingToss"        // before toss/openers confirmed
  | "innings1"            // 1st regulation innings in progress
  | "inningsBreak"        // innings 1 finished (overs or all-out); awaiting innings 2 openers + bowler
  | "innings2"            // 2nd regulation innings chase in progress
  | "awaitingSuperOver"   // innings 2 tied (or prior Super Over tied); awaiting Super Over openers + bowler
  | "superOver1"          // Super Over batting 1st (max 6 legal balls, max 2 wickets)
  | "superOverBreak"      // Super Over 1st finished; awaiting Super Over 2nd openers + bowler
  | "superOver2"          // Super Over chase (target = so1.runs + 1)
  | "readyToFinalize";    // resolved win (runs, wickets, or Super Over)
```

### State Structure (`CricketState`)
```ts
export type InningsState = {
  battingSide: Side;
  bowlingSide: Side;
  runs: number;
  wickets: number;
  legalBalls: number;             // integer ONLY — never decimal overs!
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
  thisOver: string[];             // resets every 6 legal balls, e.g. ["0","1","4","Wd","W","6"]
  strikerId: string | null;
  nonStrikerId: string | null;
  bowlerId: string | null;        // cleared at end of every completed over
  lastOverBowlerId: string | null;// prevents consecutive overs by same bowler
  battingOrder: string[];         // players who have batted (prevents reusing out batters)
  outPlayerIds: string[];         // dismissed players
  // Per-player stats keyed by playerId:
  batterRuns: Record<string, number>;
  batterBalls: Record<string, number>;   // legal balls faced (excludes wides; includes no-ball? see Decision #2)
  fours: Record<string, number>;
  sixes: Record<string, number>;
  bowlerLegalBalls: Record<string, number>;
  bowlerRuns: Record<string, number>;    // runs conceded (excludes byes & leg-byes)
  bowlerWickets: Record<string, number>; // excludes runOut
  bowlerWides: Record<string, number>;
  bowlerNoBalls: Record<string, number>;
};

export type SuperOverSummary = {
  round: number;                  // 1, 2, ...
  firstSide: Side;
  firstRuns: number;
  firstWickets: number;
  firstBalls: number;
  secondRuns: number;
  secondWickets: number;
  secondBalls: number;
};

export type CricketState = {
  engineVersion: 1;
  phase: CricketPhase;
  overs: number;                  // 5 | 10 | 20
  bowlerOvers: number;            // 1 | 2 | 4
  side: number;                   // 6 | 8 | 11
  tossWinnerSide: Side | null;
  tossDecision: "bat" | "bowl" | null;
  target: number;                 // 0 during innings 1; innings1.runs + 1 during innings 2
  innings1: InningsState | null;
  innings2: InningsState | null;
  superOverRound: number;         // 0 if no Super Over; 1, 2, ...
  superOver1: InningsState | null;
  superOver2: InningsState | null;
  completedSuperOvers: SuperOverSummary[];
  homeTeamName: string;
  awayTeamName: string;
};
```

### Validated Actions
1. **`startMatch`** (`{ kind: "startMatch", tossWinnerSide: Side, decision: "bat" | "bowl", strikerId: string, nonStrikerId: string, bowlerId: string }`)
   - Only in `awaitingToss` (`409 period_closed` otherwise).
   - Derives `battingSide` and `bowlingSide` from toss + decision.
   - `strikerId !== nonStrikerId`, both in batting team's frozen `starters`.
   - `bowlerId` in bowling team's frozen `extras.bowlers` list (eligible Bowlers / All-rounders from 4D snapshot!).
   - Initializes `innings1`, sets `phase = "innings1"`.

2. **`startInnings2`** (`{ kind: "startInnings2", strikerId: string, nonStrikerId: string, bowlerId: string }`)
   - Only in `inningsBreak`. Swaps batting/bowling sides from `innings1`.
   - Sets `target = innings1.runs + 1`, `phase = "innings2"`.

3. **`startSuperOver`** (`{ kind: "startSuperOver", firstSide: Side, strikerId: string, nonStrikerId: string, bowlerId: string }`)
   - Only in `awaitingSuperOver` (for `superOver1`, defaulting `firstSide` to `innings2.battingSide` per ICC convention — or explicit parameter) or `superOverBreak` (for `superOver2`, opposite side!).
   - Max **6 legal balls**, max **2 wickets**, each bowler allowed **1 over** in a Super Over (`<= 6` legal balls).
   - Moves to `superOver1` or `superOver2`.

4. **`selectBowler`** (`{ kind: "selectBowler", bowlerId: string }`)
   - Allowed only when active innings has `bowlerId === null` (immediately after an over completes!).
   - `bowlerId` must be in bowling team's `extras.bowlers`, `bowlerId !== lastOverBowlerId` (no consecutive overs!), and `Math.floor(bowlerLegalBalls[bowlerId] / 6) < maxBowlerOvers` (where `maxBowlerOvers` is `config.bowlerOvers` in regulation, `1` in Super Over).

5. **`delivery`**
   ```ts
   {
     kind: "delivery",
     extra: "none" | "wide" | "noBall" | "bye" | "legBye",
     runs: number,            // integer 0..6 (bat runs for none/noBall; running extras for wide/bye/legBye)
     wicket: null | {
       kind: "bowled" | "caught" | "lbw" | "runOut" | "stumped" | "hitWicket",
       outPlayerId: string,   // must be strikerId or nonStrikerId (only runOut may dismiss nonStrikerId!)
       crossed: boolean,      // whether batters crossed before run-out/catch
       nextBatterId: string | null, // required unless innings ends on this wicket (wickets === maxWickets)
     }
   }
   ```
   - **Preconditions:** phase is `innings1 | innings2 | superOver1 | superOver2`, and `active.bowlerId !== null` (`409 invalid_action` prompting `selectBowler` first!).
   - **Dismissal validation by extra type:**
     - `none`: all 6 dismissal kinds allowed.
     - `wide`: only `runOut`, `stumped`, `hitWicket` allowed (`bowled`/`caught`/`lbw` rejected `422`).
     - `noBall`: only `runOut` allowed (all other dismissals rejected `422`).
     - `bye` / `legBye`: only `runOut` allowed.
   - **Runs & extras accounting:**
     - `none`: `totalRuns = runs` → batter `+= runs`, bowler `+= runs`, team `+= runs`, `legalBalls += 1`, `batterBalls += 1`, `bowlerLegalBalls += 1`, track `fours` (`runs === 4`) / `sixes` (`runs === 6`).
     - `wide`: `totalRuns = 1 + runs` → `wides += 1 + runs`, bowler `+= 1 + runs`, `bowlerWides += 1`, team `+= 1 + runs`, **no legal ball** (`legalBalls` unchanged).
     - `noBall`: `totalRuns = 1 + runs` → `noBalls += 1`, batter `+= runs`, bowler `+= 1 + runs`, `bowlerNoBalls += 1`, team `+= 1 + runs`, **no legal ball** (Decision #2 confirms whether `batterBalls` increments on no-ball; default: `no`, matching standard scoring when wide/nb excluded).
     - `bye` / `legBye`: `totalRuns = runs` → `byes`/`legByes += runs`, team `+= runs`, **bowler runs unchanged**, `legalBalls += 1`, `batterBalls += 1`, `bowlerLegalBalls += 1`.
   - **Wicket handling:**
     - Increments `active.wickets`; marks `outPlayerId` in `outPlayerIds`.
     - Credits `bowlerWickets[bowlerId] += 1` **unless** `wicket.kind === "runOut"`.
     - If `active.wickets < maxWickets`: `nextBatterId` is required, must be in batting team's `starters`, and not already in `battingOrder` (cannot re-bat!). Places `nextBatterId` at the dismissed player's crease.
     - If `active.wickets === maxWickets`: `nextBatterId` must be `null`; innings ends immediately.
   - **Strike rotation (exact order!):**
     1. Compute running count for swap: `runs` (for `none`, `noBall`, `bye`, `legBye`, `wide` — on `wide`/`noBall`, only completed running `runs` swap strike, NOT the 1 penalty run!).
     2. If no wicket, or if `runOut` with `crossed`: swap `strikerId ↔ nonStrikerId` when `runs % 2 === 1` (for `runOut`, honor `crossed` directly).
     3. If `legalBalls % 6 === 0` (on a legal ball only, **and** innings not finished):
        - Swap `strikerId ↔ nonStrikerId`.
        - Set `lastOverBowlerId = bowlerId`, `bowlerId = null` (forces `selectBowler` before next ball).
        - Clear `thisOver = []` (after recording current ball chip, or keep completed over visible until first ball of next over — recommended: clear when next legal/extra ball starts or store `lastOver` chip!).
   - **Innings / Match end checks (immediately on every ball!):**
     - `innings1`: if `legalBalls === overs * 6 || wickets === side - 1` → `phase = "inningsBreak"`.
     - `innings2`:
       - If `runs >= target` → `phase = "readyToFinalize"` (**immediate chase stop!**).
       - Else if `legalBalls === overs * 6 || wickets === side - 1`:
         - If `runs < target - 1` → `phase = "readyToFinalize"` (defending side wins by runs!).
         - Else (`runs === target - 1`) → `phase = "awaitingSuperOver"` (tie!).
     - `superOver1`: if `legalBalls === 6 || wickets === 2` → `phase = "superOverBreak"`.
     - `superOver2`:
       - If `runs >= superOver1.runs + 1` → finalize `SuperOverSummary`, push to `completedSuperOvers`, `phase = "readyToFinalize"`.
       - Else if `legalBalls === 6 || wickets === 2`:
         - Push `SuperOverSummary` to `completedSuperOvers`.
         - If `runs < superOver1.runs` → `phase = "readyToFinalize"`.
         - Else (Super Over tied!) → reset `superOver1 = null`, `superOver2 = null`, `superOverRound++`, `phase = "awaitingSuperOver"`.

### Public Projection (`score` + `liveMeta`)
- **`score` (EXACT 5 keys for `CricketScore.parse`):**
  - During `awaitingToss` / `innings1` / `inningsBreak`: `{ innings: 1, runs: i1.runs, wickets: i1.wickets, legalBalls: i1.legalBalls, target: 0 }`
  - During `innings2` / `awaitingSuperOver` / `superOver*` / `readyToFinalize`: `{ innings: 2, runs: i2.runs, wickets: i2.wickets, legalBalls: i2.legalBalls, target: state.target }`
- **`liveMeta` (strictly allowlisted, ZERO `playerId`s, ZERO nested arrays):**
  - `phase`, `overs`, `bowlerOvers`, `side`, `tossWinnerSide`, `tossDecision`
  - `firstInnings`: `{ side, runs, wickets, legalBalls, wides, noBalls, byes, legByes }` (nullable)
  - `secondInnings`: `{ side, runs, wickets, legalBalls, wides, noBalls, byes, legByes }` (nullable)
  - `requiredRuns`: integer (`innings2` only)
  - `ballsRemaining`: integer (`innings2` only)
  - `requiredRate`: string formatted to 2 decimals server-side (e.g. `"8.50"`, never float drift in UI!)
  - `runRate`: string formatted to 2 decimals server-side
  - `thisOver`: `string[]` (e.g. `["0", "1", "4", "Wd", "W", "6"]`)
  - `striker`: `{ jerseyNumber, displayName, runs, balls }` (nullable)
  - `nonStriker`: `{ jerseyNumber, displayName, runs, balls }` (nullable)
  - `bowler`: `{ jerseyNumber, displayName, legalBalls, runs, wickets }` (nullable)
  - `superOvers`: `SuperOverSummary[]`
  - `superOverLive`: `{ side, runs, wickets, legalBalls, target }` (nullable, while `superOver1`/`superOver2` active)

### Terminal Validation (`validateCricketTerminal`)
- `phase === "readyToFinalize"` (`409 match_not_complete`)
- `innings1` finished (`legalBalls === overs * 6 || wickets === side - 1`)
- Either:
  - Chase won (`innings2.runs >= innings1.runs + 1`), outcome: `"{Winner} won by {wktsLeft} wicket(s)"`
  - Defended (`innings2` finished & `innings2.runs < innings1.runs`), outcome: `"{Winner} won by {margin} run(s)"`
  - Tie resolved by `completedSuperOvers` last entry (`secondRuns !== firstRuns`), outcome: `"{Winner} won via Super Over ({fRuns}/{fWkts} vs {sRuns}/{sWkts})"` (matches `competition.ts` `validateOutcome`!)
- Rejects incomplete innings, unresolved ties, or `superOver` on non-tied regulation matches.

---

## 4. Flutter UI Spec (`lib/sports/scoring/cricket_scoring.dart`)

Reuses `ScoringController` and `scoring_shell.dart` (`Wrap`-safe everywhere for `320px + 1.5x` dark mode!).

1. **Toss & Openers Wizard (`awaitingToss`):**
   - Toss winner `SegmentedButton`, Bat/Bowl `SegmentedButton`, Striker / Non-Striker / Opening Bowler pickers (bowler picker filtered strictly to `extras.bowlers`).
2. **Scoreboard Header:**
   - `TeamName` + `Runs/Wickets (Overs)` (computed strictly from integer `legalBalls`: `${legalBalls ~/ 6}.${legalBalls % 6}`).
   - `Target`, `Need X off Y balls`, `RRR` (during `innings2`), `Super Over` banner when active.
   - `This over` chip strip (`0`, `1`, `4`, `6`, `Wd`, `Nb`, `B`, `Lb`, `W`).
3. **Current Batters & Bowler Cards:**
   - Striker highlighted with `Icons.sports_cricket` + `* (Strike)` text label (never color-only!).
   - Bowler card showing `O-R-W` (e.g. `2.3-18-1`).
4. **Over-end Bowler Picker Banner (`bowlerId == null`):**
   - Disables delivery buttons and shows prominent `Select next bowler` button listing eligible bowlers with overs remaining (`X/max ov`) and blocking the previous over's bowler with text `"Just bowled"`.
5. **Delivery Pad (`Wrap`):**
   - Primary scoring chips/buttons: **`0`**, **`1`**, **`2`**, **`3`**, **`4`**, **`6`**
   - Extras row: **`Wd`**, **`Nb`**, **`B`**, **`Lb`** (opens quick `0..4` extra-runs selector)
   - **`Wicket`** button (opens modal sheet: dismissal type filtered by extra type, out player if `runOut`, crossed checkbox, next batter picker unless all-out!)
6. **Innings Break & Super Over Modals (`inningsBreak`, `awaitingSuperOver`, `superOverBreak`):**
   - Same clean Striker / Non-Striker / Bowler opener picker.
7. **Recent Events + Undo/Note + Finalize:**
   - Identical `ScoringController` undo (`void` with reason), commentary note, and confirmation dialog gated on `controller.isReadyToFinalize`.
8. **Spectator Updates (`lib/sports/competition.dart`):**
   - Enable live scoring & `Timeline` / `Stats` tabs for **all 4 sports** (`hasLiveScoring = true` — or remove the boolean gate entirely!).
   - Complete `switch (widget.sport)` with `Sport.cricket => CricketLiveScorerPage(...)`.
   - On `PublicFixturePage` Cricket card: show `1st Innings`, `2nd Innings`, `Target` / `RRR`, `This over` chips, and `Super Over` summary when played.

---

## 5. Verification & Acceptance Checklist (Core)

| Layer | File | Required Cases |
|---|---|---|
| Pure TS domain | `backend/test/cricket-scoring.test.ts` | Toss/openers validation (non-bowler rejected); `0/1/2/3/4/6`; **wide/no-ball do NOT increment `legalBalls`**; bye/leg-bye do NOT charge bowler runs; **odd runs swap strike**; **end of 6 legal balls swaps strike, clears `bowlerId`, blocks same bowler next over**; bowler over cap (`bowlerOvers: 1, 2, 4`); all 6 dismissals (`runOut` on wide/nb allowed, `bowled` on wide rejected, `runOut` excluded from bowler wickets); all-out ends innings (`wickets === side - 1`); **chase stops immediately at `target`**; defended total win by runs; **tied match → Super Over → win**; **tied Super Over → repeat Super Over round 2 → win**; `score` strictly matches 5-key `CricketScore.parse` even during Super Over (`innings: 2`, `wickets <= 10`, `legalBalls <= 120`); **zero nested arrays**; void replay rolls back runs, wickets, legal balls, strike, `thisOver`, bowler stats, and chase completion; voiding `startInnings2` with balls in innings 2 fails (`409`). |
| Emulator API | `backend/test/scoring-cricket.mjs` | Full 3-team **5-over Cricket** tournament with **`TEST_SCORING` off**: 4D lineup with `captain`, `keeper`, `bowlers` → draw → publish → schedule → assign scorer → start → toss/openers → legal deliveries, wide, no-ball, bye, wicket + next batter, over-end bowler switch, **void delivery**, innings break → chase tie → **Super Over** → real `finalize` (`simulated: false`, `Super Over` outcome) → Final win by wickets → `inspectCompetition()` exit `0`. Negative: unassigned `403`, competing scorer race `[200, 409]`, consecutive bowler `422`, delivery after chase clinch `409`, finalize while tied `409`. |
| Competition suite | `backend/test/competition.mjs` | Update/retire `scoring_unavailable` check (all 4 sports now have live engines!). Keep 4-sport `TEST_SCORING=emulator` regression pilot intact. |
| Flutter widget | `test/scoring_cricket_test.dart` | `CricketLiveScorerPage` on **dark mode + `320px` + `1.5x` text scale** (zero overflow!), toss wizard, striker icon+`*` badge, `0/1/4/6` delivery dispatch, over-end bowler prompt, `Finalize match` disabled until `readyToFinalize`. |
| Regression | Full matrix | `tsc --noEmit`, `npm.cmd test --prefix backend`, `flutter analyze --no-pub`, `flutter test --no-pub`, `npm.cmd run test:local --prefix backend` (auth+firestore emulators, incl. `scoring-cricket.mjs`). |

---

## 6. Optional Parts (Clearly Split: Recommended in 5E vs Deferred)

### A. Recommended Optional Upgrades *(High value, low effort — can fold straight into 5E!)*

| # | Optional Feature | Why it helps | Est. effort |
|---|---|---|---:|
| **O1** | **Incremental `dirtyStats` write optimization** in `commands/scoring.ts` & `ScoringEngine` | Right now `events` rewrites **all** non-zero `stats/{entryId}` docs on every action. For a 20-over Cricket match (22 players × ~250 balls), that's ~**5,500 Firestore writes/match** instead of **~500–750 writes/match** (~**85% Spark free-tier savings**!). Only rewrite players whose stat totals changed since the previous event (and still rewrite full set on `void`/`correct`). | 1–1.5 h |
| **O2** | **20-over read/write budget benchmark test** (`backend/test/cricket-budget.test.mjs`) | Automatically plays a full 20-over match (240+ legal balls + extras + 1 mid-match void) on the emulator, printing exact total Firestore reads, writes, `publicFixtures/{id}` bytes (assert `< 4 KB`), and `matches/{id}` bytes, plus transaction replay time (3 `batchGet` chunks). Gives concrete numbers ahead of **Stage 5F**! | 1 h |
| **O3** | **Cross-language golden traces** (`backend/test/scoring-traces/cricket.json` + Dart check) | Guarantees exact parity between TypeScript and Dart decoding of `CricketScore` + `liveMeta` (including chase + Super Over + voided ball). Optionally add the deferred `football.json`, `volleyball.json`, `basketball.json` traces in 5F. | 1 h |
| **O4** | **Retire `scoring_unavailable` dead branch & keep `TEST_SCORING` isolated** | With Cricket complete, all 4 Release A sports have real live engines. Keep `getScoringEngine` guard for safety (unit-tested with an invalid sport cast) and switch `competition.mjs`'s first test to assert `501` only for unknown/unsupported sports or verify `TEST_SCORING=emulator` isolation. | 0.5 h |
| **O5** | **Quick `"Undo last ball"` shortcut button** on `CricketLiveScorerPage` | Cricket scorers fix mis-taps constantly (`Wd` vs `1`). A one-tap `"Undo #N"` button next to the delivery pad (still opening the required reason dialog, never skipping audit!) saves scrolling down to Recent Events during rapid over scoring. | 0.5 h |
| **O6** | **`extras` validation in `POST /lineup` for Cricket** | Allow pre-ball confirmation/re-ordering of `captain`, `keeper`, `bowlers` within the frozen 4D XI (already partially supported via `validateLineup` in `ScoringEngine`). | 0.5 h |

### B. Optional Cricket Enhancements *(Post-Release A / Stage 6+ — Skip in 5E unless specifically wanted)*

| # | Optional Feature | Notes / Complexity |
|---|---|---|
| **D1** | **Free Hit after No Ball** | Track `freeHitNext: boolean` in `InningsState` (blocks `bowled`/`caught`/`lbw`/`stumped`/`hitWicket` on next legal ball; `runOut` still allowed; persists across consecutive wides/no-balls). Nice local league feature, ~1 h. |
| **D2** | **Split Batting / Bowling Scorecard tables in `MatchStatsTab`** | Current `MatchStatsTab` displays flat player stat cards (`runs • balls • wickets • extras`). Splitting Cricket's Stats tab into proper **Batting** (`R (B) 4s 6s SR`) and **Bowling** (`O-R-W Econ`) tables dramatically improves spectator readability! (~1.5–2 h, UI-only using fields already stored in `stats` totals.) |
| **D3** | **Fall of Wickets (FoW) & Partnership chips** | Add compact `fallOfWickets` list (e.g. `1-24 (4.1), 2-58 (8.3)`) inside `liveMeta` or a dedicated `stats/summary` doc so `publicFixtures/{id}` stays `< 4 KB`. (~1.5 h.) |
| **D4** | **Retired Hurt / Concussion Substitute** | Allows a batter to leave the crease without incrementing `wickets`, and optionally return later or swap from bench. Requires extra batter lifecycle states (`retiredHurt` vs `out`). (~2–3 h.) |
| **D5** | **Wide / No-ball run-penalty configurability** | Preset currently fixes penalty = `1` extra run. Some gully/box-cricket leagues play `0`-run wide or `2`-run no-ball. Keep `1` for Release A; make configurable later. (~1–2 h.) |
| **D6** | **Separate `amend` command (in-place delivery edit)** | Today corrections use `void` + re-enter (safe, auditable, simple). Adding `POST /events/{seq}/amend` lets a scorer change a ball from `1` to `4` in one atomic request without voiding + re-entering. (~2–3 h.) |
| **D7** | **Rich Ball-by-ball visuals (Manhattan / Worm chart / Over summary)** | Visual run-rate & wicket charts built from paginated `timeline` or a compact `oversSummary` doc (zero extra reads on scoreboard!). (~3–5 h.) |
| **D8** | **DLS / Rain-reduced overs** | Complex target recalculation; Release A uses existing organizer `review` / `resolveReview` path for abandoned/rain-affected fixtures. (Defer to post-launch.) |
| **D9** | **Wagon wheel / pitch map / auto-commentary templates** | Heavy UX scope; out of scope for Release A. |

---

## 7. Decisions to Confirm Before Coding

1. **Optional items to include right now in 5E:** Recommend including **O1 (incremental `dirtyStats`)**, **O2 (20-over budget benchmark)**, **O4 (retire `scoring_unavailable`)**, and **O5 (quick Undo Last Ball button)** — optionally **D1 (Free Hit)** and **D2 (Batting/Bowling split Scorecard tab)** if you want them in Release A.
2. **No-ball `batterBalls` count:** Standard cricket counts a no-ball as a ball faced by the batter (wides excluded). Confirm counting `batterBalls += 1` on `noBall` (or keeping both wides and no-balls excluded for simpler beginner rules).
3. **Stumped / Hit-wicket on Wide:** Allow `runOut`, `stumped`, and `hitWicket` on a `wide` *(recommended, matches ICC laws)*, and only `runOut` on `noBall` / `bye` / `legBye`.
4. **Super Over repeat ties:** Allow infinite repeat Super Overs (`superOverRound++`) until decided *(recommended — never finalize a tie!)*.
5. **Run-out on `bye` / `legBye` / `wide`:** Require explicit `crossed: boolean` checkbox in the wicket dialog (keeps strike exact without ambiguous inference).
