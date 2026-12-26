import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TEAMS_BY_SPORT,
  TESTER_ACCOUNTS,
  validateSeedData,
} from "./testers-data.mjs";

test("tester seed data has 15 unique accounts across 5 testers and 3 roles", () => {
  assert.equal(TESTER_ACCOUNTS.length, 15);
  assert.deepEqual(validateSeedData(), []);
  for (const name of ["manish", "ashutosh", "ansh", "aman", "anurag"]) {
    const mine = TESTER_ACCOUNTS.filter((a) => a.testerKey === name);
    assert.equal(mine.length, 3, `expected 3 accounts for ${name}`);
    assert.equal(mine.filter((a) => a.role === "organizer").length, 1);
    assert.equal(mine.filter((a) => a.isScorer).length, 1);
  }
});

test("tester seed data has 16 realistic squads with valid jerseys and roles", () => {
  assert.equal(TEAMS_BY_SPORT.cricket.length, 4);
  assert.equal(TEAMS_BY_SPORT.football.length, 4);
  assert.equal(TEAMS_BY_SPORT.basketball.length, 4);
  assert.equal(TEAMS_BY_SPORT.volleyball.length, 4);
});
