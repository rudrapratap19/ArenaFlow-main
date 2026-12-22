declare const __HOSTED__: boolean;
import {checkAdvancement} from "./advancement.ts";
import {
  validFixtureId,
  validId,
  type Side,
  type Slot,
  type Sport,
} from "../domain/draw.ts";
import { hasLiveScoringEngine } from "../domain/scoring/index.ts";
import {
  computeCompetitionStatus,
  normalizeArea,
  toFixtureSummary,
  toPublicFixture,
  validateOutcome,
  validateScheduleChange,
  type ResolvedSide,
  type ScheduleInterval,
} from "../domain/competition.ts";
import {
  integer,
  keys,
  requireValue as check,
  text,
} from "../domain/presets.ts";
import {
  Failure,
  base,
  call,
  create,
  encodeFields,
  read,
  type Env,
  type RecordData,
} from "../core/store.ts";
import { canonical, update } from "./shared.ts";

import {
  hasStarted,
  isApprovedOrganizer,
  isActiveUser,
  matchAccess,
  requireAction,
  requirePublished,
} from "../authorization/matchAccess.ts";
import { receiptScope } from "../authorization/operationAccess.ts";

export function isCompetitionRoute(method: string, path: string[]): boolean {
  const [collection, id, action] = path;
  if (
    collection === "tournaments" &&
    path.length === 3 &&
    method === "POST" &&
    action === "publishBracket"
  ) {
    return validId(id);
  }
  if (collection === "matches" && path.length === 3 && validFixtureId(id)) {
    if (method === "PUT" && (action === "schedule" || action === "scorer"))
      return true;
    if (
      method === "POST" &&
      ["start", "finalize", "correct", "review", "resolveReview"].includes(
        action,
      )
    )
      return true;
  }
  return false;
}

export async function competition(
  env: Env,
  uid: string,
  sport: Sport,
  key: string,
  method: string,
  path: string[],
  body: RecordData,
) {
  const [collection, id, action] = path;
  check(isCompetitionRoute(method, path), "unknown_route", 404);
  const command = method + " " + path.join("/");
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(command + "\n" + canonical(body)),
  );
  const fingerprint = Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const root = "sports/" + sport;
  const receiptPath = root + "/operators/" + uid + "/operations/" + key;
  const auditId = crypto.randomUUID();
  const isPublish = collection === "tournaments" && action === "publishBracket";

  return async () => {
    const { transaction } = await call<{ transaction: string }>(
      env,
      "beginTransaction",
      {},
    );
    let committed = false;
    try {
      const load = (...paths: string[]) => read(env, transaction, paths);
      const now = new Date();
      const writes: object[] = [];

      if (isPublish) {
        const eventPath = root + "/tournaments/" + id;
        const listingPath = "publicEvents/" + sport + "_" + id;
        const [profile, event, receipt, listing, manifest] = await load(
          "users/" + uid,
          eventPath,
          receiptPath,
          listingPath,
          eventPath + "/draws/1",
        );
        check(
          isApprovedOrganizer(profile, sport) &&
            event?.organizerUid === uid &&
            event.sport === sport &&
            event.schemaVersion === 2,
          "forbidden",
          403,
        );
        if (receipt) {
          check(
            receipt.fingerprint === fingerprint && receipt.command === command,
            "key_reused",
            409,
          );
          return receipt.result;
        }
        keys(body, ["revision", "bracketVersion"]);
        check(integer(body.revision, 1) === event!.revision, "stale", 409);
        const bracketVersion = integer(body.bracketVersion, 1);
        check(
          event!.status === "closed" &&
            event!.drawStatus === "committed" &&
            event!.bracketVersion === bracketVersion &&
            manifest &&
            Array.isArray(manifest.fixtureIds),
          "draw_unavailable",
          409,
        );
        check(event!.bracketPublished !== true, "already_published", 409);
        const fixtureIds = manifest!.fixtureIds as string[];
        check(
          fixtureIds.length >= 1 &&
            fixtureIds.length <= 15 &&
            fixtureIds.every(validFixtureId) &&
            listing?.visibility === "public" &&
            listing.sport === sport &&
            listing.tournamentId === id,
          "inconsistent",
          409,
        );
        const matchRows = await load(
          ...fixtureIds.map((m) => root + "/matches/" + m),
        );
        const validMatches = matchRows.map((m, i) => {
          check(
            m &&
              m.id === fixtureIds[i] &&
              m.sport === sport &&
              m.tournamentId === id &&
              m.bracketVersion === bracketVersion,
            "inconsistent",
            409,
          );
          check(!hasStarted(m), "private_play_history", 409);
          return m;
        });
        const competitionStatus = computeCompetitionStatus(validMatches);
        const revision = integer(event!.revision, 1) + 1;
        for (const m of validMatches) {
          writes.push(
            create(root + "/publicFixtures/" + m.id, toPublicFixture(m)),
          );
        }
        writes.push(
          update(eventPath, {
            bracketPublished: true,
            competitionStatus,
            publishedFixtureCount: validMatches.length,
            revision,
            updatedAt: now,
          }),
          update(listingPath, {
            bracketPublished: true,
            bracketVersion,
            competitionStatus,
            publishedFixtureCount: validMatches.length,
            championName: event!.championName ?? null,
            runnerUpName: event!.runnerUpName ?? null,
            sourceRevision: revision,
            updatedAt: now,
          }),
        );
        const result = {
          id,
          revision,
          bracketVersion,
          publishedFixtureCount: validMatches.length,
          competitionStatus,
        };
        writes.push(
          create(receiptPath, {
            ...receiptScope(uid, sport, "tournament", id, id),
            command,
            fingerprint,
            result,
            createdAt: now,
          }),
          create("auditLogs/" + auditId, {
            uid,
            sport,
            target: eventPath,
            command,
            key,
            revision,
            previousRevision: revision - 1,
            createdAt: now,
          }),
        );
        await call(env, "commit", { transaction, writes });
        committed = true;
        return result;
      }

      // Match commands
      const matchPath = root + "/matches/" + id;
      const [profile, match, receipt] = await load(
        "users/" + uid,
        matchPath,
        receiptPath,
      );
      check(isActiveUser(profile), "forbidden", 403);
      check(
        match && match.sport === sport && match.schemaVersion === 2,
        "not_found",
        404,
      );
      const tournamentId = match!.tournamentId as string;
      check(validId(tournamentId), "inconsistent", 409);
      const eventPath = root + "/tournaments/" + tournamentId;
      const listingPath = "publicEvents/" + sport + "_" + tournamentId;
      const summaryPath = eventPath + "/fixtureSummaries/" + id;
      const publicPath = root + "/publicFixtures/" + id;
      const assignmentPath = matchPath + "/assignments/" + uid;
      const [event, myAssignment] = await load(eventPath, assignmentPath);
      check(
        event && event.sport === sport && event.schemaVersion === 2,
        "inconsistent",
        409,
      );
      requireAction(
        action,
        matchAccess(uid, sport, id, profile, event, match, myAssignment),
      );
      if (receipt) {
        check(
          receipt.fingerprint === fingerprint && receipt.command === command,
          "key_reused",
          409,
        );
        return receipt.result;
      }

      const published = event!.bracketPublished === true;
      if (action !== "schedule" && action !== "scorer")
        await requirePublished(load, event!, match!);
      const bracketVersion = integer(match!.bracketVersion, 1);
      const currentVersion = integer(match!.version, 1);
      let result: RecordData;
      let nextVersion = currentVersion + 1;

      if (action === "schedule") {
        keys(body, [
          "version",
          "bracketVersion",
          "startsAt",
          "endsAt",
          "playingArea",
        ]);
        check(
          integer(body.version, 1) === currentVersion &&
            integer(body.bracketVersion, 1) === bracketVersion,
          "stale",
          409,
        );
        check(
          !hasStarted(match!) &&
            (match!.status === "waiting" || match!.status === "ready"),
          "schedule_locked",
          409,
        );
        const startsAt = integer(body.startsAt, 1, 8640000000000000);
        const endsAt = integer(body.endsAt, 1, 8640000000000000);
        const { area, areaKey } = normalizeArea(body.playingArea);
        const schedulePath = eventPath + "/private/schedule";
        const [manifest, scheduleDoc] = await load(
          eventPath + "/draws/" + bracketVersion,
          schedulePath,
        );
        const fixtureIds = (manifest?.fixtureIds ?? []) as string[];
        check(
          fixtureIds.length >= 1 && fixtureIds.includes(id),
          "inconsistent",
          409,
        );
        const allMatches = await load(
          ...fixtureIds.map((fid) => root + "/matches/" + fid),
        );
        const matchesById = new Map<string, RecordData>();
        for (const [i, fid] of fixtureIds.entries()) {
          if (allMatches[i]) matchesById.set(fid, allMatches[i]!);
        }
        const existingIntervals = Array.isArray(scheduleDoc?.intervals)
          ? (scheduleDoc!.intervals as ScheduleInterval[])
          : [];
        const eventStartsAt =
          event!.startsAt instanceof Date ? +event!.startsAt : 0;
        validateScheduleChange({
          match: match!,
          matchId: id,
          startsAt,
          endsAt,
          area,
          areaKey,
          eventStartsAt,
          matchesById,
          existingIntervals,
        });
        const nextIntervals = [
          ...existingIntervals.filter((x) => x.matchId !== id),
          { matchId: id, startsAt, endsAt, area, areaKey },
        ];
        const nextScheduleDoc = {
          intervals: nextIntervals,
          revision: scheduleDoc ? integer(scheduleDoc.revision, 1) + 1 : 1,
          updatedAt: now,
        };
        const updatedMatch: RecordData = {
          ...match,
          scheduledTime: new Date(startsAt),
          endsAt: new Date(endsAt),
          playingArea: area,
          version: nextVersion,
          updatedAt: now,
        };
        matchesById.set(id, updatedMatch);
        const nextCompStatus = computeCompetitionStatus([
          ...matchesById.values(),
        ]);
        writes.push(
          update(matchPath, {
            scheduledTime: updatedMatch.scheduledTime,
            endsAt: updatedMatch.endsAt,
            playingArea: area,
            version: nextVersion,
            updatedAt: now,
          }),
          update(summaryPath, toFixtureSummary(updatedMatch)),
          scheduleDoc
            ? update(schedulePath, nextScheduleDoc)
            : create(schedulePath, nextScheduleDoc),
        );
        if (published) {
          writes.push(update(publicPath, toPublicFixture(updatedMatch)));
        }
        if (
          event!.competitionStatus !== nextCompStatus &&
          event!.competitionStatus !== "inProgress" &&
          event!.competitionStatus !== "completed"
        ) {
          writes.push(
            update(eventPath, {
              competitionStatus: nextCompStatus,
              updatedAt: now,
            }),
          );
          if (published) {
            writes.push(
              update(listingPath, {
                competitionStatus: nextCompStatus,
                updatedAt: now,
              }),
            );
          }
        }
        result = {
          id,
          version: nextVersion,
          bracketVersion,
          startsAt,
          endsAt,
          playingArea: area,
          competitionStatus: nextCompStatus,
        };
      } else if (action === "scorer") {
        keys(body, ["version", "scorerUid", "action"]);
        check(integer(body.version, 1) === currentVersion, "stale", 409);
        check(match!.status !== "finalized", "transition", 409);
        const targetUid = body.scorerUid;
        check(validId(targetUid), "invalid_fields", 422);
        const grantAction = body.action;
        check(
          grantAction === "assign" || grantAction === "revoke",
          "invalid_fields",
          422,
        );
        const targetGrantPath = matchPath + "/assignments/" + targetUid;
        const [targetProfile, existingGrant, candidate] = await load(
          "users/" + targetUid,
          targetGrantPath,
          eventPath + "/scorerCandidates/" + targetUid,
        );
        if (grantAction === "assign") {
          check(
            isActiveUser(targetProfile) &&
              (targetUid === uid || candidate?.uid === targetUid),
            "invalid_scorer",
            422,
          );
          const previous = match!.scorerUid;
          if (validId(previous) && previous !== targetUid) {
            const oldPath = matchPath + "/assignments/" + previous;
            const [old] = await load(oldPath);
            if (old)
              writes.push(
                update(oldPath, {
                  active: false,
                  revision: integer(old.revision, 1) + 1,
                  updatedAt: now,
                }),
              );
          }
        } else {
          check(match!.scorerUid === targetUid, "stale", 409);
        }
        const active = grantAction === "assign";
        const grantRevision = existingGrant
          ? integer(existingGrant.revision, 1) + 1
          : 1;
        const grantData = {
          uid: targetUid,
          sport,
          tournamentId,
          matchId: id,
          organizerUid: uid,
          active,
          revision: grantRevision,
          schemaVersion: 2,
          updatedAt: now,
        };
        const updatedScorerUid = active
          ? targetUid
          : match!.scorerUid === targetUid
            ? null
            : (match!.scorerUid ?? null);
        const updatedMatch: RecordData = {
          ...match,
          scorerUid: updatedScorerUid,
          version: nextVersion,
          updatedAt: now,
        };
        writes.push(
          existingGrant
            ? update(targetGrantPath, grantData)
            : create(targetGrantPath, grantData),
          update(matchPath, {
            scorerUid: updatedScorerUid,
            version: nextVersion,
            updatedAt: now,
          }),
          update(summaryPath, toFixtureSummary(updatedMatch)),
        );
        if (published)
          writes.push(update(publicPath, toPublicFixture(updatedMatch)));
        result = {
          id,
          version: nextVersion,
          scorerUid: updatedScorerUid,
          active,
          grantRevision,
        };
      } else if (action === "start") {
        check(
          (typeof __HOSTED__ === "undefined" && env.TEST_SCORING === "emulator") || hasLiveScoringEngine(sport),
          "scoring_unavailable",
          501,
        );
        keys(body, ["version"]);
        check(integer(body.version, 1) === currentVersion, "stale", 409);
        check(event!.competitionStatus !== "completed", "transition", 409);
        check(
          match!.status === "ready" && !hasStarted(match!),
          "not_ready",
          409,
        );
        const resolved = (match!.resolved ?? {}) as Record<
          string,
          ResolvedSide | null
        >;
        check(resolved.home && resolved.away, "not_ready", 409);
        check(match!.scheduledTime instanceof Date, "not_scheduled", 409);
        // Ensure predecessor matches (if any) are finalized.
        for (const side of ["home", "away"] as const) {
          const slot = match![side] as Slot;
          if (slot.kind === "winner") {
            const [pred] = await load(root + "/matches/" + slot.matchId);
            check(pred?.status === "finalized", "dependency_conflict", 409);
          }
        }
        const updatedMatch: RecordData = {
          ...match,
          status: "inProgress",
          startedAt: now,
          hasStarted: true,
          version: nextVersion,
          updatedAt: now,
        };
        writes.push(
          update(matchPath, {
            status: "inProgress",
            startedAt: now,
            hasStarted: true,
            version: nextVersion,
            updatedAt: now,
          }),
          update(summaryPath, toFixtureSummary(updatedMatch)),
        );
        if (published) {
          writes.push(update(publicPath, toPublicFixture(updatedMatch)));
        }
        if (event!.competitionStatus !== "inProgress") {
          writes.push(
            update(eventPath, {
              competitionStatus: "inProgress",
              updatedAt: now,
            }),
          );
          if (published) {
            writes.push(
              update(listingPath, {
                competitionStatus: "inProgress",
                updatedAt: now,
              }),
            );
          }
        }
        result = {
          id,
          version: nextVersion,
          status: "inProgress",
        };
      } else if (action === "resolveReview") {
        keys(body, ["version", "reason"]);
        check(integer(body.version, 1) === currentVersion, "stale", 409);
        check(
          match!.status === "review" &&
            event!.competitionStatus !== "completed",
          "transition",
          409,
        );
        check(match!.startedAt instanceof Date, "inconsistent", 409);
        const change = {
          status: "inProgress",
          hasStarted: true,
          resumedAt: now,
          reviewResolvedAt: now,
          reviewResolvedBy: uid,
          reviewResolution: text(body.reason, 300),
          reviewReason:null,
          reviewHistory:[...(Array.isArray(match!.reviewHistory)?match!.reviewHistory:[]),{reason:match!.reviewReason,at:match!.reviewedAt,resolution:text(body.reason,300),resolvedAt:now}].slice(-10),
          version: nextVersion,
          updatedAt: now,
        };
        const resumed = { ...match, ...change };
        writes.push(
          update(matchPath, change),
          update(summaryPath, toFixtureSummary(resumed)),
        );
        if (published)
          writes.push(update(publicPath, toPublicFixture(resumed)));
        result = { id, version: nextVersion, status: "inProgress" };
      } else if (action === "review") {
        keys(body, ["version", "reason"]);
        check(integer(body.version, 1) === currentVersion, "stale", 409);
        check(match!.status === "inProgress", "transition", 409);
        const reason = text(body.reason, 300);
        const updatedMatch: RecordData = {
          ...match,
          status: "review",
          reviewReason: reason,
          reviewCount: integer(match!.reviewCount ?? 0, 0) + 1,
          reviewedAt: now,
          version: nextVersion,
          updatedAt: now,
        };
        writes.push(
          update(matchPath, {
            status: "review",
            reviewReason: reason,
            reviewCount: integer(match!.reviewCount ?? 0, 0) + 1,
            reviewedAt: now,
            version: nextVersion,
            updatedAt: now,
          }),
          update(summaryPath, toFixtureSummary(updatedMatch)),
        );
        if (published) {
          writes.push(update(publicPath, toPublicFixture(updatedMatch)));
        }
        result = {
          id,
          version: nextVersion,
          status: "review",
        };
      } else {
        // finalize and correct require an authoritative scoring validator.
        // In non-test mode, explicitly return scoring_unavailable.
        if (typeof __HOSTED__ !== "undefined" || env.TEST_SCORING !== "emulator") {
          throw new Failure(501, "scoring_unavailable");
        }
        const isCorrect = action === "correct";
        if (isCorrect) {
          keys(body, ["version", "resultRevision", "reason", "outcome"]);
          check(event!.competitionStatus !== "completed", "transition", 409);
          check(match!.status === "finalized", "transition", 409);
          check(
            integer(body.version, 1) === currentVersion &&
              integer(body.resultRevision, 1) === match!.resultRevision,
            "stale",
            409,
          );
        } else {
          keys(body, ["version", "outcome"]);
          check(integer(body.version, 1) === currentVersion, "stale", 409);
          check(match!.status === "inProgress", "transition", 409);
        }
        const resolved = (match!.resolved ?? {}) as Record<
          string,
          ResolvedSide | null
        >;
        const home = resolved.home;
        const away = resolved.away;
        check(home && away, "not_ready", 409);
        const validated = validateOutcome(
          sport,
          event!.config as RecordData,
          body.outcome,
          home!,
          away!,
        );
        const winner = validated.winnerSide === "home" ? home! : away!;
        const loser = validated.loserSide === "home" ? home! : away!;
        const prevRev = integer(match!.resultRevision ?? 0, 0);
        const nextResultRev = prevRev + 1;
        const reason = isCorrect ? text(body.reason, 300) : null;
        const resultDocPath = matchPath + "/results/" + nextResultRev;
        const updatedMatch: RecordData = {
          ...match,
          status: "finalized",
          score: validated.score,
          scoreSummary: validated.summary,
          outcome: validated.outcome,
          winnerSide: validated.winnerSide,
          winnerName: winner.teamName,
          loserSide: validated.loserSide,
          loserName: loser.teamName,
          resultRevision: nextResultRev,
          version: nextVersion,
          finalizedAt: match!.finalizedAt ?? now,
          updatedAt: now,
        };
        writes.push(
          create(resultDocPath, {
            revision: nextResultRev,
            supersedes: isCorrect ? prevRev : null,
            reason,
            actorUid: uid,
            sport,
            matchId: id,
            winnerSide: validated.winnerSide,
            winnerTeamId: winner.teamId,
            score: validated.score,
            summary: validated.summary,
            outcome: validated.outcome,
            inputVersion: currentVersion,
            simulated: true,
            createdAt: now,
          }),
          update(matchPath, {
            status: "finalized",
            score: validated.score,
            scoreSummary: validated.summary,
            outcome: validated.outcome,
            winnerSide: validated.winnerSide,
            winnerName: winner.teamName,
            loserSide: validated.loserSide,
            loserName: loser.teamName,
            resultRevision: nextResultRev,
            version: nextVersion,
            finalizedAt: updatedMatch.finalizedAt,
            updatedAt: now,
          }),
          update(summaryPath, toFixtureSummary(updatedMatch)),
        );
        if (published) {
          writes.push(update(publicPath, toPublicFixture(updatedMatch)));
        }

        const next = match!.next as { matchId: string; side: Side } | null;
        let championName: string | null = null;
        let runnerUpName: string | null = null;
        let competitionStatus = event!.competitionStatus as string;

        if (next) {
          const destPath = root + "/matches/" + next.matchId;
          const [dest] = await load(destPath);
          check(
            dest &&
              dest.sport === sport &&
              dest.tournamentId === tournamentId &&
              dest.bracketVersion === bracketVersion,
            "inconsistent",
            409,
          );
          await requirePublished(load, event!, dest!);
          const sourceSlot = dest![next.side] as Slot;
          check(
            sourceSlot.kind === "winner" && sourceSlot.matchId === id,
            "inconsistent",
            409,
          );
          const destResolved = {
            ...((dest!.resolved ?? {}) as Record<string, ResolvedSide | null>),
          };
          const existingSide = destResolved[next.side];
          if (isCorrect) {
            check(
              !hasStarted(dest!) &&
                (dest!.status === "waiting" || dest!.status === "ready"),
              "downstream_started",
              409,
            );
            check(
              existingSide?.sourceMatchId === id &&
                existingSide.sourceResultRevision === prevRev,
              "stale",
              409,
            );
          } else {
            check(
              existingSide === null || existingSide === undefined,
              "inconsistent",
              409,
            );
          }
          const advancedSide: ResolvedSide = {
            kind: "winner",
            seed: winner.seed,
            teamId: winner.teamId,
            teamName: winner.teamName,
            registrationId: winner.registrationId,
            rosterVersion: winner.rosterVersion,
            sourceMatchId: id,
            sourceResultRevision: nextResultRev,
          };
          destResolved[next.side] = advancedSide;
          const destStatus =
            destResolved.home && destResolved.away ? "ready" : "waiting";
          const destVersion = integer(dest!.version, 1) + 1;
          const updatedDest: RecordData = {
            ...dest,
            resolved: destResolved,
            status: destStatus,
            version: destVersion,
            updatedAt: now,
          };
          await checkAdvancement(load,root,eventPath,event!,updatedDest);
          
          writes.push(
            {
              update: {
                name: base + "/" + destPath,
                fields: encodeFields({
                  [`resolved`]: destResolved,
                  status: destStatus,
                  version: destVersion,
                  updatedAt: now,
                }),
              },
              updateMask: {
                fieldPaths: [
                  `resolved.${next.side}`,
                  "status",
                  "version",
                  "updatedAt",
                ],
              },
              currentDocument: { exists: true },
            },
            update(
              eventPath + "/fixtureSummaries/" + next.matchId,
              toFixtureSummary(updatedDest),
            ),
          );
          if (published) {
            writes.push(
              update(
                root + "/publicFixtures/" + next.matchId,
                toPublicFixture(updatedDest),
              ),
            );
          }
        } else {
          // Final match: verify all other matches are finalized.
          const [manifest] = await load(eventPath + "/draws/" + bracketVersion);
          const fixtureIds = (manifest?.fixtureIds ?? []) as string[];
          const otherIds = fixtureIds.filter((fid) => fid !== id);
          if (otherIds.length > 0) {
            const others = await load(
              ...otherIds.map((fid) => root + "/matches/" + fid),
            );
            check(
              others.every((m) => m?.status === "finalized"),
              "inconsistent",
              409,
            );
          }
          championName = winner.teamName;
          runnerUpName = loser.teamName;
          competitionStatus = "completed";
          writes.push(
            update(eventPath, {
              competitionStatus: "completed",
              championName,
              runnerUpName,
              completedAt: now,
              updatedAt: now,
            }),
          );
          if (published) {
            writes.push(
              update(listingPath, {
                competitionStatus: "completed",
                championName,
                runnerUpName,
                completedAt: now,
                updatedAt: now,
              }),
            );
          }
        }
        result = {
          id,
          version: nextVersion,
          resultRevision: nextResultRev,
          status: "finalized",
          winnerSide: validated.winnerSide,
          winnerName: winner.teamName,
          outcome: validated.outcome,
          competitionStatus,
          ...(championName ? { championName, runnerUpName } : {}),
        };
      }

      writes.push(
        create(receiptPath, {
          ...receiptScope(uid, sport, "match", id, tournamentId),
          command,
          fingerprint,
          result,
          createdAt: now,
        }),
        create("auditLogs/" + auditId, {
          uid,
          sport,
          target: matchPath,
          command,
          key,
          version: nextVersion,
          previousVersion: currentVersion,
          ...(["review", "resolveReview"].includes(action)
            ? { reason: body.reason }
            : {}),
          createdAt: now,
        }),
      );
      await call(env, "commit", { transaction, writes });
      committed = true;
      return result;
    } finally {
      if (!committed)
        await call(env, "rollback", { transaction }).catch(() => undefined);
    }
  };
}
