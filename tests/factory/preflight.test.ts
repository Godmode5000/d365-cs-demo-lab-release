// WP4 read-only preflight. M1-AC-15 (owner refinement 3): read-only proven in code: method guard before transport,
// recording test double over the WHOLE preflight (every request GET), injected transport, allow-listed az commands.
// M1-AC-16: the workflow has no write-enabling input. Plus integration results on a fake M0 sandbox.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ReadOnlyDataverse, ReadOnlyViolation, fetchTransport, type HttpRequest } from "../../factory/src/dataverse/readonly.ts";
import { azureReader, assertAllowedAz, AzureReadOnlyViolation } from "../../factory/src/azure/readonly.ts";
import { runPreflight } from "../../factory/src/preflight/run.ts";
import { loadContract, loadJson } from "../../factory/src/schema/scenario.ts";
import { validateSchema } from "../../factory/src/schema/validator.ts";
import { renderMarkdown } from "../../factory/src/evidence/report.ts";
import { SYNTHETIC_BINDINGS, SYNTHETIC_KEY, PKG } from "../tools/plan-helpers.ts";
import { m0World, recordingTransport, fakeAzure } from "../tools/fake-dataverse.ts";

const URL_ = "https://example.crm.dynamics.com";
const DISCOVERED = ["API_HOST", "CONNECTOR_API_NAME", "CONNECTOR_MI_SUBJECT"];
const provided = Object.fromEntries(Object.entries(SYNTHETIC_BINDINGS).filter(([k]) => !DISCOVERED.includes(k)));
const context = { githubEnvironment: "development", runId: "4700000099", commit: "0a1b2c4", startedAt: "2026-12-02T20:00:00Z", finishedAt: "2026-12-02T20:00:00Z" };
let clock = Date.parse("2026-12-02T20:00:00Z");
const now = () => new Date(clock += 1000);

async function preflight(opts: { world?: any; key?: string | undefined; provided?: Record<string, string | undefined>; azure?: ReturnType<typeof fakeAzure> | null } = {}) {
  const rec = recordingTransport(opts.world ?? m0World());
  const az = opts.azure === undefined ? fakeAzure() : opts.azure;
  const dv = new ReadOnlyDataverse(URL_, rec.transport, async () => "synthetic-token");
  const result = await runPreflight({
    dv, azure: az ? azureReader(az.exec, az.httpGet) : null, scenario: loadJson(`${PKG}/scenario.json`), manifest: loadJson(`${PKG}/package.manifest.json`) as any,
    contract: loadContract(), profile: loadJson("profiles/d365-cs-unified-routing-v1.json"),
    providedBindings: opts.provided ?? provided, fingerprintKey: "key" in opts ? opts.key : SYNTHETIC_KEY, context, now,
  });
  return { ...result, requests: rec.requests, az };
}

// ---- M1-AC-15: method guard, before any I/O ----
test("non-GET methods are refused by the guard before the transport or token are touched", async () => {
  let transportCalls = 0, tokenCalls = 0;
  const dv = new ReadOnlyDataverse(URL_, async () => { transportCalls++; return { status: 200, json: {} }; }, async () => { tokenCalls++; return "t"; });
  for (const m of ["POST", "PATCH", "PUT", "DELETE", "MERGE", "get", "OPTIONS"]) assert.throws(() => ReadOnlyDataverse.assertReadOnly(m), ReadOnlyViolation, m);
  assert.equal(transportCalls, 0); assert.equal(tokenCalls, 0);
  // The only reachable send path is GET: every public operation reaches the transport with method GET.
  const seen: string[] = [];
  const dv2 = new ReadOnlyDataverse(URL_, async req => { seen.push(req.method); return { status: 200, json: { value: [], UserId: "u" } }; }, async () => "t");
  await dv2.get("x"); await dv2.list("x"); await dv2.probe("x"); await dv2.whoAmI();
  assert.deepEqual(seen, ["GET", "GET", "GET", "GET"]);
  assert.ok(dv); // constructed without any I/O
});
test("the production transport also refuses non-GET (defence in depth) without network I/O", async () => {
  const f = mock.method(globalThis, "fetch", async () => { throw new Error("network must not be reached"); });
  for (const m of ["POST", "PATCH", "DELETE"]) await assert.rejects(fetchTransport({ method: m, url: "https://example.invalid", headers: {} }), ReadOnlyViolation);
  assert.equal(f.mock.callCount(), 0); f.mock.restore();
});
test("type-level: the client exposes only read operations and requires an injected transport", () => {
  const methods = Object.getOwnPropertyNames(ReadOnlyDataverse.prototype).filter(n => n !== "constructor").sort();
  assert.deepEqual(methods, ["get", "list", "probe", "whoAmI"]);
  assert.equal(ReadOnlyDataverse.length, 3);
  for (const w of ["post", "patch", "put", "delete", "create", "update", "associate", "execute", "send", "request"]) assert.equal(w in ReadOnlyDataverse.prototype, false, w);
});
test("Azure: only allow-listed read commands can run", () => {
  assertAllowedAz(["functionapp", "list", "-g", "rg"]); assertAllowedAz(["account", "get-access-token"]);
  for (const bad of [["functionapp", "delete"], ["functionapp", "config", "appsettings", "set"], ["deployment", "group", "create"], ["role", "assignment", "create"], ["rest"]])
    assert.throws(() => assertAllowedAz(bad), AzureReadOnlyViolation, bad.join(" "));
});

// ---- M1-AC-15: the WHOLE preflight against a recording fake issues GET requests only ----
test("whole preflight: every Dataverse request is GET; every az call is allow-listed; every HTTP call is GET", async () => {
  const r = await preflight();
  assert.ok(r.requests.length > 20);
  assert.deepEqual([...new Set(r.requests.map((q: HttpRequest) => q.method))], ["GET"]);
  for (const args of r.az!.execCalls) assertAllowedAz(args);
  assert.ok(r.az!.httpCalls.length >= 1);
});

// ---- M1-AC-16: workflow ----
test("preflight workflow has no write-enabling input, no confirmation, no pac/write az commands, and passes the scenario via env", () => {
  const wf = readFileSync(".github/workflows/preflight.yml", "utf8").replace(/\r\n/g, "\n").split("\n")
    .filter(l => !/^\s*#/.test(l)).map(l => l.replace(/\s+#.*$/, "")).join("\n"); // comments are not configuration
  const inputs = wf.slice(wf.indexOf("inputs:"), wf.indexOf("permissions:"));
  assert.deepEqual([...inputs.matchAll(/^ {6}([a-z_]+):$/gm)].map(m => m[1]), ["environment", "scenario"]);
  assert.doesNotMatch(wf, /confirm|pac |az (?!account)|deployment|appsettings set|--settings-file|DELETE|PATCH|POST/);
  assert.doesNotMatch(wf, /run:.*\$\{\{\s*inputs\./);
  assert.match(wf, /contents: read/);
});

// ---- integration on the fake M0 sandbox ----
test("current sandbox: plan matches the golden actions, agent drift blocks, preflight fails; report is strict and redacted", async () => {
  const r = await preflight();
  const golden = JSON.parse(readFileSync("tests/fixtures/plan/expected-m0-sandbox.plan.json", "utf8"));
  assert.deepEqual(r.plan.actions, golden.actions);
  assert.equal(r.plan.executable, false);
  const rep: any = r.report;
  assert.equal(rep.conclusion, "fail");
  assert.deepEqual(rep.failing.map((l: string) => l.split(" ")[0]).sort(), ["PF-PLAN-01", "V-AG-01"]);
  assert.deepEqual(validateSchema("evidence", rep).issues, []);
  assert.deepEqual(rep.provenance.steps.map((s: any) => s.step), ["identity", "profile", "bindings", "prerequisites", "read-only-check"]);
  assert.equal(rep.assertions.find((a: any) => a.id === "PF-RO-01").status, "pass");
});
test("after the admin fixes the agent: preflight-complete-with-manual-evidence, plan executable", async () => {
  const r = await preflight({ world: m0World({ useModelKnowledge: false }) });
  assert.equal(r.plan.executable, true);
  assert.equal((r.report as any).conclusion, "preflight-complete-with-manual-evidence");
  // All three manual validations of the manual prerequisites: connector Test tab, delayed-order answer, off-topic refusal.
  assert.deepEqual((r.report as any).manualEvidenceRequired.map((l: string) => l.split(" ")[0]), ["V-CN-03", "V-AG-02", "V-AG-03"]);
});
test("missing bound member on a queue is detected as update-owned (boolean, no identity)", async () => {
  const r = await preflight({ world: m0World({ useModelKnowledge: false, agentInQueue: false }) });
  const a = r.plan.actions.find((x: any) => x.resourceKey === "delayed-orders-chat");
  assert.equal(a.decision, "update-owned");
  assert.deepEqual(a.diff, [{ field: "boundMembers", severity: "required", desired: { RETAIL_AGENT_UPN: true }, observed: { RETAIL_AGENT_UPN: false } }]);
});
test("discovered bindings come from read-only lookups (connector API name, MI subject, API host)", async () => {
  const r = await preflight();
  for (const n of DISCOVERED) assert.equal(r.bindingValues[n], SYNTHETIC_BINDINGS[n]);
});
test("missing fingerprint key: blocked (PF-KEY-01), no plan, conclusion incomplete", async () => {
  const r = await preflight({ key: undefined, world: m0World({ useModelKnowledge: false }) });
  assert.equal(r.plan, null);
  assert.equal((r.report as any).conclusion, "incomplete");
  assert.equal((r.report as any).assertions.find((a: any) => a.id === "PF-KEY-01").status, "blocked");
});
test("missing CONNECTION_ID (manual-then-secret): manual evidence for the binding, plan blocked as incomplete", async () => {
  const r = await preflight({ provided: { ...provided, CONNECTION_ID: undefined }, world: m0World({ useModelKnowledge: false }) });
  const rep: any = r.report;
  assert.equal(rep.assertions.find((a: any) => a.id === "PF-BIND-01").status, "manual-evidence-required");
  assert.equal(rep.assertions.find((a: any) => a.id === "PF-BIND-02").status, "blocked");
  assert.equal(rep.conclusion, "incomplete");
});
test("no Azure access: order API is unsupported and blocks the plan", async () => {
  const r = await preflight({ azure: null, world: m0World({ useModelKnowledge: false }), provided: { ...provided, API_HOST: "orders.example.net" } });
  assert.equal(r.plan.actions.find((x: any) => x.kind === "mockApi").decision, "unsupported");
  assert.equal(r.plan.executable, false);
});
test("preflight output (report, Markdown, plan) contains no binding value and nothing reaches the console", async () => {
  const spies = (["log", "info", "warn", "error", "debug"] as const).map(m => mock.method(console, m, () => {}));
  const r = await preflight();
  for (const s of spies) { assert.equal(s.mock.callCount(), 0); s.mock.restore(); }
  const blob = JSON.stringify(r.report) + renderMarkdown(r.report) + JSON.stringify(r.plan);
  for (const v of Object.values(SYNTHETIC_BINDINGS)) assert.ok(!blob.toLowerCase().includes(v.toLowerCase()));
  assert.doesNotMatch(blob, /00000000-0000-0000-0000-0000000000/); // no record or user IDs from the fake environment
});

// ---- owner requirement: secret scope in the preflight workflow ----
test("preflight workflow: no job-level env; secrets only in Azure login (IDs) and the preflight step; no variable fallback; npm ci --ignore-scripts", () => {
  const wf = readFileSync(".github/workflows/preflight.yml", "utf8").replace(/\r\n/g, "\n");
  const job = wf.slice(wf.indexOf("jobs:"));
  assert.doesNotMatch(job, /^ {4}env:/m, "job-level env must not exist");
  assert.doesNotMatch(wf, /\bvars\./, "identifiers must come from secrets only");
  const steps = job.split(/\n(?= {6}- )/).slice(1);
  const secretsIn = (s: string) => [...new Set([...s.matchAll(/secrets\.([A-Z_]+)/g)].map(m => m[1]))].sort();
  const name = (s: string) => /name: (.+)/.exec(s)?.[1] ?? /uses: (\S+)/.exec(s)?.[1] ?? "?";
  const byStep = Object.fromEntries(steps.map(s => [name(s), secretsIn(s)]));
  assert.deepEqual(byStep["Sign in with GitHub OIDC (no secret)"], ["AZURE_CLIENT_ID", "AZURE_SUBSCRIPTION_ID", "AZURE_TENANT_ID"]);
  assert.deepEqual(byStep["Read-only preflight"], ["AZURE_CLIENT_ID", "AZURE_SUBSCRIPTION_ID", "AZURE_TENANT_ID", "CONNECTION_ID", "CONNECTOR_APP_ID",
    "DATAVERSE_URL", "DL_BINDING_FINGERPRINT_KEY", "MOCK_API_APP_ID", "MOCK_API_RESOURCE_GROUP", "RETAIL_AGENT_UPN"]);
  for (const [n, s] of Object.entries(byStep)) if (!["Sign in with GitHub OIDC (no secret)", "Read-only preflight"].includes(n)) assert.deepEqual(s, [], `${n} must not receive secrets`);
  const install = steps.find(s => /npm ci/.test(s))!;
  assert.match(install, /npm ci [^\n]*--ignore-scripts/);
  assert.doesNotMatch(steps.find(s => name(s).startsWith("Sign in"))!, /\n {8}env:/, "login receives IDs as inputs only");
});
test("every factory binding the CLI reads is provided to the preflight step from a secret", () => {
  const wf = readFileSync(".github/workflows/preflight.yml", "utf8");
  const provided = loadContract().bindings.filter((b: any) => b.source !== "discovered").map((b: any) => b.name);
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const n of provided) assert.match(wf, new RegExp(esc(`${n}: \${{ secrets.${n} }}`)), n);
});
