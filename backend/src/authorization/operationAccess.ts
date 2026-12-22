import { type Sport, validId, validFixtureId } from "../domain/draw.ts";
import { requireValue as check } from "../domain/presets.ts";
import type { RecordData } from "../local/store.ts";
import {
  type Load,
  isActiveUser,
  isApprovedOrganizer,
  matchAccess,
  requireAction,
} from "./matchAccess.ts";

export function receiptScope(
  actorUid: string,
  sport: Sport,
  targetType: "registration" | "match" | "tournament" | "team",
  targetId: string,
  tournamentId: string | null,
) {
  return {
    actorUid,
    sport,
    targetType,
    targetId,
    tournamentId,
    schemaVersion: 2,
  };
}

// A committed action may no longer be repeatable. Recheck authority, not pre-commit state.
export async function authorizeReceipt(
  load: Load,
  user: RecordData | undefined,
  uid: string,
  sport: Sport,
  receipt: RecordData,
) {
  const { targetId: id, targetType, tournamentId, command } = receipt;
  const root = "sports/" + sport;
  check(
    isActiveUser(user) &&
      receipt.actorUid === uid &&
      receipt.sport === sport &&
      receipt.schemaVersion === 2 &&
      typeof command === "string",
    "forbidden",
    403,
  );
  if (targetType === "team") {
    check(validId(id), "forbidden", 403);
    const [team] = await load(root + "/teams/" + id);
    check(
      team?.ownerUid === uid &&
        team.sport === sport &&
        team.status === "active" &&
        team.schemaVersion === 2,
      "forbidden",
      403,
    );
    return;
  }
  check(validId(tournamentId), "forbidden", 403);
  const eventPath = root + "/tournaments/" + tournamentId;
  if (targetType === "registration") {
    check(validId(id), "forbidden", 403);
    const [entry] = await load(root + "/registrations/" + id);
    check(
      entry?.ownerUid === uid &&
        entry.tournamentId === tournamentId &&
        entry.sport === sport &&
        entry.schemaVersion === 2 &&
        entry.registrationId === id,
      "forbidden",
      403,
    );
    return;
  }
  if (targetType === "tournament") {
    const [event] = await load(eventPath);
    check(
      id === tournamentId &&
        isApprovedOrganizer(user, sport) &&
        event?.organizerUid === uid &&
        event.sport === sport &&
        event.schemaVersion === 2,
      "forbidden",
      403,
    );
    return;
  }
  check(targetType === "match" && validFixtureId(id), "forbidden", 403);
  const path = root + "/matches/" + id;
  const [event, match, grant] = await load(
    eventPath,
    path,
    path + "/assignments/" + uid,
  );
  const [collection, matchId, action] = command.split("/");
  check(
    match?.tournamentId === tournamentId &&
      matchId === id &&
      ["POST matches", "PUT matches"].includes(collection),
    "forbidden",
    403,
  );
  requireAction(action, matchAccess(uid, sport, id, user, event, match, grant));
}
