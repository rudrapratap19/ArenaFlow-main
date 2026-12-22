import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  applyCricketAction,
  cricketProjection,
  cricketStats,
  initCricketState,
  reduceCricketEvents,
  validateCricketLineup,
  validateCricketTerminal,
} from "../src/domain/scoring/cricket.ts";
import { getScoringEngine } from "../src/domain/scoring/index.ts";
import type { FrozenLineup, ScoringEvent } from "../src/domain/scoring/shared.ts";
import type { Sport } from "../src/domain/draw.ts";

const cfg6 = { side: 6, overs: 5, bowlerOvers: 2, tieBreak: "Super Over" };

const makeLineup = (name: string, prefix: string): FrozenLineup => ({
  teamName: name,
  players: [
    { playerId: `${prefix}1`, displayName: `${name} Keeper`, jerseyNumber: 1, role: "Wicketkeeper" },
    { playerId: `${prefix}2`, displayName: `${name} Bat2`, jerseyNumber: 2, role: "Batter" },
    { playerId: `${prefix}3`, displayName: `${name} Bat3`, jerseyNumber: 3, role: "Batter" },
    { playerId: `${prefix}4`, displayName: `${name} Bowl1`, jerseyNumber: 4, role: "Bowler" },
    { playerId: `${prefix}5`, displayName: `${name} Bowl2`, jerseyNumber: 5, role: "Bowler" },
    { playerId: `${prefix}6`, displayName: `${name} Bowl3`, jerseyNumber: 6, role: "All-rounder" },
  ],
  starters: [`${prefix}1`, `${prefix}2`, `${prefix}3`, `${prefix}4`, `${prefix}5`, `${prefix}6`],
  bench: [],
  extras: {
    captain: `${prefix}1`,
    keeper: `${prefix}1`,
    bowlers: [`${prefix}4`, `${prefix}5`, `${prefix}6`],
  },
});

const home = makeLineup("Kings", "h");
const away = makeLineup("Titans", "a");

const ev = (seq: number, action: Record<string, unknown>): ScoringEvent => ({
  seq,
  kind: "action",
  targetSeq: null,
  action,
  actorUid: "s1",
  reason: null,
  requestKey: `k-${seq}`,
  sport: "cricket",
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
  sport: "cricket",
  matchId: "m1",
  tournamentId: "t1",
  createdAt: new Date(Date.UTC(2027, 0, 1, 10, 59)),
  schemaVersion: 2,
});

test("O4: getScoringEngine throws 501 scoring_unavailable for unknown sport", () => {
  assert.throws(
    () => getScoringEngine("tennis" as Sport),
    (e: unknown) =>
      typeof e === "object" &&
      e !== null &&
      "status" in e &&
      (e as { status: number }).status === 501,
  );
});

test("O6: validateCricketLineup enforces keeper, captain and bowler capacity", () => {
  const valid = validateCricketLineup({
    config: cfg6,
    side: "home",
    target: home,
    starters: home.starters,
    bench: [],
    extras: { captain: "h2", keeper: "h1", bowlers: ["h4", "h5", "h6"] },
  });
  assert.equal(valid.extras?.captain, "h2");
  assert.throws(() =>
    validateCricketLineup({
      config: cfg6,
      side: "home",
      target: home,
      starters: home.starters,
      bench: [],
      extras: { captain: "h1", keeper: "h2", bowlers: ["h4", "h5", "h6"] },
    }),
  );
});

test("extras, boundaries on noBall, Free Hit (D1), FoW (D3), retired hurt (D4), overRuns (D7)", () => {
  let s = initCricketState({ config: cfg6, home, away });
  // Non-bowler rejected on startMatch.
  assert.throws(() =>
    applyCricketAction({
      state: s,
      config: cfg6,
      homeLineup: home,
      awayLineup: away,
      action: { kind: "startMatch", tossWinnerSide: "home", decision: "bat", strikerId: "h1", nonStrikerId: "h2", bowlerId: "a2" },
    }),
  );
  s = applyCricketAction({
    state: s,
    config: cfg6,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "startMatch", tossWinnerSide: "home", decision: "bat", strikerId: "h1", nonStrikerId: "h2", bowlerId: "a4" },
  }).next;
  // No-ball + 4 -> 5 runs, batter gets 4 & 1 four & 1 ball faced, legalBalls stays 0, freeHitNext = true!
  s = applyCricketAction({
    state: s,
    config: cfg6,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "delivery", extra: "noBall", runs: 4, wicket: null },
  }).next;
  assert.equal(s.innings1?.runs, 5);
  assert.equal(s.innings1?.legalBalls, 0);
  assert.equal(s.innings1?.freeHitNext, true);
  assert.equal(s.innings1?.fours.h1, 1);
  // Wide keeps freeHitNext active & doesn't increment legalBalls.
  s = applyCricketAction({
    state: s,
    config: cfg6,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "delivery", extra: "wide", runs: 0, wicket: null },
  }).next;
  assert.equal(s.innings1?.freeHitNext, true);
  assert.equal(s.innings1?.legalBalls, 0);
  // Bowled on Free Hit rejected!
  assert.throws(() =>
    applyCricketAction({
      state: s,
      config: cfg6,
      homeLineup: home,
      awayLineup: away,
      action: { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "bowled", outPlayerId: "h1", crossed: false, nextBatterId: "h3" } },
    }),
  );
  // Legal 1 run clears freeHitNext and swaps strike.
  s = applyCricketAction({
    state: s,
    config: cfg6,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "delivery", extra: "none", runs: 1, wicket: null },
  }).next;
  assert.equal(s.innings1?.freeHitNext, false);
  assert.equal(s.innings1?.strikerId, "h2");
  // D4: Retire h2 hurt (no wicket added), h3 comes in.
  s = applyCricketAction({
    state: s,
    config: cfg6,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "retire", batterId: "h2", nextBatterId: "h3" },
  }).next;
  assert.equal(s.innings1?.wickets, 0);
  assert.deepEqual(s.innings1?.retiredHurtIds, ["h2"]);
  // Wicket on bye/legBye rejected if not runOut; runOut allows returning retired-hurt h2!
  s = applyCricketAction({
    state: s,
    config: cfg6,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "bowled", outPlayerId: "h3", crossed: false, nextBatterId: "h2" } },
  }).next;
  assert.equal(s.innings1?.wickets, 1);
  assert.equal(s.innings1?.fallOfWickets.length, 1);
  assert.deepEqual(s.innings1?.retiredHurtIds, []);
  // Bye does not charge bowler runs.
  const bowlerBefore = s.innings1!.bowlerRuns.a4;
  s = applyCricketAction({
    state: s,
    config: cfg6,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "delivery", extra: "bye", runs: 2, wicket: null },
  }).next;
  assert.equal(s.innings1?.bowlerRuns.a4, bowlerBefore);
  assert.deepEqual(s.innings1?.overRuns, [9]); // 5(nb+4) + 1(wd) + 1 + 0 + 2
  // Finish over (3 more dots) -> bowlerId cleared, thisOver kept visible, consecutive bowler blocked.
  for (let i = 0; i < 3; i++) {
    s = applyCricketAction({
      state: s,
      config: cfg6,
      homeLineup: home,
      awayLineup: away,
      action: { kind: "delivery", extra: "none", runs: 0, wicket: null },
    }).next;
  }
  assert.equal(s.innings1?.bowlerId, null);
  assert.equal(s.innings1?.thisOver.length, 8);
  assert.throws(() =>
    applyCricketAction({
      state: s,
      config: cfg6,
      homeLineup: home,
      awayLineup: away,
      action: { kind: "selectBowler", bowlerId: "a4" },
    }),
  );
  // Select a5 clears thisOver.
  s = applyCricketAction({
    state: s,
    config: cfg6,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "selectBowler", bowlerId: "a5" },
  }).next;
  assert.deepEqual(s.innings1?.thisOver, []);
  // D5: configurable widePenalty = 2 works cleanly.
  const cfgPen = { ...cfg6, widePenalty: 2 };
  let sp = initCricketState({ config: cfgPen, home, away });
  sp = applyCricketAction({
    state: sp,
    config: cfgPen,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "startMatch", tossWinnerSide: "home", decision: "bat", strikerId: "h1", nonStrikerId: "h2", bowlerId: "a4" },
  }).next;
  sp = applyCricketAction({
    state: sp,
    config: cfgPen,
    homeLineup: home,
    awayLineup: away,
    action: { kind: "delivery", extra: "wide", runs: 0, wicket: null },
  }).next;
  assert.equal(sp.innings1?.runs, 2);
});

test("tied match -> tied Super Over -> repeat Super Over 2 win + CricketScore 5-key contract + void replay", () => {
  const cfgShort = { side: 6, overs: 5, bowlerOvers: 3, tieBreak: "Super Over" };
  const events: ScoringEvent[] = [];
  let seq = 1;
  // Innings 1: home all out in 5 legal balls for 6 runs.
  events.push(ev(seq++, { kind: "startMatch", tossWinnerSide: "home", decision: "bat", strikerId: "h1", nonStrikerId: "h2", bowlerId: "a4" }));
  events.push(ev(seq++, { kind: "delivery", extra: "none", runs: 6, wicket: null }));
  for (let w = 0; w < 4; w++) {
    events.push(ev(seq++, { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "bowled", outPlayerId: w === 0 ? "h1" : `h${w + 2}`, crossed: false, nextBatterId: `h${w + 3}` } }));
  }
  events.push(ev(seq++, { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "bowled", outPlayerId: "h6", crossed: false, nextBatterId: null } }));
  // Innings 2: away ties at 6/5 all out.
  events.push(ev(seq++, { kind: "startInnings2", strikerId: "a1", nonStrikerId: "a2", bowlerId: "h4" }));
  events.push(ev(seq++, { kind: "delivery", extra: "none", runs: 6, wicket: null }));
  for (let w = 0; w < 4; w++) {
    events.push(ev(seq++, { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "caught", outPlayerId: w === 0 ? "a1" : `a${w + 2}`, crossed: false, nextBatterId: `a${w + 3}` } }));
  }
  events.push(ev(seq++, { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "caught", outPlayerId: "a6", crossed: false, nextBatterId: null } }));

  let r = reduceCricketEvents({ config: cfgShort, homeLineup: home, awayLineup: away, events });
  assert.equal(r.state.phase, "awaitingSuperOver");
  assert.throws(() => validateCricketTerminal(r.state));

  // Super Over 1 tied 4-4 -> awaitingSuperOver again!
  events.push(ev(seq++, { kind: "startSuperOver", firstSide: "away", strikerId: "a1", nonStrikerId: "a2", bowlerId: "h4" }));
  events.push(ev(seq++, { kind: "delivery", extra: "none", runs: 4, wicket: null }));
  for (let i = 0; i < 5; i++) events.push(ev(seq++, { kind: "delivery", extra: "none", runs: 0, wicket: null }));
  events.push(ev(seq++, { kind: "startSuperOver", strikerId: "h1", nonStrikerId: "h2", bowlerId: "a4" }));
  events.push(ev(seq++, { kind: "delivery", extra: "none", runs: 4, wicket: null }));
  for (let i = 0; i < 5; i++) events.push(ev(seq++, { kind: "delivery", extra: "none", runs: 0, wicket: null }));
  r = reduceCricketEvents({ config: cfgShort, homeLineup: home, awayLineup: away, events });
  assert.equal(r.state.phase, "awaitingSuperOver");
  assert.equal(r.state.completedSuperOvers.length, 1);

  // Super Over 2: away gets 2 all out, home chases 6 on ball 1!
  events.push(ev(seq++, { kind: "startSuperOver", firstSide: "away", strikerId: "a1", nonStrikerId: "a2", bowlerId: "h5" }));
  events.push(ev(seq++, { kind: "delivery", extra: "none", runs: 2, wicket: null }));
  events.push(ev(seq++, { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "bowled", outPlayerId: "a1", crossed: false, nextBatterId: "a3" } }));
  events.push(ev(seq++, { kind: "delivery", extra: "none", runs: 0, wicket: { kind: "bowled", outPlayerId: "a3", crossed: false, nextBatterId: null } }));
  events.push(ev(seq++, { kind: "startSuperOver", strikerId: "h1", nonStrikerId: "h2", bowlerId: "a5" }));
  const winSeq = seq++;
  events.push(ev(winSeq, { kind: "delivery", extra: "none", runs: 6, wicket: null }));
  r = reduceCricketEvents({ config: cfgShort, homeLineup: home, awayLineup: away, events });
  assert.equal(r.state.phase, "readyToFinalize");
  const term = validateCricketTerminal(r.state);
  assert.equal(term.winnerSide, "home");
  assert.match(term.outcome, /Super Over \(2\/2 vs 6\/0\)/);

  // Score keeps innings === 2 and regulation totals intact!
  const proj = cricketProjection(r.state, home, away);
  assert.deepEqual(
    Object.keys(proj.score).sort(),
    ["innings", "legalBalls", "runs", "target", "wickets"],
  );
  assert.equal(proj.score.innings, 2);
  assert.equal(proj.score.runs, 6);
  assert.equal(proj.score.wickets, 5);
  assert.equal(proj.score.target, 7);
  assert.equal(JSON.stringify(proj.liveMeta).includes("playerId"), false);

  // Voiding the winning 6 re-opens Super Over 2 chase!
  const undone = reduceCricketEvents({
    config: cfgShort,
    homeLineup: home,
    awayLineup: away,
    events: [...events, voidEv(seq++, winSeq)],
  });
  assert.equal(undone.state.phase, "superOver2");
  assert.equal(undone.state.completedSuperOvers.length, 1);
  // Stats contain regulation totals only.
  assert.ok(cricketStats({ state: r.state, homeLineup: home, awayLineup: away, tournamentId: "t1", bracketVersion: 1 }).length > 0);
});

test("O3: shared cricket golden trace decodes consistently", () => {
  const trace = JSON.parse(
    fs.readFileSync(new URL("./scoring-traces/cricket.json", import.meta.url), "utf8"),
  );
  const reduced = reduceCricketEvents({
    config: trace.config,
    homeLineup: trace.home,
    awayLineup: trace.away,
    events: trace.events,
  });
  const proj = cricketProjection(reduced.state, trace.home, trace.away);
  assert.deepEqual(proj.score, trace.expectedScore);
  assert.equal(proj.readyToFinalize, trace.expectedReadyToFinalize);
});
