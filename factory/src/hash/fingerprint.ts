// HMAC binding fingerprint (ADR 0002, owner refinement 1). A change to any fingerprinted binding value changes the
// fingerprint and therefore the planHash, while the values themselves never leave this function. The key is a
// per-environment GitHub Environment secret; without it the fingerprint cannot be brute-forced from guessable values.
import { createHmac } from "node:crypto";
import { canonicalJson } from "./canonical.ts";

export class BindingKeyError extends Error {}
export class BindingValueError extends Error {
  readonly missing: string[];
  constructor(missing: string[]) { super(`Missing binding value(s): ${missing.join(", ")}`); this.missing = missing; }
}

export interface BindingFingerprint { fingerprint: string; keyId: string; names: string[] }

export const MIN_KEY_BYTES = 32;
const KEY_ID_LABEL = "dl-binding-key-id";

/** Parses the secret: hex, at least 32 bytes. Fails closed: never falls back to an unkeyed hash. */
export function parseFingerprintKey(secret: string | undefined): Buffer {
  if (!secret) throw new BindingKeyError("Binding fingerprint key is not configured (GitHub Environment secret)");
  const s = secret.trim();
  if (!/^[0-9a-fA-F]+$/.test(s) || s.length % 2 !== 0) throw new BindingKeyError("Binding fingerprint key must be hex-encoded");
  const key = Buffer.from(s, "hex");
  if (key.length < MIN_KEY_BYTES) throw new BindingKeyError(`Binding fingerprint key must be at least ${MIN_KEY_BYTES} bytes`);
  return key;
}

/** keyId: identifies the key (detects rotation) without revealing it. */
export const keyIdOf = (key: Buffer) => createHmac("sha256", key).update(KEY_ID_LABEL, "utf8").digest("hex").slice(0, 16);

export function fingerprintBindings(input: {
  key: Buffer; contractVersion: string; scenarioId: string; names: readonly string[]; values: Readonly<Record<string, string | undefined>>;
}): BindingFingerprint {
  if (input.key.length < MIN_KEY_BYTES) throw new BindingKeyError(`Binding fingerprint key must be at least ${MIN_KEY_BYTES} bytes`);
  const names = [...new Set(input.names)].sort();
  const missing = names.filter(n => !input.values[n]);
  if (missing.length) throw new BindingValueError(missing); // names only, never values
  const message = canonicalJson({
    contractVersion: input.contractVersion, scenarioId: input.scenarioId, bindings: names.map(n => [n, input.values[n]!]),
  });
  return {
    fingerprint: `hmac-sha256:${createHmac("sha256", input.key).update(message, "utf8").digest("hex")}`,
    keyId: keyIdOf(input.key),
    names,
  };
}
