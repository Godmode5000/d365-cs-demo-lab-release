// M1-AC-26: documentation must not claim portability, a working apply, or a demo-ready result that does not exist yet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";

const md = (d: string): string[] => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? md(p) : n.endsWith(".md") ? [p] : []; });
const docs = ["README.md", ...md("docs")].map(f => [f, readFileSync(f, "utf8")] as const);
const FORBIDDEN: [RegExp, string][] = [
  [/\b(is|are|now) (fully )?portable\b/i, "portability claim (pending M0-B)"],
  [/\bportability (is )?(proven|verified|confirmed)\b/i, "portability claim (pending M0-B)"],
  [/\bapply (is|has been) (implemented|available|live)\b/i, "apply claim (not implemented)"],
  [/\b(scenario|demo) (is|was) demo-ready\b/i, "demo-ready claim (no scenario validation exists)"],
  [/\bconclud(ed|es) demo-ready\b(?![^.]*(only|never|may|can|cannot))/i, "demo-ready claim"],
];
for (const [f, text] of docs) test(`no unsupported claims in ${f}`, () => {
  for (const [re, why] of FORBIDDEN) assert.doesNotMatch(text, re, `${f}: ${why}`);
});
test("the README states that portability is not claimed and M0-B is pending", () => {
  const readme = readFileSync("README.md", "utf8");
  assert.match(readme, /portability is not claimed/i);
  assert.match(readme, /M0-B/);
});

// ---- Milestone 1 close-out regression: status wording must match the implemented Foundation ----
const read = (f: string) => readFileSync(f, "utf8").replace(/\r\n/g, "\n");
const section = (text: string, heading: string) => {
  const i = text.indexOf(heading); assert.ok(i >= 0, `missing section ${heading}`);
  const rest = text.slice(i + heading.length); const j = rest.search(/\n#{1,3} /);
  return j < 0 ? rest : rest.slice(0, j);
};
// History and decision records may quote the past. Paths are normalised so Windows and Linux select the same files.
const USER_DOCS = docs.filter(([f]) => !/^docs\/(spikes|plans|adr)\//.test(f.split("\\").join("/")));

for (const [f, text] of USER_DOCS) test(`no stale denial of Foundation capabilities in ${f}`, () => {
  for (const [re, why] of [
    [/\bno scenario packages?\b/i, "scenario packages exist"],
    [/\bno (scenario )?compiler\b/i, "denies the implemented Foundation (scenario validation and plan model)"],
    [/\bno plan(\/apply)? (engine|model)\b/i, "the plan model exists (apply does not)"],
    [/\bno (read-only )?preflight\b/i, "the read-only preflight exists"],
    [/\bMilestone 1 (has not started|not started|is the current work)\b/i, "Milestone 1 Foundation is complete"],
    [/choose spike \*\*`?s1`?\*\*/i, "S1 is a diagnostic, not the preflight"],
    [/Run the (first )?read-only preflight:? \*\*Actions → "Milestone 0/i, "the preflight is the Preflight (read-only) workflow"],
  ] as [RegExp, string][]) assert.doesNotMatch(text, re, `${f}: ${why}`);
});
test("README: Foundation status, explicit non-implemented boundaries, M0-B gate", () => {
  const r = read("README.md");
  assert.match(r, /Milestone 1 Foundation closed \(owner-approved\)/);
  assert.match(r, /Not implemented:\*\* configuration create or update/i);
  assert.match(r, /only in the `development` demo sandbox/);
  assert.match(r, /not independent approval/i);
  assert.match(r, /spike S7\)? is spike code only/i);
  assert.match(r, /portability is not claimed/i);
});
test("Quick start and getting-started point to the Preflight (read-only) workflow, described as read-only", () => {
  const qs = section(read("README.md"), "### Live path: your own private copy and demo sandbox");
  assert.match(qs, /Actions → "Preflight \(read-only\)"/);
  assert.match(qs, /read-only/); assert.match(qs, /plan/); assert.match(qs, /evidence report/);
  assert.doesNotMatch(qs, /feasibility spike|`s1`/);
  const gs = section(read("docs/getting-started.md"), "## 4. Run the first read-only preflight");
  assert.match(gs, /Actions → "Preflight \(read-only\)"/);
  assert.match(section(read("docs/bootstrap-environment.md"), "## 6. Verify"), /Preflight \(read-only\)/);
});
test("README public-preview release record: clean history, no credentials and the visibility-time protections are checked", () => {
  const cl = section(read("README.md"), "## Public-preview release record");
  assert.match(cl, /\[release record\]\(docs\/release-record\.md\)/);
  for (const done of [/- \[x\] \*\*Clean, single-commit history\.\*\*[^\n]*not transferred/, /- \[x\] \*\*No credentials or live connection\.\*\*[^\n]*No GitHub Environment, no secrets, no variables/,
    /- \[x\] Every third-party action pinned to a full commit SHA/, /- \[x\] \*\*Write-capable workflows refuse before credentials in a public repository/, /- \[x\] \*\*Milestone 0 spike workflows contained/])
    assert.match(cl, done);
  // Done when the repository became public: full-history scan, main protection, secret scanning and private vulnerability reporting.
  for (const done of [/- \[x\] Full-history secret and identifier scan/, /- \[x\] `main` branch protection \(pull requests and CI checks required, no force push or deletion\)/,
    /- \[x\] Secret scanning with push protection and private vulnerability reporting/, /- \[x\] Final review by the repository owner/])
    assert.match(cl, done);
  assert.doesNotMatch(section(read("README.md"), "## Public-preview release record"), /- \[ \]/, "no stale open public-preview item");
  // The old repository's history and its removal steps are not described here.
  assert.doesNotMatch(cl, /Git history clean|early commits|Old workflow runs and artifacts deleted|destructive step|demo data reset before migration/i);
  for (const f of ["README.md", "docs/security.md"]) assert.doesNotMatch(read(f), /unused client secret until|pending deletion/i, f);
  // Owner decision 2026-12-03: M0-B is a general-availability gate, not a public-preview blocker.
  assert.doesNotMatch(cl, /- \[[ x]\] \*\*M0-B\*\*/, "M0-B is not a public-preview checklist item");
  assert.match(cl, /M0-B is \*\*not\*\* a public-preview gate/);
  const ga = section(read("README.md"), "### General-availability gates (not required for the public preview)");
  for (const open of [/- \[ \] \*\*M0-B\*\*/, /- \[ \] Required-reviewer protection with \*\*a second trusted reviewer\*\*/, /- \[ \] Independently approved attestations/])
    assert.match(ga, open);
});

// ---- Milestone 2 design correction (D1/D2): no plan-upgrade myth, live writes fail-closed ----
for (const [f, text] of docs) test(`no claim that a paid plan or GitHub Pro enables private required reviewers in ${f}`, () => {
  assert.doesNotMatch(text, /required[- ]reviewer[^.\n]*(public or paid|paid (plan|repository))/i, `${f}: required reviewers on private repos need GitHub Enterprise`);
  assert.doesNotMatch(text, /(public|paid)[^.\n]* or (a )?paid plan/i, `${f}: stale "paid plan" wording`);
  assert.doesNotMatch(text, /GitHub Pro (enables|provides|adds|gives)[^.\n]*required reviewers/i, `${f}: GitHub Pro does not provide private required reviewers`);
});
test("Milestone 2 design: writes blocked outside development, independent approval, main-only, provenance, zero-write tests, Slice 1 approval recorded", () => {
  const d = read("docs/plans/milestone-2-apply-and-validation.md");
  for (const re of [/Live writes outside `development`: BLOCKED/, /GitHub Pro does not enable required reviewers on private repositories/, /GitHub Enterprise/,
    /prevent_self_review: true/, /initiator of an apply, reset, teardown or attestation run can never approve it/, /additional trusted reviewer/,
    /Selected branches and tags" with exactly the pattern `main`/, /`GITHUB_SHA` equals the current head of `main`/,
    /`path` is `\.github\/workflows\/preflight\.yml`/, /`conclusion` is `success`/, /Zero-write gate tests/, /Zero-write provenance tests/,
    /\*\*D10\*\*[^\n]*Approved by the owner on 2026-12-02[^\n]*`development` only/]) assert.match(d, re, String(re));
  assert.doesNotMatch(d, /\*\*GitHub Pro\*\* for this account/, "the old GitHub Pro recommendation must be gone");
});

// ---- Milestone 2 Slice 1 sandbox exception: scoped, labelled, never "independent approval" ----
test("sandbox exception is documented as development-only, private-only, typed confirmation, labelled sandbox-owner-confirmation", () => {
  const d = read("docs/plans/milestone-2-apply-and-validation.md");
  for (const re of [/## 2c\. Development sandbox exception/, /only the GitHub Environment named `development`/, /only while the repository is \*\*private\*\*/,
    /`approvalMode: sandbox-owner-confirmation`/, /\*\*never\*\* described as independent approval/, /Live writes outside `development`: BLOCKED/]) assert.match(d, re, String(re));
});
for (const [f, text] of docs) test(`no doc describes the sandbox exception as independent approval: ${f}`, () => {
  // Sentences that mention the exception must not equate it with independent approval, unless they negate it
  // ("is not independent approval", "never described as independent approval").
  const sentences = text.split(/(?<=[.!?])\s+|\n/).filter(l => /sandbox[- ]owner[- ]confirmation|sandbox exception/i.test(l));
  for (const s of sentences) {
    if (/\b(not|never|NOT)\b[^.]*independent (approval|review)/i.test(s)) continue;
    assert.doesNotMatch(s, /\b(is|as|counts as|provides|equals) (an? )?independent (approval|review)\b/i, `${f}: ${s.slice(0, 80)}`);
  }
});

// ---- Milestone 2 Slice 3: owner attestations are transparent, development-only, never independent approval ----
test("Slice 3 docs: owner attestation is development-only, labelled owner-attested, not independent approval; ACs recorded", () => {
  const r = read("README.md");
  assert.match(r, /Slice 3 \(owner attestations, `development` only\)/);
  assert.match(r, /owner's own observation, \*\*not independent approval\*\*/);
  assert.match(r, /independently approved attestations/);
  const d = read("docs/plans/milestone-2-apply-and-validation.md");
  for (const re of [/owner attestation in `development` only/, /\| 21 \| \*\*Slice 3:\*\*/, /\| 25 \| \*\*LIVE Slice 3\*\*/, /Known limitation:/, /V-CS-01\*\* needs the owned demo data/])
    assert.match(d, re, String(re));
  assert.match(read("docs/reference/evidence-model.md"), /## Methods and owner attestations/);
});
for (const [f, text] of docs) test(`no doc describes owner attestation as independent approval: ${f}`, () => {
  for (const s of text.split(/(?<=[.!?])\s+|\n/).filter(l => /owner[- ]attest/i.test(l))) {
    if (/\b(not|never)\b[^.]*independent(ly)? (approv|review)/i.test(s)) continue;
    assert.doesNotMatch(s, /\b(is|as|counts as|equals) (an? )?independent(ly)? (approval|approved|review)/i, `${f}: ${s.slice(0, 80)}`);
  }
});

// ---- Public-readiness batch 1: stale claims removed, runbook complete and coupled to the code ----
test("no user doc says apply or the factory reset is not implemented, or that ownership moves to dl_ columns", () => {
  for (const [f, text] of USER_DOCS) {
    assert.doesNotMatch(text, /Apply is not implemented/i, f);
    assert.doesNotMatch(text, /apply, factory reset and configuration teardown are later milestones/i, f);
    assert.doesNotMatch(text, /planned to become the factory's reset/i, f);
    assert.doesNotMatch(text, /dedicated `?dl_`? ownership columns|until Milestone 2's dedicated columns/i, f);
    assert.doesNotMatch(text, /The workflow exit code fails on `fail` and `blocked`/, f);
  }
});
test("every statement that factory live writes are fail-closed also states the development sandbox exception", () => {
  for (const [f, text] of docs) for (const s of text.split(/(?<=[.!?|])\s+|\n/).filter(l => /live writes[^.|]*fail-closed|fail-closed[^.|]*live writes/i.test(l)))
    assert.match(s, /development|every other environment|outside/i, `${f}: ${s.slice(0, 100)}`);
});
test("ownership marker docs match the implementation (v2 marker in description)", async () => {
  const { markerV2 } = await import("../../factory/src/plan/marker.ts");
  const er = read("docs/evidence-and-reset.md");
  assert.ok(er.includes("[dl-factory v=2 scenario=<scenario id> key=<stable key>]"));
  assert.equal(markerV2("s", "k"), "[dl-factory v=2 scenario=s key=k]");
});
test("exit-status docs match exitCodeFor", async () => {
  const { exitCodeFor } = await import("../../factory/src/cli/common.ts");
  const er = read("docs/evidence-and-reset.md");
  assert.match(er, /Preflight and validation runs fail \(red\) when the evidence concludes `fail`/);
  assert.match(er, /Apply and reset runs fail on `fail` \*\*and\*\* on `incomplete`/);
  assert.equal(exitCodeFor("validate", "incomplete"), 0); assert.equal(exitCodeFor("apply", "incomplete"), 1); assert.equal(exitCodeFor("preflight", "fail"), 1);
});
test("operator runbook: every step, inputs, artifacts, expiry windows (coupled to the code), owner-attestation limits and the terms", async () => {
  const rb = read("docs/operator-runbook.md");
  const { MAX_PLAN_AGE_HOURS } = await import("../../factory/src/apply/apply.ts");
  const { MAX_DRY_RUN_AGE_HOURS } = await import("../../factory/src/reset/reset.ts");
  const { MAX_ATTESTATION_AGE_HOURS } = await import("../../factory/src/attest/attest.ts");
  for (const h of ["## Step 1: Preflight (read-only)", "## Step 2: Apply", "## Step 3: Manual browser checks", "## Step 4: Attest", "## Step 5: Validate",
    "## Step 6: Reset owned demo data, dry run", "## Step 7: Reset owned demo data, execute", "## Timing and expiry", "**Limits of owner attestation"]) assert.ok(rb.includes(h), h);
  for (const w of ["`APPLY`", "`RESET`", "`ATTEST`", "`plan_run_id`", "`plan_hash`", "`dry_run_run_id`", "`impact_hash`", "`validation_id`",
    "`preflight-<run id>`", "`apply-<run id>`", "`attestation-<validation id>-<run id>`", "`validation-<run id>`", "`reset-impact-<run id>`", "`reset-<run id>`"]) assert.ok(rb.includes(w), w);
  assert.ok(rb.includes(`older than ${MAX_PLAN_AGE_HOURS} hours`));
  assert.ok(rb.includes(`| Reset dry run for an execute | ${MAX_DRY_RUN_AGE_HOURS} hours`));
  assert.ok(rb.includes(`expires after ${MAX_ATTESTATION_AGE_HOURS / 24} days`));
  for (const t of ["| `demo-ready` |", "| owner-attested |", "| independent approval |", "| portability |", "| public preview |", "| general availability |"]) assert.ok(rb.includes(t), t);
  assert.match(rb, /\*\*Pending\*\*/); assert.match(rb, /\*\*Not reached\*\*/);
  assert.match(rb, /```\nDELAY-1001\n```/);
  assert.match(rb, /Milestone 0 spike workflows/);
});
test("connector test instruction is unmistakable and the V-AG-02 date-format rule is defined", () => {
  const mp = read("docs/manual-prerequisites.md");
  assert.match(mp, /type only `DELAY-1001` \(not `orderNumber = DELAY-1001`\)/);
  assert.doesNotMatch(mp, /Test \*\*GetOrder\*\* with `orderNumber = DELAY-1001`/);
  for (const f of ["docs/manual-prerequisites.md", "docs/operator-runbook.md"]) {
    const t = read(f);
    assert.match(t, /December 5, 2026/, f); assert.match(t, /2026-12-05/, f);
    assert.match(t, /ambiguous and counts as (a )?\*?\*?fail/, f);
  }
});
test("spike workflows are documented as experimental, contained, and not a replacement for branch protection or independent approval", () => {
  const rs = read("docs/running-a-scenario.md");
  assert.match(rs, /## Milestone 0 spike workflows \(experimental, not supported\)/);
  assert.match(rs, /\*\*not factory workflows\*\* and \*\*not supported deployment paths\*\*/);
  assert.match(rs, /it is \*\*not\*\* branch protection and \*\*not\*\* independent approval/);
  assert.match(read("docs/security.md"), /Containment and the sandbox exception do not replace branch protection or independent review/);
});

// ---- README opening: plain-language introduction, what it does today, important limits, then the detailed status ----
test("README opens with a plain-language introduction, the two ways to use it, what it does today and the important limits", () => {
  const readme = read("README.md");
  const intro = readme.slice(0, readme.indexOf("## What it does today"));
  assert.match(intro, /^# Dynamics 365 Customer Service Demo Lab\n/);
  assert.match(intro, /repeatable demo without rebuilding the sample data by hand/);
  assert.match(intro, /create only the demo data the scenario owns[^\n]*redacted evidence report[^\n]*remove only that demo data/);
  assert.match(intro, /no credentials are stored in source code/);
  assert.match(intro, /1\. \*\*Learn from it:\*\*[^\n]*offline checks/);
  assert.match(intro, /2\. \*\*Adapt it:\*\* in your own private copy, with your own demo sandbox, Microsoft Entra setup, Azure subscription, GitHub Environment secrets and \[manual prerequisites\]/);
  const today = section(readme, "## What it does today");
  for (const re of [/Checks a Dynamics 365 Customer Service demo sandbox before making changes/, /Creates, validates and resets the account, contact and case data that the scenario owns/,
    /Verifies that the case lands in the expected queue, and records evidence/, /Copilot order-status demo where the required connector and agent have been prepared manually\. Agent and connector setup are not automated/])
    assert.match(today, re, String(re));
  const limits = section(readme, "## Important limits");
  assert.ok(limits.includes("> [!IMPORTANT]"), "important limits stay a highlighted callout");
  for (const re of [/Experimental public preview, not a customer-ready deployment tool/, /Do not use it in production or customer environments/,
    /reading, learning and adapting in your own private copy/, /Cross-environment portability is not yet proven \(M0-B is pending\)/,
    /write workflows intentionally refuse to run \(\[why\]\(#in-a-public-repository-live-writes-are-refused\)\)/])
    assert.match(limits, re, String(re));
});

// ---- README order: practical material (what it does, quick start, architecture, guides) before limits, status and history ----
test("README top-level order: practical sections first, then limits and release status, then the remaining sections in their existing order", () => {
  const readme = read("README.md");
  const h2 = readme.split("\n").filter(l => l.startsWith("## ")).map(l => l.slice(3));
  assert.deepEqual(h2.slice(0, 7), ["What it does today", "Quick start", "Architecture", "Guides", "Important limits", "Key terms", "Release status and evidence"]);
  // The remaining sections keep their relative order (new sections may be added between them).
  const rest = ["Who this is for and not for", "What it does and does not do", "Current status", "Supported platform profile", "Security model (summary)",
    "Automatic, manual and unsupported", "Public-preview release record", "Licence and independence"];
  const idx = rest.map(h => h2.indexOf(h));
  assert.ok(idx.every(i => i >= 7), `every remaining section exists after the release status: ${rest.filter((_, k) => idx[k] < 7)}`);
  assert.deepEqual([...idx].sort((a, b) => a - b), idx, "remaining sections keep their relative order");
});
test("README: no release-status, migration, historical-evidence or maturity text before the Guides; Quick start leads with the offline path", () => {
  const readme = read("README.md");
  // The Guides table is a list of links and may name these documents; everything above it is practical material only.
  const practical = readme.slice(0, readme.indexOf("## Guides"));
  for (const re of [/Release status/i, /Maturity/i, /historical/i, /single-commit history|not transferred|migrat/i, /\bMilestone [0-9]/, /owner-attest/i, /demo-ready/])
    assert.doesNotMatch(practical, re, String(re));
  const qs = readme.slice(readme.indexOf("## Quick start"), readme.indexOf("## Architecture"));
  const offline = qs.indexOf("### Safe first path"), live = qs.indexOf("### Live path: your own private copy and demo sandbox");
  assert.ok(offline > 0 && live > offline, "the offline path comes before the live path");
  assert.match(qs.slice(0, offline), /\[operator runbook\]\(docs\/operator-runbook\.md\)/, "live setup is pointed to the runbook up front");
  assert.match(qs.slice(live), /\[operator runbook\]\(docs\/operator-runbook\.md\)/);
  // The architecture diagram and the full Guides table sit next to the Quick start.
  assert.match(section(readme, "## Architecture"), /```mermaid\nflowchart LR[\s\S]*W -- OIDC token --> F[\s\S]*```/);
  // The Guides are grouped under four subheadings; together they keep every guide link.
  const guides = readme.slice(readme.indexOf("## Guides"), readme.indexOf("## Important limits"));
  const groups = guides.split("\n").filter(l => l.startsWith("### ")).map(l => l.slice(4));
  assert.deepEqual(groups, ["Start here", "Run it", "Reference", "Background"]);
  const links = guides.split("\n").filter(l => /^\| \[/.test(l)).map(l => l.match(/\]\(([^)]+)\)/)![1]).sort();
  assert.deepEqual(links, ["docs/bootstrap-environment.md", "docs/contributing.md", "docs/evidence-and-reset.md", "docs/evidence-status.md", "docs/getting-started.md",
    "docs/known-limitations.md", "docs/manual-prerequisites.md", "docs/operator-runbook.md", "docs/reference/evidence-model.md", "docs/reference/plan-and-hashes.md",
    "docs/reference/scenario-schema.md", "docs/release-record.md", "docs/running-a-scenario.md", "docs/security.md", "docs/spikes/milestone-0.md",
    "docs/spikes/replication.md", "docs/troubleshooting.md"], "all 17 guides, each once");
});

// ---- Newcomer guidance: key terms, Node.js version, clone target, licence, security policy, contributing ----
test("README: Key terms explains the project's vocabulary without weakening any limit", () => {
  const kt = section(read("README.md"), "## Key terms");
  for (const term of ["Scenario", "Factory", "Spike", "M0-A / M0-B", "`development` environment", "Sandbox exception", "Owner attestation", "HMAC fingerprint", "Check IDs"])
    assert.ok(kt.includes(`| ${term} |`), term);
  assert.match(kt, /M0-B\*\* \([^)]*\) is pending, so portability is not claimed/);
  assert.match(kt, /Sandbox exception[^\n]*\*\*not independent approval\*\*/);
  assert.match(kt, /Owner attestation[^\n]*expires after 7 days[^\n]*\*\*not independent approval\*\*/);
  assert.match(kt, /only in a private repository/);
  for (const id of ["V-CN-03", "V-AG-02", "V-AG-03"]) assert.ok(kt.includes(id), id);
});
test("README Quick start states the Node.js version and clones this repository or the reader's fork", () => {
  const offline = section(read("README.md"), "### Safe first path: read the source and run offline validation (no cloud, no secrets)");
  assert.match(offline, /\*\*Node\.js 24 or later\*\*/);
  assert.equal(JSON.parse(read("package.json")).engines.node, ">=24", "README and package.json agree on the Node.js version");
  assert.match(offline, /git clone <URL of this repository or of your fork>\n/);
});
test("LICENSE is the standard MIT text; trademark and non-affiliation wording lives in the README", () => {
  const l = read("LICENSE");
  assert.match(l, /^MIT License\n\nCopyright \(c\) 2026 Godmode5000 and contributors\n\nPermission is hereby granted/);
  assert.ok(l.endsWith("OTHER DEALINGS IN THE\nSOFTWARE.\n"), "nothing after the MIT text");
  assert.doesNotMatch(l, /trademark|Microsoft/i);
  const lic = section(read("README.md"), "## Licence and independence");
  assert.match(lic, /not affiliated with or endorsed by Microsoft/);
  assert.match(lic, /Microsoft, Dynamics 365, Dataverse, Power Platform, Copilot Studio, Microsoft Entra, and Azure are trademarks of the Microsoft group of companies/);
});
test("SECURITY.md points to private vulnerability reporting; .github/CONTRIBUTING.md points to the contributing guide", () => {
  const s = read("SECURITY.md");
  assert.match(s, /private vulnerability reporting/);
  assert.match(s, /\*\*Report a vulnerability\*\* \(\[direct link\]\(\.\.\/\.\.\/security\/advisories\/new\)\)/);
  assert.match(s, /Do not open a public issue/);
  assert.match(s, /\[docs\/security\.md\]\(docs\/security\.md\)/);
  const c = read(".github/CONTRIBUTING.md");
  assert.match(c, /\[docs\/contributing\.md\]\(\.\.\/docs\/contributing\.md\)/);
  assert.match(c, /\[SECURITY\.md\]\(\.\.\/SECURITY\.md\)/);
  for (const f of ["SECURITY.md", ".github/CONTRIBUTING.md"]) assert.doesNotMatch(read(f), /github\.com\/[A-Za-z0-9-]+\/d365-cs-|d365-cs-demo-lab-[a-z]/, `${f}: no repository URL or name`);
});

// ---- Public-preview hardening: positioning, M0-B reclassified, user guidance, release plan ----
const NOT_CLAIMS = [/not\*?\*? cross-environment proven/i, /not\*?\*? customer-ready/i, /not\*?\*? independently approved/i, /not\*?\*? a supported self-service deployment tool/i];
test("public-preview positioning is prominent in README, runbook, known limitations, getting started and the release record", () => {
  const readme = read("README.md");
  // The detailed status sits in its own section directly after the plain-language introduction, before "Who this is for".
  const banner = section(readme, "## Release status and evidence");
  assert.ok(readme.indexOf("## Release status and evidence") < readme.indexOf("## Who this is for"), "release status stays above Who this is for");
  assert.match(banner, /Release status: experimental public preview \(reference implementation\)\.\*\*/);
  assert.match(banner, /\*\*clean, single-commit history\*\*[^\n]*were not transferred[^\n]*no GitHub Environment, secrets or connection to a live environment[^\n]*\[release record\]\(docs\/release-record\.md\)/);
  assert.doesNotMatch(banner, /private, in preparation/);
  for (const f of ["README.md", "docs/operator-runbook.md", "docs/known-limitations.md", "docs/getting-started.md", "docs/release-record.md"]) {
    const t = read(f);
    for (const re of NOT_CLAIMS) assert.match(t, re, `${f}: ${re}`);
  }
  assert.match(banner, /comes from \*\*one\*\* development sandbox/);
});
test("M0-B: not required for the public preview, required for portability and general availability, stated consistently", () => {
  for (const f of ["README.md", "docs/operator-runbook.md", "docs/known-limitations.md", "docs/release-record.md"]) {
    const t = read(f);
    assert.match(t, /M0-B[^.\n]*\*?\*?not\*?\*?[^.\n]*(required|blocker)[^.\n]*(public preview|this preview)/i, `${f}: not a preview blocker`);
    assert.match(t, /(portability|general[- ]availability)/i, f);
  }
  for (const [f, text] of docs) assert.doesNotMatch(text, /Public release does not start before M0-B/, f);
});
test("user guidance: who it is for and not for, own resources, one sandbox, offline path separate from the live path, no reuse of the maintainer's assets", () => {
  const r = read("README.md");
  const who = section(r, "## Who this is for and not for");
  assert.match(who, /\| For \| Not for \|/);
  for (const re of [/your own demo-only Power Platform environment/, /your own Microsoft Entra application registration/, /your own GitHub Environment secrets/, /\[manual prerequisites\]/,
    /Never reuse the maintainer's environment, identifiers, run IDs or evidence artifacts/, /historical, from one development sandbox in the maintainer's private repository/]) assert.match(who, re, String(re));
  const offline = section(r, "### Safe first path: read the source and run offline validation (no cloud, no secrets)");
  for (const c of ["npm ci --ignore-scripts", "npm run typecheck", "npm test", "npm run validate:scenarios"]) assert.ok(offline.includes(c), c);
  assert.match(offline, /None of these commands contacts Microsoft clouds or needs a secret/);
  assert.doesNotMatch(offline, /gh workflow run|Actions →|DATAVERSE_URL/, "the offline path triggers no live workflow");
  assert.match(section(r, "### In a public repository, live writes are refused"), /Milestone 0 spike workflows are refused \*\*always\*\* in a public repository/);
});
test("release record: purpose, experimental sandbox-only status, clean independent history, nothing private included, limitations", () => {
  const r = read("docs/release-record.md");
  for (const h of ["## Purpose", "## Status", "## Clean, independent history", "## What is not included", "## Current limitations"]) assert.ok(r.includes(h), h);
  assert.match(r, /\*\*experimental public preview\*\*/);
  assert.match(r, /\*\*Experimental and development-sandbox only\.\*\*/);
  assert.match(r, /\*\*new repository with a clean, single-commit history\*\*/);
  assert.match(r, /Git history, workflow runs, logs, artifacts and owner attestations were \*\*not\*\* transferred/);
  for (const re of [/\*\*No credentials:\*\*/, /\*\*No live environment connection:\*\* no GitHub Environment, no repository or Environment secrets, no variables and no federated credential/,
    /\*\*No private configuration:\*\*/]) assert.match(r, re, String(re));
  assert.match(section(r, "## Current limitations"), /offline path/);
  assert.match(section(r, "## Current limitations"), /\*\*not implemented\*\*/);
  // Public documentation only: no internal migration procedure, private repository names or archive steps.
  assert.doesNotMatch(r, /archiv|renam|maintainers|PROGRESS\.md|CLAUDE\.md|checklist step|phase \d/i);
  assert.match(read("docs/security.md"), /## This public-preview repository/);
  assert.match(section(read("docs/security.md"), "## This public-preview repository"), /\*\*Clean history\.\*\*[^\n]*not transferred/);
  assert.doesNotMatch(read("docs/security.md"), /Before making the repository public|early commits contain/);
});

// ---- Evidence status and the public-preview repository (clean history, no internal migration material) ----
test("evidence status separates historical sandbox evidence, non-transferable expiring artifacts, and the public preview", () => {
  const e = read("docs/evidence-status.md");
  for (const h of ["## 1. Historical development-sandbox evidence (private repository)", "## 2. Owner attestations and workflow artifacts do not transfer and expire",
    "## 3. The public preview: source, tests and documentation, not a reproducible live result"]) assert.ok(e.includes(h), h);
  assert.match(e, /looks up attestations only among the `Attest manual validation \(owner\)` runs \*\*of its own repository\*\*/);
  assert.match(e, /\*\*expire 7 days\*\* after they are recorded/);
  assert.match(e, /You \*\*cannot\*\* run, validate, reset or reproduce the maintainer's live sandbox result/);
  assert.match(e, /The `demo-ready` result was \*\*owner-attested\*\*/);
});
test("every place that cites live results points to evidence status as historical, private-repository evidence", () => {
  const readme = read("README.md");
  assert.match(section(readme, "## Release status and evidence"), /\*\*historical evidence from the private development repository\*\*[^\n]*\[evidence status\]\(docs\/evidence-status\.md\)/);
  assert.match(section(readme, "## Current status"), /\*\*Historical evidence\.\*\*/);
  for (const [f, h] of [["docs/reference/evidence-model.md", "## Historical live examples (private development repository)"],
    ["docs/plans/milestone-2-apply-and-validation.md", "## 12c. First live sandbox cycle (2026-12-02)"],
    ["docs/plans/milestone-2-apply-and-validation.md", "## 12e. First live Slice 3 cycle (2026-12-02)"]]) assert.match(section(read(f), h), /\*\*Historical evidence\.\*\*[^\n]*evidence-status\.md/, `${f} ${h}`);
  assert.match(read("docs/spikes/milestone-0.md"), /\*\*Historical evidence\.\*\*/);
  assert.match(read("docs/operator-runbook.md"), /\*\*Evidence you will not find in your copy\.\*\*/);
});
test("no tracked document links to Actions runs or to a repository of this project by URL", () => {
  for (const [f, text] of docs) {
    assert.doesNotMatch(text, /\/actions\/runs\/\d/, f);
    assert.doesNotMatch(text, /github\.com\/[A-Za-z0-9-]+\/d365-cs-/, f);
  }
});
test("internal migration documents are removed from the public preview and nothing links to them", () => {
  for (const f of ["docs/plans/fresh-repository-migration-checklist.md", "docs/plans/public-preview-release-plan.md", "PROGRESS.md", "CLAUDE.md"])
    assert.ok(!existsSync(f), `${f} must not be in the public preview`);
  for (const [f, text] of docs) {
    assert.doesNotMatch(text, /fresh-repository-migration-checklist|public-preview-release-plan|#public-release-checklist|#before-making-the-repository-public/, f);
    // No repository of the project is named by a suffixed name (private, archived, notes or earlier candidates).
    assert.doesNotMatch(text, /d365-cs-demo-lab-[a-z]/, `${f}: never name another repository`);
  }
});
test("public documentation does not describe the internal migration: no rename or archive of the old repository, no reuse of its name, no environment for this repository", () => {
  for (const [f, text] of docs) {
    assert.doesNotMatch(text, /Archive this repository|kept private as the archive|archived repository|private archive|rename (this|the current|the original) repository/i, f);
    assert.doesNotMatch(text, /original name `d365-cs-[a-z-]+`|Reusing the (original )?name/i, f);
    assert.doesNotMatch(text, /`development` has 10 Environment secrets|development` has none today/, f);
  }
  // Option C naming: user instructions are repository-independent; the stable product name stays only where needed.
  assert.match(section(read("README.md"), "### Safe first path: read the source and run offline validation (no cloud, no secrets)"), /cd <your-repository>\n/);
  assert.match(read("docs/bootstrap-environment.md"), /`your-org\/<your-repository>`/);
  assert.match(read("LICENSE"), /Copyright \(c\) 2026 Godmode5000 and contributors/);
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.name, "d365-cs-demo-lab");
  assert.doesNotMatch(pkg.description, /Milestone 0/);
  assert.match(pkg.description, /Experimental public preview/);
});
test("evidence status states that the move to a clean repository has happened (no conditional wording)", () => {
  const e = read("docs/evidence-status.md");
  assert.doesNotMatch(e, /If the source moves|A clean repository has none|a clean repository should use/);
  assert.match(e, /created as a new repository with a clean, single-commit history; that history, those runs, logs and artifacts were not transferred/);
  assert.match(e, /This repository has no GitHub Environment, secrets or federated credential/);
});
test("no doc claims that reusing the repository name keeps the OIDC federated credential valid (immutable-ID subject)", () => {
  for (const [f, text] of docs) {
    assert.doesNotMatch(text, /Reusing the (original )?name keeps the (existing )?federated credential/i, f);
    assert.doesNotMatch(text, /repo:<owner>\/d365-cs-[a-z-]+:environment/, f);
  }
  // The bootstrap guide and troubleshooting explain the immutable-ID subject for anyone's copy.
  assert.match(read("docs/bootstrap-environment.md"), /immutable-ID subject[^\n]*AADSTS700213/);
  assert.match(read("docs/troubleshooting.md"), /immutable-ID subject/);
});
test("no historical Actions run IDs anywhere in the tree; docs describe historical results without citing runs", () => {
  // GitHub Actions run IDs are 11-digit numbers. Only the two obviously synthetic test values are allowed.
  const SYNTHETIC = new Set(["46980000000", "46980000001"]);
  const walk = (d: string): string[] => readdirSync(d).flatMap(n => {
    if (["node_modules", "dist", ".git"].includes(n)) return [];
    const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : /\.(png|ico|jpg|jpeg|gif|zip)$/i.test(n) ? [] : [p];
  });
  for (const f of walk(".")) {
    const ids = [...readFileSync(f, "utf8").matchAll(/(?<![0-9A-Za-z])[1-9][0-9]{10}(?![0-9A-Za-z])/g)].map(m => m[0]).filter(x => !SYNTHETIC.has(x));
    assert.deepEqual(ids, [], `${f}: run-ID-like numbers`);
  }
  for (const [f, text] of docs) {
    assert.doesNotMatch(text, /\bruns? \d{6,}/i, `${f}: cites a run by number`);
    assert.doesNotMatch(text, /\b(commit|push(es)?) `[0-9a-f]{7,40}`/i, `${f}: cites a commit by SHA`);
  }
});
test("no public mail-provider address anywhere in the tree (fixtures use reserved or link-local domains)", () => {
  const walk = (d: string): string[] => readdirSync(d).flatMap(n => {
    if (["node_modules", "dist", ".git"].includes(n)) return [];
    const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : /\.(png|ico|jpg|jpeg|gif|zip)$/i.test(n) ? [] : [p];
  });
  const PROVIDER = /@(gmail|googlemail|outlook|hotmail|live|msn|yahoo|icloud|me|proton|protonmail|aol|gmx|mail|yandex|zoho)\.[a-z.]+/i;
  for (const f of walk(".")) assert.doesNotMatch(readFileSync(f, "utf8"), PROVIDER, f);
});
test("setup examples are generic: example resource group, <prefix> app-registration templates, no maintainer environment name", () => {
  const b = read("docs/bootstrap-environment.md");
  assert.match(b, /\(for example `example-demo-rg`\) with tag `owner=dl-demolab`/, "the tag value is functional and stays");
  for (const t of ["`<prefix>-github-<environment>`", "`<prefix>-mockapi-<env>`", "`<prefix>-connector-<env>`"]) assert.ok(b.includes(t), t);
  for (const [f, text] of docs) {
    for (const m of text.matchAll(/`([a-z0-9-]+-rg)`/g)) assert.match(m[1], /^example-/, `${f}: resource group example ${m[1]}`);
    assert.doesNotMatch(text, /`(?!<prefix>)[^`\s]+-(github|mockapi|connector)-[^`\s]*`/, `${f}: concrete app-registration name`);
    assert.doesNotMatch(text, /\*\*[A-Za-z]+ Trial\*\*/, `${f}: maintainer environment name`);
  }
  assert.match(read("docs/operator-runbook.md"), /Use your development demo environment/);
});
test("sanitized Milestone 0 summary for the public tree: historical label, no run IDs or environment details, and every link into the record still resolves", () => {
  const s = read("docs/spikes/milestone-0.md");
  assert.match(s, /^# Milestone 0: historical feasibility summary\n\n> \*\*Historical evidence\.\*\*/);
  assert.doesNotMatch(s, /\b4\d{10}\b/, "no run IDs");
  assert.doesNotMatch(s, /PROGRESS\.md|CLAUDE\.md/, "no links to excluded files");
  assert.doesNotMatch(s, /dl-demolab-|-rg\b|2026-12-11|DL-Spike|admin user|\btrial expires\b/i, "no resource names or environment details");
  assert.doesNotMatch(s, /public release does not start|dl_ ownership columns/i, "no stale claims");
  assert.match(s, /\*\*M0-B: cross-environment portability\*\*[^\n]*\*\*Pending\.\*\* Not required for the experimental public preview; required before any portability/);
  // Every anchor that docs link to must exist in it.
  const slug = (h: string) => h.toLowerCase().replace(/[^a-z0-9 -]/g, "").replace(/ /g, "-");
  const anchors = new Set([...s.matchAll(/^#{1,3} (.+)$/gm)].map(m => slug(m[1])));
  for (const [f, text] of docs) for (const m of text.matchAll(/milestone-0\.md#([a-z0-9-]+)/g)) assert.ok(anchors.has(m[1]), `${f} links to #${m[1]}`);
});
