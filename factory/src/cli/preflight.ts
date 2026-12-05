// Read-only preflight / scenario validation entry point (preflight.yml, validate.yml).
// Usage: node factory/src/cli/preflight.ts <scenarioDir> [--validate]
// Inputs come only from the GitHub Environment (secrets) and read-only discovery. Writes evidence/ files only:
//   preflight: preflight.json, preflight.md, plan.json        validate: validation.json, validation.md, plan.json
// Exit code: 1 when the evidence concludes `fail`, 2 on invalid usage (nothing written), otherwise 0. The workflow
// uploads the evidence even when the job fails.
import { join } from "node:path";
import { writeFileSync, mkdirSync } from "node:fs";
import type { ReadOnlyDataverse } from "../dataverse/readonly.ts";
import type { AzureReader } from "../azure/readonly.ts";
import type { GitHubApi } from "../github/api.ts";
import type { ZipExtract } from "../apply/provenance.ts";
import { runPreflight } from "../preflight/run.ts";
import { writeReport } from "../evidence/report.ts";
import { assertNoBindingValues } from "../safety/output-guard.ts";
import { findAttestations } from "../attest/verify.ts";
import { type Env, loadPackage, providedBindings, parseScenarioDir, dataverse, azure, github, unzipEntry, context, exitCodeFor, stepSummary, runIfEntry } from "./common.ts";

export interface PreflightDeps { dv?: ReadOnlyDataverse; azure?: AzureReader | null; gh?: GitHubApi; extract?: ZipExtract; out?: string; now?: () => Date }

export async function main(argv: readonly string[], env: Env, deps: PreflightDeps = {}): Promise<number> {
  const dir = parseScenarioDir(argv[0]);
  const validate = argv.includes("--validate");
  const { contract, scenario, manifest, profile } = loadPackage(dir);
  const dv = deps.dv ?? dataverse(env).dv;
  // validate.yml: owner attestations are looked up read-only (GitHub GET). Without a token (local runs) manual
  // validations stay manual-evidence-required.
  const attestations = validate && env.GH_API_TOKEN
    ? await findAttestations(deps.gh ?? github(env), deps.extract ?? unzipEntry, { validationIds: scenario.validations.filter((v: any) => v.kind === "manual").map((v: any) => v.id),
      environment: env.TARGET_ENVIRONMENT ?? "unknown", now: deps.now?.() ?? new Date() })
    : undefined;
  const { report, plan, bindingValues } = await runPreflight({
    dv, azure: deps.azure !== undefined ? deps.azure : azure(env), scenario, manifest, contract, profile,
    providedBindings: providedBindings(contract, env), fingerprintKey: env.DL_BINDING_FINGERPRINT_KEY,
    mode: validate ? "validate" : "preflight", attestations, context: context(env), now: deps.now,
  });
  const out = deps.out ?? "evidence";
  writeReport(out, validate ? "validation" : "preflight", report, { contract, bindingValues });
  if (plan) { assertNoBindingValues(plan, bindingValues); mkdirSync(out, { recursive: true }); writeFileSync(join(out, "plan.json"), JSON.stringify(plan, null, 2) + "\n"); }
  const conclusion = (report as any).conclusion as string;
  // Console output: conclusion and counts only (never values).
  console.log(`${validate ? "validate" : "preflight"}: ${conclusion}; plan: ${plan ? (plan.executable ? "executable" : `blocked (${plan.blockers.length})`) : "not built"}`);
  stepSummary(env, `${validate ? "Validation" : "Preflight"} conclusion: **${conclusion}**. See the evidence artifact.\n`);
  return exitCodeFor(validate ? "validate" : "preflight", conclusion);
}

runIfEntry(import.meta.url, "preflight", main);
