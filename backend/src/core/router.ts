import {
  authorizeReceipt,
  receiptScope,
} from "../authorization/operationAccess.ts";
import { readBody } from "./body.ts";
import {
  generateDraw,
  sports,
  validFixtureId,
  validId,
  type Sport,
  type Entrant,
} from "../domain/draw.ts";
import { toFixtureSummary, type ResolvedSide } from "../domain/competition.ts";
import { competition, isCompetitionRoute } from "../commands/competition.ts";
import {
  getScoringState,
  isLiveFinalizeOrCorrect,
  isScoringRoute,
  scoringCommand,
} from "../commands/scoring.ts";

import {
  Failure,
  base,
  call,
  create,
  encodeFields,
  read,
  type Env,
} from "./store.ts";
import { management } from "../commands/management.ts";
function randomIndex(bound: number) {
  const limit = 2 ** 32 - (2 ** 32 % bound);
  let value: number;
  do {
    value = crypto.getRandomValues(new Uint32Array(1))[0];
  } while (value >= limit);
  return value % bound;
}

async function attempt(
  env: Env,
  uid: string,
  sport: Sport,
  tournamentId: string,
  key: string,
) {
  const root = "sports/" + sport;
  const eventPath = root + "/tournaments/" + tournamentId;
  const receiptPath = root + "/operators/" + uid + "/operations/" + key;
  const { transaction } = await call<{ transaction: string }>(
    env,
    "beginTransaction",
    {},
  );
  let committed = false;
  try {
    const [profile, event, receipt, frozen] = await read(env, transaction, [
      "users/" + uid,
      eventPath,
      receiptPath,
      eventPath + "/private/drawInput",
    ]);
    if (
      profile?.accountStatus !== "active" ||
      profile.schemaVersion !== 2 ||
      profile.role !== "organizer" ||
      !Array.isArray(profile.approvedSports) ||
      !profile.approvedSports.includes(sport) ||
      event?.organizerUid !== uid ||
      event.sport !== sport ||
      event.schemaVersion !== 2
    ) {
      throw new Failure(403, "forbidden");
    }
    if (receipt) {
      if (receipt.eventPath !== eventPath || receipt.command !== "draw")
        throw new Failure(409, "key_reused");
      return receipt.result;
    }
    if (
      event.status !== "closed" ||
      event.drawStatus !== "ungenerated" ||
      event.format !== "singleElimination" ||
      event.feePaise !== 0 ||
      event.reservedCount !== 0
    )
      throw new Failure(409, "draw_unavailable");
    const ids = frozen?.registrationIds;
    if (
      !Array.isArray(ids) ||
      ids.length !== event.confirmedCount ||
      ids.length < 2 ||
      ids.length > 16 ||
      new Set(ids).size !== ids.length ||
      !ids.every(validId)
    )
      throw new Failure(422, "invalid_registrations");
    const rows = await read(
      env,
      transaction,
      ids.map((id) => root + "/registrations/" + id),
    );
    const entrants = rows.map((row, i) => {
      if (
        !row ||
        row.registrationId !== ids[i] ||
        !Array.isArray(frozen?.rosterVersions) ||
        frozen.rosterVersions.length !== ids.length ||
        frozen.rosterVersions[i] !== row.rosterVersion ||
        typeof row.teamName !== "string" ||
        !row.teamName.trim() ||
        row.schemaVersion !== 2 ||
        row.rulesVersion !== event.rulesVersion
      )
        throw new Failure(422, "invalid_registration_id");
      return row;
    }) as (Entrant & { teamName?: unknown })[];
    const entryMeta = new Map<
      string,
      { teamName: string; registrationId: string; rosterVersion: number }
    >(
      entrants.map((e) => [
        e.teamId,
        {
          teamName: (e.teamName as string).trim(),
          registrationId: e.registrationId,
          rosterVersion: e.rosterVersion,
        },
      ]),
    );
    let draw;
    try {
      draw = generateDraw(
        {
          sport,
          tournamentId,
          capacity: event.capacity as number,
          bracketVersion: 1,
          rulesVersion: event.rulesVersion as number,
          entrants,
        },
        randomIndex,
      );
    } catch {
      throw new Failure(422, "invalid_draw");
    }
    const now = new Date();
    const result = {
      sport,
      tournamentId,
      bracketVersion: 1,
      matchCount: draw.matches.length,
      competitionStatus: "drawn",
      bracketPublished: false,
    };
    const matchWrites = draw.matches.flatMap((m) => {
      const resolveSlot = (slot: typeof m.home): ResolvedSide | null => {
        if (slot.kind !== "team") return null;
        const meta = entryMeta.get(slot.teamId)!;
        return {
          kind: m.round === 1 ? "team" : "bye",
          seed: slot.seed,
          teamId: slot.teamId,
          teamName: meta.teamName,
          registrationId: meta.registrationId,
          rosterVersion: meta.rosterVersion,
          sourceMatchId: null,
          sourceResultRevision: null,
        };
      };
      const canonicalMatch = {
        ...m,
        schemaVersion: 2,
        visibility: "private",
        organizerUid: uid,
        scorerUid: null,
        hasStarted: false,
        startedAt: null,
        reviewCount: 0,
        timeZone: event.timeZone ?? null,
        resolved: { home: resolveSlot(m.home), away: resolveSlot(m.away) },
        endsAt: null,
        playingArea: null,
        score: null,
        scoreSummary: null,
        outcome: null,
        winnerSide: null,
        winnerName: null,
        loserSide: null,
        loserName: null,
        resultRevision: 0,
        createdAt: now,
        updatedAt: now,
      };
      return [
        create(root + "/matches/" + m.id, canonicalMatch),
        create(
          eventPath + "/fixtureSummaries/" + m.id,
          toFixtureSummary(canonicalMatch),
        ),
      ];
    });
    const nextRevision =
      typeof event.revision === "number" && Number.isSafeInteger(event.revision)
        ? event.revision + 1
        : 2;
    const writes = [
      create(eventPath + "/draws/1", draw.manifest),
      ...matchWrites,
      {
        update: {
          name: base + "/" + eventPath,
          fields: encodeFields({
            drawStatus: "committed",
            bracketVersion: 1,
            competitionStatus: "drawn",
            bracketPublished: false,
            matchCount: draw.matches.length,
            revision: nextRevision,
            updatedAt: now,
          }),
        },
        updateMask: {
          fieldPaths: [
            "drawStatus",
            "bracketVersion",
            "competitionStatus",
            "bracketPublished",
            "matchCount",
            "revision",
            "updatedAt",
          ],
        },
        currentDocument: { exists: true },
      },
      create(receiptPath, {
        ...receiptScope(uid, sport, "tournament", tournamentId, tournamentId),
        eventPath,
        fingerprint: "draw/" + tournamentId,
        command: "draw",
        result,
        createdAt: now,
      }),
      create(eventPath + "/audit/draw-1", { uid, command: "draw", key }),
    ];
    await call(env, "commit", { transaction, writes });
    committed = true;
    return result;
  } finally {
    if (!committed)
      await call(env, "rollback", { transaction }).catch(() => undefined);
  }
}

declare const __HOSTED__: boolean;
export default {
  async fetch(request: Request, env: Env) {
    try {
      const url = new URL(request.url);
      const parts = url.pathname.split("/").slice(1);
      const [prefix, sport, collection, id, action, extraSeq, extraAction] =
        parts;
      const isMatchPath =
        prefix === "sports" &&
        sports.includes(sport as Sport) &&
        collection === "matches" &&
        validFixtureId(id) &&
        ((parts.length === 5 && validId(action)) ||
          (parts.length === 7 &&
            action === "events" &&
            /^[1-9][0-9]{0,5}$/.test(extraSeq) &&
            (extraAction === "void" || extraAction === "amend")));
      if (
        prefix !== "sports" ||
        !sports.includes(sport as Sport) ||
        !(isMatchPath || parts.every(validId))
      )
        throw new Failure(404, "unknown_route");
      const draw =
        collection === "tournaments" && action === "draw" && parts.length === 5;
      const token = request.headers.get("authorization");
      if (!token?.startsWith("Bearer "))
        throw new Failure(401, "unauthenticated");
      const check = await env.IDENTITY.fetch(
        new Request("https://identity.internal/verify", {
          headers: { authorization: token },
        }),
      );
      if (!check.ok) throw new Failure(401, "unauthenticated");
      const { uid, verified } = (await check.json()) as {
        uid: string;
        verified: boolean;
      };
      if (!validId(uid) || verified !== true)
        throw new Failure(403, "unverified");
      if (
        collection === "matches" &&
        (action === "history" || action === "scoringState") &&
        parts.length === 5 &&
        request.method === "GET" &&
        (action === "history" || !url.search)
      ) {
        return Response.json(
          await getScoringState(
            env,
            uid,
            sport as Sport,
            id,
            action === "history" ? url.searchParams : undefined,
          ),
        );
      }
      if (
        collection === "operations" &&
        parts.length === 4 &&
        request.method === "GET" &&
        !url.search
      ) {
        const { transaction } = await call<{ transaction: string }>(
          env,
          "beginTransaction",
          {},
        );
        try {
          const [user, receipt] = await read(env, transaction, [
            "users/" + uid,
            "sports/" + sport + "/operators/" + uid + "/operations/" + id,
          ]);
          if (user?.accountStatus !== "active" || user.schemaVersion !== 2)
            throw new Failure(403, "forbidden");
          if (receipt)
            await authorizeReceipt(
              (...paths) => read(env, transaction, paths),
              user,
              uid,
              sport as Sport,
              receipt,
            );
          return Response.json(
            receipt
              ? {
                  state: "committed",
                  command: receipt.command,
                  result: receipt.result,
                  ...(receipt.fingerprint !== undefined
                    ? { fingerprint: receipt.fingerprint }
                    : {}),
                }
              : { state: "unknown" },
          );
        } finally {
          await call(env, "rollback", { transaction });
        }
      }
      const key = request.headers.get("idempotency-key");
      if (
        !validId(key) ||
        (draw && (request.body !== null || request.method !== "POST")) ||
        url.search
      )
        throw new Failure(400, "invalid_command");
      let command;
      if (!draw) {
        const text = await readBody(request);
        let body;
        try {
          body = JSON.parse(text);
        } catch {
          throw new Failure(400, "invalid_json");
        }
        if (!body || typeof body !== "object" || Array.isArray(body))
          throw new Failure(400, "invalid_json");
        const relPath = parts.slice(2);
        const useLiveScoring =
          isScoringRoute(request.method, relPath) ||
          (isLiveFinalizeOrCorrect(sport as Sport, request.method, relPath) &&
            !(
              typeof __HOSTED__ === "undefined" &&
              env.TEST_SCORING === "emulator" &&
              Object.hasOwn(body, "outcome")
            ));
        command = useLiveScoring
          ? await scoringCommand(
              env,
              uid,
              sport as Sport,
              key,
              request.method,
              relPath,
              body,
            )
          : isCompetitionRoute(request.method, relPath)
            ? await competition(
                env,
                uid,
                sport as Sport,
                key,
                request.method,
                relPath,
                body,
              )
            : await management(
                env,
                uid,
                sport as Sport,
                key,
                request.method,
                relPath,
                body,
              );
      }
      for (let i = 0; i < 3; i++) {
        try {
          const result = command
            ? await command()
            : await attempt(env, uid, sport as Sport, id, key);
          return Response.json(result);
        } catch (error) {
          if (!(error instanceof Failure) || error.message !== "conflict")
            throw error;
          // Jitter retries so contenders do not repeatedly acquire the same read locks together.
          if (i < 2)
            await new Promise((resolve) =>
              setTimeout(resolve, 40 + randomIndex(400 * (i + 1))),
            );
        }
      }
      throw new Failure(503, "retry_same_key");
    } catch (error) {
      const failure =
        error instanceof Failure ? error : new Failure(503, "unavailable");
      return Response.json(
        { error: failure.message },
        { status: failure.status },
      );
    }
  },
};
