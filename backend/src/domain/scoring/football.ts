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

export type FootballPhase =
  | "firstHalf"
  | "halfTime"
  | "secondHalf"
  | "awaitingExtraTime"
  | "extraFirst"
  | "extraHalf"
  | "extraSecond"
  | "awaitingShootout"
  | "shootout"
  | "readyToFinalize";

export type FootballKick = {
  side: Side;
  playerId: string;
  playerName: string;
  scored: boolean;
};

export type FootballTeamState = {
  teamName: string;
  onPitch: string[];
  bench: string[];
  subbedOff: string[];
  sentOff: string[];
  yellowCards: Record<string, number>;
  redCards: Record<string, number>;
  goals: Record<string, number>;
  assists: Record<string, number>;
};

export type FootballState = {
  engineVersion: 1;
  phase: FootballPhase;
  regulationHome: number;
  regulationAway: number;
  extraTimeHome: number;
  extraTimeAway: number;
  homePenalties: number;
  awayPenalties: number;
  lastMinute: number;
  shootoutKicks: FootballKick[];
  home: FootballTeamState;
  away: FootballTeamState;
};

function initTeam(lineup: FrozenLineup): FootballTeamState {
  return {
    teamName: lineup.teamName,
    onPitch: lineup.starters.slice(),
    bench: lineup.bench.slice(),
    subbedOff: [],
    sentOff: [],
    yellowCards: {},
    redCards: {},
    goals: {},
    assists: {},
  };
}

export function initFootballState(
  home: FrozenLineup,
  away: FrozenLineup,
): FootballState {
  return {
    engineVersion: 1,
    phase: "firstHalf",
    regulationHome: 0,
    regulationAway: 0,
    extraTimeHome: 0,
    extraTimeAway: 0,
    homePenalties: 0,
    awayPenalties: 0,
    lastMinute: 0,
    shootoutKicks: [],
    home: initTeam(home),
    away: initTeam(away),
  };
}

function cloneState(s: FootballState): FootballState {
  return structuredClone(s);
}

function playerMap(lineup: FrozenLineup): Map<string, RosterPlayer> {
  return new Map(lineup.players.map((p) => [p.playerId, p]));
}

function playingPhase(phase: FootballPhase): boolean {
  return (
    phase === "firstHalf" ||
    phase === "secondHalf" ||
    phase === "extraFirst" ||
    phase === "extraSecond"
  );
}

function totalGoals(s: FootballState): { home: number; away: number } {
  return {
    home: s.regulationHome + s.extraTimeHome,
    away: s.regulationAway + s.extraTimeAway,
  };
}

function shootoutDecided(kicks: FootballKick[], hGoals: number, aGoals: number): boolean {
  const hKicks = kicks.filter((k) => k.side === "home").length;
  const aKicks = kicks.filter((k) => k.side === "away").length;
  if (hKicks < 5 || aKicks < 5) {
    const hRemaining = 5 - hKicks;
    const aRemaining = 5 - aKicks;
    if (hGoals > aGoals + aRemaining || aGoals > hGoals + hRemaining) {
      return true;
    }
    return false;
  }
  // Sudden death: decided only after equal kicks and unequal totals.
  return hKicks === aKicks && hGoals !== aGoals;
}

export function footballPhaseLabel(phase: FootballPhase): string {
  switch (phase) {
    case "firstHalf":
      return "1st Half";
    case "halfTime":
      return "Half Time";
    case "secondHalf":
      return "2nd Half";
    case "awaitingExtraTime":
      return "Full Time (Tied)";
    case "extraFirst":
      return "ET 1st Half";
    case "extraHalf":
      return "ET Half Time";
    case "extraSecond":
      return "ET 2nd Half";
    case "awaitingShootout":
      return "Penalties Next";
    case "shootout":
      return "Penalty Shootout";
    case "readyToFinalize":
      return "Ready to Finalize";
  }
}

function halfNumber(phase: FootballPhase): number {
  switch (phase) {
    case "firstHalf":
    case "halfTime":
      return 1;
    case "secondHalf":
    case "awaitingExtraTime":
      return 2;
    case "extraFirst":
    case "extraHalf":
      return 3;
    case "extraSecond":
    case "awaitingShootout":
    case "shootout":
    case "readyToFinalize":
      return 4;
  }
}

function fmtMinute(minute: number, stoppage: number): string {
  return stoppage > 0 ? `${minute}+${stoppage}'` : `${minute}'`;
}

function playerTag(p: RosterPlayer): string {
  return `#${p.jerseyNumber} ${p.displayName}`;
}

export function applyFootballAction(params: {
  state: FootballState;
  config: RecordData;
  homeLineup: FrozenLineup;
  awayLineup: FrozenLineup;
  action: unknown;
}): { next: FootballState; label: string; teamSide: Side | null } {
  const { config, homeLineup, awayLineup, action } = params;
  const s = cloneState(params.state);
  requireScoring(
    action && typeof action === "object" && !Array.isArray(action),
    "invalid_action",
  );
  const data = action as RecordData;
  const allowExtra = config.tieBreak === "Extra time then penalties";
  const maps = { home: playerMap(homeLineup), away: playerMap(awayLineup) };

  const kind = data.kind;
  if (kind === "period") {
    exactKeys(data, ["kind", "transition"]);
    const t = data.transition;
    const totals = totalGoals(s);
    const tied = totals.home === totals.away;
    if (t === "endFirstHalf") {
      requireScoring(s.phase === "firstHalf", "period_closed", 409);
      s.phase = "halfTime";
      return { next: s, label: "Half Time", teamSide: null };
    }
    if (t === "startSecondHalf") {
      requireScoring(s.phase === "halfTime", "period_closed", 409);
      s.phase = "secondHalf";
      return { next: s, label: "2nd Half started", teamSide: null };
    }
    if (t === "endRegulation") {
      requireScoring(s.phase === "secondHalf", "period_closed", 409);
      if (!tied) {
        s.phase = "readyToFinalize";
        return {
          next: s,
          label: `Full Time (${totals.home}-${totals.away})`,
          teamSide: null,
        };
      }
      s.phase = allowExtra ? "awaitingExtraTime" : "awaitingShootout";
      return {
        next: s,
        label: `Full Time (${totals.home}-${totals.away}, tied)`,
        teamSide: null,
      };
    }
    if (t === "startExtraFirst") {
      requireScoring(
        allowExtra && s.phase === "awaitingExtraTime",
        "period_closed",
        409,
      );
      s.phase = "extraFirst";
      return { next: s, label: "Extra Time 1st Half started", teamSide: null };
    }
    if (t === "endExtraFirst") {
      requireScoring(s.phase === "extraFirst", "period_closed", 409);
      s.phase = "extraHalf";
      return { next: s, label: "Extra Time Half Time", teamSide: null };
    }
    if (t === "startExtraSecond") {
      requireScoring(s.phase === "extraHalf", "period_closed", 409);
      s.phase = "extraSecond";
      return { next: s, label: "Extra Time 2nd Half started", teamSide: null };
    }
    if (t === "endExtraTime") {
      requireScoring(s.phase === "extraSecond", "period_closed", 409);
      if (!tied) {
        s.phase = "readyToFinalize";
        return {
          next: s,
          label: `After Extra Time (${totals.home}-${totals.away})`,
          teamSide: null,
        };
      }
      s.phase = "awaitingShootout";
      return {
        next: s,
        label: `After Extra Time (${totals.home}-${totals.away}, tied)`,
        teamSide: null,
      };
    }
    if (t === "startShootout") {
      requireScoring(s.phase === "awaitingShootout" && tied, "period_closed", 409);
      s.phase = "shootout";
      return { next: s, label: "Penalty shootout started", teamSide: null };
    }
    requireScoring(false, "invalid_action");
  }

  if (kind === "goal") {
    exactKeys(data, [
      "kind",
      "side",
      "minute",
      "stoppageMinute",
      "scorerPlayerId",
      "assistPlayerId",
      "ownGoal",
    ]);
    requireScoring(playingPhase(s.phase), "period_closed", 409);
    requireScoring(isSide(data.side), "invalid_action");
    const side = data.side;
    const minute = nonNegInt(data.minute);
    const stoppage = nonNegInt(data.stoppageMinute);
    requireScoring(minute <= 130 && stoppage <= 20, "invalid_action");
    requireScoring(typeof data.ownGoal === "boolean", "invalid_action");
    const scorerId = data.scorerPlayerId;
    requireScoring(typeof scorerId === "string", "player_not_eligible");
    const team = s[side];
    const scorer = maps[side].get(scorerId);
    requireScoring(
      scorer &&
        team.onPitch.includes(scorerId) &&
        !team.sentOff.includes(scorerId),
      "player_not_eligible",
    );
    const assistId = data.assistPlayerId;
    let assistPlayer: RosterPlayer | undefined;
    if (data.ownGoal) {
      requireScoring(assistId === null, "invalid_action");
    } else if (assistId !== null) {
      requireScoring(
        typeof assistId === "string" && assistId !== scorerId,
        "invalid_action",
      );
      assistPlayer = maps[side].get(assistId);
      requireScoring(
        assistPlayer &&
          team.onPitch.includes(assistId) &&
          !team.sentOff.includes(assistId),
        "player_not_eligible",
      );
      team.assists[assistId] = (team.assists[assistId] ?? 0) + 1;
    }
    // Own goal credits the OPPOSING team's scoreboard, never the scorer's team!
    const creditedSide: Side = data.ownGoal
      ? side === "home"
        ? "away"
        : "home"
      : side;
    const isExtra = s.phase === "extraFirst" || s.phase === "extraSecond";
    if (isExtra) {
      if (creditedSide === "home") s.extraTimeHome++;
      else s.extraTimeAway++;
    } else {
      if (creditedSide === "home") s.regulationHome++;
      else s.regulationAway++;
    }
    if (!data.ownGoal) {
      team.goals[scorerId] = (team.goals[scorerId] ?? 0) + 1;
    }
    s.lastMinute = Math.max(s.lastMinute, minute);
    const label = data.ownGoal
      ? `Own Goal — ${playerTag(scorer)} (${team.teamName}), ${fmtMinute(minute, stoppage)}`
      : `Goal — ${playerTag(scorer)} (${team.teamName})${assistPlayer ? `, ast. ${playerTag(assistPlayer)}` : ""}, ${fmtMinute(minute, stoppage)}`;
    return { next: s, label, teamSide: creditedSide };
  }

  if (kind === "card") {
    exactKeys(data, [
      "kind",
      "side",
      "minute",
      "stoppageMinute",
      "playerId",
      "card",
    ]);
    requireScoring(playingPhase(s.phase), "period_closed", 409);
    requireScoring(isSide(data.side), "invalid_action");
    requireScoring(data.card === "yellow" || data.card === "red", "invalid_action");
    const side = data.side;
    const minute = nonNegInt(data.minute);
    const stoppage = nonNegInt(data.stoppageMinute);
    requireScoring(minute <= 130 && stoppage <= 20, "invalid_action");
    const playerId = data.playerId;
    requireScoring(typeof playerId === "string", "player_not_eligible");
    const team = s[side];
    const player = maps[side].get(playerId);
    requireScoring(
      player &&
        (team.onPitch.includes(playerId) || team.bench.includes(playerId)) &&
        !team.sentOff.includes(playerId),
      "player_not_eligible",
    );
    s.lastMinute = Math.max(s.lastMinute, minute);
    let label: string;
    if (data.card === "yellow") {
      const nextYellows = (team.yellowCards[playerId] ?? 0) + 1;
      team.yellowCards[playerId] = nextYellows;
      if (nextYellows >= 2) {
        team.redCards[playerId] = (team.redCards[playerId] ?? 0) + 1;
        team.sentOff.push(playerId);
        team.onPitch = team.onPitch.filter((id) => id !== playerId);
        label = `2nd Yellow / Red Card — ${playerTag(player)} (${team.teamName}), ${fmtMinute(minute, stoppage)}`;
      } else {
        label = `Yellow Card — ${playerTag(player)} (${team.teamName}), ${fmtMinute(minute, stoppage)}`;
      }
    } else {
      team.redCards[playerId] = (team.redCards[playerId] ?? 0) + 1;
      team.sentOff.push(playerId);
      team.onPitch = team.onPitch.filter((id) => id !== playerId);
      label = `Red Card — ${playerTag(player)} (${team.teamName}), ${fmtMinute(minute, stoppage)}`;
    }
    return { next: s, label, teamSide: side };
  }

  if (kind === "substitution") {
    exactKeys(data, [
      "kind",
      "side",
      "minute",
      "stoppageMinute",
      "outPlayerId",
      "inPlayerId",
    ]);
    requireScoring(
      playingPhase(s.phase) || s.phase === "halfTime" || s.phase === "extraHalf",
      "period_closed",
      409,
    );
    requireScoring(isSide(data.side), "invalid_action");
    const side = data.side;
    const minute = nonNegInt(data.minute);
    const stoppage = nonNegInt(data.stoppageMinute);
    requireScoring(minute <= 130 && stoppage <= 20, "invalid_action");
    const outId = data.outPlayerId;
    const inId = data.inPlayerId;
    requireScoring(
      typeof outId === "string" && typeof inId === "string" && outId !== inId,
      "invalid_action",
    );
    const team = s[side];
    const outPlayer = maps[side].get(outId);
    const inPlayer = maps[side].get(inId);
    requireScoring(
      outPlayer &&
        inPlayer &&
        team.onPitch.includes(outId) &&
        team.bench.includes(inId) &&
        !team.sentOff.includes(inId) &&
        !team.subbedOff.includes(inId),
      "player_not_eligible",
    );
    team.onPitch = team.onPitch.filter((id) => id !== outId);
    team.onPitch.push(inId);
    team.bench = team.bench.filter((id) => id !== inId);
    team.subbedOff.push(outId);
    s.lastMinute = Math.max(s.lastMinute, minute);
    return {
      next: s,
      label: `Sub — ${playerTag(inPlayer)} for ${playerTag(outPlayer)} (${team.teamName}), ${fmtMinute(minute, stoppage)}`,
      teamSide: side,
    };
  }

  if (kind === "penalty") {
    exactKeys(data, ["kind", "side", "playerId", "scored"]);
    requireScoring(s.phase === "shootout", "period_closed", 409);
    requireScoring(isSide(data.side), "invalid_action");
    requireScoring(typeof data.scored === "boolean", "invalid_action");
    const side = data.side;
    const playerId = data.playerId;
    requireScoring(typeof playerId === "string", "player_not_eligible");
    const expectedSide: Side =
      s.shootoutKicks.length % 2 === 0 ? "home" : "away";
    requireScoring(side === expectedSide, "invalid_action");
    const team = s[side];
    const player = maps[side].get(playerId);
    requireScoring(
      player && !team.sentOff.includes(playerId),
      "player_not_eligible",
    );
    if (data.scored) {
      if (side === "home") s.homePenalties++;
      else s.awayPenalties++;
    }
    s.shootoutKicks.push({
      side,
      playerId,
      playerName: playerTag(player),
      scored: data.scored,
    });
    if (shootoutDecided(s.shootoutKicks, s.homePenalties, s.awayPenalties)) {
      s.phase = "readyToFinalize";
    }
    return {
      next: s,
      label: `Penalty ${data.scored ? "Scored" : "Missed"} — ${playerTag(player)} (${team.teamName}) [${s.homePenalties}-${s.awayPenalties}]`,
      teamSide: side,
    };
  }

  requireScoring(false, "invalid_action");
}

export function reduceFootballEvents(params: {
  config: RecordData;
  homeLineup: FrozenLineup;
  awayLineup: FrozenLineup;
  events: ScoringEvent[];
}): { state: FootballState; voided: Set<number> } {
  const voided = new Set<number>();
  for (const e of params.events) {
    if (e.kind === "void" && typeof e.targetSeq === "number") {
      voided.add(e.targetSeq);
    }
  }
  let state = initFootballState(params.homeLineup, params.awayLineup);
  for (const e of params.events) {
    if (e.kind !== "action" || voided.has(e.seq)) continue;
    state = applyFootballAction({
      state,
      config: params.config,
      homeLineup: params.homeLineup,
      awayLineup: params.awayLineup,
      action: e.action,
    }).next;
  }
  return { state, voided };
}

export function footballProjection(state: FootballState): LiveProjection {
  const totals = totalGoals(state);
  const hasPens = state.shootoutKicks.length > 0;
  const summary = hasPens
    ? `${totals.home} - ${totals.away} (${state.homePenalties} - ${state.awayPenalties} on penalties)`
    : `${totals.home} - ${totals.away}`;
  return {
    periodLabel: footballPhaseLabel(state.phase),
    score: {
      homeGoals: totals.home,
      awayGoals: totals.away,
      half: halfNumber(state.phase),
      minutes: state.lastMinute,
      homePenalties: state.homePenalties,
      awayPenalties: state.awayPenalties,
    },
    scoreSummary: summary,
    liveMeta: {
      phase: state.phase,
      regulationHome: state.regulationHome,
      regulationAway: state.regulationAway,
      extraTimeHome: state.extraTimeHome,
      extraTimeAway: state.extraTimeAway,
      shootoutKicks: state.shootoutKicks.map((k) => ({
        side: k.side,
        playerName: k.playerName,
        scored: k.scored,
      })),
    },
    readyToFinalize: state.phase === "readyToFinalize",
  };
}

export function footballStats(params: {
  state: FootballState;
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
      const goals = team.goals[p.playerId] ?? 0;
      const assists = team.assists[p.playerId] ?? 0;
      const yellowCards = team.yellowCards[p.playerId] ?? 0;
      const redCards = team.redCards[p.playerId] ?? 0;
      if (goals + assists + yellowCards + redCards === 0) continue;
      rows.push({
        entryId: `${side}_${p.jerseyNumber}`,
        teamSide: side,
        teamName: lineup.teamName,
        displayName: p.displayName,
        jerseyNumber: p.jerseyNumber,
        totals: { goals, assists, yellowCards, redCards },
        sport: "football",
        tournamentId,
        bracketVersion,
        schemaVersion: 2,
      });
    }
  }
  return rows;
}

export function validateFootballTerminal(state: FootballState): TerminalResult {
  requireScoring(state.phase === "readyToFinalize", "match_not_complete", 409);
  const totals = totalGoals(state);
  const hasExtra = state.extraTimeHome + state.extraTimeAway > 0;
  const hasPens = state.shootoutKicks.length > 0;
  let winnerSide: Side;
  let outcome: string;
  if (totals.home !== totals.away) {
    winnerSide = totals.home > totals.away ? "home" : "away";
    const winnerName = state[winnerSide].teamName;
    outcome = `${winnerName} won ${totals.home}-${totals.away}${hasExtra ? " (after extra time)" : ""}`;
  } else {
    requireScoring(
      hasPens && state.homePenalties !== state.awayPenalties,
      "unresolved_tie",
      409,
    );
    winnerSide = state.homePenalties > state.awayPenalties ? "home" : "away";
    const winnerName = state[winnerSide].teamName;
    outcome = `${winnerName} won ${totals.home}-${totals.away} (${state.homePenalties}-${state.awayPenalties} on penalties)`;
  }
  const proj = footballProjection(state);
  return {
    winnerSide,
    loserSide: winnerSide === "home" ? "away" : "home",
    score: proj.score,
    summary: proj.scoreSummary,
    outcome,
  };
}
