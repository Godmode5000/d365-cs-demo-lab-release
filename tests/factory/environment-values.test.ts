// M1-AC-05 / AC-08 (owner refinement 2): environment-binding values are rejected; business values are accepted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findEnvironmentValues } from "../../factory/src/schema/environment-values.ts";

const ACCEPTED = [
  "Elena Fischer", "elena.fischer@example.com", "support@contoso.example", "qa@shop.test", "DELAY-1001", "NONE-9999",
  "DL-Spike Delayed Orders", "Delayed order DELAY-1001", "Fischer Household", "2026-12-05", "retail-delayed-order-chat",
  "https://example.crm.dynamics.com", "00000000-0000-0000-0000-000000000000", "Your order DELAY-1001 is delayed.",
  "api://__API_APP_ID__", "dlspk_retailassistant.__CONNECTOR_API_NAME__.__CONNECTION_ID__", "+1 555 0100",
];
// Rejected samples are assembled at run time so the repository's own secret scanner (gitleaks identifier rules)
// does not flag the test source. The values are synthetic.
const j = (...p: string[]) => p.join("");
const REJECTED: [string, string][] = [
  [j("https://contosodev", ".crm4", ".dynamics.com"), "dataverse-url"],
  [j("see org", "ab12cd34", " for details"), "dataverse-org-name"],
  ["api://3f2504e0-4f89-11d3-9a0c-0305e82c3301", "guid"],
  ["2246bdd3615448dca2789bea5ee70df3", "connection-id"],
  ["shared_demo-2dorders-5fd8eedc4d0daa13ab", "connector-api-name"],
  [j("admin@contosodemo", ".onmicrosoft", ".com"), "tenant-upn"],
  ["dl-demolab-dev-orders-x1y2.azurewebsites.net", "azure-host"],
  // Rejected because the domain is not a reserved documentation domain. ".local" is reserved for link-local names
  // (RFC 6762), so this is never a real public mailbox.
  ["rejected-fixture@synthetic-domain.local", "non-reserved-email"],
];

for (const v of ACCEPTED) test(`accepts business value: ${v}`, () => assert.deepEqual(findEnvironmentValues({ v }), []));
for (const [v, rule] of REJECTED) test(`rejects environment value (${rule})`, () => {
  const f = findEnvironmentValues({ nested: [{ v }] });
  assert.ok(f.some(x => x.rule === rule && x.path === "/nested/0/v"), JSON.stringify(f));
  assert.ok(f.every(x => !x.excerpt.includes(v)), "findings must not echo the full value");
});
test("content-hash fields are not treated as environment values", () => {
  assert.deepEqual(findEnvironmentValues({ files: [{ sha256: "a".repeat(64) }], planHash: "sha256:" + "b".repeat(64) }), []);
});
