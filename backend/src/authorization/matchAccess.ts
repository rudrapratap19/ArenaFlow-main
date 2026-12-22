import { validId, validFixtureId, type Sport } from "../domain/draw.ts";
import { requireValue as check } from "../domain/presets.ts";
import type { RecordData } from "../local/store.ts";

export type Load = (...paths: string[]) => Promise<(RecordData | undefined)[]>;

export function isActiveUser(
  profile: RecordData | undefined,
): profile is RecordData {
  return profile?.accountStatus === "active" && profile.schemaVersion === 2;
}
export function isApprovedOrganizer(
  profile: RecordData | undefined,
  sport: Sport,
) {
  return (
    isActiveUser(profile) &&
    profile.role === "organizer" &&
    Array.isArray(profile.approvedSports) &&
    profile.approvedSports.includes(sport)
  );
}

export function matchAccess(
  uid: string,
  sport: Sport,
  id: string,
  profile: RecordData | undefined,
  event: RecordData | undefined,
  match: RecordData | undefined,
  grant: RecordData | undefined,
) {
  check(isActiveUser(profile), "forbidden", 403);
  check(
    match &&
      match.id === id &&
      validFixtureId(id) &&
      validId(match.tournamentId) &&
      match.sport === sport &&
      match.schemaVersion === 2 &&
      event &&
      event.schemaVersion === 2 &&
      event.sport === sport &&
      match.organizerUid === event.organizerUid &&
      event.bracketVersion === match.bracketVersion &&
      event.drawStatus === "committed" &&
      event.status === "closed",
    "inconsistent",
    409,
  );
  return {
    isOrganizer:
      isApprovedOrganizer(profile, sport) && event.organizerUid === uid,
    isScorer:
      match.scorerUid === uid &&
      grant?.active === true &&
      grant.schemaVersion === 2 &&
      grant.uid === uid &&
      grant.sport === sport &&
      grant.tournamentId === match.tournamentId &&
      grant.matchId === id &&
      grant.organizerUid === event.organizerUid &&
      Number.isSafeInteger(grant.revision) &&
      Number(grant.revision) > 0,
  };
}

export function requireAction(
  action: string,
  rights: { isOrganizer: boolean; isScorer: boolean },
) {
  if (["schedule", "scorer", "correct", "resolveReview"].includes(action))
    check(rights.isOrganizer, "forbidden", 403);
  else if (action === "review")
    check(rights.isOrganizer || rights.isScorer, "forbidden", 403);
  else {
    check(
      [
        "start",
        "finalize",
        "lineup",
        "commentary",
        "events",
        "void",
        "amend",
      ].includes(action),
      "unknown_route",
      404,
    );
    check(rights.isScorer, "scorer_required", 403);
  }
}

export function hasStarted(match: RecordData) {
  return (
    match.hasStarted === true ||
    match.startedAt != null ||
    Number(match.eventSeq ?? 0) > 0 ||
    ["inProgress", "review", "finalized"].includes(String(match.status))
  );
}

export async function requirePublished(
  load: Load,
  event: RecordData,
  match: RecordData,
) {
  check(event.bracketPublished === true, "bracket_not_published", 409);
  const { sport, tournamentId, id, bracketVersion } = match;
  const [listing, fixture] = await load(
    "publicEvents/" + sport + "_" + tournamentId,
    "sports/" + sport + "/publicFixtures/" + id,
  );
  check(
    listing?.visibility === "public" &&
      listing.bracketPublished === true &&
      listing.sport === sport &&
      listing.tournamentId === tournamentId &&
      listing.bracketVersion === bracketVersion &&
      listing.schemaVersion === 2,
    "bracket_not_published",
    409,
  );
  check(
    fixture?.visibility === "public" &&
      fixture.schemaVersion === 2 &&
      fixture.id === id &&
      fixture.sport === sport &&
      fixture.tournamentId === tournamentId &&
      fixture.bracketVersion === bracketVersion,
    "fixture_not_published",
    409,
  );
  check(
    fixture.version === match.version &&
      fixture.status === match.status &&
      (fixture.eventSeq ?? 0) === (match.eventSeq ?? 0),
    "projection_inconsistent",
    409,
  );
}
