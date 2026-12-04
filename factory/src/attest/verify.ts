// Attestation lookup and judgement for validate.yml (Milestone 2 Slice 3). Read-only: GitHub REST GET only.
//  find: for each manual validation, the NEWEST successful attest.yml run on main that deployed to this GitHub
//        Environment and carries the artifact attestation-<id>-<runId>. Its provenance is verified (workflow, event,
//        success, main, environment deployment, artifact name and digest, entry). Runs for other environments are skipped.
//  judge: compares that attestation with the current scenario, package, environment and freshly observed subject.
// Outcomes (never a pass unless everything holds):
//  - pass (method owner-attested): result pass, consistent, current package, current subject hash, current key, not expired;
//  - fail: the owner attested a failure; or the attestation is malformed, inconsistent with its run, or provenance-invalid;
//  - manual-evidence-required: none yet; stale subject; package/version changed; key rotated; expired (re-attest);
//  - blocked: the subject cannot be observed now.
import type { GitHubApi, RunInfo } from "../github/api.ts";
import { verifyArtifact, type ProvenanceCheck, type ZipExtract } from "../apply/provenance.ts";
import { validateSchema } from "../schema/validator.ts";
import type { Status } from "../evidence/model.ts";
import type { Subjects } from "./subject.ts";
import { subjectKindOf } from "./subject.ts";
import { ATTEST_WORKFLOW, MAX_ATTESTATION_AGE_HOURS } from "./attest.ts";

export interface FoundAttestation { runId: string; run: RunInfo; checks: ProvenanceCheck[]; doc: unknown }
export type Attestations = Map<string, FoundAttestation | null>;

export const attestationArtifactName = (validationId: string, runId: string | number) => `attestation-${validationId}-${runId}`;
const WORKFLOW_FILE = ATTEST_WORKFLOW.path.split("/").pop()!;

export async function findAttestations(gh: GitHubApi, extract: ZipExtract, q: { validationIds: string[]; environment: string; now: Date }): Promise<Attestations> {
  const out: Attestations = new Map(q.validationIds.map(v => [v, null]));
  const runs = await gh.successfulMainRuns(WORKFLOW_FILE);
  for (const v of q.validationIds) {
    for (const run of runs) {
      const name = attestationArtifactName(v, run.id);
      if (!(await gh.runArtifacts(String(run.id))).some(a => a.name === name)) continue;
      const r = await verifyArtifact(gh, extract, { runId: String(run.id), expectedWorkflowPath: ATTEST_WORKFLOW.path, expectedWorkflowName: ATTEST_WORKFLOW.name,
        artifactName: name, entry: "attestation.json", environment: q.environment, sha: null, maxAgeHours: MAX_ATTESTATION_AGE_HOURS, now: q.now });
      if (!r.checks.find(c => c.id === "PROV-RUN-ENV")!.ok) continue; // another environment's attestation
      // verifyArtifact withholds the doc when any check failed; keep it only for the age-only case (expired).
      out.set(v, { runId: String(run.id), run: r.run, checks: r.checks, doc: r.doc });
      break;
    }
  }
  return out;
}

export interface Current { scenario: any; packageHash: string; environment: string; subjects: Subjects | null }
export interface Judgement { status: Status; method?: "owner-attested"; actual: Record<string, unknown> }

export function judgeAttestation(validationId: string, found: FoundAttestation | null | undefined, c: Current): Judgement {
  if (!found) return { status: "manual-evidence-required", actual: { attestation: "none" } };
  const base = { attestationRunId: found.runId };
  const failed = found.checks.filter(x => !x.ok).map(x => x.id);
  if (failed.length === 1 && failed[0] === "PROV-RUN-AGE") return { status: "manual-evidence-required", actual: { ...base, problem: "expired" } };
  if (failed.length) return { status: "fail", actual: { ...base, problem: "provenance-invalid", failedChecks: failed } };
  const a: any = found.doc;
  if (!validateSchema("attestation", a).valid) return { status: "fail", actual: { ...base, problem: "malformed" } };
  const consistent = a.validationId === validationId && a.producedBy.runId === found.runId && a.producedBy.commit === found.run.head_sha
    && a.producedBy.workflow === ATTEST_WORKFLOW.path && a.githubEnvironment === c.environment && a.scenario.id === c.scenario.id;
  if (!consistent) return { status: "fail", actual: { ...base, problem: "inconsistent-with-run-or-environment" } };
  const kind = subjectKindOf(c.scenario, validationId);
  if (!kind || a.subject.kind !== kind) return { status: "fail", actual: { ...base, problem: "wrong-subject-kind" } };
  if (a.scenario.version !== c.scenario.version || a.packageHash !== c.packageHash) return { status: "manual-evidence-required", actual: { ...base, problem: "package-changed" } };
  const subject = c.subjects?.[kind] ?? null;
  if (!subject) return { status: "blocked", actual: { ...base, problem: "subject-unavailable" } };
  if (a.subject.keyId !== subject.keyId) return { status: "manual-evidence-required", actual: { ...base, problem: "key-rotated" } };
  if (a.subject.hash !== subject.hash) return { status: "manual-evidence-required", actual: { ...base, problem: "stale-subject" } };
  return { status: a.result === "pass" ? "pass" : "fail", method: "owner-attested", actual: { ...base, result: a.result, subject: "current", attestedAt: a.attestedAt } };
}
