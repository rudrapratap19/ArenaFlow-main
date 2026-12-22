export const sports = [
  "football",
  "cricket",
  "basketball",
  "volleyball",
] as const;
export type Sport = (typeof sports)[number];

export type Entrant = {
  sport: Sport;
  tournamentId: string;
  registrationId: string;
  teamId: string;
  rosterVersion: number;
  locked: boolean;
  status: string;
};

export type DrawRequest = {
  sport: Sport;
  tournamentId: string;
  bracketVersion: number;
  rulesVersion: number;
  capacity: number;
  entrants: Entrant[];
};

export type Side = "home" | "away";
export type Slot =
  | { kind: "team"; teamId: string; seed: number }
  | { kind: "winner"; matchId: string };
export type Fixture = {
  id: string;
  sport: Sport;
  tournamentId: string;
  bracketVersion: number;
  rulesVersion: number;
  round: number;
  position: number;
  home: Slot;
  away: Slot;
  next: { matchId: string; side: Side } | null;
  status: "ready" | "waiting";
  version: number;
  scheduledTime: null;
};

export function validId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(value);
}

export function validFixtureId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

function validate(input: DrawRequest) {
  const {
    sport,
    tournamentId,
    capacity,
    bracketVersion,
    rulesVersion,
    entrants,
  } = input;
  if (
    !sports.includes(sport) ||
    !validId(tournamentId) ||
    !Number.isSafeInteger(bracketVersion) ||
    bracketVersion < 1 ||
    rulesVersion !== 1 ||
    !Number.isInteger(capacity) ||
    capacity < 2 ||
    capacity > 16 ||
    !Array.isArray(entrants) ||
    entrants.length < 2 ||
    entrants.length > capacity
  ) {
    throw new Error("Invalid draw");
  }
  const teams = new Set<string>();
  const registrations = new Set<string>();
  for (const entry of entrants) {
    if (
      !entry ||
      entry.sport !== sport ||
      entry.tournamentId !== tournamentId ||
      !validId(entry.teamId) ||
      !validId(entry.registrationId) ||
      teams.has(entry.teamId) ||
      registrations.has(entry.registrationId) ||
      entry.status !== "confirmed" ||
      entry.locked !== true ||
      !Number.isSafeInteger(entry.rosterVersion) ||
      entry.rosterVersion < 1
    ) {
      throw new Error("Invalid entrant");
    }
    teams.add(entry.teamId);
    registrations.add(entry.registrationId);
  }
}

// The caller supplies canonical registrations. Only the private manifest retains
// registration IDs and roster versions. Fixture slots never contain roster data.
export function generateDraw(
  input: DrawRequest,
  randomIndex?: (bound: number) => number,
) {
  validate(input);
  const { sport, tournamentId, bracketVersion, rulesVersion } = input;
  const entries = input.entrants.slice();
  if (randomIndex) {
    for (let i = entries.length - 1; i > 0; i--) {
      const j = randomIndex(i + 1);
      if (!Number.isInteger(j) || j < 0 || j > i)
        throw new Error("Invalid shuffle index");
      [entries[i], entries[j]] = [entries[j], entries[i]];
    }
  }
  let seeds = [1, 2];
  while (seeds.length < entries.length) {
    const mirror = 2 * seeds.length + 1;
    seeds = seeds.flatMap((seed) => [seed, mirror - seed]);
  }
  const matches: Fixture[] = [];
  const byId = new Map<string, Fixture>();
  let slots: (Slot | null)[] = seeds.map((seed) =>
    seed > entries.length
      ? null
      : { kind: "team", seed, teamId: entries[seed - 1].teamId },
  );
  for (let round = 1; slots.length > 1; round++) {
    const winners: Slot[] = [];
    for (let i = 0; i < slots.length; i += 2) {
      const home = slots[i],
        away = slots[i + 1];
      if (!home || !away) {
        // Only empty first-round seeds are byes. Pending winners have a source ID.
        const bye = home ?? away;
        if (!bye || round !== 1) throw new Error("Invalid bye");
        winners.push(bye);
        continue;
      }
      const position = i / 2 + 1;
      const id = `${tournamentId}_v${bracketVersion}_r${round}_m${position}`;
      const match: Fixture = {
        id,
        sport,
        tournamentId,
        bracketVersion,
        rulesVersion,
        round,
        position,
        home,
        away,
        next: null,
        version: 1,
        scheduledTime: null,
        status:
          home.kind === "team" && away.kind === "team" ? "ready" : "waiting",
      };
      for (const side of ["home", "away"] as const) {
        const slot = match[side];
        if (slot.kind === "winner") {
          const source = byId.get(slot.matchId);
          if (!source || source.next) throw new Error("Invalid bracket link");
          source.next = { matchId: id, side };
        }
      }
      matches.push(match);
      byId.set(id, match);
      winners.push({ kind: "winner", matchId: id });
    }
    slots = winners;
  }
  return {
    manifest: {
      sport,
      tournamentId,
      bracketVersion,
      rulesVersion,
      method: randomIndex ? "shuffle" : "seeded",
      size: seeds.length,
      entrants: entries.map(({ teamId, registrationId, rosterVersion }, i) => ({
        seed: i + 1,
        teamId,
        registrationId,
        rosterVersion,
      })),
      fixtureIds: matches.map((m) => m.id),
    },
    matches,
  };
}
