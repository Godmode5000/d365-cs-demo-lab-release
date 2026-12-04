// Read-only planner (WP3). Pure: no network, no environment, no logging. Produces a plan document (plan.schema.json)
// whose planHash binds an approval to exactly these inputs; any input change yields a different planHash.
import { canonicalJson, contentHash, packageHash } from "../hash/canonical.ts";
import { fingerprintBindings, parseFingerprintKey } from "../hash/fingerprint.ts";
import { assertNoBindingValues } from "../safety/output-guard.ts";
import { assertResolvedBindingsSafe } from "../safety/binding-values.ts";
import { desiredResources, kindsIn, severityOf, type DesiredResource, type ResourceKind, type Severity } from "./desired.ts";
import { KNOWN_M0_MARKERS, type LegacyOwnership } from "./legacy.ts";

/** Read-only snapshot produced by preflight (WP4). Business fields, ownership marker key and membership booleans only. */
export interface ObservedSnapshot {
  schemaVersion: "1.0";
  capabilities: Record<string, boolean>;
  resources: ObservedResource[];
}
export interface ObservedResource {
  kind: ResourceKind; name: string;
  /** true when the record carries a factory ownership marker. */
  owned: boolean;
  /** Key recorded in the ownership marker (owned records only): a scenario key, or a known M0 legacy marker. */
  ownerKey?: string;
  /** Business fields; membership as { boundMembers: { <BINDING_NAME>: boolean } } resolved by preflight. */
  fields: Record<string, unknown>;
  /** Read-only facts used by validations (state, ownership class, auth details). Business/derived values only. */
  facts?: Record<string, unknown>;
}

export type Decision = "create" | "reuse-owned" | "update-owned" | "conflict" | "manual-present" | "manual-drift" | "manual-missing" | "unsupported";
export interface DiffEntry { field: string; severity: Severity; desired: unknown; observed: unknown }
export interface PlanAction { resourceKey: string; kind: ResourceKind; decision: Decision; reason: string; diff?: DiffEntry[] }

export interface PlanInputs {
  scenario: any; manifest: Record<string, unknown>; contract: any;
  bindingValues: Readonly<Record<string, string | undefined>>;
  fingerprintKey: string | undefined;           // hex secret DL_BINDING_FINGERPRINT_KEY
  observed: ObservedSnapshot;
  githubEnvironment: string;
  now?: Date;
}

export const BLOCKING: readonly Decision[] = ["conflict", "manual-drift", "manual-missing", "unsupported"];

/** Dataverse-like name matching: NFC-normalised, case-insensitive. Display case is preserved everywhere else. */
export const nameKey = (s: string) => s.normalize("NFC").toLowerCase();

function diffFields(kind: ResourceKind, desired: Record<string, unknown>, observed: Record<string, unknown>): DiffEntry[] {
  return Object.keys(desired).sort()
    .filter(f => canonicalJson(desired[f] ?? null) !== canonicalJson(observed[f] ?? null))
    .map(field => ({ field, severity: severityOf(kind, field), desired: desired[field] ?? null, observed: observed[field] ?? null }));
}

/** Decision rules (AC-11), with legacy adoption and drift severity (owner corrections 1, 2, 4). */
export function decide(d: DesiredResource, observed: ObservedSnapshot, legacy: readonly LegacyOwnership[] = []): PlanAction {
  const base = { resourceKey: d.key, kind: d.kind };
  if (d.requires && observed.capabilities[d.requires] === false)
    return { ...base, decision: "unsupported", reason: `target environment lacks capability '${d.requires}'` };
  const matches = observed.resources.filter(o => o.kind === d.kind && nameKey(o.name) === nameKey(d.name));
  if (matches.length > 1) return { ...base, decision: "conflict", reason: `${matches.length} ${d.kind} records match the name (case-insensitive); binding by name is ambiguous` };
  const o = matches[0];

  if (d.provisioning === "manual") {
    if (!o) return { ...base, decision: "manual-missing", reason: `manual prerequisite: no ${d.kind} with the scenario name` };
    const diff = diffFields(d.kind, d.fields, o.fields);
    const required = diff.filter(x => x.severity === "required");
    if (required.length) return { ...base, decision: "manual-drift", diff,
      reason: `admin-provisioned ${d.kind} has required drift in ${required.map(x => x.field).join(", ")}; the factory cannot change it: fix it in the portal, then re-plan` };
    return diff.length
      ? { ...base, decision: "manual-present", diff, reason: `admin-provisioned ${d.kind} found; advisory drift in ${diff.map(x => x.field).join(", ")}` }
      : { ...base, decision: "manual-present", reason: `admin-provisioned ${d.kind} found and matches the scenario` };
  }

  if (!o) return { ...base, decision: "create", reason: `no ${d.kind} with this name exists` };
  if (!o.owned) return { ...base, decision: "conflict", reason: `a ${d.kind} with this name exists without a factory ownership marker; it is never taken over` };
  let via = "";
  if (o.ownerKey !== d.key) {
    // One-time M0 adoption: the scenario's explicit map, a known M0 marker, same kind, exact name. Never by name alone.
    const e = legacy.find(x => x.key === d.key);
    const adopt = !!e && e.kind === d.kind && KNOWN_M0_MARKERS[e.marker] === d.kind && o.ownerKey === e.marker
      && e.name.normalize("NFC") === o.name.normalize("NFC") && e.name.normalize("NFC") === d.name.normalize("NFC");
    if (!adopt) return { ...base, decision: "conflict", reason: "owned by the factory under a different key, and no matching m0-legacy mapping applies" };
    via = `via m0-legacy marker '${e!.marker}' (migrate on apply), `;
  }
  const diff = diffFields(d.kind, d.fields, o.fields);
  return diff.length
    ? { ...base, decision: "update-owned", diff, reason: `factory-owned ${via}differs in ${diff.map(x => x.field).join(", ")}` }
    : { ...base, decision: "reuse-owned", reason: `factory-owned ${via}and matches the scenario` };
}

/** Everything that the planHash covers. createdAt is deliberately excluded so identical inputs give an identical hash. */
export function planHashInput(p: any) {
  const { schemaVersion, scenario, githubEnvironment, packageHash, bindings, observedHash, executable, blockers, warnings, actions } = p;
  return { schemaVersion, scenario, githubEnvironment, packageHash, bindings, observedHash, executable, blockers, warnings, actions };
}

/** Fingerprint scope (owner correction 5): declared bindings plus every binding the contract requires for the kinds present. */
export function fingerprintScope(scenario: any, contract: any): string[] {
  const kinds = new Set(["*", ...kindsIn(scenario)]);
  const declared = scenario.bindings.map((b: any) => b.name);
  const implied = contract.bindings.filter((b: any) => (b.requiredFor ?? []).some((k: string) => kinds.has(k))).map((b: any) => b.name);
  const fingerprinted = new Set<string>(contract.bindings.filter((b: any) => b.fingerprinted).map((b: any) => b.name));
  return [...new Set([...declared, ...implied])].filter(n => fingerprinted.has(n)).sort();
}

export function buildPlan(i: PlanInputs) {
  assertResolvedBindingsSafe(i.bindingValues); // reject unredactable short values at resolution
  const names = fingerprintScope(i.scenario, i.contract);
  const bindings = fingerprintBindings({
    key: parseFingerprintKey(i.fingerprintKey), contractVersion: i.contract.contractVersion, scenarioId: i.scenario.id, names, values: i.bindingValues,
  });
  const legacy: LegacyOwnership[] = i.scenario.compatibility?.namingBaseline === "m0-legacy" ? (i.scenario.compatibility.legacyOwnership ?? []) : [];
  const actions = desiredResources(i.scenario).map(d => decide(d, i.observed, legacy));
  const blockers = actions.filter(a => BLOCKING.includes(a.decision)).map(a => `${a.decision}: ${a.kind} '${a.resourceKey}': ${a.reason}`);
  const warnings = actions.filter(a => a.decision === "manual-present" && a.diff?.length)
    .map(a => `advisory drift: ${a.kind} '${a.resourceKey}': ${a.diff!.map(x => x.field).join(", ")}`);
  const plan: any = {
    schemaVersion: "1.0",
    scenario: { id: i.scenario.id, version: i.scenario.version },
    githubEnvironment: i.githubEnvironment,
    createdAt: (i.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, "Z"),
    packageHash: packageHash(i.manifest),
    bindings: { contractVersion: i.contract.contractVersion, ...bindings },
    observedHash: contentHash(i.observed),
    planHash: "",
    executable: blockers.length === 0,
    blockers,
    warnings,
    actions,
  };
  plan.planHash = contentHash(planHashInput(plan));
  // Runtime output-safety guard (owner correction 6): fail closed if any resolved binding value leaked into the plan.
  assertNoBindingValues(plan, i.bindingValues);
  return plan;
}

/**
 * Stale-plan rule (enforced by apply in a later milestone). An approval binds to approved.planHash. The plan is fresh only
 * if it is untampered and a plan recomputed from current inputs has the same planHash.
 */
export function verifyPlan(approved: any, current: any): { fresh: boolean; tampered: boolean; changed: string[] } {
  const tampered = contentHash(planHashInput(approved)) !== approved.planHash;
  const parts: [string, (p: any) => unknown][] = [
    ["scenario", p => p.scenario], ["githubEnvironment", p => p.githubEnvironment], ["packageHash", p => p.packageHash],
    ["bindings.fingerprint", p => p.bindings.fingerprint], ["bindings.keyId", p => p.bindings.keyId], ["bindings.names", p => p.bindings.names],
    ["observedHash", p => p.observedHash], ["actions", p => p.actions],
  ];
  const changed = parts.filter(([, f]) => canonicalJson(f(approved)) !== canonicalJson(f(current))).map(([n]) => n);
  return { fresh: !tampered && approved.planHash === current.planHash, tampered, changed };
}
