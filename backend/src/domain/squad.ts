import { validId, type Sport } from "./draw.ts";
import { keys, requireValue as check } from "./presets.ts";
import type { RecordData } from "../local/store.ts";

function ids(value: unknown): string[] {
  check(
    Array.isArray(value) &&
      value.length <= 30 &&
      value.every(validId) &&
      new Set(value).size === value.length,
    "invalid_selection",
  );
  return value;
}
export function selection(sport: Sport, config: RecordData, data: unknown) {
  const extras =
    sport === "cricket"
      ? ["captain", "keeper", "bowlers"]
      : sport === "volleyball"
        ? ["libero"]
        : [];
  keys(data, ["starters", "bench", ...extras]);
  const starters = ids(data.starters),
    bench = ids(data.bench);
  const selected = ids([...starters, ...bench]);
  check(
    starters.length === config.side &&
      (sport !== "football" || selected.length <= Number(config.squad)) &&
      (sport !== "cricket" || !bench.length),
    "invalid_selection",
  );
  return {
    selected,
    validate(roles: Map<string, string>) {
      check(
        selected.every((id) => roles.has(id)),
        "inactive_player",
      );
      if (sport === "football")
        check(
          starters.filter((id) => roles.get(id) === "Goalkeeper").length === 1,
          "goalkeeper",
        );
      if (sport === "cricket") {
        const { captain, keeper } = data;
        check(
          validId(captain) &&
            starters.includes(captain) &&
            validId(keeper) &&
            starters.includes(keeper) &&
            roles.get(keeper) === "Wicketkeeper",
          "cricket_roles",
        );
        const bowlers = ids(data.bowlers);
        check(
          bowlers.every(
            (id) =>
              starters.includes(id) &&
              ["Bowler", "All-rounder"].includes(roles.get(id)!),
          ) &&
            bowlers.length * Number(config.bowlerOvers) >= Number(config.overs),
          "bowling_capacity",
        );
      }
      if (sport === "volleyball" && data.libero !== null)
        check(
          validId(data.libero) &&
            bench.includes(data.libero) &&
            roles.get(data.libero) === "Libero",
          "libero",
        );
    },
  };
}
