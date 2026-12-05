// Milestone 2 Slice 1 apply and reset: zero-write gate/provenance tests, freshness, slice scope, happy path,
// idempotency, crash-at-every-k recovery, unknown outcomes, throttling, allowlists, redaction, approval-mode labelling.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ReadOnlyDataverse } from "../../factory/src/dataverse/readonly.ts";
import { SliceOneWriteClient, OwnedDataDeleteClient, WriteNotAllowed } from "../../factory/src/dataverse/write.ts";
import { azureReader } from "../../factory/src/azure/readonly.ts";
import { runApply, PLAN_WORKFLOW } from "../../factory/src/apply/apply.ts";
import { Journal } from "../../factory/src/apply/journal.ts";
import { runPreflight } from "../../factory/src/preflight/run.ts";
import { resetDryRun, runReset, RESET_WORKFLOW } from "../../factory/src/reset/reset.ts";
import { markerV2 } from "../../factory/src/plan/marker.ts";
import { contentHash } from "../../factory/src/hash/canonical.ts";
import { loadContract, loadJson } from "../../factory/src/schema/scenario.ts";
import { validateSchema } from "../../factory/src/schema/validator.ts";
import { renderMarkdown } from "../../factory/src/evidence/report.ts";
import { SYNTHETIC_BINDINGS, SYNTHETIC_KEY, PKG } from "../tools/plan-helpers.ts";
import { m0World, recordingTransport, fakeAzure, IDS, type Faults } from "../tools/fake-dataverse.ts";
import { fakeGitHub, addRun, jsonExtract, MAIN_SHA } from "../tools/fake-github.ts";

const URL_ = "https://example.crm.dynamics.com";
const DISCOVERED = ["API_HOST", "CONNECTOR_API_NAME", "CONNECTOR_MI_SUBJECT"];
const provided = Object.fromEntries(Object.entries(SYNTHETIC_BINDINGS).filter(([k]) => !DISCOVERED.includes(k)));
const scenario = loadJson(`${PKG}/scenario.json`) as any;
const manifest = loadJson(`${PKG}/package.manifest.json`) as any;
const contract = loadContract(), profile = loadJson("profiles/d365-cs-unified-routing-v1.json") as any;
const context = { githubEnvironment: "development", runId: "4800000001", commit: MAIN_SHA, startedAt: "2026-12-02T21:00:00Z", finishedAt: "2026-12-02T21:00:00Z" };
const base = { scenario, manifest, contract, profile, providedBindings: provided, fingerprintKey: SYNTHETIC_KEY, context };
const readyWorld = () => m0World({ useModelKnowledge: false });

function env(world: any, faults: Faults = {}) {
  const rec = recordingTransport(world, faults);
  const az = fakeAzure();
  const dv = new ReadOnlyDataverse(URL_, rec.transport, async () => "t");
  return { rec, dv, azure: azureReader(az.exec, az.httpGet) };
}
const writesOf = (rec: { requests: { method: string }[] }) => rec.requests.filter(r => r.method !== "GET").length;

async function plannedRun(world: any, gh: ReturnType<typeof fakeGitHub>, runId = "900", over: any = {}, art: any = {}, deployedTo?: string[]) {
  const e = env(world);
  const pf = await runPreflight({ ...base, dv: e.dv, azure: e.azure, mode: "preflight" } as any);
  addRun(gh, runId, PLAN_WORKFLOW, `preflight-${runId}`, art.doc ?? pf.plan, over, art, deployedTo);
  return pf.plan;
}
async function apply(world: any, gh: any, request: any, faults: Faults = {}) {
  const e = env(world, faults);
  const journal = new Journal(null, SYNTHETIC_BINDINGS);
  const r = await runApply({ ...base, request: { environment: "development", ref: "refs/heads/main", sha: MAIN_SHA, initiator: "owner", confirm: "APPLY", ...request } } as any,
    { dv: e.dv, azure: e.azure, gh, extract: jsonExtract, journal, sleep: async () => {},
      writer: q => new SliceOneWriteClient(URL_, e.rec.transport, async () => "t", scenario.id, q) });
  return { ...r, rec: e.rec };
}
const count = (world: any) => ({ accounts: world.accounts.length, contacts: world.contacts.length, incidents: world.incidents.length, queueitems: world.queueitems.length });

// ---------------- happy path, labelling, convergence, V-CS-01 ----------------
test("apply: creates owned account, contact, case and queues the case; converges; V-CS-01 passes; sandbox approval labelled", async () => {
  const world = readyWorld(), gh = fakeGitHub();
  const plan = await plannedRun(world, gh);
  const r = await apply(world, gh, { planRunId: "900", planHash: plan.planHash });
  const rep: any = r.report;
  assert.equal(rep.conclusion, "apply-complete", JSON.stringify(rep.failing.concat(rep.remaining)));
  assert.equal(rep.approvalMode, "sandbox-owner-confirmation");
  assert.equal(r.writes, 4);
  assert.deepEqual(count(world), { accounts: 1, contacts: 1, incidents: 1, queueitems: 1 });
  assert.ok(world.accounts[0].description.includes(markerV2(scenario.id, "fischer-household")));
  assert.equal(world.queueitems[0]._queueid_value, IDS.caseQueue);
  for (const id of ["AP-CONVERGE-01", "AP-V-CS-01", "AP-FRESH-01", "AP-SLICE-01"]) assert.equal(rep.assertions.find((a: any) => a.id === id).status, "pass", id);
  assert.deepEqual(validateSchema("evidence", rep).issues, []);
  assert.deepEqual(validateSchema("evidence", r.validation).issues, []);
  assert.equal((r.validation as any).scope, "scenario-validation");
  assert.notEqual((r.validation as any).conclusion, "demo-ready", "manual validations remain unrecorded");
  assert.doesNotMatch(JSON.stringify(rep) + renderMarkdown(rep), /independent(ly)? (approval|approved|review(ed)?)/i, "sandbox evidence must not claim independent approval");
  // journal: write-ahead (intended before done), keys only
  const j = r.journal.map(e => `${e.actionId}:${e.status}`);
  assert.deepEqual(j.filter(x => x.startsWith("account:")), ["account:fischer-household:intended", "account:fischer-household:done"]);
  const blob = JSON.stringify(rep) + JSON.stringify(r.journal);
  for (const v of Object.values(SYNTHETIC_BINDINGS)) assert.ok(!blob.toLowerCase().includes(v.toLowerCase()));
  assert.doesNotMatch(JSON.stringify(r.journal), /00000000-0000-0000-000/, "journal carries no record ids");
});

test("idempotency: a second apply on a fresh plan issues zero writes and stays complete", async () => {
  const world = readyWorld(), gh = fakeGitHub();
  const p1 = await plannedRun(world, gh, "901");
  await apply(world, gh, { planRunId: "901", planHash: p1.planHash });
  const p2 = await plannedRun(world, gh, "902");
  assert.ok(p2.actions.filter((a: any) => ["account", "contact", "case"].includes(a.kind)).every((a: any) => a.decision === "reuse-owned"));
  const r = await apply(world, gh, { planRunId: "902", planHash: p2.planHash });
  assert.equal(r.writes, 0);
  assert.equal((r.report as any).conclusion, "apply-complete");
  assert.deepEqual(count(world), { accounts: 1, contacts: 1, incidents: 1, queueitems: 1 });
});

// ---------------- zero-write: approval gate ----------------
const independentEnv = (o: { reviewers?: boolean; prevent?: boolean; others?: string[]; policy?: "none" | "main" | "other" | "protected" } = {}) => ({
  protection_rules: o.reviewers === false ? [] : [{ type: "required_reviewers", prevent_self_review: o.prevent ?? true,
    reviewers: (o.others ?? ["second-reviewer"]).map(login => ({ type: "User", reviewer: { login } })) }],
  deployment_branch_policy: o.policy === "none" ? null : o.policy === "protected" ? { protected_branches: true, custom_branch_policies: false } : { protected_branches: false, custom_branch_policies: true },
});
const gateCases: [string, () => ReturnType<typeof fakeGitHub>, any][] = [
  ["wrong typed confirmation", () => fakeGitHub(), { confirm: "apply" }],
  ["sandbox exception while the repository is public", () => fakeGitHub({ private: false }), {}],
  ["non-development: no required reviewers", () => fakeGitHub({ environments: { staging: independentEnv({ reviewers: false }) as any }, branchPolicies: { staging: [{ name: "main" }] } }), { environment: "staging" }],
  ["non-development: prevent self-review off", () => fakeGitHub({ environments: { staging: independentEnv({ prevent: false }) as any }, branchPolicies: { staging: [{ name: "main" }] } }), { environment: "staging" }],
  ["non-development: only the initiator can approve", () => fakeGitHub({ environments: { staging: independentEnv({ others: ["owner"] }) as any }, branchPolicies: { staging: [{ name: "main" }] } }), { environment: "staging" }],
  ["non-development: no branch policy", () => fakeGitHub({ environments: { staging: independentEnv({ policy: "none" }) as any } }), { environment: "staging" }],
  ["non-development: branch policy not main", () => fakeGitHub({ environments: { staging: independentEnv() as any }, branchPolicies: { staging: [{ name: "release/*" }] } }), { environment: "staging" }],
  ["non-development: protected-branches-only policy", () => fakeGitHub({ environments: { staging: independentEnv({ policy: "protected" }) as any } }), { environment: "staging" }],
  ["non-development: environment missing", () => fakeGitHub(), { environment: "staging" }],
];
for (const [name, mk, req] of gateCases) test(`zero writes: gate - ${name}`, async () => {
  const world = readyWorld(), gh = mk();
  const plan = await plannedRun(world, gh, "910", {}, {}, ["development", "staging"]);
  const r = await apply(world, gh, { planRunId: "910", planHash: plan.planHash, ...req });
  assert.equal(writesOf(r.rec), 0); assert.equal(r.writes, 0);
  assert.notEqual((r.report as any).conclusion, "apply-complete");
  assert.deepEqual(count(world), { accounts: 0, contacts: 0, incidents: 0, queueitems: 0 });
});
test("independent-review path passes the gate when fully configured (then still needs main protected)", async () => {
  const world = readyWorld(), gh = fakeGitHub({ mainProtected: false, environments: { staging: independentEnv() as any }, branchPolicies: { staging: [{ name: "main" }] } });
  const plan = await plannedRun(world, gh, "911", {}, {}, ["development", "staging"]);
  const r = await apply(world, gh, { planRunId: "911", planHash: plan.planHash, environment: "staging" });
  const rep: any = r.report;
  assert.equal(rep.assertions.filter((a: any) => a.id.startsWith("AP-GATE-")).every((a: any) => a.status === "pass"), true);
  assert.equal(rep.assertions.find((a: any) => a.id === "AP-PROV-MAIN-PROTECTED").status, "fail");
  assert.equal(writesOf(r.rec), 0);
});

// ---------------- zero-write: source and artifact provenance, plan content ----------------
const provCases: [string, any, any, any, any?][] = [
  // [name, run overrides, artifact overrides, request overrides, deployedTo]
  ["executing ref is not main", {}, {}, { ref: "refs/heads/feature" }],
  ["executing commit is not the main head", {}, {}, { sha: "2222222222222222222222222222222222222222" }],
  ["plan from another workflow path", { path: ".github/workflows/spike.yml" }, {}, {}],
  ["plan from a workflow with another name", { name: "Something else" }, {}, {}],
  ["plan run triggered by push", { event: "push" }, {}, {}],
  ["plan run failed", { conclusion: "failure" }, {}, {}],
  ["plan run still in progress", { status: "in_progress", conclusion: null }, {}, {}],
  ["plan run on another branch", { head_branch: "feature" }, {}, {}],
  ["plan run on another commit", { head_sha: "3333333333333333333333333333333333333333" }, {}, {}],
  ["plan run too old", { created_at: "2026-01-01T00:00:00Z" }, {}, {}],
  ["plan run deployed to another environment", {}, {}, {}, ["staging"]],
  ["artifact with another name", {}, { name: "preflight-999" }, {}],
  ["two artifacts with the expected name", {}, { extra: true }, {}],
  ["artifact expired", {}, { expired: true }, {}],
  ["artifact digest mismatch", {}, { digest: "sha256:" + "0".repeat(64) }, {}],
  ["artifact entry not JSON", {}, { zip: Buffer.from("not json") }, {}],
];
for (const [name, runOver, artOver, reqOver, deployed] of provCases) test(`zero writes: provenance - ${name}`, async () => {
  const world = readyWorld(), gh = fakeGitHub();
  const plan = await plannedRun(world, gh, "920", runOver, artOver, deployed);
  const r = await apply(world, gh, { planRunId: "920", planHash: plan.planHash, ...reqOver });
  assert.equal(writesOf(r.rec), 0); assert.equal((r.report as any).conclusion, "fail");
});
test("zero writes: artifact from a different run id than requested", async () => {
  const world = readyWorld(), gh = fakeGitHub();
  const plan = await plannedRun(world, gh, "921");
  const r = await apply(world, gh, { planRunId: "922", planHash: plan.planHash }).catch(e => ({ error: e, rec: { requests: [] } as any }));
  assert.equal(writesOf((r as any).rec), 0);
});
const contentCases: [string, (p: any) => any, any][] = [
  ["plan for another scenario", p => ({ ...p, scenario: { ...p.scenario, id: "other-scenario" } }), {}],
  ["plan for another environment", p => ({ ...p, githubEnvironment: "staging" }), {}],
  ["plan for another package", p => ({ ...p, packageHash: "sha256:" + "a".repeat(64) }), {}],
  ["requested plan hash differs", p => p, { planHash: "sha256:" + "b".repeat(64) }],
  ["tampered plan (content edited, hash kept)", p => ({ ...p, actions: p.actions.map((a: any) => ({ ...a, reason: "edited" })) }), {}],
];
for (const [name, mutate, reqOver] of contentCases) test(`zero writes: plan content - ${name}`, async () => {
  const world = readyWorld(), gh = fakeGitHub();
  const e = env(world);
  const pf = await runPreflight({ ...base, dv: e.dv, azure: e.azure, mode: "preflight" } as any);
  addRun(gh, "930", PLAN_WORKFLOW, "preflight-930", mutate(pf.plan));
  const r = await apply(world, gh, { planRunId: "930", planHash: pf.plan.planHash, ...reqOver });
  assert.equal(writesOf(r.rec), 0); assert.equal((r.report as any).conclusion, "fail");
});
test("zero writes: non-executable plan (agent drift)", async () => {
  const world = m0World({ useModelKnowledge: true }), gh = fakeGitHub();
  const plan = await plannedRun(world, gh, "931");
  assert.equal(plan.executable, false);
  const r = await apply(world, gh, { planRunId: "931", planHash: plan.planHash });
  assert.equal(writesOf(r.rec), 0); assert.equal((r.report as any).conclusion, "fail");
});

// ---------------- zero-write: freshness and slice scope ----------------
test("zero writes: state changed after the plan (stale plan)", async () => {
  const world = readyWorld(), gh = fakeGitHub();
  const plan = await plannedRun(world, gh, "940");
  (world.bots[0] as any).configuration = JSON.stringify({ aISettings: { useModelKnowledge: true } }); // admin changed the agent after approval
  const r = await apply(world, gh, { planRunId: "940", planHash: plan.planHash });
  assert.equal(writesOf(r.rec), 0);
  assert.equal((r.report as any).assertions.find((a: any) => a.id === "AP-FRESH-01").status, "fail");
});
test("zero writes: plan with a configuration create is outside Slice 1", async () => {
  const world: any = readyWorld(); world.teams = []; world.teammembership = {};
  const gh = fakeGitHub();
  const plan = await plannedRun(world, gh, "941");
  assert.ok(plan.actions.some((a: any) => a.kind === "team" && a.decision === "create"));
  const r = await apply(world, gh, { planRunId: "941", planHash: plan.planHash });
  assert.equal(writesOf(r.rec), 0);
  assert.equal((r.report as any).assertions.find((a: any) => a.id === "AP-SLICE-01").status, "fail");
});

// ---------------- crash recovery, unknown outcomes, throttling ----------------
for (let k = 1; k <= 4; k++) {
  test(`crash after write ${k} (unknown outcome): reconcile or re-apply converges with no duplicates`, async () => {
    const world = readyWorld(), gh = fakeGitHub();
    const p1 = await plannedRun(world, gh, `95${k}`);
    await apply(world, gh, { planRunId: `95${k}`, planHash: p1.planHash }, { failAfterWrite: k });
    const p2 = await plannedRun(world, gh, `96${k}`);
    await apply(world, gh, { planRunId: `96${k}`, planHash: p2.planHash });
    assert.deepEqual(count(world), { accounts: 1, contacts: 1, incidents: 1, queueitems: 1 });
    const p3 = await plannedRun(world, gh, `97${k}`);
    assert.ok(p3.executable && p3.actions.filter((a: any) => ["account", "contact", "case"].includes(a.kind)).every((a: any) => a.decision === "reuse-owned"));
  });
  test(`failure before write ${k} (request lost): reconciled by read, retried once, converges`, async () => {
    const world = readyWorld(), gh = fakeGitHub();
    const p1 = await plannedRun(world, gh, `98${k}`);
    const r = await apply(world, gh, { planRunId: `98${k}`, planHash: p1.planHash }, { failBeforeWrite: k });
    const final = await plannedRun(world, gh, `99${k}`);
    if ((r.report as any).conclusion !== "apply-complete") await apply(world, gh, { planRunId: `99${k}`, planHash: final.planHash });
    assert.deepEqual(count(world), { accounts: 1, contacts: 1, incidents: 1, queueitems: 1 });
  });
}
test("unknown outcome on a create is reconciled in the same run (journal: unknown then done, no duplicate)", async () => {
  const world = readyWorld(), gh = fakeGitHub();
  const p = await plannedRun(world, gh, "1001");
  const r = await apply(world, gh, { planRunId: "1001", planHash: p.planHash }, { failAfterWrite: 1 });
  assert.equal((r.report as any).conclusion, "apply-complete");
  assert.deepEqual(r.journal.filter(e => e.actionId === "account:fischer-household").map(e => e.status), ["intended", "unknown", "done"]);
  assert.equal(world.accounts.length, 1);
});
test("429 throttling on a create is retried after backoff", async () => {
  const world = readyWorld(), gh = fakeGitHub();
  const p = await plannedRun(world, gh, "1002");
  const r = await apply(world, gh, { planRunId: "1002", planHash: p.planHash }, { status429OnWrite: 1 });
  assert.equal((r.report as any).conclusion, "apply-complete");
  assert.equal(world.accounts.length, 1);
});
test("an unowned record with the same name appearing before the write is a conflict: no write for it", async () => {
  const world = readyWorld(), gh = fakeGitHub();
  const p = await plannedRun(world, gh, "1003");
  world.accounts.push({ accountid: "00000000-0000-0000-0002-000000000001", name: "Fischer Household", description: null, modifiedon: "x" });
  const r = await apply(world, gh, { planRunId: "1003", planHash: p.planHash });
  assert.equal(writesOf(r.rec), 0); // fresh re-plan already shows the conflict
  assert.equal(world.accounts.length, 1);
});

// ---------------- allowlists (write client and delete client) ----------------
test("write client refuses everything outside Slice 1 before the transport is called", async () => {
  let calls = 0;
  const w = new SliceOneWriteClient(URL_, async () => { calls++; return { status: 201, json: {} }; }, async () => "t", scenario.id, [IDS.caseQueue]);
  for (const [set, key, body] of [
    ["teams", "retail-agents", { name: "x", description: markerV2(scenario.id, "retail-agents") }],
    ["queues", "delayed-order-cases", { name: "x", description: markerV2(scenario.id, "delayed-order-cases") }],
    ["accounts", "fischer-household", { name: "x" }],
    ["accounts", "fischer-household", { name: "x", description: markerV2("other-scenario", "fischer-household") }],
    ["accounts", "fischer-household", { name: "x", description: markerV2(scenario.id, "fischer-household"), "ownerid@odata.bind": "/systemusers(1)" }],
  ] as [string, string, any][]) await assert.rejects(w.create(set, key, body), WriteNotAllowed, `${set} ${JSON.stringify(body)}`);
  await assert.rejects(w.addToQueue(IDS.chatQueue, IDS.bot), WriteNotAllowed);
  await assert.rejects(w.addToQueue(IDS.caseQueue, "not-a-guid"), WriteNotAllowed);
  assert.equal(calls, 0);
  assert.deepEqual(Object.getOwnPropertyNames(SliceOneWriteClient.prototype).filter(n => n !== "constructor").sort(),
    ["addToQueue", "assertAddToQueueAllowed", "assertCreateAllowed", "create"], "no PATCH/DELETE/other methods");
});
test("delete client deletes only ids from the verified impact set and only demo-data sets", async () => {
  let calls = 0;
  const d = new OwnedDataDeleteClient(URL_, async () => { calls++; return { status: 204, json: undefined }; }, async () => "t", { accounts: [IDS.factory] });
  await assert.rejects(d.delete("teams", IDS.team), WriteNotAllowed);
  await assert.rejects(d.delete("queues", IDS.caseQueue), WriteNotAllowed);
  await assert.rejects(d.delete("accounts", IDS.admin), WriteNotAllowed);
  assert.equal(calls, 0);
  await d.delete("accounts", IDS.factory);
  assert.equal(calls, 1);
});

// ---------------- reset ----------------
async function resetEnv(world: any) {
  const e = env(world);
  const journal = new Journal(null, SYNTHETIC_BINDINGS);
  return { e, journal, deps: (gh: any) => ({ dv: e.dv, gh, extract: jsonExtract, journal,
    deleter: (allowed: Record<string, string[]>) => new OwnedDataDeleteClient(URL_, e.rec.transport, async () => "t", allowed) }) };
}
const rInputs = { scenario, contract, bindingValues: SYNTHETIC_BINDINGS as any, context };
async function appliedWorld() {
  const world = readyWorld(), gh = fakeGitHub();
  const p = await plannedRun(world, gh, "1100");
  await apply(world, gh, { planRunId: "1100", planHash: p.planHash });
  return { world, gh };
}
test("reset: dry run is read-only and reports the impact without ids; execute deletes exactly the owned data; config intact", async () => {
  const { world, gh } = await appliedWorld();
  world.accounts.push({ accountid: "00000000-0000-0000-0002-000000000009", name: "Fischer Household", description: "customer-created, not owned", modifiedon: "x" });
  const dry = await resetEnv(world);
  const { artifact, report } = await resetDryRun(rInputs, dry.e.dv, "development");
  assert.equal(writesOf(dry.e.rec), 0);
  assert.deepEqual(artifact.items.map(x => `${x.kind}:${x.count}`), ["cases:1", "contacts:1", "accounts:1"]);
  assert.doesNotMatch(JSON.stringify(artifact) + JSON.stringify(report), /00000000-0000-0000-000/);
  assert.deepEqual(validateSchema("evidence", report).issues, []);
  addRun(gh, "1200", RESET_WORKFLOW, "reset-impact-1200", artifact);
  const ex = await resetEnv(world);
  const r = await runReset(rInputs, { environment: "development", dryRunRunId: "1200", impactHash: artifact.impactHash, confirm: "RESET", ref: "refs/heads/main", sha: MAIN_SHA, initiator: "owner" }, ex.deps(gh));
  const rep: any = r.report;
  assert.equal(rep.conclusion, "reset-complete", JSON.stringify(rep.failing));
  assert.equal(rep.approvalMode, "sandbox-owner-confirmation");
  assert.equal(r.deletes, 3);
  assert.deepEqual(count(world), { accounts: 1, contacts: 0, incidents: 0, queueitems: 0 }); // the unowned account survives
  assert.equal(world.queues.length, 2); assert.equal(world.businessunits.length, 1);
  assert.deepEqual(validateSchema("evidence", rep).issues, []);
});
for (const [name, mutate] of [
  ["wrong typed confirmation", (req: any) => ({ ...req, confirm: "reset" })],
  ["impact hash differs from the request", (req: any) => ({ ...req, impactHash: "sha256:" + "c".repeat(64) })],
  ["dry run from another run id", (req: any) => ({ ...req, dryRunRunId: "1299" })],
] as [string, (r: any) => any][]) test(`zero deletes: reset - ${name}`, async () => {
  const { world, gh } = await appliedWorld();
  const dry = await resetEnv(world);
  const { artifact } = await resetDryRun(rInputs, dry.e.dv, "development");
  addRun(gh, "1201", RESET_WORKFLOW, "reset-impact-1201", artifact);
  const ex = await resetEnv(world);
  const req = mutate({ environment: "development", dryRunRunId: "1201", impactHash: artifact.impactHash, confirm: "RESET", ref: "refs/heads/main", sha: MAIN_SHA, initiator: "owner" });
  const r = await runReset(rInputs, req, ex.deps(gh)).catch(() => ({ deletes: 0 }));
  assert.equal(r.deletes, 0); assert.equal(writesOf(ex.e.rec), 0);
  assert.deepEqual(count(world), { accounts: 1, contacts: 1, incidents: 1, queueitems: 1 });
});
test("zero deletes: impact changed after the dry run (new owned record)", async () => {
  const { world, gh } = await appliedWorld();
  const dry = await resetEnv(world);
  const { artifact } = await resetDryRun(rInputs, dry.e.dv, "development");
  addRun(gh, "1202", RESET_WORKFLOW, "reset-impact-1202", artifact);
  world.accounts.push({ accountid: "00000000-0000-0000-0002-00000000000a", name: "Fischer Household", description: markerV2(scenario.id, "fischer-household"), modifiedon: "x" });
  const ex = await resetEnv(world);
  const r = await runReset(rInputs, { environment: "development", dryRunRunId: "1202", impactHash: artifact.impactHash, confirm: "RESET", ref: "refs/heads/main", sha: MAIN_SHA, initiator: "owner" }, ex.deps(gh));
  assert.equal(r.deletes, 0); assert.equal(writesOf(ex.e.rec), 0);
  assert.equal((r.report as any).assertions.find((a: any) => a.id === "RS-IMPACT-FRESH").status, "fail");
});
test("zero deletes: dry-run artifact produced by another workflow", async () => {
  const { world, gh } = await appliedWorld();
  const dry = await resetEnv(world);
  const { artifact } = await resetDryRun(rInputs, dry.e.dv, "development");
  addRun(gh, "1203", { path: ".github/workflows/apply.yml", name: "Apply (Slice 1: owned demo data)" }, "reset-impact-1203", artifact);
  const ex = await resetEnv(world);
  const r = await runReset(rInputs, { environment: "development", dryRunRunId: "1203", impactHash: artifact.impactHash, confirm: "RESET", ref: "refs/heads/main", sha: MAIN_SHA, initiator: "owner" }, ex.deps(gh));
  assert.equal(r.deletes, 0); assert.equal(writesOf(ex.e.rec), 0);
});
test("impact hash binds the exact records (ids are hashed in, never written)", async () => {
  const { world } = await appliedWorld();
  const a = await resetDryRun(rInputs, (await resetEnv(world)).e.dv, "development");
  const b = await resetDryRun(rInputs, (await resetEnv(world)).e.dv, "development");
  assert.equal(a.artifact.impactHash, b.artifact.impactHash);
  const other = await resetDryRun(rInputs, (await resetEnv(world)).e.dv, "staging");
  assert.notEqual(other.artifact.impactHash, a.artifact.impactHash);
  assert.equal(contentHash({}).startsWith("sha256:"), true);
  assert.ok(!JSON.stringify(a.artifact).includes(createHash("sha256").update(world.accounts[0].accountid).digest("hex")));
});
test("Slice 1 still refuses an update-owned case whose diff is anything other than missing queue placement", async () => {
  const world = readyWorld(), gh = fakeGitHub();
  const p1 = await plannedRun(world, gh, "1300");
  await apply(world, gh, { planRunId: "1300", planHash: p1.planHash });
  world.incidents[0].title = "Delayed order DELAY-1001"; // unchanged title (name match)
  world.incidents[0]._customerid_value = IDS.admin;      // customer changed -> update-owned on 'customer'
  const p2 = await plannedRun(world, gh, "1301");
  const r = await apply(world, gh, { planRunId: "1301", planHash: p2.planHash });
  assert.equal(writesOf(r.rec), 0);
  assert.equal((r.report as any).assertions.find((a: any) => a.id === "AP-SLICE-01").status, "fail");
});
