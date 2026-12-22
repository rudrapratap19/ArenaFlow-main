import { validId, type Sport } from "../domain/draw.ts";
import {
  draftInput,
  playerInput,
  keys,
  integer,
  text,
  requireValue as check,
} from "../domain/presets.ts";
import { selection } from "../domain/squad.ts";
import { base, create, type RecordData } from "../local/store.ts";
import { update, canonical } from "./shared.ts";

type Load = (...paths: string[]) => Promise<(RecordData | undefined)[]>;
export async function registrations(
  load: Load,
  writes: object[],
  sport: Sport,
  eventId: string,
  event: RecordData,
  uid: string,
  action: string,
  id: string,
  body: RecordData,
  now: Date,
) {
  const root = "sports/" + sport,
    parent = root + "/tournaments/" + eventId,
    listing = "publicEvents/" + sport + "_" + eventId;
  const statePath = parent + "/private/registrationState",
    reg = root + "/registrations/",
    entry = parent + "/entries/";
  const close = action === "close",
    add = action === "register",
    withdraw = action === "withdraw";
  check(
    event.status === "open" &&
      event.drawStatus === "ungenerated" &&
      event.rulesVersion === 1 &&
      event.feePaise === 0 &&
      event.reservedCount === 0 &&
      event.currency === "INR" &&
      event.format === "singleElimination",
    "transition",
    409,
  );
  const { config, capacity, registrationDeadline } = draftInput(
    sport,
    event,
    new Date(0),
  );
  if (!close) check(registrationDeadline > now, "deadline", 409);
  const [state, projection] = await load(statePath, listing);
  const active = state ? state.registrationIds : [];
  const count = integer(event.confirmedCount, 0, capacity);
  check(
    Array.isArray(active) &&
      active.length === count &&
      active.every(validId) &&
      new Set(active).size === count &&
      projection?.confirmedCount === count &&
      projection.sourceRevision === event.revision &&
      projection.status === "open" &&
      projection.visibility === "public" &&
      projection.sport === sport &&
      projection.tournamentId === eventId &&
      projection.capacity === capacity &&
      projection.rulesVersion === 1 &&
      projection.feePaise === 0 &&
      canonical(projection.config) === canonical(config) &&
      projection.registrationDeadline instanceof Date &&
      (close || +projection.registrationDeadline === +registrationDeadline),
    "inconsistent",
    409,
  );
  const revision = integer(event.revision, 1) + 1;
  const ownerPath = (owner: string) => parent + "/owners/" + owner;
  const teamPath = (team: string) => parent + "/teams/" + team;
  const common = { sport, schemaVersion: 2, updatedAt: now };
  function counters(confirmedCount: number) {
    const change = {
      confirmedCount,
      updatedAt: now,
      ...(close ? { status: "closed", registrationDeadline } : {}),
    };
    writes.push(
      update(parent, {
        ...change,
        revision,
        ...(close ? { closedAt: now } : {}),
      }),
      update(listing, { ...change, sourceRevision: revision }),
    );
    if (!close) {
      const next = {
        registrationIds: active,
        revision: state ? integer(state.revision, 1) + 1 : 1,
      };
      writes.push(state ? update(statePath, next) : create(statePath, next));
    }
  }
  const confirmed = (row: RecordData | undefined, rid: string): RecordData => {
    check(
      row &&
        row.registrationId === rid &&
        row.tournamentId === eventId &&
        row.sport === sport &&
        row.schemaVersion === 2 &&
        row.status === "confirmed" &&
        row.locked === false &&
        row.rulesVersion === 1 &&
        validId(row.teamId) &&
        validId(row.ownerUid) &&
        active.includes(rid),
      "inconsistent",
      409,
    );
    return row;
  };
  if (close) {
    const rows = count ? await load(...active.map((r) => reg + r)) : [];
    const versions = rows.map((row, i) =>
      integer(confirmed(row, active[i]).rosterVersion, 1),
    );
    const docs = count
      ? await load(
          ...rows.flatMap((row, i) => [
            ownerPath(row!.ownerUid as string),
            teamPath(row!.teamId as string),
            reg + active[i] + "/versions/" + versions[i],
            entry + active[i],
          ]),
        )
      : [];
    for (const [i, rid] of active.entries()) {
      const [owner, team, snapshot, summary] = docs.slice(i * 4, i * 4 + 4);
      check(
        owner?.registrationId === rid &&
          team?.registrationId === rid &&
          snapshot?.registrationId === rid &&
          snapshot.rosterVersion === versions[i] &&
          snapshot.sport === sport &&
          snapshot.schemaVersion === 2 &&
          snapshot.rulesVersion === event.rulesVersion &&
          snapshot.sourceRosterVersion === rows[i]!.sourceRosterVersion &&
          Array.isArray(snapshot.players) &&
          snapshot.players.length === rows[i]!.selectedCount &&
          summary?.status === "confirmed" &&
          summary.sport === sport &&
          summary.selectedCount === rows[i]!.selectedCount &&
          summary.locked === false,
        "inconsistent",
        409,
      );
      const pinned = selection(sport, config, snapshot.selection);
      const roles = new Map<string, string>();
      const numbers = new Set<number>();
      for (const player of snapshot.players) {
        check(player && validId(player.playerId), "inconsistent", 409);
        const { role, jerseyNumber } = playerInput(sport, player);
        roles.set(player.playerId, role);
        numbers.add(jerseyNumber);
      }
      check(
        pinned.selected.length === roles.size &&
          numbers.size === snapshot.players.length,
        "inconsistent",
        409,
      );
      pinned.validate(roles);
      const lock = { locked: true, updatedAt: now };
      writes.push(
        update(reg + rid, {
          ...lock,
          revision: integer(rows[i]!.revision, 1) + 1,
        }),
        update(entry + rid, lock),
      );
    }
    counters(count);
    writes.push(
      create(parent + "/private/drawInput", {
        registrationIds: active,
        rosterVersions: versions,
        closedAt: now,
        reason: registrationDeadline <= now ? "deadline" : "manual",
      }),
    );
    return { id: eventId, revision, lockedCount: count, drawReady: count >= 2 };
  }
  const target = reg + id;
  let previous: RecordData | undefined;
  if (!add) {
    const [row] = await load(target);
    check(
      row?.ownerUid === uid && row.tournamentId === eventId,
      "forbidden",
      403,
    );
    check(
      row.status === "confirmed" && integer(body.revision, 1) === row.revision,
      "stale",
      409,
    );
    previous = confirmed(row, id);
  }
  const rev = previous ? integer(previous.revision, 1) + 1 : 1;
  if (withdraw) {
    keys(body, ["revision", "confirm"]);
    check(body.confirm === true);
  } else
    keys(body, [
      "team",
      "sourceRosterVersion",
      "rulesVersion",
      "selection",
      ...(add ? [] : ["revision"]),
    ]);
  const teamRef = withdraw ? { sport, id: previous!.teamId } : body.team;
  keys(teamRef, ["sport", "id"]);
  const teamId = teamRef.id;
  check(
    teamRef.sport === sport &&
      validId(teamId) &&
      (!previous || previous.teamId === teamId),
    "invalid_team",
  );
  const locks = [ownerPath(uid), teamPath(teamId)];
  const teamRoot = root + "/teams/" + teamId;
  const [owner, slot, team] = await load(
    ...locks,
    ...(withdraw ? [] : [teamRoot]),
  );
  if (add) {
    check(!owner && !slot, "duplicate", 409);
    check(count < capacity, "full", 409);
  } else
    check(
      owner?.registrationId === id && slot?.registrationId === id,
      "inconsistent",
      409,
    );
  if (withdraw) {
    check(new Date() < registrationDeadline, "deadline", 409);
    active.splice(active.indexOf(id), 1);
    counters(count - 1);
    const status = "withdrawn";
    writes.push(
      ...locks.map((p) => ({
        delete: base + "/" + p,
        currentDocument: { exists: true },
      })),
      update(target, {
        status,
        revision: rev,
        withdrawnAt: now,
        updatedAt: now,
      }),
      update(entry + id, { status, updatedAt: now }),
    );
    return { id, status, revision: rev, confirmedCount: count - 1 };
  }
  check(
    team?.ownerUid === uid &&
      team.status === "active" &&
      team.schemaVersion === 2 &&
      team.sport === sport,
    "forbidden",
    403,
  );
  check(
    integer(body.sourceRosterVersion, 1) === team.rosterVersion &&
      body.rulesVersion === 1,
    "stale",
    409,
  );
  const squad = selection(sport, config, body.selection);
  check(
    squad.selected.length <= integer(team.playerCount, 0, 30),
    "roster_inconsistent",
    409,
  );
  const records = await load(
    ...squad.selected.map((p) => teamRoot + "/players/" + p),
  );
  const players = records.map((row, i) => {
    check(
      row?.status === "active" &&
        row.schemaVersion === 2 &&
        row.sport === sport,
      "inactive_player",
      409,
    );
    return { playerId: squad.selected[i], ...playerInput(sport, row) };
  });
  check(
    new Set(players.map((p) => p.jerseyNumber)).size === players.length,
    "roster_inconsistent",
    409,
  );
  const jerseys = await load(
    ...players.map((p) => teamRoot + "/jerseyNumbers/" + p.jerseyNumber),
  );
  check(
    jerseys.every((j, i) => j?.playerId === players[i].playerId),
    "roster_inconsistent",
    409,
  );
  squad.validate(new Map(players.map((p) => [p.playerId, p.role])));
  check(new Date() < registrationDeadline, "deadline", 409);
  const rosterVersion = previous ? integer(previous.rosterVersion, 1) + 1 : 1;
  const summary = {
    ...common,
    teamName: previous?.teamName ?? text(team.name),
    selectedCount: players.length,
    status: "confirmed",
    locked: false,
  };
  const versions = {
    rosterVersion,
    sourceRosterVersion: team.rosterVersion,
    rulesVersion: 1,
  };
  const data = {
    ...summary,
    ...versions,
    registrationId: id,
    tournamentId: eventId,
    ownerUid: uid,
    teamId,
    revision: rev,
  };
  writes.push(
    create(target + "/versions/" + rosterVersion, {
      registrationId: id,
      ...versions,
      sport,
      players,
      selection: body.selection,
      createdAt: now,
      schemaVersion: 2,
    }),
  );
  if (add) {
    active.push(id);
    counters(count + 1);
    writes.push(
      ...locks.map((p) => create(p, { registrationId: id })),
      create(target, { ...data, createdAt: now }),
      create(entry + id, { ...summary, createdAt: now }),
    );
  } else writes.push(update(target, data), update(entry + id, summary));
  return {
    id,
    revision: rev,
    ...versions,
    status: "confirmed",
    confirmedCount: active.length,
  };
}
