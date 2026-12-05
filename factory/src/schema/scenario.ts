// Full scenario validation: JSON Schema + environment-value check + referential integrity + binding contract.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { validateSchema, REPO_ROOT, type SchemaIssue } from "./validator.ts";
import { findEnvironmentValues } from "./environment-values.ts";
import { KNOWN_M0_MARKERS } from "../plan/legacy.ts";

export interface ScenarioIssue { path: string; rule: string; message: string }

const asIssues = (xs: SchemaIssue[]): ScenarioIssue[] => xs.map(i => ({ path: i.path, rule: `schema:${i.keyword}`, message: i.message }));

export function loadJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8").replace(/^﻿/, ""));
}

export function loadContract(path = join(REPO_ROOT, "contracts", "environment-bindings.json")): any {
  const doc = loadJson(path);
  const r = validateSchema("bindings", doc);
  if (!r.valid) throw new Error(`Binding contract invalid: ${JSON.stringify(r.issues)}`);
  return doc;
}

/** Validates a scenario document. `contract` is the environment-binding contract (names only). */
export function validateScenario(doc: any, contract: any = loadContract(), profilesDir = join(REPO_ROOT, "profiles")): ScenarioIssue[] {
  const schema = validateSchema("scenario", doc);
  const issues: ScenarioIssue[] = asIssues(schema.issues);
  issues.push(...findEnvironmentValues(doc).map(f => ({ path: f.path, rule: `environment-value:${f.rule}`, message: `environment-specific value (${f.excerpt}) in source` })));
  if (!schema.valid) return issues; // referential checks assume the shape is valid

  const add = (path: string, rule: string, message: string) => issues.push({ path, rule: `reference:${rule}`, message });
  const r = doc.resources, d = doc.data ?? {};

  // Unique keys across resources and data.
  const keyed: { key: string; kind: string; path: string; obj: any }[] = [];
  const push = (obj: any, kind: string, path: string) => obj && keyed.push({ key: obj.key, kind, path, obj });
  push(r.businessUnit, "businessUnit", "/resources/businessUnit");
  push(r.team, "team", "/resources/team");
  r.queues.forEach((q: any, i: number) => push(q, "queue", `/resources/queues/${i}`));
  push(r.workstream, "workstream", "/resources/workstream");
  push(r.connector, "connector", "/resources/connector");
  push(r.mockApi, "mockApi", "/resources/mockApi");
  push(r.agent, "agent", "/resources/agent");
  r.agent?.tools?.forEach((t: any, i: number) => push(t, "tool", `/resources/agent/tools/${i}`));
  for (const kind of ["accounts", "contacts", "cases", "orders"] as const) (d[kind] ?? []).forEach((x: any, i: number) => push(x, kind, `/data/${kind}/${i}`));
  const byKey = new Map<string, (typeof keyed)[number]>();
  for (const k of keyed) {
    if (byKey.has(k.key)) add(`${k.path}/key`, "duplicate-key", `key '${k.key}' is used more than once`);
    else byKey.set(k.key, k);
  }
  const ref = (path: string, key: string | undefined, kinds: string[], rule: string, pred?: (o: any) => boolean, why = "") => {
    if (key === undefined) return;
    const t = byKey.get(key);
    if (!t || !kinds.includes(t.kind)) add(path, rule, `'${key}' must reference a ${kinds.join(" or ")}`);
    else if (pred && !pred(t.obj)) add(path, rule, `'${key}' ${why}`);
  };

  ref("/resources/team/businessUnit", r.team.businessUnit, ["businessUnit"], "team-business-unit");
  if (r.workstream) ref("/resources/workstream/fallbackQueue", r.workstream.fallbackQueue, ["queue"], "workstream-fallback-queue",
    q => q.type === "messaging", "must be a messaging queue (chat cannot route to a records queue)");
  r.agent?.tools?.forEach((t: any, i: number) => ref(`/resources/agent/tools/${i}/connector`, t.connector, ["connector"], "tool-connector"));
  (d.contacts ?? []).forEach((c: any, i: number) => ref(`/data/contacts/${i}/account`, c.account, ["accounts"], "contact-account"));
  (d.orders ?? []).forEach((o: any, i: number) => ref(`/data/orders/${i}/customer`, o.customer, ["contacts"], "order-customer"));
  (d.cases ?? []).forEach((c: any, i: number) => {
    ref(`/data/cases/${i}/customer`, c.customer, ["contacts"], "case-customer");
    ref(`/data/cases/${i}/order`, c.order, ["orders"], "case-order");
    ref(`/data/cases/${i}/queue`, c.queue, ["queue"], "case-queue", q => q.type === "records", "must be a records queue (Milestone 0 finding 1)");
  });

  // Bindings: principal references must be declared by the scenario; declared names must exist in the contract.
  const declared = new Set<string>(doc.bindings.map((b: any) => b.name));
  const contractNames = new Set<string>(contract.bindings.map((b: any) => b.name));
  doc.bindings.forEach((b: any, i: number) => { if (!contractNames.has(b.name)) add(`/bindings/${i}/name`, "binding-not-in-contract", `'${b.name}' is not in the environment-binding contract`); });
  const principals: [string, any][] = [
    ...(r.team.members ?? []).map((m: any, i: number) => [`/resources/team/members/${i}/binding`, m] as [string, any]),
    ...r.queues.flatMap((q: any, qi: number) => (q.members ?? []).map((m: any, i: number) => [`/resources/queues/${qi}/members/${i}/binding`, m] as [string, any])),
  ];
  for (const [path, m] of principals) if (!declared.has(m.binding)) add(path, "binding-not-declared", `'${m.binding}' is not declared in /bindings`);

  // Bindings required by the resource kinds present (contract requiredFor) must be declared (fingerprint scope).
  const kindsPresent = new Set<string>(["*", ...keyed.map(k => k.kind)]);
  for (const b of contract.bindings) {
    const needs = (b.requiredFor ?? []).some((k: string) => kindsPresent.has(k));
    if (needs && !declared.has(b.name)) add("/bindings", "required-binding-undeclared", `'${b.name}' is required by a resource in this scenario (contract requiredFor) and must be declared`);
  }

  // Legacy ownership map: m0-legacy only, known markers only, exact kind + name of an automated resource.
  const legacyMap: any[] = doc.compatibility?.legacyOwnership ?? [];
  if (legacyMap.length && doc.compatibility?.namingBaseline !== "m0-legacy") add("/compatibility/legacyOwnership", "legacy-without-baseline", "legacy ownership requires namingBaseline m0-legacy");
  const seenMarkers = new Set<string>();
  legacyMap.forEach((e: any, i: number) => {
    const path = `/compatibility/legacyOwnership/${i}`;
    if (KNOWN_M0_MARKERS[e.marker] !== e.kind) add(`${path}/marker`, "legacy-unknown-marker", `'${e.marker}' is not a known Milestone 0 marker for ${e.kind}`);
    if (seenMarkers.has(e.marker)) add(`${path}/marker`, "legacy-duplicate-marker", "each legacy marker may map to one resource");
    seenMarkers.add(e.marker);
    const t = byKey.get(e.key);
    if (!t || t.kind !== e.kind) add(`${path}/key`, "legacy-key", `'${e.key}' must be a ${e.kind} in this scenario`);
    else if ((t.obj.name ?? t.obj.displayName) !== e.name) add(`${path}/name`, "legacy-name", "name must equal the resource's exact scenario name");
  });

  // Manual prerequisites and validations.
  const prereqs = new Map<string, any>(doc.manualPrerequisites.map((p: any) => [p.id, p]));
  const validations = new Map<string, any>(doc.validations.map((v: any) => [v.id, v]));
  if (validations.size !== doc.validations.length) add("/validations", "duplicate-validation", "validation IDs must be unique");
  if (prereqs.size !== doc.manualPrerequisites.length) add("/manualPrerequisites", "duplicate-prerequisite", "prerequisite IDs must be unique");
  for (const [path, res] of [["/resources/workstream", r.workstream], ["/resources/connector", r.connector]] as const) {
    if (res && !prereqs.has(res.prerequisite)) add(`${path}/prerequisite`, "prerequisite-missing", `'${res.prerequisite}' is not in /manualPrerequisites`);
  }
  doc.manualPrerequisites.forEach((p: any, i: number) => {
    p.validations.forEach((v: string, j: number) => { if (!validations.has(v)) add(`/manualPrerequisites/${i}/validations/${j}`, "validation-missing", `'${v}' is not in /validations`); });
    const [file, anchor] = p.procedure.split("#");
    if (!existsSync(join(REPO_ROOT, file))) add(`/manualPrerequisites/${i}/procedure`, "procedure-missing", `${file} does not exist`);
    else if (anchor && !readFileSync(join(REPO_ROOT, file), "utf8").split("\n").some(l => /^#{1,6} /.test(l) && slug(l.replace(/^#+ /, "")) === anchor))
      add(`/manualPrerequisites/${i}/procedure`, "procedure-anchor-missing", `#${anchor} not found in ${file}`);
  });
  doc.validations.forEach((v: any, i: number) => { if (v.target !== undefined && !byKey.has(v.target)) add(`/validations/${i}/target`, "validation-target", `'${v.target}' is not a known key`); });

  // Reset must cover every owned data kind present.
  for (const kind of ["cases", "contacts", "accounts"] as const) {
    if ((d[kind] ?? []).length && !doc.reset.dataOrder.includes(kind)) add("/reset/dataOrder", "reset-incomplete", `owned data '${kind}' is not reset`);
  }
  // Naming: DL-Spike-* is the Milestone 0 legacy baseline only; it must be declared, and new scenarios use DL-Retail-*.
  const names: [string, string][] = [
    ["/resources/businessUnit/name", r.businessUnit.name], ["/resources/team/name", r.team.name],
    ...r.queues.map((q: any, i: number) => [`/resources/queues/${i}/name`, q.name] as [string, string]),
    ...(r.workstream ? [["/resources/workstream/name", r.workstream.name] as [string, string]] : []),
    ...(r.connector ? [["/resources/connector/displayName", r.connector.displayName] as [string, string]] : []),
    ...(r.agent ? [["/resources/agent/displayName", r.agent.displayName] as [string, string]] : []),
  ];
  const legacy = doc.compatibility?.namingBaseline === "m0-legacy";
  for (const [path, name] of names) {
    if (/^DL-Spike\b/i.test(name) && !legacy) issues.push({ path, rule: "naming:legacy-prefix-undeclared", message: "DL-Spike names are the M0 legacy baseline; declare compatibility.namingBaseline or use DL-Retail-*" });
  }
  if (legacy && !names.some(([, n]) => /^DL-Spike\b/i.test(n))) issues.push({ path: "/compatibility", rule: "naming:legacy-baseline-unused", message: "m0-legacy declared but no legacy names are used" });
  // Profile must exist.
  if (!existsSync(join(profilesDir, `${doc.profile.id}.json`))) add("/profile/id", "profile-missing", `profile '${doc.profile.id}' not found`);
  return issues;
}

export const slug = (h: string) => h.trim().toLowerCase().replace(/`/g, "").replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
