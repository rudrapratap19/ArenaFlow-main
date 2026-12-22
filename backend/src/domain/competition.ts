import {
  validFixtureId,
  validId,
  type Side,
  type Slot,
  type Sport,
} from "./draw.ts";
import { Failure, type RecordData } from "../local/store.ts";

export type { Side };
export type CompetitionStatus =
  "awaitingDraw" | "drawn" | "scheduled" | "inProgress" | "completed";
export type MatchStatus =
  "waiting" | "ready" | "inProgress" | "finalized" | "review";

export type ResolvedSide = {
  kind: "bye" | "team" | "winner";
  seed: number;
  teamId: string;
  teamName: string;
  registrationId: string;
  rosterVersion: number;
  sourceMatchId: string | null;
  sourceResultRevision: number | null;
};

export type ScheduleInterval = {
  matchId: string;
  startsAt: number;
  endsAt: number;
  areaKey: string;
  area: string;
};

export type MatchOutcomeResult = {
  winnerSide: Side;
  loserSide: Side;
  score: RecordData;
  summary: string;
  outcome: string;
};

function requireOk(ok: unknown, code: string, status = 422): asserts ok {
  if (!ok) throw new Failure(status, code);
}

function nonNegInt(v: unknown, code = "invalid_outcome"): number {
  requireOk(
    typeof v === "number" && Number.isSafeInteger(v) && v >= 0,
    code,
    422,
  );
  return v as number;
}

function exactKeys(data: unknown, allowed: string[], code = "invalid_outcome") {
  requireOk(
    data &&
      typeof data === "object" &&
      !Array.isArray(data) &&
      Object.keys(data).length === allowed.length &&
      allowed.every((k) => Object.hasOwn(data, k)),
    code,
    422,
  );
}

export function normalizeArea(value: unknown): {
  area: string;
  areaKey: string;
} {
  requireOk(typeof value === "string", "invalid_schedule", 422);
  const trimmed = (value as string).trim().replace(/\s+/g, " ");
  requireOk(
    trimmed.length >= 2 && trimmed.length <= 60,
    "invalid_schedule",
    422,
  );
  return { area: trimmed, areaKey: trimmed.toLowerCase() };
}

export function totalRounds(matchCount: number): number {
  const size = 1 << Math.ceil(Math.log2(matchCount + 1));
  return Math.log2(size);
}

export function roundLabel(round: number, rounds: number): string {
  const remaining = rounds - round;
  if (remaining === 0) return "Final";
  if (remaining === 1) return "Semifinal";
  if (remaining === 2) return "Quarterfinal";
  if (remaining === 3) return "Round of 16";
  return `Round ${round}`;
}

export function intervalsOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): boolean {
  // Touching endpoints are permitted: one slot may end exactly when the next starts.
  return aStart < bEnd && bStart < aEnd;
}

export function validateScheduleChange(params: {
  match: RecordData;
  matchId: string;
  startsAt: number;
  endsAt: number;
  area: string;
  areaKey: string;
  eventStartsAt: number;
  matchesById: Map<string, RecordData>;
  existingIntervals: ScheduleInterval[];
}) {
  const {
    match,
    matchId,
    startsAt,
    endsAt,
    areaKey,
    eventStartsAt,
    matchesById,
    existingIntervals,
  } = params;
  requireOk(
    Number.isSafeInteger(startsAt) &&
      Number.isSafeInteger(endsAt) &&
      startsAt >= eventStartsAt &&
      endsAt > startsAt &&
      endsAt - startsAt <= 24 * 60 * 60 * 1000,
    "invalid_schedule",
    422,
  );
  // Check playing area collisions within this event.
  for (const other of existingIntervals) {
    if (other.matchId === matchId) continue;
    if (
      other.areaKey === areaKey &&
      intervalsOverlap(startsAt, endsAt, other.startsAt, other.endsAt)
    ) {
      throw new Failure(409, "schedule_conflict");
    }
  }
  const resolved = (match.resolved ?? {}) as Record<
    string,
    ResolvedSide | null
  >;
  const myTeams = new Set(
    [resolved.home?.teamId, resolved.away?.teamId].filter(
      (t): t is string => typeof t === "string",
    ),
  );
  for (const [otherId, other] of matchesById.entries()) {
    if (otherId === matchId) continue;
    const otherStart =
      other.scheduledTime instanceof Date ? +other.scheduledTime : null;
    const otherEnd = other.endsAt instanceof Date ? +other.endsAt : null;
    if (otherStart === null || otherEnd === null) continue;
    // Check known team overlap.
    if (myTeams.size > 0) {
      const otherResolved = (other.resolved ?? {}) as Record<
        string,
        ResolvedSide | null
      >;
      for (const side of ["home", "away"] as const) {
        const teamId = otherResolved[side]?.teamId;
        if (
          teamId &&
          myTeams.has(teamId) &&
          intervalsOverlap(startsAt, endsAt, otherStart, otherEnd)
        ) {
          throw new Failure(409, "schedule_conflict");
        }
      }
    }
  }
  // Predecessors must finish before this match starts.
  for (const side of ["home", "away"] as const) {
    const slot = match[side] as Slot;
    if (slot?.kind === "winner") {
      const pred = matchesById.get(slot.matchId);
      const predEnd = pred?.endsAt instanceof Date ? +pred.endsAt : null;
      if (predEnd !== null && predEnd > startsAt) {
        throw new Failure(409, "dependency_conflict");
      }
    }
  }
  // Successor must start on or after this match finishes.
  const next = match.next as { matchId: string; side: Side } | null;
  if (next) {
    const succ = matchesById.get(next.matchId);
    const succStart =
      succ?.scheduledTime instanceof Date ? +succ.scheduledTime : null;
    if (succStart !== null && endsAt > succStart) {
      throw new Failure(409, "dependency_conflict");
    }
  }
}

export function validateOutcome(
  sport: Sport,
  config: RecordData,
  input: unknown,
  home: ResolvedSide,
  away: ResolvedSide,
): MatchOutcomeResult {
  requireOk(
    input && typeof input === "object" && !Array.isArray(input),
    "invalid_outcome",
  );
  const data = input as RecordData;
  requireOk(data.sport === sport, "invalid_outcome");

  if (sport === "football") {
    exactKeys(data, [
      "sport",
      "regulationHome",
      "regulationAway",
      "extraTimeHome",
      "extraTimeAway",
      "shootoutHome",
      "shootoutAway",
      "half",
      "minutes",
    ]);
    const rh = nonNegInt(data.regulationHome);
    const ra = nonNegInt(data.regulationAway);
    const eh = nonNegInt(data.extraTimeHome);
    const ea = nonNegInt(data.extraTimeAway);
    const half = nonNegInt(data.half);
    const minutes = nonNegInt(data.minutes);
    requireOk(
      [2, 4].includes(half) || (half >= 1 && half <= 4),
      "invalid_outcome",
    );
    const allowExtra = config.tieBreak === "Extra time then penalties";
    if (!allowExtra) requireOk(eh === 0 && ea === 0, "invalid_outcome");
    if (eh + ea > 0) requireOk(rh === ra, "invalid_outcome");
    const totalH = rh + eh;
    const totalA = ra + ea;
    let winnerSide: Side;
    let shootoutHome = 0;
    let shootoutAway = 0;
    let outcome: string;
    if (totalH !== totalA) {
      requireOk(
        data.shootoutHome === null && data.shootoutAway === null,
        "invalid_outcome",
      );
      winnerSide = totalH > totalA ? "home" : "away";
      const winner = winnerSide === "home" ? home : away;
      outcome = `${winner.teamName} won ${totalH}-${totalA}${eh + ea > 0 ? " (after extra time)" : ""}`;
    } else {
      shootoutHome = nonNegInt(data.shootoutHome);
      shootoutAway = nonNegInt(data.shootoutAway);
      requireOk(shootoutHome !== shootoutAway, "unresolved_tie");
      winnerSide = shootoutHome > shootoutAway ? "home" : "away";
      const winner = winnerSide === "home" ? home : away;
      outcome = `${winner.teamName} won ${totalH}-${totalA} (${shootoutHome}-${shootoutAway} on penalties)`;
    }
    const score = {
      homeGoals: totalH,
      awayGoals: totalA,
      half,
      minutes,
      homePenalties: shootoutHome,
      awayPenalties: shootoutAway,
    };
    const summary =
      shootoutHome + shootoutAway > 0
        ? `${totalH} - ${totalA} (${shootoutHome} - ${shootoutAway} on penalties)`
        : `${totalH} - ${totalA}`;
    return {
      winnerSide,
      loserSide: winnerSide === "home" ? "away" : "home",
      score,
      summary,
      outcome,
    };
  }

  if (sport === "cricket") {
    exactKeys(data, ["sport", "firstInnings", "secondInnings", "superOver"]);
    const overs = config.overs as number;
    const sideSize = config.side as number;
    const maxBalls = overs * 6;
    const maxWickets = sideSize - 1;
    const parseInnings = (inn: unknown) => {
      exactKeys(inn, ["side", "runs", "wickets", "legalBalls"]);
      const row = inn as RecordData;
      requireOk(row.side === "home" || row.side === "away", "invalid_outcome");
      const runs = nonNegInt(row.runs);
      const wickets = nonNegInt(row.wickets);
      const legalBalls = nonNegInt(row.legalBalls);
      requireOk(
        wickets <= maxWickets && legalBalls <= maxBalls,
        "invalid_outcome",
      );
      return {
        side: row.side as Side,
        runs,
        wickets,
        legalBalls,
      };
    };
    const first = parseInnings(data.firstInnings);
    const second = parseInnings(data.secondInnings);
    requireOk(first.side !== second.side, "invalid_outcome");
    const target = first.runs + 1;
    // First innings must finish by overs or all-out.
    requireOk(
      first.legalBalls === maxBalls || first.wickets === maxWickets,
      "invalid_outcome",
    );
    // Second innings cannot exceed target beyond a legal boundary shot (at most +6 over first.runs).
    requireOk(second.runs <= first.runs + 6, "invalid_outcome");
    const chased = second.runs >= target;
    if (!chased) {
      requireOk(
        second.legalBalls === maxBalls || second.wickets === maxWickets,
        "invalid_outcome",
      );
    }
    const fmtOvers = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`;
    let winnerSide: Side;
    let outcome: string;
    if (chased) {
      requireOk(data.superOver === null, "invalid_outcome");
      winnerSide = second.side;
      const winner = winnerSide === "home" ? home : away;
      const wktsLeft = maxWickets - second.wickets;
      outcome = `${winner.teamName} won by ${wktsLeft} ${wktsLeft === 1 ? "wicket" : "wickets"}`;
    } else if (first.runs > second.runs) {
      requireOk(data.superOver === null, "invalid_outcome");
      winnerSide = first.side;
      const winner = winnerSide === "home" ? home : away;
      const margin = first.runs - second.runs;
      outcome = `${winner.teamName} won by ${margin} ${margin === 1 ? "run" : "runs"}`;
    } else {
      exactKeys(data.superOver, [
        "firstSide",
        "firstRuns",
        "firstWickets",
        "secondRuns",
        "secondWickets",
      ]);
      const so = data.superOver as RecordData;
      requireOk(
        so.firstSide === "home" || so.firstSide === "away",
        "invalid_outcome",
      );
      const fRuns = nonNegInt(so.firstRuns);
      const fWkts = nonNegInt(so.firstWickets);
      const sRuns = nonNegInt(so.secondRuns);
      const sWkts = nonNegInt(so.secondWickets);
      requireOk(fWkts <= 2 && sWkts <= 2 && fRuns !== sRuns, "unresolved_tie");
      const firstSide = so.firstSide as Side;
      const secondSide: Side = firstSide === "home" ? "away" : "home";
      winnerSide = fRuns > sRuns ? firstSide : secondSide;
      const winner = winnerSide === "home" ? home : away;
      outcome = `${winner.teamName} won via Super Over (${fRuns}/${fWkts} vs ${sRuns}/${sWkts})`;
    }
    const score = {
      innings: 2,
      runs: second.runs,
      wickets: second.wickets,
      legalBalls: second.legalBalls,
      target,
    };
    const summary = `${first.runs}/${first.wickets} (${fmtOvers(first.legalBalls)}) vs ${second.runs}/${second.wickets} (${fmtOvers(second.legalBalls)})`;
    return {
      winnerSide,
      loserSide: winnerSide === "home" ? "away" : "home",
      score,
      summary,
      outcome,
    };
  }

  if (sport === "basketball") {
    exactKeys(data, [
      "sport",
      "quarters",
      "overtimes",
      "homeFouls",
      "awayFouls",
    ]);
    requireOk(
      Array.isArray(data.quarters) && data.quarters.length === 4,
      "invalid_outcome",
    );
    requireOk(Array.isArray(data.overtimes), "invalid_outcome");
    const homeFouls = nonNegInt(data.homeFouls);
    const awayFouls = nonNegInt(data.awayFouls);
    let homePts = 0;
    let awayPts = 0;
    for (const q of data.quarters as unknown[]) {
      requireOk(Array.isArray(q) && q.length === 2, "invalid_outcome");
      homePts += nonNegInt(q[0]);
      awayPts += nonNegInt(q[1]);
    }
    const ots = data.overtimes as unknown[];
    for (const [i, ot] of ots.entries()) {
      requireOk(homePts === awayPts, "invalid_outcome");
      requireOk(Array.isArray(ot) && ot.length === 2, "invalid_outcome");
      homePts += nonNegInt(ot[0]);
      awayPts += nonNegInt(ot[1]);
      if (i < ots.length - 1) requireOk(homePts === awayPts, "invalid_outcome");
    }
    requireOk(homePts !== awayPts, "unresolved_tie");
    const winnerSide: Side = homePts > awayPts ? "home" : "away";
    const winner = winnerSide === "home" ? home : away;
    const period = 4 + ots.length;
    const otTag = ots.length > 0 ? ` (${ots.length} OT)` : "";
    const score = {
      period,
      secondsLeft: 0,
      homePoints: homePts,
      awayPoints: awayPts,
      homeFouls,
      awayFouls,
    };
    return {
      winnerSide,
      loserSide: winnerSide === "home" ? "away" : "home",
      score,
      summary: `${homePts} - ${awayPts}${otTag}`,
      outcome: `${winner.teamName} won ${homePts}-${awayPts}${otTag}`,
    };
  }

  // Volleyball
  exactKeys(data, ["sport", "sets"]);
  const bestOf = config.bestOf as number;
  const setTarget = config.setTarget as number;
  const decider = config.decider as number;
  const margin = config.margin as number;
  const needed = Math.ceil(bestOf / 2);
  requireOk(
    Array.isArray(data.sets) &&
      data.sets.length >= needed &&
      data.sets.length <= bestOf,
    "invalid_outcome",
  );
  let homeSets = 0;
  let awaySets = 0;
  let lastHome = 0;
  let lastAway = 0;
  const setLabels: string[] = [];
  for (const [i, set] of (data.sets as unknown[]).entries()) {
    requireOk(homeSets < needed && awaySets < needed, "invalid_outcome");
    requireOk(Array.isArray(set) && set.length === 2, "invalid_outcome");
    const hp = nonNegInt(set[0]);
    const ap = nonNegInt(set[1]);
    const target = i === bestOf - 1 ? decider : setTarget;
    const high = Math.max(hp, ap);
    const low = Math.min(hp, ap);
    requireOk(high >= target && high - low >= margin, "invalid_outcome");
    if (high > target) requireOk(high - low === margin, "invalid_outcome");
    if (hp > ap) homeSets++;
    else awaySets++;
    lastHome = hp;
    lastAway = ap;
    setLabels.push(`${hp}-${ap}`);
  }
  requireOk(homeSets === needed || awaySets === needed, "unresolved_tie");
  const winnerSide: Side = homeSets === needed ? "home" : "away";
  const winner = winnerSide === "home" ? home : away;
  const score = {
    homeSets,
    awaySets,
    homePoints: lastHome,
    awayPoints: lastAway,
    servingSide: winnerSide === "home" ? 1 : 2,
  };
  return {
    winnerSide,
    loserSide: winnerSide === "home" ? "away" : "home",
    score,
    summary: `Sets ${homeSets}-${awaySets} (${setLabels.join(", ")})`,
    outcome: `${winner.teamName} won ${homeSets}-${awaySets} in sets (${setLabels.join(", ")})`,
  };
}

export function toPublicFixture(match: RecordData): RecordData {
  const resolved = (match.resolved ?? {}) as Record<
    string,
    ResolvedSide | null
  >;
  const home = resolved.home ?? null;
  const away = resolved.away ?? null;
  const homeSlot = match.home as Slot;
  const awaySlot = match.away as Slot;
  // Strictly allowlisted public fields only. No UIDs, registrationIds, teamIds or rosters.
  const sanitizeSlot = (slot: Slot): RecordData =>
    slot.kind === "team"
      ? { kind: "team", seed: slot.seed }
      : { kind: "winner", matchId: slot.matchId };
  return {
    id: match.id,
    sport: match.sport,
    tournamentId: match.tournamentId,
    bracketVersion: match.bracketVersion,
    rulesVersion: match.rulesVersion,
    projectionVersion: 1,
    schemaVersion: 2,
    visibility: "public",
    round: match.round,
    position: match.position,
    home: sanitizeSlot(homeSlot),
    away: sanitizeSlot(awaySlot),
    next: match.next ?? null,
    status: match.status,
    version: match.version,
    scheduledTime: match.scheduledTime ?? null,
    endsAt: match.endsAt ?? null,
    timeZone: match.timeZone ?? null,
    venue: match.playingArea ?? null,
    homeName: home?.teamName ?? null,
    awayName: away?.teamName ?? null,
    homeSeed: home?.seed ?? null,
    awaySeed: away?.seed ?? null,
    score: match.score ?? null,
    scoreSummary: match.scoreSummary ?? null,
    outcome: match.outcome ?? null,
    winnerSide: match.winnerSide ?? null,
    winnerName: match.winnerName ?? null,
    resultRevision: match.resultRevision ?? 0,
    ...(typeof match.eventSeq === "number" ? { eventSeq: match.eventSeq } : {}),
    ...(typeof match.periodLabel === "string"
      ? { periodLabel: match.periodLabel }
      : {}),
    ...(match.liveMeta !== undefined ? { liveMeta: match.liveMeta } : {}),
    ...(typeof match.scoringReady === "boolean"
      ? { scoringReady: match.scoringReady }
      : {}),
  };
}

export function toFixtureSummary(match: RecordData): RecordData {
  const pub = toPublicFixture(match);
  const resolved = (match.resolved ?? {}) as Record<
    string,
    ResolvedSide | null
  >;
  return {
    ...pub,
    visibility: "private",
    reviewReason:match.status==="review"?match.reviewReason??null:null,
    reviewedAt:match.reviewedAt??null,
    reviewCount:match.reviewCount??0,
    reviewHistory:match.reviewHistory??[],
    hasScorer:
      typeof match.scorerUid === "string" && match.scorerUid.length > 0,
    scorerUid: match.scorerUid ?? null,
    homeTeamId: resolved.home?.teamId ?? null,
    awayTeamId: resolved.away?.teamId ?? null,
    scheduleLocked:
      match.hasStarted === true ||
      match.startedAt != null ||
      Number(match.eventSeq ?? 0) > 0 ||
      match.status === "inProgress" ||
      match.status === "finalized" ||
      match.status === "review",
  };
}

export function computeCompetitionStatus(
  matches: RecordData[],
): CompetitionStatus {
  if (matches.length === 0) return "awaitingDraw";
  if (matches.every((m) => m.status === "finalized")) return "completed";
  if (
    matches.some(
      (m) =>
        m.status === "inProgress" ||
        m.status === "finalized" ||
        m.status === "review",
    )
  ) {
    return "inProgress";
  }
  if (
    matches.every(
      (m) => m.scheduledTime !== null && m.scheduledTime !== undefined,
    )
  ) {
    return "scheduled";
  }
  return "drawn";
}

export function assertValidGraphId(value: unknown, fixture: boolean) {
  requireOk(
    fixture ? validFixtureId(value) : validId(value),
    "invalid_id",
    400,
  );
}
