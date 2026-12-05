// Shared wiring for the GitHub Actions entry points. Identifiers come only from step-scoped environment variables
// (GitHub Environment secrets). Nothing here prints values. Every function takes the environment explicitly (default
// process.env) so the entry points can be executed in tests with fakes; usage problems throw UsageError (exit 2)
// instead of exiting, so nothing is written before inputs are valid.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ReadOnlyDataverse, fetchTransport } from "../dataverse/readonly.ts";
import { azureReader, type HttpGet } from "../azure/readonly.ts";
import { githubApi } from "../github/api.ts";
import { loadContract, loadJson } from "../schema/scenario.ts";
import { validatePackage } from "../schema/package.ts";
import { REPO_ROOT } from "../schema/validator.ts";

export type Env = Readonly<Record<string, string | undefined>>;

const run = promisify(execFile);
export const az = async (args: string[]) => (await run("az", args, { shell: process.platform === "win32", maxBuffer: 10 * 1024 * 1024 })).stdout;
export const httpGet: HttpGet = async (url, headers) => {
  const r = await fetch(url, { method: "GET", headers });
  let json: any; try { json = await r.json(); } catch { json = undefined; }
  return { status: r.status, json };
};
export const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

/** A problem with the invocation itself (arguments, inputs, missing configuration). Exit code 2; nothing written. */
export class UsageError extends Error { override name = "UsageError"; }
export const fail = (msg: string): never => { throw new UsageError(msg); };

// ---- Outcome mapping (honest workflow results) ------------------------------------------------------------------
export const EXIT = { ok: 0, failed: 1, usage: 2 } as const;
export type CliKind = "preflight" | "validate" | "apply" | "reset" | "reset-dry-run";
/**
 * Exit code for an evidence conclusion. Preflight and validation fail the job on `fail` (an `incomplete` or
 * `...-with-manual-evidence` result is reported, not hidden, but is not a job failure). Apply and reset also fail the
 * job on `incomplete`: a partial or blocked change must never look like a successful run.
 */
export function exitCodeFor(kind: CliKind, conclusion: string): number {
  if (conclusion === "fail") return EXIT.failed;
  if (conclusion === "incomplete" && (kind === "apply" || kind === "reset" || kind === "reset-dry-run")) return EXIT.failed;
  return EXIT.ok;
}

// ---- Input parsing (no network, no files) -----------------------------------------------------------------------
const RUN_ID = /^[0-9]{1,20}$/, SHA256 = /^sha256:[0-9a-f]{64}$/;
export function parseScenarioDir(arg: string | undefined): string {
  const dir = arg ?? "scenarios/retail-delayed-order-chat";
  if (!/^scenarios\/[a-z][a-z0-9-]{1,62}$/.test(dir)) fail("Scenario must be scenarios/<kebab-case-id>");
  return dir;
}
const initiatorOf = (env: Env) => env.GITHUB_TRIGGERING_ACTOR ?? env.GITHUB_ACTOR ?? ""; // gate only; never recorded
const common = (env: Env) => ({
  environment: env.TARGET_ENVIRONMENT || fail("TARGET_ENVIRONMENT is not set"),
  confirm: env.CONFIRM ?? "", // passed through exactly; the approval gate compares it (no trimming, no case folding)
  ref: env.GITHUB_REF ?? "", sha: env.GITHUB_SHA ?? "", initiator: initiatorOf(env),
});
export function parseApplyRequest(env: Env) {
  const r = { ...common(env), planRunId: env.PLAN_RUN_ID ?? "", planHash: env.PLAN_HASH ?? "" };
  if (!RUN_ID.test(r.planRunId) || !SHA256.test(r.planHash)) fail("plan_run_id (digits) and plan_hash (sha256:<64 hex>) are required");
  return r;
}
export type ResetArgs =
  | { mode: "dry-run"; environment: string }
  | { mode: "execute"; environment: string; request: ReturnType<typeof common> & { dryRunRunId: string; impactHash: string } };
export function parseResetArgs(argv: readonly string[], env: Env): ResetArgs {
  const mode = argv[1];
  if (mode !== "dry-run" && mode !== "execute") fail("mode must be dry-run or execute");
  const environment = env.TARGET_ENVIRONMENT || fail("TARGET_ENVIRONMENT is not set");
  if (mode === "dry-run") return { mode: "dry-run", environment };
  const r = { ...common(env), dryRunRunId: env.DRY_RUN_RUN_ID ?? "", impactHash: env.IMPACT_HASH ?? "" };
  if (!RUN_ID.test(r.dryRunRunId) || !SHA256.test(r.impactHash)) fail("dry_run_run_id (digits) and impact_hash (sha256:<64 hex>) are required");
  return { mode: "execute", environment, request: r };
}
export function parseAttestRequest(env: Env) {
  return { ...common(env), validationId: env.VALIDATION_ID ?? "", result: env.RESULT ?? "", note: (env.NOTE ?? "").trim(), runId: env.GITHUB_RUN_ID ?? "" };
}

// ---- Package and clients ----------------------------------------------------------------------------------------
export function loadPackage(dir: string) {
  const contract = loadContract();
  if (validatePackage(dir, contract).length) fail("Scenario package invalid; run npm run validate:scenarios");
  const scenario: any = loadJson(join(dir, "scenario.json"));
  return { contract, scenario, manifest: loadJson(join(dir, "package.manifest.json")) as any, profile: loadJson(join(REPO_ROOT, "profiles", `${scenario.profile.id}.json`)) as any };
}

export function providedBindings(contract: any, env: Env = process.env) {
  return Object.fromEntries(contract.bindings.filter((b: any) => b.source !== "discovered").map((b: any) => [b.name, env[b.name] || undefined])) as Record<string, string | undefined>;
}

export function dataverse(env: Env = process.env) {
  const url = env.DATAVERSE_URL || fail("DATAVERSE_URL is not set");
  let token = "";
  const tokenFn = async () => token ||= (await az(["account", "get-access-token", "--resource", url, "--query", "accessToken", "-o", "tsv"])).trim();
  return { url, token: tokenFn, dv: new ReadOnlyDataverse(url, fetchTransport, tokenFn) };
}

export const azure = (env: Env = process.env) => (env.AZURE_SUBSCRIPTION_ID ? azureReader(az, httpGet) : null);
export const github = (env: Env = process.env) => githubApi(env.GITHUB_REPOSITORY || fail("GITHUB_REPOSITORY is not set"), env.GH_API_TOKEN || fail("GH_API_TOKEN is not set"));

/** Zip entry reader for artifacts (unzip -p). */
export async function unzipEntry(zip: Buffer, entry: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "dl-art-")), file = join(dir, "a.zip");
  try { writeFileSync(file, zip); return (await run("unzip", ["-p", file, entry], { maxBuffer: 10 * 1024 * 1024 })).stdout; }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

export function context(env: Env = process.env) {
  const t = nowIso();
  return { githubEnvironment: env.TARGET_ENVIRONMENT ?? "unknown", runId: env.GITHUB_RUN_ID ?? `local-${Date.now()}`,
    commit: (env.GITHUB_SHA ?? "0000000").slice(0, 40), startedAt: t, finishedAt: t };
}

export function stepSummary(env: Env, text: string) {
  if (env.GITHUB_STEP_SUMMARY) writeFileSync(env.GITHUB_STEP_SUMMARY, text, { flag: "a" });
}

/**
 * Runs `main` when this module is the process entry point (node <file>.ts ...). Maps UsageError to exit 2 and any
 * other error to exit 1, printing only the error name and message (never values).
 */
export function runIfEntry(moduleUrl: string, name: string, main: (argv: string[], env: Env) => Promise<number>) {
  if (!process.argv[1] || pathToFileURL(resolve(process.argv[1])).href !== moduleUrl) return;
  main(process.argv.slice(2), process.env).then(
    code => process.exit(code),
    e => { console.error(`${name} failed: ${e?.name ?? "Error"}: ${e?.message ?? e}`); process.exit(e instanceof UsageError ? EXIT.usage : EXIT.failed); });
}
