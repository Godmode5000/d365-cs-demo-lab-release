// Owner attestation of one manual validation (Milestone 2 Slice 3). attest.yml runs this. It writes NOTHING to
// Dataverse, Azure, Copilot Studio or the repository: it reads the subject (GET only), checks the gate and source
// provenance, and returns one strict, redacted attestation document that the workflow uploads as an artifact.
//  - Only the development sandbox exception is supported: typed ATTEST, private repository, GitHub Environment
//    "development". Recorded as method "owner-attested" with approvalMode "sandbox-owner-confirmation".
//  - The owner's identity is never recorded (the run id is the audit link). The optional note is constrained and any
//    note that looks like an identifier, address, URL or binding value is rejected (not silently rewritten).
import type { ReadOnlyDataverse } from "../dataverse/readonly.ts";
import type { GitHubApi } from "../github/api.ts";
import { approvalGate } from "../apply/gate.ts";
import { verifySource } from "../apply/provenance.ts";
import { packageHash } from "../hash/canonical.ts";
import { BindingKeyError } from "../hash/fingerprint.ts";
import { scanString } from "../schema/environment-values.ts";
import { validateSchema } from "../schema/validator.ts";
import { assertNoBindingValues } from "../safety/output-guard.ts";
import { readSubjects, subjectKindOf } from "./subject.ts";

export const ATTEST_WORKFLOW = { path: ".github/workflows/attest.yml", name: "Attest manual validation (owner)" };
export const ATTEST_CONFIRM = "ATTEST";
/** An attestation older than this is expired even if its subject is unchanged (re-attest). */
export const MAX_ATTESTATION_AGE_HOURS = 168;
export const NOTE_MAX_LENGTH = 200;
const NOTE_CHARSET = /^[A-Za-z0-9 .,;:!?()'-]+$/;

/** Returns null if the note is acceptable, otherwise a reason code (never echoes the note). */
export function checkNote(note: string, bindingValues: Readonly<Record<string, string | undefined>>): string | null {
  if (note.length > NOTE_MAX_LENGTH) return "too-long";
  if (!NOTE_CHARSET.test(note)) return "characters";                       // no @ / _ = # quotes, URLs or markup
  if (scanString(note, "/note").length) return "environment-value";         // GUIDs, connection ids, org names, ...
  if (/[0-9a-f]{8,}/i.test(note)) return "identifier-like";                  // long hex runs (ids, hashes)
  if (/\b[a-z0-9-]+(\.[a-z0-9-]+){2,}\b/i.test(note)) return "host-like";   // dotted names
  try { assertNoBindingValues({ note }, bindingValues); } catch { return "binding-value"; }
  return null;
}

export interface AttestRequest {
  environment: string; validationId: string; result: string; note: string; confirm: string;
  ref: string; sha: string; initiator: string; runId: string;
}
export interface AttestInputs { scenario: any; manifest: any; contract: any; bindingValues: Record<string, string | undefined>; fingerprintKey: string | undefined; now?: () => Date }
export interface AttestCheck { id: string; ok: boolean; detail: string }

export async function runAttest(i: AttestInputs, req: AttestRequest, d: { dv: ReadOnlyDataverse; gh: GitHubApi }) {
  const now = i.now ?? (() => new Date());
  const checks: AttestCheck[] = [];
  const add = (id: string, ok: boolean, detail: string) => { checks.push({ id, ok, detail }); return ok; };
  const refused = () => ({ attestation: null, checks });

  // 1. Inputs (no network).
  const kind = subjectKindOf(i.scenario, req.validationId);
  add("ATT-INPUT-VALIDATION", !!kind, "validation id is a manual validation of this scenario with an attestable subject");
  add("ATT-INPUT-RESULT", req.result === "pass" || req.result === "fail", "result is pass or fail");
  const noteProblem = req.note ? checkNote(req.note, i.bindingValues) : null;
  add("ATT-INPUT-NOTE", !noteProblem, noteProblem ? `note rejected (${noteProblem}); leave it empty or use plain words only` : "note absent or plain words only");
  add("ATT-INPUT-RUN", /^[0-9]{1,20}$/.test(req.runId) && /^[0-9a-f]{40}$/.test(req.sha), "run id and commit are well formed");
  if (!checks.every(c => c.ok)) return refused();

  // 2. Gate: development sandbox exception only.
  const gate = await approvalGate(d.gh, { environment: req.environment, initiator: req.initiator, confirm: req.confirm, expectedConfirm: ATTEST_CONFIRM });
  gate.checks.forEach(c => add(`ATT-${c.id}`, c.ok, c.detail));
  add("ATT-SANDBOX-ONLY", gate.approvalMode === "sandbox-owner-confirmation", "Slice 3 supports owner attestation only in the development sandbox");
  if (!checks.every(c => c.ok)) return refused();

  // 3. Source provenance: main, current head.
  (await verifySource(d.gh, { ref: req.ref, sha: req.sha, approvalMode: "sandbox-owner-confirmation" })).forEach(c => add(`ATT-${c.id}`, c.ok, c.detail));
  if (!checks.every(c => c.ok)) return refused();

  // 4. Observed subject (read-only).
  let subjects;
  try { subjects = await readSubjects(d.dv, { scenario: i.scenario, githubEnvironment: req.environment, connectionId: i.bindingValues.CONNECTION_ID, fingerprintKey: i.fingerprintKey }); }
  catch (e) { if (e instanceof BindingKeyError) { add("ATT-SUBJECT", false, "binding fingerprint key missing or invalid"); return refused(); } throw e; }
  const subject = subjects[kind!];
  if (!add("ATT-SUBJECT", !!subject, subject ? `${kind} subject observed` : `${kind} subject unavailable: ${subjects.problems.join("; ")}`)) return refused();

  const attestation: Record<string, unknown> = {
    schemaVersion: "1.0", kind: "owner-attestation", validationId: req.validationId, result: req.result,
    method: "owner-attested", approvalMode: "sandbox-owner-confirmation",
    scenario: { id: i.scenario.id, version: i.scenario.version }, packageHash: packageHash(i.manifest), githubEnvironment: req.environment,
    subject: { kind: subject!.kind, hash: subject!.hash, keyId: subject!.keyId, facts: subject!.facts },
    producedBy: { workflow: ATTEST_WORKFLOW.path, runId: req.runId, commit: req.sha },
    attestedAt: now().toISOString().replace(/\.\d{3}Z$/, "Z"),
    ...(req.note ? { note: req.note } : {}),
  };
  const v = validateSchema("attestation", attestation);
  if (!add("ATT-SCHEMA", v.valid, v.valid ? "attestation satisfies the strict schema" : `schema: ${v.issues.map(x => `${x.path} ${x.keyword}`).join(", ")}`)) return refused();
  assertNoBindingValues(attestation, i.bindingValues); // fail closed (throws)
  return { attestation: Object.freeze(attestation), checks };
}

export function renderAttestationMarkdown(a: any): string {
  return [
    `# Owner attestation: ${a.validationId} = ${a.result}`, "",
    "Owner-attested under the development sandbox exception (typed ATTEST confirmation). This is the repository owner's own observation.", "",
    `- **Scenario:** ${a.scenario.id} ${a.scenario.version}`, `- **GitHub Environment:** ${a.githubEnvironment}`, `- **Package hash:** ${a.packageHash}`,
    `- **Subject:** ${a.subject.kind} (${a.subject.hash}, key ${a.subject.keyId})`, `- **Subject facts:** ${JSON.stringify(a.subject.facts)}`,
    `- **Run:** ${a.producedBy.runId} at ${a.producedBy.commit}`, `- **Attested at:** ${a.attestedAt}`,
    ...(a.note ? [`- **Note:** ${a.note}`] : []), "",
    "The attestation becomes stale when the subject hash changes (connector auth or definition; agent configuration, publishing state, components or tool connection), when the scenario package changes, or after 7 days.", "",
  ].join("\n");
}
