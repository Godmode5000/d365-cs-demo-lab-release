// M1-AC-07 and owner refinement 1: the binding contract covers every binding, marks M0-B-dependent ones provisional,
// keys plan fingerprints with an HMAC secret, and contains no values.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadContract } from "../../factory/src/schema/scenario.ts";
import { findEnvironmentValues } from "../../factory/src/schema/environment-values.ts";

const contract = loadContract();
const byName = new Map<string, any>(contract.bindings.map((b: any) => [b.name, b]));

test("every binding in the M0-B binding table is in the contract", () => {
  const doc = readFileSync("docs/spikes/replication.md", "utf8");
  const table = doc.slice(doc.indexOf("## Environment-binding contract"), doc.indexOf("## Procedure"));
  const names = [...table.matchAll(/`([A-Z][A-Z0-9_]{2,})`/g)].map(m => m[1]);
  assert.ok(names.length >= 10);
  for (const n of names) assert.ok(byName.has(n), `${n} missing from contract`);
});
test("M0-B-dependent bindings are provisional", () => {
  for (const n of ["CONNECTOR_API_NAME", "CONNECTION_ID", "CONNECTOR_MI_SUBJECT"]) assert.equal(byName.get(n)?.provisional, true, n);
});
test("personal data is secret-only; discovered bindings say how they are discovered", () => {
  for (const b of contract.bindings) {
    if (b.sensitivity === "personal") assert.ok(["github-secret", "manual-then-secret"].includes(b.source), b.name);
    if (b.source === "discovered") assert.ok(b.discovery?.from && b.discovery?.field, b.name);
  }
});
test("plan fingerprint is HMAC-SHA256 keyed by a GitHub Environment secret that is not itself a binding", () => {
  assert.equal(contract.fingerprint.algorithm, "HMAC-SHA256");
  assert.ok(contract.fingerprint.minKeyBytes >= 32);
  assert.equal(byName.has(contract.fingerprint.keySecretName), false);
});
test("every binding is fingerprinted, so any binding change invalidates a plan", () => {
  for (const b of contract.bindings) assert.equal(b.fingerprinted, true, b.name);
});
test("the contract contains no environment values", () => {
  assert.deepEqual(findEnvironmentValues(contract), []);
});
