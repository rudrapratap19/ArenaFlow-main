import { writeFileSync } from "node:fs";
import { generateDraw, sports } from "../src/domain/draw.ts";
import { sample } from "./sample.ts";

const draws = sports.map((sport, i) =>
  generateDraw(sample(sport, [3, 5, 8, 16][i])),
);
writeFileSync(
  new URL("./draws.json", import.meta.url),
  JSON.stringify(draws, null, 2) + "\n",
);
