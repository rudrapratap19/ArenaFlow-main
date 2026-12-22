import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generateDraw, sports, type Slot } from "../src/domain/draw.ts";
import { sample } from "./sample.ts";

const goldens = JSON.parse(
  readFileSync(new URL("./draws.json", import.meta.url), "utf8"),
);
for (const [index, sport] of sports.entries()) {
  test(sport + " shared Flutter fixture", () => {
    assert.deepEqual(
      generateDraw(sample(sport, [3, 5, 8, 16][index])),
      goldens[index],
    );
  });
  for (let n = 2; n <= 16; n++)
    test(sport + " " + n + " entrants", () => {
      const input = sample(sport, n);
      const draw = generateDraw(input);
      assert.deepEqual(draw, generateDraw(input));
      const { matches, manifest } = draw;
      assert.equal(matches.length, n - 1);
      assert.equal(new Set(matches.map((m) => m.id)).size, n - 1);
      assert.equal(matches.filter((m) => m.next === null).length, 1);
      const byeCount = 2 ** Math.ceil(Math.log2(n)) - n;
      const byes: number[] = [];
      const seen: string[] = [];
      const sources: string[] = [];
      for (const m of matches) {
        assert.equal(m.sport, sport);
        assert.equal(
          m.status,
          m.home.kind === "team" && m.away.kind === "team"
            ? "ready"
            : "waiting",
        );
        for (const side of ["home", "away"] as const) {
          const slot = m[side];
          if (slot.kind === "team") {
            seen.push(slot.teamId);
            if (m.round > 1) byes.push(slot.seed);
          } else {
            const source = matches.find((x) => x.id === slot.matchId);
            assert.ok(source);
            assert.equal(source.round, m.round - 1);
            assert.deepEqual(source.next, { matchId: m.id, side });
            sources.push(slot.matchId);
          }
        }
      }
      assert.deepEqual(
        sources.sort(),
        matches
          .filter((m) => m.next)
          .map((m) => m.id)
          .sort(),
      );
      assert.deepEqual(seen.sort(), input.entrants.map((e) => e.teamId).sort());
      assert.deepEqual(
        byes.sort((a, b) => a - b),
        Array.from({ length: byeCount }, (_, i) => i + 1),
      );
      assert.equal(JSON.stringify(matches).includes("registrationId"), false);
      for (const side of ["home", "away"] as const) {
        const winners = new Map<string, string>();
        const resolve = (slot: Slot) =>
          slot.kind === "team" ? slot.teamId : winners.get(slot.matchId);
        for (const m of matches) {
          assert.ok(resolve(m.home) && resolve(m.away));
          assert.notEqual(resolve(m.home), resolve(m.away));
          winners.set(m.id, resolve(m[side])!);
        }
        assert.ok(seen.includes(winners.get(manifest.fixtureIds.at(-1)!)!));
      }
    });
  for (const other of sports)
    if (other !== sport)
      test(sport + " rejects " + other, () => {
        const input = sample(sport, 3);
        input.entrants[0].sport = other;
        assert.throws(() => generateDraw(input));
      });
}
test("invalid sizes and unsupported versions", () => {
  for (const n of [0, 1, 17])
    assert.throws(() => generateDraw(sample("football", n)));
  for (const change of [
    { capacity: 2 },
    { capacity: 17 },
    { rulesVersion: 2 },
    { bracketVersion: 0 },
    { tournamentId: "a/b" },
  ]) {
    assert.throws(() => generateDraw({ ...sample("football", 3), ...change }));
  }
});
test("invalid, duplicate or unlocked entries", () => {
  for (const change of [
    { teamId: "team-2" },
    { registrationId: "reg-2" },
    { status: "pending" },
    { locked: false },
    { rosterVersion: 0 },
    { tournamentId: "foreign" },
    { teamId: "" },
  ]) {
    const input = sample("football", 5);
    Object.assign(input.entrants[0], change);
    assert.throws(() => generateDraw(input));
  }
});
test("shuffle retains all entries and keeps input immutable", () => {
  const input = sample("cricket", 5);
  const shuffled = generateDraw(input, () => 0);
  assert.equal(shuffled.manifest.method, "shuffle");
  assert.deepEqual(input, sample("cricket", 5));
  assert.deepEqual(
    shuffled.manifest.entrants.map((e) => e.teamId).sort(),
    input.entrants.map((e) => e.teamId),
  );
  assert.throws(() => generateDraw(input, (n) => n));
});
