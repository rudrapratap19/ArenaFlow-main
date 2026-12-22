import type { Sport } from "./draw.ts";
import { Failure, type RecordData } from "../local/store.ts";
const presets: Record<
  Sport,
  { roles: string[]; options: Record<string, (string | number)[]> }
> = {
  football: {
    roles: ["Goalkeeper", "Defender", "Midfielder", "Forward"],
    options: {
      side: [5, 7, 9, 11],
      squad: [12, 16, 20],
      halfMinutes: [15, 20, 30, 45],
      tieBreak: ["Penalties", "Extra time then penalties"],
    },
  },
  cricket: {
    roles: ["Batter", "Bowler", "All-rounder", "Wicketkeeper"],
    options: {
      side: [11, 8, 6],
      overs: [5, 10, 20],
      bowlerOvers: [1, 2, 4],
      tieBreak: ["Super Over"],
    },
  },
  basketball: {
    roles: ["Guard", "Forward", "Center"],
    options: {
      side: [5],
      quarterMinutes: [10, 8, 12],
      overtimeMinutes: [5, 3],
      foulLimit: [5, 6],
      timeouts: [3, 5],
    },
  },
  volleyball: {
    roles: ["Setter", "Outside hitter", "Opposite", "Middle blocker", "Libero"],
    options: {
      side: [6],
      bestOf: [3, 5],
      setTarget: [25, 21],
      decider: [15, 11],
      margin: [2, 1],
    },
  },
};
export function requireValue(
  ok: unknown,
  message = "invalid_fields",
  status = 422,
): asserts ok {
  if (!ok) throw new Failure(status, message);
}
export function keys(
  data: unknown,
  fields: string[],
): asserts data is RecordData {
  requireValue(
    data &&
      typeof data === "object" &&
      !Array.isArray(data) &&
      Object.keys(data).length === fields.length &&
      fields.every((k) => Object.hasOwn(data, k)),
  );
}
export function text(value: unknown, max = 80) {
  requireValue(
    typeof value === "string" &&
      value.trim().length >= 2 &&
      value.trim().length <= max,
  );
  return value.trim();
}
export function integer(
  v: unknown,
  min: number,
  max = Number.MAX_SAFE_INTEGER,
) {
  requireValue(
    typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max,
  );
  return v;
}
export function playerInput(sport: Sport, data: RecordData) {
  const role = data.role;
  requireValue(
    typeof role === "string" && presets[sport].roles.includes(role),
    "invalid_role",
  );
  return {
    role,
    displayName: text(data.displayName),
    jerseyNumber: integer(data.jerseyNumber, 1, 99),
  };
}
export function draftInput(sport: Sport, data: RecordData, now: Date) {
  const { config, timeZone } = data;
  const options = presets[sport].options;
  keys(config, Object.keys(options));
  for (const [k, values] of Object.entries(options))
    requireValue(
      values.includes(config[k] as number | string),
      "invalid_settings",
    );
  if (sport === "cricket")
    requireValue(
      Number(config.side) * Number(config.bowlerOvers) >= Number(config.overs),
      "bowling_capacity",
    );
  requireValue(
    ["Asia/Kolkata", "UTC", "Asia/Dubai", "Asia/Singapore"].includes(
      timeZone as string,
    ),
    "invalid_zone",
  );
  function instant(v: unknown) {
    if (v instanceof Date) return v;
    return new Date(integer(v, 1, 8640000000000000));
  }
  const startsAt = instant(data.startsAt),
    registrationDeadline = instant(data.registrationDeadline);
  requireValue(
    now < registrationDeadline && registrationDeadline < startsAt,
    "invalid_deadline",
  );
  return {
    name: text(data.name),
    venue: text(data.venue),
    timeZone,
    config,
    capacity: integer(data.capacity, 2, 16),
    startsAt,
    registrationDeadline,
  };
}
