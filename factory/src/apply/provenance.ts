// Source-branch and artifact provenance (Milestone 2 §2b). Everything is verified before any write; any failure means
// zero writes. The artifact zip is read with an injected extractor (production: `unzip -p`).
import { createHash } from "node:crypto";
import type { GitHubApi, RunInfo } from "../github/api.ts";
import { contentHash } from "../hash/canonical.ts";
import { planHashInput } from "../plan/plan.ts";
import type { ApprovalMode } from "./gate.ts";

export interface ProvenanceCheck { id: string; ok: boolean; detail: string }
export type ZipExtract = (zip: Buffer, entry: string) => Promise<string>;

export interface SourceInput { ref: string; sha: string; approvalMode: ApprovalMode }
export async function verifySource(gh: GitHubApi, s: SourceInput): Promise<ProvenanceCheck[]> {
  const main = await gh.branch("main");
  const checks: ProvenanceCheck[] = [
    { id: "PROV-REF-MAIN", ok: s.ref === "refs/heads/main", detail: "the executing ref is main" },
    { id: "PROV-SHA-HEAD", ok: s.sha === main.commit.sha, detail: "the executing commit is the current head of main" },
  ];
  // Branch protection is unavailable for this private repository (plan limitation). The development sandbox exception
  // records it; the independent-review path requires it.
  checks.push(s.approvalMode === "independent-review"
    ? { id: "PROV-MAIN-PROTECTED", ok: main.protected, detail: "main is protected" }
    : { id: "PROV-MAIN-PROTECTED", ok: true, detail: `sandbox exception: main protected = ${main.protected} (recorded, not required)` });
  return checks;
}

export interface ArtifactRequest {
  runId: string; expectedWorkflowPath: string; expectedWorkflowName: string; artifactName: string; entry: string;
  /** Commit the producing run must have used; null = any commit (the caller binds content another way and checks head_sha itself). */
  environment: string; sha: string | null; maxAgeHours: number; now: Date;
}
export interface ArtifactResult { checks: ProvenanceCheck[]; doc: any | null; summary: Record<string, unknown>; run: RunInfo }

/** Verifies the producing run and its artifact, then returns the parsed JSON entry (only if every check passed). */
export async function verifyArtifact(gh: GitHubApi, extract: ZipExtract, r: ArtifactRequest): Promise<ArtifactResult> {
  const checks: ProvenanceCheck[] = [];
  const add = (id: string, ok: boolean, detail: string) => { checks.push({ id, ok, detail }); return ok; };
  const run = await gh.run(r.runId);
  add("PROV-RUN-WORKFLOW", run.path === r.expectedWorkflowPath && run.name === r.expectedWorkflowName, `producing workflow is ${r.expectedWorkflowName}`);
  add("PROV-RUN-EVENT", run.event === "workflow_dispatch", "producing run was workflow_dispatch");
  add("PROV-RUN-SUCCESS", run.status === "completed" && run.conclusion === "success", "producing run completed successfully");
  add("PROV-RUN-MAIN", run.head_branch === "main", "producing run ran on main");
  if (r.sha !== null) add("PROV-RUN-SHA", run.head_sha === r.sha, "producing run used the executing commit");
  add("PROV-RUN-AGE", Date.parse(run.created_at) >= r.now.getTime() - r.maxAgeHours * 3600_000, `producing run is at most ${r.maxAgeHours} hours old`);
  add("PROV-RUN-ENV", await gh.runDeployedToEnvironment(r.runId, r.environment, r.sha ?? run.head_sha), "producing run deployed to the requested GitHub Environment");
  const arts = (await gh.runArtifacts(r.runId)).filter(a => a.name === r.artifactName && !a.expired);
  let doc: any = null, digestOk = false;
  if (add("PROV-ARTIFACT-NAME", arts.length === 1, `exactly one unexpired artifact named ${r.artifactName} on that run`)) {
    const zip = await gh.downloadArtifact(arts[0].id);
    digestOk = !!arts[0].digest && arts[0].digest === `sha256:${createHash("sha256").update(zip).digest("hex")}`;
    if (add("PROV-ARTIFACT-DIGEST", digestOk, "artifact digest matches the run's listing")) {
      try { doc = JSON.parse(await extract(zip, r.entry)); add("PROV-ARTIFACT-ENTRY", true, `${r.entry} present`); }
      catch { add("PROV-ARTIFACT-ENTRY", false, `${r.entry} missing or not JSON`); }
    }
  }
  const summary = { planRunId: r.runId, workflow: run.name, conclusion: String(run.conclusion), headBranch: run.head_branch,
    headShaMatches: r.sha === null ? true : run.head_sha === r.sha, environmentMatches: checks.find(c => c.id === "PROV-RUN-ENV")!.ok, artifactDigestMatches: digestOk };
  return { checks, doc: checks.every(c => c.ok) ? doc : null, summary, run };
}

/** Plan content must match the apply request and be untampered and executable. */
export function verifyPlanContent(plan: any, req: { scenarioId: string; scenarioVersion: string; environment: string; packageHash: string; planHash: string }): ProvenanceCheck[] {
  return [
    { id: "PLAN-SCENARIO", ok: plan?.scenario?.id === req.scenarioId && plan?.scenario?.version === req.scenarioVersion, detail: "scenario id and version match" },
    { id: "PLAN-ENVIRONMENT", ok: plan?.githubEnvironment === req.environment, detail: "GitHub Environment matches" },
    { id: "PLAN-PACKAGE", ok: plan?.packageHash === req.packageHash, detail: "package hash matches the checked-out package" },
    { id: "PLAN-HASH", ok: plan?.planHash === req.planHash, detail: "plan hash matches the approved input" },
    { id: "PLAN-UNTAMPERED", ok: !!plan && contentHash(planHashInput(plan)) === plan.planHash, detail: "plan content matches its hash" },
    { id: "PLAN-EXECUTABLE", ok: plan?.executable === true, detail: "plan is executable" },
  ];
}
