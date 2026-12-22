import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { selection } from "../src/domain/squad.ts";
const cases = JSON.parse(
  readFileSync(
    new URL("../../test/fixtures/squads.json", import.meta.url),
    "utf8",
  ),
);
for (const [i, c] of cases.entries())
  test(c.sport + " selection " + i, () => {
    const run = () =>
      selection(c.sport, c.config, c.selection).validate(
        new Map(Object.entries(c.roles)),
      );
    if (c.valid) run();
    else assert.throws(run);
  });
