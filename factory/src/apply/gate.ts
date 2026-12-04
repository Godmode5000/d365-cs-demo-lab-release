// Write approval gate (Milestone 2). Runs first in every changing workflow, before any write.
//  - Mandatory path (every environment except the development sandbox exception): independent review: required
//    reviewers + prevent self-review + a reviewer other than the initiator + deployment branches restricted to main.
//  - Development sandbox exception (owner-authorised 2026-12-02): only for GitHub Environment "development", only while
//    the repository is private, only with the exact typed confirmation. Recorded as approvalMode
//    "sandbox-owner-confirmation". It is NOT independent approval.
import type { GitHubApi } from "../github/api.ts";

export type ApprovalMode = "sandbox-owner-confirmation" | "independent-review";
export const SANDBOX_ENVIRONMENT = "development";

export interface GateCheck { id: string; ok: boolean; detail: string }
export interface GateResult { allowed: boolean; approvalMode: ApprovalMode | null; checks: GateCheck[] }

export async function approvalGate(gh: GitHubApi, input: { environment: string; initiator: string; confirm: string; expectedConfirm: string }): Promise<GateResult> {
  const checks: GateCheck[] = [];
  const add = (id: string, ok: boolean, detail: string) => { checks.push({ id, ok, detail }); return ok; };
  add("GATE-CONFIRM", input.confirm === input.expectedConfirm, `typed confirmation must be exactly ${input.expectedConfirm}`);

  const repo = await gh.repo();
  if (input.environment === SANDBOX_ENVIRONMENT && repo.private === true) {
    add("GATE-SANDBOX-PRIVATE", true, "the sandbox exception applies only while the repository is private");
    const allowed = checks.every(c => c.ok);
    return { allowed, approvalMode: allowed ? "sandbox-owner-confirmation" : null, checks };
  }
  // Public repository (any environment, including development) or any non-sandbox environment: the sandbox exception
  // does not apply; only the full independent-review configuration below can allow a write.
  if (input.environment === SANDBOX_ENVIRONMENT) add("GATE-PUBLIC", true, "repository is public: the development sandbox exception does not apply; independent review is required");

  // Mandatory independent-review path.
  const env = await gh.environment(input.environment);
  const rr = env?.protection_rules.find(r => r.type === "required_reviewers");
  add("GATE-REVIEWERS", !!rr, "required reviewers protection rule");
  add("GATE-NO-SELF-REVIEW", rr?.prevent_self_review === true, "prevent self-review enabled");
  const others = (rr?.reviewers ?? []).filter(r => r.type === "Team" || (r.reviewer.login ?? "").toLowerCase() !== input.initiator.toLowerCase());
  add("GATE-OTHER-REVIEWER", others.length > 0, "at least one reviewer other than the initiator");
  const policy = env?.deployment_branch_policy;
  const branches = policy?.custom_branch_policies ? await gh.environmentBranchPolicies(input.environment) : [];
  add("GATE-MAIN-ONLY", !!policy && policy.custom_branch_policies && branches.length === 1 && branches[0].name === "main" && (branches[0].type ?? "branch") === "branch",
    "deployment branch policy: selected branches with exactly 'main'");
  const allowed = checks.every(c => c.ok);
  return { allowed, approvalMode: allowed ? "independent-review" : null, checks };
}
