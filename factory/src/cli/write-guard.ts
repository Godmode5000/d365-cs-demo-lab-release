// Pre-credential write gate (public-preview hardening). Runs in its own job BEFORE the job that receives the GitHub
// Environment, its secrets and the OIDC sign-in. Usage: node factory/src/cli/write-guard.ts <apply|reset|attest>
// Inputs (env): TARGET_ENVIRONMENT, CONFIRM, MODE (reset only), GITHUB_REPOSITORY, GH_API_TOKEN, GITHUB_REF, GITHUB_SHA,
// GITHUB_TRIGGERING_ACTOR / GITHUB_ACTOR (gate only; never recorded).
// Rules (the same gate the write code runs again later, as defence in depth):
//  - private repository + `development`: the owner-authorised sandbox exception (exact typed confirmation);
//  - public repository (any environment) or any other environment: only the full independent-review configuration
//    (required reviewers, prevent self-review, another reviewer, main-only deployment branches) AND a protected `main`;
//  - always: the run is on `main` at its current head;
//  - attest: owner attestation exists only under the sandbox exception, so it is refused whenever the repository is
//    public (independently approved attestations are not implemented);
//  - reset dry run: read-only, no write gate.
// Exit 0 allowed, 1 refused, 2 invalid usage. Imports only the gate and the GET-only GitHub client (no npm packages),
// so the guard job needs no dependency install and no secrets.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { approvalGate, type ApprovalMode } from "../apply/gate.ts";
import { githubApi, type GitHubApi } from "../github/api.ts";

export type WriteOp = "apply" | "reset" | "attest";
const CONFIRM: Record<WriteOp, string> = { apply: "APPLY", reset: "RESET", attest: "ATTEST" };
export interface GuardCheck { id: string; ok: boolean; detail: string }
export interface GuardResult { allowed: boolean; approvalMode: ApprovalMode | null; checks: GuardCheck[] }
type Env = Readonly<Record<string, string | undefined>>;

export class GuardUsageError extends Error { override name = "GuardUsageError"; }

export async function writeGuard(op: WriteOp, env: Env, gh: GitHubApi): Promise<GuardResult> {
  if (op === "reset" && env.MODE === "dry-run")
    return { allowed: true, approvalMode: null, checks: [{ id: "WG-READ-ONLY", ok: true, detail: "reset dry run is read-only; no write gate" }] };
  const environment = env.TARGET_ENVIRONMENT ?? "";
  if (!environment) throw new GuardUsageError("TARGET_ENVIRONMENT is not set");
  const gate = await approvalGate(gh, { environment, initiator: env.GITHUB_TRIGGERING_ACTOR ?? env.GITHUB_ACTOR ?? "", confirm: env.CONFIRM ?? "", expectedConfirm: CONFIRM[op] });
  const checks: GuardCheck[] = gate.checks.map(c => ({ id: `WG-${c.id}`, ok: c.ok, detail: c.detail }));
  const main = await gh.branch("main");
  checks.push({ id: "WG-REF-MAIN", ok: env.GITHUB_REF === "refs/heads/main", detail: "the run is on main" });
  checks.push({ id: "WG-SHA-HEAD", ok: env.GITHUB_SHA === main.commit.sha, detail: "the run is on the current head of main" });
  if (gate.approvalMode === "independent-review") checks.push({ id: "WG-MAIN-PROTECTED", ok: main.protected, detail: "independent review also requires a protected main" });
  if (op === "attest") checks.push({ id: "WG-ATTEST-SANDBOX-ONLY", ok: gate.approvalMode === "sandbox-owner-confirmation",
    detail: "owner attestation exists only under the development sandbox exception (private repository); independently approved attestations are not implemented" });
  const allowed = gate.allowed && checks.every(c => c.ok);
  return { allowed, approvalMode: allowed ? gate.approvalMode : null, checks };
}

export async function main(argv: readonly string[], env: Env, deps: { gh?: GitHubApi; log?: (s: string) => void } = {}): Promise<number> {
  const op = argv[0] as WriteOp;
  if (!(op in CONFIRM)) throw new GuardUsageError("operation must be apply, reset or attest");
  const log = deps.log ?? console.log;
  const gh = deps.gh ?? (() => {
    if (!env.GITHUB_REPOSITORY || !env.GH_API_TOKEN) throw new GuardUsageError("GITHUB_REPOSITORY and GH_API_TOKEN are required");
    return githubApi(env.GITHUB_REPOSITORY, env.GH_API_TOKEN);
  })();
  const r = await writeGuard(op, env, gh);
  for (const c of r.checks) log(`${c.ok ? "ok  " : "FAIL"} ${c.id}: ${c.detail}`);
  log(r.allowed ? `write gate passed (${r.approvalMode ?? "read-only"}); credentials may now be issued to the next job`
    : "write gate refused: the job that would receive credentials does not run");
  return r.allowed ? 0 : 1;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2), process.env).then(code => process.exit(code),
    e => { console.error(`write-guard failed: ${e?.name ?? "Error"}: ${e?.message ?? e}`); process.exit(e instanceof GuardUsageError ? 2 : 1); });
}
