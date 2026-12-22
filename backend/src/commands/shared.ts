import { base, encodeFields, type RecordData } from "../local/store.ts";
export function update(path: string, data: RecordData) {
  return {
    update: { name: base + "/" + path, fields: encodeFields(data) },
    updateMask: { fieldPaths: Object.keys(data) },
    currentDocument: { exists: true },
  };
}
export function canonical(v: unknown): string {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    return (
      "{" +
      Object.entries(v)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, x]) => JSON.stringify(k) + ":" + canonical(x))
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(v);
}
