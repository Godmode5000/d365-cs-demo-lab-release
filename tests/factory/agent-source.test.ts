// Owner correction: agent source is scanned with an explicit, documented allowlist; no blanket exemption.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, cpSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadAllowlist, scanAgentText, sanitizeAgentText, validateAgentSource } from "../../factory/src/schema/agent-source.ts";
import { validatePackage } from "../../factory/src/schema/package.ts";
import { loadContract } from "../../factory/src/schema/scenario.ts";

const allow = loadAllowlist();
const j = (...p: string[]) => p.join(""); // synthetic samples assembled at run time (keeps the repo secret scanner quiet)
const TEMPLATE_GUID = allow.guids[0].value;
const rules = (rel: string, text: string) => scanAgentText(rel, text, allow).map(i => i.rule);

test("every allowlisted GUID has provenance and every placeholder is a contract binding", () => {
  for (const g of allow.guids) assert.ok(g.source.length > 10 && g.evidence.length > 5 && g.files.length > 0);
  const names = new Set(loadContract().bindings.map((b: any) => b.name));
  for (const p of allow.placeholders) assert.ok(names.has(p), p);
});
test("allowlisted template GUID passes only in its documented file", () => {
  assert.deepEqual(rules("agent/topics/EndofConversation.mcs.yml", `id: ${TEMPLATE_GUID}\n`), []);
  assert.ok(rules("agent/topics/Greeting.mcs.yml", `id: ${TEMPLATE_GUID}\n`).includes("agent-source:guid"));
});
test("any other GUID fails; the all-zero GUID is allowed", () => {
  assert.ok(rules("agent/topics/Greeting.mcs.yml", j("id: 3f2504e0-4f89-11d3", "-9a0c-0305e82c3301\n")).includes("agent-source:guid"));
  assert.deepEqual(rules("deploymentSettings.template.json", '"AadGroupId": "00000000-0000-0000-0000-000000000000"'), []);
});
test("URLs fail unless allowlisted", () => {
  assert.deepEqual(rules("connector/apiDefinition.swagger.json", '"authorizationUrl": "https://login.microsoftonline.com/common/oauth2/authorize"'), []);
  assert.ok(rules("agent/agent.mcs.yml", "see https://intranet.example.org/page").includes("agent-source:url"));
});
for (const [name, sample, rule] of [
  ["environment host", j("host: contosodev", ".crm4", ".dynamics.com"), "agent-source:dataverse-url"],
  ["tenant UPN", j("owner: admin@contosodemo", ".onmicrosoft", ".com"), "agent-source:tenant-upn"],
  ["connector API name", j("connectorId: /providers/x/apis/shared_demo-2dorders-", "5fd8eedc4d0daa13ab"), "agent-source:connector-api-name"],
  ["connection id", j("connection: 2246bdd3615448dc", "a2789bea5ee70df3"), "agent-source:connection-id"],
  ["Azure host", j("api: dl-demolab-x1y2", ".azurewebsites", ".net"), "agent-source:azure-host"],
  ["org unique name", j("org: org", "ab12cd34"), "agent-source:dataverse-org-name"],
] as const) test(`rejects ${name}`, () => assert.ok(rules("agent/agent.mcs.yml", sample).includes(rule), JSON.stringify(rules("agent/agent.mcs.yml", sample))));
test("unknown placeholder fails; allowlisted placeholders pass", () => {
  assert.deepEqual(rules("agent/connectionreferences.mcs.yml", "connectorId: /providers/Microsoft.PowerApps/apis/__CONNECTOR_API_NAME__"), []);
  assert.ok(rules("agent/agent.mcs.yml", "x: __TENANT_ID__").includes("agent-source:unknown-placeholder"));
});
test("publishedOn (generated state) fails and the sanitizer removes it idempotently", () => {
  const text = "displayName: X\npublishedOn: 2026-12-02T15:15:11.0000000Z\ntemplate: default-2.1.0\n";
  assert.ok(rules("agent/settings.mcs.yml", text).includes("agent-source:generated-state"));
  const clean = sanitizeAgentText(text, allow);
  assert.equal(clean, "displayName: X\ntemplate: default-2.1.0\n");
  assert.equal(sanitizeAgentText(clean, allow), clean);
  assert.deepEqual(rules("agent/settings.mcs.yml", clean), []);
});
test("disallowed file types in agent source fail", () => {
  const d = mkdtempSync(join(tmpdir(), "dl-as-")); writeFileSync(join(d, "tool.exe"), "MZ");
  assert.deepEqual(validateAgentSource(d, [{ path: "tool.exe", role: "agent-source" }]).map(i => i.rule), ["agent-source:file-type"]);
});
test("package validation runs the agent-source check (tampered copy with a GUID fails)", () => {
  const d = mkdtempSync(join(tmpdir(), "dl-pkg-")); cpSync("scenarios/retail-delayed-order-chat", d, { recursive: true });
  const f = join(d, "agent", "topics", "Greeting.mcs.yml");
  writeFileSync(f, readFileSync(f, "utf8") + j("\n# 3f2504e0-4f89-11d3", "-9a0c-0305e82c3301\n"));
  assert.ok(validatePackage(d).some(i => i.rule === "agent-source:guid" && i.path === "agent/topics/Greeting.mcs.yml"));
});
