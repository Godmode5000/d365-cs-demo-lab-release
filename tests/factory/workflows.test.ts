// Milestone 2 workflow contracts: secret scope per step, no job-level env, secrets only, ignore-scripts, write
// workflows separated (own confirmation, shared write concurrency), provenance names coupled to the code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { PLAN_WORKFLOW } from "../../factory/src/apply/apply.ts";
import { RESET_WORKFLOW } from "../../factory/src/reset/reset.ts";

const NL = String.fromCharCode(10);
const wf = (f: string) => readFileSync(`.github/workflows/${f}`, "utf8").split(String.fromCharCode(13)).join("");
const noComments = (t: string) => t.split(NL).filter(l => !/^\s*#/.test(l)).join(NL);
const steps = (text: string) => text.slice(text.indexOf("jobs:")).split(/\n(?= {6}- )/).slice(1);
const secretsIn = (s: string) => [...new Set([...s.matchAll(/secrets\.([A-Z_]+)/g)].map(m => m[1]))].sort();
const name = (s: string) => /name: (.+)/.exec(s)?.[1] ?? /uses: (\S+)/.exec(s)?.[1] ?? "?";
const WRITE_GUARD_STEP = "Refuse before credentials unless the write gate passes";
const IDS = ["AZURE_CLIENT_ID", "AZURE_SUBSCRIPTION_ID", "AZURE_TENANT_ID"];
const BINDINGS = ["AZURE_CLIENT_ID", "AZURE_SUBSCRIPTION_ID", "AZURE_TENANT_ID", "CONNECTION_ID", "CONNECTOR_APP_ID", "DATAVERSE_URL", "DL_BINDING_FINGERPRINT_KEY",
  "MOCK_API_APP_ID", "MOCK_API_RESOURCE_GROUP", "RETAIL_AGENT_UPN"];
const MAIN_STEP: Record<string, string> = { "attest.yml": "Record owner attestation (read-only)", "apply.yml": "Apply Slice 1", "reset.yml": "Reset (dry run or execute)", "validate.yml": "Read-only validation", "preflight.yml": "Read-only preflight" };

for (const f of Object.keys(MAIN_STEP)) test(`${f}: no job-level env, secrets only, per-step scope, npm ci --ignore-scripts`, () => {
  const text = wf(f), st = steps(text);
  assert.doesNotMatch(text.slice(text.indexOf("jobs:")), /^ {4}env:/m);
  assert.doesNotMatch(text, /\bvars\./);
  for (const s of st) {
    const n = name(s);
    if (n.startsWith("Sign in")) assert.deepEqual(secretsIn(s), IDS, `${f}: login receives IDs only`);
    else if (n === MAIN_STEP[f]) assert.deepEqual(secretsIn(s), BINDINGS, `${f}: main step`);
    else assert.deepEqual(secretsIn(s), [], `${f}: ${n} must not receive secrets`);
    if (n !== MAIN_STEP[f] && n !== WRITE_GUARD_STEP) assert.doesNotMatch(s, /github\.token/, `${f}: ${n} must not receive the GitHub token`);
  }
  assert.match(st.find(s => /npm ci/.test(s))!, /npm ci [^\n]*--ignore-scripts/);
  assert.doesNotMatch(text, /run:[^\n]*\$\{\{\s*inputs\./, `${f}: inputs reach commands only via env`);
});

test("provenance coupling: the workflow names the code trusts equal the actual workflow names and paths", () => {
  assert.ok(wf("preflight.yml").split(NL).includes(`name: "${PLAN_WORKFLOW.name}"`), PLAN_WORKFLOW.name);
  assert.equal(PLAN_WORKFLOW.path, ".github/workflows/preflight.yml");
  assert.ok(wf("reset.yml").split(NL).includes(`name: "${RESET_WORKFLOW.name}"`), RESET_WORKFLOW.name);
  assert.equal(RESET_WORKFLOW.path, ".github/workflows/reset.yml");
});

test("write workflows: own typed confirmation, shared write concurrency, artifact read permission; read-only workflows have neither", () => {
  for (const [f, word] of [["apply.yml", "APPLY"], ["reset.yml", "RESET"]]) {
    const t = wf(f);
    assert.ok(t.includes(`ype ${word} to confirm`), `${f}: ${word} confirmation`);
    assert.ok(t.includes("group: dl-writes-${{ inputs.environment }}"), `${f}: shared write concurrency`);
    assert.match(t, /actions: read/); assert.match(t, /deployments: read/);
    assert.match(t, /cancel-in-progress: false/);
  }
  assert.doesNotMatch(noComments(wf("preflight.yml")), /actions: read|confirm|dl-writes/, "preflight.yml");
  // validate.yml reads attestation runs (actions/deployments: read) but has no confirmation and no write concurrency.
  assert.doesNotMatch(noComments(wf("validate.yml")), /confirm|dl-writes|: write(?<!id-token: write)/, "validate.yml");
});

test("apply.yml never deletes; only reset.yml runs the reset CLI; validate is the read-only preflight in validate mode", () => {
  assert.doesNotMatch(wf("apply.yml"), /reset\.ts|DELETE|delete/);
  assert.doesNotMatch(wf("validate.yml"), /apply\.ts|reset\.ts/);
  assert.ok(wf("validate.yml").includes('preflight.ts "$SCENARIO_DIR" --validate'));
  assert.ok(wf("reset.yml").includes('reset.ts "$SCENARIO_DIR" "$MODE"'));
  assert.ok(wf("reset.yml").includes("name: reset-impact-${{ github.run_id }}"));
  assert.ok(wf("preflight.yml").includes("name: preflight-${{ github.run_id }}"));
});

// ---- Public-readiness batch 1: Milestone 0 spike containment ----
// Every spike workflow is experimental: a secret-free `guard` job runs first and refuses unless the GitHub Environment
// is `development`, the run is on the current head of `main` and the confirmation is exactly `SPIKE`; every other job
// needs it. The environment input only offers `development`. This is not branch protection or independent approval.
const SPIKES = ["spike.yml", "spike-connector.yml", "spike-copilot.yml", "spike-mock-api.yml", "spike-replicate.yml", "spike-capture-agent.yml"];
const jobsOf = (t: string) => {
  const body = t.slice(t.indexOf("\njobs:\n") + 7);
  const parts = body.split(/\n(?=  [a-z][a-z0-9-]*:\s*\n)/);
  return Object.fromEntries(parts.map(p => [/^ {2}([a-z][a-z0-9-]*):/.exec(p)![1], p]));
};
const inputBlock = (t: string, name: string) => {
  const m = new RegExp(`\\n {6}${name}:\\n((?: {8}.*\\n)+)`).exec(t);
  return m ? m[1] : "";
};
const guardScript = (t: string) => {
  const g = jobsOf(t).guard;
  return g.slice(g.indexOf("run: |\n") + 7).split(NL).filter(l => l.startsWith("          ")).map(l => l.slice(10)).join(NL);
};

test("spike workflows exist exactly as listed (no unlisted spike workflow escapes containment)", () => {
  const all = readdirSync(".github/workflows").filter(f => /^spike/.test(f)).sort();
  assert.deepEqual(all, [...SPIKES].sort());
});
for (const f of SPIKES) test(`${f}: experimental header, development-only choice, required SPIKE, guard job first and needed by every job`, () => {
  const t = wf(f);
  assert.match(t, /# EXPERIMENTAL Milestone 0 spike\. This is NOT a factory workflow and NOT a supported deployment path\./);
  assert.match(t, /Containment is not branch protection and not independent approval/);
  assert.match(t, /refuses unless the repository is PRIVATE \(spikes never run in a public repository\)/);
  assert.match(t, /^on:\n {2}workflow_dispatch:/m);
  assert.doesNotMatch(t, /^\s+(push|pull_request|pull_request_target|schedule|workflow_run):/m, "dispatch only");
  const env = inputBlock(t, "environment");
  assert.match(env, /type: choice/); assert.match(env, /options: \[development\]/); assert.match(env, /default: development/);
  const confirm = inputBlock(t, "confirm");
  assert.match(confirm, /required: true/); assert.match(confirm, /Type SPIKE/);
  const jobs = jobsOf(t);
  assert.equal(Object.keys(jobs)[0], "guard", "guard is the first job");
  const g = jobs.guard;
  assert.doesNotMatch(g, /environment:|secrets\.|vars\.|azure\/login|id-token/, "guard runs without the environment, secrets or OIDC");
  assert.match(g, /permissions:\n {6}contents: read\n/);
  assert.ok(!guardScript(t).includes("${{"), "inputs reach the guard script only via env");
  for (const [name, body] of Object.entries(jobs)) if (name !== "guard") {
    assert.match(body, /\n {4}needs: guard\n/, `${f}: job ${name} must need guard`);
    assert.doesNotMatch(body, /- name: Refuse /, `${f}: old per-spike refuse step removed`);
  }
  assert.equal(guardScript(t), guardScript(wf("spike.yml")), "identical guard in every spike");
});

// Executes the guard script (bash) with a stubbed `gh` that returns the current head of main.
const bash = spawnSync("bash", ["-c", "echo ok"], { encoding: "utf8" });
const HEAD = "1".repeat(40);
const runGuard = (vars: Record<string, string>) => {
  // Stub: the repository call prints $FAKE_PRIVATE; the branch call prints the current head of main.
  const script = `gh() { case "$*" in *branches/main*) echo "${HEAD}";; *) echo "$FAKE_PRIVATE";; esac; }\n` + guardScript(wf("spike.yml"));
  return spawnSync("bash", ["-c", script], { encoding: "utf8", env: { PATH: process.env.PATH ?? "", GITHUB_REPOSITORY: "owner/repo", ...vars } });
};
const OK = { FAKE_PRIVATE: "true", TARGET_ENVIRONMENT: "development", CONFIRM: "SPIKE", GITHUB_REF: "refs/heads/main", GITHUB_SHA: HEAD };
test("spike guard (executed): passes only for a private repository + development + main + current head + SPIKE", { skip: bash.status !== 0 ? "bash not available" : false }, () => {
  assert.equal(runGuard(OK).status, 0, runGuard(OK).stderr);
  const cases: [Record<string, string>, RegExp][] = [
    [{ FAKE_PRIVATE: "false" }, /never run in a public repository/],
    [{ FAKE_PRIVATE: "" }, /never run in a public repository/],
    [{ TARGET_ENVIRONMENT: "replica" }, /development sandbox/],
    [{ TARGET_ENVIRONMENT: "" }, /development sandbox/],
    [{ GITHUB_REF: "refs/heads/feature" }, /from main/],
    [{ GITHUB_REF: "refs/tags/v1" }, /from main/],
    [{ GITHUB_SHA: "2".repeat(40) }, /current head of main/],
    [{ CONFIRM: "spike" }, /Type SPIKE/],
    [{ CONFIRM: "" }, /Type SPIKE/],
    [{ CONFIRM: "SPIKE " }, /Type SPIKE/],
  ];
  for (const [over, why] of cases) {
    const r = runGuard({ ...OK, ...over });
    assert.equal(r.status, 1, JSON.stringify(over));
    assert.match(r.stdout + r.stderr, why, JSON.stringify(over));
  }
});

// ---- Public-readiness batch 1: honest outcomes keep their evidence; attestation inputs in a safe order ----
test("factory workflows upload evidence even when the job fails (if: always())", () => {
  for (const f of ["preflight.yml", "validate.yml", "apply.yml", "reset.yml"]) {
    const uploads = steps(wf(f)).filter(s => /upload-artifact/.test(s));
    assert.ok(uploads.length > 0, f);
    for (const u of uploads) assert.match(u, /if: always\(\)/, `${f}: ${name(u)}`);
  }
});
test("attest.yml: the required ATTEST confirmation comes before the optional note", () => {
  const t = wf("attest.yml");
  assert.ok(t.indexOf("\n      confirm:\n") > 0 && t.indexOf("\n      confirm:\n") < t.indexOf("\n      note:\n"));
});

// ---- Public-preview hardening: no write-capable workflow can receive credentials in a public repository without the gate ----
const WRITE_GUARDED: Record<string, string> = { "apply.yml": "apply", "reset.yml": "reset", "attest.yml": "attest" };
const READ_ONLY_WITH_CREDENTIALS = ["preflight.yml", "validate.yml"];
for (const [f, op] of Object.entries(WRITE_GUARDED)) test(`${f}: write-guard job runs first without environment, secrets or OIDC, and the credential job needs it`, () => {
  const t = wf(f), jobs = jobsOf(t);
  assert.equal(Object.keys(jobs)[0], "write-guard");
  const g = jobs["write-guard"];
  assert.doesNotMatch(g, /environment:|secrets\.|vars\.|azure\/login|id-token|npm (ci|install)/, "no environment, secrets, OIDC or dependency install");
  assert.match(g, /permissions:\n {6}contents: read\n {6}actions: read/);
  assert.match(g, /persist-credentials: false/);
  assert.ok(g.includes(`run: node factory/src/cli/write-guard.ts ${op}\n`));
  assert.match(g, /CONFIRM: \$\{\{ inputs\.confirm \}\}/);
  for (const [name, body] of Object.entries(jobs)) if (name !== "write-guard") assert.match(body, /\n {4}needs: write-guard\n/, `${f}: ${name}`);
});
test("every workflow that can obtain cloud credentials (id-token: write) is read-only or guarded before credentials", () => {
  for (const f of readdirSync(".github/workflows").filter(x => x.endsWith(".yml"))) {
    const t = wf(f);
    if (!/id-token: write/.test(t)) continue;
    if (READ_ONLY_WITH_CREDENTIALS.includes(f)) { assert.doesNotMatch(t, /write-guard|cli\/(apply|reset|attest)\.ts|pac solution import|az deployment|functionapp deploy/, f); continue; }
    const jobs = jobsOf(t), first = Object.keys(jobs)[0];
    assert.ok(first === "guard" || first === "write-guard", `${f}: first job must be a guard`);
    for (const [name, body] of Object.entries(jobs)) if (name !== first) assert.match(body, new RegExp(`\\n {4}needs: ${first}\\n`), `${f}: ${name}`);
  }
});
test("write-guard CLI imports only the gate and the GET-only GitHub client (runs without npm packages)", () => {
  const src = readFileSync("factory/src/cli/write-guard.ts", "utf8");
  const imports = [...src.matchAll(/^import [^;]+ from "([^"]+)";/gm)].map(m => m[1]).sort();
  assert.deepEqual(imports, ["../apply/gate.ts", "../github/api.ts", "node:path", "node:url"]);
  const gate = readFileSync("factory/src/apply/gate.ts", "utf8");
  assert.deepEqual([...gate.matchAll(/^import ([^;]+) from "([^"]+)";/gm)].map(m => m[1].startsWith("type ") ? `type ${m[2]}` : m[2]), ["type ../github/api.ts"]);
  assert.deepEqual([...readFileSync("factory/src/github/api.ts", "utf8").matchAll(/^import /gm)], []);
});
