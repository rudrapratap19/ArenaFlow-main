import { test, after } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { Miniflare } from "miniflare";
import { db, auth } from "../../tools/admin/review.mjs";
import { sample } from "./sample.ts";

const script = (
  await build({
    entryPoints: ["src/local/worker.ts"],
    bundle: true,
    format: "esm",
    write: false,
  })
).outputFiles[0].text;
let loseReply = false,
  conflicts = 0,
  clockOffset = 0;
const metrics = { calls: 0, bytes: 0, writes: 0, reads: 0 };
const config = {
  modules: true,
  script,
  compatibilityDate: "2025-06-01",
  bindings: { MODE: "emulator" },
  serviceBindings: {
    IDENTITY: async (request) => {
      try {
        const decoded = await auth.verifyIdToken(
          request.headers.get("authorization").slice(7),
        );
        const user = await auth.getUser(decoded.uid);
        if (user.disabled || decoded.exp * 1000 <= Date.now() + clockOffset)
          throw Error();
        return Response.json({
          uid: user.uid,
          verified: user.emailVerified && decoded.email_verified === true,
        });
      } catch {
        return new Response(null, { status: 401 });
      }
    },
    STORE: async (request) => {
      const method = new URL(request.url).pathname.slice(1);
      assert.ok(
        ["beginTransaction", "batchGet", "commit", "rollback"].includes(method),
      );
      const body = await request.text();
      metrics.calls++;
      metrics.bytes += Buffer.byteLength(body);
      if (method === "commit") {
        metrics.writes += JSON.parse(body).writes.length;
        if (conflicts > 0) {
          conflicts--;
          return Response.json(
            { error: { status: "ABORTED" } },
            { status: 409 },
          );
        }
      }
      if (method === "batchGet")
        metrics.reads += JSON.parse(body).documents.length;
      const response = await fetch(
        "http://127.0.0.1:8080/v1/projects/demo-arenaflow/databases/(default)/documents:" +
          method,
        {
          method: "POST",
          headers: {
            authorization: "Bearer owner",
            "content-type": "application/json",
          },
          body,
        },
      );
      const text = await response.text();
      if (response.ok && method === "commit" && loseReply) {
        loseReply = false;
        return new Response(null, { status: 503 });
      }
      if (!response.ok && response.status !== 409)
        console.error(method, response.status, text.slice(0, 150));
      return new Response(text, {
        status: response.status,
        headers: { "content-type": "application/json" },
      });
    },
  },
};
const worker =
  process.env.LOCAL_NODE_TEST === "1"
    ? await nodeRuntime()
    : new Miniflare(config);
async function nodeRuntime() {
  const { default: handler } = await import("../src/local/worker.ts");
  const env = {
    ...config.bindings,
    ...Object.fromEntries(
      Object.entries(config.serviceBindings).map(([k, fetch]) => [
        k,
        { fetch },
      ]),
    ),
  };
  return {
    dispatchFetch: (url, opts) => handler.fetch(new Request(url, opts), env),
    dispose: () => {},
  };
}
after(async () => {
  await worker.dispose();
  await db.terminate();
});
async function account(verified = true) {
  const email = crypto.randomUUID() + "@example.org",
    password = crypto.randomUUID();
  const { uid } = await auth.createUser({
    email,
    password,
    emailVerified: verified,
  });
  const response = await fetch(
    "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  const { idToken } = await response.json();
  assert.ok(idToken);
  await db.doc("users/" + uid).set({
    role: "organizer",
    approvedSports: ["football", "cricket", "basketball", "volleyball"],
    schemaVersion: 2,
    accountStatus: "active",
  });
  return { uid, token: idToken };
}
const owner = await account();
async function seed(sport, id, n = 5) {
  const batch = db.batch();
  const root = "sports/" + sport;
  const entries = sample(sport, n).entrants.map((e) => ({
    ...e,
    teamName: "Team " + e.teamId,
    schemaVersion: 2,
    rulesVersion: 1,
    tournamentId: id,
    registrationId: id + "-" + e.registrationId,
  }));
  for (const e of entries)
    batch.set(db.doc(root + "/registrations/" + e.registrationId), e);
  const ref = db.doc(root + "/tournaments/" + id);
  batch.set(ref, {
    sport,
    organizerUid: owner.uid,
    schemaVersion: 2,
    format: "singleElimination",
    capacity: 16,
    status: "closed",
    drawStatus: "ungenerated",
    confirmedCount: n,
    rulesVersion: 1,
    feePaise: 0,
    reservedCount: 0,
  });
  batch.set(ref.collection("private").doc("drawInput"), {
    rosterVersions: entries.map((e) => e.rosterVersion),
    registrationIds: entries.map((e) => e.registrationId),
  });
  await batch.commit();
  return ref;
}
async function command(sport, id, key, token = owner.token, body) {
  const r = await worker.dispatchFetch(
    "https://example.test/sports/" + sport + "/tournaments/" + id + "/draw",
    {
      method: "POST",
      headers: { authorization: "Bearer " + token, "idempotency-key": key },
      body,
    },
  );
  return { status: r.status, data: await r.json() };
}
test("maximum draw and warm replay", async () => {
  const ref = await seed("football", "large", 16);
  assert.equal((await ref.get()).get("registrationIds"), undefined);
  const cpu = process.cpuUsage();
  const start = performance.now();
  const result = await command("football", "large", "first");
  const elapsed = performance.now() - start;
  console.log(
    "local cold ms",
    Math.round(elapsed),
    "node CPU us (excludes workerd)",
    process.cpuUsage(cpu),
    "REST",
    metrics,
  );
  assert.equal(result.status, 200, JSON.stringify(result));
  assert.equal(result.data.matchCount, 15);
  const warm = performance.now();
  assert.deepEqual(await command("football", "large", "first"), result);
  console.log("local warm replay ms", Math.round(performance.now() - warm));
  assert.equal((await ref.collection("draws").get()).size, 1);
  assert.equal((await db.collection("sports/football/matches").get()).size, 15);
  assert.equal((await command("football", "large", "reroll")).status, 409);
  assert.equal((await command("football", "other", "first")).status, 403);
});
test("invalid identity, foreign owner, wrong sport and forged request", async () => {
  await seed("football", "auth");
  for (const [token, status] of [
    ["bad", 401],
    [(await account(false)).token, 403],
    [(await account()).token, 403],
  ]) {
    assert.equal(
      (await command("football", "auth", "auth", token)).status,
      status,
    );
  }
  assert.equal(
    (await command("football", "auth", "auth", owner.token, "{}")).status,
    400,
  );
  assert.equal((await command("tennis", "auth", "auth")).status, 404);
  assert.equal((await command("football", "auth", "first")).status, 409);
});
test("expired credentials and disabled accounts are refused", async () => {
  clockOffset = 7200000;
  try {
    assert.equal((await command("football", "auth", "expired")).status, 401);
  } finally {
    clockOffset = 0;
  }
  const disabled = await account();
  await auth.updateUser(disabled.uid, { disabled: true });
  assert.equal(
    (await command("football", "auth", "disabled", disabled.token)).status,
    401,
  );
});
test("open events and paid events cannot generate a free draw", async () => {
  const ref = await seed("cricket", "state");
  for (const change of [
    { status: "open" },
    { status: "closed", feePaise: 100 },
    { feePaise: 0, reservedCount: 1 },
  ]) {
    await ref.update(change);
    assert.equal((await command("cricket", "state", "state")).status, 409);
  }
  assert.equal((await ref.collection("draws").get()).empty, true);
});
test("malformed registration never creates a draw", async () => {
  const ref = await seed("cricket", "foreign");
  await db
    .doc("sports/cricket/registrations/foreign-reg-1")
    .update({ sport: "football" });
  assert.equal((await command("cricket", "foreign", "foreign")).status, 422);
  assert.equal((await ref.collection("draws").get()).empty, true);
});
test("retry bounded transaction conflicts and lost commit response", async () => {
  const ref = await seed("basketball", "retry");
  conflicts = 3;
  assert.equal((await command("basketball", "retry", "retry")).status, 503);
  assert.equal((await ref.collection("draws").get()).empty, true);
  conflicts = 1;
  loseReply = true;
  assert.equal((await command("basketball", "retry", "retry")).status, 503);
  assert.equal(loseReply, false);
  assert.equal((await command("basketball", "retry", "retry")).status, 200);
  assert.equal((await ref.collection("audit").get()).size, 1);
});
test("concurrent distinct draw keys commit once", async () => {
  const ref = await seed("volleyball", "race");
  const results = await Promise.all(
    ["left", "right"].map((k) => command("volleyball", "race", k)),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await ref.collection("draws").get()).size, 1);
  assert.equal(
    (await db.collection("sports/volleyball/matches").get()).size,
    4,
  );
});
test("two identical commands return the same committed receipt", async () => {
  const ref = await seed("cricket", "same");
  const results = await Promise.all(
    [1, 2].map(() => command("cricket", "same", "same")),
  );
  assert.equal(results[0].status, 200);
  assert.deepEqual(results[0], results[1]);
  assert.equal((await ref.collection("audit").get()).size, 1);
});
test("partial revocation and suspension apply to receipts too", async () => {
  const profile = db.doc("users/" + owner.uid);
  const { approvedSports, accountStatus } = (await profile.get()).data();
  try {
    await profile.update({ approvedSports: ["football"] });
    assert.equal((await command("basketball", "retry", "retry")).status, 403);
    assert.equal((await command("football", "large", "first")).status, 200);
    await profile.update({ accountStatus: "suspended" });
    assert.equal((await command("football", "large", "first")).status, 403);
  } finally {
    await profile.update({ approvedSports, accountStatus });
  }
});

test("missing roster pins fail before committing a draw", async () => {
  const event = await seed("cricket", "missing-pins");
  await event
    .collection("private")
    .doc("drawInput")
    .update({ rosterVersions: [] });
  assert.equal(
    (await command("cricket", "missing-pins", "unpinned")).status,
    422,
  );
  assert.equal((await event.collection("draws").get()).empty, true);
});
