// Canonical JSON and content hashing (ADR 0002). Deterministic across platforms and key order; fails loudly on values
// that JSON cannot represent unambiguously instead of silently dropping them.
import { createHash } from "node:crypto";

export class CanonicalError extends Error {}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

/**
 * Canonical JSON:
 * - only null, booleans, finite numbers, strings, arrays and plain objects (everything else throws);
 * - strings and object keys are Unicode NFC-normalised; two keys that collide after NFC throw;
 * - object keys sorted by UTF-16 code unit; arrays keep their order;
 * - numbers in ECMAScript shortest round-trip form, with -0 written as 0;
 * - no insignificant whitespace.
 */
export function canonicalJson(value: unknown, path = "$"): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean": return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) throw new CanonicalError(`${path}: non-finite number`);
      return Object.is(value, -0) ? "0" : JSON.stringify(value);
    case "string": return JSON.stringify(value.normalize("NFC"));
    case "object": {
      if (Array.isArray(value)) return `[${value.map((v, i) => canonicalJson(v, `${path}[${i}]`)).join(",")}]`;
      if (!isPlainObject(value)) throw new CanonicalError(`${path}: unsupported object type`);
      const entries = new Map<string, unknown>();
      for (const [k, v] of Object.entries(value)) {
        const nk = k.normalize("NFC");
        if (entries.has(nk)) throw new CanonicalError(`${path}: duplicate key after NFC normalisation`);
        if (v === undefined) throw new CanonicalError(`${path}.${nk}: undefined value`);
        entries.set(nk, v);
      }
      const keys = [...entries.keys()].sort(); // default sort = UTF-16 code unit order
      return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalJson(entries.get(k), `${path}.${k}`)}`).join(",")}}`;
    }
    default: throw new CanonicalError(`${path}: unsupported type ${typeof value}`);
  }
}

/** "sha256:" + hex SHA-256 of the UTF-8 canonical JSON. */
export function contentHash(value: unknown): string {
  return `sha256:${createHash("sha256").update(canonicalJson(value), "utf8").digest("hex")}`;
}

/** packageHash: canonical manifest without its editor-only `$schema` pointer. */
export function packageHash(manifest: Record<string, unknown>): string {
  const { $schema: _ignored, ...rest } = manifest;
  return contentHash(rest);
}
