// WP3 plan model + owner corrections: golden plans, decision rules (AC-11), legacy adoption, drift severity,
// membership booleans, case-insensitive matching, fingerprint scope, hash sensitivity (AC-12), executability (AC-14),
// stale-plan rule, runtime output guard and no binding values anywhere (AC-13).
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { buildPlan, decide, verifyPlan, fingerprintScope, type ObservedSnapshot } from "../../factory/src/plan/plan.ts";
import { desiredResources } from "../../factory/src/plan/desired.ts";
import { validateSchema } from "../../factory/src/schema/validator.ts";
import { validateScenario } from "../../factory/src/schema/scenario.ts";
import { findEnvironmentValues } from "../../factory/src/schema/environment-values.ts";
import { BindingKeyError, BindingValueError } from "../../factory/src/hash/fingerprint.ts";
import { OutputSafetyError } from "../../factory/src/safety/output-guard.ts";
import { inputs, observed, SYNTHETIC_BINDINGS, OTHER_KEY } from "../tools/plan-helpers.ts";

const golden = (n: string) => JSON.parse(readFileSync(`tests/fixtures/plan/expected-${n}.plan.json`, "utf8"));
const allPlans: any[] = [];
const plan = (over = {}) => { const p = buildPlan(inputs(over)); allPlans.push(p); return p; };
const byKey = (p: any) => Object.fromEntries(p.actions.map((a: any) => [a.resourceKey, a]));
const snap = (resources: any[], capabilities: Record<string, boolean> = { "unified-routing": true, "omnichannel-chat": true, "copilot-studio": true, "azure-functions": true }): ObservedSnapshot =>
  ({ schemaVersion: "1.0", capabilities, resources });
const scenario = inputs().scenario;
const legacy = scenario.compatibility.legacyOwnership;
const desired = (key: string) => desiredResources(scenario).find(d => d.key === key)!;
const q = desired("delayed-orders-chat");
const qObs = (over: any = {}) => ({ kind: "queue", name: q.name, owned: true, ownerKey: q.key, fields: { name: q.name, type: "messaging", boundMembers: { RETAIL_AGENT_UPN: true } }, ...over });

// ---- golden example plans (AC-10) ----
for (const n of ["m0-sandbox", "empty"]) test(`golden: ${n} plan is reproduced exactly`, () => {
  assert.deepEqual(plan({ observed: observed(n) }), golden(n), "if intended, run: npm run test:update-golden");
});
test("golden plans validate against plan.schema.json", () => {
  for (const n of ["m0-sandbox", "empty"]) assert.deepEqual(validateSchema("plan", golden(n)).issues, []);
});
test("m0 sandbox: legacy-adopted configuration reused, agent useModelKnowledge drift BLOCKS the plan", () => {
  const p = golden("m0-sandbox"), by = byKey(p);
  for (const k of ["retail-bu", "retail-agents", "delayed-orders-chat", "delayed-order-cases", "order-api"]) {
    assert.equal(by[k].decision, "reuse-owned", k); assert.match(by[k].reason, /via m0-legacy marker/);
  }
  for (const k of ["retail-chat", "orders-connector"]) assert.equal(by[k].decision, "manual-present", k);
  assert.equal(by["retail-assistant"].decision, "manual-drift");
  assert.deepEqual(by["retail-assistant"].diff, [{ field: "useModelKnowledge", severity: "required", desired: false, observed: true }]);
  assert.equal(p.executable, false);
  assert.deepEqual(p.blockers.map((b: string) => b.split(":")[0]), ["manual-drift"]);
});
test("m0 sandbox after the admin fixes the agent: executable", () => {
  const o = observed("m0-sandbox"); (o.resources.find(r => r.kind === "agent")!.fields as any).useModelKnowledge = false;
  const p = plan({ observed: o });
  assert.equal(byKey(p)["retail-assistant"].decision, "manual-present");
  assert.equal(p.executable, true);
});

// ---- decision rules one-for-one (AC-11) ----
const cases: [string, ObservedSnapshot, string, string][] = [
  ["absent -> create", snap([]), "delayed-orders-chat", "create"],
  ["owned and equal -> reuse-owned", snap([qObs()]), "delayed-orders-chat", "reuse-owned"],
  ["owned and different -> update-owned", snap([qObs({ fields: { name: q.name, type: "records", boundMembers: { RETAIL_AGENT_UPN: true } } })]), "delayed-orders-chat", "update-owned"],
  ["same name, unowned -> conflict", snap([qObs({ owned: false, ownerKey: undefined })]), "delayed-orders-chat", "conflict"],
  ["owned under another key -> conflict", snap([qObs({ ownerKey: "other-key" })]), "delayed-orders-chat", "conflict"],
  ["duplicate names -> conflict", snap([qObs(), qObs()]), "delayed-orders-chat", "conflict"],
  ["manual present -> manual-present", snap([{ kind: "workstream", name: "DL-Spike Retail Chat", owned: false, fields: desired("retail-chat").fields }]), "retail-chat", "manual-present"],
  ["manual required drift -> manual-drift", snap([{ kind: "workstream", name: "DL-Spike Retail Chat", owned: false, fields: { ...desired("retail-chat").fields, fallbackQueue: "delayed-order-cases" } }]), "retail-chat", "manual-drift"],
  ["manual absent -> manual-missing", snap([]), "retail-chat", "manual-missing"],
  ["capability missing -> unsupported", snap([], { "unified-routing": false }), "delayed-orders-chat", "unsupported"],
];
for (const [name, s, key, expected] of cases) test(`decision: ${name}`, () => assert.equal(decide(desired(key), s, legacy).decision, expected));

// ---- correction 2: drift severity ----
test("advisory drift (display case of the name) is reported as a warning and does not block", () => {
  const o = observed("m0-sandbox");
  const ws = o.resources.find(r => r.kind === "workstream")!; ws.name = "dl-spike retail chat"; (ws.fields as any).name = "dl-spike retail chat";
  (o.resources.find(r => r.kind === "agent")!.fields as any).useModelKnowledge = false;
  const p = plan({ observed: o }), a = byKey(p)["retail-chat"];
  assert.equal(a.decision, "manual-present");
  assert.deepEqual(a.diff, [{ field: "name", severity: "advisory", desired: "DL-Spike Retail Chat", observed: "dl-spike retail chat" }]);
  assert.equal(p.executable, true);
  assert.deepEqual(p.warnings, ["advisory drift: workstream 'retail-chat': name"]);
});

// ---- correction 1: legacy ownership is explicit, marker + kind + exact name; never by name alone ----
const bu = desired("retail-bu");
const buObs = (over: any) => snap([{ kind: "businessUnit", name: bu.name, owned: true, ownerKey: "bu:retail-demo", fields: { name: bu.name }, ...over }]);
test("legacy: known marker + kind + exact name adopts the resource", () => assert.equal(decide(bu, buObs({}), legacy).decision, "reuse-owned"));
test("legacy: same name without the factory marker is NOT adopted", () => assert.equal(decide(bu, buObs({ owned: false, ownerKey: undefined }), legacy).decision, "conflict"));
test("legacy: a different marker is NOT adopted", () => assert.equal(decide(bu, buObs({ ownerKey: "bu:something-else" }), legacy).decision, "conflict"));
test("legacy: case-variant name is NOT adopted (exact name required)", () => {
  assert.equal(decide(bu, buObs({ name: bu.name.toUpperCase(), fields: { name: bu.name.toUpperCase() } }), legacy).decision, "conflict");
});
test("legacy: no map (non-legacy scenario) means no adoption", () => assert.equal(decide(bu, buObs({}), []).decision, "conflict"));
test("legacy: a scenario cannot invent markers or map them to another kind or name", () => {
  const s = structuredClone(scenario);
  s.compatibility.legacyOwnership[0] = { key: "retail-bu", kind: "businessUnit", name: "DL-Spike Retail Demo", marker: "bu:invented" };
  s.compatibility.legacyOwnership[1].name = "DL-Spike Other Team";
  s.compatibility.legacyOwnership[2].kind = "team";
  const rules = validateScenario(s).map(i => i.rule);
  for (const r of ["reference:legacy-unknown-marker", "reference:legacy-name", "reference:legacy-key"]) assert.ok(rules.includes(r), r);
});

// ---- correction 3: membership as booleans, no identities ----
test("missing bound member on an owned queue -> update-owned with a boolean diff only", () => {
  const a = decide(q, snap([qObs({ fields: { name: q.name, type: "messaging", boundMembers: { RETAIL_AGENT_UPN: false } } })]), legacy);
  assert.equal(a.decision, "update-owned");
  assert.deepEqual(a.diff, [{ field: "boundMembers", severity: "required", desired: { RETAIL_AGENT_UPN: true }, observed: { RETAIL_AGENT_UPN: false } }]);
});

// ---- correction 4: NFC, case-insensitive matching; preserved display case; multiple normalised matches conflict ----
test("names match case-insensitively and after NFC normalisation", () => {
  const n = "Café Orders", dq = { ...q, name: n, fields: { ...q.fields, name: n } };
  const a = decide(dq, snap([qObs({ name: "CAFÉ ORDERS", fields: { ...q.fields, name: "CAFÉ ORDERS" } })]), legacy);
  assert.equal(a.decision, "update-owned");
  assert.deepEqual(a.diff, [{ field: "name", severity: "advisory", desired: n, observed: "CAFÉ ORDERS" }]);
});
test("two records equal after normalisation are a conflict", () => {
  assert.equal(decide(q, snap([qObs(), qObs({ name: q.name.toUpperCase() })]), legacy).decision, "conflict");
});

// ---- correction 5: fingerprint scope covers every binding required by the resources present ----
test("fingerprint scope includes the Azure target bindings because the scenario has a mock API", () => {
  const names = fingerprintScope(scenario, inputs().contract);
  for (const n of ["AZURE_SUBSCRIPTION_ID", "MOCK_API_RESOURCE_GROUP"]) assert.ok(names.includes(n), n);
  assert.equal(names.length, 12);
  assert.deepEqual(golden("m0-sandbox").bindings.names, names);
});
test("the planner fingerprints implied bindings even if the author forgot to declare them", () => {
  const i = inputs(); i.scenario.bindings = i.scenario.bindings.filter((b: any) => b.name !== "MOCK_API_RESOURCE_GROUP");
  assert.ok(buildPlan(i).bindings.names.includes("MOCK_API_RESOURCE_GROUP"));
  assert.ok(validateScenario(i.scenario).some(x => x.rule === "reference:required-binding-undeclared"));
});
test("changing the Azure resource group invalidates an approved plan", () => {
  const v = verifyPlan(plan(), plan({ bindingValues: { ...SYNTHETIC_BINDINGS, MOCK_API_RESOURCE_GROUP: "example-orders-rg-2" } }));
  assert.equal(v.fresh, false); assert.ok(v.changed.includes("bindings.fingerprint"));
});

// ---- executability (AC-14) ----
test("conflict, manual-drift, manual-missing or unsupported make the plan non-executable with reasons", () => {
  const p = plan({ observed: observed("empty") });
  assert.equal(p.executable, false);
  assert.equal(p.blockers.length, 3);
  assert.ok(p.blockers.every((b: string) => b.startsWith("manual-missing: ")));
  assert.deepEqual(validateSchema("plan", p).issues, []);
});

// ---- hash sensitivity (AC-12) ----
const base = plan();
const changes: [string, () => any][] = [
  ["scenario field (queue name)", () => { const i = inputs(); i.scenario.resources.queues[0].name = "DL-Spike Delayed Orders 2"; return buildPlan(i); }],
  ["one binding value", () => plan({ bindingValues: { ...SYNTHETIC_BINDINGS, CONNECTION_ID: "example-connection-0002" } })],
  ["one observed field", () => { const o = observed("m0-sandbox"); (o.resources.find(r => r.kind === "agent")!.fields as any).webBrowsing = true; return plan({ observed: o }); }],
  ["observed membership boolean", () => { const o = observed("m0-sandbox"); (o.resources[1].fields as any).boundMembers.RETAIL_AGENT_UPN = false; return plan({ observed: o }); }],
  ["fingerprint key (rotation)", () => plan({ fingerprintKey: OTHER_KEY })],
  ["GitHub Environment", () => plan({ githubEnvironment: "replica" })],
  ["package manifest", () => { const i = inputs(); (i.manifest as any).factory.minVersion = "0.2.0"; return buildPlan(i); }],
];
for (const [name, f] of changes) test(`planHash changes when ${name} changes`, () => assert.notEqual(f().planHash, base.planHash));
test("planHash does not change with key order, whitespace or createdAt", () => {
  const i = inputs({ now: new Date("2030-01-01T00:00:00Z") });
  const reverseKeys = (v: any): any => Array.isArray(v) ? v.map(reverseKeys)
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reverseKeys(x)])) : v;
  i.scenario = JSON.parse(JSON.stringify(reverseKeys(i.scenario), null, 3));
  i.manifest = reverseKeys(i.manifest);
  i.observed = JSON.parse(JSON.stringify(i.observed, null, 8));
  assert.equal(buildPlan(i).planHash, base.planHash);
});

// ---- stale-plan rule ----
test("fresh: identical inputs verify", () => assert.deepEqual(verifyPlan(base, plan()), { fresh: true, tampered: false, changed: [] }));
for (const [name, f, part] of [
  ["binding value", () => plan({ bindingValues: { ...SYNTHETIC_BINDINGS, DATAVERSE_URL: "https://contoso.crm.dynamics.com" } }), "bindings.fingerprint"],
  ["key rotation", () => plan({ fingerprintKey: OTHER_KEY }), "bindings.keyId"],
  ["observed state", () => plan({ observed: observed("empty") }), "observedHash"],
  ["environment", () => plan({ githubEnvironment: "replica" }), "githubEnvironment"],
] as [string, () => any, string][]) test(`stale: ${name} change is detected (${part})`, () => {
  const v = verifyPlan(base, f());
  assert.equal(v.fresh, false);
  assert.ok(v.changed.includes(part), JSON.stringify(v));
});
test("tampered approved plan (edited action, hash kept) is detected", () => {
  const t = structuredClone(base); t.actions[0].decision = "create";
  const v = verifyPlan(t, plan());
  assert.equal(v.tampered, true); assert.equal(v.fresh, false);
});
test("missing key or binding value fails closed, never an unkeyed plan", () => {
  assert.throws(() => plan({ fingerprintKey: undefined }), BindingKeyError);
  assert.throws(() => plan({ bindingValues: { ...SYNTHETIC_BINDINGS, RETAIL_AGENT_UPN: undefined } }), BindingValueError);
});

// ---- correction 6: runtime output guard, end to end through buildPlan ----
test("guard: a binding value leaking via an observed field (diff.observed) fails the plan", () => {
  const o = observed("m0-sandbox");
  (o.resources.find(r => r.kind === "workstream")!.fields as any).fallbackQueue = SYNTHETIC_BINDINGS.CONNECTOR_API_NAME;
  assert.throws(() => plan({ observed: o }), (e: any) => e instanceof OutputSafetyError && e.findings.some((f: any) => /diff\[0\]\.observed/.test(f.path) && f.binding === "CONNECTOR_API_NAME"));
});
test("guard: a binding value leaking via a scenario field (diff.desired) fails the plan", () => {
  const i = inputs(); i.scenario.resources.connector.auth = SYNTHETIC_BINDINGS.API_HOST as any;
  assert.throws(() => buildPlan(i), (e: any) => e instanceof OutputSafetyError && e.findings.some((f: any) => /diff\[0\]\.desired/.test(f.path) && f.binding === "API_HOST"));
});

// ---- no binding values anywhere (AC-13) ----
test("no binding value (raw, lowercase, SHA-256 or base64) appears in any plan or golden file", () => {
  const blobs = [...allPlans.map(p => JSON.stringify(p)), ...["m0-sandbox", "empty"].map(n => readFileSync(`tests/fixtures/plan/expected-${n}.plan.json`, "utf8"))];
  for (const blob of blobs) for (const v of Object.values(SYNTHETIC_BINDINGS)) {
    assert.ok(!blob.toLowerCase().includes(v.toLowerCase()), "raw value in plan");
    assert.ok(!blob.includes(createHash("sha256").update(v).digest("hex")), "sha256(value) in plan");
    assert.ok(!blob.includes(Buffer.from(v).toString("base64")), "base64(value) in plan");
  }
});
test("plan fixtures contain no binding values and no environment values", () => {
  for (const f of readdirSync("tests/fixtures/plan")) {
    const text = readFileSync(`tests/fixtures/plan/${f}`, "utf8");
    for (const v of Object.values(SYNTHETIC_BINDINGS)) assert.ok(!text.toLowerCase().includes(v.toLowerCase()), `${f} contains a binding value`);
    assert.deepEqual(findEnvironmentValues(JSON.parse(text)), [], f);
  }
});
test("the planner writes nothing to the console (no log leakage)", () => {
  const spies = (["log", "info", "warn", "error", "debug"] as const).map(m => mock.method(console, m, () => {}));
  plan(); plan({ observed: observed("empty") });
  for (const s of spies) { assert.equal(s.mock.callCount(), 0); s.mock.restore(); }
});
