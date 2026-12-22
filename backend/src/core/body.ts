import { Failure } from "./store.ts";
export async function readBody(request: Request) {
  const max = 8192;
  if (Number(request.headers.get("content-length")) > max)
    throw new Failure(413, "too_large");
  const reader = request.body?.getReader();
  if (!reader) return "";
  const bytes = new Uint8Array(max);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > max) {
        void reader.cancel().catch(() => {});
        throw new Failure(413, "too_large");
      }
      bytes.set(value, size);
      size += value.length;
    }
  } finally {
    reader.releaseLock();
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(0, size),
    );
    let depth = 0,
      quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted && c === "\\") {
        i++;
        continue;
      }
      if (c === '"') quoted = !quoted;
      if (!quoted) {
        if (c === "{" || c === "[") depth++;
        if (c === "}" || c === "]") depth--;
        if (depth > 24 || depth < 0) throw new Failure(400, "invalid_json");
      }
    }
    return text;
  } catch {
    throw new Failure(400, "invalid_json");
  }
}
