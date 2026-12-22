import { writeFileSync } from "node:fs";
import { generateDraw, type Sport } from "../src/domain/draw.ts";
import {
  computeCompetitionStatus,
  toPublicFixture,
  validateOutcome,
  type ResolvedSide,
} from "../src/domain/competition.ts";
import type { RecordData } from "../src/local/store.ts";
import { sample } from "./sample.ts";

const configs: Record<Sport, RecordData> = {
  football: { side: 5, squad: 12, halfMinutes: 15, tieBreak: "Penalties" },
  cricket: { side: 11, overs: 5, bowlerOvers: 1, tieBreak: "Super Over" },
  basketball: {
    side: 5,
    quarterMinutes: 10,
    overtimeMinutes: 5,
    foulLimit: 5,
    timeouts: 3,
  },
  volleyball: { side: 6, bestOf: 3, setTarget: 25, decider: 15, margin: 2 },
};

function outcomeFor(sport: Sport, matchIndex: number, isFinal: boolean): RecordData {
  if (sport === "football") {
    return isFinal
      ? {
          sport,
          regulationHome: 2,
          regulationAway: 2,
          extraTimeHome: 0,
          extraTimeAway: 0,
          shootoutHome: 4,
          shootoutAway: 3,
          half: 2,
          minutes: 30,
        }
      : {
          sport,
          regulationHome: 2,
          regulationAway: matchIndex % 2,
          extraTimeHome: 0,
          extraTimeAway: 0,
          shootoutHome: null,
          shootoutAway: null,
          half: 2,
          minutes: 30,
        };
  }
  if (sport === "cricket") {
    return isFinal
      ? {
          sport,
          firstInnings: { side: "home", runs: 54, wickets: 4, legalBalls: 30 },
          secondInnings: { side: "away", runs: 54, wickets: 6, legalBalls: 30 },
          superOver: {
            firstSide: "away",
            firstRuns: 10,
            firstWickets: 1,
            secondRuns: 12,
            secondWickets: 0,
          },
        }
      : {
          sport,
          firstInnings: { side: "home", runs: 42, wickets: 5, legalBalls: 30 },
          secondInnings: { side: "away", runs: 43, wickets: 3, legalBalls: 25 },
          superOver: null,
        };
  }
  if (sport === "basketball") {
    return isFinal
      ? {
          sport,
          quarters: [
            [18, 20],
            [22, 18],
            [16, 18],
            [20, 20],
          ],
          overtimes: [[10, 7]],
          homeFouls: 14,
          awayFouls: 16,
        }
      : {
          sport,
          quarters: [
            [20, 14],
            [18, 16],
            [19, 15],
            [15, 18],
          ],
          overtimes: [],
          homeFouls: 10,
          awayFouls: 12,
        };
  }
  return isFinal
    ? {
        sport,
        sets: [
          [25, 22],
          [23, 25],
          [16, 14],
        ],
      }
    : {
        sport,
        sets: [
          [25, 20],
          [25, 18],
        ],
      };
}

function serialize(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(serialize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, serialize(v)]),
    );
  }
  return value;
}

const pilots: [Sport, number][] = [
  ["football", 3],
  ["cricket", 5],
  ["basketball", 8],
  ["volleyball", 16],
];

const traces = pilots.map(([sport, count]) => {
  const tournamentId = `pilot-${sport}-${count}`;
  const baseSample = sample(sport, count);
  const draw = generateDraw({
    ...baseSample,
    tournamentId,
    entrants: baseSample.entrants.map((e) => ({ ...e, tournamentId })),
  });
  const byId = new Map<string, RecordData>();
  const teamNames = new Map<string, string>(
    draw.manifest.entrants.map((e) => [e.teamId, `Team ${e.seed}`]),
  );
  for (const m of draw.matches) {
    const resolvedSide = (slot: typeof m.home): ResolvedSide | null =>
      slot.kind === "team"
        ? {
            kind: m.round === 1 ? "team" : "bye",
            seed: slot.seed,
            teamId: slot.teamId,
            teamName: teamNames.get(slot.teamId)!,
            registrationId: `reg-${slot.seed}`,
            rosterVersion: 1,
            sourceMatchId: null,
            sourceResultRevision: null,
          }
        : null;
    byId.set(m.id, {
      ...m,
      resolved: { home: resolvedSide(m.home), away: resolvedSide(m.away) },
      scheduledTime: null,
      endsAt: null,
      playingArea: null,
      score: null,
      scoreSummary: null,
      outcome: null,
      winnerSide: null,
      winnerName: null,
      resultRevision: 0,
    });
  }
  const snapshot = () => ({
    competitionStatus: computeCompetitionStatus([...byId.values()]),
    fixtures: [...byId.values()].map((m) => serialize(toPublicFixture(m))),
  });
  const initial = snapshot();
  const baseTime = Date.UTC(2027, 0, 10, 10, 0, 0);
  // Schedule every match in sequential slots.
  for (const [i, m] of draw.matches.entries()) {
    const row = byId.get(m.id)!;
    row.scheduledTime = new Date(baseTime + i * 3600000);
    row.endsAt = new Date(baseTime + (i + 1) * 3600000);
    row.playingArea = "Court A";
    row.version = (row.version as number) + 1;
  }
  const scheduled = snapshot();
  let afterFirst: ReturnType<typeof snapshot> | null = null;
  let afterSemis: ReturnType<typeof snapshot> | null = null;
  let championName = "";
  let runnerUpName = "";
  const maxRound = Math.max(...draw.matches.map((m) => m.round));
  for (const [i, m] of draw.matches.entries()) {
    const row = byId.get(m.id)!;
    const resolved = row.resolved as Record<string, ResolvedSide>;
    const outcome = validateOutcome(
      sport,
      configs[sport],
      outcomeFor(sport, i, m.next === null),
      resolved.home,
      resolved.away,
    );
    const winner = resolved[outcome.winnerSide];
    const loser = resolved[outcome.loserSide];
    row.status = "finalized";
    row.score = outcome.score;
    row.scoreSummary = outcome.summary;
    row.outcome = outcome.outcome;
    row.winnerSide = outcome.winnerSide;
    row.winnerName = winner.teamName;
    row.resultRevision = 1;
    row.version = (row.version as number) + 1;
    if (m.next) {
      const dest = byId.get(m.next.matchId)!;
      const destResolved = dest.resolved as Record<string, ResolvedSide | null>;
      destResolved[m.next.side] = {
        ...winner,
        kind: "winner",
        sourceMatchId: m.id,
        sourceResultRevision: 1,
      };
      if (destResolved.home && destResolved.away) dest.status = "ready";
      dest.version = (dest.version as number) + 1;
    } else {
      championName = winner.teamName;
      runnerUpName = loser.teamName;
    }
    if (i === 0) afterFirst = snapshot();
    if (
      m.round === maxRound - 1 &&
      draw.matches
        .filter((x) => x.round === maxRound - 1)
        .every((x) => byId.get(x.id)!.status === "finalized")
    ) {
      afterSemis = snapshot();
    }
  }
  const completed = {
    ...snapshot(),
    championName,
    runnerUpName,
  };
  return {
    sport,
    tournamentId,
    count,
    bracketVersion: 1,
    initial,
    scheduled,
    afterFirst,
    afterSemis,
    completed,
  };
});

writeFileSync(
  new URL("./traces.json", import.meta.url),
  JSON.stringify(traces, null, 2) + "\n",
);
console.log("Wrote backend/test/traces.json for", traces.length, "pilots");
