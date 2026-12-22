import {
  authorizeReceipt,
  receiptScope,
} from "../authorization/operationAccess.ts";
import { type Sport } from "../domain/draw.ts";
import {
  draftInput,
  integer,
  keys,
  playerInput,
  requireValue as check,
  text,
} from "../domain/presets.ts";
import {
  base,
  call,
  create,
  encodeFields,
  read,
  type Env,
  type RecordData,
} from "../local/store.ts";

import { update, canonical } from "./shared.ts";
import { registrations } from "./registration.ts";
export async function management(
  env: Env,
  uid: string,
  sport: Sport,
  key: string,
  method: string,
  path: string[],
  body: RecordData,
) {
  const [collection, id, child, playerId, action] = path;
  const players = collection === "teams" && child === "players";
  const post = method === "POST",
    patch = method === "PATCH";
  const registration =
    collection === "tournaments" &&
    child === "registrations" &&
    ((post && path.length === 3) ||
      (path.length === 5 &&
        ((post && action === "withdraw") ||
          (method === "PUT" && action === "roster"))));
  const adding = post && (players ? path.length === 3 : path.length === 1);
  const editing = patch && (players ? path.length === 4 : path.length === 2);
  const archive = players && post && path.length === 5 && action === "archive";
  const transition =
    collection === "tournaments" &&
    post &&
    path.length === 3 &&
    ["publish", "open", "close", "cancel"].includes(child);
  check(
    (players || collection === "tournaments") &&
      (adding || editing || archive || transition || registration),
    "unknown_route",
    404,
  );
  const command = method + " " + path.join("/");
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(command + "\n" + canonical(body)),
  );
  // Arrays preserve order, while object keys are normalized for request retries.
  const fingerprint = Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const root = "sports/" + sport;
  const receiptPath = root + "/operators/" + uid + "/operations/" + key;
  const targetId = adding ? crypto.randomUUID() : players ? playerId : id;
  const parent = root + "/" + collection + "/" + (players ? id : targetId);
  const target = players ? parent + "/players/" + targetId : parent;
  const registrationId = registration ? (playerId ?? crypto.randomUUID()) : id;
  const auditId = crypto.randomUUID();
  return async () => {
    const { transaction } = await call<{ transaction: string }>(
      env,
      "beginTransaction",
      {},
    );
    let committed = false;
    try {
      const load = (...paths: string[]) => read(env, transaction, paths);
      const [profile, record, receipt] = await load(
        "users/" + uid,
        parent,
        receiptPath,
      );
      check(
        profile?.accountStatus === "active" && profile.schemaVersion === 2,
        "forbidden",
        403,
      );
      if (players) {
        check(
          record?.ownerUid === uid &&
            record.sport === sport &&
            record.schemaVersion === 2 &&
            record.status === "active",
          "forbidden",
          403,
        );
      } else {
        check(
          registration ||
            (profile.role === "organizer" &&
              Array.isArray(profile.approvedSports) &&
              profile.approvedSports.includes(sport)),
          "forbidden",
          403,
        );
        if (!adding)
          check(
            record &&
              (registration || record.organizerUid === uid) &&
              record.sport === sport &&
              record.schemaVersion === 2,
            "forbidden",
            403,
          );
      }
      if (receipt) {
        check(
          receipt.fingerprint === fingerprint && receipt.command === command,
          "key_reused",
          409,
        );
        if (registration)
          await authorizeReceipt(load, profile, uid, sport, receipt);
        return receipt.result;
      }
      const now = new Date(),
        writes: object[] = [];
      const common = { sport, schemaVersion: 2, updatedAt: now };
      let revision = 1;
      let outcome;
      if (registration || (transition && child === "close")) {
        if (!registration) {
          keys(body, ["revision"]);
          check(integer(body.revision, 1) === record!.revision, "stale", 409);
        }
        outcome = await registrations(
          load,
          writes,
          sport,
          id,
          record!,
          uid,
          registration ? (action ?? "register") : "close",
          registrationId,
          body,
          now,
        );
        revision = outcome.revision;
      } else if (players) {
        const team = record!;
        const count = integer(team.playerCount, 0, 30),
          version = integer(team.rosterVersion, 0);
        const fields = ["displayName", "role", "jerseyNumber"];
        keys(
          body,
          archive ? ["revision"] : adding ? fields : [...fields, "revision"],
        );
        const input = archive ? null : playerInput(sport, body);
        const slot = (jersey: number) => parent + "/jerseyNumbers/" + jersey;
        let old: number | undefined;
        if (adding) {
          check(count < 30, "team_full", 409);
          writes.push(
            create(target, {
              ...common,
              ...input,
              status: "active",
              revision,
              createdAt: now,
            }),
          );
        } else {
          const [player] = await load(target);
          check(
            player?.status === "active" &&
              player.sport === sport &&
              player.schemaVersion === 2 &&
              count > 0,
            "inactive_player",
            409,
          );
          check(integer(body.revision, 1) === player.revision, "stale", 409);
          revision = body.revision as number;
          revision++;
          old = integer(player.jerseyNumber, 1, 99);
          const [reservation] = await load(slot(old));
          check(reservation?.playerId === targetId, "roster_inconsistent", 409);
          if (old !== input?.jerseyNumber)
            writes.push({
              delete: base + "/" + slot(old),
              currentDocument: { exists: true },
            });
          writes.push(
            update(target, {
              ...(input ?? { status: "archived", archivedAt: now }),
              updatedAt: now,
              revision,
            }),
          );
        }
        if (input && old !== input.jerseyNumber) {
          const path = slot(input.jerseyNumber);
          const [taken] = await load(path);
          check(!taken, "jersey_taken", 409);
          writes.push(create(path, { playerId: targetId, updatedAt: now }));
        }
        writes.push(
          update(parent, {
            rosterVersion: version + 1,
            playerCount: count + (adding ? 1 : archive ? -1 : 0),
            updatedAt: now,
          }),
        );
      } else {
        const fields = [
          "name",
          "venue",
          "capacity",
          "timeZone",
          "config",
          "registrationDeadline",
          "startsAt",
        ];
        keys(
          body,
          transition
            ? child === "cancel"
              ? ["revision", "reason"]
              : ["revision"]
            : adding
              ? fields
              : [...fields, "revision"],
        );
        if (!adding) {
          check(integer(body.revision, 1) === record!.revision, "stale", 409);
          revision = integer(record!.revision, 1) + 1;
        }
        if (adding || editing) {
          check(adding || record!.status === "draft", "frozen", 409);
          const data = {
            ...draftInput(sport, body, now),
            revision,
            updatedAt: now,
          };
          writes.push(
            adding
              ? create(parent, {
                  ...data,
                  ...common,
                  organizerUid: uid,
                  status: "draft",
                  visibility: "private",
                  createdAt: now,
                  confirmedCount: 0,
                  reservedCount: 0,
                  feePaise: 0,
                  currency: "INR",
                  format: "singleElimination",
                  rulesVersion: 1,
                  drawStatus: "ungenerated",
                })
              : update(parent, data),
          );
        } else {
          const event = record!;
          const listing = "publicEvents/" + sport + "_" + id;
          const before = event.status;
          const status = (
            {
              publish: "published",
              open: "open",
              close: "closed",
              cancel: "cancelled",
            } as Record<string, string>
          )[child];
          const allowed =
            child === "cancel"
              ? ["draft", "published", "open", "closed"]
              : child === "publish"
                ? ["draft"]
                : child === "open"
                  ? ["published"]
                  : ["open"];
          check(
            allowed.includes(before as string) &&
              event.drawStatus === "ungenerated" &&
              event.reservedCount === 0 &&
              event.confirmedCount === 0,
            "transition",
            409,
          );
          if (child === "cancel") {
            writes.push(
              create(parent + "/private/management", {
                reason: text(body.reason, 300),
                cancelledAt: now,
              }),
            );
            writes.push({ delete: base + "/" + listing });
          } else {
            check(
              event.rulesVersion === 1 &&
                event.feePaise === 0 &&
                event.format === "singleElimination" &&
                event.currency === "INR",
              "invalid_settings",
            );
            const details = draftInput(
              sport,
              event,
              child === "close" ? new Date(0) : now,
            );
            const publicData = {
              ...common,
              ...details,
              tournamentId: id,
              sourceRevision: revision,
              visibility: "public",
              status,
              format: event.format,
              confirmedCount: 0,
              rulesVersion: 1,
              feePaise: 0,
            };
            writes.push({
              update: {
                name: base + "/" + listing,
                fields: encodeFields(publicData),
              },
              currentDocument: { exists: child !== "publish" },
            });
          }
          writes.push(
            update(parent, {
              revision,
              updatedAt: now,
              status,
              [status + "At"]: now,
            }),
          );
        }
      }
      const result = outcome ?? { id: targetId, revision };
      writes.push(
        create(receiptPath, {
          ...receiptScope(
            uid,
            sport,
            players ? "team" : registration ? "registration" : "tournament",
            players ? id : result.id,
            players ? null : registration ? id : result.id,
          ),
          command,
          fingerprint,
          result,
          createdAt: now,
        }),
        create("auditLogs/" + auditId, {
          uid,
          sport,
          target: registration
            ? root + "/registrations/" + registrationId
            : target,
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
    } finally {
      if (!committed)
        await call(env, "rollback", { transaction }).catch(() => undefined);
    }
  };
}
