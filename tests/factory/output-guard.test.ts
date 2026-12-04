// Owner correction 6: injection tests. A resolved binding value placed in each plan location must be caught.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { assertNoBindingValues, OutputSafetyError } from "../../factory/src/safety/output-guard.ts";
import { MIN_SENSITIVE_VALUE_LENGTH, BindingValueTooShortError } from "../../factory/src/safety/binding-values.ts";
import { buildPlan } from "../../factory/src/plan/plan.ts";
import { redactor } from "../../factory/src/evidence/redact.ts";
import { loadContract } from "../../factory/src/schema/scenario.ts";
import { inputs } from "../tools/plan-helpers.ts";
import { SYNTHETIC_BINDINGS } from "../tools/plan-helpers.ts";

const clean = () => JSON.parse(readFileSync("tests/fixtures/plan/expected-m0-sandbox.plan.json", "utf8"));
const v = SYNTHETIC_BINDINGS;
const caught = (doc: any, binding: string, pathRe: RegExp) =>
  assert.throws(() => assertNoBindingValues(doc, v), (e: any) => e instanceof OutputSafetyError && e.findings.some((f: any) => f.binding === binding && pathRe.test(f.path)));

test("the committed example plan passes the guard", () => assertNoBindingValues(clean(), v));
const injections: [string, (p: any) => void, string, RegExp][] = [
  ["action reason", p => { p.actions[0].reason += ` see ${v.DATAVERSE_URL}`; }, "DATAVERSE_URL", /actions\[0\]\.reason/],
  ["blocker", p => { p.blockers.push(`manual-drift: agent owned by ${v.RETAIL_AGENT_UPN}`); }, "RETAIL_AGENT_UPN", /blockers\[1\]/],
  ["warning", p => { p.warnings.push(`advisory: ${v.CONNECTION_ID}`); }, "CONNECTION_ID", /warnings\[0\]/],
  ["diff.desired", p => { p.actions[7].diff[0].desired = v.AZURE_TENANT_ID; }, "AZURE_TENANT_ID", /diff\[0\]\.desired/],
  ["diff.observed", p => { p.actions[7].diff[0].observed = { nested: [v.AZURE_SUBSCRIPTION_ID] }; }, "AZURE_SUBSCRIPTION_ID", /diff\[0\]\.observed\.nested\[0\]/],
  ["object key", p => { p.actions[7].diff[0].observed = { [v.CONNECTOR_API_NAME]: true }; }, "CONNECTOR_API_NAME", /\{key\}/],
  ["host form of a URL binding", p => { p.actions[0].reason += " host example.crm.dynamics.com"; }, "DATAVERSE_URL", /actions\[0\]\.reason/],
  ["upper-cased value", p => { p.actions[1].reason += ` ${v.MOCK_API_RESOURCE_GROUP.toUpperCase()}`; }, "MOCK_API_RESOURCE_GROUP", /actions\[1\]\.reason/],
  ["SHA-256 of a value", p => { p.actions[2].reason += ` ${createHash("sha256").update(v.RETAIL_AGENT_UPN).digest("hex")}`; }, "RETAIL_AGENT_UPN", /actions\[2\]\.reason/],
  ["base64 of a value", p => { p.actions[3].reason += ` ${Buffer.from(v.CONNECTION_ID).toString("base64")}`; }, "CONNECTION_ID", /actions\[3\]\.reason/],
  ["scenario metadata", p => { p.scenario.version = v.API_HOST; }, "API_HOST", /scenario\.version/],
];
for (const [name, inject, binding, path] of injections) test(`guard catches a leaked value in: ${name}`, () => { const p = clean(); inject(p); caught(p, binding, path); });
test("error names the binding and path, never the value", () => {
  const p = clean(); p.blockers.push(v.RETAIL_AGENT_UPN);
  try { assertNoBindingValues(p, v); assert.fail(); } catch (e: any) { assert.ok(!e.message.includes(v.RETAIL_AGENT_UPN)); assert.match(e.message, /RETAIL_AGENT_UPN/); }
});
// No leakage exception: values shorter than the minimum are rejected at resolution, everywhere they could be used.
test(`binding values shorter than ${MIN_SENSITIVE_VALUE_LENGTH} characters are rejected by planner, redactor and guard (names only)`, () => {
  const short = { ...v, MOCK_API_RESOURCE_GROUP: "rg-1" };
  for (const f of [() => buildPlan(inputs({ bindingValues: short })), () => redactor(loadContract(), short), () => assertNoBindingValues({}, short)]) {
    assert.throws(f, (e: any) => e instanceof BindingValueTooShortError && e.message.includes("MOCK_API_RESOURCE_GROUP") && !e.message.includes("rg-1"));
  }
  assertNoBindingValues({}, { ...v, MOCK_API_RESOURCE_GROUP: "x".repeat(MIN_SENSITIVE_VALUE_LENGTH) });
});
