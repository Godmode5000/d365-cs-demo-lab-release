// M1-AC-09: canonicalisation rules and order independence (property test, 1,000 seeded random objects).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { canonicalJson, contentHash, packageHash, CanonicalError } from "../../factory/src/hash/canonical.ts";

test("known vector: sorted keys, no whitespace, NFC, -0 as 0", () => {
  const v = { b: 1, a: [2, { d: -0, c: "é" }], "é": true };
  const expected = '{"a":[2,{"c":"é","d":0}],"b":1,"é":true}';
  assert.equal(canonicalJson(v), expected);
  assert.equal(contentHash(v), "sha256:" + createHash("sha256").update(expected, "utf8").digest("hex"));
});
test("golden hash vector is stable across releases", () => {
  assert.equal(contentHash({ scenario: "retail-delayed-order-chat", n: [1, 2.5, -3e-7], ok: true, none: null }),
    "sha256:" + createHash("sha256").update('{"n":[1,2.5,-3e-7],"none":null,"ok":true,"scenario":"retail-delayed-order-chat"}').digest("hex"));
});
test("keys sort by UTF-16 code unit (uppercase before lowercase, astral after BMP)", () => {
  assert.equal(canonicalJson({ b: 0, B: 0, a: 0, "\u{1F600}": 0, "～": 0 }), '{"B":0,"a":0,"b":0,"\u{1F600}":0,"～":0}');
});
test("array order is significant", () => {
  assert.notEqual(contentHash([1, 2]), contentHash([2, 1]));
});
for (const [name, v] of [["NaN", NaN], ["Infinity", Infinity], ["undefined value", { a: undefined }], ["bigint", 1n], ["function", () => 1],
  ["Date", new Date(0)], ["Map", new Map()], ["class instance", new (class X { y = 1 })()], ["symbol", Symbol("s")]] as [string, unknown][]) {
  test(`rejects ${name}`, () => assert.throws(() => canonicalJson(v), CanonicalError));
}
test("rejects keys that collide after NFC normalisation", () => {
  assert.throws(() => canonicalJson({ "é": 1, "é": 2 }), /duplicate key/);
});
test("packageHash ignores the editor-only $schema pointer", () => {
  assert.equal(packageHash({ $schema: "a", files: [] }), packageHash({ $schema: "b", files: [] }));
});

// --- property test ---------------------------------------------------------
function mulberry32(seed: number) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const rnd = mulberry32(20261202);
const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
function randomValue(depth: number): unknown {
  const r = rnd();
  if (depth > 3 || r < 0.35) return pick<unknown>([null, true, false, Math.floor(rnd() * 1e6) - 5e5, rnd() * 100, "DELAY-1001", "Größe", "é", ""]);
  if (r < 0.6) return Array.from({ length: Math.floor(rnd() * 4) }, () => randomValue(depth + 1));
  const o: Record<string, unknown> = {};
  for (let i = 0, n = Math.floor(rnd() * 6); i < n; i++) o[pick(["a", "b", "Z", "key", "name", "ü", "_x", "9"]) + i] = randomValue(depth + 1);
  return o;
}
function shuffleKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(shuffleKeys);
  if (v && typeof v === "object") {
    const entries = Object.entries(v).map(([k, x]) => [k, shuffleKeys(x)] as const);
    for (let i = entries.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [entries[i], entries[j]] = [entries[j], entries[i]]; }
    return Object.fromEntries(entries);
  }
  return v;
}
test("property: 1,000 random objects hash identically under key permutation and JSON round-trip", () => {
  for (let i = 0; i < 1000; i++) {
    const v = randomValue(0);
    const h = contentHash(v);
    assert.equal(contentHash(shuffleKeys(v)), h, `permutation changed hash at iteration ${i}`);
    assert.equal(contentHash(JSON.parse(JSON.stringify(v, null, 4))), h, `whitespace changed hash at iteration ${i}`);
  }
});
