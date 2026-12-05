// Strict factory evidence reports (WP5). Pipeline, in this order, for every report:
//   reserved-id check -> conclude (scoped) -> plan attachment (+PF-PLAN-01) -> contract-driven redaction
//   -> output guard (fail closed) -> strict schema (fail closed)
// Only a report that passed all steps can be rendered or written. Milestone 0 spike reports are never accepted here.
// The GitHub actor is never recorded: it is personal data outside the binding redactor; runId is the audit link.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { validateSchema } from "../schema/validator.ts";
import { assertNoBindingValues } from "../safety/output-guard.ts";
import { assertResolvedBindingsSafe } from "../safety/binding-values.ts";
import { conclude, type Assertion, type Scope } from "./model.ts";
import { redactor, redactDeep } from "./redact.ts";

export class EvidenceSchemaError extends Error {
  readonly issues: { path: string; keyword: string; message: string }[];
  constructor(issues: { path: string; keyword: string; message: string }[]) {
    super(`Report does not satisfy the evidence contract: ${issues.map(i => `${i.path} ${i.keyword}: ${i.message}`).join("; ")}`);
    this.issues = issues;
  }
}

/** Assertion ids the factory computes itself; callers may never supply them. */
export const RESERVED_ID_PREFIX = "PF-PLAN-";
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

export interface ReportContext { githubEnvironment: string; runId: string; commit: string; startedAt: string; finishedAt: string }
export interface ReportInput {
  step: "preflight" | "plan" | "validate" | "apply" | "reset"; scope: Scope;
  /** Required for apply/reset. "sandbox-owner-confirmation" is the development exception; never independent approval. */
  approvalMode?: "sandbox-owner-confirmation" | "independent-review";
  planProvenance?: Record<string, unknown>;
  impactHash?: string;
  /** Child-step label used for run-report provenance (e.g. "identity", "profile"). Defaults to `step`. */
  name?: string;
  scenario: { id: string; version: string };
  assertions: Assertion[]; notes?: string[];
  context: ReportContext;
  plan?: any;                                   // a plan from buildPlan; contributes hashes and a summary
  packageHash?: string;
}
export interface Secrets { contract: any; bindingValues: Readonly<Record<string, string | undefined>> }
interface Provenance { steps: { step: string; startedAt: string; finishedAt: string; assertionIds: string[] }[] }

const fail = (path: string, keyword: string, message: string): never => { throw new EvidenceSchemaError([{ path, keyword, message }]); };

function planSummary(plan: any) {
  const decisions: Record<string, number> = {};
  for (const a of plan.actions) decisions[a.decision] = (decisions[a.decision] ?? 0) + 1;
  return { executable: plan.executable, blockers: plan.blockers.length, warnings: plan.warnings.length, decisions };
}

/** PF-PLAN-01 is always computed from plan.executable; a blocked plan can never be represented as passing. */
function planAssertion(plan: any, at: string): Assertion {
  return {
    id: "PF-PLAN-01", description: "Plan is executable (no conflict, required drift, missing prerequisite or unsupported item)",
    status: plan.executable ? "pass" : "fail", expected: { executable: true }, actual: { executable: plan.executable, blockers: plan.blockers.length }, at,
  };
}

function checkTimes(path: string, startedAt: string, finishedAt: string) {
  if (!TIMESTAMP.test(startedAt) || !TIMESTAMP.test(finishedAt)) fail(path, "timestamp", "startedAt/finishedAt must be UTC ISO-8601 timestamps");
  if (Date.parse(startedAt) > Date.parse(finishedAt)) fail(path, "timeRange", "startedAt is after finishedAt");
}

/** Final gate used by createReport and writeReport: guard + strict schema. Throws; never returns an unsafe report. */
export function assertWritable(report: unknown, secrets: Secrets): void {
  assertNoBindingValues(report, secrets.bindingValues);
  const r = validateSchema("evidence", report);
  if (!r.valid) throw new EvidenceSchemaError(r.issues);
}

function build(input: ReportInput, secrets: Secrets, provenance?: Provenance) {
  assertResolvedBindingsSafe(secrets.bindingValues);
  const reserved = input.assertions.filter(a => a.id.startsWith(RESERVED_ID_PREFIX));
  if (reserved.length) fail("/assertions", "reservedId", `${reserved.map(a => a.id).join(", ")}: ids starting with ${RESERVED_ID_PREFIX} are computed by the factory`);
  checkTimes("/context", input.context.startedAt, input.context.finishedAt);
  const raw = input.plan ? [...input.assertions, planAssertion(input.plan, input.context.finishedAt)] : input.assertions;
  // Scenario validation: every decided assertion states how it was established (automated unless owner-attested).
  const assertions = input.scope === "scenario-validation"
    ? raw.map(a => (a.status === "pass" || a.status === "fail") && !a.method ? { ...a, method: "automated" as const } : a) : raw;
  const ownerAttested = assertions.filter(a => a.method === "owner-attested").map(a => a.id).sort();
  const ids = assertions.map(a => a.id);
  if (new Set(ids).size !== ids.length) fail("/assertions", "uniqueIds", "assertion ids must be unique");
  const v = conclude(assertions, input.scope);
  const report: Record<string, unknown> = {
    schemaVersion: "1.0", step: input.step, scope: v.scope, conclusion: v.conclusion,
    failing: v.failing, remaining: v.remaining, manualEvidenceRequired: v.manualEvidenceRequired,
    assertions: assertions.map(a => ({ ...a })), notes: input.notes ?? [],
    scenario: input.scenario,
    ...(input.packageHash ?? input.plan?.packageHash ? { packageHash: input.packageHash ?? input.plan.packageHash } : {}),
    ...(input.plan ? { planHash: input.plan.planHash, bindingsFingerprint: input.plan.bindings.fingerprint, planSummary: planSummary(input.plan) } : {}),
    ...(provenance ? { provenance } : {}),
    ...(input.approvalMode ? { approvalMode: input.approvalMode } : {}),
    ...(input.planProvenance ? { planProvenance: input.planProvenance } : {}),
    ...(input.impactHash ? { impactHash: input.impactHash } : {}),
    ...(ownerAttested.length ? { attestationSummary: { ownerAttested, basis: "sandbox-owner-confirmation" } } : {}),
    githubEnvironment: input.context.githubEnvironment, runId: input.context.runId, commit: input.context.commit,
    startedAt: input.context.startedAt, finishedAt: input.context.finishedAt,
  };
  const redacted = redactDeep(report, redactor(secrets.contract, secrets.bindingValues));
  assertWritable(redacted, secrets);
  return Object.freeze(redacted);
}

export function createReport(input: ReportInput, secrets: Secrets) {
  return build(input, secrets);
}

/**
 * Aggregates step reports into one run report. All parts must share scenario id/version, scope, GitHub Environment, run
 * id and commit; each part's time range must be valid; assertion ids must stay unique. Provenance lists every child step.
 */
export function createRunReport(step: ReportInput["step"], scope: Scope, parts: ReportInput[], secrets: Secrets, plan?: any) {
  if (!parts.length) fail("/provenance", "minItems", "a run report needs at least one step");
  const first = parts[0];
  const same: [string, (p: ReportInput) => unknown][] = [
    ["scenario.id", p => p.scenario.id], ["scenario.version", p => p.scenario.version], ["scope", p => p.scope],
    ["githubEnvironment", p => p.context.githubEnvironment], ["runId", p => p.context.runId], ["commit", p => p.context.commit],
  ];
  if (first.scope !== scope) fail("/scope", "sameRun", "parts must have the run report's scope");
  parts.forEach((p, i) => {
    for (const [name, get] of same) if (get(p) !== get(first)) fail(`/parts/${i}`, "sameRun", `${name} differs from the first part`);
    checkTimes(`/parts/${i}`, p.context.startedAt, p.context.finishedAt);
    if (p.plan) fail(`/parts/${i}`, "planOnRun", "attach the plan to the run report, not to a part");
  });
  if (plan && (plan.scenario.id !== first.scenario.id || plan.scenario.version !== first.scenario.version || plan.githubEnvironment !== first.context.githubEnvironment))
    fail("/plan", "sameRun", "plan belongs to a different scenario or environment");
  const provenance: Provenance = {
    steps: parts.map((p, i) => ({ step: p.name ?? `${p.step}-${i + 1}`, startedAt: p.context.startedAt, finishedAt: p.context.finishedAt, assertionIds: p.assertions.map(a => a.id) })),
  };
  const labels = provenance.steps.map(s => s.step);
  if (new Set(labels).size !== labels.length) fail("/provenance/steps", "uniqueSteps", "child step names must be unique");
  return build({
    step, scope, scenario: first.scenario, plan,
    assertions: parts.flatMap(p => p.assertions), notes: parts.flatMap(p => p.notes ?? []),
    context: { ...first.context, startedAt: parts.map(p => p.context.startedAt).sort()[0], finishedAt: parts.map(p => p.context.finishedAt).sort().at(-1)! },
  }, secrets, provenance);
}

/** Escapes text for a Markdown table cell: backslashes first, then pipes, so no input can end or split a cell. */
export const escapeTableCell = (s: string): string => s.replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
// Truncate before escaping so the 200-character cut can never split an escape sequence.
const cell = (x: unknown) => (x === undefined ? "" : `\`${escapeTableCell(JSON.stringify(x).slice(0, 200))}\``);

/** Deterministic Markdown rendering (AC-24). Scope is in the title; Failing / Remaining / Manual sections come first. */
export function renderMarkdown(r: any): string {
  const list = (title: string, xs: string[]) => [`## ${title}`, "", ...(xs.length ? xs.map(x => `- ${x}`) : ["- none"]), ""];
  const meta: [string, unknown][] = [
    ["Scenario", `${r.scenario.id} ${r.scenario.version}`], ["GitHub Environment", r.githubEnvironment], ["Run", r.runId], ["Commit", r.commit],
    ["Approval mode", r.approvalMode], ["Started", r.startedAt], ["Finished", r.finishedAt], ["Package hash", r.packageHash], ["Plan hash", r.planHash],
    ["Bindings fingerprint", r.bindingsFingerprint], ["Impact hash", r.impactHash],
    ["Owner-attested", r.attestationSummary ? `${r.attestationSummary.ownerAttested.join(", ")} (the repository owner's own observation, development sandbox exception)` : undefined],
  ];
  const plan = r.planSummary ? [
    "## Plan summary", "",
    `- Executable: ${r.planSummary.executable ? "yes" : "no"} (blockers: ${r.planSummary.blockers}, warnings: ${r.planSummary.warnings})`,
    ...Object.keys(r.planSummary.decisions).sort().map(d => `- ${d}: ${r.planSummary.decisions[d]}`), "",
  ] : [];
  const steps = r.provenance ? [
    "## Steps", "", "| Step | Started | Finished | Assertions |", "|---|---|---|---|",
    ...r.provenance.steps.map((s: any) => `| ${s.step} | ${s.startedAt} | ${s.finishedAt} | ${s.assertionIds.join(", ")} |`), "",
  ] : [];
  return [
    `# ${r.step} report: ${r.conclusion} (scope: ${r.scope})`, "",
    ...meta.filter(([, v]) => v !== undefined).map(([k, v]) => `- **${k}:** ${v}`), "",
    ...list("Failing", r.failing), ...list("Remaining before this can be called complete", r.remaining), ...list("Needs manual evidence", r.manualEvidenceRequired),
    ...plan, ...steps,
    "## Assertions", "", "| ID | Status | Description | Expected | Actual |", "|---|---|---|---|---|",
    ...r.assertions.map((a: any) => `| ${a.id} | ${a.method ? `${a.status} (${a.method})` : a.status} | ${escapeTableCell(a.description)} | ${cell(a.expected)} | ${cell(a.actual)} |`), "",
    ...(r.notes.length ? ["## Notes", "", ...r.notes.map((n: string) => `- ${n}`), ""] : []),
  ].join("\n");
}

/** Writes <name>.json and <name>.md after re-running the final gate (defence in depth). Returns the written paths. */
export function writeReport(dir: string, name: string, report: unknown, secrets: Secrets): string[] {
  assertWritable(report, secrets);
  const md = renderMarkdown(report);
  assertNoBindingValues(md, secrets.bindingValues);
  mkdirSync(dir, { recursive: true });
  const json = join(dir, `${name}.json`), mdPath = join(dir, `${name}.md`);
  writeFileSync(json, JSON.stringify(report, null, 2) + "\n");
  writeFileSync(mdPath, md);
  return [json, mdPath];
}
