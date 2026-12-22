import { createRemoteJWKSet, errors, jwtVerify } from "jose";
import { Failure } from "../core/store.ts";
import { projects } from "../config/environment.ts";
import { validId } from "../domain/draw.ts";
import { verifyFirebase, checkAccount } from "./google.ts";
import type { RequestMetrics } from "../core/metrics.ts";

const numbers: Record<string, string> = {
  [projects.staging]: "873498019005",
  [projects.production]: "811838786938",
};
const appKeys = createRemoteJWKSet(
  new URL("https://firebaseappcheck.googleapis.com/v1/jwks"),
  { timeoutDuration: 5000 },
);
type Limit = { limit(input: { key: string }): Promise<{ success: boolean }> };
async function consume(binding: unknown, key: string) {
  const limiter = binding as Limit;
  if (!limiter || typeof limiter.limit !== "function")
    throw new Failure(503, "limiter_unavailable");
  const result = await limiter.limit({ key });
  if (result?.success !== true) throw new Failure(429, "rate_limited");
}
const expensive =
  /\/(?:draw|void|amend|correct|correctionPreview|finalize|publishBracket)$/;
export function validateRequest(request: Request, url: URL) {
  if (url.protocol !== "https:" || url.href.length > 1024)
    throw new Failure(400, "invalid_request");
  if (!["GET", "POST", "PUT", "PATCH"].includes(request.method))
    throw new Failure(405, "invalid_method");
  if (request.headers.has("origin")) throw new Failure(403, "origin_denied");
  if (request.headers.has("content-encoding"))
    throw new Failure(415, "unsupported_encoding");
  if (
    request.body !== null &&
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
      "application/json"
  )
    throw new Failure(415, "json_required");
  if (Number(request.headers.get("content-length")) > 8192)
    throw new Failure(413, "too_large");
  if (url.search) {
    if (request.method !== "GET" || !url.pathname.endsWith("/history"))
      throw new Failure(400, "invalid_query");
    const seen = new Set<string>();
    for (const [key, value] of url.searchParams) {
      if (
        !["beforeSeq", "limit", "version"].includes(key) ||
        seen.has(key) ||
        !/^\d{1,10}$/.test(value)
      )
        throw new Failure(400, "invalid_query");
      seen.add(key);
    }
  }
}
export function identity(
  project: string,
  bindings: Record<string, unknown>,
  incoming: Request,
  metrics?: RequestMetrics,
) {
  return {
    async fetch(request: Request) {
      const number = numbers[project];
      const app = bindings.FIREBASE_ANDROID_APP_ID;
      if (
        !number ||
        typeof app !== "string" ||
        !app.startsWith("1:" + number + ":android:") ||
        !/^1:\d+:android:[a-f0-9]+$/.test(app)
      )
        throw new Failure(503, "app_unconfigured");
      const auth = request.headers.get("authorization")?.slice(7);
      const proof = incoming.headers.get("x-firebase-appcheck");
      if (!auth || auth.length > 8192 || !proof || proof.length > 8192)
        throw new Failure(401, "unauthenticated");
      try {
        await jwtVerify(proof, appKeys, {
          algorithms: ["RS256"],
          typ: "JWT",
          issuer: "https://firebaseappcheck.googleapis.com/" + number,
          audience: "projects/" + number,
          subject: app,
          requiredClaims: ["iat", "exp"],
          maxTokenAge: "7d",
        });
        const user = await verifyFirebase(auth, project);
        if (!validId(user.uid) || !user.verified)
          throw new Failure(403, "unverified");
        await consume(bindings.ACTOR_LIMIT, user.uid);
        if (expensive.test(new URL(incoming.url).pathname))
          await consume(bindings.REPLAY_LIMIT, user.uid);
        await checkAccount(
          project,
          bindings.FIREBASE_SERVICE_ACCOUNT_JSON as string,
          user,
          metrics,
        );
        return Response.json({ uid: user.uid, verified: true });
      } catch (e) {
        if (e instanceof Failure) throw e;
        if (e instanceof errors.JOSEError && !(e instanceof errors.JWKSTimeout))
          throw new Failure(401, "unauthenticated");
        throw new Failure(503, "identity_unavailable");
      }
    },
  };
}
export async function admit(
  request: Request,
  bindings: Record<string, unknown>,
) {
  await consume(
    bindings.EDGE_LIMIT,
    request.headers.get("cf-connecting-ip") || "unknown",
  );
}
