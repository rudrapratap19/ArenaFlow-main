import type { Side, Sport } from "../draw.ts";
import { Failure, type RecordData } from "../../local/store.ts";

export type RosterPlayer = {
  playerId: string;
  displayName: string;
  jerseyNumber: number;
  role: string;
};

export type FrozenLineup = {
  teamName: string;
  players: RosterPlayer[];
  starters: string[];
  bench: string[];
  extras?: RecordData;
};

export type ScoringEventKind = "action" | "void";

export type ScoringEvent = {
  seq: number;
  kind: ScoringEventKind;
  targetSeq: number | null;
  action: RecordData | null;
  actorUid: string;
  reason: string | null;
  requestKey: string;
  sport: Sport;
  matchId: string;
  tournamentId: string;
  createdAt: Date;
  schemaVersion: 2;
};

export type TimelineEntry = {
  seq: number;
  kind: ScoringEventKind;
  targetSeq: number | null;
  label: string;
  teamSide: Side | null;
  periodLabel: string;
  voided: boolean;
  commentary?: string | null;
  createdAt: Date;
  sport: Sport;
  tournamentId: string;
  bracketVersion: number;
  schemaVersion: 2;
};

export type StatEntry = {
  entryId: string;
  teamSide: Side;
  teamName: string;
  displayName: string;
  jerseyNumber: number;
  totals: Record<string, number>;
  sport: Sport;
  tournamentId: string;
  bracketVersion: number;
  schemaVersion: 2;
};

export type LiveProjection = {
  periodLabel: string;
  score: RecordData;
  scoreSummary: string;
  liveMeta: RecordData;
  readyToFinalize: boolean;
};

export type TerminalResult = {
  winnerSide: Side;
  loserSide: Side;
  score: RecordData;
  summary: string;
  outcome: string;
};

export function padSeq(seq: number): string {
  return String(seq).padStart(6, "0");
}

export function requireScoring(
  ok: unknown,
  code: string,
  status = 422,
): asserts ok {
  if (!ok) throw new Failure(status, code);
}

export function exactKeys(
  data: unknown,
  allowed: string[],
  code = "invalid_action",
): asserts data is RecordData {
  requireScoring(
    data &&
      typeof data === "object" &&
      !Array.isArray(data) &&
      Object.keys(data).length === allowed.length &&
      allowed.every((k) => Object.hasOwn(data, k)),
    code,
    422,
  );
}

export function nonNegInt(value: unknown, code = "invalid_action"): number {
  requireScoring(
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0,
    code,
    422,
  );
  return value as number;
}

export function isSide(value: unknown): value is Side {
  return value === "home" || value === "away";
}

export function activeEvents(events: ScoringEvent[]): {
  active: ScoringEvent[];
  voided: Set<number>;
} {
  const voided = new Set<number>();
  for (const e of events) {
    if (e.kind === "void" && typeof e.targetSeq === "number") {
      voided.add(e.targetSeq);
    }
  }
  const active = events.filter((e) => e.kind === "action" && !voided.has(e.seq));
  return { active, voided };
}
