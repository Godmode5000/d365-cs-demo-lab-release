// Read-only preflight orchestrator (WP4). Every Dataverse access goes through ReadOnlyDataverse (GET only) and every
// Azure access through the allow-listed AzureReader. Produces a plan (WP3) and one strict run report (WP5).
// Nothing is created, updated or deleted. Binding values are used for lookups and fingerprinting only.
import { odata, DataverseReadError, type ReadOnlyDataverse } from "../dataverse/readonly.ts";
import type { AzureReader } from "../azure/readonly.ts";
import { buildPlan } from "../plan/plan.ts";
import { BindingKeyError, BindingValueError } from "../hash/fingerprint.ts";
import { createRunReport, type ReportContext, type ReportInput } from "../evidence/report.ts";
import type { Assertion, Status } from "../evidence/model.ts";
import { readSnapshot } from "./snapshot.ts";
import { packageHash } from "../hash/canonical.ts";
import { readSubjects, type Subjects } from "../attest/subject.ts";
import { judgeAttestation, type Attestations } from "../attest/verify.ts";

export interface PreflightInputs {
  dv: ReadOnlyDataverse; azure: AzureReader | null;
  scenario: any; manifest: Record<string, unknown>; contract: any; profile: any;
  /** GitHub-provided binding values (secrets/variables). Discovered bindings are added by preflight. */
  providedBindings: Readonly<Record<string, string | undefined>>;
  fingerprintKey: string | undefined;
  context: ReportContext;
  now?: () => Date;
  /** "preflight" (default): prerequisite validations, scope preflight. "validate": every scenario validation, scope scenario-validation. */
  mode?: "preflight" | "validate";
  /** validate mode only: owner attestations found by findAttestations (read-only GitHub lookup). Without it, manual
   *  validations stay manual-evidence-required. */
  attestations?: Attestations;
}

export async function runPreflight(i: PreflightInputs) {
  const now = () => (i.now ? i.now() : new Date()).toISOString().replace(/\.\d{3}Z$/, "Z");
  const parts: ReportInput[] = [];
  const step = async (name: string, fn: (add: (a: Omit<Assertion, "at">) => void, notes: string[]) => Promise<void>) => {
    const startedAt = now(), assertions: Assertion[] = [], notes: string[] = [];
    // Scenario validation labels how every decided assertion was established: automated, or owner-attested.
    await fn(a => assertions.push({ ...(i.mode === "validate" && (a.status === "pass" || a.status === "fail") && !a.method ? { method: "automated" as const } : {}), ...a, at: now() }), notes);
    parts.push({ step: i.mode === "validate" ? "validate" : "preflight", scope: i.mode === "validate" ? "scenario-validation" : "preflight", name, scenario: { id: i.scenario.id, version: i.scenario.version },
      assertions, notes, context: { ...i.context, startedAt, finishedAt: now() } });
  };
  const bindings: Record<string, string | undefined> = { ...i.providedBindings };

  // 1. Identity: caller is the factory application user; roles on the allow-list; never System Administrator.
  let callerUserId = "";
  await step("identity", async add => {
    const me = await i.dv.whoAmI();
    callerUserId = me.UserId;
    add({ id: "PF-ID-01", description: "OIDC token accepted by Dataverse (WhoAmI)", status: me.UserId ? "pass" : "fail" });
    const u = await i.dv.get(`systemusers(${me.UserId})?$select=applicationid&$expand=systemuserroles_association($select=name)`);
    const bound = !!u.applicationid && u.applicationid.toLowerCase() === (bindings.AZURE_CLIENT_ID ?? "").toLowerCase();
    add({ id: "PF-ID-02", description: "Caller is the application user of the factory app registration", status: bound ? "pass" : "fail",
      expected: "matches AZURE_CLIENT_ID", actual: bound ? "matches AZURE_CLIENT_ID" : "differs" });
    const roles: string[] = (u.systemuserroles_association ?? []).map((r: any) => r.name).sort();
    const forbidden = roles.filter(r => i.profile.identity.forbiddenRoles.includes(r));
    const unknown = roles.filter(r => !i.profile.identity.allowedRoles.includes(r));
    add({ id: "PF-ID-03", description: "Roles are on the profile allow-list and include no forbidden role", status: forbidden.length || unknown.length ? "fail" : "pass",
      expected: { forbidden: [], notAllowListed: [] }, actual: { forbidden, notAllowListed: unknown } });
  });

  // 2. Profile capabilities (probe only; no record is created).
  const capabilities: Record<string, boolean> = {};
  await step("profile", async add => {
    const present: Record<string, boolean> = {};
    for (const t of i.profile.requires.tables) {
      const r = await i.dv.probe(`${t.entitySet}?$top=1&$select=createdon`);
      present[t.logicalName] = r.status === 200 || r.status === 403; // 403 = exists but not readable; never "absent"
      add({ id: `PF-PROFILE-T-${t.logicalName.toUpperCase().replace(/_/g, "-")}`.slice(0, 41), description: `Table ${t.logicalName} present`, status: present[t.logicalName] ? "pass" : "fail",
        expected: "present", actual: present[t.logicalName] ? "present" : `absent (${r.status})` });
    }
    const sols: Record<string, boolean> = {};
    for (const s of i.profile.requires.solutions) {
      sols[s.uniqueName] = (await i.dv.list(`solutions?$select=uniquename&$filter=uniquename eq '${odata(s.uniqueName)}'`)).length === 1;
      add({ id: `PF-PROFILE-S-${s.uniqueName.toUpperCase().replace(/_/g, "-")}`.slice(0, 41), description: `Solution ${s.uniqueName} installed`, status: sols[s.uniqueName] ? "pass" : "fail" });
    }
    capabilities["unified-routing"] = !!present.msdyn_liveworkstream && sols.UnifiedRouting !== false;
    capabilities["omnichannel-chat"] = sols.OmnichannelChat !== false && !!present.msdyn_ocliveworkitem;
    capabilities["copilot-studio"] = !!present.bot && !!present.botcomponent;
    capabilities["azure-functions"] = !!i.azure;
  });

  // 3. Bound principals (internal resolution; only booleans leave this function).
  const boundUsers: Record<string, string | null> = {};
  const principalBindings = [...new Set<string>([...(i.scenario.resources.team.members ?? []), ...i.scenario.resources.queues.flatMap((q: any) => q.members ?? [])].map((m: any) => m.binding))];
  for (const b of principalBindings) {
    const v = bindings[b];
    boundUsers[b] = v ? ((await i.dv.list(`systemusers?$select=systemuserid&$filter=domainname eq '${odata(v)}' and isdisabled eq false`))[0]?.systemuserid ?? null) : null;
  }

  // 4. Observed snapshot (read-only), discovered bindings, prerequisite validations.
  const snap = await readSnapshot(i.dv, i.azure, {
    scenario: i.scenario, callerUserId, boundUsers, resourceGroup: bindings.MOCK_API_RESOURCE_GROUP, apiAppId: bindings.MOCK_API_APP_ID,
  }, capabilities);
  Object.assign(bindings, snap.discovered);

  // Attestation subjects (validate mode with attestations only; read-only). A missing key leaves subjects unavailable.
  let subjects: Subjects | null = null;
  if (i.mode === "validate" && i.attestations) {
    try { subjects = await readSubjects(i.dv, { scenario: i.scenario, githubEnvironment: i.context.githubEnvironment, connectionId: bindings.CONNECTION_ID, fingerprintKey: i.fingerprintKey }); }
    catch (e) { if (!(e instanceof BindingKeyError)) throw e; }
  }

  await step("bindings", async (add, notes) => {
    for (const b of principalBindings) add({ id: `PF-BIND-PRINCIPAL-${principalBindings.indexOf(b) + 1}`, description: `Bound principal ${b} resolves to one enabled user`,
      status: boundUsers[b] ? "pass" : bindings[b] ? "fail" : "blocked" });
    const required = i.scenario.bindings.map((x: any) => x.name);
    const missing = required.filter((n: string) => !bindings[n]);
    const manual = i.contract.bindings.filter((x: any) => x.source === "manual-then-secret").map((x: any) => x.name);
    add({ id: "PF-BIND-01", description: "Every scenario binding is provided or discovered", status: missing.length === 0 ? "pass" : missing.every((n: string) => manual.includes(n)) ? "manual-evidence-required" : "blocked",
      expected: { missing: [] }, actual: { missing } });
    const provisional = i.contract.bindings.filter((x: any) => x.provisional && required.includes(x.name)).map((x: any) => x.name);
    if (provisional.length) notes.push(`Provisional bindings (pending M0-B): ${provisional.join(", ")}.`);
  });

  await step("prerequisites", async add => {
    const byTarget = (key: string) => {
      const res = i.scenario.resources, kindName: Record<string, [string, string]> = {};
      if (res.workstream) kindName[res.workstream.key] = ["workstream", res.workstream.name];
      if (res.connector) kindName[res.connector.key] = ["connector", res.connector.displayName];
      if (res.agent) kindName[res.agent.key] = ["agent", res.agent.displayName];
      for (const c of i.scenario.data?.cases ?? []) kindName[c.key] = ["case", c.title];
      const kn = kindName[key];
      return kn ? snap.snapshot.resources.filter(r => r.kind === kn[0] && r.name.normalize("NFC").toLowerCase() === kn[1].normalize("NFC").toLowerCase()) : null;
    };
    const prereqValidations = new Set<string>(i.scenario.manualPrerequisites.flatMap((p: any) => p.validations));
    for (const v of i.scenario.validations.filter((x: any) => i.mode === "validate" || prereqValidations.has(x.id))) {
      if (v.kind === "manual") {
        if (i.mode === "validate" && i.attestations) {
          const j = judgeAttestation(v.id, i.attestations.get(v.id), { scenario: i.scenario, packageHash: packageHash(i.manifest), environment: i.context.githubEnvironment, subjects });
          add({ id: v.id, description: v.description, status: j.status, ...(j.method ? { method: j.method } : {}), actual: j.actual });
        } else add({ id: v.id, description: v.description, status: "manual-evidence-required" });
        continue;
      }
      const matches = byTarget(v.target);
      if (!matches) { add({ id: v.id, description: v.description, status: "not-run", actual: "target is not a manual prerequisite" }); continue; }
      const facts: Record<string, unknown> = matches.length === 1 ? { ...matches[0].fields, ...(matches[0].facts ?? {}), count: 1 } : { count: matches.length };
      const expect = v.expect ?? {};
      const diff = Object.keys(expect).filter(k => JSON.stringify(facts[k]) !== JSON.stringify(expect[k]));
      add({ id: v.id, description: v.description, status: (diff.length ? "fail" : "pass") as Status, expected: expect,
        actual: Object.fromEntries(Object.keys(expect).map(k => [k, facts[k] ?? null])) });
    }
  });

  // 5. Plan (fails closed without the fingerprint key or binding values -> reported as blocked, no plan attached).
  let plan: any;
  let planProblem: Omit<Assertion, "at"> | null = null;
  try {
    plan = buildPlan({ scenario: i.scenario, manifest: i.manifest, contract: i.contract, bindingValues: bindings, fingerprintKey: i.fingerprintKey,
      observed: snap.snapshot, githubEnvironment: i.context.githubEnvironment, now: i.now?.() });
  } catch (e) {
    if (e instanceof BindingKeyError) planProblem = { id: "PF-KEY-01", description: "Binding fingerprint key configured", status: "blocked", actual: e.message };
    else if (e instanceof BindingValueError) planProblem = { id: "PF-BIND-02", description: "Plan inputs complete", status: "blocked", actual: { missing: e.missing } };
    else throw e;
  }

  // 6. Supporting read-only evidence (not the proof; the proof is the GET-only client): owned records unchanged.
  await step("read-only-check", async add => {
    if (planProblem) add(planProblem);
    let changed = 0, checked = 0;
    for (const [key, recIds] of snap.ids) for (const id of recIds) {
      const before = snap.modifiedOn.get(id); if (!before) continue;
      const set = setForKey(i.scenario, key); if (!set) continue;
      try { const r = await i.dv.get(`${set}(${id})?$select=modifiedon`); checked++; if (r.modifiedon !== before) changed++; }
      catch (e) { if (!(e instanceof DataverseReadError)) throw e; }
    }
    add({ id: "PF-RO-01", description: "Supporting evidence: matched records have the same modifiedon after preflight", status: changed ? "fail" : "pass",
      expected: { changed: 0 }, actual: { checked, changed } });
  });

  const report = createRunReport(i.mode === "validate" ? "validate" : "preflight", i.mode === "validate" ? "scenario-validation" : "preflight", parts,
    { contract: i.contract, bindingValues: bindings }, plan);
  return { report, plan: plan ?? null, bindingValues: bindings, ids: snap.ids as ReadonlyMap<string, string[]> }; // ids: internal lookups only, never written
}

function setForKey(scenario: any, key: string): string | null {
  const r = scenario.resources, d = scenario.data ?? {};
  if (r.businessUnit.key === key) return "businessunits";
  if (r.team.key === key) return "teams";
  if (r.queues.some((q: any) => q.key === key)) return "queues";
  if (r.workstream?.key === key) return "msdyn_liveworkstreams";
  if (r.connector?.key === key) return "connectors";
  if (r.agent?.key === key) return "bots";
  if ((d.accounts ?? []).some((x: any) => x.key === key)) return "accounts";
  if ((d.contacts ?? []).some((x: any) => x.key === key)) return "contacts";
  if ((d.cases ?? []).some((x: any) => x.key === key)) return "incidents";
  return null;
}
