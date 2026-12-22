import { test, after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { db, auth } from "../../tools/admin/review.mjs";
import {
  localServer,
  inspectRoster,
  expireEvent,
  expireDue,
} from "../src/local/server.mjs";
const server = localServer().listen(0, "127.0.0.1");
await once(server, "listening");
after(async () => {
  server.close();
  await db.terminate();
});
const configs = {
  football: { side: 5, squad: 12, halfMinutes: 15, tieBreak: "Penalties" },
  cricket: { side: 11, overs: 5, bowlerOvers: 1, tieBreak: "Super Over" },
  basketball: {
    side: 5,
    quarterMinutes: 10,
    overtimeMinutes: 5,
    foulLimit: 5,
    timeouts: 3,
  },
  volleyball: { side: 6, bestOf: 3, setTarget: 25, decider: 15, margin: 2 },
};
const roles = {
  football: "Goalkeeper",
  cricket: "Batter",
  basketball: "Guard",
  volleyball: "Setter",
};
async function user() {
  const email = crypto.randomUUID() + "@example.org",
    password = crypto.randomUUID();
  const { uid } = await auth.createUser({
    email,
    password,
    emailVerified: true,
  });
  await db.doc("users/" + uid).set({
    role: "organizer",
    approvedSports: Object.keys(configs),
    accountStatus: "active",
    schemaVersion: 2,
  });
  const r = await fetch(
    "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  return { uid, token: (await r.json()).idToken };
}
const owner = await user(),
  other = await user();
async function send(
  path,
  body,
  status = 200,
  method = "POST",
  key = crypto.randomUUID(),
  actor = owner,
) {
  const r = await fetch(
    "http://127.0.0.1:" + server.address().port + "/sports/" + path,
    {
      method,
      headers: {
        authorization: "Bearer " + actor.token,
        "idempotency-key": key,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
  const data = await r.json();
  if (status) assert.equal(r.status, status, path + JSON.stringify(data));
  return { ...data, http: r.status };
}
function draft(sport) {
  return {
    name: "Local cup",
    venue: "Pune",
    capacity: 8,
    timeZone: "Asia/Kolkata",
    config: configs[sport],
    registrationDeadline: Date.now() + 86400000,
    startsAt: Date.now() + 172800000,
  };
}
for (const sport of Object.keys(configs)) {
  const team = db.doc("sports/" + sport + "/teams/local");
  const path = sport + "/teams/local/players";
  const player = { displayName: "Jordan", jerseyNumber: 7, role: roles[sport] };
  test(sport + " stable identity, retry, edit, archive and reuse", async () => {
    await team.set({
      ownerUid: owner.uid,
      schemaVersion: 2,
      sport,
      status: "active",
      rosterVersion: 0,
      playerCount: 0,
    });
    await send(path, player, 403, "POST", "foreign", other);
    await send(path, { ...player, role: "Invalid" }, 422);
    const added = await send(path, player, 200, "POST", "add");
    assert.deepEqual(added, await send(path, player, 200, "POST", "add"));
    await send(path, { ...player, jerseyNumber: 3 }, 409, "POST", "add");
    const target = path + "/" + added.id;
    await send(
      target,
      { ...player, displayName: "Chris", revision: 1 },
      200,
      "PATCH",
    );
    await send(target, { ...player, revision: 1 }, 409, "PATCH");
    await send(
      target,
      { ...player, revision: 2, jerseyNumber: 11 },
      200,
      "PATCH",
    );
    const ref = team.collection("players").doc(added.id);
    assert.equal((await ref.get()).get("jerseyNumber"), 11);
    const second = await send(path, player);
    await send(target, { ...player, revision: 3 }, 409, "PATCH");
    assert.deepEqual(await inspectRoster(await team.get()), []);
    for (let i = 0; i < 2; i++)
      await send(target + "/archive", { revision: 3 }, 200, "POST", "archive");
    await send(target, { ...player, revision: 4 }, 409, "PATCH");
    assert.equal((await team.get()).get("playerCount"), 1);
    assert.equal((await ref.get()).get("status"), "archived");
    assert.notEqual(second.id, added.id);
    await send(path, { ...player, jerseyNumber: 11 });
    assert.deepEqual(await inspectRoster(await team.get()), []);
  });
  test(sport + " private draft through cancellation", async () => {
    const events = sport + "/tournaments";
    const payload = draft(sport);
    await send(events, { ...payload, feePaise: 10 }, 422);
    await send(events, { ...payload, timeZone: "Unknown" }, 422);
    await send(
      events,
      { ...payload, registrationDeadline: payload.startsAt },
      422,
    );
    const { id } = await send(events, payload);
    const route = events + "/" + id;
    const listing = db.doc("publicEvents/" + sport + "_" + id);
    assert.equal((await listing.get()).exists, false);
    await send(
      route,
      { ...payload, revision: 1, venue: "Mumbai" },
      200,
      "PATCH",
    );
    await send(route, { ...payload, revision: 1 }, 409, "PATCH");
    await send(
      route + "/publish",
      { revision: 2 },
      403,
      "POST",
      "other",
      other,
    );
    await send(route + "/open", { revision: 2 }, 409);
    for (let i = 0; i < 2; i++)
      await send(route + "/publish", { revision: 2 }, 200, "POST", "publish");
    const publicData = (await listing.get()).data();
    assert.equal(publicData.venue, "Mumbai");
    assert.equal(publicData.organizerUid, undefined);
    assert.deepEqual(publicData.config, payload.config);
    await send(route, { ...payload, revision: 3 }, 409, "PATCH");
    await send(route + "/open", { revision: 3 });
    await send(route + "/close", { revision: 4 });
    assert.equal((await listing.get()).get("status"), "closed");
    await send(route + "/cancel", { revision: 5, reason: "Weather" });
    assert.equal((await listing.get()).exists, false);
    assert.equal(
      (await db.doc("sports/" + route).get()).get("status"),
      "cancelled",
    );
  });
  for (const wrong of Object.keys(configs).filter((x) => x !== sport))
    test(sport + " rejects " + wrong + " settings", async () => {
      await send(sport + "/tournaments", draft(wrong), 422);
    });
}
test("concurrent jersey and last slot protection", async () => {
  const team = db.doc("sports/football/teams/local");
  const path = "football/teams/local/players";
  const player = { displayName: "Alex", role: "Forward", jerseyNumber: 12 };
  const race = async (numbers) =>
    Promise.all(
      numbers.map((n) => send(path, { ...player, jerseyNumber: n }, 0)),
    );
  assert.deepEqual(
    (await race([12, 12])).map((r) => r.http).sort(),
    [200, 409],
  );
  await team.update({ playerCount: 29 });
  assert.deepEqual(
    (await race([13, 14])).map((r) => r.http).sort(),
    [200, 409],
  );
  assert.equal((await team.get()).get("playerCount"), 30);
  assert.ok((await inspectRoster(await team.get())).includes("count mismatch"));
});
test("impossible bowling capacity and revoked organizer", async () => {
  await send(
    "cricket/tournaments",
    { ...draft("cricket"), config: { ...configs.cricket, side: 6, overs: 20 } },
    422,
  );
  await db.doc("users/" + owner.uid).update({ approvedSports: ["football"] });
  await send("cricket/tournaments", draft("cricket"), 403);
  await send("football/tournaments", draft("football"));
});

test("publishing and cancelling the same draft cannot both commit", async () => {
  const { id } = await send("football/tournaments", draft("football"));
  const path = "football/tournaments/" + id;
  const responses = await Promise.all([
    send(path + "/publish", { revision: 1 }, 0),
    send(path + "/cancel", { revision: 1, reason: "Schedule changed" }, 0),
  ]);
  assert.deepEqual(responses.map((r) => r.http).sort(), [200, 409]);
  const source = await db.doc("sports/" + path).get();
  const listing = await db.doc("publicEvents/football_" + id).get();
  assert.equal(source.get("revision"), 2);
  assert.equal(listing.exists, source.get("status") === "published");
});
test("opening rechecks deadline and closing remains possible after expiry", async () => {
  const { id } = await send("football/tournaments", draft("football"));
  const path = "football/tournaments/" + id;
  const ref = db.doc("sports/" + path);
  await send(path + "/publish", { revision: 1 });
  await ref.update({ registrationDeadline: new Date(Date.now() - 100) });
  await send(path + "/open", { revision: 2 }, 422);
  await ref.update({ registrationDeadline: new Date(Date.now() + 86400000) });
  await send(path + "/open", { revision: 2 });
  await ref.update({ registrationDeadline: new Date(Date.now() - 100) });
  await send(path + "/close", { revision: 3 });
  assert.equal((await ref.get()).get("status"), "closed");
});
test("participant can manage own roster while organizer commands remain protected", async () => {
  const profile = db.doc("users/" + other.uid);
  await profile.update({ role: "participant", approvedSports: [] });
  const path = "football/teams/participant";
  await db.doc("sports/" + path).set({
    sport: "football",
    ownerUid: other.uid,
    status: "active",
    playerCount: 0,
    rosterVersion: 0,
    schemaVersion: 2,
  });
  const player = { displayName: "Robin", role: "Forward", jerseyNumber: 2 };
  await send(path + "/players", player, 200, "POST", "first", other);
  await send(
    "football/tournaments",
    draft("football"),
    403,
    "POST",
    "forged",
    other,
  );
  await profile.update({ accountStatus: "suspended" });
  await send(path + "/players", player, 403, "POST", "first", other);
});

test("final place race, recovery, replacement, withdrawal, re-entry and draw", async () => {
  const third = await user();
  const event = await send("football/tournaments", {
    ...draft("football"),
    capacity: 2,
  });
  const path = "football/tournaments/" + event.id;
  const ref = db.doc("sports/" + path);
  const listing = db.doc("publicEvents/football_" + event.id);
  await send(path + "/publish", { revision: 1 });
  await send(path + "/open", { revision: 2 });
  const route = path + "/registrations";
  async function prepare(actor) {
    const team = db.doc("sports/football/teams/" + actor.uid);
    await team.set({
      ownerUid: actor.uid,
      name: "Club",
      sport: "football",
      status: "active",
      schemaVersion: 2,
      rosterVersion: 0,
      playerCount: 0,
    });
    const starters = [];
    for (let n = 1; n <= 5; n++)
      starters.push(
        (
          await send(
            "football/teams/" + actor.uid + "/players",
            {
              displayName: "Player " + n,
              role: n === 1 ? "Goalkeeper" : "Forward",
              jerseyNumber: n,
            },
            200,
            "POST",
            crypto.randomUUID(),
            actor,
          )
        ).id,
      );
    return {
      actor,
      key: crypto.randomUUID(),
      body: {
        team: { sport: "football", id: actor.uid },
        sourceRosterVersion: 5,
        rulesVersion: 1,
        selection: { starters, bench: [] },
      },
    };
  }
  const a = await prepare(owner),
    b = await prepare(await user()),
    c = await prepare(third);
  await db
    .doc("users/" + third.uid)
    .update({ role: "participant", approvedSports: [] });
  await send(
    route,
    { ...a.body, team: { ...a.body.team, sport: "cricket" } },
    422,
  );
  await send(route, { ...a.body, sourceRosterVersion: 4 }, 409);
  const first = await send(route, a.body);
  await send(route, a.body, 409);
  const racers = [b, c];
  const results = await Promise.all(
    racers.map((x) => send(route, x.body, 0, "POST", x.key, x.actor)),
  );
  assert.deepEqual(
    results.map((x) => x.http).sort(),
    [200, 409],
    JSON.stringify(results),
  );
  assert.equal(results.find((x) => x.http === 409).error, "full");
  const i = results.findIndex((x) => x.http === 200),
    win = racers[i];
  assert.deepEqual(
    await send(route, win.body, 200, "POST", win.key, win.actor),
    results[i],
  );
  const op = "football/operations/" + win.key;
  assert.equal(
    (await send(op, undefined, 200, "GET", win.key, win.actor)).result.id,
    results[i].id,
  );
  assert.equal((await send(op, undefined, 200, "GET")).state, "unknown");
  for (const doc of [ref, listing])
    assert.equal((await doc.get()).get("confirmedCount"), 2);
  for (const group of ["teams", "owners", "entries"])
    assert.equal((await ref.collection(group).get()).size, 2);
  const mine = route + "/" + first.id;
  const replacement = await send(
    mine + "/roster",
    { ...a.body, revision: 1 },
    200,
    "PUT",
  );
  assert.equal(replacement.rosterVersion, 2);
  assert.equal(
    (
      await db
        .collection("sports/football/registrations/" + first.id + "/versions")
        .get()
    ).size,
    2,
  );
  await send(mine + "/withdraw", { revision: 1, confirm: true }, 409);
  const withdrawalKey = crypto.randomUUID();
  await send(
    mine + "/withdraw",
    { revision: 2, confirm: true },
    200,
    "POST",
    withdrawalKey,
  );
  const recovered = await send(
    "football/operations/" + withdrawalKey,
    undefined,
    200,
    "GET",
  );
  assert.equal(recovered.result.status, "withdrawn");
  assert.equal(recovered.result.id, first.id);
  assert.equal((await listing.get()).get("confirmedCount"), 1);
  const again = await send(route, a.body);
  assert.notEqual(again.id, first.id);
  await send(mine + "/withdraw", { revision: 3, confirm: true }, 409);
  const closed = await send(path + "/close", {
    revision: (await ref.get()).get("revision"),
  });
  assert.equal(closed.lockedCount, 2);
  assert.equal((await listing.get()).get("confirmedCount"), 2);
  await send(
    route + "/" + again.id + "/withdraw",
    { revision: 2, confirm: true },
    409,
  );
  assert.equal((await send(path + "/draw", undefined)).matchCount, 1);
});

test("trusted expiry skips future events and closes overdue events once", async () => {
  const { id } = await send("football/tournaments", draft("football"));
  const path = "football/tournaments/" + id;
  await send(path + "/publish", { revision: 1 });
  await send(path + "/open", { revision: 2 });
  assert.equal(await expireEvent("football", id), false);
  await db
    .doc("sports/" + path)
    .update({ registrationDeadline: new Date(Date.now() - 1000) });
  await expireDue();
  assert.equal((await db.doc("sports/" + path).get()).get("status"), "closed");
  assert.equal(await expireEvent("football", id), false);
  await send(path + "/draw", undefined, 422);
});

for (const sport of Object.keys(configs))
  test(sport + " registration, isolation and locked snapshot", async () => {
    const host = await user();
    const issue = (p, body, status = 200) =>
      send(p, body, status, "POST", crypto.randomUUID(), host);
    const event = await issue(sport + "/tournaments", draft(sport));
    const path = sport + "/tournaments/" + event.id;
    await issue(path + "/publish", { revision: 1 });
    await issue(path + "/open", { revision: 2 });
    const root = "sports/" + sport;
    const team = db.doc(root + "/teams/" + host.uid);
    const side = configs[sport].side;
    const size =
      sport === "basketball" ? 30 : sport === "volleyball" ? 7 : side;
    const batch = db.batch();
    batch.set(team, {
      ownerUid: host.uid,
      schemaVersion: 2,
      sport,
      name: "Team",
      status: "active",
      playerCount: size,
      rosterVersion: size,
    });
    const ids = [];
    for (let i = 0; i < size; i++) {
      const role =
        sport === "football"
          ? i
            ? "Forward"
            : "Goalkeeper"
          : sport === "cricket"
            ? i
              ? "Bowler"
              : "Wicketkeeper"
            : sport === "volleyball"
              ? i === 6
                ? "Libero"
                : "Setter"
              : "Guard";
      const id = crypto.randomUUID();
      ids.push(id);
      batch.set(team.collection("players").doc(id), {
        sport,
        status: "active",
        schemaVersion: 2,
        displayName: "Player " + i,
        role,
        jerseyNumber: i + 1,
      });
      batch.set(team.collection("jerseyNumbers").doc(String(i + 1)), {
        playerId: id,
      });
    }
    await batch.commit();
    const selection = { starters: ids.slice(0, side), bench: ids.slice(side) };
    if (sport === "cricket")
      Object.assign(selection, {
        captain: ids[0],
        keeper: ids[0],
        bowlers: ids.slice(1, 6),
      });
    if (sport === "volleyball") selection.libero = ids[6];
    const payload = {
      sourceRosterVersion: size,
      rulesVersion: 1,
      selection,
      team: { sport, id: host.uid },
    };
    for (const other of Object.keys(configs))
      if (other !== sport)
        await issue(
          path + "/registrations",
          { ...payload, team: { sport: other, id: host.uid } },
          422,
        );
    const result = await issue(path + "/registrations", payload);
    const snapshot = db.doc(
      root + "/registrations/" + result.id + "/versions/1",
    );
    await team.collection("players").doc(ids[0]).update({ status: "archived" });
    const before = (await snapshot.get()).data();
    assert.equal(before.players.length, size);
    assert.deepEqual(before.selection, selection);
    const closed = await issue(path + "/close", { revision: 4 });
    assert.equal(closed.drawReady, false);
    assert.deepEqual((await snapshot.get()).data(), before);
    assert.equal((await snapshot.parent.parent.get()).get("locked"), true);
    await issue(path + "/draw", undefined, 422);
  });

for (const count of [3, 5, 8, 16])
  test("close and draw " + count + " teams", async () => {
    const host = await user();
    const issue = (p, b, status = 200) =>
      send(p, b, status, "POST", crypto.randomUUID(), host);
    const { id } = await issue("basketball/tournaments", {
      ...draft("basketball"),
      capacity: 16,
    });
    const path = "basketball/tournaments/" + id;
    await issue(path + "/publish", { revision: 1 });
    await issue(path + "/open", { revision: 2 });
    const root = "sports/basketball/";
    const parent = db.doc("sports/" + path);
    const batch = db.batch();
    const ids = Array.from({ length: count }, () => crypto.randomUUID());
    batch.update(parent, { confirmedCount: count });
    batch.update(db.doc("publicEvents/basketball_" + id), {
      confirmedCount: count,
    });
    batch.set(parent.collection("private").doc("registrationState"), {
      registrationIds: ids,
      revision: count,
    });
    const players = Array.from({ length: 30 }, (_, i) => ({
      playerId: crypto.randomUUID(),
      displayName: "P".repeat(80),
      jerseyNumber: i + 1,
      role: "Guard",
    }));
    const selection = {
      starters: players.slice(0, 5).map((p) => p.playerId),
      bench: players.slice(5).map((p) => p.playerId),
    };
    for (const registrationId of ids) {
      const ref = db.doc(root + "registrations/" + registrationId);
      const version = {
        registrationId,
        sport: "basketball",
        schemaVersion: 2,
        rosterVersion: 1,
        sourceRosterVersion: 30,
        rulesVersion: 1,
      };
      const summary = {
        sport: "basketball",
        schemaVersion: 2,
        selectedCount: 30,
        locked: false,
        status: "confirmed",
        teamName: "Club",
      };
      batch.set(ref, {
        ...version,
        ...summary,
        teamId: registrationId,
        ownerUid: registrationId,
        tournamentId: id,
        revision: 1,
      });
      batch.set(ref.collection("versions").doc("1"), {
        ...version,
        players,
        selection,
      });
      batch.set(parent.collection("entries").doc(registrationId), summary);
      for (const key of ["owners", "teams"])
        batch.set(parent.collection(key).doc(registrationId), {
          registrationId,
        });
    }
    await batch.commit();
    const start = performance.now();
    assert.equal(
      (await issue(path + "/close", { revision: 3 })).lockedCount,
      count,
    );
    console.log(
      "closure",
      count,
      "elapsed ms",
      Math.round(performance.now() - start),
      "snapshot payload bytes",
      Buffer.byteLength(JSON.stringify({ players, selection })),
    );
    assert.equal(
      (await issue(path + "/draw", undefined)).matchCount,
      count - 1,
    );
  });

test("manual and scheduled close only create one frozen input", async () => {
  const { id } = await send("football/tournaments", draft("football"));
  const path = "football/tournaments/" + id;
  await send(path + "/publish", { revision: 1 });
  await send(path + "/open", { revision: 2 });
  const event = db.doc("sports/" + path);
  await event.update({ registrationDeadline: new Date(Date.now() - 1000) });
  const [manual, scheduled] = await Promise.all([
    send(path + "/close", { revision: 3 }, 0),
    expireEvent("football", id).catch((e) => {
      if (e.message !== "conflict") throw e;
      return false;
    }),
  ]);
  assert.equal(Number(manual.http === 200) + Number(scheduled), 1);
  assert.equal((await event.get()).get("revision"), 4);
  assert.equal(
    (await event.collection("private").doc("drawInput").get()).exists,
    true,
  );
});
