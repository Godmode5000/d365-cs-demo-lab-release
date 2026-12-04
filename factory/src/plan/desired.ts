// Desired state derived from a validated scenario. Business values only; binding values are never part of it.
// Membership is expressed as booleans per binding NAME (boundMembers), never as identities (owner correction 3).

export type ResourceKind = "businessUnit" | "team" | "queue" | "workstream" | "connector" | "agent" | "mockApi" | "account" | "contact" | "case";
export type Provisioning = "automated" | "manual";
export type Severity = "required" | "advisory";

export interface DesiredResource {
  key: string; kind: ResourceKind; name: string; provisioning: Provisioning;
  /** Profile capability the target must have, e.g. "unified-routing". */
  requires?: string;
  /** Business fields compared against observed state. */
  fields: Record<string, unknown>;
}

/**
 * Drift severity is defined by the FACTORY per kind and field (owner correction 2), not by scenario authors, so a
 * security- or behaviour-relevant field cannot be downgraded. `name` differs only in display case (matching is
 * case-insensitive), so it is advisory. Every other compared field is required.
 */
export function severityOf(_kind: ResourceKind, field: string): Severity {
  return field === "name" ? "advisory" : "required";
}

const boundMembers = (members: { binding: string }[] | undefined) =>
  members?.length ? Object.fromEntries([...new Set(members.map(m => m.binding))].sort().map(b => [b, true])) : undefined;

/**
 * Agents stay `manual` until M0-B proves the tool/connection-reference import route (replication R-10).
 * Orders are data served by the mock API, not Dataverse records, and are not planned individually.
 */
export function desiredResources(scenario: any): DesiredResource[] {
  const r = scenario.resources, d = scenario.data ?? {};
  const out: DesiredResource[] = [];
  const withMembers = (fields: Record<string, unknown>, members: any) => {
    const bm = boundMembers(members);
    return bm ? { ...fields, boundMembers: bm } : fields;
  };
  // businessUnit.description carries the M0 ownership marker; ownership is compared via the marker instead.
  out.push({ key: r.businessUnit.key, kind: "businessUnit", name: r.businessUnit.name, provisioning: "automated", fields: { name: r.businessUnit.name } });
  out.push({ key: r.team.key, kind: "team", name: r.team.name, provisioning: "automated",
    fields: withMembers({ name: r.team.name, businessUnit: r.team.businessUnit }, r.team.members) });
  for (const q of r.queues) out.push({ key: q.key, kind: "queue", name: q.name, provisioning: "automated", requires: "unified-routing",
    fields: withMembers({ name: q.name, type: q.type }, q.members) });
  if (r.workstream) out.push({ key: r.workstream.key, kind: "workstream", name: r.workstream.name, provisioning: "manual", requires: "omnichannel-chat",
    fields: { name: r.workstream.name, channel: r.workstream.channel, distribution: r.workstream.distribution, fallbackQueue: r.workstream.fallbackQueue } });
  if (r.connector) out.push({ key: r.connector.key, kind: "connector", name: r.connector.displayName, provisioning: "manual",
    fields: { name: r.connector.displayName, auth: r.connector.auth } });
  if (r.mockApi) out.push({ key: r.mockApi.key, kind: "mockApi", name: r.mockApi.name, provisioning: "automated", requires: "azure-functions",
    fields: { name: r.mockApi.name, contract: r.mockApi.contract } });
  if (r.agent) out.push({ key: r.agent.key, kind: "agent", name: r.agent.displayName, provisioning: "manual", requires: "copilot-studio",
    fields: {
      name: r.agent.displayName, schemaName: r.agent.schemaName, webBrowsing: r.agent.settings.webBrowsing, useModelKnowledge: r.agent.settings.useModelKnowledge,
      tools: r.agent.tools.map((t: any) => ({ operationId: t.operationId, credentials: t.credentials })).sort((a: any, b: any) => a.operationId < b.operationId ? -1 : 1),
    } });
  for (const a of d.accounts ?? []) out.push({ key: a.key, kind: "account", name: a.name, provisioning: "automated", fields: { name: a.name } });
  for (const c of d.contacts ?? []) out.push({ key: c.key, kind: "contact", name: `${c.firstName} ${c.lastName}`, provisioning: "automated",
    fields: { firstName: c.firstName, lastName: c.lastName, email: c.email ?? null, account: c.account ?? null } });
  for (const c of d.cases ?? []) out.push({ key: c.key, kind: "case", name: c.title, provisioning: "automated",
    fields: { title: c.title, customer: c.customer, queue: c.queue ?? null, order: c.order ?? null } });
  return out;
}

/** Resource kinds present in a scenario (for contract `requiredFor` binding scope). */
export const kindsIn = (scenario: any) => new Set<string>(desiredResources(scenario).map(d => d.kind));
