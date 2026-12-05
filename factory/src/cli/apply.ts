// Slice 1 apply entry point (apply.yml). Usage: node factory/src/cli/apply.ts <scenarioDir>
// Inputs are parsed before anything is read or written (invalid usage: exit 2, nothing written). Then the approval
// gate, provenance, fresh re-plan and allow-listed writes run in factory/src/apply/apply.ts.
// Writes evidence/apply.json, apply.md, journal.jsonl and, after a completed apply, validation.json and validation.md.
// Exit code: 1 when the apply concludes `fail` OR `incomplete` (blocked gate, refused provenance, partial apply), so a
// run that did not finish its change is never green. The workflow uploads the evidence even when the job fails.
import { join } from "node:path";
import type { ReadOnlyDataverse } from "../dataverse/readonly.ts";
import type { AzureReader } from "../azure/readonly.ts";
import type { GitHubApi } from "../github/api.ts";
import type { ZipExtract } from "../apply/provenance.ts";
import { SliceOneWriteClient, fetchWriteTransport } from "../dataverse/write.ts";
import { runApply } from "../apply/apply.ts";
import { Journal } from "../apply/journal.ts";
import { writeReport } from "../evidence/report.ts";
import { type Env, loadPackage, providedBindings, parseScenarioDir, parseApplyRequest, dataverse, azure, github, unzipEntry, context, exitCodeFor, stepSummary, runIfEntry } from "./common.ts";

export interface ApplyDeps {
  dv?: ReadOnlyDataverse; azure?: AzureReader | null; gh?: GitHubApi; extract?: ZipExtract; out?: string;
  writer?: (scenarioId: string, allowedQueueIds: string[]) => SliceOneWriteClient;
}

export async function main(argv: readonly string[], env: Env, deps: ApplyDeps = {}): Promise<number> {
  const dir = parseScenarioDir(argv[0]);
  const request = parseApplyRequest(env);
  const { contract, scenario, manifest, profile } = loadPackage(dir);
  const provided = providedBindings(contract, env);
  const conn = deps.dv && deps.writer ? null : dataverse(env);
  const dv = deps.dv ?? conn!.dv;
  const writer = deps.writer ?? ((id: string, q: string[]) => new SliceOneWriteClient(conn!.url, fetchWriteTransport, conn!.token, id, q));
  const out = deps.out ?? "evidence";
  const journal = new Journal(join(out, "journal.jsonl"), provided);
  const r = await runApply({ scenario, manifest, contract, profile, providedBindings: provided, fingerprintKey: env.DL_BINDING_FINGERPRINT_KEY, context: context(env), request },
    { dv, azure: deps.azure !== undefined ? deps.azure : azure(env), gh: deps.gh ?? github(env), extract: deps.extract ?? unzipEntry, journal, writer: q => writer(scenario.id, q) });
  const secrets = { contract, bindingValues: { ...provided } };
  writeReport(out, "apply", r.report, secrets);
  if (r.validation) writeReport(out, "validation", r.validation, secrets);
  const conclusion = (r.report as any).conclusion as string;
  console.log(`apply: ${conclusion}; writes: ${r.writes}`);
  stepSummary(env, `Apply conclusion: **${conclusion}** (approval mode: ${(r.report as any).approvalMode}). See the evidence artifact.\n`);
  return exitCodeFor("apply", conclusion);
}

runIfEntry(import.meta.url, "apply", main);
