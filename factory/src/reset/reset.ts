// Milestone 2 Slice 1 owned-data reset. Separate from apply, separate workflow, separate confirmation (RESET).
//  - dry run (read-only): owned demo data -> impact report + impactHash (record ids are hashed in, never written out).
//  - execute: gate -> source provenance -> dry-run artifact provenance -> recompute impact == approved hash -> delete
//    cases, contacts, accounts (owned, in the verified impact set only) -> verify none remain, configuration intact.
import { odata, type ReadOnlyDataverse } from "../dataverse/readonly.ts";
import type { OwnedDataDeleteClient } from "../dataverse/write.ts";
import type { GitHubApi } from "../github/api.ts";
import { approvalGate, type ApprovalMode } from "../apply/gate.ts";
import { verifySource, verifyArtifact, type ZipExtract } from "../apply/provenance.ts";
import { Journal } from "../apply/journal.ts";
import { contentHash } from "../hash/canonical.ts";
import { ownershipOf } from "../plan/marker.ts";
import { createReport, type ReportContext } from "../evidence/report.ts";
import type { Assertion } from "../evidence/model.ts";

export const RESET_WORKFLOW = { path: ".github/workflows/reset.yml", name: "Reset owned demo data" };
export const MAX_DRY_RUN_AGE_HOURS = 4;
export const MAX_THROTTLE_RETRIES = 3;
const ORDER: Record<string, { set: string; idField: string }> = {
  cases: { set: "incidents", idField: "incidentid" }, contacts: { set: "contacts", idField: "contactid" }, accounts: { set: "accounts", idField: "accountid" },
};

export interface Impact { items: { kind: string; key: string; count: number }[]; ids: Record<string, string[]>; impactHash: string }

/** Owned demo data of this scenario (read-only). Ids are internal; the hash binds the approval to the exact records. */
export async function computeImpact(dv: ReadOnlyDataverse, scenario: any, environment: string): Promise<Impact> {
  const d = scenario.data ?? {}, items: Impact["items"] = [], ids: Record<string, string[]> = { incidents: [], contacts: [], accounts: [] }, hashed: unknown[] = [];
  const filters: Record<string, (x: any) => string> = {
    cases: c => `title eq '${odata(c.title)}'`, contacts: c => `firstname eq '${odata(c.firstName)}' and lastname eq '${odata(c.lastName)}'`, accounts: a => `name eq '${odata(a.name)}'`,
  };
  for (const kind of scenario.reset.dataOrder as string[]) {
    const { set, idField } = ORDER[kind];
    for (const x of d[kind] ?? []) {
      const rows = (await dv.list(`${set}?$select=${idField},description&$filter=${filters[kind](x)}`))
        .filter((r: any) => { const o = ownershipOf(r.description, scenario.id); return o.owned && o.ownerKey === x.key; });
      items.push({ kind, key: x.key, count: rows.length });
      for (const r of rows) { ids[set].push(r[idField]); hashed.push({ set, key: x.key, id: String(r[idField]).toLowerCase() }); }
    }
  }
  return { items, ids, impactHash: contentHash({ scenarioId: scenario.id, scenarioVersion: scenario.version, environment, records: hashed }) };
}

export interface ResetRequest { environment: string; dryRunRunId: string; impactHash: string; confirm: string; ref: string; sha: string; initiator: string }
export interface ResetDeps { dv: ReadOnlyDataverse; gh: GitHubApi; extract: ZipExtract; deleter: (allowed: Record<string, string[]>) => OwnedDataDeleteClient; journal: Journal; sleep?: (ms: number) => Promise<void> }
export interface ResetInputs { scenario: any; contract: any; bindingValues: Record<string, string | undefined>; context: ReportContext; now?: () => Date }

const at = (now: () => Date) => now().toISOString().replace(/\.\d{3}Z$/, "Z");

/** Read-only dry run. Returns the impact artifact (no ids) and a preflight-scope report (it changes nothing). */
export async function resetDryRun(i: ResetInputs, dv: ReadOnlyDataverse, environment: string) {
  const now = i.now ?? (() => new Date());
  const impact = await computeImpact(dv, i.scenario, environment);
  const artifact = { schemaVersion: "1.0", mode: "dry-run", scenario: { id: i.scenario.id, version: i.scenario.version }, githubEnvironment: environment,
    impactHash: impact.impactHash, items: impact.items };
  const total = impact.items.reduce((n, x) => n + x.count, 0);
  const report = createReport({ step: "reset", scope: "preflight", scenario: artifact.scenario, impactHash: impact.impactHash, context: { ...i.context, finishedAt: at(now) },
    assertions: [{ id: "RS-DRY-01", description: "Impact computed read-only: owned demo data that a reset would delete (no deletion performed)", status: "pass",
      method: "automated", actual: { records: total, items: impact.items }, at: at(now) }],
    notes: ["Dry run only. Execution requires the RESET confirmation, this run id and this impact hash."] }, { contract: i.contract, bindingValues: i.bindingValues });
  return { artifact, report };
}

export async function runReset(i: ResetInputs, req: ResetRequest, d: ResetDeps) {
  const now = i.now ?? (() => new Date());
  const assertions: Assertion[] = [];
  const add = (a: Omit<Assertion, "at">) => assertions.push({ method: "automated", ...a, at: at(now) });
  let approvalMode: ApprovalMode = "sandbox-owner-confirmation", deleted = 0;
  const finish = (notes: string[]) => createReport({ step: "reset", scope: "reset", scenario: { id: i.scenario.id, version: i.scenario.version }, assertions, notes,
    approvalMode, impactHash: req.impactHash.startsWith("sha256:") ? req.impactHash : undefined, context: { ...i.context, finishedAt: at(now) } },
    { contract: i.contract, bindingValues: i.bindingValues });

  const gate = await approvalGate(d.gh, { environment: req.environment, initiator: req.initiator, confirm: req.confirm, expectedConfirm: "RESET" });
  gate.checks.forEach(c => add({ id: `RS-${c.id}`, description: c.detail, status: c.ok ? "pass" : "blocked" }));
  if (!gate.allowed) return { report: finish(["Approval gate not satisfied: zero deletes."]), deletes: 0 };
  approvalMode = gate.approvalMode!;
  (await verifySource(d.gh, { ref: req.ref, sha: req.sha, approvalMode })).forEach(c => add({ id: `RS-${c.id}`, description: c.detail, status: c.ok ? "pass" : "fail" }));
  const art = await verifyArtifact(d.gh, d.extract, { runId: req.dryRunRunId, expectedWorkflowPath: RESET_WORKFLOW.path, expectedWorkflowName: RESET_WORKFLOW.name,
    artifactName: `reset-impact-${req.dryRunRunId}`, entry: "impact.json", environment: req.environment, sha: req.sha, maxAgeHours: MAX_DRY_RUN_AGE_HOURS, now: now() });
  art.checks.forEach(c => add({ id: `RS-${c.id}`, description: c.detail, status: c.ok ? "pass" : "fail" }));
  const a = art.doc;
  add({ id: "RS-IMPACT-ARTIFACT", description: "Dry-run artifact is a dry run for this scenario and environment, with the approved impact hash",
    status: a && a.mode === "dry-run" && a.scenario?.id === i.scenario.id && a.scenario?.version === i.scenario.version && a.githubEnvironment === req.environment && a.impactHash === req.impactHash ? "pass" : "fail" });
  if (assertions.some(x => x.status !== "pass")) return { report: finish(["Provenance checks failed: zero deletes."]), deletes: 0 };

  const impact = await computeImpact(d.dv, i.scenario, req.environment);
  add({ id: "RS-IMPACT-FRESH", description: "Recomputed impact equals the approved impact hash", status: impact.impactHash === req.impactHash ? "pass" : "fail",
    actual: { items: impact.items } });
  if (impact.impactHash !== req.impactHash) return { report: finish(["Impact changed since the dry run: zero deletes."]), deletes: 0 };

  // Deletion with the safe-retry model. Only ids from the verified impact set are ever passed to the delete client
  // (which enforces the same allowlist). Per record:
  //  - 2xx or 404: done.
  //  - 429: bounded backoff and retry (MAX_THROTTLE_RETRIES).
  //  - thrown error / timeout / 5xx: re-read the exact record; absent -> reconciled (done); present -> retry the same
  //    delete ONCE; still unresolved -> stop as incomplete.
  //  - other 4xx: failed (stop).
  const del = d.deleter(impact.ids);
  const sleep = d.sleep ?? (ms => new Promise(res => setTimeout(res, ms)));
  const stillPresent = async (set: string, idField: string, id: string) => {
    const r = await d.dv.probe(`${set}(${id})?$select=${idField}`);
    if (r.status === 404) return false;
    if (r.status >= 200 && r.status < 300) return true;
    throw new Error("incomplete: record state unknown after delete");
  };
  const deleteOne = async (actionId: string, set: string, idField: string, id: string) => {
    let retried = false, throttles = 0;
    for (;;) {
      let r: any = null;
      try { r = await d.journal.step(actionId, "delete", () => del.delete(set, id)); deleted++; } catch { /* unknown outcome */ }
      if (r && ((r.status >= 200 && r.status < 300) || r.status === 404)) { d.journal.append(actionId, "delete", "done", `HTTP ${r.status}`); return; }
      if (r && r.status === 429) {
        if (++throttles > MAX_THROTTLE_RETRIES) { d.journal.append(actionId, "delete", "unknown", "throttled beyond the retry budget"); throw new Error("incomplete: throttled"); }
        d.journal.append(actionId, "delete", "skipped", "HTTP 429; backing off");
        await sleep(1000 * throttles); continue;
      }
      if (r && r.status >= 400 && r.status < 500) { d.journal.append(actionId, "delete", "failed", `HTTP ${r.status}`); throw new Error("delete failed"); }
      // Thrown error, timeout or 5xx: reconcile by reading the exact record before any retry.
      if (!(await stillPresent(set, idField, id))) { d.journal.append(actionId, "delete", "done", "reconciled: record already absent"); return; }
      if (retried) { d.journal.append(actionId, "delete", "unknown", "still present after one retry"); throw new Error("incomplete: delete unresolved"); }
      retried = true;
    }
  };
  let error: string | null = null;
  try {
    for (const kind of i.scenario.reset.dataOrder as string[]) {
      const { set, idField } = ORDER[kind];
      for (const [idx, id] of impact.ids[set].entries()) await deleteOne(`${kind}:${idx + 1}`, set, idField, id);
    }
  } catch (e) { error = (e as Error).message; }
  const incomplete = !!error && error.startsWith("incomplete");
  add({ id: "RS-DELETE-01", description: "Owned demo data deleted in dependency order (journalled; reconcile before retry)",
    status: error ? (incomplete ? "blocked" : "fail") : "pass", actual: { deleteRequests: deleted, error: error ? error.split(":")[0] : null } });

  const remaining = await computeImpact(d.dv, i.scenario, req.environment);
  const left = remaining.items.reduce((n, x) => n + x.count, 0);
  add({ id: "RS-VERIFY-01", description: "No owned demo data remains", status: left === 0 ? "pass" : incomplete ? "blocked" : "fail", actual: { remaining: left } });
  const r = i.scenario.resources;
  const configOk = (await d.dv.list(`businessunits?$select=name&$filter=name eq '${odata(r.businessUnit.name)}'`)).length === 1
    && (await Promise.all(r.queues.map((q: any) => d.dv.list(`queues?$select=name&$filter=name eq '${odata(q.name)}'`)))).every(x => x.length === 1);
  add({ id: "RS-CONFIG-01", description: "Configuration intact (business unit and scenario queues still present)", status: configOk ? "pass" : "fail" });
  return { report: finish([`Delete requests issued: ${deleted}.`]), deletes: deleted };
}
