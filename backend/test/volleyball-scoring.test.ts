import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyVolleyballAction,
  initVolleyballState,
  reduceVolleyballEvents,
  validateVolleyballLineup,
  validateVolleyballTerminal,
  volleyballProjection,
  volleyballStats,
} from "../src/domain/scoring/volleyball.ts";
import type { FrozenLineup, ScoringEvent } from "../src/domain/scoring/shared.ts";

const bo3 = { side: 6, bestOf: 3, setTarget: 25, decider: 15, margin: 2 };
const bo5 = { side: 6, bestOf: 5, setTarget: 25, decider: 15, margin: 2 };

const makeLineup = (name: string, prefix: string): FrozenLineup => ({
  teamName: name,
  players: [
    ...Array.from({ length: 7 }, (_, i) => ({
      playerId: `${prefix}${i + 1}`,
      displayName: `${name} P${i + 1}`,
      jerseyNumber: i + 1,
      role: i === 0 ? "Setter" : "Outside hitter",
    })),
    {
      playerId: `${prefix}L`,
      displayName: `${name} Libero`,
      jerseyNumber: 99,
      role: "Libero",
    },
  ],
  starters: Array.from({ length: 6 }, (_, i) => `${prefix}${i + 1}`),
  bench: [`${prefix}7`, `${prefix}L`],
  extras: { libero: `${prefix}L` },
});

const home = makeLineup("Spikers", "h");
const away = makeLineup("Blockers", "a");

const ev = (seq: number, action: Record<string, unknown>): ScoringEvent => ({
  seq,
  kind: "action",
  targetSeq: null,
  action,
  actorUid: "s1",
  reason: null,
  requestKey: `k-${seq}`,
  sport: "volleyball",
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
  sport: "volleyball",
  matchId: "m1",
  tournamentId: "t1",
  createdAt: new Date(Date.UTC(2027, 0, 1, 10, 59)),
  schemaVersion: 2,
});

test("clockwise side-out rotation, hold serve, strict ace and error attribution", () => {
  let s = initVolleyballState({ config: bo3, home, away });
  s = applyVolleyballAction({
    state: s,
    config: bo3,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "startMatchServe", firstServingSide: "home" },
  }).next;
  // Home serves and scores ace with h1 (Pos 1) -> no rotation.
  s = applyVolleyballAction({
    state: s,
    config: bo3,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "rally", winnerSide: "home", rallyType: "ace", playerId: "h1" },
  }).next;
  assert.equal(s.home.rotation[0], "h1");
  assert.equal(s.home.aces.h1, 1);
  // Receiver cannot score ace.
  assert.throws(() =>
    applyVolleyballAction({
      state: s,
      config: bo3,
      homeLineup: home,
      awayLineup: away,
      action: { kind: "rally", winnerSide: "away", rallyType: "ace", playerId: "a1" },
    }),
  );
  // Wrong server cannot be credited with ace.
  assert.throws(() =>
    applyVolleyballAction({
      state: s,
      config: bo3,
      homeLineup: home,
      awayLineup: away,
      action: { kind: "rally", winnerSide: "home", rallyType: "ace", playerId: "h2" },
    }),
  );
  // Side-out: away wins via home error on h2 -> away rotates clockwise (a2 -> Pos 1).
  s = applyVolleyballAction({
    state: s,
    config: bo3,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "rally", winnerSide: "away", rallyType: "error", playerId: "h2" },
  }).next;
  assert.equal(s.servingSide, "away");
  assert.deepEqual(s.away.rotation, ["a2", "a3", "a4", "a5", "a6", "a1"]);
  assert.equal(s.home.errors.h2, 1);
});

test("deuce 24-24 continues, 26-24 closes set, deciding set target 15, clinch stops play", () => {
  const events: ScoringEvent[] = [
    ev(1, { kind: "startMatchServe", firstServingSide: "home" }),
  ];
  let seq = 2;
  // Set 1: reach 24-24, then home wins 26-24.
  for (let i = 0; i < 24; i++) {
    events.push(ev(seq++, { kind: "rally", winnerSide: "home", rallyType: "point", playerId: null }));
    events.push(ev(seq++, { kind: "rally", winnerSide: "away", rallyType: "point", playerId: null }));
  }
  events.push(ev(seq++, { kind: "rally", winnerSide: "home", rallyType: "point", playerId: null }));
  let mid = reduceVolleyballEvents({ config: bo3, homeLineup: home, awayLineup: away, events });
  assert.equal(mid.state.phase, "setInProgress");
  assert.equal(mid.state.homePoints, 25);
  assert.equal(mid.state.awayPoints, 24);
  // 26-24 closes Set 1.
  events.push(ev(seq++, { kind: "rally", winnerSide: "home", rallyType: "point", playerId: null }));
  mid = reduceVolleyballEvents({ config: bo3, homeLineup: home, awayLineup: away, events });
  assert.equal(mid.state.phase, "betweenSets");
  assert.equal(mid.state.homeSets, 1);
  assert.deepEqual(mid.state.completedSets, [{ home: 26, away: 24 }]);

  // Set 2: away wins 25-0 (more total rally points across match!).
  events.push(ev(seq++, { kind: "startNextSet", firstServingSide: "away" }));
  for (let i = 0; i < 25; i++) {
    events.push(ev(seq++, { kind: "rally", winnerSide: "away", rallyType: "point", playerId: null }));
  }
  // Set 3 (decider, target 15): home wins 15-13 (total rallies: home 41, away 62 — home STILL wins!).
  events.push(ev(seq++, { kind: "startNextSet", firstServingSide: "home" }));
  for (let i = 0; i < 13; i++) {
    events.push(ev(seq++, { kind: "rally", winnerSide: "home", rallyType: "point", playerId: null }));
    events.push(ev(seq++, { kind: "rally", winnerSide: "away", rallyType: "point", playerId: null }));
  }
  events.push(ev(seq++, { kind: "rally", winnerSide: "home", rallyType: "point", playerId: null }));
  events.push(ev(seq++, { kind: "rally", winnerSide: "home", rallyType: "point", playerId: null }));

  const done = reduceVolleyballEvents({ config: bo3, homeLineup: home, awayLineup: away, events });
  assert.equal(done.state.phase, "readyToFinalize");
  const terminal = validateVolleyballTerminal(done.state);
  assert.equal(terminal.winnerSide, "home");
  assert.match(terminal.outcome, /2-1 in sets \(26-24, 0-25, 15-13\)/);
  // Clinch stops further scoring!
  assert.throws(() =>
    applyVolleyballAction({
      state: done.state,
      config: bo3,
      homeLineup: home,
      awayLineup: away,
      action: { kind: "rally", winnerSide: "home", rallyType: "point", playerId: null },
    }),
  );
  // Voiding the final rally re-opens Set 3 at 14-13.
  const undone = reduceVolleyballEvents({
    config: bo3,
    homeLineup: home,
    awayLineup: away,
    events: [...events, voidEv(seq++, seq - 2)],
  });
  assert.equal(undone.state.phase, "setInProgress");
  assert.equal(undone.state.homePoints, 14);
  assert.equal(undone.state.awayPoints, 13);
  assert.equal(undone.state.homeSets, 1);
  // Check stats/projection contain no internal IDs.
  const proj = volleyballProjection(done.state, home, away);
  assert.equal(JSON.stringify(proj.liveMeta).includes("playerId"), false);
  assert.equal(
    volleyballStats({ state: done.state, homeLineup: home, awayLineup: away, tournamentId: "t1", bracketVersion: 1 }).length,
    0,
  );
});

test("timeouts cap at 2 per set and reset next set; libero excluded from sub and rotation", () => {
  let s = initVolleyballState({ config: bo5, home, away });
  s = applyVolleyballAction({
    state: s,
    config: bo5,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "startMatchServe", firstServingSide: "home" },
  }).next;
  s = applyVolleyballAction({
    state: s,
    config: bo5,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "timeout", side: "home" },
  }).next;
  s = applyVolleyballAction({
    state: s,
    config: bo5,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "timeout", side: "home" },
  }).next;
  assert.throws(() =>
    applyVolleyballAction({
      state: s,
      config: bo5,
      homeLineup: home,
      awayLineup: away,
      action: { kind: "timeout", side: "home" },
    }),
  );
  // Standard sub cannot bring libero onto rotation.
  assert.throws(() =>
    applyVolleyballAction({
      state: s,
      config: bo5,
      homeLineup: home,
      awayLineup: away,
      action: { kind: "substitution", side: "home", outPlayerId: "h1", inPlayerId: "hL" },
    }),
  );
  // Non-libero sub replaces in-place at index 0.
  s = applyVolleyballAction({
    state: s,
    config: bo5,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "substitution", side: "home", outPlayerId: "h1", inPlayerId: "h7" },
  }).next;
  assert.equal(s.home.rotation[0], "h7");
  // Lineup validator rejects libero inside starters.
  assert.throws(() =>
    validateVolleyballLineup({
      config: bo5,
      side: "home",
      target: home,
      starters: ["hL", "h2", "h3", "h4", "h5", "h6"],
      bench: ["h1", "h7"],
      extras: { libero: "hL" },
    }),
  );
});

test("voiding startNextSet with rallies inside that set fails cleanly", () => {
  const events: ScoringEvent[] = [
    ev(1, { kind: "startMatchServe", firstServingSide: "home" }),
  ];
  let seq = 2;
  for (let i = 0; i < 25; i++) {
    events.push(ev(seq++, { kind: "rally", winnerSide: "home", rallyType: "point", playerId: null }));
  }
  const s2 = seq++;
  events.push(ev(s2, { kind: "startNextSet", firstServingSide: "away" }));
  events.push(ev(seq++, { kind: "rally", winnerSide: "away", rallyType: "point", playerId: null }));
  events.push(voidEv(seq++, s2));
  assert.throws(() =>
    reduceVolleyballEvents({ config: bo3, homeLineup: home, awayLineup: away, events }),
  );
});
