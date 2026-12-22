import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  computeCompetitionStatus,
  intervalsOverlap,
  normalizeArea,
  roundLabel,
  toFixtureSummary,
  toPublicFixture,
  totalRounds,
  validateOutcome,
  validateScheduleChange,
  type ResolvedSide,
} from "../src/domain/competition.ts";
import { validFixtureId, validId } from "../src/domain/draw.ts";

const home: ResolvedSide = {
  kind: "team",
  seed: 1,
  teamId: "t1",
  teamName: "Lions",
  registrationId: "r1",
  rosterVersion: 1,
  sourceMatchId: null,
  sourceResultRevision: null,
};
const away: ResolvedSide = {
  kind: "team",
  seed: 2,
  teamId: "t2",
  teamName: "Tigers",
  registrationId: "r2",
  rosterVersion: 1,
  sourceMatchId: null,
  sourceResultRevision: null,
};

test("validFixtureId accepts generated fixture suffix while validId stays capped at 80", () => {
  const longEvent = "e".repeat(80);
  const fixtureId = `${longEvent}_v1_r4_m1`;
  assert.equal(validId(longEvent), true);
  assert.equal(validId(fixtureId), false);
  assert.equal(validFixtureId(fixtureId), true);
  assert.equal(validFixtureId("bad/id"), false);
});

test("roundLabel and totalRounds", () => {
  assert.equal(totalRounds(2), 2);
  assert.equal(totalRounds(7), 3);
  assert.equal(totalRounds(15), 4);
  assert.equal(roundLabel(4, 4), "Final");
  assert.equal(roundLabel(3, 4), "Semifinal");
  assert.equal(roundLabel(2, 4), "Quarterfinal");
  assert.equal(roundLabel(1, 4), "Round of 16");
});

test("area normalization and touching intervals", () => {
  assert.deepEqual(normalizeArea("  Pitch   One "), {
    area: "Pitch One",
    areaKey: "pitch one",
  });
  assert.equal(intervalsOverlap(100, 200, 200, 300), false);
  assert.equal(intervalsOverlap(100, 201, 200, 300), true);
});

test("football outcome keeps shootout separate from regulation and rejects ties", () => {
  const config = { tieBreak: "Penalties" };
  const won = validateOutcome(
    "football",
    config,
    {
      sport: "football",
      regulationHome: 2,
      regulationAway: 2,
      extraTimeHome: 0,
      extraTimeAway: 0,
      shootoutHome: 4,
      shootoutAway: 3,
      half: 2,
      minutes: 30,
    },
    home,
    away,
  );
  assert.equal(won.winnerSide, "home");
  assert.equal(won.score.homeGoals, 2);
  assert.equal(won.score.homePenalties, 4);
  assert.throws(() =>
    validateOutcome(
      "football",
      config,
      {
        sport: "football",
        regulationHome: 1,
        regulationAway: 1,
        extraTimeHome: 0,
        extraTimeAway: 0,
        shootoutHome: 3,
        shootoutAway: 3,
        half: 2,
        minutes: 30,
      },
      home,
      away,
    ),
  );
  assert.throws(() =>
    validateOutcome(
      "football",
      config,
      {
        sport: "football",
        regulationHome: 1,
        regulationAway: 1,
        extraTimeHome: 1,
        extraTimeAway: 0,
        shootoutHome: null,
        shootoutAway: null,
        half: 4,
        minutes: 40,
      },
      home,
      away,
    ),
  );
});

test("cricket outcome handles runs, wickets chase, Super Over and rejects unresolved tie", () => {
  const config = { overs: 5, side: 11 };
  const chased = validateOutcome(
    "cricket",
    config,
    {
      sport: "cricket",
      firstInnings: { side: "home", runs: 40, wickets: 5, legalBalls: 30 },
      secondInnings: { side: "away", runs: 44, wickets: 2, legalBalls: 24 },
      superOver: null,
    },
    home,
    away,
  );
  assert.equal(chased.winnerSide, "away");
  assert.match(chased.outcome, /8 wickets/);
  const superOver = validateOutcome(
    "cricket",
    config,
    {
      sport: "cricket",
      firstInnings: { side: "home", runs: 40, wickets: 10, legalBalls: 28 },
      secondInnings: { side: "away", runs: 40, wickets: 6, legalBalls: 30 },
      superOver: {
        firstSide: "away",
        firstRuns: 9,
        firstWickets: 1,
        secondRuns: 10,
        secondWickets: 0,
      },
    },
    home,
    away,
  );
  assert.equal(superOver.winnerSide, "home");
  assert.match(superOver.outcome, /Super Over/);
  assert.throws(() =>
    validateOutcome(
      "cricket",
      config,
      {
        sport: "cricket",
        firstInnings: { side: "home", runs: 40, wickets: 5, legalBalls: 30 },
        secondInnings: { side: "away", runs: 40, wickets: 5, legalBalls: 30 },
        superOver: null,
      },
      home,
      away,
    ),
  );
  assert.throws(() =>
    validateOutcome(
      "cricket",
      config,
      {
        sport: "cricket",
        firstInnings: { side: "home", runs: 40, wickets: 5, legalBalls: 31 },
        secondInnings: { side: "away", runs: 41, wickets: 2, legalBalls: 20 },
        superOver: null,
      },
      home,
      away,
    ),
  );
});

test("basketball outcome validates quarters, overtime and rejects tied finish or redundant OT", () => {
  const ot = validateOutcome(
    "basketball",
    {},
    {
      sport: "basketball",
      quarters: [
        [20, 20],
        [20, 20],
        [20, 20],
        [20, 20],
      ],
      overtimes: [[8, 12]],
      homeFouls: 15,
      awayFouls: 14,
    },
    home,
    away,
  );
  assert.equal(ot.winnerSide, "away");
  assert.equal(ot.score.period, 5);
  assert.throws(() =>
    validateOutcome(
      "basketball",
      {},
      {
        sport: "basketball",
        quarters: [
          [20, 20],
          [20, 20],
          [20, 20],
          [20, 20],
        ],
        overtimes: [],
        homeFouls: 10,
        awayFouls: 10,
      },
      home,
      away,
    ),
  );
  assert.throws(() =>
    validateOutcome(
      "basketball",
      {},
      {
        sport: "basketball",
        quarters: [
          [25, 20],
          [20, 20],
          [20, 20],
          [20, 20],
        ],
        overtimes: [[5, 0]],
        homeFouls: 10,
        awayFouls: 10,
      },
      home,
      away,
    ),
  );
});

test("volleyball outcome validates target, two-point margin, deciding set and stops at clinch", () => {
  const config = { bestOf: 3, setTarget: 25, decider: 15, margin: 2 };
  const won = validateOutcome(
    "volleyball",
    config,
    {
      sport: "volleyball",
      sets: [
        [26, 24],
        [22, 25],
        [15, 13],
      ],
    },
    home,
    away,
  );
  assert.equal(won.winnerSide, "home");
  assert.match(won.outcome, /2-1/);
  // Cannot play past clinch.
  assert.throws(() =>
    validateOutcome(
      "volleyball",
      config,
      {
        sport: "volleyball",
        sets: [
          [25, 20],
          [25, 20],
          [15, 10],
        ],
      },
      home,
      away,
    ),
  );
  // 25-24 violates 2-point margin.
  assert.throws(() =>
    validateOutcome(
      "volleyball",
      config,
      {
        sport: "volleyball",
        sets: [
          [25, 24],
          [25, 20],
        ],
      },
      home,
      away,
    ),
  );
});

test("public fixture strips private IDs and organizer summary keeps only expected metadata", () => {
  const canonical = {
    id: "cup_v1_r1_m1",
    sport: "football",
    tournamentId: "cup",
    bracketVersion: 1,
    rulesVersion: 1,
    round: 1,
    position: 1,
    home: { kind: "team", seed: 1, teamId: "secret-team-1" },
    away: { kind: "team", seed: 2, teamId: "secret-team-2" },
    next: null,
    status: "ready",
    version: 1,
    organizerUid: "secret-org",
    scorerUid: "secret-scorer",
    resolved: { home, away },
    scheduledTime: null,
    endsAt: null,
    playingArea: null,
  };
  const pub = toPublicFixture(canonical);
  const raw = JSON.stringify(pub);
  assert.equal(raw.includes("secret-team"), false);
  assert.equal(raw.includes("secret-org"), false);
  assert.equal(raw.includes("secret-scorer"), false);
  assert.equal(raw.includes("registrationId"), false);
  assert.equal(pub.homeName, "Lions");
  const summary = toFixtureSummary(canonical);
  assert.equal(summary.hasScorer, true);
  assert.equal(summary.homeTeamId, "t1");
});

test("schedule checks detect area collision, team overlap and dependency order", () => {
  const base = Date.UTC(2027, 0, 10, 10, 0, 0);
  const semi = {
    id: "m1",
    round: 1,
    home: { kind: "team", seed: 1, teamId: "t1" },
    away: { kind: "team", seed: 2, teamId: "t2" },
    next: { matchId: "final", side: "home" },
    resolved: { home, away },
    scheduledTime: new Date(base),
    endsAt: new Date(base + 3600000),
  };
  const final = {
    id: "final",
    round: 2,
    home: { kind: "winner", matchId: "m1" },
    away: { kind: "team", seed: 3, teamId: "t3" },
    next: null,
    resolved: { home: null, away: null },
    scheduledTime: null,
    endsAt: null,
  };
  const map = new Map<string, Record<string, unknown>>([
    ["m1", semi],
    ["final", final],
  ]);
  const existing = [
    {
      matchId: "m1",
      startsAt: base,
      endsAt: base + 3600000,
      area: "Pitch 1",
      areaKey: "pitch 1",
    },
  ];
  // Touching final slot after semi succeeds.
  assert.doesNotThrow(() =>
    validateScheduleChange({
      match: final,
      matchId: "final",
      startsAt: base + 3600000,
      endsAt: base + 7200000,
      area: "Pitch 1",
      areaKey: "pitch 1",
      eventStartsAt: base,
      matchesById: map,
      existingIntervals: existing,
    }),
  );
  // Overlapping same area fails.
  assert.throws(() =>
    validateScheduleChange({
      match: final,
      matchId: "final",
      startsAt: base + 1800000,
      endsAt: base + 5400000,
      area: "  pitch 1 ",
      areaKey: "pitch 1",
      eventStartsAt: base,
      matchesById: map,
      existingIntervals: existing,
    }),
  );
  // Different area but before predecessor finishes fails dependency check.
  assert.throws(() =>
    validateScheduleChange({
      match: final,
      matchId: "final",
      startsAt: base + 1800000,
      endsAt: base + 5400000,
      area: "Pitch 2",
      areaKey: "pitch 2",
      eventStartsAt: base,
      matchesById: map,
      existingIntervals: existing,
    }),
  );
});

test("shared traces decode consistently across all four pilots", () => {
  const traces = JSON.parse(
    readFileSync(new URL("./traces.json", import.meta.url), "utf8"),
  );
  assert.equal(traces.length, 4);
  const expectedCounts = [3, 5, 8, 16];
  for (const [i, trace] of traces.entries()) {
    assert.equal(trace.count, expectedCounts[i]);
    assert.equal(trace.initial.competitionStatus, "drawn");
    assert.equal(trace.initial.fixtures.length, expectedCounts[i] - 1);
    assert.equal(trace.scheduled.competitionStatus, "scheduled");
    assert.equal(trace.completed.competitionStatus, "completed");
    assert.ok(trace.completed.championName);
    assert.ok(trace.completed.runnerUpName);
    assert.equal(
      computeCompetitionStatus(trace.completed.fixtures),
      "completed",
    );
  }
});
