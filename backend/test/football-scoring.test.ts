import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyFootballAction,
  footballProjection,
  footballStats,
  initFootballState,
  reduceFootballEvents,
  validateFootballTerminal,
} from "../src/domain/scoring/football.ts";
import type { FrozenLineup, ScoringEvent } from "../src/domain/scoring/shared.ts";

const config = {
  side: 5,
  squad: 12,
  halfMinutes: 15,
  tieBreak: "Extra time then penalties",
};

const makeLineup = (name: string, prefix: string): FrozenLineup => ({
  teamName: name,
  players: Array.from({ length: 6 }, (_, i) => ({
    playerId: `${prefix}${i + 1}`,
    displayName: `${name} P${i + 1}`,
    jerseyNumber: i + 1,
    role: i === 0 ? "Goalkeeper" : "Forward",
  })),
  starters: Array.from({ length: 5 }, (_, i) => `${prefix}${i + 1}`),
  bench: [`${prefix}6`],
});

const home = makeLineup("Rovers", "h");
const away = makeLineup("United", "a");

const event = (seq: number, action: Record<string, unknown>): ScoringEvent => ({
  seq,
  kind: "action",
  targetSeq: null,
  action,
  actorUid: "scorer1",
  reason: null,
  requestKey: `k-${seq}`,
  sport: "football",
  matchId: "m1",
  tournamentId: "t1",
  createdAt: new Date(Date.UTC(2027, 0, 1, 10, seq)),
  schemaVersion: 2,
});

const voidEv = (seq: number, targetSeq: number): ScoringEvent => ({
  seq,
  kind: "void",
  targetSeq,
  action: null,
  actorUid: "scorer1",
  reason: "Correction",
  requestKey: `v-${seq}`,
  sport: "football",
  matchId: "m1",
  tournamentId: "t1",
  createdAt: new Date(Date.UTC(2027, 0, 1, 10, seq)),
  schemaVersion: 2,
});

test("own goal credits opposing side and forbids assist", () => {
  const s0 = initFootballState(home, away);
  const { next, teamSide } = applyFootballAction({
    state: s0,
    config,
    homeLineup: home,
    awayLineup: away,
    action: {
      kind: "goal",
      side: "home",
      minute: 10,
      stoppageMinute: 0,
      scorerPlayerId: "h2",
      assistPlayerId: null,
      ownGoal: true,
    },
  });
  assert.equal(teamSide, "away");
  assert.equal(next.regulationHome, 0);
  assert.equal(next.regulationAway, 1);
  assert.equal(next.home.goals.h2 ?? 0, 0);
  assert.throws(() =>
    applyFootballAction({
      state: s0,
      config,
      homeLineup: home,
      awayLineup: away,
      action: {
        kind: "goal",
        side: "home",
        minute: 10,
        stoppageMinute: 0,
        scorerPlayerId: "h2",
        assistPlayerId: "h3",
        ownGoal: true,
      },
    }),
  );
});

test("second yellow becomes red and blocks further play and sub returns", () => {
  let state = initFootballState(home, away);
  state = applyFootballAction({
    state,
    config,
    homeLineup: home,
    awayLineup: away,
    action: {
      kind: "card",
      side: "home",
      minute: 12,
      stoppageMinute: 0,
      playerId: "h2",
      card: "yellow",
    },
  }).next;
  state = applyFootballAction({
    state,
    config,
    homeLineup: home,
    awayLineup: away,
    action: {
      kind: "card",
      side: "home",
      minute: 20,
      stoppageMinute: 0,
      playerId: "h2",
      card: "yellow",
    },
  }).next;
  assert.equal(state.home.redCards.h2, 1);
  assert.ok(state.home.sentOff.includes("h2"));
  assert.ok(!state.home.onPitch.includes("h2"));
  assert.throws(() =>
    applyFootballAction({
      state,
      config,
      homeLineup: home,
      awayLineup: away,
      action: {
        kind: "goal",
        side: "home",
        minute: 22,
        stoppageMinute: 0,
        scorerPlayerId: "h2",
        assistPlayerId: null,
        ownGoal: false,
      },
    }),
  );
  // Valid substitution: h3 off, h6 on; h3 cannot come back on.
  state = applyFootballAction({
    state,
    config,
    homeLineup: home,
    awayLineup: away,
    action: {
      kind: "substitution",
      side: "home",
      minute: 25,
      stoppageMinute: 0,
      outPlayerId: "h3",
      inPlayerId: "h6",
    },
  }).next;
  assert.ok(state.home.onPitch.includes("h6"));
  assert.throws(() =>
    applyFootballAction({
      state,
      config,
      homeLineup: home,
      awayLineup: away,
      action: {
        kind: "substitution",
        side: "home",
        minute: 30,
        stoppageMinute: 0,
        outPlayerId: "h6",
        inPlayerId: "h3",
      },
    }),
  );
});

test("regulation draw -> extra time -> sudden death shootout keeps goals separate", () => {
  const evs: ScoringEvent[] = [
    event(1, {
      kind: "goal",
      side: "home",
      minute: 10,
      stoppageMinute: 0,
      scorerPlayerId: "h2",
      assistPlayerId: "h3",
      ownGoal: false,
    }),
    event(2, { kind: "period", transition: "endFirstHalf" }),
    event(3, { kind: "period", transition: "startSecondHalf" }),
    event(4, {
      kind: "goal",
      side: "away",
      minute: 28,
      stoppageMinute: 2,
      scorerPlayerId: "a2",
      assistPlayerId: null,
      ownGoal: false,
    }),
    event(5, { kind: "period", transition: "endRegulation" }),
    event(6, { kind: "period", transition: "startExtraFirst" }),
    event(7, { kind: "period", transition: "endExtraFirst" }),
    event(8, { kind: "period", transition: "startExtraSecond" }),
    event(9, { kind: "period", transition: "endExtraTime" }),
    event(10, { kind: "period", transition: "startShootout" }),
  ];
  // 5-5 shootout tied after 10 kicks -> sudden death!
  let seq = 11;
  for (let round = 0; round < 5; round++) {
    evs.push(event(seq++, { kind: "penalty", side: "home", playerId: `h${round + 1}`, scored: true }));
    evs.push(event(seq++, { kind: "penalty", side: "away", playerId: `a${round + 1}`, scored: true }));
  }
  const mid = reduceFootballEvents({ config, homeLineup: home, awayLineup: away, events: evs });
  assert.equal(mid.state.phase, "shootout");
  assert.throws(() => validateFootballTerminal(mid.state));
  // Sudden death round 6: home scores, away misses -> clinched!
  evs.push(event(seq++, { kind: "penalty", side: "home", playerId: "h1", scored: true }));
  evs.push(event(seq++, { kind: "penalty", side: "away", playerId: "a1", scored: false }));
  const done = reduceFootballEvents({ config, homeLineup: home, awayLineup: away, events: evs });
  assert.equal(done.state.phase, "readyToFinalize");
  const terminal = validateFootballTerminal(done.state);
  assert.equal(terminal.winnerSide, "home");
  assert.equal(terminal.score.homeGoals, 1);
  assert.equal(terminal.score.awayGoals, 1);
  assert.equal(terminal.score.homePenalties, 6);
  assert.equal(terminal.score.awayPenalties, 5);
  assert.match(terminal.outcome, /1-1 \(6-5 on penalties\)/);
  // Voiding the extra goal would not exist here; test stats contain scorer + assist.
  const stats = footballStats({
    state: done.state,
    homeLineup: home,
    awayLineup: away,
    tournamentId: "t1",
    bracketVersion: 1,
  });
  assert.equal(stats.find((s) => s.entryId === "home_2")?.totals.goals, 1);
  assert.equal(stats.find((s) => s.entryId === "home_3")?.totals.assists, 1);
  assert.equal(footballProjection(done.state).readyToFinalize, true);
  // Extra kick after clinch must be rejected.
  assert.throws(() =>
    applyFootballAction({
      state: done.state,
      config,
      homeLineup: home,
      awayLineup: away,
      action: { kind: "penalty", side: "home", playerId: "h2", scored: true },
    }),
  );
});

test("void replay returns exact previous score and rejects invalid corrections", () => {
  const base = [
    event(1, {
      kind: "goal",
      side: "home",
      minute: 5,
      stoppageMinute: 0,
      scorerPlayerId: "h2",
      assistPlayerId: null,
      ownGoal: false,
    }),
  ];
  const afterGoal = reduceFootballEvents({ config, homeLineup: home, awayLineup: away, events: base });
  assert.equal(afterGoal.state.regulationHome, 1);
  const afterVoid = reduceFootballEvents({
    config,
    homeLineup: home,
    awayLineup: away,
    events: [...base, voidEv(2, 1)],
  });
  assert.equal(afterVoid.state.regulationHome, 0);
  // Voiding a period transition that later events depend on must fail.
  assert.throws(() =>
    reduceFootballEvents({
      config,
      homeLineup: home,
      awayLineup: away,
      events: [
        event(1, { kind: "period", transition: "endFirstHalf" }),
        event(2, { kind: "period", transition: "startSecondHalf" }),
        voidEv(3, 1),
      ],
    }),
  );
});
