// Public-readiness batch 1: honest workflow outcomes. Executable tests of the four GitHub Actions entry points
// (preflight/validate, apply, reset, attest): input parsing, confirmation handling, exit-code mapping and which
// evidence files are written. The entry points run in-process with fakes (fake Dataverse, fake Azure, fake GitHub)
// and, for usage errors, as real child processes (node <cli>.ts) to prove the process exit codes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { ReadOnlyDataverse } from "../../factory/src/dataverse/readonly.ts";
import { azureReader } from "../../factory/src/azure/readonly.ts";
import { SliceOneWriteClient, OwnedDataDeleteClient } from "../../factory/src/dataverse/write.ts";
import { exitCodeFor, parseScenarioDir, parseApplyRequest, parseResetArgs, parseAttestRequest, UsageError, EXIT } from "../../factory/src/cli/common.ts";
import { main as preflightMain } from "../../factory/src/cli/preflight.ts";
import { main as applyMain } from "../../factory/src/cli/apply.ts";
import { main as resetMain } from "../../factory/src/cli/reset.ts";
import { main as attestMain } from "../../factory/src/cli/attest.ts";
import { PLAN_WORKFLOW } from "../../factory/src/apply/apply.ts";
import { RESET_WORKFLOW } from "../../factory/src/reset/reset.ts";
import { SYNTHETIC_BINDINGS, SYNTHETIC_KEY, PKG } from "../tools/plan-helpers.ts";
import { m0World, recordingTransport, fakeAzure, IDS, type Faults } from "../tools/fake-dataverse.ts";
import { fakeGitHub, addRun, jsonExtract, MAIN_SHA } from "../tools/fake-github.ts";

const URL_ = "https://example.crm.dynamics.com";
const DISCOVERED = ["API_HOST", "CONNECTOR_API_NAME", "CONNECTOR_MI_SUBJECT"];
const provided = Object.fromEntries(Object.entries(SYNTHETIC_BINDINGS).filter(([k]) => !DISCOVERED.includes(k))) as Record<string, string>;
const ENV = { ...provided, DL_BINDING_FINGERPRINT_KEY: SYNTHETIC_KEY, TARGET_ENVIRONMENT: "development", GITHUB_RUN_ID: "4900000001",
  GITHUB_SHA: MAIN_SHA, GITHUB_REF: "refs/heads/main", GITHUB_ACTOR: "owner" };
const HASH = "sha256:" + "a".repeat(64);
const quiet = { log: console.log };
const tmp = () => mkdtempSync(join(tmpdir(), "dl-cli-"));
const files = (dir: string) => (existsSync(dir) ? readdirSync(dir).sort() : []);
function fakes(world: any, faults: Faults = {}) {
  const rec = recordingTransport(world, faults), az = fakeAzure();
  return { rec, dv: new ReadOnlyDataverse(URL_, rec.transport, async () => "t"), azure: azureReader(az.exec, az.httpGet) };
}
const writes = (rec: { requests: { method: string }[] }) => rec.requests.filter(r => r.method !== "GET").length;
async function silent<T>(fn: () => Promise<T>): Promise<T> { console.log = () => {}; try { return await fn(); } finally { console.log = quiet.log; } }

// ---------------------------------------------------------------- exit-code mapping
test("exit codes: preflight/validate fail only on fail; apply/reset (and dry run) also on incomplete", () => {
  const table: [Parameters<typeof exitCodeFor>[0], string, number][] = [
    ["preflight", "fail", 1], ["preflight", "incomplete", 0], ["preflight", "preflight-complete-with-manual-evidence", 0], ["preflight", "preflight-complete", 0],
    ["validate", "fail", 1], ["validate", "incomplete", 0], ["validate", "demo-ready-with-manual-evidence", 0], ["validate", "demo-ready", 0],
    ["apply", "fail", 1], ["apply", "incomplete", 1], ["apply", "apply-complete-with-manual-evidence", 0], ["apply", "apply-complete", 0],
    ["reset", "fail", 1], ["reset", "incomplete", 1], ["reset", "reset-complete", 0],
    ["reset-dry-run", "fail", 1], ["reset-dry-run", "incomplete", 1], ["reset-dry-run", "preflight-complete", 0],
  ];
  for (const [kind, c, code] of table) assert.equal(exitCodeFor(kind, c), code, `${kind} ${c}`);
  assert.deepEqual(EXIT, { ok: 0, failed: 1, usage: 2 });
});

// ---------------------------------------------------------------- input parsing and confirmation handling
test("parsing: scenario directory, apply, reset and attest inputs; usage errors are UsageError", () => {
  assert.equal(parseScenarioDir(undefined), "scenarios/retail-delayed-order-chat");
  for (const bad of ["../etc", "scenarios/", "scenarios/A", "scenarios/x;rm", "other/x"]) assert.throws(() => parseScenarioDir(bad), UsageError, bad);
  const a = parseApplyRequest({ ...ENV, PLAN_RUN_ID: "123", PLAN_HASH: HASH, CONFIRM: "APPLY" });
  assert.deepEqual(a, { environment: "development", confirm: "APPLY", ref: "refs/heads/main", sha: MAIN_SHA, initiator: "owner", planRunId: "123", planHash: HASH });
  for (const e of [{ PLAN_RUN_ID: "12a", PLAN_HASH: HASH }, { PLAN_RUN_ID: "123", PLAN_HASH: "sha256:xyz" }, { PLAN_RUN_ID: "", PLAN_HASH: HASH }, { TARGET_ENVIRONMENT: "", PLAN_RUN_ID: "1", PLAN_HASH: HASH }])
    assert.throws(() => parseApplyRequest({ ...ENV, ...e }), UsageError, JSON.stringify(e));
  assert.deepEqual(parseResetArgs([PKG, "dry-run"], ENV), { mode: "dry-run", environment: "development" });
  assert.throws(() => parseResetArgs([PKG, "delete"], ENV), UsageError);
  assert.throws(() => parseResetArgs([PKG, "execute"], { ...ENV, DRY_RUN_RUN_ID: "1" }), UsageError);
  const r = parseResetArgs([PKG, "execute"], { ...ENV, DRY_RUN_RUN_ID: "7", IMPACT_HASH: HASH, CONFIRM: "RESET" });
  assert.equal(r.mode, "execute"); if (r.mode === "execute") assert.equal(r.request.confirm, "RESET");
  const t = parseAttestRequest({ ...ENV, VALIDATION_ID: "V-CN-03", RESULT: "pass", NOTE: "  plain words  ", CONFIRM: "ATTEST" });
  assert.equal(t.note, "plain words"); assert.equal(t.runId, "4900000001");
  // Confirmations are passed through exactly (the gate decides): no trimming or case folding.
  for (const c of [" APPLY", "apply", "APPLY "]) assert.equal(parseApplyRequest({ ...ENV, PLAN_RUN_ID: "1", PLAN_HASH: HASH, CONFIRM: c }).confirm, c);
});

// ---------------------------------------------------------------- preflight / validate
test("preflight CLI: evidence conclusion fail -> exit 1, evidence and plan still written, GET only", async () => {
  const out = tmp(), f = fakes(m0World()); // useModelKnowledge true -> V-AG-01 fails
  const code = await silent(() => preflightMain([PKG], ENV, { dv: f.dv, azure: f.azure, out }));
  assert.equal(code, 1);
  assert.equal(JSON.parse(readFileSync(join(out, "preflight.json"), "utf8")).conclusion, "fail");
  assert.deepEqual(files(out), ["plan.json", "preflight.json", "preflight.md"]);
  assert.equal(writes(f.rec), 0);
});
test("preflight CLI: with-manual-evidence -> exit 0; validate CLI writes validation files and exits 0 without attestations", async () => {
  const out = tmp(), f = fakes(m0World({ useModelKnowledge: false }));
  assert.equal(await silent(() => preflightMain([PKG], ENV, { dv: f.dv, azure: f.azure, out })), 0);
  // Validation includes V-CS-01, so it needs the applied demo data; without it the evidence is fail and the job fails.
  const out0 = tmp(), f0 = fakes(m0World({ useModelKnowledge: false }));
  assert.equal(await silent(() => preflightMain([PKG, "--validate"], ENV, { dv: f0.dv, azure: f0.azure, out: out0 })), 1);
  assert.equal(JSON.parse(readFileSync(join(out0, "validation.json"), "utf8")).conclusion, "fail");
  const out2 = tmp(), f2 = fakes(ownedWorld(true));
  assert.equal(await silent(() => preflightMain([PKG, "--validate"], ENV, { dv: f2.dv, azure: f2.azure, out: out2 })), 0);
  assert.deepEqual(files(out2), ["plan.json", "validation.json", "validation.md"]);
  assert.equal(JSON.parse(readFileSync(join(out2, "validation.json"), "utf8")).conclusion, "demo-ready-with-manual-evidence");
  // validate with a failing automated check -> exit 1
  const out3 = tmp(), f3 = fakes(m0World());
  assert.equal(await silent(() => preflightMain([PKG, "--validate"], { ...ENV, GH_API_TOKEN: "x" }, { dv: f3.dv, azure: f3.azure, gh: fakeGitHub(), extract: jsonExtract, out: out3 })), 1);
  assert.equal(writes(f.rec) + writes(f2.rec) + writes(f3.rec), 0);
});
test("preflight CLI: invalid usage throws before anything is read or written", async () => {
  const out = tmp();
  await assert.rejects(() => preflightMain(["scenarios/../x"], ENV, { out }), UsageError);
  await assert.rejects(() => preflightMain([PKG], { ...ENV, DATAVERSE_URL: undefined }, { out }), UsageError);
  assert.deepEqual(files(out), []);
});

// ---------------------------------------------------------------- apply
async function planArtifact(world: any, gh: ReturnType<typeof fakeGitHub>, runId: string) {
  const out = tmp(), f = fakes(world);
  await silent(() => preflightMain([PKG], { ...ENV, GITHUB_RUN_ID: runId }, { dv: f.dv, azure: f.azure, out }));
  const plan = JSON.parse(readFileSync(join(out, "plan.json"), "utf8"));
  addRun(gh, runId, PLAN_WORKFLOW, `preflight-${runId}`, plan);
  return plan;
}
async function runApplyCli(world: any, gh: any, env: Record<string, string | undefined>, faults: Faults = {}) {
  const out = tmp(), f = fakes(world, faults);
  const code = await silent(() => applyMain([PKG], env, { dv: f.dv, azure: f.azure, gh, extract: jsonExtract, out,
    writer: (id, q) => new SliceOneWriteClient(URL_, f.rec.transport, async () => "t", id, q) }));
  return { code, out, rec: f.rec };
}
test("apply CLI: completed apply -> exit 0; writes apply, journal and validation evidence", async () => {
  const world = m0World({ useModelKnowledge: false }), gh = fakeGitHub();
  const plan = await planArtifact(world, gh, "910");
  const r = await runApplyCli(world, gh, { ...ENV, PLAN_RUN_ID: "910", PLAN_HASH: plan.planHash, CONFIRM: "APPLY" });
  assert.equal(r.code, 0);
  assert.deepEqual(files(r.out), ["apply.json", "apply.md", "journal.jsonl", "validation.json", "validation.md"]);
  assert.equal(JSON.parse(readFileSync(join(r.out, "apply.json"), "utf8")).conclusion, "apply-complete");
  assert.equal(writes(r.rec), 4);
});
for (const confirm of ["apply", " APPLY", "APPLY ", "RESET", ""]) test(`apply CLI: confirmation ${JSON.stringify(confirm)} -> incomplete, exit 1, zero writes, evidence written`, async () => {
  const world = m0World({ useModelKnowledge: false }), gh = fakeGitHub();
  const plan = await planArtifact(world, gh, "911");
  const r = await runApplyCli(world, gh, { ...ENV, PLAN_RUN_ID: "911", PLAN_HASH: plan.planHash, CONFIRM: confirm });
  assert.equal(r.code, 1); assert.equal(writes(r.rec), 0);
  assert.equal(JSON.parse(readFileSync(join(r.out, "apply.json"), "utf8")).conclusion, "incomplete");
  assert.deepEqual(files(r.out), ["apply.json", "apply.md", "journal.jsonl"]);
});
test("apply CLI: a partial apply (unresolved write) is incomplete or fail and exits 1", async () => {
  const world = m0World({ useModelKnowledge: false }), gh = fakeGitHub();
  const plan = await planArtifact(world, gh, "912");
  const r = await runApplyCli(world, gh, { ...ENV, PLAN_RUN_ID: "912", PLAN_HASH: plan.planHash, CONFIRM: "APPLY" }, { status5xxOnWrite: [2, 3] });
  const c = JSON.parse(readFileSync(join(r.out, "apply.json"), "utf8")).conclusion;
  assert.ok(c === "incomplete" || c === "fail", c); assert.equal(r.code, 1);
});
test("apply CLI: missing or malformed plan inputs -> UsageError before any read; nothing written", async () => {
  const out = tmp();
  await assert.rejects(() => applyMain([PKG], { ...ENV, PLAN_RUN_ID: "x", PLAN_HASH: HASH, CONFIRM: "APPLY" }, { out }), UsageError);
  await assert.rejects(() => applyMain([PKG], { ...ENV, TARGET_ENVIRONMENT: "", PLAN_RUN_ID: "1", PLAN_HASH: HASH }, { out }), UsageError);
  assert.deepEqual(files(out), []);
});

// ---------------------------------------------------------------- reset
function ownedWorld(queued = false) {
  const w: any = m0World({ useModelKnowledge: false });
  if (queued) w.queueitems.push({ queueitemid: "00000000-0000-0000-0003-000000000009", _queueid_value: IDS.caseQueue, _objectid_value: "00000000-0000-0000-0003-000000000003", statecode: 0 });
  const desc = (k: string) => `[dl-factory v=2 scenario=retail-delayed-order-chat key=${k}]`;
  w.accounts.push({ accountid: "00000000-0000-0000-0003-000000000001", name: "Fischer Household", description: desc("fischer-household") });
  w.contacts.push({ contactid: "00000000-0000-0000-0003-000000000002", firstname: "Elena", lastname: "Fischer", emailaddress1: "elena.fischer@example.com", _parentcustomerid_value: "00000000-0000-0000-0003-000000000001", description: desc("elena-fischer") });
  w.incidents.push({ incidentid: "00000000-0000-0000-0003-000000000003", title: "Delayed order DELAY-1001", description: `Order DELAY-1001. ${desc("case-delay-1001")}`, _customerid_value: "00000000-0000-0000-0003-000000000002" });
  return w;
}
async function dryRunCli(world: any, gh: any, runId: string) {
  const out = tmp(), f = fakes(world);
  const code = await silent(() => resetMain([PKG, "dry-run"], { ...ENV, GITHUB_RUN_ID: runId }, { dv: f.dv, out }));
  const impact = JSON.parse(readFileSync(join(out, "impact.json"), "utf8"));
  addRun(gh, runId, RESET_WORKFLOW, `reset-impact-${runId}`, impact);
  return { code, out, impact, rec: f.rec };
}
async function executeCli(world: any, gh: any, env: Record<string, string>, faults: Faults = {}) {
  const out = tmp(), f = fakes(world, faults);
  const code = await silent(() => resetMain([PKG, "execute"], env, { dv: f.dv, gh, extract: jsonExtract, out, sleep: async () => {},
    deleter: allowed => new OwnedDataDeleteClient(URL_, f.rec.transport, async () => "t", allowed) }));
  return { code, out, rec: f.rec, report: existsSync(join(out, "reset.json")) ? JSON.parse(readFileSync(join(out, "reset.json"), "utf8")) : null };
}
test("reset CLI: dry run -> exit 0, impact.json (no record ids) and dry-run evidence; GET only", async () => {
  const d = await dryRunCli(ownedWorld(), fakeGitHub(), "920");
  assert.equal(d.code, 0); assert.equal(writes(d.rec), 0);
  assert.deepEqual(files(d.out), ["impact.json", "reset-dry-run.json", "reset-dry-run.md"]);
  assert.doesNotMatch(readFileSync(join(d.out, "impact.json"), "utf8"), /00000000-0000-0000-0003/);
});
test("reset CLI: execute completes -> exit 0; wrong confirmation -> incomplete, exit 1, zero deletes", async () => {
  const w = ownedWorld(), gh = fakeGitHub();
  const d = await dryRunCli(w, gh, "921");
  const bad = await executeCli(w, gh, { ...ENV, DRY_RUN_RUN_ID: "921", IMPACT_HASH: d.impact.impactHash, CONFIRM: "reset" });
  assert.equal(bad.code, 1); assert.equal(bad.report.conclusion, "incomplete"); assert.equal(writes(bad.rec), 0);
  assert.deepEqual(files(bad.out), ["journal.jsonl", "reset.json", "reset.md"]);
  const ok = await executeCli(w, gh, { ...ENV, DRY_RUN_RUN_ID: "921", IMPACT_HASH: d.impact.impactHash, CONFIRM: "RESET" });
  assert.equal(ok.code, 0); assert.equal(ok.report.conclusion, "reset-complete");
});
test("reset CLI: an unresolved deletion (partial reset) -> incomplete, exit 1 (never a green run)", async () => {
  const w = ownedWorld(), gh = fakeGitHub();
  const d = await dryRunCli(w, gh, "922");
  const r = await executeCli(w, gh, { ...ENV, DRY_RUN_RUN_ID: "922", IMPACT_HASH: d.impact.impactHash, CONFIRM: "RESET" }, { failBeforeWrite: [2, 3] });
  assert.equal(r.report.conclusion, "incomplete"); assert.equal(r.code, 1);
});
test("reset CLI: bad mode or missing execute inputs -> UsageError; nothing written", async () => {
  const out = tmp();
  await assert.rejects(() => resetMain([PKG, "delete"], ENV, { out }), UsageError);
  await assert.rejects(() => resetMain([PKG, "execute"], { ...ENV, DRY_RUN_RUN_ID: "1", IMPACT_HASH: "nope" }, { out }), UsageError);
  assert.deepEqual(files(out), []);
});

// ---------------------------------------------------------------- attest
test("attest CLI: success writes exactly attestation.json and attestation.md (exit 0); refusal writes nothing (exit 1)", async () => {
  const ok = tmp(), f = fakes(m0World({ useModelKnowledge: false }));
  const env = { ...ENV, VALIDATION_ID: "V-CN-03", RESULT: "pass", CONFIRM: "ATTEST", GITHUB_RUN_ID: "4900000002" };
  assert.equal(await silent(() => attestMain([PKG], env, { dv: f.dv, gh: fakeGitHub(), out: ok })), 0);
  assert.deepEqual(files(ok), ["attestation.json", "attestation.md"]);
  assert.equal(writes(f.rec), 0);
  for (const over of [{ CONFIRM: "attest" }, { RESULT: "maybe" }, { NOTE: "see someone@example.com" }, { TARGET_ENVIRONMENT: "staging" }]) {
    const out = tmp();
    assert.equal(await silent(() => attestMain([PKG], { ...env, ...over }, { dv: fakes(m0World()).dv, gh: fakeGitHub(), out })), 1, JSON.stringify(over));
    assert.deepEqual(files(out), [], JSON.stringify(over));
  }
});

// ---------------------------------------------------------------- real processes: entry detection and exit code 2
const CLI = (n: string) => resolve("factory", "src", "cli", `${n}.ts`);
for (const [name, args, env] of [
  ["preflight", ["scenarios/../../etc"], {}],
  ["apply", [PKG], { TARGET_ENVIRONMENT: "development", PLAN_RUN_ID: "abc" }],
  ["reset", [PKG, "wipe"], { TARGET_ENVIRONMENT: "development" }],
  ["attest", [PKG], {}],
] as [string, string[], Record<string, string>][]) test(`process: node ${name}.ts with invalid usage exits 2 and writes nothing`, () => {
  const cwd = tmp();
  try {
    const r = spawnSync(process.execPath, [CLI(name), ...args], { cwd, env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", ...env }, encoding: "utf8", timeout: 60_000 });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, new RegExp(`${name} failed: UsageError`));
    assert.deepEqual(files(cwd), [], "no evidence directory created");
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
