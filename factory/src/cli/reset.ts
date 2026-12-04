// Slice 1 owned-data reset entry point (reset.yml). Usage: node factory/src/cli/reset.ts <scenarioDir> <dry-run|execute>
// Inputs are parsed before anything is read or written (invalid usage: exit 2, nothing written).
//  dry-run: read-only; writes evidence/impact.json (no record ids), reset-dry-run.json and reset-dry-run.md.
//  execute: writes evidence/reset.json, reset.md and journal.jsonl.
// Exit code: 1 when the result is `fail` OR `incomplete` (refused approval or provenance, changed impact, a partial
// or unresolved deletion), so an unfinished reset is never green. The workflow uploads the evidence even when the job fails.
import { join } from "node:path";
import { writeFileSync, mkdirSync } from "node:fs";
import type { ReadOnlyDataverse } from "../dataverse/readonly.ts";
import type { GitHubApi } from "../github/api.ts";
import type { ZipExtract } from "../apply/provenance.ts";
import { OwnedDataDeleteClient, fetchWriteTransport } from "../dataverse/write.ts";
import { resetDryRun, runReset } from "../reset/reset.ts";
import { Journal } from "../apply/journal.ts";
import { writeReport } from "../evidence/report.ts";
import { assertNoBindingValues } from "../safety/output-guard.ts";
import { type Env, loadPackage, providedBindings, parseScenarioDir, parseResetArgs, dataverse, github, unzipEntry, context, exitCodeFor, stepSummary, runIfEntry } from "./common.ts";

export interface ResetDepsCli {
  dv?: ReadOnlyDataverse; gh?: GitHubApi; extract?: ZipExtract; out?: string; sleep?: (ms: number) => Promise<void>;
  deleter?: (allowed: Record<string, string[]>) => OwnedDataDeleteClient;
}

export async function main(argv: readonly string[], env: Env, deps: ResetDepsCli = {}): Promise<number> {
  const dir = parseScenarioDir(argv[0]);
  const args = parseResetArgs(argv, env);
  const { contract, scenario } = loadPackage(dir);
  const bindingValues = providedBindings(contract, env);
  const conn = deps.dv && (args.mode === "dry-run" || deps.deleter) ? null : dataverse(env);
  const dv = deps.dv ?? conn!.dv;
  const out = deps.out ?? "evidence";
  const secrets = { contract, bindingValues };
  if (args.mode === "dry-run") {
    const { artifact, report } = await resetDryRun({ scenario, contract, bindingValues, context: context(env) }, dv, args.environment);
    assertNoBindingValues(artifact, bindingValues);
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "impact.json"), JSON.stringify(artifact, null, 2) + "\n");
    writeReport(out, "reset-dry-run", report, secrets);
    console.log(`reset dry run: impact ${artifact.impactHash}`);
    stepSummary(env, `Reset dry run. Impact hash: \`${artifact.impactHash}\`. Review impact.json before executing.\n`);
    return exitCodeFor("reset-dry-run", (report as any).conclusion);
  }
  const journal = new Journal(join(out, "journal.jsonl"), bindingValues);
  const r = await runReset({ scenario, contract, bindingValues, context: context(env) }, args.request,
    { dv, gh: deps.gh ?? github(env), extract: deps.extract ?? unzipEntry, journal, ...(deps.sleep ? { sleep: deps.sleep } : {}),
      deleter: deps.deleter ?? (allowed => new OwnedDataDeleteClient(conn!.url, fetchWriteTransport, conn!.token, allowed)) });
  writeReport(out, "reset", r.report, secrets);
  const conclusion = (r.report as any).conclusion as string;
  console.log(`reset: ${conclusion}; deletes: ${r.deletes}`);
  stepSummary(env, `Reset conclusion: **${conclusion}**; delete requests: ${r.deletes}. See the evidence artifact.\n`);
  return exitCodeFor("reset", conclusion);
}

runIfEntry(import.meta.url, "reset", main);
