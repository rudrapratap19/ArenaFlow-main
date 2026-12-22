import {
  createRemoteJWKSet,
  importPKCS8,
  jwtVerify,
  SignJWT,
  type JWTVerifyGetKey,
} from "jose";
import { documentRoot, Failure } from "../core/store.ts";
import type { RequestMetrics } from "../core/metrics.ts";
const keys = createRemoteJWKSet(
  new URL(
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
  ),
  { timeoutDuration: 5000 },
);
export async function verifyFirebase(
  token: string,
  project: string,
  getKey: JWTVerifyGetKey = keys,
) {
  const { payload: p } = await jwtVerify(token, getKey, {
    algorithms: ["RS256"],
    audience: project,
    issuer: "https://securetoken.google.com/" + project,
    requiredClaims: ["sub", "iat", "exp", "auth_time"],
  });
  const now = Math.floor(Date.now() / 1000);
  if (
    typeof p.sub !== "string" ||
    !p.sub ||
    p.sub.length > 128 ||
    p.aud !== project ||
    typeof p.iat !== "number" ||
    p.iat > now ||
    typeof p.auth_time !== "number" ||
    p.auth_time > now ||
    p.auth_time < 0
  )
    throw new Failure(401, "unauthenticated");
  return {
    authTime: p.auth_time,
    uid: p.sub,
    verified: p.email_verified === true,
  };
}
const endpoint = "https://oauth2.googleapis.com/token";
type Credential = { client_email: string; private_key: string };
let cached: { credential: string; token: string; until: number } | undefined;
async function accessToken(
  secret: string,
  scope: string,
  metrics?: RequestMetrics,
) {
  const credential = Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(scope + "\n" + secret),
      ),
    ),
  ).join("-");
  if (cached?.credential === credential && cached.until > Date.now())
    return cached.token;
  const account: Credential = JSON.parse(secret);
  const key = await importPKCS8(account.private_key, "RS256");
  const assertion = await new SignJWT({
    scope,
  })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(account.client_email)
    .setAudience(endpoint)
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(key);
  const res = await fetch(endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (metrics) metrics.tokenExchanges++;
  if (!res.ok) throw new Failure(503, "identity_unavailable");
  const data = (await res.json()) as {
    access_token: string;
    expires_in: number;
  };
  if (
    typeof data.access_token !== "string" ||
    !data.access_token ||
    !Number.isFinite(data.expires_in)
  )
    throw new Failure(503, "identity_unavailable");
  cached = {
    credential,
    token: data.access_token,
    until: Date.now() + 1000 * (Math.min(data.expires_in, 3600) - 90),
  };
  return cached.token;
}
const ALLOWED_QUERY_KEYS = new Set([
  "from",
  "where",
  "orderBy",
  "select",
  "startAt",
  "limit",
]);
const ALLOWED_ORDER_FIELDS = new Set([
  "registrationDeadline",
  "nextAttemptAt",
  "__name__",
]);
const ALLOWED_SELECT_FIELDS = new Set([
  "registrationDeadline",
  "status",
  "revision",
  "sport",
  "tournamentId",
  "kind",
  "nextAttemptAt",
]);
export function validateSchedulerQuery(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new Failure(400, "invalid_query");
  const sq = (raw as { structuredQuery?: Record<string, unknown> })
    .structuredQuery;
  if (!sq || typeof sq !== "object" || Array.isArray(sq))
    throw new Failure(400, "invalid_query");
  for (const key of Object.keys(sq)) {
    if (!ALLOWED_QUERY_KEYS.has(key)) throw new Failure(400, "invalid_query");
  }
  const from = sq.from as { collectionId?: string; allDescendants?: boolean }[];
  if (
    !Array.isArray(from) ||
    from.length !== 1 ||
    from[0]?.allDescendants !== true ||
    (from[0].collectionId !== "tournaments" &&
      from[0].collectionId !== "retries")
  )
    throw new Failure(403, "forbidden_query");
  if (sq.where !== undefined) {
    if (
      !sq.where ||
      typeof sq.where !== "object" ||
      Array.isArray(sq.where) ||
      !("compositeFilter" in (sq.where as Record<string, unknown>))
    )
      throw new Failure(400, "invalid_query");
  }
  if (sq.orderBy !== undefined) {
    const orderBy = sq.orderBy as {
      field?: { fieldPath?: string };
      direction?: string;
    }[];
    if (
      !Array.isArray(orderBy) ||
      orderBy.some(
        (o) =>
          o?.direction !== "ASCENDING" ||
          !o?.field?.fieldPath ||
          !ALLOWED_ORDER_FIELDS.has(o.field.fieldPath),
      )
    )
      throw new Failure(400, "invalid_query");
  }
  if (sq.select !== undefined) {
    const fields = (sq.select as { fields?: { fieldPath?: string }[] })?.fields;
    if (
      !Array.isArray(fields) ||
      fields.some(
        (f) => !f?.fieldPath || !ALLOWED_SELECT_FIELDS.has(f.fieldPath),
      )
    )
      throw new Failure(400, "invalid_query");
  }
  const limit = sq.limit;
  if (
    typeof limit !== "number" ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100
  )
    throw new Failure(400, "invalid_query_limit");
  return raw;
}
export function firestore(
  project: string,
  token: () => Promise<string>,
  allowedMethods: readonly string[] = [
    "beginTransaction",
    "batchGet",
    "commit",
    "rollback",
  ],
) {
  const root = "https://firestore.googleapis.com/v1/" + documentRoot(project);
  return {
    async fetch(request: Request) {
      const method = new URL(request.url).pathname.slice(1);
      if (!allowedMethods.includes(method))
        throw new Failure(503, "invalid_method");
      const body = await request.text();
      if (new TextEncoder().encode(body).length > 10 * 1024 * 1024)
        throw new Failure(413, "transaction_too_large");
      if (method === "runQuery") {
        validateSchedulerQuery(JSON.parse(body));
      }
      const res = await fetch(root + ":" + method, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + (await token()),
        },
        body,
      });
      if (res.status === 401) cached = undefined;
      return res;
    },
  };
}
const API_OAUTH_SCOPE =
  "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit";
export function googleStore(
  project: string,
  secret: string,
  metrics?: RequestMetrics,
) {
  return firestore(project, () => accessToken(secret, API_OAUTH_SCOPE, metrics));
}
export function schedulerStore(
  project: string,
  secret: string,
  metrics?: RequestMetrics,
) {
  return firestore(
    project,
    () =>
      accessToken(
        secret,
        "https://www.googleapis.com/auth/datastore",
        metrics,
      ),
    ["beginTransaction", "batchGet", "commit", "rollback", "runQuery"],
  );
}

export async function checkAccount(
  project: string,
  secret: string,
  user: { uid: string; authTime: number },
  metrics?: RequestMetrics,
) {
  if (metrics) metrics.authCalls++;
  const response = await fetch(
    "https://identitytoolkit.googleapis.com/v1/projects/" +
      project +
      "/accounts:lookup",
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: {
        authorization:
          "Bearer " + (await accessToken(secret, API_OAUTH_SCOPE, metrics)),
        "content-type": "application/json",
      },
      body: JSON.stringify({ localId: [user.uid] }),
    },
  );
  if (!response.ok) {
    if (response.status === 401) cached = undefined;
    throw new Failure(503, "identity_unavailable");
  }
  const { users } = (await response.json()) as {
    users?: {
      localId: string;
      disabled?: boolean;
      emailVerified?: boolean;
      validSince?: string;
    }[];
  };
  const current = users?.[0];
  if (
    !current ||
    users?.length !== 1 ||
    current.localId !== user.uid ||
    current.disabled ||
    !current.emailVerified
  )
    throw new Failure(403, "account_unavailable");
  if (
    !current.validSince ||
    !/^\d+$/.test(current.validSince) ||
    user.authTime < Number(current.validSince)
  )
    throw new Failure(401, "reauthenticate");
}
