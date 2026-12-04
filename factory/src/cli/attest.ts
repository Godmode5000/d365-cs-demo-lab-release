// Owner attestation entry point (attest.yml). Usage: node factory/src/cli/attest.ts <scenarioDir>
// Reads only (Dataverse GET, GitHub GET). On success writes evidence/attestation.json and attestation.md, which the
// workflow uploads as the artifact attestation-<validationId>-<runId>. On any refused check it writes NOTHING and
// exits 1, printing check ids only; invalid usage exits 2.
import { join } from "node:path";
import { writeFileSync, mkdirSync } from "node:fs";
import type { ReadOnlyDataverse } from "../dataverse/readonly.ts";
import type { GitHubApi } from "../github/api.ts";
import { runAttest, renderAttestationMarkdown } from "../attest/attest.ts";
import { assertNoBindingValues } from "../safety/output-guard.ts";
import { type Env, EXIT, loadPackage, providedBindings, parseScenarioDir, parseAttestRequest, dataverse, github, stepSummary, runIfEntry } from "./common.ts";

export interface AttestDeps { dv?: ReadOnlyDataverse; gh?: GitHubApi; out?: string; now?: () => Date }

export async function main(argv: readonly string[], env: Env, deps: AttestDeps = {}): Promise<number> {
  const dir = parseScenarioDir(argv[0]);
  const req = parseAttestRequest(env);
  const { contract, scenario, manifest } = loadPackage(dir);
  const bindingValues = providedBindings(contract, env);
  const r = await runAttest({ scenario, manifest, contract, bindingValues, fingerprintKey: env.DL_BINDING_FINGERPRINT_KEY, ...(deps.now ? { now: deps.now } : {}) }, req,
    { dv: deps.dv ?? dataverse(env).dv, gh: deps.gh ?? github(env) });
  for (const c of r.checks) console.log(`${c.ok ? "ok  " : "FAIL"} ${c.id}: ${c.detail}`);
  if (!r.attestation) {
    stepSummary(env, `Attestation refused: ${r.checks.filter(c => !c.ok).map(c => c.id).join(", ")}. Nothing was recorded.\n`);
    return EXIT.failed;
  }
  const md = renderAttestationMarkdown(r.attestation);
  assertNoBindingValues(md, bindingValues);
  const out = deps.out ?? "evidence"; mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "attestation.json"), JSON.stringify(r.attestation, null, 2) + "\n");
  writeFileSync(join(out, "attestation.md"), md);
  const a: any = r.attestation;
  console.log(`attestation: ${a.validationId} = ${a.result} (owner-attested); subject ${a.subject.kind}`);
  stepSummary(env, `Owner attestation recorded: **${a.validationId} = ${a.result}**.\n`);
  return EXIT.ok;
}

runIfEntry(import.meta.url, "attest", main);
