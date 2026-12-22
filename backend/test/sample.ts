import type { Sport, DrawRequest } from "../src/domain/draw.ts";

export function sample(sport: Sport, count: number): DrawRequest {
  const tournamentId = "demo-cup";
  return {
    sport,
    tournamentId,
    bracketVersion: 1,
    rulesVersion: 1,
    capacity: 16,
    entrants: Array.from({ length: count }, (_, i) => ({
      sport,
      tournamentId,
      registrationId: "reg-" + (i + 1),
      teamId: "team-" + (i + 1),
      status: "confirmed",
      locked: true,
      rosterVersion: 1,
    })),
  };
}
