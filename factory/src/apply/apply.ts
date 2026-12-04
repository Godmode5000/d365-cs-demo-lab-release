// Milestone 2 Slice 1 apply: factory-owned demo data only (account, contact, case + AddToQueue into the records queue).
// Order: approval gate -> source provenance -> plan artifact provenance -> plan content -> fresh read-only re-plan
// (verifyPlan) -> slice scope -> journalled writes with preconditions -> read-back + re-plan (convergence) + V-CS-01.
// Any check before the writes failing means ZERO writes.
import { odata, type ReadOnlyDataverse } from "../dataverse/readonly.ts";
import type { SliceOneWriteClient } from "../dataverse/write.ts";
import type { GitHubApi } from "../github/api.ts";
import type { AzureReader } from "../azure/readonly.ts";
import { approvalGate, type ApprovalMode } from "./gate.ts";
import { verifySource, verifyArtifact, verifyPlanContent, type ZipExtract, type ProvenanceCheck } from "./provenance.ts";
import { Journal } from "./journal.ts";
import { runPreflight, type PreflightInputs } from "../preflight/run.ts";
import { verifyPlan } from "../plan/plan.ts";
import { packageHash } from "../hash/canonical.ts";
import { markerV2, ownershipOf } from "../plan/marker.ts";
import { createReport, type ReportContext } from "../evidence/report.ts";
import type { Assertion } from "../evidence/model.ts";

export const SLICE1_KINDS = new Set(["account", "contact", "case"]);
export const PLAN_WORKFLOW = { path: ".github/workflows/preflight.yml", name: "Preflight (read-only)" };
export const MAX_PLAN_AGE_HOURS = 4;

export interface ApplyRequest { environment: string; planRunId: string; planHash: string; confirm: string; ref: string; sha: string; initiator: string }
export interface ApplyDeps {
  dv: ReadOnlyDataverse; azure: AzureReader | null; gh: GitHubApi; extract: ZipExtract;
  /** Creates the allow-listed writer once the records queue is known (called only after every pre-write check passed). */
  writer: (allowedRecordsQueueIds: string[]) => SliceOneWriteClient;
  journal: Journal;
  sleep?: (ms: number) => Promise<void>;
}
export type ApplyInputs = Omit<PreflightInputs, "dv" | "azure" | "mode" | "context"> & { context: ReportContext; request: ApplyRequest; now?: () => Date };

const at = (now: () => Date) => now().toISOString().replace(/\.\d{3}Z$/, "Z");

export async function runApply(i: ApplyInputs, d: ApplyDeps) {
  const now = i.now ?? (() => new Date());
  const assertions: Assertion[] = [];
  const add = (a: Omit<Assertion, "at">) => assertions.push({ method: "automated", ...a, at: at(now) });
  const fromChecks = (prefix: string, checks: ProvenanceCheck[], failStatus: "fail" | "blocked" = "fail") =>
    checks.forEach(c => add({ id: `${prefix}-${c.id}`.slice(0, 41), description: c.detail, status: c.ok ? "pass" : failStatus }));
  const secrets = { contract: i.contract, bindingValues: { ...i.providedBindings } as Record<string, string | undefined> };
  let approvalMode: ApprovalMode = "sandbox-owner-confirmation";
  let planProvenance: Record<string, unknown> | undefined;
  let approved: any = null;
  const finish = (notes: string[] = []) => createReport({
    step: "apply", scope: "apply", scenario: { id: i.scenario.id, version: i.scenario.version }, assertions, notes, context: { ...i.context, finishedAt: at(now) },
    approvalMode, ...(planProvenance ? { planProvenance } : {}), ...(approved?.planHash ? { packageHash: approved.packageHash } : {}),
  }, secrets);

  // 1. Approval gate (first; zero writes if it fails).
  const gate = await approvalGate(d.gh, { environment: i.request.environment, initiator: i.request.initiator, confirm: i.request.confirm, expectedConfirm: "APPLY" });
  gate.checks.forEach(c => add({ id: `AP-${c.id}`, description: c.detail, status: c.ok ? "pass" : "blocked" }));
  if (!gate.allowed) return { report: finish(["Approval gate not satisfied: zero writes."]), writes: 0, journal: d.journal.entries };
  approvalMode = gate.approvalMode!;

  // 2. Source provenance.
  const src = await verifySource(d.gh, { ref: i.request.ref, sha: i.request.sha, approvalMode });
  fromChecks("AP", src);
  // 3. Plan artifact provenance.
  const art = await verifyArtifact(d.gh, d.extract, { runId: i.request.planRunId, expectedWorkflowPath: PLAN_WORKFLOW.path, expectedWorkflowName: PLAN_WORKFLOW.name,
    artifactName: `preflight-${i.request.planRunId}`, entry: "plan.json", environment: i.request.environment, sha: i.request.sha, maxAgeHours: MAX_PLAN_AGE_HOURS, now: now() });
  fromChecks("AP", art.checks);
  planProvenance = art.summary;
  approved = art.doc;
  // 4. Plan content.
  fromChecks("AP", verifyPlanContent(approved, { scenarioId: i.scenario.id, scenarioVersion: i.scenario.version, environment: i.request.environment,
    packageHash: packageHash(i.manifest), planHash: i.request.planHash }));
  if (assertions.some(a => a.status !== "pass")) return { report: finish(["Provenance or plan checks failed: zero writes."]), writes: 0, journal: d.journal.entries };

  // 5. Fresh read-only re-plan; must verify as fresh against the approved plan.
  const fresh = await runPreflight({ ...i, dv: d.dv, azure: d.azure, mode: "preflight" });
  Object.assign(secrets.bindingValues, fresh.bindingValues);
  const v = fresh.plan ? verifyPlan(approved, fresh.plan) : { fresh: false, tampered: false, changed: ["plan could not be rebuilt"] };
  add({ id: "AP-FRESH-01", description: "Fresh read-only re-plan verifies against the approved plan (fingerprint, keyId, observed state, actions)",
    status: v.fresh ? "pass" : "fail", expected: { fresh: true }, actual: { fresh: v.fresh, changed: v.changed } });
  // 6. Slice 1 scope: only data creates.
  const writes = (fresh.plan?.actions ?? []).filter((a: any) => a.decision === "create" || a.decision === "update-owned");
  // Slice 1: creates of account/contact/case, plus update-owned of a case whose ONLY difference is queue placement
  // (repaired by AddToQueue after a partial failure; no PATCH exists in Slice 1).
  const inSlice = (a: any) => SLICE1_KINDS.has(a.kind) && (a.decision === "create"
    || (a.decision === "update-owned" && a.kind === "case" && (a.diff ?? []).length > 0 && a.diff.every((x: any) => x.field === "queue" && x.observed === null)));
  const outOfSlice = writes.filter((a: any) => !inSlice(a)).map((a: any) => `${a.kind}:${a.resourceKey}:${a.decision}`);
  add({ id: "AP-SLICE-01", description: "Plan contains only Slice 1 actions (create account, contact, case; queue placement of an owned case)", status: outOfSlice.length ? "fail" : "pass",
    expected: { outOfSlice: [] }, actual: { outOfSlice } });
  if (assertions.some(a => a.status !== "pass")) return { report: finish(["Fresh plan or slice check failed: zero writes."]), writes: 0, journal: d.journal.entries };

  // 7. Writes (journalled, preconditions, reconcile on unknown outcome).
  const s = i.scenario, data = s.data ?? {};
  const recordsQueueKey = (data.cases ?? [])[0]?.queue;
  const recordsQueueIds = recordsQueueKey ? (fresh.ids.get(recordsQueueKey) ?? []) : [];
  const w = d.writer(recordsQueueIds);
  let count = 0;
  const idOf = async (set: string, idField: string, filter: string, key: string): Promise<string | null> => {
    const rows = (await d.dv.list(`${set}?$select=${idField},description&$filter=${filter}`)).filter((r: any) => ownershipOf(r.description, s.id).ownerKey === key);
    if (rows.length > 1) throw new Error(`precondition: more than one owned ${set} record for ${key}`);
    return rows[0]?.[idField] ?? null;
  };
  const conflict = async (set: string, filter: string) => (await d.dv.list(`${set}?$select=description&$filter=${filter}`)).some((r: any) => !ownershipOf(r.description, s.id).owned);
  const createOwned = async (kind: string, key: string, set: string, idField: string, filter: string, body: Record<string, unknown>): Promise<string> => {
    const actionId = `${kind}:${key}`;
    const existing = await idOf(set, idField, filter, key);                     // precondition re-read
    if (existing) { d.journal.append(actionId, "create", "already-present"); return existing; }
    if (await conflict(set, filter)) { d.journal.append(actionId, "create", "failed", "unowned record with the same name appeared"); throw new Error(`conflict: ${actionId}`); }
    for (let attempt = 1; attempt <= 2; attempt++) {
      let r: any = null;
      try { r = await d.journal.step(actionId, "create", () => w.create(set, key, body)); count++; }
      catch { /* unknown outcome: reconcile below */ }
      if (r && r.status >= 200 && r.status < 300 && r.json?.[idField]) { d.journal.append(actionId, "create", "done", `HTTP ${r.status}`); return r.json[idField]; }
      if (r && r.status === 429) await (d.sleep ?? (ms => new Promise(res => setTimeout(res, ms))))(1000 * attempt);
      else if (r && r.status >= 400 && r.status < 500) { d.journal.append(actionId, "create", "failed", `HTTP ${r.status}`); throw new Error(`create failed: ${actionId} (${r.status})`); }
      const reconciled = await idOf(set, idField, filter, key);                 // reconcile by read before any retry
      if (reconciled) { d.journal.append(actionId, "create", "done", "reconciled after unknown outcome"); return reconciled; }
    }
    d.journal.append(actionId, "create", "unknown", "still absent after one retry");
    throw new Error(`incomplete: ${actionId}`);
  };
  let writeError: string | null = null;
  try {
    const accountIds = new Map<string, string>(), contactIds = new Map<string, string>();
    for (const a of data.accounts ?? []) accountIds.set(a.key, await createOwned("account", a.key, "accounts", "accountid", `name eq '${odata(a.name)}'`,
      { name: a.name, description: markerV2(s.id, a.key) }));
    for (const c of data.contacts ?? []) contactIds.set(c.key, await createOwned("contact", c.key, "contacts", "contactid", `firstname eq '${odata(c.firstName)}' and lastname eq '${odata(c.lastName)}'`, {
      firstname: c.firstName, lastname: c.lastName, ...(c.email ? { emailaddress1: c.email } : {}), description: markerV2(s.id, c.key),
      ...(c.account && accountIds.get(c.account) ? { "parentcustomerid_account@odata.bind": `/accounts(${accountIds.get(c.account)})` } : {}) }));
    for (const c of data.cases ?? []) {
      const caseId = await createOwned("case", c.key, "incidents", "incidentid", `title eq '${odata(c.title)}'`, {
        title: c.title, description: `${c.description ?? ""} ${markerV2(s.id, c.key)}`.trim(),
        "customerid_contact@odata.bind": `/contacts(${contactIds.get(c.customer)})` });
      if (c.queue) {
        if (recordsQueueIds.length !== 1) throw new Error("precondition: records queue not found exactly once");
        const active = await d.dv.list(`queueitems?$select=_queueid_value&$filter=_objectid_value eq ${caseId} and statecode eq 0`);
        if (active.some((q: any) => q._queueid_value === recordsQueueIds[0])) d.journal.append(`case:${c.key}`, "add-to-queue", "already-present");
        else if (active.length) { d.journal.append(`case:${c.key}`, "add-to-queue", "failed", "case is active in another queue"); throw new Error("precondition: case queued elsewhere"); }
        else {
          const queued = async () => (await d.dv.list(`queueitems?$select=_queueid_value&$filter=_objectid_value eq ${caseId} and statecode eq 0`))
            .some((q: any) => q._queueid_value === recordsQueueIds[0]);
          let ok = false;
          for (let attempt = 1; attempt <= 2 && !ok; attempt++) {
            let r: any = null;
            try { r = await d.journal.step(`case:${c.key}`, "add-to-queue", () => w.addToQueue(recordsQueueIds[0], caseId)); count++; } catch { /* unknown outcome */ }
            if (r && r.status < 300) { d.journal.append(`case:${c.key}`, "add-to-queue", "done", `HTTP ${r.status}`); ok = true; break; }
            if (r && r.status >= 400 && r.status < 500 && r.status !== 429) { d.journal.append(`case:${c.key}`, "add-to-queue", "failed", `HTTP ${r.status}`); throw new Error("add-to-queue failed"); }
            if (await queued()) { d.journal.append(`case:${c.key}`, "add-to-queue", "done", "reconciled after unknown outcome"); ok = true; }
          }
          if (!ok) { d.journal.append(`case:${c.key}`, "add-to-queue", "unknown", "still not queued after one retry"); throw new Error("incomplete: add-to-queue"); }
        }
      }
    }
  } catch (e) { writeError = (e as Error).message.split(":")[0]; }
  add({ id: "AP-WRITE-01", description: "Slice 1 writes completed (journalled, preconditions held)", status: writeError ? (writeError === "incomplete" ? "blocked" : "fail") : "pass",
    actual: { writes: count, error: writeError } });

  // 8. Read-back: re-plan must converge (data reuse-owned, plan executable) and V-CS-01 must hold.
  const after = await runPreflight({ ...i, dv: d.dv, azure: d.azure, mode: "validate" });
  const dataActions = (after.plan?.actions ?? []).filter((a: any) => SLICE1_KINDS.has(a.kind));
  const converged = !!after.plan?.executable && dataActions.every((a: any) => a.decision === "reuse-owned");
  add({ id: "AP-CONVERGE-01", description: "Post-apply re-plan converged: every Slice 1 resource is reuse-owned and the plan is executable", status: converged ? "pass" : "fail",
    actual: { executable: after.plan?.executable ?? null, decisions: dataActions.map((a: any) => `${a.kind}:${a.decision}`) } });
  const vcs = (after.report as any).assertions.find((a: any) => a.id === "V-CS-01");
  add({ id: "AP-V-CS-01", description: "V-CS-01: the case exists once in the records queue with exactly one active queue item", status: vcs?.status === "pass" ? "pass" : "fail",
    expected: vcs?.expected ?? null, actual: vcs?.actual ?? null });
  return { report: finish([`Journal entries: ${d.journal.entries.length}; writes issued: ${count}.`]), writes: count, journal: d.journal.entries, validation: after.report };
}
