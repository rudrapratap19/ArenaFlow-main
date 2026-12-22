import type { Side, Sport } from "../draw.ts";
import type { RecordData } from "../../local/store.ts";
import {
  requireScoring,
  type FrozenLineup,
  type LiveProjection,
  type ScoringEvent,
  type StatEntry,
  type TerminalResult,
} from "./shared.ts";
import {
  applyFootballAction,
  footballProjection,
  footballStats,
  initFootballState,
  reduceFootballEvents,
  validateFootballTerminal,
  type FootballState,
} from "./football.ts";
import {
  applyVolleyballAction,
  initVolleyballState,
  reduceVolleyballEvents,
  validateVolleyballLineup,
  validateVolleyballTerminal,
  volleyballProjection,
  volleyballStats,
  type VolleyballState,
} from "./volleyball.ts";
import {
  applyBasketballAction,
  basketballProjection,
  basketballStats,
  initBasketballState,
  reduceBasketballEvents,
  validateBasketballTerminal,
  type BasketballState,
} from "./basketball.ts";
import {
  applyCricketAction,
  cricketProjection,
  cricketStats,
  initCricketState,
  reduceCricketEvents,
  validateCricketLineup,
  validateCricketTerminal,
  type CricketState,
} from "./cricket.ts";

export interface ScoringEngine<TState = unknown> {
  sport: Sport;
  engineVersion: 1;
  initState(params: {
    config: RecordData;
    home: FrozenLineup;
    away: FrozenLineup;
  }): TState;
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
  project(
    state: TState,
    homeLineup?: FrozenLineup,
    awayLineup?: FrozenLineup,
  ): LiveProjection;
  stats(params: {
    state: TState;
    homeLineup: FrozenLineup;
    awayLineup: FrozenLineup;
    tournamentId: string;
    bracketVersion: number;
  }): StatEntry[];
  validateTerminal(state: TState): TerminalResult;
}

function validateSimpleLineup(params: {
  config: RecordData;
  target: FrozenLineup;
  starters: string[];
  bench: string[];
}): { starters: string[]; bench: string[] } {
  const { config, target, starters, bench } = params;
  const allowedIds = new Set(target.players.map((p) => p.playerId));
  requireScoring(
    Array.isArray(starters) &&
      Array.isArray(bench) &&
      starters.length === (config.side as number) &&
      new Set([...starters, ...bench]).size ===
        starters.length + bench.length &&
      [...starters, ...bench].every(
        (pid) => typeof pid === "string" && allowedIds.has(pid),
      ),
    "player_not_eligible",
  );
  return { starters: starters.slice(), bench: bench.slice() };
}

const footballEngine: ScoringEngine<FootballState> = {
  sport: "football",
  engineVersion: 1,
  initState: ({ home, away }) => initFootballState(home, away),
  validateLineup(params) {
    const lineup = validateSimpleLineup(params);
    requireScoring(
      params.target.players.filter(
        (p) => p.role === "Goalkeeper" && lineup.starters.includes(p.playerId),
      ).length === 1,
      "goalkeeper",
    );
    return lineup;
  },
  applyAction: applyFootballAction,
  reduceEvents: reduceFootballEvents,
  project: (state) => footballProjection(state),
  stats: footballStats,
  validateTerminal: validateFootballTerminal,
};

const basketballEngine: ScoringEngine<BasketballState> = {
  sport: "basketball",
  engineVersion: 1,
  initState: initBasketballState,
  validateLineup: validateSimpleLineup,
  applyAction: applyBasketballAction,
  reduceEvents: reduceBasketballEvents,
  project: (state) => basketballProjection(state),
  stats: basketballStats,
  validateTerminal: validateBasketballTerminal,
};

const volleyballEngine: ScoringEngine<VolleyballState> = {
  sport: "volleyball",
  engineVersion: 1,
  initState: initVolleyballState,
  validateLineup: validateVolleyballLineup,
  applyAction: applyVolleyballAction,
  reduceEvents: reduceVolleyballEvents,
  project: volleyballProjection,
  stats: volleyballStats,
  validateTerminal: validateVolleyballTerminal,
};

const cricketEngine: ScoringEngine<CricketState> = {
  sport: "cricket",
  engineVersion: 1,
  initState: initCricketState,
  validateLineup: validateCricketLineup,
  applyAction: applyCricketAction,
  reduceEvents: reduceCricketEvents,
  project: cricketProjection,
  stats: cricketStats,
  validateTerminal: validateCricketTerminal,
};

const registry: Partial<Record<Sport, ScoringEngine<unknown>>> = {
  football: footballEngine as ScoringEngine<unknown>,
  volleyball: volleyballEngine as ScoringEngine<unknown>,
  basketball: basketballEngine as ScoringEngine<unknown>,
  cricket: cricketEngine as ScoringEngine<unknown>,
};

export function hasLiveScoringEngine(sport: Sport): boolean {
  return registry[sport] !== undefined;
}

export function getScoringEngine(sport: Sport): ScoringEngine<unknown> {
  const engine = registry[sport];
  requireScoring(engine !== undefined, "scoring_unavailable", 501);
  return engine;
}
