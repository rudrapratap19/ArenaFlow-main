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

export type BasketballPhase =
  | "playing"
  | "periodBreak"
  | "halfTime"
  | "awaitingOvertime"
  | "readyToFinalize";

export type PeriodScore = { home: number; away: number };

export type BasketballTeamState = {
  teamName: string;
  onCourt: string[]; // length 5
  bench: string[];
  periodFouls: number; // resets each Q/OT; surfaced on BasketballScore
  totalFouls: number; // cumulative match team fouls
  timeoutsUsed: number;
  points: Record<string, number>;
  rebounds: Record<string, number>;
  assists: Record<string, number>;
  fouls: Record<string, number>;
  fouledOut: string[];
};

export type BasketballState = {
  engineVersion: 1;
  phase: BasketballPhase;
  period: number; // 1..4 = Q1..Q4, 5+ = OT (period - 4)
  secondsLeft: number; // manual clock, 0..maxPeriodSeconds
  quarterMinutes: number;
  overtimeMinutes: number;
  foulLimit: number;
  timeoutsLimit: number;
  homePoints: number;
  awayPoints: number;
  quarters: PeriodScore[];
  overtimes: PeriodScore[];
  home: BasketballTeamState;
  away: BasketballTeamState;
};

function initTeam(lineup: FrozenLineup): BasketballTeamState {
  return {
    teamName: lineup.teamName,
    onCourt: lineup.starters.slice(),
    bench: lineup.bench.slice(),
    periodFouls: 0,
    totalFouls: 0,
    timeoutsUsed: 0,
    points: {},
    rebounds: {},
    assists: {},
    fouls: {},
    fouledOut: [],
  };
}

export function initBasketballState(params: {
  config: RecordData;
  home: FrozenLineup;
  away: FrozenLineup;
}): BasketballState {
  const { config, home, away } = params;
  const quarterMinutes = config.quarterMinutes as number;
  return {
    engineVersion: 1,
    phase: "playing",
    period: 1,
    secondsLeft: quarterMinutes * 60,
    quarterMinutes,
    overtimeMinutes: config.overtimeMinutes as number,
    foulLimit: config.foulLimit as number,
    timeoutsLimit: config.timeouts as number,
    homePoints: 0,
    awayPoints: 0,
    quarters: [{ home: 0, away: 0 }],
    overtimes: [],
    home: initTeam(home),
    away: initTeam(away),
  };
}

function cloneState(s: BasketballState): BasketballState {
  return structuredClone(s);
}

function maxPeriodSeconds(s: BasketballState): number {
  return (s.period <= 4 ? s.quarterMinutes : s.overtimeMinutes) * 60;
}

function playerMap(lineup: FrozenLineup): Map<string, RosterPlayer> {
  return new Map(lineup.players.map((p) => [p.playerId, p]));
}

function playerTag(p: RosterPlayer): string {
  return `#${p.jerseyNumber} ${p.displayName}`;
}

function parseClock(value: unknown, maxSeconds: number): number {
  const sec = nonNegInt(value, "invalid_action");
  requireScoring(sec <= maxSeconds, "invalid_action");
  return sec;
}

function formatClock(secondsLeft: number): string {
  const m = Math.floor(secondsLeft / 60);
  const s = secondsLeft % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function basketballPeriodName(period: number): string {
  return period <= 4 ? `Q${period}` : `OT ${period - 4}`;
}

export function basketballPhaseLabel(state: BasketballState): string {
  switch (state.phase) {
    case "playing":
      return basketballPeriodName(state.period);
    case "periodBreak":
      return `End of ${basketballPeriodName(state.period)}`;
    case "halfTime":
      return "Halftime";
    case "awaitingOvertime":
      return `End of ${basketballPeriodName(state.period)} (Tied)`;
    case "readyToFinalize":
      return "Ready to Finalize";
  }
}

export function applyBasketballAction(params: {
  state: BasketballState;
  config: RecordData;
  homeLineup: FrozenLineup;
  awayLineup: FrozenLineup;
  action: unknown;
}): { next: BasketballState; label: string; teamSide: Side | null } {
  const { homeLineup, awayLineup, action } = params;
  const s = cloneState(params.state);
  requireScoring(
    action && typeof action === "object" && !Array.isArray(action),
    "invalid_action",
  );
  const data = action as RecordData;
  const maps = { home: playerMap(homeLineup), away: playerMap(awayLineup) };
  const maxSec = maxPeriodSeconds(s);
  const kind = data.kind;

  if (kind === "shot") {
    exactKeys(data, [
      "kind",
      "side",
      "playerId",
      "points",
      "secondsLeft",
      "assistPlayerId",
    ]);
    requireScoring(s.phase === "playing", "period_closed", 409);
    requireScoring(isSide(data.side), "invalid_action");
    const side: Side = data.side;
    const team = s[side];
    const points = data.points;
    requireScoring(
      points === 1 || points === 2 || points === 3,
      "invalid_action",
    );
    const secondsLeft = parseClock(data.secondsLeft, maxSec);
    const playerId = data.playerId;
    requireScoring(
      typeof playerId === "string" &&
        team.onCourt.includes(playerId) &&
        !team.fouledOut.includes(playerId),
      "player_not_eligible",
    );
    const assistPlayerId = data.assistPlayerId;
    if (points === 1) {
      requireScoring(assistPlayerId === null, "invalid_action");
    } else if (assistPlayerId !== null) {
      requireScoring(
        typeof assistPlayerId === "string" &&
          assistPlayerId !== playerId &&
          team.onCourt.includes(assistPlayerId) &&
          !team.fouledOut.includes(assistPlayerId),
        "player_not_eligible",
      );
    }

    s.secondsLeft = secondsLeft;
    if (side === "home") s.homePoints += points;
    else s.awayPoints += points;
    if (s.period <= 4) {
      s.quarters[s.period - 1][side] += points;
    } else {
      s.overtimes[s.period - 5][side] += points;
    }
    team.points[playerId] = (team.points[playerId] ?? 0) + points;
    let assistText = "";
    if (typeof assistPlayerId === "string") {
      team.assists[assistPlayerId] = (team.assists[assistPlayerId] ?? 0) + 1;
      const ap = maps[side].get(assistPlayerId)!;
      assistText = ` (ast ${playerTag(ap)})`;
    }
    const shooter = maps[side].get(playerId)!;
    const shotKind = points === 1 ? "FT" : `${points}PT`;
    return {
      next: s,
      label: `+${points} ${shotKind} ${playerTag(shooter)} (${team.teamName})${assistText} • ${formatClock(secondsLeft)}`,
      teamSide: side,
    };
  }

  if (kind === "rebound") {
    exactKeys(data, ["kind", "side", "playerId", "secondsLeft"]);
    requireScoring(s.phase === "playing", "period_closed", 409);
    requireScoring(isSide(data.side), "invalid_action");
    const side: Side = data.side;
    const team = s[side];
    const secondsLeft = parseClock(data.secondsLeft, maxSec);
    const playerId = data.playerId;
    requireScoring(
      typeof playerId === "string" &&
        team.onCourt.includes(playerId) &&
        !team.fouledOut.includes(playerId),
      "player_not_eligible",
    );
    s.secondsLeft = secondsLeft;
    team.rebounds[playerId] = (team.rebounds[playerId] ?? 0) + 1;
    const p = maps[side].get(playerId)!;
    return {
      next: s,
      label: `Rebound — ${playerTag(p)} (${team.teamName}) • ${formatClock(secondsLeft)}`,
      teamSide: side,
    };
  }

  if (kind === "foul") {
    exactKeys(data, ["kind", "side", "playerId", "secondsLeft"]);
    requireScoring(s.phase === "playing", "period_closed", 409);
    requireScoring(isSide(data.side), "invalid_action");
    const side: Side = data.side;
    const team = s[side];
    const secondsLeft = parseClock(data.secondsLeft, maxSec);
    const playerId = data.playerId;
    requireScoring(
      typeof playerId === "string" &&
        team.onCourt.includes(playerId) &&
        !team.fouledOut.includes(playerId),
      "player_not_eligible",
    );
    s.secondsLeft = secondsLeft;
    const count = (team.fouls[playerId] ?? 0) + 1;
    team.fouls[playerId] = count;
    team.periodFouls++;
    team.totalFouls++;
    let outTag = "";
    if (count >= s.foulLimit) {
      team.fouledOut.push(playerId);
      outTag = " (FOULED OUT)";
    }
    const p = maps[side].get(playerId)!;
    return {
      next: s,
      label: `Foul #${count} — ${playerTag(p)} (${team.teamName})${outTag} • ${formatClock(secondsLeft)}`,
      teamSide: side,
    };
  }

  if (kind === "timeout") {
    exactKeys(data, ["kind", "side", "secondsLeft"]);
    requireScoring(s.phase === "playing", "period_closed", 409);
    requireScoring(isSide(data.side), "invalid_action");
    const side: Side = data.side;
    const team = s[side];
    const secondsLeft = parseClock(data.secondsLeft, maxSec);
    requireScoring(team.timeoutsUsed < s.timeoutsLimit, "invalid_action", 409);
    s.secondsLeft = secondsLeft;
    team.timeoutsUsed++;
    return {
      next: s,
      label: `Timeout — ${team.teamName} (${s.timeoutsLimit - team.timeoutsUsed} left) • ${formatClock(secondsLeft)}`,
      teamSide: side,
    };
  }

  if (kind === "substitution") {
    exactKeys(data, ["kind", "side", "outPlayerId", "inPlayerId", "secondsLeft"]);
    requireScoring(s.phase !== "readyToFinalize", "period_closed", 409);
    requireScoring(isSide(data.side), "invalid_action");
    const side: Side = data.side;
    const team = s[side];
    const secondsLeft = parseClock(data.secondsLeft, maxSec);
    const outId = data.outPlayerId;
    const inId = data.inPlayerId;
    requireScoring(
      typeof outId === "string" && typeof inId === "string" && outId !== inId,
      "invalid_action",
    );
    const outP = maps[side].get(outId);
    const inP = maps[side].get(inId);
    requireScoring(
      outP &&
        inP &&
        team.onCourt.includes(outId) &&
        team.bench.includes(inId) &&
        !team.fouledOut.includes(inId),
      "player_not_eligible",
    );
    const idx = team.onCourt.indexOf(outId);
    team.onCourt[idx] = inId;
    team.bench = team.bench.filter((id) => id !== inId);
    team.bench.push(outId);
    if (s.phase === "playing") {
      s.secondsLeft = secondsLeft;
    }
    return {
      next: s,
      label: `Sub — ${playerTag(inP)} for ${playerTag(outP)} (${team.teamName})`,
      teamSide: side,
    };
  }

  if (kind === "period") {
    exactKeys(data, ["kind", "transition"]);
    const transition = data.transition;
    if (transition === "endPeriod") {
      requireScoring(s.phase === "playing", "period_closed", 409);
      const endedName = basketballPeriodName(s.period);
      s.secondsLeft = 0;
      if (s.period === 1 || s.period === 3) {
        s.phase = "periodBreak";
        return { next: s, label: `End of ${endedName}`, teamSide: null };
      }
      if (s.period === 2) {
        s.phase = "halfTime";
        return { next: s, label: "Halftime", teamSide: null };
      }
      if (s.homePoints === s.awayPoints) {
        s.phase = "awaitingOvertime";
        return {
          next: s,
          label: `End of ${endedName} — tied ${s.homePoints}-${s.awayPoints}, overtime required`,
          teamSide: null,
        };
      }
      s.phase = "readyToFinalize";
      return {
        next: s,
        label: `End of ${endedName} — Final ${s.homePoints}-${s.awayPoints}`,
        teamSide: null,
      };
    }

    if (transition === "startNextPeriod") {
      requireScoring(
        s.phase === "periodBreak" ||
          s.phase === "halfTime" ||
          s.phase === "awaitingOvertime",
        "period_closed",
        409,
      );
      s.period++;
      s.phase = "playing";
      s.secondsLeft = maxPeriodSeconds(s);
      s.home.periodFouls = 0;
      s.away.periodFouls = 0;
      if (s.period <= 4) {
        s.quarters.push({ home: 0, away: 0 });
      } else {
        s.overtimes.push({ home: 0, away: 0 });
      }
      return {
        next: s,
        label: `${basketballPeriodName(s.period)} started`,
        teamSide: null,
      };
    }

    requireScoring(false, "invalid_action");
  }

  requireScoring(false, "invalid_action");
}

export function reduceBasketballEvents(params: {
  config: RecordData;
  homeLineup: FrozenLineup;
  awayLineup: FrozenLineup;
  events: ScoringEvent[];
}): { state: BasketballState; voided: Set<number> } {
  const voided = new Set<number>();
  for (const e of params.events) {
    if (e.kind === "void" && typeof e.targetSeq === "number") {
      voided.add(e.targetSeq);
    }
  }
  let state = initBasketballState({
    config: params.config,
    home: params.homeLineup,
    away: params.awayLineup,
  });
  for (const e of params.events) {
    if (e.kind !== "action" || voided.has(e.seq)) continue;
    state = applyBasketballAction({
      state,
      config: params.config,
      homeLineup: params.homeLineup,
      awayLineup: params.awayLineup,
      action: e.action,
    }).next;
  }
  return { state, voided };
}

export function basketballProjection(state: BasketballState): LiveProjection {
  const otTag =
    state.overtimes.length > 0 ? ` (${state.overtimes.length} OT)` : "";
  return {
    periodLabel: basketballPhaseLabel(state),
    score: {
      period: state.period,
      secondsLeft: state.secondsLeft,
      homePoints: state.homePoints,
      awayPoints: state.awayPoints,
      homeFouls: state.home.periodFouls,
      awayFouls: state.away.periodFouls,
    },
    scoreSummary: `${state.homePoints} - ${state.awayPoints}${otTag}`,
    liveMeta: {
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
    },
    readyToFinalize: state.phase === "readyToFinalize",
  };
}

export function basketballStats(params: {
  state: BasketballState;
  homeLineup: FrozenLineup;
  awayLineup: FrozenLineup;
  tournamentId: string;
  bracketVersion: number;
}): StatEntry[] {
  const { state, homeLineup, awayLineup, tournamentId, bracketVersion } = params;
  const rows: StatEntry[] = [];
  for (const [side, lineup] of [
    ["home", homeLineup] as const,
    ["away", awayLineup] as const,
  ]) {
    const team = state[side];
    for (const p of lineup.players) {
      const points = team.points[p.playerId] ?? 0;
      const rebounds = team.rebounds[p.playerId] ?? 0;
      const assists = team.assists[p.playerId] ?? 0;
      const fouls = team.fouls[p.playerId] ?? 0;
      if (points + rebounds + assists + fouls === 0) continue;
      rows.push({
        entryId: `${side}_${p.jerseyNumber}`,
        teamSide: side,
        teamName: lineup.teamName,
        displayName: p.displayName,
        jerseyNumber: p.jerseyNumber,
        totals: { points, rebounds, assists, fouls },
        sport: "basketball",
        tournamentId,
        bracketVersion,
        schemaVersion: 2,
      });
    }
  }
  return rows;
}

export function validateBasketballTerminal(
  state: BasketballState,
): TerminalResult {
  requireScoring(state.phase === "readyToFinalize", "match_not_complete", 409);
  requireScoring(state.quarters.length === 4, "invalid_action", 409);
  let hp = 0;
  let ap = 0;
  for (const q of state.quarters) {
    hp += q.home;
    ap += q.away;
  }
  for (const ot of state.overtimes) {
    requireScoring(hp === ap, "invalid_action", 409);
    hp += ot.home;
    ap += ot.away;
  }
  requireScoring(hp === state.homePoints && ap === state.awayPoints, "invalid_action", 409);
  requireScoring(state.homePoints !== state.awayPoints, "unresolved_tie", 409);
  const winnerSide: Side = state.homePoints > state.awayPoints ? "home" : "away";
  const loserSide: Side = winnerSide === "home" ? "away" : "home";
  const otTag =
    state.overtimes.length > 0 ? ` (${state.overtimes.length} OT)` : "";
  const proj = basketballProjection(state);
  return {
    winnerSide,
    loserSide,
    score: proj.score,
    summary: proj.scoreSummary,
    outcome: `${state[winnerSide].teamName} won ${state.homePoints}-${state.awayPoints}${otTag}`,
  };
}
