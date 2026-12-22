import {
  collectionBucket,
  type RequestMetrics,
} from "./metrics.ts";

type Binding = { fetch: (request: Request) => Promise<Response> };
export type Env = {
  project: string;
  IDENTITY: Binding;
  STORE: Binding;
  TEST_SCORING?: string;
  metrics?: RequestMetrics;
};
export type RecordData = Record<string, unknown>;
type Value = {
  timestampValue?: string;
  stringValue?: string;
  integerValue?: string;
  booleanValue?: boolean;
  arrayValue?: { values?: Value[] };
  mapValue?: { fields: Record<string, Value> };
  nullValue?: null;
};
type Doc = { name: string; fields: Record<string, Value>; updateTime: string };
export const base = "documents";
export class Failure extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export function decodeValue(v: Value): unknown {
  return decode(v);
}
export function decodeFields(data: Record<string, Value>): RecordData {
  return fields(data);
}
function decode(v: Value): unknown {
  if (v.timestampValue) return new Date(v.timestampValue);
  if (v.arrayValue) return (v.arrayValue.values ?? []).map(decode);
  if (v.mapValue) return fields(v.mapValue.fields ?? {});
  if (v.integerValue !== undefined) return Number(v.integerValue);
  return v.stringValue ?? v.booleanValue ?? null;
}
function fields(data: Record<string, Value>): RecordData {
  return Object.fromEntries(
    Object.entries(data).map(([key, v]) => [key, decode(v)]),
  );
}
function encode(v: unknown): Value {
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (v === null) return { nullValue: null };
  if (typeof v === "string") return { stringValue: v };
  if (typeof v === "boolean") return { booleanValue: v };
  if (Number.isSafeInteger(v)) return { integerValue: String(v) };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(encode) } };
  if (v && typeof v === "object")
    return { mapValue: { fields: encodeFields(v) } };
  throw new Failure(422, "invalid_record");
}
export function encodeFields(data: object) {
  return Object.fromEntries(
    Object.entries(data).map(([key, v]) => [key, encode(v)]),
  );
}
export function create(path: string, data: object) {
  return {
    update: { name: base + "/" + path, fields: encodeFields(data) },
    currentDocument: { exists: false },
  };
}
export async function call<T>(
  env: Env,
  method: string,
  body: object,
): Promise<T> {
  const scoped = scopeRequest(env.project, method, body);
  const payload = JSON.stringify(scoped);
  const metrics = env.metrics;
  const payloadBytes = metrics ? new TextEncoder().encode(payload).length : 0;
  let commitWriteCount = 0;
  if (metrics) {
    metrics.rpcCalls++;
    if (method === "beginTransaction") metrics.beginTransactionCalls++;
    else if (method === "batchGet") {
      metrics.batchGetCalls++;
      const rawDocs = (body as { documents?: string[] }).documents ?? [];
      const uniqDocs = (scoped as { documents?: string[] }).documents ?? [];
      metrics.requestedDocs += rawDocs.length;
      metrics.uniqueDocs += uniqDocs.length;
    } else if (method === "commit") {
      metrics.commitCalls++;
      metrics.commitBytes += payloadBytes;
      const writes = (
        body as {
          writes?: {
            update?: { name: string };
            delete?: string;
            currentDocument?: { exists?: boolean };
          }[];
        }
      ).writes ?? [];
      commitWriteCount = writes.length;
      metrics.attemptedWrites += commitWriteCount;
      for (const w of writes) {
        const op = w.delete
          ? "delete"
          : w.currentDocument?.exists === false
            ? "create"
            : "update";
        metrics.writesByOp[op]++;
        const bucket = collectionBucket(w.delete ?? w.update?.name ?? "");
        metrics.writesByCollection[bucket] =
          (metrics.writesByCollection[bucket] ?? 0) + 1;
      }
    } else if (method === "rollback") metrics.rollbackCalls++;
    else if (method === "runQuery") metrics.runQueryCalls++;
  }
  const response = await env.STORE.fetch(
    new Request("https://store.internal/" + method, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload,
    }),
  );
  if (!response.ok) {
    const error = (await response.json().catch(() => null)) as {
      error?: { status: string };
    } | null;
    if (
      error?.error?.status === "ABORTED" ||
      error?.error?.status === "ALREADY_EXISTS" ||
      (response.status === 409 && !error?.error?.status)
    ) {
      if (metrics) metrics.conflicts++;
      throw new Failure(409, "conflict");
    }
    if (error?.error?.status === "FAILED_PRECONDITION") {
      if (metrics) metrics.conflicts++;
      throw new Failure(409, "precondition_failed");
    }
    throw new Failure(503, "store_unavailable");
  }
  const raw = await response.text();
  if (metrics) {
    metrics.responseBytes += new TextEncoder().encode(raw).length;
    if (method === "commit") metrics.committedWrites += commitWriteCount;
  }
  return JSON.parse(raw) as T;
}
export async function read(env: Env, transaction: string, paths: string[]) {
  const rows = await call<{ found?: Doc; missing?: string }[]>(
    env,
    "batchGet",
    {
      transaction,
      documents: paths.map((p) => base + "/" + p),
    },
  );

  const expected = new Set(
    paths.map((path) => documentRoot(env.project) + "/" + path),
  );
  const results = new Map<string, RecordData | undefined>();
  for (const row of rows) {
    const name = row.found?.name ?? row.missing;
    if (!name || !expected.delete(name) || !!row.found === !!row.missing)
      throw new Failure(503, "invalid_store_response");
    if (env.metrics) {
      if (row.found) env.metrics.foundDocs++;
      else env.metrics.missingDocs++;
    }
    results.set(name, row.found ? fields(row.found.fields ?? {}) : undefined);
  }
  if (expected.size) throw new Failure(503, "invalid_store_response");
  return paths.map((path) =>
    results.get(documentRoot(env.project) + "/" + path),
  );
}
export function documentRoot(project: string) {
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project))
    throw new Failure(503, "invalid_project");
  return "projects/" + project + "/databases/(default)/documents";
}
type Write = { update?: { name: string }; delete?: string };
function scopeRequest(
  project: string,
  method: string,
  body: { documents?: string[]; writes?: Write[] },
) {
  const root = documentRoot(project);
  function qualify(path: string) {
    if (
      !path.startsWith(base + "/") ||
      path.split("/").some((p) => !p || p === "." || p === "..")
    )
      throw new Failure(503, "invalid_path");
    return root + path.slice(base.length);
  }
  if (method === "batchGet")
    return { ...body, documents: [...new Set(body.documents!.map(qualify))] };
  if (method === "commit")
    return {
      ...body,
      writes: body.writes!.map((w) => {
        if (w.update)
          return {
            ...w,
            update: { ...w.update, name: qualify(w.update.name) },
          };
        if (w.delete) return { ...w, delete: qualify(w.delete) };
        throw new Failure(503, "invalid_write");
      }),
    };
  if (method === "beginTransaction" || method === "rollback") return body;
  if (method === "runQuery") return body;
  throw new Failure(503, "invalid_method");
}
