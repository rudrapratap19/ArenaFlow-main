import type { Side } from "../draw.ts";
import type { RecordData } from "../../local/store.ts";
import {
  exactKeys,
  isSide,
  nonNegInt,
  requireScoring,
  type FrozenLineup,
  type LiveProjection,
  type RosterPlayer,
  type ScoringEvent,
  type StatEntry,
  type TerminalResult,
} from "./shared.ts";

export type CricketPhase =
  | "awaitingToss"
  | "innings1"
  | "inningsBreak"
  | "innings2"
  | "awaitingSuperOver"
  | "superOver1"
  | "superOverBreak"
  | "superOver2"
  | "readyToFinalize";

export type DismissalKind =
  | "bowled"
  | "caught"
  | "lbw"
  | "runOut"
  | "stumped"
  | "hitWicket";

export type ExtraKind = "none" | "wide" | "noBall" | "bye" | "legBye";

export type FallOfWicket = {
  wicket: number;
  runs: number;
  legalBalls: number;
  batterName: string;
};

export type InningsState = {
  battingSide: Side;
  bowlingSide: Side;
  runs: number;
  wickets: number;
  legalBalls: number; // integer ONLY — never decimal overs
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
  thisOver: string[];
  overRuns: number[]; // D7: total runs scored per over (Manhattan chart)
  freeHitNext: boolean; // D1: free hit active on next delivery after no-ball
  fallOfWickets: FallOfWicket[]; // D3
  strikerId: string | null;
  nonStrikerId: string | null;
  bowlerId: string | null;
  lastOverBowlerId: string | null;
  battingOrder: string[];
  outPlayerIds: string[];
  retiredHurtIds: string[]; // D4
  batterRuns: Record<string, number>;
  batterBalls: Record<string, number>;
  fours: Record<string, number>;
  sixes: Record<string, number>;
  bowlerLegalBalls: Record<string, number>;
  bowlerRuns: Record<string, number>;
  bowlerWickets: Record<string, number>;
  bowlerWides: Record<string, number>;
  bowlerNoBalls: Record<string, number>;
};

export type SuperOverSummary = {
  round: number;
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
  overs: number;
  bowlerOvers: number;
  side: number;
  widePenalty: number; // D5: defaults to 1
  noBallPenalty: number; // D5: defaults to 1
  tossWinnerSide: Side | null;
  tossDecision: "bat" | "bowl" | null;
  target: number; // 0 during innings 1; innings1.runs + 1 during innings 2
  innings1: InningsState | null;
  innings2: InningsState | null;
  superOverRound: number;
  superOver1: InningsState | null;
  superOver2: InningsState | null;
  completedSuperOvers: SuperOverSummary[];
  homeTeamName: string;
  awayTeamName: string;
};

function penaltyValue(raw: unknown): number {
  if (raw === 0 || raw === 1 || raw === 2) return raw;
  return 1;
}

export function initCricketState(params: {
  config: RecordData;
  home: FrozenLineup;
  away: FrozenLineup;
}): CricketState {
  const { config, home, away } = params;
  return {
    engineVersion: 1,
    phase: "awaitingToss",
    overs: config.overs as number,
    bowlerOvers: config.bowlerOvers as number,
    side: config.side as number,
    widePenalty: penaltyValue(config.widePenalty),
    noBallPenalty: penaltyValue(config.noBallPenalty),
    tossWinnerSide: null,
    tossDecision: null,
    target: 0,
    innings1: null,
    innings2: null,
    superOverRound: 0,
    superOver1: null,
    superOver2: null,
    completedSuperOvers: [],
    homeTeamName: home.teamName,
    awayTeamName: away.teamName,
  };
}

function initInnings(
  battingSide: Side,
  bowlingSide: Side,
  strikerId: string,
  nonStrikerId: string,
  bowlerId: string,
): InningsState {
  return {
    battingSide,
    bowlingSide,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
    thisOver: [],
    overRuns: [],
    freeHitNext: false,
    fallOfWickets: [],
    strikerId,
    nonStrikerId,
    bowlerId,
    lastOverBowlerId: null,
    battingOrder: [strikerId, nonStrikerId],
    outPlayerIds: [],
    retiredHurtIds: [],
    batterRuns: { [strikerId]: 0, [nonStrikerId]: 0 },
    batterBalls: { [strikerId]: 0, [nonStrikerId]: 0 },
    fours: {},
    sixes: {},
    bowlerLegalBalls: {},
    bowlerRuns: {},
    bowlerWickets: {},
    bowlerWides: {},
    bowlerNoBalls: {},
  };
}

function cloneState(s: CricketState): CricketState {
  return structuredClone(s);
}

function playerMap(lineup: FrozenLineup): Map<string, RosterPlayer> {
  return new Map(lineup.players.map((p) => [p.playerId, p]));
}

function playerTag(p: RosterPlayer): string {
  return `#${p.jerseyNumber} ${p.displayName}`;
}

function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function formatRate(runs: number, legalBalls: number): string {
  if (legalBalls <= 0) return "0.00";
  return ((runs * 6) / legalBalls).toFixed(2);
}

function eligibleBowlers(lineup: FrozenLineup): Set<string> {
  const raw = lineup.extras?.bowlers;
  if (Array.isArray(raw)) {
    return new Set(raw.filter((id): id is string => typeof id === "string"));
  }
  return new Set(
    lineup.players
      .filter((p) => p.role === "Bowler" || p.role === "All-rounder")
      .map((p) => p.playerId),
  );
}

function activeInnings(s: CricketState): InningsState | null {
  switch (s.phase) {
    case "innings1":
      return s.innings1;
    case "innings2":
      return s.innings2;
    case "superOver1":
      return s.superOver1;
    case "superOver2":
      return s.superOver2;
    default:
      return null;
  }
}

function isSuperOverPhase(phase: CricketPhase): boolean {
  return phase === "superOver1" || phase === "superOver2";
}

function validateOpeners(params: {
  battingLineup: FrozenLineup;
  bowlingLineup: FrozenLineup;
  strikerId: unknown;
  nonStrikerId: unknown;
  bowlerId: unknown;
}) {
  const { battingLineup, bowlingLineup, strikerId, nonStrikerId, bowlerId } =
    params;
  const batSet = new Set(battingLineup.starters);
  const bowlSet = eligibleBowlers(bowlingLineup);
  requireScoring(
    typeof strikerId === "string" &&
      typeof nonStrikerId === "string" &&
      strikerId !== nonStrikerId &&
      batSet.has(strikerId) &&
      batSet.has(nonStrikerId),
    "player_not_eligible",
  );
  requireScoring(
    typeof bowlerId === "string" && bowlSet.has(bowlerId),
    "player_not_eligible",
  );
  return { strikerId, nonStrikerId, bowlerId };
}

// O6: Validate Cricket extras (captain, keeper, bowlers) inside POST /lineup.
export function validateCricketLineup(params: {
  config: RecordData;
  side: Side;
  target: FrozenLineup;
  starters: string[];
  bench: string[];
  extras?: RecordData;
}): { starters: string[]; bench: string[]; extras?: RecordData } {
  const { config, target, starters, bench, extras } = params;
  const allowed = new Set(target.players.map((p) => p.playerId));
  const map = playerMap(target);
  requireScoring(
    Array.isArray(starters) &&
      Array.isArray(bench) &&
      bench.length === 0 &&
      starters.length === (config.side as number) &&
      new Set(starters).size === starters.length &&
      starters.every((id) => typeof id === "string" && allowed.has(id)),
    "player_not_eligible",
  );
  const source = extras ?? target.extras ?? {};
  const captain = source.captain;
  const keeper = source.keeper;
  const bowlers = source.bowlers;
  requireScoring(
    typeof captain === "string" &&
      starters.includes(captain) &&
      typeof keeper === "string" &&
      starters.includes(keeper) &&
      map.get(keeper)?.role === "Wicketkeeper",
    "player_not_eligible",
  );
  requireScoring(
    Array.isArray(bowlers) &&
      new Set(bowlers).size === bowlers.length &&
      bowlers.every(
        (id) =>
          typeof id === "string" &&
          starters.includes(id) &&
          ["Bowler", "All-rounder"].includes(map.get(id)?.role ?? ""),
      ) &&
      bowlers.length * (config.bowlerOvers as number) >= (config.overs as number),
    "player_not_eligible",
  );
  return {
    starters: starters.slice(),
    bench: [],
    extras: { captain, keeper, bowlers: (bowlers as string[]).slice() },
  };
}

export function cricketPhaseLabel(state: CricketState): string {
  switch (state.phase) {
    case "awaitingToss":
      return "Awaiting Toss";
    case "innings1":
      return "1st Innings";
    case "inningsBreak":
      return "Innings Break";
    case "innings2":
      return "2nd Innings";
    case "awaitingSuperOver":
      return `Tied — Super Over ${state.superOverRound + 1}`;
    case "superOver1":
      return `Super Over ${state.superOverRound} (1st)`;
    case "superOverBreak":
      return `Super Over ${state.superOverRound} Break`;
    case "superOver2":
      return `Super Over ${state.superOverRound} (Chase)`;
    case "readyToFinalize":
      return "Ready to Finalize";
  }
}

export function applyCricketAction(params: {
  state: CricketState;
  config: RecordData;
  homeLineup: FrozenLineup;
  awayLineup: FrozenLineup;
  action: unknown;
}): { next: CricketState; label: string; teamSide: Side | null } {
  const { homeLineup, awayLineup, action } = params;
  const s = cloneState(params.state);
  requireScoring(
    action && typeof action === "object" && !Array.isArray(action),
    "invalid_action",
  );
  const data = action as RecordData;
  const lineups: Record<Side, FrozenLineup> = {
    home: homeLineup,
    away: awayLineup,
  };
  const maps: Record<Side, Map<string, RosterPlayer>> = {
    home: playerMap(homeLineup),
    away: playerMap(awayLineup),
  };
  const kind = data.kind;

  if (kind === "startMatch") {
    exactKeys(data, [
      "kind",
      "tossWinnerSide",
      "decision",
      "strikerId",
      "nonStrikerId",
      "bowlerId",
    ]);
    requireScoring(s.phase === "awaitingToss", "period_closed", 409);
    requireScoring(isSide(data.tossWinnerSide), "invalid_action");
    requireScoring(
      data.decision === "bat" || data.decision === "bowl",
      "invalid_action",
    );
    const tossWinner: Side = data.tossWinnerSide;
    const other: Side = tossWinner === "home" ? "away" : "home";
    const battingSide: Side = data.decision === "bat" ? tossWinner : other;
    const bowlingSide: Side = battingSide === "home" ? "away" : "home";
    const openers = validateOpeners({
      battingLineup: lineups[battingSide],
      bowlingLineup: lineups[bowlingSide],
      strikerId: data.strikerId,
      nonStrikerId: data.nonStrikerId,
      bowlerId: data.bowlerId,
    });
    s.tossWinnerSide = tossWinner;
    s.tossDecision = data.decision;
    s.innings1 = initInnings(
      battingSide,
      bowlingSide,
      openers.strikerId,
      openers.nonStrikerId,
      openers.bowlerId,
    );
    s.phase = "innings1";
    const batName = lineups[battingSide].teamName;
    const tossName = lineups[tossWinner].teamName;
    return {
      next: s,
      label: `Toss: ${tossName} chose to ${data.decision} — ${batName} batting`,
      teamSide: tossWinner,
    };
  }

  if (kind === "startInnings2") {
    exactKeys(data, ["kind", "strikerId", "nonStrikerId", "bowlerId"]);
    requireScoring(s.phase === "inningsBreak" && s.innings1, "period_closed", 409);
    const battingSide = s.innings1.bowlingSide;
    const bowlingSide = s.innings1.battingSide;
    const openers = validateOpeners({
      battingLineup: lineups[battingSide],
      bowlingLineup: lineups[bowlingSide],
      strikerId: data.strikerId,
      nonStrikerId: data.nonStrikerId,
      bowlerId: data.bowlerId,
    });
    s.target = s.innings1.runs + 1;
    s.innings2 = initInnings(
      battingSide,
      bowlingSide,
      openers.strikerId,
      openers.nonStrikerId,
      openers.bowlerId,
    );
    s.phase = "innings2";
    return {
      next: s,
      label: `2nd Innings started — ${lineups[battingSide].teamName} need ${s.target} to win`,
      teamSide: battingSide,
    };
  }

  if (kind === "startSuperOver") {
    const allowed = ["kind", "strikerId", "nonStrikerId", "bowlerId"];
    if (s.phase === "awaitingSuperOver") allowed.push("firstSide");
    exactKeys(data, allowed);
    if (s.phase === "awaitingSuperOver") {
      requireScoring(isSide(data.firstSide), "invalid_action");
      const firstSide: Side = data.firstSide;
      const bowlSide: Side = firstSide === "home" ? "away" : "home";
      const openers = validateOpeners({
        battingLineup: lineups[firstSide],
        bowlingLineup: lineups[bowlSide],
        strikerId: data.strikerId,
        nonStrikerId: data.nonStrikerId,
        bowlerId: data.bowlerId,
      });
      s.superOverRound++;
      s.superOver1 = initInnings(
        firstSide,
        bowlSide,
        openers.strikerId,
        openers.nonStrikerId,
        openers.bowlerId,
      );
      s.superOver2 = null;
      s.phase = "superOver1";
      return {
        next: s,
        label: `Super Over ${s.superOverRound} started — ${lineups[firstSide].teamName} batting`,
        teamSide: firstSide,
      };
    }
    requireScoring(s.phase === "superOverBreak" && s.superOver1, "period_closed", 409);
    const firstSide = s.superOver1.battingSide;
    const chaseSide = s.superOver1.bowlingSide;
    const openers = validateOpeners({
      battingLineup: lineups[chaseSide],
      bowlingLineup: lineups[firstSide],
      strikerId: data.strikerId,
      nonStrikerId: data.nonStrikerId,
      bowlerId: data.bowlerId,
    });
    s.superOver2 = initInnings(
      chaseSide,
      firstSide,
      openers.strikerId,
      openers.nonStrikerId,
      openers.bowlerId,
    );
    s.phase = "superOver2";
    return {
      next: s,
      label: `Super Over ${s.superOverRound} chase — ${lineups[chaseSide].teamName} need ${s.superOver1.runs + 1}`,
      teamSide: chaseSide,
    };
  }

  if (kind === "selectBowler") {
    exactKeys(data, ["kind", "bowlerId"]);
    const inn = activeInnings(s);
    requireScoring(inn, "period_closed", 409);
    requireScoring(inn.bowlerId === null, "invalid_action", 409);
    const bowlSet = eligibleBowlers(lineups[inn.bowlingSide]);
    const bowlerId = data.bowlerId;
    requireScoring(
      typeof bowlerId === "string" &&
        bowlSet.has(bowlerId) &&
        bowlerId !== inn.lastOverBowlerId,
      "player_not_eligible",
    );
    const maxBowlerOvers = isSuperOverPhase(s.phase) ? 1 : s.bowlerOvers;
    const bowledBalls = inn.bowlerLegalBalls[bowlerId] ?? 0;
    requireScoring(
      Math.floor(bowledBalls / 6) < maxBowlerOvers,
      "player_not_eligible",
    );
    inn.bowlerId = bowlerId;
    inn.thisOver = [];
    const bp = maps[inn.bowlingSide].get(bowlerId)!;
    return {
      next: s,
      label: `Over ${Math.floor(inn.legalBalls / 6) + 1} — ${playerTag(bp)} bowling`,
      teamSide: inn.bowlingSide,
    };
  }

  // D4: Retired Hurt without incrementing wickets.
  if (kind === "retire") {
    exactKeys(data, ["kind", "batterId", "nextBatterId"]);
    const inn = activeInnings(s);
    requireScoring(inn, "period_closed", 409);
    const batterId = data.batterId;
    const nextBatterId = data.nextBatterId;
    requireScoring(
      typeof batterId === "string" &&
        (batterId === inn.strikerId || batterId === inn.nonStrikerId),
      "player_not_eligible",
    );
    const batSet = new Set(lineups[inn.battingSide].starters);
    requireScoring(
      typeof nextBatterId === "string" &&
        batSet.has(nextBatterId) &&
        nextBatterId !== inn.strikerId &&
        nextBatterId !== inn.nonStrikerId &&
        !inn.outPlayerIds.includes(nextBatterId) &&
        (!inn.battingOrder.includes(nextBatterId) ||
          inn.retiredHurtIds.includes(nextBatterId)),
      "player_not_eligible",
    );
    if (!inn.retiredHurtIds.includes(batterId)) {
      inn.retiredHurtIds.push(batterId);
    }
    inn.retiredHurtIds = inn.retiredHurtIds.filter((id) => id !== nextBatterId);
    if (!inn.battingOrder.includes(nextBatterId)) {
      inn.battingOrder.push(nextBatterId);
    }
    if (inn.strikerId === batterId) inn.strikerId = nextBatterId;
    else inn.nonStrikerId = nextBatterId;
    const outP = maps[inn.battingSide].get(batterId)!;
    const inP = maps[inn.battingSide].get(nextBatterId)!;
    return {
      next: s,
      label: `Retired hurt — ${playerTag(outP)}; ${playerTag(inP)} in`,
      teamSide: inn.battingSide,
    };
  }

  if (kind === "delivery") {
    exactKeys(data, ["kind", "extra", "runs", "wicket"]);
    const inn = activeInnings(s);
    requireScoring(inn, "period_closed", 409);
    requireScoring(inn.bowlerId !== null && inn.strikerId && inn.nonStrikerId, "invalid_action", 409);
    const extra = data.extra as ExtraKind;
    requireScoring(
      extra === "none" ||
        extra === "wide" ||
        extra === "noBall" ||
        extra === "bye" ||
        extra === "legBye",
      "invalid_action",
    );
    const runs = nonNegInt(data.runs, "invalid_action");
    requireScoring(runs <= 6, "invalid_action");

    const isSuper = isSuperOverPhase(s.phase);
    const maxBalls = isSuper ? 6 : s.overs * 6;
    const maxWickets = isSuper ? 2 : s.side - 1;
    const bowlerId = inn.bowlerId;
    const strikerId = inn.strikerId;
    const nonStrikerId = inn.nonStrikerId;
    const isLegal = extra === "none" || extra === "bye" || extra === "legBye";
    const wasFreeHit = inn.freeHitNext;

    // Validate wicket if present.
    let wicketInfo: {
      kind: DismissalKind;
      outPlayerId: string;
      crossed: boolean;
      nextBatterId: string | null;
    } | null = null;
    if (data.wicket !== null) {
      exactKeys(
        data.wicket,
        ["kind", "outPlayerId", "crossed", "nextBatterId"],
        "invalid_action",
      );
      const w = data.wicket as RecordData;
      const wKind = w.kind as DismissalKind;
      requireScoring(
        wKind === "bowled" ||
          wKind === "caught" ||
          wKind === "lbw" ||
          wKind === "runOut" ||
          wKind === "stumped" ||
          wKind === "hitWicket",
        "invalid_action",
      );
      // D1: On a Free Hit, only runOut is permitted!
      if (wasFreeHit) {
        requireScoring(wKind === "runOut", "invalid_action");
      } else if (extra === "wide") {
        requireScoring(
          wKind === "runOut" || wKind === "stumped" || wKind === "hitWicket",
          "invalid_action",
        );
      } else if (extra === "noBall" || extra === "bye" || extra === "legBye") {
        requireScoring(wKind === "runOut", "invalid_action");
      }
      const outId = w.outPlayerId;
      requireScoring(
        typeof outId === "string" &&
          (outId === strikerId ||
            (wKind === "runOut" && outId === nonStrikerId)),
        "player_not_eligible",
      );
      requireScoring(typeof w.crossed === "boolean", "invalid_action");
      const nextBat = w.nextBatterId;
      const willBeAllOut = inn.wickets + 1 >= maxWickets;
      if (willBeAllOut) {
        requireScoring(nextBat === null, "invalid_action");
      } else {
        const batSet = new Set(lineups[inn.battingSide].starters);
        requireScoring(
          typeof nextBat === "string" &&
            batSet.has(nextBat) &&
            nextBat !== strikerId &&
            nextBat !== nonStrikerId &&
            !inn.outPlayerIds.includes(nextBat) &&
            (!inn.battingOrder.includes(nextBat) ||
              inn.retiredHurtIds.includes(nextBat)),
          "player_not_eligible",
        );
      }
      wicketInfo = {
        kind: wKind,
        outPlayerId: outId,
        crossed: w.crossed,
        nextBatterId: nextBat as string | null,
      };
    }

    // Apply runs & extras.
    const overIdx = Math.floor(inn.legalBalls / 6);
    while (inn.overRuns.length <= overIdx) {
      inn.overRuns.push(0);
    }

    let ballRuns = 0;
    let chip = "";
    if (extra === "none") {
      ballRuns = runs;
      inn.runs += runs;
      inn.batterRuns[strikerId] = (inn.batterRuns[strikerId] ?? 0) + runs;
      inn.batterBalls[strikerId] = (inn.batterBalls[strikerId] ?? 0) + 1;
      if (runs === 4) inn.fours[strikerId] = (inn.fours[strikerId] ?? 0) + 1;
      if (runs === 6) inn.sixes[strikerId] = (inn.sixes[strikerId] ?? 0) + 1;
      inn.bowlerRuns[bowlerId] = (inn.bowlerRuns[bowlerId] ?? 0) + runs;
      inn.legalBalls++;
      inn.bowlerLegalBalls[bowlerId] = (inn.bowlerLegalBalls[bowlerId] ?? 0) + 1;
      inn.freeHitNext = false;
      chip = String(runs);
    } else if (extra === "wide") {
      ballRuns = s.widePenalty + runs;
      inn.runs += ballRuns;
      inn.wides += ballRuns;
      inn.bowlerRuns[bowlerId] = (inn.bowlerRuns[bowlerId] ?? 0) + ballRuns;
      inn.bowlerWides[bowlerId] = (inn.bowlerWides[bowlerId] ?? 0) + ballRuns;
      chip = runs > 0 ? `${runs}Wd` : "Wd";
    } else if (extra === "noBall") {
      ballRuns = s.noBallPenalty + runs;
      inn.runs += ballRuns;
      inn.noBalls += s.noBallPenalty;
      inn.batterRuns[strikerId] = (inn.batterRuns[strikerId] ?? 0) + runs;
      inn.batterBalls[strikerId] = (inn.batterBalls[strikerId] ?? 0) + 1;
      if (runs === 4) inn.fours[strikerId] = (inn.fours[strikerId] ?? 0) + 1;
      if (runs === 6) inn.sixes[strikerId] = (inn.sixes[strikerId] ?? 0) + 1;
      inn.bowlerRuns[bowlerId] = (inn.bowlerRuns[bowlerId] ?? 0) + ballRuns;
      inn.bowlerNoBalls[bowlerId] =
        (inn.bowlerNoBalls[bowlerId] ?? 0) + s.noBallPenalty;
      inn.freeHitNext = true; // D1: next delivery is a Free Hit
      chip = runs > 0 ? `${runs}Nb` : "Nb";
    } else if (extra === "bye") {
      ballRuns = runs;
      inn.runs += runs;
      inn.byes += runs;
      inn.batterBalls[strikerId] = (inn.batterBalls[strikerId] ?? 0) + 1;
      inn.legalBalls++;
      inn.bowlerLegalBalls[bowlerId] = (inn.bowlerLegalBalls[bowlerId] ?? 0) + 1;
      inn.freeHitNext = false;
      chip = `${runs}B`;
    } else {
      ballRuns = runs;
      inn.runs += runs;
      inn.legByes += runs;
      inn.batterBalls[strikerId] = (inn.batterBalls[strikerId] ?? 0) + 1;
      inn.legalBalls++;
      inn.bowlerLegalBalls[bowlerId] = (inn.bowlerLegalBalls[bowlerId] ?? 0) + 1;
      inn.freeHitNext = false;
      chip = `${runs}Lb`;
    }
    inn.overRuns[overIdx] += ballRuns;

    let label = "";
    const bp = maps[inn.bowlingSide].get(bowlerId)!;
    const sp = maps[inn.battingSide].get(strikerId)!;
    const overStr = formatOvers(inn.legalBalls);

    if (wicketInfo) {
      inn.wickets++;
      inn.outPlayerIds.push(wicketInfo.outPlayerId);
      const outP = maps[inn.battingSide].get(wicketInfo.outPlayerId)!;
      // D3: record Fall of Wicket.
      inn.fallOfWickets.push({
        wicket: inn.wickets,
        runs: inn.runs,
        legalBalls: inn.legalBalls,
        batterName: outP.displayName,
      });
      if (wicketInfo.kind !== "runOut") {
        inn.bowlerWickets[bowlerId] = (inn.bowlerWickets[bowlerId] ?? 0) + 1;
      }
      if (wicketInfo.nextBatterId) {
        const nextBat = wicketInfo.nextBatterId;
        inn.retiredHurtIds = inn.retiredHurtIds.filter((id) => id !== nextBat);
        if (!inn.battingOrder.includes(nextBat)) {
          inn.battingOrder.push(nextBat);
        }
        if (wicketInfo.outPlayerId === inn.strikerId) {
          inn.strikerId = nextBat;
        } else {
          inn.nonStrikerId = nextBat;
        }
        if (wicketInfo.crossed) {
          [inn.strikerId, inn.nonStrikerId] = [inn.nonStrikerId, inn.strikerId];
        }
      }
      chip = extra === "none" ? "W" : `${chip}+W`;
      label = `${overStr} WICKET (${wicketInfo.kind}) — ${playerTag(outP)} b ${playerTag(bp)}${runs > 0 ? ` (+${ballRuns})` : ""}`;
    } else {
      if (runs % 2 === 1) {
        [inn.strikerId, inn.nonStrikerId] = [inn.nonStrikerId, inn.strikerId];
      }
      const extraDesc =
        extra === "wide"
          ? " wide"
          : extra === "noBall"
            ? " no-ball (Free Hit)"
            : extra === "bye"
              ? " bye"
              : extra === "legBye"
                ? " leg-bye"
                : runs === 4
                  ? " FOUR"
                  : runs === 6
                    ? " SIX"
                    : "";
      label = `${overStr} ${playerTag(sp)} ${ballRuns} run${ballRuns === 1 ? "" : "s"}${extraDesc}`;
    }

    // Keep completed over visible in thisOver until selectBowler clears it.
    inn.thisOver.push(chip);

    // Check innings / match end immediately before over-end bowler clear.
    let ended = false;
    if (s.phase === "innings1") {
      if (inn.legalBalls >= maxBalls || inn.wickets >= maxWickets) {
        s.phase = "inningsBreak";
        ended = true;
        label = `${label} • End of 1st Innings (${inn.runs}/${inn.wickets})`;
      }
    } else if (s.phase === "innings2") {
      if (inn.runs >= s.target) {
        s.phase = "readyToFinalize";
        ended = true;
        const left = maxWickets - inn.wickets;
        label = `${label} • ${lineups[inn.battingSide].teamName} won by ${left} wicket${left === 1 ? "" : "s"}!`;
      } else if (inn.legalBalls >= maxBalls || inn.wickets >= maxWickets) {
        ended = true;
        if (inn.runs < s.target - 1) {
          s.phase = "readyToFinalize";
          const margin = s.target - 1 - inn.runs;
          label = `${label} • ${lineups[inn.bowlingSide].teamName} won by ${margin} run${margin === 1 ? "" : "s"}!`;
        } else {
          s.phase = "awaitingSuperOver";
          label = `${label} • Match tied! Super Over required`;
        }
      }
    } else if (s.phase === "superOver1") {
      if (inn.legalBalls >= maxBalls || inn.wickets >= maxWickets) {
        s.phase = "superOverBreak";
        ended = true;
        label = `${label} • End of Super Over ${s.superOverRound} (1st): ${inn.runs}/${inn.wickets}`;
      }
    } else if (s.phase === "superOver2" && s.superOver1) {
      const soTarget = s.superOver1.runs + 1;
      const done =
        inn.runs >= soTarget ||
        inn.legalBalls >= maxBalls ||
        inn.wickets >= maxWickets;
      if (done) {
        ended = true;
        s.completedSuperOvers.push({
          round: s.superOverRound,
          firstSide: s.superOver1.battingSide,
          firstRuns: s.superOver1.runs,
          firstWickets: s.superOver1.wickets,
          firstBalls: s.superOver1.legalBalls,
          secondRuns: inn.runs,
          secondWickets: inn.wickets,
          secondBalls: inn.legalBalls,
        });
        if (inn.runs !== s.superOver1.runs) {
          s.phase = "readyToFinalize";
          const winnerSide =
            inn.runs > s.superOver1.runs ? inn.battingSide : inn.bowlingSide;
          label = `${label} • ${lineups[winnerSide].teamName} won Super Over ${s.superOverRound}!`;
        } else {
          s.superOver1 = null;
          s.superOver2 = null;
          s.phase = "awaitingSuperOver";
          label = `${label} • Super Over ${s.superOverRound} tied! Another Super Over required`;
        }
      }
    }

    // End of over (legal ball #6 when innings continues).
    if (!ended && isLegal && inn.legalBalls % 6 === 0) {
      [inn.strikerId, inn.nonStrikerId] = [inn.nonStrikerId, inn.strikerId];
      inn.lastOverBowlerId = bowlerId;
      inn.bowlerId = null;
      label = `${label} • End of over ${inn.legalBalls / 6}`;
    }

    return { next: s, label, teamSide: inn.battingSide };
  }

  requireScoring(false, "invalid_action");
}

export function reduceCricketEvents(params: {
  config: RecordData;
  homeLineup: FrozenLineup;
  awayLineup: FrozenLineup;
  events: ScoringEvent[];
}): { state: CricketState; voided: Set<number> } {
  const voided = new Set<number>();
  for (const e of params.events) {
    if (e.kind === "void" && typeof e.targetSeq === "number") {
      voided.add(e.targetSeq);
    }
  }
  let state = initCricketState({
    config: params.config,
    home: params.homeLineup,
    away: params.awayLineup,
  });
  for (const e of params.events) {
    if (e.kind !== "action" || voided.has(e.seq)) continue;
    state = applyCricketAction({
      state,
      config: params.config,
      homeLineup: params.homeLineup,
      awayLineup: params.awayLineup,
      action: e.action,
    }).next;
  }
  return { state, voided };
}

function summarizeInnings(inn: InningsState | null) {
  if (!inn) return null;
  return {
    side: inn.battingSide,
    runs: inn.runs,
    wickets: inn.wickets,
    legalBalls: inn.legalBalls,
    wides: inn.wides,
    noBalls: inn.noBalls,
    byes: inn.byes,
    legByes: inn.legByes,
    overRuns: inn.overRuns.slice(),
    fallOfWickets: inn.fallOfWickets.map((f) => ({ ...f })),
  };
}

function sanitizeBatter(
  inn: InningsState | null,
  id: string | null,
  lineup?: FrozenLineup,
) {
  if (!inn || !id || !lineup) return null;
  const p = playerMap(lineup).get(id);
  if (!p) return null;
  return {
    jerseyNumber: p.jerseyNumber,
    displayName: p.displayName,
    runs: inn.batterRuns[id] ?? 0,
    balls: inn.batterBalls[id] ?? 0,
  };
}

function sanitizeBowler(inn: InningsState | null, lineup?: FrozenLineup) {
  if (!inn || !inn.bowlerId || !lineup) return null;
  const p = playerMap(lineup).get(inn.bowlerId);
  if (!p) return null;
  return {
    jerseyNumber: p.jerseyNumber,
    displayName: p.displayName,
    legalBalls: inn.bowlerLegalBalls[inn.bowlerId] ?? 0,
    runs: inn.bowlerRuns[inn.bowlerId] ?? 0,
    wickets: inn.bowlerWickets[inn.bowlerId] ?? 0,
  };
}

export function cricketProjection(
  state: CricketState,
  homeLineup?: FrozenLineup,
  awayLineup?: FrozenLineup,
): LiveProjection {
  const lineups: Partial<Record<Side, FrozenLineup>> = {
    home: homeLineup,
    away: awayLineup,
  };
  const i1 = state.innings1;
  const i2 = state.innings2;
  const active = activeInnings(state);
  const useInnings2 = i2 !== null;
  const regInn = useInnings2 ? i2 : i1;
  const score = {
    innings: useInnings2 ? 2 : 1,
    runs: regInn?.runs ?? 0,
    wickets: regInn?.wickets ?? 0,
    legalBalls: regInn?.legalBalls ?? 0,
    target: useInnings2 ? state.target : 0,
  };
  const maxBalls = state.overs * 6;
  const requiredRuns =
    i2 && state.phase === "innings2"
      ? Math.max(0, state.target - i2.runs)
      : null;
  const ballsRemaining =
    i2 && state.phase === "innings2"
      ? Math.max(0, maxBalls - i2.legalBalls)
      : null;
  const requiredRate =
    requiredRuns !== null && ballsRemaining !== null && ballsRemaining > 0
      ? ((requiredRuns * 6) / ballsRemaining).toFixed(2)
      : null;
  const scoreSummary =
    i1 && i2
      ? `${i1.runs}/${i1.wickets} (${formatOvers(i1.legalBalls)}) vs ${i2.runs}/${i2.wickets} (${formatOvers(i2.legalBalls)})`
      : i1
        ? `${i1.runs}/${i1.wickets} (${formatOvers(i1.legalBalls)})`
        : "Toss pending";

  const superOverLive =
    state.phase === "superOver1" && state.superOver1
      ? {
          round: state.superOverRound,
          side: state.superOver1.battingSide,
          runs: state.superOver1.runs,
          wickets: state.superOver1.wickets,
          legalBalls: state.superOver1.legalBalls,
          target: 0,
        }
      : state.phase === "superOver2" && state.superOver1 && state.superOver2
        ? {
            round: state.superOverRound,
            side: state.superOver2.battingSide,
            runs: state.superOver2.runs,
            wickets: state.superOver2.wickets,
            legalBalls: state.superOver2.legalBalls,
            target: state.superOver1.runs + 1,
          }
        : null;

  return {
    periodLabel: cricketPhaseLabel(state),
    score,
    scoreSummary,
    liveMeta: {
      phase: state.phase,
      overs: state.overs,
      bowlerOvers: state.bowlerOvers,
      side: state.side,
      tossWinnerSide: state.tossWinnerSide,
      tossDecision: state.tossDecision,
      freeHitNext: active?.freeHitNext ?? false,
      firstInnings: summarizeInnings(i1),
      secondInnings: summarizeInnings(i2),
      requiredRuns,
      ballsRemaining,
      requiredRate,
      runRate: active ? formatRate(active.runs, active.legalBalls) : "0.00",
      thisOver: active ? active.thisOver.slice() : [],
      striker: active
        ? sanitizeBatter(active, active.strikerId, lineups[active.battingSide])
        : null,
      nonStriker: active
        ? sanitizeBatter(
            active,
            active.nonStrikerId,
            lineups[active.battingSide],
          )
        : null,
      bowler: active
        ? sanitizeBowler(active, lineups[active.bowlingSide])
        : null,
      superOvers: state.completedSuperOvers.map((so) => ({ ...so })),
      superOverLive,
    },
    readyToFinalize: state.phase === "readyToFinalize",
  };
}

export function cricketStats(params: {
  state: CricketState;
  homeLineup: FrozenLineup;
  awayLineup: FrozenLineup;
  tournamentId: string;
  bracketVersion: number;
}): StatEntry[] {
  const { state, homeLineup, awayLineup, tournamentId, bracketVersion } = params;
  const rows: StatEntry[] = [];
  const regInnings = [state.innings1, state.innings2].filter(
    (inn): inn is InningsState => inn !== null,
  );
  for (const [side, lineup] of [
    ["home", homeLineup] as const,
    ["away", awayLineup] as const,
  ]) {
    for (const p of lineup.players) {
      let runs = 0;
      let balls = 0;
      let fours = 0;
      let sixes = 0;
      let out = 0;
      let wickets = 0;
      let legalBallsBowled = 0;
      let runsConceded = 0;
      let wides = 0;
      let noBalls = 0;
      let battedOrBowled = false;
      for (const inn of regInnings) {
        if (inn.battingSide === side && inn.battingOrder.includes(p.playerId)) {
          battedOrBowled = true;
          runs += inn.batterRuns[p.playerId] ?? 0;
          balls += inn.batterBalls[p.playerId] ?? 0;
          fours += inn.fours[p.playerId] ?? 0;
          sixes += inn.sixes[p.playerId] ?? 0;
          if (inn.outPlayerIds.includes(p.playerId)) out = 1;
        }
        if (inn.bowlingSide === side) {
          const lb = inn.bowlerLegalBalls[p.playerId] ?? 0;
          const rc = inn.bowlerRuns[p.playerId] ?? 0;
          const wk = inn.bowlerWickets[p.playerId] ?? 0;
          const wd = inn.bowlerWides[p.playerId] ?? 0;
          const nb = inn.bowlerNoBalls[p.playerId] ?? 0;
          if (lb + rc + wk + wd + nb > 0) {
            battedOrBowled = true;
            legalBallsBowled += lb;
            runsConceded += rc;
            wickets += wk;
            wides += wd;
            noBalls += nb;
          }
        }
      }
      if (!battedOrBowled) continue;
      rows.push({
        entryId: `${side}_${p.jerseyNumber}`,
        teamSide: side,
        teamName: lineup.teamName,
        displayName: p.displayName,
        jerseyNumber: p.jerseyNumber,
        totals: {
          runs,
          balls,
          wickets,
          extras: wides + noBalls,
          fours,
          sixes,
          out,
          runsConceded,
          legalBallsBowled,
          wides,
          noBalls,
        },
        sport: "cricket",
        tournamentId,
        bracketVersion,
        schemaVersion: 2,
      });
    }
  }
  return rows;
}

export function validateCricketTerminal(state: CricketState): TerminalResult {
  requireScoring(state.phase === "readyToFinalize", "match_not_complete", 409);
  requireScoring(state.innings1 && state.innings2, "match_not_complete", 409);
  const i1 = state.innings1;
  const i2 = state.innings2;
  const maxBalls = state.overs * 6;
  const maxWickets = state.side - 1;
  requireScoring(
    i1.legalBalls === maxBalls || i1.wickets === maxWickets,
    "match_not_complete",
    409,
  );
  const chased = i2.runs >= i1.runs + 1;
  if (!chased) {
    requireScoring(
      i2.legalBalls === maxBalls || i2.wickets === maxWickets,
      "match_not_complete",
      409,
    );
  }
  const teamName = (side: Side) =>
    side === "home" ? state.homeTeamName : state.awayTeamName;
  let winnerSide: Side;
  let outcome: string;
  if (chased) {
    winnerSide = i2.battingSide;
    const left = maxWickets - i2.wickets;
    outcome = `${teamName(winnerSide)} won by ${left} ${left === 1 ? "wicket" : "wickets"}`;
  } else if (i1.runs > i2.runs) {
    winnerSide = i1.battingSide;
    const margin = i1.runs - i2.runs;
    outcome = `${teamName(winnerSide)} won by ${margin} ${margin === 1 ? "run" : "runs"}`;
  } else {
    const lastSo = state.completedSuperOvers.at(-1);
    requireScoring(
      lastSo && lastSo.firstRuns !== lastSo.secondRuns,
      "unresolved_tie",
      409,
    );
    const secondSide: Side = lastSo.firstSide === "home" ? "away" : "home";
    winnerSide =
      lastSo.firstRuns > lastSo.secondRuns ? lastSo.firstSide : secondSide;
    outcome = `${teamName(winnerSide)} won via Super Over (${lastSo.firstRuns}/${lastSo.firstWickets} vs ${lastSo.secondRuns}/${lastSo.secondWickets})`;
  }
  const proj = cricketProjection(state);
  return {
    winnerSide,
    loserSide: winnerSide === "home" ? "away" : "home",
    score: proj.score,
    summary: proj.scoreSummary,
    outcome,
  };
}
