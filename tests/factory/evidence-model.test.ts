// WP5 strict factory evidence: AC-21 (scope x status), AC-22 (schema-validated), AC-23 (contract-driven redaction),
// AC-24 (Markdown snapshot), output guard, legacy separation, writer.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { conclude, STATUSES, type Scope, type Status } from "../../factory/src/evidence/model.ts";
import { createReport, createRunReport, renderMarkdown, writeReport, EvidenceSchemaError, escapeTableCell } from "../../factory/src/evidence/report.ts";
import { readLegacySpikeReport } from "../../factory/src/evidence/legacy.ts";
import { validateSchema } from "../../factory/src/schema/validator.ts";
import { loadContract } from "../../factory/src/schema/scenario.ts";
import { OutputSafetyError } from "../../factory/src/safety/output-guard.ts";
import { SYNTHETIC_BINDINGS } from "../tools/plan-helpers.ts";
import { preflightCurrentSandbox, preflightAfterFix, context, scenarioRef } from "../tools/evidence-helpers.ts";

const secrets = { contract: loadContract(), bindingValues: SYNTHETIC_BINDINGS };
const at = "2026-12-02T12:00:05Z";
const a = (id: string, status: Status, extra: object = {}) => ({ id, description: `check ${id}`, status, at, ...extra });
const produced: any[] = [];
const report = (input: any) => { const r = createReport(input, secrets); produced.push(r); return r; };
const simple = (scope: Scope, statuses: Status[]) =>
  report({ step: scope === "preflight" ? "preflight" : "validate", scope, scenario: scenarioRef, context, assertions: statuses.map((s, i) => a(`T-${i}`, s)) });

// ---- AC-21: every scope x status combination ----
const subsets: Status[][] = [];
for (let m = 1; m < 1 << STATUSES.length; m++) subsets.push(STATUSES.filter((_, i) => m & (1 << i)));
for (const scope of ["preflight", "scenario-validation"] as Scope[]) {
  test(`${scope}: all ${subsets.length} status combinations conclude by the precedence rule and validate`, () => {
    for (const set of subsets) {
      const r: any = simple(scope, set);
      const expected = set.includes("fail") ? "fail"
        : set.some(s => ["blocked", "not-run", "technical-spike-required"].includes(s)) ? "incomplete"
        : set.includes("manual-evidence-required") ? (scope === "preflight" ? "preflight-complete-with-manual-evidence" : "demo-ready-with-manual-evidence")
        : (scope === "preflight" ? "preflight-complete" : "demo-ready");
      assert.equal(r.conclusion, expected, set.join(","));
      assert.deepEqual(validateSchema("evidence", r).issues, []);
    }
  });
}
test("a preflight can never conclude demo-ready, whatever the statuses", () => {
  for (const set of subsets) assert.ok(!String(conclude(set.map((s, i) => a(`T-${i}`, s)), "preflight").conclusion).startsWith("demo-ready"));
});
test("no assertions is incomplete, never complete", () => assert.equal(conclude([], "scenario-validation").conclusion, "incomplete"));

// ---- examples, plan attachment ----
test("current sandbox example: required agent drift makes the preflight fail (via V-AG-01 and PF-PLAN-01)", () => {
  const r: any = report(preflightCurrentSandbox());
  assert.equal(r.conclusion, "fail");
  assert.deepEqual(r.failing.map((l: string) => l.split(" ")[0]), ["V-AG-01", "PF-PLAN-01"]);
  assert.deepEqual(r.planSummary, { executable: false, blockers: 1, warnings: 0, decisions: { "reuse-owned": 5, "manual-present": 2, "manual-drift": 1, create: 3 } });
});
test("a blocked plan alone forces fail even if every other assertion passes", () => {
  const input = preflightCurrentSandbox();
  const r: any = report({ ...input, assertions: input.assertions.map(x => ({ ...x, status: "pass" as const })) });
  assert.equal(r.conclusion, "fail");
});
test("after the admin fix: preflight-complete-with-manual-evidence", () => assert.equal(report(preflightAfterFix()).conclusion, "preflight-complete-with-manual-evidence"));
for (const n of ["preflight-current-sandbox", "preflight-after-fix"]) {
  test(`golden: ${n}.json and .md (AC-24 snapshot) are reproduced exactly`, () => {
    const r = report(n === "preflight-after-fix" ? preflightAfterFix() : preflightCurrentSandbox());
    assert.deepEqual(r, JSON.parse(readFileSync(`tests/fixtures/evidence/${n}.json`, "utf8")), "run: npm run test:update-golden");
    assert.equal(renderMarkdown(r), readFileSync(`tests/fixtures/evidence/${n}.md`, "utf8").replace(/\r\n/g, "\n"));
  });
}
test("Markdown has the scope in the title and Failing / Remaining / Manual sections in that order", () => {
  const md = renderMarkdown(report(preflightCurrentSandbox()));
  assert.match(md.split("\n")[0], /^# preflight report: fail \(scope: preflight\)$/);
  const [f, r, m] = ["## Failing", "## Remaining", "## Needs manual evidence"].map(h => md.indexOf(h));
  assert.ok(f > 0 && f < r && r < m);
});

// ---- Markdown table-cell escaping (backslashes before pipes) ----
// Splits a table row the way GFM does: a backslash escapes the next character, an unescaped pipe ends a cell.
const tableCells = (row: string) => {
  const cells: string[] = []; let cur = "";
  for (let i = 0; i < row.length; i++) {
    if (row[i] === "\\" && i + 1 < row.length) { cur += row[i] + row[i + 1]; i++; }
    else if (row[i] === "|") { cells.push(cur); cur = ""; }
    else cur += row[i];
  }
  return [...cells, cur].slice(1, -1).map(c => c.trim());
};
const mdWith = (description: string, expected: unknown, actual: unknown) => renderMarkdown({
  step: "preflight", conclusion: "fail", scope: "preflight", scenario: scenarioRef, failing: [], remaining: [], manualEvidenceRequired: [], notes: [],
  assertions: [{ id: "T-ESC-01", status: "fail", description, expected, actual }],
});
const assertionRow = (md: string) => md.split("\n").find(l => l.startsWith("| T-ESC-01 |"))!;
test("escapeTableCell escapes backslashes before pipes", () => {
  assert.equal(escapeTableCell("plain text"), "plain text");
  assert.equal(escapeTableCell("ends with \\"), "ends with \\\\");
  assert.equal(escapeTableCell("a\\|b"), "a\\\\\\|b");
});
test("a description ending with a backslash cannot swallow the next cell delimiter", () => {
  const cells = tableCells(assertionRow(mdWith("path ends in \\", 1, 2)));
  assert.equal(cells.length, 5);
  assert.equal(cells[2], "path ends in \\\\");
  assert.deepEqual(cells.slice(3), ["`1`", "`2`"]);
});
test("a description and JSON values containing both a backslash and a pipe stay inside their cells", () => {
  const cells = tableCells(assertionRow(mdWith("a\\|b", "x\\|y", { k: "p|q\\" })));
  assert.equal(cells.length, 5);
  assert.equal(cells[2], "a\\\\\\|b");
  assert.equal(cells[3], "`" + escapeTableCell(JSON.stringify("x\\|y")) + "`");
  assert.equal(cells[4], "`" + escapeTableCell(JSON.stringify({ k: "p|q\\" })) + "`");
});
test("normal values render exactly as before (no backslash or pipe: output unchanged)", () => {
  assert.equal(assertionRow(mdWith("Profile matches", "ok", { count: 3 })), '| T-ESC-01 | fail | Profile matches | `"ok"` | `{"count":3}` |');
});

// ---- correction: PF-PLAN-* is computed by the factory only ----
test("a caller-supplied PF-PLAN-01 (or any PF-PLAN-* id) is rejected, with or without a plan", () => {
  const input = preflightCurrentSandbox();
  for (const id of ["PF-PLAN-01", "PF-PLAN-02"]) {
    assert.throws(() => createReport({ ...input, assertions: [...input.assertions, a(id, "pass")] }, secrets), (e: any) => e instanceof EvidenceSchemaError && e.issues[0].keyword === "reservedId");
    assert.throws(() => createReport({ ...input, plan: undefined, assertions: [a(id, "pass")] }, secrets), EvidenceSchemaError);
  }
});

// ---- correction: run-report integrity and provenance ----
const part = (name: string, over: any = {}) => ({ step: "preflight" as const, scope: "preflight" as const, name, scenario: scenarioRef,
  context: { ...context, ...(over.context ?? {}) }, assertions: [a(`${name.toUpperCase()}-1`, "pass")], ...over, ...(over.context ? { context: { ...context, ...over.context } } : {}) });
test("run report preserves child-step provenance", () => {
  const r: any = createRunReport("preflight", "preflight", [part("identity"), part("profile", { context: { startedAt: "2026-12-02T12:00:03Z" } })], secrets, preflightAfterFix().plan);
  assert.deepEqual(r.provenance.steps.map((s: any) => [s.step, s.assertionIds]), [["identity", ["IDENTITY-1"]], ["profile", ["PROFILE-1"]]]);
  assert.ok(r.assertions.some((x: any) => x.id === "PF-PLAN-01"));
  assert.match(renderMarkdown(r), /## Steps/);
});
for (const [what, over] of [
  ["scenario id", { scenario: { ...scenarioRef, id: "other-scenario" } }], ["scenario version", { scenario: { ...scenarioRef, version: "9.9.9" } }],
  ["scope", { scope: "scenario-validation" }], ["GitHub Environment", { context: { githubEnvironment: "replica" } }],
  ["run id", { context: { runId: "4700000002" } }], ["commit", { context: { commit: "abcdef1" } }],
] as [string, any][]) test(`run report rejects parts with a different ${what}`, () => {
  assert.throws(() => createRunReport("preflight", "preflight", [part("identity"), part("profile", over)], secrets), (e: any) => e instanceof EvidenceSchemaError && e.issues[0].keyword === "sameRun");
});
test("run report rejects invalid or inverted part time ranges, duplicate step names and plans on parts", () => {
  const bad = (over: any) => () => createRunReport("preflight", "preflight", [part("identity"), part("profile", over)], secrets);
  assert.throws(bad({ context: { startedAt: "2026-12-02T13:00:00Z", finishedAt: "2026-12-02T12:00:00Z" } }), (e: any) => e.issues[0].keyword === "timeRange");
  assert.throws(bad({ context: { startedAt: "noon" } }), (e: any) => e.issues[0].keyword === "timestamp");
  assert.throws(() => createRunReport("preflight", "preflight", [part("identity"), part("identity", { assertions: [a("OTHER-1", "pass")] })], secrets), (e: any) => e.issues[0].keyword === "uniqueSteps");
  assert.throws(bad({ plan: preflightAfterFix().plan }), (e: any) => e.issues[0].keyword === "planOnRun");
});

// ---- correction: no actor in factory evidence ----
test("factory evidence never contains the GitHub actor (schema rejects it; Markdown omits it)", () => {
  const r: any = report(preflightAfterFix());
  assert.equal("actor" in r, false);
  assert.doesNotMatch(renderMarkdown(r), /\bactor\b/i);
  assert.doesNotMatch(JSON.stringify(r), /"actor"/);
  assert.equal(validateSchema("evidence", { ...r, actor: "someone" }).valid, false);
});

// ---- AC-22: strictness ----
test("invalid input never becomes a report (bad id, bad timestamp, duplicate ids)", () => {
  const base = { step: "preflight", scope: "preflight", scenario: scenarioRef, context };
  assert.throws(() => createReport({ ...base, assertions: [a("lower-case", "pass")] } as any, secrets), EvidenceSchemaError);
  assert.throws(() => createReport({ ...base, assertions: [a("T-1", "pass", { at: "yesterday" })] } as any, secrets), EvidenceSchemaError);
  assert.throws(() => createReport({ ...base, assertions: [a("T-1", "pass"), a("T-1", "fail")] } as any, secrets), EvidenceSchemaError);
});
test("legacy spike reports are readable only through the legacy reader and can never be written as factory evidence", () => {
  const legacy = JSON.parse(readFileSync("tests/fixtures/schemas/legacy-spike-evidence/valid/01-spike-complete.json", "utf8")).document;
  assert.equal(readLegacySpikeReport(legacy).legacy, true);
  assert.equal(validateSchema("evidence", legacy).valid, false);
  assert.throws(() => writeReport(mkdtempSync(join(tmpdir(), "dl-ev-")), "x", legacy, secrets), EvidenceSchemaError);
  assert.throws(() => readLegacySpikeReport(report(preflightAfterFix())));
});
test("reports are immutable", () => assert.throws(() => { (report(preflightAfterFix()) as any).conclusion = "demo-ready"; }, TypeError));

// ---- AC-23: contract-driven redaction; guard as backstop ----
test("sensitive binding values are redacted to <NAME> in strings and keys", () => {
  const r: any = report({ step: "preflight", scope: "preflight", scenario: scenarioRef, context, assertions: [
    a("R-1", "pass", { actual: { [SYNTHETIC_BINDINGS.RETAIL_AGENT_UPN]: `${SYNTHETIC_BINDINGS.DATAVERSE_URL}/api` } }),
    a("R-2", "pass", { evidence: `host example.crm.dynamics.com, rg ${SYNTHETIC_BINDINGS.MOCK_API_RESOURCE_GROUP.toUpperCase()}` }),
  ] });
  assert.deepEqual(r.assertions[0].actual, { "<RETAIL_AGENT_UPN>": "<DATAVERSE_URL>/api" });
  assert.equal(r.assertions[1].evidence, "host <DATAVERSE_URL>, rg <MOCK_API_RESOURCE_GROUP>");
});
test("a binding newly added to the contract is redacted without any code change", () => {
  const contract = structuredClone(loadContract());
  contract.bindings.push({ name: "NEW_TENANT_LABEL", description: "added in a test", source: "github-secret", sensitivity: "identifier",
    provisional: true, fingerprinted: true, requiredFor: [] });
  const values = { ...SYNTHETIC_BINDINGS, NEW_TENANT_LABEL: "contoso-demo-label" };
  const r: any = createReport({ step: "preflight", scope: "preflight", scenario: scenarioRef, context,
    assertions: [a("N-1", "pass", { actual: "label contoso-demo-label" })] }, { contract, bindingValues: values });
  assert.equal(r.assertions[0].actual, "label <NEW_TENANT_LABEL>");
});
test("a value in a form redaction does not rewrite (SHA-256) is caught by the output guard: fail closed", () => {
  const sha = createHash("sha256").update(SYNTHETIC_BINDINGS.CONNECTION_ID).digest("hex");
  assert.throws(() => createReport({ step: "preflight", scope: "preflight", scenario: scenarioRef, context,
    assertions: [a("G-1", "pass", { actual: sha })] }, secrets), OutputSafetyError);
});
test("a resolved value the contract does not know is still caught by the guard", () => {
  assert.throws(() => createReport({ step: "preflight", scope: "preflight", scenario: scenarioRef, context, assertions: [a("G-2", "pass", { actual: "x unknown-env-value-123 y" })] },
    { contract: loadContract(), bindingValues: { ...SYNTHETIC_BINDINGS, NOT_IN_CONTRACT: "unknown-env-value-123" } }), OutputSafetyError);
});

// ---- run report aggregation ----
test("run report aggregates steps, recomputes the conclusion and keeps ids unique", () => {
  const r: any = createRunReport("preflight", "preflight", [part("identity"), part("extra", { assertions: [a("EXTRA-1", "not-run")] })], secrets);
  assert.equal(r.conclusion, "incomplete");
  assert.throws(() => createRunReport("preflight", "preflight", [part("identity"), part("again", { assertions: [a("IDENTITY-1", "pass")] })], secrets), EvidenceSchemaError);
});

// ---- writer ----
test("writer re-validates, writes JSON + Markdown, and refuses unsafe or invalid reports", () => {
  const dir = mkdtempSync(join(tmpdir(), "dl-ev-"));
  const [json, md] = writeReport(dir, "preflight", report(preflightAfterFix()), secrets);
  assert.deepEqual(validateSchema("evidence", JSON.parse(readFileSync(json, "utf8"))).issues, []);
  assert.match(readFileSync(md, "utf8"), /^# preflight report:/);
  const leaked = structuredClone(report(preflightAfterFix())) as any; leaked.notes.push(SYNTHETIC_BINDINGS.AZURE_TENANT_ID);
  assert.throws(() => writeReport(dir, "leak", leaked, secrets), OutputSafetyError);
});

// ---- no values anywhere ----
test("no binding value (raw, SHA-256, base64) appears in any produced report, rendering or evidence fixture", () => {
  const blobs = [...produced.map(r => JSON.stringify(r) + renderMarkdown(r)),
    ...["preflight-current-sandbox", "preflight-after-fix"].flatMap(n => [`${n}.json`, `${n}.md`].map(f => readFileSync(`tests/fixtures/evidence/${f}`, "utf8")))];
  for (const b of blobs) for (const v of Object.values(SYNTHETIC_BINDINGS)) {
    assert.ok(!b.toLowerCase().includes(v.toLowerCase()));
    assert.ok(!b.includes(createHash("sha256").update(v).digest("hex")));
    assert.ok(!b.includes(Buffer.from(v).toString("base64")));
  }
});
test("evidence code writes nothing to the console", () => {
  const spies = (["log", "info", "warn", "error", "debug"] as const).map(m => mock.method(console, m, () => {}));
  report(preflightCurrentSandbox()); renderMarkdown(report(preflightAfterFix()));
  for (const s of spies) { assert.equal(s.mock.callCount(), 0); s.mock.restore(); }
});
