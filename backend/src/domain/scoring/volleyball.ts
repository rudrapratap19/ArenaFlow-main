import type { Side } from "../draw.ts";
import type { RecordData } from "../../local/store.ts";
import {
  exactKeys,
  isSide,
  requireScoring,
  type FrozenLineup,
  type LiveProjection,
  type RosterPlayer,
  type ScoringEvent,
  type StatEntry,
  type TerminalResult,
} from "./shared.ts";

export type VolleyballPhase =
  | "awaitingFirstServe"
  | "setInProgress"
  | "betweenSets"
  | "readyToFinalize";

export type VolleyballTeamState = {
  teamName: string;
  rotation: string[]; // length 6; index 0 = Position 1 (current server)
  bench: string[];
  liberoId: string | null;
  timeoutsUsed: number; // max 2 per team per set
  aces: Record<string, number>;
  kills: Record<string, number>;
  blocks: Record<string, number>;
  errors: Record<string, number>;
};

export type VolleyballState = {
  engineVersion: 1;
  phase: VolleyballPhase;
  currentSet: number;
  homeSets: number;
  awaySets: number;
  homePoints: number;
  awayPoints: number;
  servingSide: Side;
  completedSets: { home: number; away: number }[];
  bestOf: number;
  setTarget: number;
  decider: number;
  margin: number;
  home: VolleyballTeamState;
  away: VolleyballTeamState;
};

function initTeam(lineup: FrozenLineup): VolleyballTeamState {
  const rawLibero = lineup.extras?.libero;
  const liberoId = typeof rawLibero === "string" ? rawLibero : null;
  return {
    teamName: lineup.teamName,
    rotation: lineup.starters.slice(),
    bench: lineup.bench.slice(),
    liberoId,
    timeoutsUsed: 0,
    aces: {},
    kills: {},
    blocks: {},
    errors: {},
  };
}

export function initVolleyballState(params: {
  config: RecordData;
  home: FrozenLineup;
  away: FrozenLineup;
}): VolleyballState {
  const { config, home, away } = params;
  return {
    engineVersion: 1,
    phase: "awaitingFirstServe",
    currentSet: 1,
    homeSets: 0,
    awaySets: 0,
    homePoints: 0,
    awayPoints: 0,
    servingSide: "home",
    completedSets: [],
    bestOf: config.bestOf as number,
    setTarget: config.setTarget as number,
    decider: config.decider as number,
    margin: config.margin as number,
    home: initTeam(home),
    away: initTeam(away),
  };
}

function cloneState(s: VolleyballState): VolleyballState {
  return structuredClone(s);
}

function playerMap(lineup: FrozenLineup): Map<string, RosterPlayer> {
  return new Map(lineup.players.map((p) => [p.playerId, p]));
}

function playerTag(p: RosterPlayer): string {
  return `#${p.jerseyNumber} ${p.displayName}`;
}

function rotateClockwise(rotation: string[]): string[] {
  // Position 2 moves into Position 1 (server).
  return [...rotation.slice(1), rotation[0]];
}

function validateRotation(
  lineup: FrozenLineup,
  rotation: unknown,
  liberoId: string | null,
): string[] {
  requireScoring(
    Array.isArray(rotation) && rotation.length === 6,
    "player_not_eligible",
  );
  const allowed = new Set(lineup.players.map((p) => p.playerId));
  requireScoring(
    new Set(rotation).size === 6 &&
      rotation.every(
        (id) => typeof id === "string" && allowed.has(id) && id !== liberoId,
      ),
    "player_not_eligible",
  );
  return rotation.slice() as string[];
}

export function validateVolleyballLineup(params: {
  config: RecordData;
  side: Side;
  target: FrozenLineup;
  starters: string[];
  bench: string[];
  extras?: RecordData;
}): { starters: string[]; bench: string[]; extras?: RecordData } {
  const { target, starters, bench, extras } = params;
  const libero =
    extras && extras.libero !== undefined
      ? extras.libero
      : (target.extras?.libero ?? null);
  requireScoring(libero === null || typeof libero === "string", "invalid_fields");
  const allowed = new Set(target.players.map((p) => p.playerId));
  const map = playerMap(target);
  requireScoring(
    Array.isArray(starters) &&
      Array.isArray(bench) &&
      starters.length === 6 &&
      new Set([...starters, ...bench]).size === starters.length + bench.length &&
      [...starters, ...bench].every(
        (id) => typeof id === "string" && allowed.has(id),
      ),
    "player_not_eligible",
  );
  if (libero !== null) {
    const p = map.get(libero);
    requireScoring(
      p &&
        p.role === "Libero" &&
        bench.includes(libero) &&
        !starters.includes(libero),
      "player_not_eligible",
    );
  }
  return { starters: starters.slice(), bench: bench.slice(), extras: { libero } };
}

export function volleyballPhaseLabel(state: VolleyballState): string {
  switch (state.phase) {
    case "awaitingFirstServe":
      return "Awaiting First Serve";
    case "setInProgress":
      return state.currentSet === state.bestOf
        ? `Set ${state.currentSet} (Decider)`
        : `Set ${state.currentSet}`;
    case "betweenSets":
      return `End of Set ${state.currentSet}`;
    case "readyToFinalize":
      return "Ready to Finalize";
  }
}

export function applyVolleyballAction(params: {
  state: VolleyballState;
  config: RecordData;
  homeLineup: FrozenLineup;
  awayLineup: FrozenLineup;
  action: unknown;
}): { next: VolleyballState; label: string; teamSide: Side | null } {
  const { homeLineup, awayLineup, action } = params;
  const s = cloneState(params.state);
  requireScoring(
    action && typeof action === "object" && !Array.isArray(action),
    "invalid_action",
  );
  const data = action as RecordData;
  const maps = { home: playerMap(homeLineup), away: playerMap(awayLineup) };
  const needed = Math.ceil(s.bestOf / 2);

  const kind = data.kind;
  if (kind === "startMatchServe") {
    exactKeys(data, ["kind", "firstServingSide"]);
    requireScoring(s.phase === "awaitingFirstServe", "period_closed", 409);
    requireScoring(isSide(data.firstServingSide), "invalid_action");
    s.servingSide = data.firstServingSide;
    s.phase = "setInProgress";
    return {
      next: s,
      label: `Set 1 started (${s[s.servingSide].teamName} serving)`,
      teamSide: s.servingSide,
    };
  }

  if (kind === "rally") {
    exactKeys(data, ["kind", "winnerSide", "rallyType", "playerId"]);
    requireScoring(s.phase === "setInProgress", "period_closed", 409);
    requireScoring(isSide(data.winnerSide), "invalid_action");
    const rallyType = data.rallyType;
    requireScoring(
      rallyType === "point" ||
        rallyType === "ace" ||
        rallyType === "kill" ||
        rallyType === "block" ||
        rallyType === "error",
      "invalid_action",
    );
    const winnerSide: Side = data.winnerSide;
    const loserSide: Side = winnerSide === "home" ? "away" : "home";
    const playerId = data.playerId;
    let attrText = "";

    if (rallyType === "point") {
      requireScoring(playerId === null, "invalid_action");
    } else if (rallyType === "ace") {
      requireScoring(winnerSide === s.servingSide, "invalid_action");
      if (playerId !== null) {
        requireScoring(typeof playerId === "string", "player_not_eligible");
        const serverId = s[s.servingSide].rotation[0];
        requireScoring(
          playerId === serverId && playerId !== s[s.servingSide].liberoId,
          "player_not_eligible",
        );
        const p = maps[s.servingSide].get(playerId)!;
        s[s.servingSide].aces[playerId] =
          (s[s.servingSide].aces[playerId] ?? 0) + 1;
        attrText = ` — Ace by ${playerTag(p)}`;
      } else {
        attrText = " — Ace";
      }
    } else if (rallyType === "kill" || rallyType === "block") {
      const bucket = rallyType === "kill" ? "kills" : "blocks";
      if (playerId !== null) {
        requireScoring(typeof playerId === "string", "player_not_eligible");
        requireScoring(
          s[winnerSide].rotation.includes(playerId),
          "player_not_eligible",
        );
        const p = maps[winnerSide].get(playerId)!;
        s[winnerSide][bucket][playerId] =
          (s[winnerSide][bucket][playerId] ?? 0) + 1;
        attrText = ` — ${rallyType === "kill" ? "Kill" : "Block"} by ${playerTag(p)}`;
      } else {
        attrText = ` — ${rallyType === "kill" ? "Kill" : "Block"}`;
      }
    } else {
      // Error belongs to the LOSING side (grants point to winnerSide).
      if (playerId !== null) {
        requireScoring(typeof playerId === "string", "player_not_eligible");
        requireScoring(
          s[loserSide].rotation.includes(playerId),
          "player_not_eligible",
        );
        const p = maps[loserSide].get(playerId)!;
        s[loserSide].errors[playerId] =
          (s[loserSide].errors[playerId] ?? 0) + 1;
        attrText = ` — Error by ${playerTag(p)}`;
      } else {
        attrText = " — Opponent error";
      }
    }

    if (winnerSide === "home") s.homePoints++;
    else s.awayPoints++;

    const sideOut = winnerSide !== s.servingSide;
    if (sideOut) {
      s.servingSide = winnerSide;
      s[winnerSide].rotation = rotateClockwise(s[winnerSide].rotation);
    }

    const target = s.currentSet === s.bestOf ? s.decider : s.setTarget;
    const high = Math.max(s.homePoints, s.awayPoints);
    const low = Math.min(s.homePoints, s.awayPoints);
    let label = `Point ${s[winnerSide].teamName} (${s.homePoints}-${s.awayPoints})${attrText}`;

    if (high >= target && high - low >= s.margin) {
      s.completedSets.push({ home: s.homePoints, away: s.awayPoints });
      if (winnerSide === "home") s.homeSets++;
      else s.awaySets++;
      const setScore = `${s.homePoints}-${s.awayPoints}`;
      if (s[winnerSide === "home" ? "homeSets" : "awaySets"] === needed) {
        s.phase = "readyToFinalize";
        label = `Match clinched! Set ${s.currentSet}: ${s[winnerSide].teamName} (${setScore})${attrText}`;
      } else {
        s.phase = "betweenSets";
        s.homePoints = 0;
        s.awayPoints = 0;
        s.home.timeoutsUsed = 0;
        s.away.timeoutsUsed = 0;
        label = `Set ${s.currentSet} won by ${s[winnerSide].teamName} (${setScore})${attrText}`;
      }
    }

    return { next: s, label, teamSide: winnerSide };
  }

  if (kind === "startNextSet") {
    const allowed = ["kind", "firstServingSide"];
    if (Object.hasOwn(data, "homeRotation")) allowed.push("homeRotation");
    if (Object.hasOwn(data, "awayRotation")) allowed.push("awayRotation");
    exactKeys(data, allowed);
    requireScoring(s.phase === "betweenSets", "period_closed", 409);
    requireScoring(isSide(data.firstServingSide), "invalid_action");
    s.currentSet++;
    s.servingSide = data.firstServingSide;
    if (data.homeRotation !== undefined) {
      const nextRot = validateRotation(
        homeLineup,
        data.homeRotation,
        s.home.liberoId,
      );
      s.home.rotation = nextRot;
      s.home.bench = homeLineup.players
        .map((p) => p.playerId)
        .filter((id) => !nextRot.includes(id));
    }
    if (data.awayRotation !== undefined) {
      const nextRot = validateRotation(
        awayLineup,
        data.awayRotation,
        s.away.liberoId,
      );
      s.away.rotation = nextRot;
      s.away.bench = awayLineup.players
        .map((p) => p.playerId)
        .filter((id) => !nextRot.includes(id));
    }
    s.phase = "setInProgress";
    return {
      next: s,
      label: `Set ${s.currentSet} started (${s[s.servingSide].teamName} serving)`,
      teamSide: s.servingSide,
    };
  }

  if (kind === "timeout") {
    exactKeys(data, ["kind", "side"]);
    requireScoring(s.phase === "setInProgress", "period_closed", 409);
    requireScoring(isSide(data.side), "invalid_action");
    const team = s[data.side];
    requireScoring(team.timeoutsUsed < 2, "invalid_action", 409);
    team.timeoutsUsed++;
    return {
      next: s,
      label: `Timeout — ${team.teamName} (${2 - team.timeoutsUsed} left)`,
      teamSide: data.side,
    };
  }

  if (kind === "substitution") {
    exactKeys(data, ["kind", "side", "outPlayerId", "inPlayerId"]);
    requireScoring(s.phase === "setInProgress", "period_closed", 409);
    requireScoring(isSide(data.side), "invalid_action");
    const outId = data.outPlayerId;
    const inId = data.inPlayerId;
    requireScoring(
      typeof outId === "string" && typeof inId === "string" && outId !== inId,
      "invalid_action",
    );
    const team = s[data.side];
    const outP = maps[data.side].get(outId);
    const inP = maps[data.side].get(inId);
    requireScoring(
      outP &&
        inP &&
        team.rotation.includes(outId) &&
        team.bench.includes(inId) &&
        inId !== team.liberoId,
      "player_not_eligible",
    );
    const idx = team.rotation.indexOf(outId);
    team.rotation[idx] = inId;
    team.bench = team.bench.filter((id) => id !== inId);
    team.bench.push(outId);
    return {
      next: s,
      label: `Sub — ${playerTag(inP)} for ${playerTag(outP)} (${team.teamName}, Pos ${idx + 1})`,
      teamSide: data.side,
    };
  }

  requireScoring(false, "invalid_action");
}

export function reduceVolleyballEvents(params: {
  config: RecordData;
  homeLineup: FrozenLineup;
  awayLineup: FrozenLineup;
  events: ScoringEvent[];
}): { state: VolleyballState; voided: Set<number> } {
  const voided = new Set<number>();
  for (const e of params.events) {
    if (e.kind === "void" && typeof e.targetSeq === "number") {
      voided.add(e.targetSeq);
    }
  }
  let state = initVolleyballState({
    config: params.config,
    home: params.homeLineup,
    away: params.awayLineup,
  });
  for (const e of params.events) {
    if (e.kind !== "action" || voided.has(e.seq)) continue;
    state = applyVolleyballAction({
      state,
      config: params.config,
      homeLineup: params.homeLineup,
      awayLineup: params.awayLineup,
      action: e.action,
    }).next;
  }
  return { state, voided };
}

function sanitizeRotation(
  rotation: string[],
  lineup: FrozenLineup,
): { position: number; jerseyNumber: number; displayName: string }[] {
  const map = playerMap(lineup);
  return rotation.map((id, i) => {
    const p = map.get(id);
    return {
      position: i + 1,
      jerseyNumber: p?.jerseyNumber ?? 0,
      displayName: p?.displayName ?? "Player",
    };
  });
}

function sanitizeLibero(
  liberoId: string | null,
  lineup: FrozenLineup,
): { jerseyNumber: number; displayName: string } | null {
  if (!liberoId) return null;
  const p = playerMap(lineup).get(liberoId);
  if (!p) return null;
  return { jerseyNumber: p.jerseyNumber, displayName: p.displayName };
}

export function volleyballProjection(
  state: VolleyballState,
  homeLineup?: FrozenLineup,
  awayLineup?: FrozenLineup,
): LiveProjection {
  const setLabels = state.completedSets
    .map((cs) => `${cs.home}-${cs.away}`)
    .join(", ");
  const summary =
    state.phase === "readyToFinalize"
      ? `Sets ${state.homeSets}-${state.awaySets} (${setLabels})`
      : `Sets ${state.homeSets}-${state.awaySets} | Points ${state.homePoints}-${state.awayPoints}`;
  return {
    periodLabel: volleyballPhaseLabel(state),
    score: {
      homeSets: state.homeSets,
      awaySets: state.awaySets,
      homePoints: state.homePoints,
      awayPoints: state.awayPoints,
      servingSide: state.servingSide === "home" ? 1 : 2,
    },
    scoreSummary: summary,
    liveMeta: {
      phase: state.phase,
      currentSet: state.currentSet,
      bestOf: state.bestOf,
      setTarget: state.setTarget,
      decider: state.decider,
      margin: state.margin,
      servingSide: state.servingSide,
      completedSets: state.completedSets.map((cs) => ({
        home: cs.home,
        away: cs.away,
      })),
      homeTimeoutsLeft: 2 - state.home.timeoutsUsed,
      awayTimeoutsLeft: 2 - state.away.timeoutsUsed,
      ...(homeLineup
        ? {
            homeRotation: sanitizeRotation(state.home.rotation, homeLineup),
            homeLibero: sanitizeLibero(state.home.liberoId, homeLineup),
          }
        : {}),
      ...(awayLineup
        ? {
            awayRotation: sanitizeRotation(state.away.rotation, awayLineup),
            awayLibero: sanitizeLibero(state.away.liberoId, awayLineup),
          }
        : {}),
    },
    readyToFinalize: state.phase === "readyToFinalize",
  };
}

export function volleyballStats(params: {
  state: VolleyballState;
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
      const aces = team.aces[p.playerId] ?? 0;
      const kills = team.kills[p.playerId] ?? 0;
      const blocks = team.blocks[p.playerId] ?? 0;
      const errors = team.errors[p.playerId] ?? 0;
      if (aces + kills + blocks + errors === 0) continue;
      rows.push({
        entryId: `${side}_${p.jerseyNumber}`,
        teamSide: side,
        teamName: lineup.teamName,
        displayName: p.displayName,
        jerseyNumber: p.jerseyNumber,
        totals: { aces, kills, blocks, errors },
        sport: "volleyball",
        tournamentId,
        bracketVersion,
        schemaVersion: 2,
      });
    }
  }
  return rows;
}

export function validateVolleyballTerminal(
  state: VolleyballState,
): TerminalResult {
  requireScoring(state.phase === "readyToFinalize", "match_not_complete", 409);
  const needed = Math.ceil(state.bestOf / 2);
  requireScoring(
    state.homeSets === needed || state.awaySets === needed,
    "unresolved_tie",
    409,
  );
  requireScoring(
    state.completedSets.length >= needed &&
      state.completedSets.length <= state.bestOf,
    "invalid_action",
    409,
  );
  let hs = 0;
  let as = 0;
  for (const [i, cs] of state.completedSets.entries()) {
    requireScoring(hs < needed && as < needed, "invalid_action", 409);
    const target = i === state.bestOf - 1 ? state.decider : state.setTarget;
    const high = Math.max(cs.home, cs.away);
    const low = Math.min(cs.home, cs.away);
    requireScoring(high >= target && high - low >= state.margin, "invalid_action", 409);
    if (cs.home > cs.away) hs++;
    else as++;
  }
  requireScoring(hs === state.homeSets && as === state.awaySets, "invalid_action", 409);
  const winnerSide: Side = state.homeSets === needed ? "home" : "away";
  const loserSide: Side = winnerSide === "home" ? "away" : "home";
  const setLabels = state.completedSets
    .map((cs) => `${cs.home}-${cs.away}`)
    .join(", ");
  const proj = volleyballProjection(state);
  return {
    winnerSide,
    loserSide,
    score: proj.score,
    summary: proj.scoreSummary,
    outcome: `${state[winnerSide].teamName} won ${state.homeSets}-${state.awaySets} in sets (${setLabels})`,
  };
}
