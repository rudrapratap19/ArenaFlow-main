import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyBasketballAction,
  basketballProjection,
  basketballStats,
  initBasketballState,
  reduceBasketballEvents,
  validateBasketballTerminal,
} from "../src/domain/scoring/basketball.ts";
import type { FrozenLineup, ScoringEvent } from "../src/domain/scoring/shared.ts";

const cfg10 = { side: 5, quarterMinutes: 10, overtimeMinutes: 5, foulLimit: 5, timeouts: 3 };
const cfg12 = { side: 5, quarterMinutes: 12, overtimeMinutes: 5, foulLimit: 6, timeouts: 5 };

const makeLineup = (name: string, prefix: string): FrozenLineup => ({
  teamName: name,
  players: Array.from({ length: 7 }, (_, i) => ({
    playerId: `${prefix}${i + 1}`,
    displayName: `${name} P${i + 1}`,
    jerseyNumber: i + 1,
    role: i < 2 ? "Guard" : i < 5 ? "Forward" : "Center",
  })),
  starters: Array.from({ length: 5 }, (_, i) => `${prefix}${i + 1}`),
  bench: [`${prefix}6`, `${prefix}7`],
});

const home = makeLineup("Falcons", "h");
const away = makeLineup("Hawks", "a");

const ev = (seq: number, action: Record<string, unknown>): ScoringEvent => ({
  seq,
  kind: "action",
  targetSeq: null,
  action,
  actorUid: "s1",
  reason: null,
  requestKey: `k-${seq}`,
  sport: "basketball",
  matchId: "m1",
  tournamentId: "t1",
  createdAt: new Date(Date.UTC(2027, 0, 1, 10, Math.min(seq, 59))),
  schemaVersion: 2,
});

const voidEv = (seq: number, targetSeq: number): ScoringEvent => ({
  seq,
  kind: "void",
  targetSeq,
  action: null,
  actorUid: "s1",
  reason: "Mistake",
  requestKey: `v-${seq}`,
  sport: "basketball",
  matchId: "m1",
  tournamentId: "t1",
  createdAt: new Date(Date.UTC(2027, 0, 1, 10, 59)),
  schemaVersion: 2,
});

test("shots (+1/+2/+3), no assist on FT, no self-assist, rebound and stats", () => {
  let s = initBasketballState({ config: cfg10, home, away });
  // +2 with assist
  s = applyBasketballAction({
    state: s,
    config: cfg10,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "shot", side: "home", playerId: "h1", points: 2, secondsLeft: 540, assistPlayerId: "h2" },
  }).next;
  // +3 unassisted
  s = applyBasketballAction({
    state: s,
    config: cfg10,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "shot", side: "away", playerId: "a1", points: 3, secondsLeft: 520, assistPlayerId: null },
  }).next;
  // +1 FT unassisted
  s = applyBasketballAction({
    state: s,
    config: cfg10,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "shot", side: "home", playerId: "h1", points: 1, secondsLeft: 500, assistPlayerId: null },
  }).next;
  // Reject assist on FT
  assert.throws(() =>
    applyBasketballAction({
      state: s,
      config: cfg10,
      homeLineup: home,
      awayLineup: away,
      action: { kind: "shot", side: "home", playerId: "h1", points: 1, secondsLeft: 490, assistPlayerId: "h2" },
    }),
  );
  // Reject self-assist
  assert.throws(() =>
    applyBasketballAction({
      state: s,
      config: cfg10,
      homeLineup: home,
      awayLineup: away,
      action: { kind: "shot", side: "home", playerId: "h1", points: 2, secondsLeft: 490, assistPlayerId: "h1" },
    }),
  );
  // Reject clock > period max (600s for 10-min quarter)
  assert.throws(() =>
    applyBasketballAction({
      state: s,
      config: cfg10,
      homeLineup: home,
      awayLineup: away,
      action: { kind: "rebound", side: "home", playerId: "h3", secondsLeft: 601 },
    }),
  );
  // Rebound
  s = applyBasketballAction({
    state: s,
    config: cfg10,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "rebound", side: "home", playerId: "h3", secondsLeft: 480 },
  }).next;
  assert.equal(s.homePoints, 3);
  assert.equal(s.awayPoints, 3);
  assert.deepEqual(s.quarters, [{ home: 3, away: 3 }]);
  const stats = basketballStats({ state: s, homeLineup: home, awayLineup: away, tournamentId: "t1", bracketVersion: 1 });
  const h1 = stats.find((r) => r.entryId === "home_1");
  const h2 = stats.find((r) => r.entryId === "home_2");
  const h3 = stats.find((r) => r.entryId === "home_3");
  assert.deepEqual(h1?.totals, { points: 3, rebounds: 0, assists: 0, fouls: 0 });
  assert.deepEqual(h2?.totals, { points: 0, rebounds: 0, assists: 1, fouls: 0 });
  assert.deepEqual(h3?.totals, { points: 0, rebounds: 1, assists: 0, fouls: 0 });
});

test("foul-out at foulLimit blocks play and re-entry while allowing sub-out; periodFouls reset", () => {
  let s = initBasketballState({ config: cfg10, home, away });
  for (let i = 0; i < 5; i++) {
    s = applyBasketballAction({
      state: s,
      config: cfg10,
      homeLineup: home,
      awayLineup: away,
      action: { kind: "foul", side: "home", playerId: "h1", secondsLeft: 500 - i * 10 },
    }).next;
  }
  assert.ok(s.home.fouledOut.includes("h1"));
  assert.equal(s.home.periodFouls, 5);
  assert.equal(s.home.totalFouls, 5);
  // Fouled-out player cannot shoot, rebound, assist, or commit another foul.
  assert.throws(() =>
    applyBasketballAction({
      state: s,
      config: cfg10,
      homeLineup: home,
      awayLineup: away,
      action: { kind: "shot", side: "home", playerId: "h1", points: 2, secondsLeft: 440, assistPlayerId: null },
    }),
  );
  assert.throws(() =>
    applyBasketballAction({
      state: s,
      config: cfg10,
      homeLineup: home,
      awayLineup: away,
      action: { kind: "foul", side: "home", playerId: "h1", secondsLeft: 440 },
    }),
  );
  assert.throws(() =>
    applyBasketballAction({
      state: s,
      config: cfg10,
      homeLineup: home,
      awayLineup: away,
      action: { kind: "shot", side: "home", playerId: "h2", points: 2, secondsLeft: 440, assistPlayerId: "h1" },
    }),
  );
  // Can sub fouled-out player OUT, cannot sub them back IN.
  s = applyBasketballAction({
    state: s,
    config: cfg10,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "substitution", side: "home", outPlayerId: "h1", inPlayerId: "h6", secondsLeft: 440 },
  }).next;
  assert.ok(s.home.onCourt.includes("h6"));
  assert.throws(() =>
    applyBasketballAction({
      state: s,
      config: cfg10,
      homeLineup: home,
      awayLineup: away,
      action: { kind: "substitution", side: "home", outPlayerId: "h6", inPlayerId: "h1", secondsLeft: 430 },
    }),
  );
  // Advance to Q2 -> periodFouls resets, totalFouls stays 5.
  s = applyBasketballAction({
    state: s,
    config: cfg10,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "period", transition: "endPeriod" },
  }).next;
  s = applyBasketballAction({
    state: s,
    config: cfg10,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "period", transition: "startNextPeriod" },
  }).next;
  assert.equal(s.home.periodFouls, 0);
  assert.equal(s.home.totalFouls, 5);
  assert.equal(s.period, 2);
  assert.equal(s.secondsLeft, 600);
});

test("timeout cap, tied Q4 -> OT1 -> OT2 clinch, exact 6-key score, no nested arrays", () => {
  const events: ScoringEvent[] = [];
  let seq = 1;
  // Max timeouts = 5 with cfg12 (quarterMinutes 12 = 720s max).
  for (let i = 0; i < 5; i++) {
    events.push(ev(seq++, { kind: "timeout", side: "home", secondsLeft: 700 - i }));
  }
  const midTo = reduceBasketballEvents({ config: cfg12, homeLineup: home, awayLineup: away, events });
  assert.throws(() =>
    applyBasketballAction({
      state: midTo.state,
      config: cfg12,
      homeLineup: home,
      awayLineup: away,
      action: { kind: "timeout", side: "home", secondsLeft: 650 },
    }),
  );
  // Play Q1..Q4 ending tied 6-6.
  events.push(ev(seq++, { kind: "shot", side: "home", playerId: "h1", points: 3, secondsLeft: 500, assistPlayerId: null }));
  events.push(ev(seq++, { kind: "shot", side: "away", playerId: "a1", points: 3, secondsLeft: 480, assistPlayerId: null }));
  events.push(ev(seq++, { kind: "period", transition: "endPeriod" })); // End Q1
  events.push(ev(seq++, { kind: "period", transition: "startNextPeriod" })); // Q2
  events.push(ev(seq++, { kind: "period", transition: "endPeriod" })); // Halftime
  events.push(ev(seq++, { kind: "period", transition: "startNextPeriod" })); // Q3
  events.push(ev(seq++, { kind: "period", transition: "endPeriod" })); // End Q3
  events.push(ev(seq++, { kind: "period", transition: "startNextPeriod" })); // Q4
  events.push(ev(seq++, { kind: "shot", side: "home", playerId: "h2", points: 3, secondsLeft: 10, assistPlayerId: null }));
  events.push(ev(seq++, { kind: "shot", side: "away", playerId: "a2", points: 3, secondsLeft: 2, assistPlayerId: null }));
  events.push(ev(seq++, { kind: "period", transition: "endPeriod" })); // End Q4 tied -> awaitingOvertime

  let r = reduceBasketballEvents({ config: cfg12, homeLineup: home, awayLineup: away, events });
  assert.equal(r.state.phase, "awaitingOvertime");
  assert.throws(() => validateBasketballTerminal(r.state));

  // OT1 ends tied 8-8 -> awaitingOvertime again.
  events.push(ev(seq++, { kind: "period", transition: "startNextPeriod" }));
  events.push(ev(seq++, { kind: "shot", side: "home", playerId: "h1", points: 2, secondsLeft: 100, assistPlayerId: null }));
  events.push(ev(seq++, { kind: "shot", side: "away", playerId: "a1", points: 2, secondsLeft: 50, assistPlayerId: null }));
  events.push(ev(seq++, { kind: "period", transition: "endPeriod" }));
  r = reduceBasketballEvents({ config: cfg12, homeLineup: home, awayLineup: away, events });
  assert.equal(r.state.phase, "awaitingOvertime");
  assert.equal(r.state.overtimes.length, 1);

  // OT2: home wins 11-8.
  events.push(ev(seq++, { kind: "period", transition: "startNextPeriod" }));
  const winningShotSeq = seq++;
  events.push(ev(winningShotSeq, { kind: "shot", side: "home", playerId: "h1", points: 3, secondsLeft: 20, assistPlayerId: "h2" }));
  events.push(ev(seq++, { kind: "period", transition: "endPeriod" }));
  r = reduceBasketballEvents({ config: cfg12, homeLineup: home, awayLineup: away, events });
  assert.equal(r.state.phase, "readyToFinalize");

  const terminal = validateBasketballTerminal(r.state);
  assert.equal(terminal.winnerSide, "home");
  assert.equal(terminal.outcome, "Falcons won 11-8 (2 OT)");

  // Exact 6-key BasketballScore contract + no nested arrays in liveMeta + no playerId leak.
  const proj = basketballProjection(r.state);
  assert.deepEqual(
    Object.keys(proj.score).sort(),
    ["awayFouls", "awayPoints", "homeFouls", "homePoints", "period", "secondsLeft"],
  );
  assert.equal(proj.score.period, 6);
  assert.equal(proj.score.secondsLeft, 0);
  const metaJson = JSON.stringify(proj.liveMeta);
  assert.equal(metaJson.includes("playerId"), false);
  assert.equal(Array.isArray((proj.liveMeta?.quarters as unknown[])[0]), false);
  assert.equal(Array.isArray((proj.liveMeta?.overtimes as unknown[])[0]), false);

  // Voiding the winning shot re-opens OT2/awaitingOvertime (tied 8-8)!
  const undone = reduceBasketballEvents({
    config: cfg12,
    homeLineup: home,
    awayLineup: away,
    events: [...events, voidEv(seq++, winningShotSeq)],
  });
  assert.equal(undone.state.phase, "awaitingOvertime");
  assert.equal(undone.state.homePoints, 8);
  assert.equal(undone.state.awayPoints, 8);
});

test("voiding period transition with events inside next period fails cleanly", () => {
  const events: ScoringEvent[] = [
    ev(1, { kind: "period", transition: "endPeriod" }),
    ev(2, { kind: "period", transition: "startNextPeriod" }),
    ev(3, { kind: "shot", side: "home", playerId: "h1", points: 2, secondsLeft: 500, assistPlayerId: null }),
    voidEv(4, 2),
  ];
  assert.throws(() =>
    reduceBasketballEvents({ config: cfg10, homeLineup: home, awayLineup: away, events }),
  );
});
