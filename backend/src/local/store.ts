type Binding = { fetch: (request: Request) => Promise<Response> };
export type Env = {
  MODE: string;
  IDENTITY: Binding;
  STORE: Binding;
  TEST_SCORING?: string;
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
export const base = "projects/demo-arenaflow/databases/(default)/documents";
export class Failure extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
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
  const response = await env.STORE.fetch(
    new Request("https://local.invalid/" + method, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  if (!response.ok) {
    const error = (await response.json().catch(() => null)) as {
      error?: { status: string };
    } | null;
    if (
      response.status === 409 ||
      error?.error?.status === "FAILED_PRECONDITION"
    ) {
      throw new Failure(409, "conflict");
    }
    throw new Failure(503, "store_unavailable");
  }
  return (await response.json()) as T;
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
  return paths.map((p) => {
    const d = rows.find((r) => r.found?.name === base + "/" + p)?.found;
    return d ? fields(d.fields) : undefined;
  });
}
