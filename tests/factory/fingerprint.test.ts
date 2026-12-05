// Owner refinement 1 / M1-AC-13: HMAC binding fingerprint; values never leave; fails closed without a key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fingerprintBindings, parseFingerprintKey, BindingKeyError, BindingValueError, keyIdOf } from "../../factory/src/hash/fingerprint.ts";
import { canonicalJson } from "../../factory/src/hash/canonical.ts";
import { SYNTHETIC_BINDINGS, SYNTHETIC_KEY, OTHER_KEY } from "../tools/plan-helpers.ts";

const names = Object.keys(SYNTHETIC_BINDINGS);
const fp = (over: Partial<Parameters<typeof fingerprintBindings>[0]> = {}) => fingerprintBindings({
  key: parseFingerprintKey(SYNTHETIC_KEY), contractVersion: "1.0.0", scenarioId: "retail-delayed-order-chat", names, values: SYNTHETIC_BINDINGS, ...over });

test("missing, non-hex, odd-length or short keys fail closed", () => {
  for (const k of [undefined, "", "zz".repeat(32), "abc", "00".repeat(31)]) assert.throws(() => parseFingerprintKey(k), BindingKeyError, String(k));
  assert.equal(parseFingerprintKey(SYNTHETIC_KEY).length, 32);
});
test("deterministic, and independent of name order", () => {
  assert.deepEqual(fp(), fp({ names: [...names].reverse() }));
  assert.match(fp().fingerprint, /^hmac-sha256:[0-9a-f]{64}$/);
  assert.match(fp().keyId, /^[0-9a-f]{16}$/);
});
test("a different key gives a different fingerprint and keyId for the same values", () => {
  const other = fp({ key: parseFingerprintKey(OTHER_KEY) });
  assert.notEqual(other.fingerprint, fp().fingerprint);
  assert.notEqual(other.keyId, fp().keyId);
});
test("changing any single binding value changes the fingerprint", () => {
  for (const n of names) assert.notEqual(fp({ values: { ...SYNTHETIC_BINDINGS, [n]: SYNTHETIC_BINDINGS[n] + "x" } }).fingerprint, fp().fingerprint, n);
});
test("contract version and scenario id are bound into the fingerprint", () => {
  assert.notEqual(fp({ contractVersion: "1.0.1" }).fingerprint, fp().fingerprint);
  assert.notEqual(fp({ scenarioId: "other-scenario" }).fingerprint, fp().fingerprint);
});
test("it is not a plain hash: SHA-256 of the same message differs from the HMAC", () => {
  const message = canonicalJson({ contractVersion: "1.0.0", scenarioId: "retail-delayed-order-chat", bindings: [...names].sort().map(n => [n, SYNTHETIC_BINDINGS[n]]) });
  assert.notEqual(fp().fingerprint.slice(12), createHash("sha256").update(message).digest("hex"));
});
test("missing values are reported by name only, never echoing any value", () => {
  const values = { ...SYNTHETIC_BINDINGS, CONNECTION_ID: undefined, API_HOST: "" };
  try { fp({ values }); assert.fail("expected BindingValueError"); }
  catch (e) {
    assert.ok(e instanceof BindingValueError);
    assert.deepEqual(e.missing, ["API_HOST", "CONNECTION_ID"]);
    for (const v of Object.values(SYNTHETIC_BINDINGS)) assert.ok(!e.message.includes(v));
  }
});
test("output contains no binding value, nor a plain SHA-256 / base64 of any value", () => {
  const out = JSON.stringify(fp()) + keyIdOf(parseFingerprintKey(SYNTHETIC_KEY));
  for (const v of Object.values(SYNTHETIC_BINDINGS)) {
    assert.ok(!out.toLowerCase().includes(v.toLowerCase()), "raw value");
    assert.ok(!out.includes(createHash("sha256").update(v).digest("hex")), "sha256(value)");
    assert.ok(!out.includes(Buffer.from(v).toString("base64")), "base64(value)");
  }
});
