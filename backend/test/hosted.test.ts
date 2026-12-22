import test from "node:test";
import assert from "node:assert/strict";
import {
  generateKeyPair,
  exportJWK,
  exportPKCS8,
  SignJWT,
  jwtVerify,
} from "jose";
import staging from "../src/hosted/staging.ts";
import production from "../src/hosted/production.ts";
import {
  call,
  create,
  base,
  documentRoot,
  read,
  type Env,
} from "../src/core/store.ts";
import { readBody } from "../src/core/body.ts";
import { projects } from "../src/config/environment.ts";
const project = projects.staging;
const bindings = {
  ARENA_ENV: "staging",
  FIREBASE_PROJECT_ID: project,
  FIRESTORE_DATABASE_ID: "(default)",
};
const request = (path: string) => new Request("https://api.example" + path);
test("health is liveness only, version and project are explicit", async () => {
  const health = await staging.fetch(request("/health"), bindings);
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("cache-control"), "no-store");
  assert.ok(health.headers.get("x-request-id"));
  assert.equal(
    (await production.fetch(request("/health"), bindings)).status,
    503,
  );
  assert.equal(
    (await staging.fetch(request("/sports/football"), bindings)).status,
    404,
  );
  assert.equal(
    (await staging.fetch(request("/v1/sports/football"), bindings)).status,
    503,
  );
});
test("limits use actual UTF8 bytes", async () => {
  const post = (body: string) =>
    new Request("https://example.org", { method: "POST", body });
  assert.equal((await readBody(post("é".repeat(4096)))).length, 4096);
  await assert.rejects(readBody(post("é".repeat(4097))), /too_large/);
});
test("read and write paths are scoped per request and missing rows must be explicit", async () => {
  await Promise.all(
    [projects.staging, projects.production].map(async (project) => {
      const root = documentRoot(project);
      const env: Env = {
        project,
        IDENTITY: {
          fetch: async () => {
            throw Error();
          },
        },
        STORE: {
          fetch: async (req) => {
            const data = await req.json();
            if (req.url.endsWith("commit")) {
              assert.equal(data.writes[0].update.name, root + "/users/a");
              assert.equal(data.writes[1].delete, root + "/users/b");
              return Response.json({});
            }
            return Response.json([{ missing: root + "/users/a" }]);
          },
        },
      };
      await call(env, "commit", {
        writes: [create("users/a", {}), { delete: base + "/users/b" }],
      });
      await assert.rejects(
        call(env, "commit", { writes: [{ delete: "projects/other/users/b" }] }),
        /invalid_path/,
      );
      assert.deepEqual(await read(env, "tx", ["users/a"]), [undefined]);
      await assert.rejects(
        read(env, "tx", ["users/a", "users/b"]),
        /invalid_store_response/,
      );
    }),
  );
});
test("signed Firebase identity through hosted receipt lookup with simulated Google services", async (t) => {
  const keys = await generateKeyPair("RS256", { extractable: true });
  const jwk = {
    ...(await exportJWK(keys.publicKey)),
    kid: "test",
    alg: "RS256",
  };
  const email = "arenaflow-api@" + project + ".iam.gserviceaccount.com";
  const app = "1:873498019005:android:abcdef123456789";
  const account = {
    localId: "actor",
    emailVerified: true,
    disabled: false,
    validSince: "1",
  };
  let lookupFailure = false;
  let allowed = true;
  const limiter = { limit: async () => ({ success: allowed }) };
  let actorAllowed = true;
  let replayAllowed = true;
  const env = {
    ...bindings,
    FIREBASE_ANDROID_APP_ID: app,
    EDGE_LIMIT: limiter,
    ACTOR_LIMIT: { limit: async () => ({ success: actorAllowed }) },
    REPLAY_LIMIT: { limit: async () => ({ success: replayAllowed }) },
    FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
      project_id: project,
      type: "service_account",
      client_email: email,
      private_key: await exportPKCS8(keys.privateKey),
      token_uri: "https://ignored.invalid",
    }),
  };
  const calls: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://firebaseappcheck.googleapis.com/v1/jwks")
        return Response.json({ keys: [jwk] });
      if (
        url ===
        "https://identitytoolkit.googleapis.com/v1/projects/" +
          project +
          "/accounts:lookup"
      ) {
        if (lookupFailure)
          return new Response("provider internal details", { status: 500 });
        assert.equal(
          new Headers(init?.headers).get("authorization"),
          "Bearer fake",
        );
        assert.deepEqual(JSON.parse(String(init!.body)), {
          localId: ["actor"],
        });
        return Response.json({ users: [account] });
      }
      if (
        url ===
        "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"
      )
        return Response.json({ keys: [jwk] });
      if (url === "https://oauth2.googleapis.com/token") {
        const assertion = (init!.body as URLSearchParams).get("assertion")!;
        const jwt = await jwtVerify(assertion, keys.publicKey, {
          audience: url,
          issuer: email,
        });
        assert.equal(
          jwt.payload.scope,
          "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit",
        );
        return Response.json({ access_token: "fake", expires_in: 3600 });
      }
      const root = documentRoot(project);
      assert.equal(
        new Headers(init?.headers).get("authorization"),
        "Bearer fake",
      );
      assert.ok(
        url.startsWith("https://firestore.googleapis.com/v1/" + root + ":"),
      );
      const method = url.split(":").at(-1)!;
      calls.push(method);
      if (method === "beginTransaction")
        return Response.json({ transaction: "txn" });
      if (method === "batchGet") {
        const docs = JSON.parse(String(init!.body)).documents;
        assert.equal(docs[0], root + "/users/actor");
        assert.equal(
          docs[1],
          root + "/sports/football/operators/actor/operations/key",
        );
        return Response.json([
          { missing: docs[1] },
          {
            found: {
              name: docs[0],
              fields: {
                accountStatus: { stringValue: "active" },
                schemaVersion: { integerValue: "2" },
              },
            },
          },
        ]);
      }
      assert.equal(method, "rollback");
      return Response.json({});
    },
  );
  async function lookup(
    aud: string,
    verified = true,
    subject = app,
    replay = false,
    proofAge = 300,
  ) {
    const proof = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "test", typ: "JWT" })
      .setSubject(subject)
      .setAudience(["projects/873498019005"])
      .setIssuer("https://firebaseappcheck.googleapis.com/873498019005")
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + proofAge)
      .sign(keys.privateKey);
    const token = await new SignJWT({
      email_verified: verified,
      auth_time: Math.floor(Date.now() / 1000),
    })
      .setSubject("actor")
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setAudience(aud)
      .setIssuer("https://securetoken.google.com/" + project)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(keys.privateKey);
    return staging.fetch(
      new Request(
        "https://example.org/v1/sports/football/" +
          (replay ? "matches/id/finalize" : "operations/key"),
        {
          method: replay ? "POST" : "GET",
          headers: {
            authorization: "Bearer " + token,
            "X-Firebase-AppCheck": proof,
          },
        },
      ),
      env,
    );
  }
  assert.equal((await lookup(projects.production)).status, 401);
  assert.equal((await lookup(project, false)).status, 403);
  assert.equal((await lookup(project, true, app + "a")).status, 401);
  assert.equal((await lookup(project, true, app, false, -5)).status, 401);
  const savedApp = env.FIREBASE_ANDROID_APP_ID;
  env.FIREBASE_ANDROID_APP_ID = "";
  assert.equal((await lookup(project)).status, 503);
  env.FIREBASE_ANDROID_APP_ID = savedApp;
  account.emailVerified = false;
  assert.equal((await lookup(project)).status, 403);
  account.emailVerified = true;
  lookupFailure = true;
  const unavailable = await lookup(project);
  assert.equal(unavailable.status, 503);
  assert.deepEqual(await unavailable.json(), { error: "identity_unavailable" });
  lookupFailure = false;
  account.disabled = true;
  assert.equal((await lookup(project)).status, 403);
  account.disabled = false;
  account.validSince = String(Math.floor(Date.now() / 1000) + 300);
  assert.equal((await lookup(project)).status, 401);
  account.validSince = "1";
  allowed = false;
  const limited = await lookup(project);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "60");
  allowed = true;
  actorAllowed = false;
  assert.equal((await lookup(project)).status, 429);
  actorAllowed = true;
  replayAllowed = false;
  assert.equal((await lookup(project, true, app, true)).status, 429);
  replayAllowed = true;
  assert.deepEqual(calls, []);
  const response = await lookup(project);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { state: "unknown" });
  assert.deepEqual(calls, ["beginTransaction", "batchGet", "rollback"]);
});

test("native API rejects unsupported inputs before authorization", async () => {
  const path = "https://example.org/v1/sports/football/matches/id/history";
  for (const [req, status] of [
    [new Request(path, { method: "DELETE" }), 405],
    [new Request(path, { headers: { origin: "https://example.org" } }), 403],
    [new Request(path + "?limit=2&limit=4"), 400],
    [new Request(path + "?token=private"), 400],
    [new Request(path, { method: "POST", body: "test" }), 415],
    [new Request(path, { headers: { "content-encoding": "gzip" } }), 415],
  ] as const) {
    const res = await staging.fetch(req, bindings);
    assert.equal(res.status, status);
    assert.equal(res.headers.get("cache-control"), "no-store");
  }
});
test("JSON nesting limit ignores escaped strings", async () => {
  const body = JSON.stringify({ text: '"' + "[".repeat(100) });
  const post = (body: string) =>
    new Request("https://example.org", { method: "POST", body });
  assert.equal(await readBody(post(body)), body);
  await assert.rejects(
    readBody(post("[".repeat(25) + "]".repeat(25))),
    /invalid_json/,
  );
});
