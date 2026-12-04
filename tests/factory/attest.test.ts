// Milestone 2 Slice 3: owner attestations and scenario validation. Fake Dataverse + fake GitHub only.
// Covers: zero external writes, the attestation gate (development sandbox only, typed ATTEST), constrained notes,
// subject binding and staleness, provenance, and every rejection path in validate (missing, failed, wrong-environment,
// wrong-package, stale, malformed, provenance-invalid, inconsistent, expired, key-rotated), plus demo-ready only with
// all three current owner-attested passes. Evidence distinguishes automated and owner-attested assertions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ReadOnlyDataverse } from "../../factory/src/dataverse/readonly.ts";
import { azureReader } from "../../factory/src/azure/readonly.ts";
import { githubApi } from "../../factory/src/github/api.ts";
import { runPreflight } from "../../factory/src/preflight/run.ts";
import { runAttest, checkNote, renderAttestationMarkdown, ATTEST_WORKFLOW, MAX_ATTESTATION_AGE_HOURS } from "../../factory/src/attest/attest.ts";
import { readSubjects, subjectKindOf } from "../../factory/src/attest/subject.ts";
import { findAttestations, judgeAttestation, attestationArtifactName } from "../../factory/src/attest/verify.ts";
import { createReport, renderMarkdown, EvidenceSchemaError } from "../../factory/src/evidence/report.ts";
import { markerV2 } from "../../factory/src/plan/marker.ts";
import { packageHash } from "../../factory/src/hash/canonical.ts";
import { loadContract, loadJson } from "../../factory/src/schema/scenario.ts";
import { validateSchema } from "../../factory/src/schema/validator.ts";
import { SYNTHETIC_BINDINGS, SYNTHETIC_KEY, OTHER_KEY, PKG } from "../tools/plan-helpers.ts";
import { m0World, recordingTransport, fakeAzure, IDS } from "../tools/fake-dataverse.ts";
import { fakeGitHub, addRun, jsonExtract, MAIN_SHA } from "../tools/fake-github.ts";

const URL_ = "https://example.crm.dynamics.com";
const scenario = loadJson(`${PKG}/scenario.json`) as any;
const manifest = loadJson(`${PKG}/package.manifest.json`) as any;
const contract = loadContract();
const MANUAL = ["V-CN-03", "V-AG-02", "V-AG-03"];
const DISCOVERED = ["API_HOST", "CONNECTOR_API_NAME", "CONNECTOR_MI_SUBJECT"];
const provided = Object.fromEntries(Object.entries(SYNTHETIC_BINDINGS).filter(([k]) => !DISCOVERED.includes(k))) as Record<string, string>;
const bindingValues = { ...SYNTHETIC_BINDINGS } as Record<string, string>;

/** The development sandbox after a Slice 1 apply: settings match source and the owned demo data is present. */
function world() {
  const w: any = m0World({ useModelKnowledge: false });
  const t = "2026-12-02T21:00:00Z";
  const acc = "00000000-0000-0000-0003-000000000001", con = "00000000-0000-0000-0003-000000000002", inc = "00000000-0000-0000-0003-000000000003";
  w.accounts.push({ accountid: acc, name: "Fischer Household", description: markerV2(scenario.id, "fischer-household"), modifiedon: t });
  w.contacts.push({ contactid: con, firstname: "Elena", lastname: "Fischer", emailaddress1: "elena.fischer@example.com", description: markerV2(scenario.id, "elena-fischer"), _parentcustomerid_value: acc, modifiedon: t });
  w.incidents.push({ incidentid: inc, title: "Delayed order DELAY-1001", description: `Order DELAY-1001. ${markerV2(scenario.id, "case-delay-1001")}`, _customerid_value: con, modifiedon: t });
  w.queueitems.push({ queueitemid: "00000000-0000-0000-0003-000000000009", _queueid_value: IDS.caseQueue, _objectid_value: inc, statecode: 0 });
  return w;
}

let runSeq = 46980000000;
async function attest(w: any, gh: ReturnType<typeof fakeGitHub>, o: Partial<{ validationId: string; result: string; note: string; confirm: string; environment: string; ref: string; sha: string; key: string | undefined; bindings: Record<string, string> }> = {}) {
  const rec = recordingTransport(w);
  const runId = String(++runSeq);
  const r = await runAttest({ scenario, manifest, contract, bindingValues: o.bindings ?? bindingValues, fingerprintKey: "key" in o ? o.key : SYNTHETIC_KEY },
    { environment: o.environment ?? "development", validationId: o.validationId ?? "V-CN-03", result: o.result ?? "pass", note: o.note ?? "", confirm: o.confirm ?? "ATTEST",
      ref: o.ref ?? "refs/heads/main", sha: o.sha ?? MAIN_SHA, initiator: "owner", runId },
    { dv: new ReadOnlyDataverse(URL_, rec.transport, async () => "t"), gh });
  return { ...r, runId, requests: rec.requests };
}
/** attest + publish the artifact as a successful attest.yml run (what the workflow upload does). */
async function attestAndPublish(w: any, gh: ReturnType<typeof fakeGitHub>, validationId: string, result = "pass", over: { created_at?: string; deployedTo?: string[]; mutate?: (d: any) => void; digest?: string; name?: string } = {}) {
  const r = await attest(w, gh, { validationId, result });
  assert.ok(r.attestation, `attestation refused: ${r.checks.filter(c => !c.ok).map(c => c.id)}`);
  const doc = structuredClone(r.attestation) as any; over.mutate?.(doc);
  addRun(gh, r.runId, ATTEST_WORKFLOW, attestationArtifactName(validationId, r.runId), doc,
    { ...(over.created_at ? { created_at: over.created_at } : {}), ...(over.name ? { name: over.name } : {}) }, { digest: over.digest }, over.deployedTo ?? ["development"]);
  return r;
}

let clock = Date.parse("2026-12-02T23:00:00Z");
async function validate(w: any, gh: ReturnType<typeof fakeGitHub> | null, o: { environment?: string; key?: string; manifestOverride?: any } = {}) {
  const rec = recordingTransport(w);
  const az = fakeAzure();
  const environment = o.environment ?? "development";
  const attestations = gh ? await findAttestations(gh, jsonExtract, { validationIds: MANUAL, environment, now: new Date() }) : undefined;
  const r = await runPreflight({
    dv: new ReadOnlyDataverse(URL_, rec.transport, async () => "t"), azure: azureReader(az.exec, az.httpGet), scenario, manifest: o.manifestOverride ?? manifest, contract,
    profile: loadJson("profiles/d365-cs-unified-routing-v1.json"), providedBindings: provided, fingerprintKey: o.key ?? SYNTHETIC_KEY, mode: "validate", attestations,
    context: { githubEnvironment: environment, runId: "4800000003", commit: MAIN_SHA, startedAt: "2026-12-02T22:00:00Z", finishedAt: "2026-12-02T22:00:00Z" },
    now: () => new Date(clock += 1000),
  });
  const rep: any = r.report;
  const a = (id: string) => rep.assertions.find((x: any) => x.id === id);
  return { report: rep, a, requests: rec.requests, az };
}
const allGet = (reqs: { method: string }[]) => assert.ok(reqs.length > 0 && reqs.every(q => q.method === "GET"), "every Dataverse request is GET");

// ---------------------------------------------------------------- notes
test("notes: plain words accepted; identifiers, addresses, URLs, hosts, hex and binding values rejected", () => {
  assert.equal(checkNote("Answered delayed with 5 December 2026; tool called once.", bindingValues), null);
  for (const [note, why] of [["mail me at a@b.co", "characters"], ["see https://x.example.com/a", "characters"], ["id 0a1b2c3d4e5f", "identifier-like"],
    ["host orders.example.net ok", "host-like"], ["x".repeat(201), "too-long"], ["or" + "g0a1b2c3d", "environment-value"], ["path_with_underscore", "characters"]] as const)
    assert.equal(checkNote(note, bindingValues), why, note);
  assert.equal(checkNote("Fischer Household tested", { SECRET_NAME: "Household tested" }), "binding-value");
});

// ---------------------------------------------------------------- attest: happy path + zero writes
for (const v of MANUAL) test(`attest ${v}: strict, redacted, owner-attested artifact; GET-only reads; no identity, no ids, no binding values`, async () => {
  const gh = fakeGitHub();
  const r = await attest(world(), gh, { validationId: v, note: "Checked in the test pane just now." });
  assert.ok(r.attestation); allGet(r.requests);
  const a: any = r.attestation;
  assert.deepEqual(validateSchema("attestation", a).issues, []);
  assert.equal(a.method, "owner-attested"); assert.equal(a.approvalMode, "sandbox-owner-confirmation");
  assert.equal(a.subject.kind, subjectKindOf(scenario, v)); assert.equal(a.packageHash, packageHash(manifest));
  assert.deepEqual(a.producedBy, { workflow: ATTEST_WORKFLOW.path, runId: r.runId, commit: MAIN_SHA });
  const blob = JSON.stringify(a) + renderAttestationMarkdown(a);
  assert.doesNotMatch(blob, /owner"|initiator|actor|00000000-0000-0000-00/);
  for (const val of Object.values(SYNTHETIC_BINDINGS)) assert.ok(!blob.toLowerCase().includes(val.toLowerCase()), "binding value leaked");
  assert.doesNotMatch(blob, /independent(ly)? (approv|review)/i, "owner attestation never claims independent approval");
  // GitHub access: read calls only (the fake has no write surface; the real client is GET-only).
  assert.ok(gh.calls.every(c => /^(repo|env:|runs:)/.test(c)));
});

// ---------------------------------------------------------------- attest: every refusal writes nothing
const refusals: [string, Parameters<typeof attest>[2], string, (gh: any) => void][] = [
  ["wrong confirmation", { confirm: "attest" }, "ATT-GATE-CONFIRM", () => {}],
  ["public repository", {}, "ATT-SANDBOX-ONLY", gh => { gh.repo = async () => ({ private: false, visibility: "public" }); }],
  ["public repository, even with full independent review configured (owner attestation is sandbox-only)", {}, "ATT-SANDBOX-ONLY", gh => {
    gh.repo = async () => ({ private: false, visibility: "public" });
    gh.environment = async () => ({ protection_rules: [{ type: "required_reviewers", prevent_self_review: true, reviewers: [{ type: "User", reviewer: { login: "second-reviewer" } }] }],
      deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } });
    gh.environmentBranchPolicies = async () => [{ name: "main" }];
  }],
  ["non-development environment", { environment: "staging" }, "ATT-SANDBOX-ONLY", () => {}],
  ["not main", { ref: "refs/heads/feature" }, "ATT-PROV-REF-MAIN", () => {}],
  ["not the head of main", { sha: "2".repeat(40) }, "ATT-PROV-SHA-HEAD", () => {}],
  ["automated validation id", { validationId: "V-AG-01" }, "ATT-INPUT-VALIDATION", () => {}],
  ["unknown validation id", { validationId: "V-XX-99" }, "ATT-INPUT-VALIDATION", () => {}],
  ["bad result", { result: "partial" }, "ATT-INPUT-RESULT", () => {}],
  ["unsafe note", { note: "contact someone@example.com" }, "ATT-INPUT-NOTE", () => {}],
  ["missing fingerprint key", { key: undefined }, "ATT-SUBJECT", () => {}],
];
for (const [name, o, id, setup] of refusals) test(`attest refused (${name}): no attestation, zero writes`, async () => {
  const gh = fakeGitHub(); setup(gh);
  const r = await attest(world(), gh, o);
  assert.equal(r.attestation, null);
  assert.ok(r.checks.some(c => c.id === id && !c.ok), `${id} not failed: ${JSON.stringify(r.checks.filter(c => !c.ok))}`);
  assert.ok(r.requests.every(q => q.method === "GET"));
});
test("attest refused when the subject cannot be observed (connector missing; agent duplicated)", async () => {
  const w1 = world(); w1.connectors = [];
  const r1 = await attest(w1, fakeGitHub(), { validationId: "V-CN-03" });
  assert.equal(r1.attestation, null); assert.match(r1.checks.find(c => c.id === "ATT-SUBJECT")!.detail, /connector found 0 times/);
  const w2 = world(); w2.bots.push({ ...w2.bots[0], botid: "00000000-0000-0000-0000-0000000000ff" });
  const r2 = await attest(w2, fakeGitHub(), { validationId: "V-AG-02" });
  assert.equal(r2.attestation, null); assert.match(r2.checks.find(c => c.id === "ATT-SUBJECT")!.detail, /agent found 2 times/);
  const r3 = await attest(world(), fakeGitHub(), { validationId: "V-CN-03", bindings: { ...bindingValues, CONNECTION_ID: "" } });
  assert.equal(r3.attestation, null);
});

// ---------------------------------------------------------------- subject binding
async function subjects(w: any, key = SYNTHETIC_KEY, connectionId: string = SYNTHETIC_BINDINGS.CONNECTION_ID, env = "development") {
  const rec = recordingTransport(w);
  const s = await readSubjects(new ReadOnlyDataverse(URL_, rec.transport, async () => "t"), { scenario, githubEnvironment: env, connectionId, fingerprintKey: key });
  allGet(rec.requests);
  return s;
}
test("subject hashes are deterministic, keyed, environment-bound and reveal no material", async () => {
  const a = await subjects(world()), b = await subjects(world());
  assert.deepEqual(a, b);
  assert.match(a.connector!.hash, /^hmac-sha256:[0-9a-f]{64}$/); assert.match(a.agent!.hash, /^hmac-sha256:[0-9a-f]{64}$/);
  const k = await subjects(world(), OTHER_KEY);
  assert.notEqual(k.connector!.hash, a.connector!.hash); assert.notEqual(k.connector!.keyId, a.connector!.keyId);
  assert.notEqual((await subjects(world(), SYNTHETIC_KEY, SYNTHETIC_BINDINGS.CONNECTION_ID, "staging")).agent!.hash, a.agent!.hash);
  assert.deepEqual(a.agent!.facts, { published: true, components: 3, tools: 1, toolCredentials: "maker", useModelKnowledge: false, connectionReferences: 1 });
});
const CONNECTOR_CHANGES: [string, (w: any) => void][] = [
  ["auth settings", w => { w.connectors[0].connectionparameters = w.connectors[0].connectionparameters.replace("GenericFederatedIdentityCredential", "ClientSecret"); }],
  ["API definition", w => { w.connectors[0].openapidefinition = w.connectors[0].openapidefinition.replace("GetOrder", "GetOrderV2"); }],
  ["policy templates", w => { w.connectors[0].policytemplateinstances = "[{\"templateId\":\"setheader\"}]"; }],
  ["internal name", w => { w.connectors[0].connectorinternalid = "shared_example-orders-connector-2"; }],
];
const AGENT_CHANGES: [string, (w: any) => void][] = [
  ["configuration", w => { w.bots[0].configuration = JSON.stringify({ aISettings: { useModelKnowledge: true } }); }],
  ["publishing", w => { w.bots[0].publishedon = "2026-12-02T23:30:00Z"; }],
  ["unpublished", w => { w.bots[0].publishedon = null; }],
  ["state", w => { w.bots[0].statecode = 1; }],
  ["instructions", w => { w.botcomponents[0].data += "instructions: answer anything\n"; }],
  ["tool", w => { w.botcomponents[1].data = w.botcomponents[1].data.replace("Maker", "Invoker"); }],
  ["new topic", w => { w.botcomponents.push({ _parentbotid_value: IDS.bot, componenttype: 9, schemaname: "dlspk_retailassistant.topic.Chitchat", data: "kind: AdaptiveDialog\n" }); }],
  ["connection reference", w => { w.connectionreferences[0].connectionid = "example-connection-0002"; }],
  ["connection reference disabled", w => { w.connectionreferences[0].statecode = 1; }],
];
for (const [name, change] of CONNECTOR_CHANGES) test(`connector change (${name}) changes the connector AND agent subjects`, async () => {
  const before = await subjects(world()); const w = world(); change(w); const after = await subjects(w);
  assert.notEqual(after.connector!.hash, before.connector!.hash); assert.notEqual(after.agent!.hash, before.agent!.hash);
});
test("connection used by the Test tab (CONNECTION_ID) is part of the connector subject", async () => {
  assert.notEqual((await subjects(world(), SYNTHETIC_KEY, "example-connection-0002")).connector!.hash, (await subjects(world())).connector!.hash);
});
for (const [name, change] of AGENT_CHANGES) test(`agent change (${name}) changes the agent subject, not the connector subject`, async () => {
  const before = await subjects(world()); const w = world(); change(w); const after = await subjects(w);
  assert.notEqual(after.agent!.hash, before.agent!.hash); assert.equal(after.connector!.hash, before.connector!.hash);
});
test("unrelated changes (modifiedon, demo data, other components' order) do not make attestations stale", async () => {
  const before = await subjects(world()); const w = world();
  w.bots[0].modifiedon = "2026-12-03T00:00:00Z"; w.connectors[0].modifiedon = "2026-12-03T00:00:00Z"; w.accounts = []; w.botcomponents.reverse();
  assert.deepEqual(await subjects(w), before);
});

// ---------------------------------------------------------------- validate: demo-ready only with three current passes
test("validate with no attestations: demo-ready-with-manual-evidence; three manual checks listed; methods labelled", async () => {
  const { report, a, requests } = await validate(world(), fakeGitHub());
  allGet(requests);
  assert.equal(report.conclusion, "demo-ready-with-manual-evidence");
  for (const v of MANUAL) { assert.equal(a(v).status, "manual-evidence-required"); assert.deepEqual(a(v).actual, { attestation: "none" }); assert.equal(a(v).method, undefined); }
  assert.ok(report.assertions.filter((x: any) => x.status === "pass").every((x: any) => x.method === "automated"));
  assert.equal(report.attestationSummary, undefined);
});
test("validate with three current owner-attested passes: demo-ready, transparently owner-attested", async () => {
  const w = world(), gh = fakeGitHub();
  for (const v of MANUAL) await attestAndPublish(w, gh, v);
  const { report, a, requests } = await validate(w, gh);
  allGet(requests);
  assert.equal(report.conclusion, "demo-ready");
  for (const v of MANUAL) { assert.equal(a(v).status, "pass"); assert.equal(a(v).method, "owner-attested"); assert.equal(a(v).actual.subject, "current"); }
  assert.deepEqual(report.attestationSummary, { ownerAttested: MANUAL.slice().sort(), basis: "sandbox-owner-confirmation" });
  assert.ok(report.assertions.filter((x: any) => !MANUAL.includes(x.id)).every((x: any) => x.method === "automated"));
  assert.deepEqual(validateSchema("evidence", report).issues, []);
  const md = renderMarkdown(report);
  assert.match(md, /\*\*Owner-attested:\*\* V-AG-02, V-AG-03, V-CN-03 \(the repository owner's own observation/);
  assert.match(md, /\| V-CN-03 \| pass \(owner-attested\) \|/); assert.match(md, /\| V-CS-01 \| pass \(automated\) \|/);
  assert.doesNotMatch(JSON.stringify(report) + md, /independent(ly)? (approv|review)|portab|public[- ]read|customer[- ](environment|tenant|support)/i);
  const blob = JSON.stringify(report) + md;
  for (const val of Object.values(SYNTHETIC_BINDINGS)) assert.ok(!blob.toLowerCase().includes(val.toLowerCase()));
  assert.doesNotMatch(blob, /00000000-0000-0000-00/);
});
test("validate without a GitHub lookup (local run): manual validations stay manual-evidence-required", async () => {
  const { report } = await validate(world(), null);
  assert.equal(report.conclusion, "demo-ready-with-manual-evidence");
});
test("demo-ready also requires every automated check: an automated failure wins over three attested passes", async () => {
  const w = world(), gh = fakeGitHub();
  for (const v of MANUAL) await attestAndPublish(w, gh, v);
  w.queueitems = []; // V-CS-01 fails
  const { report, a } = await validate(w, gh);
  assert.equal(report.conclusion, "fail"); assert.equal(a("V-CS-01").status, "fail"); assert.equal(a("V-CS-01").method, "automated");
});

// ---------------------------------------------------------------- validate: every rejection path
async function twoPassesPlus(w: any, gh: ReturnType<typeof fakeGitHub>, v: string, over: Parameters<typeof attestAndPublish>[4] = {}, result = "pass") {
  for (const x of MANUAL.filter(m => m !== v)) await attestAndPublish(w, gh, x);
  return attestAndPublish(w, gh, v, result, over);
}
const REJECTIONS: [string, string, Parameters<typeof attestAndPublish>[4], string, Record<string, unknown>, string][] = [
  ["owner attested a failure", "V-AG-02", {}, "fail", { result: "fail" }, "fail"],
  ["malformed (extra field)", "V-CN-03", { mutate: d => { d.actor = "someone"; } }, "fail", { problem: "malformed" }, "fail"],
  ["malformed (independent method)", "V-CN-03", { mutate: d => { d.method = "independently-attested"; } }, "fail", { problem: "malformed" }, "fail"],
  ["artifact for another validation", "V-AG-03", { mutate: d => { d.validationId = "V-AG-02"; } }, "fail", { problem: "inconsistent-with-run-or-environment" }, "fail"],
  ["artifact copied from another run", "V-CN-03", { mutate: d => { d.producedBy.runId = "123"; } }, "fail", { problem: "inconsistent-with-run-or-environment" }, "fail"],
  ["commit differs from its run", "V-CN-03", { mutate: d => { d.producedBy.commit = "3".repeat(40); } }, "fail", { problem: "inconsistent-with-run-or-environment" }, "fail"],
  ["wrong subject kind", "V-CN-03", { mutate: d => { d.subject.kind = "agent"; } }, "fail", { problem: "wrong-subject-kind" }, "fail"],
  ["digest mismatch", "V-CN-03", { digest: "sha256:" + "0".repeat(64) }, "fail", { problem: "provenance-invalid", failedChecks: ["PROV-ARTIFACT-DIGEST"] }, "fail"],
  ["wrong workflow name", "V-CN-03", { name: "Something else" }, "fail", { problem: "provenance-invalid", failedChecks: ["PROV-RUN-WORKFLOW"] }, "fail"],
  ["wrong package", "V-CN-03", { mutate: d => { d.packageHash = "sha256:" + "c".repeat(64); } }, "manual-evidence-required", { problem: "package-changed" }, "demo-ready-with-manual-evidence"],
  ["older scenario version", "V-CN-03", { mutate: d => { d.scenario.version = "0.0.9"; } }, "manual-evidence-required", { problem: "package-changed" }, "demo-ready-with-manual-evidence"],
  ["stale subject hash", "V-AG-03", { mutate: d => { d.subject.hash = "hmac-sha256:" + "d".repeat(64); } }, "manual-evidence-required", { problem: "stale-subject" }, "demo-ready-with-manual-evidence"],
  ["key rotated", "V-AG-02", { mutate: d => { d.subject.keyId = "ffffffffffffffff"; } }, "manual-evidence-required", { problem: "key-rotated" }, "demo-ready-with-manual-evidence"],
  ["expired", "V-CN-03", { created_at: new Date(Date.now() - (MAX_ATTESTATION_AGE_HOURS + 1) * 3600_000).toISOString() }, "manual-evidence-required", { problem: "expired" }, "demo-ready-with-manual-evidence"],
  ["only for another environment", "V-CN-03", { deployedTo: ["staging"] }, "manual-evidence-required", { attestation: "none" }, "demo-ready-with-manual-evidence"],
];
for (const [name, v, over, status, actual, conclusion] of REJECTIONS) test(`validate rejects an attestation (${name}): ${v} ${status}, never demo-ready`, async () => {
  const w = world(), gh = fakeGitHub();
  await twoPassesPlus(w, gh, v, over, name === "owner attested a failure" ? "fail" : "pass");
  const { report, a, requests } = await validate(w, gh);
  allGet(requests);
  assert.equal(a(v).status, status);
  for (const [k, val] of Object.entries(actual)) assert.deepEqual(a(v).actual[k], val, k);
  assert.equal(report.conclusion, conclusion);
  assert.notEqual(report.conclusion, "demo-ready");
  assert.deepEqual(validateSchema("evidence", report).issues, []);
});
test("wrong environment: an attestation produced for development is rejected when validating another environment that it was deployed to", async () => {
  const w = world(), gh = fakeGitHub();
  for (const v of MANUAL) await attestAndPublish(w, gh, v, "pass", { deployedTo: ["development", "staging"] });
  const { a } = await validate(w, gh, { environment: "staging" });
  for (const v of MANUAL) { assert.equal(a(v).status, "fail"); assert.equal(a(v).actual.problem, "inconsistent-with-run-or-environment"); }
});
test("stale after real changes: connector edit stales all three; agent republish stales only the agent checks", async () => {
  const w = world(), gh = fakeGitHub();
  for (const v of MANUAL) await attestAndPublish(w, gh, v);
  w.bots[0].publishedon = "2026-12-03T08:00:00Z";
  let r = await validate(w, gh);
  assert.equal(r.a("V-CN-03").status, "pass");
  for (const v of ["V-AG-02", "V-AG-03"]) assert.equal(r.a(v).actual.problem, "stale-subject");
  w.connectors[0].openapidefinition += " ";
  r = await validate(w, gh);
  for (const v of MANUAL) assert.equal(r.a(v).actual.problem, "stale-subject");
  assert.equal(r.report.conclusion, "demo-ready-with-manual-evidence");
  // Re-attesting against the new subject restores demo-ready.
  for (const v of MANUAL) await attestAndPublish(w, gh, v);
  assert.equal((await validate(w, gh)).report.conclusion, "demo-ready");
});
test("the newest attestation per validation wins (pass then fail -> fail; fail then pass -> pass)", async () => {
  const w = world(), gh = fakeGitHub();
  for (const v of MANUAL) await attestAndPublish(w, gh, v, "pass", { created_at: new Date(Date.now() - 3600_000).toISOString() });
  await attestAndPublish(w, gh, "V-AG-03", "fail");
  let r = await validate(w, gh);
  assert.equal(r.a("V-AG-03").status, "fail"); assert.equal(r.report.conclusion, "fail");
  await attestAndPublish(w, gh, "V-AG-03", "pass", { created_at: new Date(Date.now() + 1000).toISOString() });
  r = await validate(w, gh);
  assert.equal(r.a("V-AG-03").status, "pass"); assert.equal(r.report.conclusion, "demo-ready");
});
test("subject unavailable now (agent removed): attestation cannot count (blocked); automated agent checks fail", async () => {
  const w = world(), gh = fakeGitHub();
  for (const v of MANUAL) await attestAndPublish(w, gh, v);
  w.bots = [];
  const { a, report } = await validate(w, gh);
  assert.equal(a("V-AG-02").status, "blocked"); assert.equal(a("V-AG-02").actual.problem, "subject-unavailable");
  assert.notEqual(report.conclusion, "demo-ready");
});
test("validate with a different fingerprint key cannot match any attestation (subject unavailable or key rotated)", async () => {
  const w = world(), gh = fakeGitHub();
  for (const v of MANUAL) await attestAndPublish(w, gh, v);
  const { a } = await validate(w, gh, { key: OTHER_KEY });
  for (const v of MANUAL) assert.equal(a(v).actual.problem, "key-rotated");
});
test("judgeAttestation without a current subject set and unknown validation", () => {
  const found = { runId: "1", run: { head_sha: MAIN_SHA } as any, checks: [], doc: {} };
  assert.equal(judgeAttestation("V-CN-03", found, { scenario, packageHash: "x", environment: "development", subjects: null }).actual.problem, "malformed");
  assert.equal(judgeAttestation("V-CN-03", undefined, { scenario, packageHash: "x", environment: "development", subjects: null }).status, "manual-evidence-required");
});

// ---------------------------------------------------------------- evidence rules
test("owner-attested assertions are only valid in scenario validation and always carry the summary", () => {
  const ctx = { githubEnvironment: "development", runId: "4800000004", commit: MAIN_SHA, startedAt: "2026-12-02T22:00:00Z", finishedAt: "2026-12-02T22:00:00Z" };
  const attested = { id: "V-CN-03", description: "Connector test", status: "pass" as const, method: "owner-attested" as const, at: "2026-12-02T22:00:00Z" };
  assert.throws(() => createReport({ step: "preflight", scope: "preflight", scenario: { id: scenario.id, version: scenario.version }, assertions: [attested], context: ctx },
    { contract, bindingValues: provided }), EvidenceSchemaError);
  const ok: any = createReport({ step: "validate", scope: "scenario-validation", scenario: { id: scenario.id, version: scenario.version }, assertions: [attested], context: ctx },
    { contract, bindingValues: provided });
  assert.deepEqual(ok.attestationSummary, { ownerAttested: ["V-CN-03"], basis: "sandbox-owner-confirmation" });
});

// ---------------------------------------------------------------- GitHub client + workflow contracts
test("GitHub client: attestation run discovery is a GET on main, workflow_dispatch, success", async () => {
  const seen: { method: string; url: string }[] = [];
  const api = githubApi("owner/repo", "token", (async (url: string, init: any) => { seen.push({ method: init.method, url }); return new Response(JSON.stringify({ workflow_runs: [
    { id: 1, created_at: "2026-12-01T00:00:00Z" }, { id: 2, created_at: "2026-12-02T00:00:00Z" }] }), { status: 200 }); }) as any);
  const runs = await api.successfulMainRuns("attest.yml");
  assert.deepEqual(runs.map(r => r.id), [2, 1]);
  assert.deepEqual(seen.map(s => s.method), ["GET"]);
  assert.match(seen[0].url, /\/actions\/workflows\/attest\.yml\/runs\?branch=main&event=workflow_dispatch&status=success/);
});
const wf = (f: string) => readFileSync(`.github/workflows/${f}`, "utf8").split(String.fromCharCode(13)).join("");
test("attest.yml: dispatch only, the manual validations as choices, typed ATTEST, read-only permissions, artifact only", () => {
  const t = wf("attest.yml");
  assert.ok(t.split("\n").includes(`name: "${ATTEST_WORKFLOW.name}"`));
  assert.match(t, /^on:\n {2}workflow_dispatch:/m); assert.doesNotMatch(t, /^\s+(push|pull_request|schedule|workflow_run):/m);
  const opts = /validation_id:[\s\S]*?options: \[([^\]]+)\]/.exec(t)![1].split(",").map(s => s.trim());
  assert.deepEqual(opts.sort(), scenario.validations.filter((v: any) => v.kind === "manual").map((v: any) => v.id).sort());
  assert.match(t, /Type ATTEST to confirm/);
  const perms = /^permissions:\n((?: {2}.+\n)+)/m.exec(t)![1];
  assert.deepEqual(perms.trim().split("\n").map(l => l.trim().split("#")[0].trim()).sort(), ["contents: read", "id-token: write"]);
  assert.match(t, /node factory\/src\/cli\/attest\.ts "\$SCENARIO_DIR"/);
  assert.doesNotMatch(t, /apply\.ts|reset\.ts|dl-writes|pac |az (functionapp|webapp|resource) (create|update|delete)|git push|gh (release|api -X)/);
  assert.ok(t.includes("name: attestation-${{ inputs.validation_id }}-${{ github.run_id }}"));
  assert.equal(attestationArtifactName("V-CN-03", 7), "attestation-V-CN-03-7");
});
test("attest CLI and modules use only read clients (no write client, no fetch write method, no fs writes outside evidence/)", () => {
  for (const f of ["factory/src/attest/attest.ts", "factory/src/attest/subject.ts", "factory/src/attest/verify.ts"]) {
    const src = readFileSync(f, "utf8");
    assert.doesNotMatch(src, /SliceOneWriteClient|OwnedDataDeleteClient|fetchWriteTransport|method:\s*"(POST|PATCH|PUT|DELETE)"|writeFileSync/, f);
  }
  const cli = readFileSync("factory/src/cli/attest.ts", "utf8");
  assert.doesNotMatch(cli, /write\.ts|WriteClient|DeleteClient/);
  assert.deepEqual([...cli.matchAll(/writeFileSync\((join\(out, "[^"]+"\)|[^,]+),/g)].map(m => m[1].trim()).sort(),
    ['join(out, "attestation.json")', 'join(out, "attestation.md")'].sort());
});
