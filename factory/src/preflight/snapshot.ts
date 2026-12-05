// Read-only observed snapshot (WP4). Translates Dataverse/Azure reads into the planner's ObservedSnapshot:
// business fields, ownership marker key, membership booleans and validation facts. Never contains record IDs, user IDs,
// UPNs or any other binding value (they are used internally for lookups only).
import { odata, type ReadOnlyDataverse } from "../dataverse/readonly.ts";
import type { AzureReader } from "../azure/readonly.ts";
import type { ObservedResource, ObservedSnapshot } from "../plan/plan.ts";
import { ownershipOf } from "../plan/marker.ts";

const QUEUE_TYPE: Record<number, string> = { 192350000: "messaging", 192350001: "records", 192350002: "voice" };
const DISTRIBUTION: Record<number, string> = { 192350000: "push", 192350001: "pick" };
const STREAM_CHANNEL: Record<number, string> = { 192360000: "chat" };

export interface SnapshotContext {
  scenario: any;
  callerUserId: string;              // WhoAmI (internal)
  boundUsers: Record<string, string | null>;   // binding name -> resolved systemuserid (internal), null if unresolved
  resourceGroup?: string; apiAppId?: string;   // for the mock API (internal)
}
export interface SnapshotResult { snapshot: ObservedSnapshot; discovered: Record<string, string>; ids: Map<string, string[]>; modifiedOn: Map<string, string> }

const ownership = ownershipOf; // v2 (deterministic) and legacy M0 markers

export async function readSnapshot(dv: ReadOnlyDataverse, azure: AzureReader | null, ctx: SnapshotContext, capabilities: Record<string, boolean>): Promise<SnapshotResult> {
  const s = ctx.scenario, r = s.resources, d = s.data ?? {};
  const resources: ObservedResource[] = [];
  const discovered: Record<string, string> = {};
  const ids = new Map<string, string[]>();          // scenario key -> matched record ids (internal only)
  const modifiedOn = new Map<string, string>();     // record id -> modifiedon (supporting read-only evidence)
  const keyOfId = (id: string | null | undefined, keys: string[]) => keys.find(k => (ids.get(k) ?? []).includes(id ?? "")) ?? (id ? "other" : null);
  const track = (key: string, rows: any[], idField: string) => { ids.set(key, rows.map(x => x[idField])); rows.forEach(x => x.modifiedon && modifiedOn.set(x[idField], x.modifiedon)); };
  const members = async (path: string, declared: { binding: string }[] | undefined) => {
    if (!declared?.length) return undefined;
    const userIds = new Set((await dv.list(path)).map((x: any) => x.systemuserid));
    return Object.fromEntries([...new Set(declared.map(m => m.binding))].sort().map(b => [b, !!ctx.boundUsers[b] && userIds.has(ctx.boundUsers[b]!)]));
  };
  const withMembers = (fields: Record<string, unknown>, bm: Record<string, boolean> | undefined) => (bm ? { ...fields, boundMembers: bm } : fields);

  // Business unit
  const bus = await dv.list(`businessunits?$select=businessunitid,name,description,modifiedon&$filter=name eq '${odata(r.businessUnit.name)}'`);
  track(r.businessUnit.key, bus, "businessunitid");
  for (const b of bus) resources.push({ kind: "businessUnit", name: b.name, ...ownership(b.description, s.id), fields: { name: b.name } });

  // Team (+ membership)
  const teams = await dv.list(`teams?$select=teamid,name,description,_businessunitid_value,modifiedon&$filter=name eq '${odata(r.team.name)}'`);
  track(r.team.key, teams, "teamid");
  for (const t of teams) resources.push({ kind: "team", name: t.name, ...ownership(t.description, s.id),
    fields: withMembers({ name: t.name, businessUnit: keyOfId(t._businessunitid_value, [r.businessUnit.key]) },
      await members(`teams(${t.teamid})/teammembership_association?$select=systemuserid`, r.team.members)) });

  // Queues (+ membership)
  for (const q of r.queues) {
    const rows = await dv.list(`queues?$select=queueid,name,description,msdyn_queuetype,modifiedon&$filter=name eq '${odata(q.name)}'`);
    track(q.key, rows, "queueid");
    for (const x of rows) resources.push({ kind: "queue", name: x.name, ...ownership(x.description, s.id),
      fields: withMembers({ name: x.name, type: QUEUE_TYPE[x.msdyn_queuetype] ?? "other" },
        await members(`queues(${x.queueid})/queuemembership_association?$select=systemuserid`, q.members)) });
  }
  const queueKeys = r.queues.map((q: any) => q.key);

  // Workstream (manual prerequisite)
  if (r.workstream) {
    const rows = await dv.list(`msdyn_liveworkstreams?$select=msdyn_liveworkstreamid,msdyn_name,msdyn_streamsource,msdyn_workdistributionmode,_msdyn_defaultqueue_value,statecode,modifiedon&$filter=msdyn_name eq '${odata(r.workstream.name)}'`);
    track(r.workstream.key, rows, "msdyn_liveworkstreamid");
    for (const w of rows) resources.push({ kind: "workstream", name: w.msdyn_name, owned: false,
      fields: { name: w.msdyn_name, channel: STREAM_CHANNEL[w.msdyn_streamsource] ?? "other", distribution: DISTRIBUTION[w.msdyn_workdistributionmode] ?? "other",
        fallbackQueue: keyOfId(w._msdyn_defaultqueue_value, queueKeys) },
      facts: { state: w.statecode === 0 ? "active" : "inactive" } });
  }

  // Connector (manual prerequisite; admin-owned) -> discovered CONNECTOR_API_NAME / CONNECTOR_MI_SUBJECT
  if (r.connector) {
    const rows = await dv.list(`connectors?$select=connectorid,displayname,connectorinternalid,connectionparameters,_ownerid_value,modifiedon&$filter=displayname eq '${odata(r.connector.displayName)}'`);
    track(r.connector.key, rows, "connectorid");
    for (const c of rows) {
      let oauth: any = {};
      try { oauth = JSON.parse(c.connectionparameters ?? "{}")?.token?.oAuthSettings ?? {}; } catch { oauth = {}; }
      const mi = oauth.identityProvider === "aad" && oauth.clientAssertionType === "GenericFederatedIdentityCredential";
      resources.push({ kind: "connector", name: c.displayname, owned: false,
        fields: { name: c.displayname, auth: mi ? "entra-managed-identity" : "other" },
        facts: { owner: c._ownerid_value === ctx.callerUserId ? "factory" : "not-factory", identityProvider: oauth.identityProvider ?? null, clientAssertionType: oauth.clientAssertionType ?? null } });
    }
    if (rows.length === 1) {
      if (rows[0].connectorinternalid) discovered.CONNECTOR_API_NAME = rows[0].connectorinternalid;
      try {
        const subject = JSON.parse(rows[0].connectionparameters ?? "{}")?.token?.oAuthSettings?.properties?.FederatedIdentityCredentials?.Subject;
        if (subject) discovered.CONNECTOR_MI_SUBJECT = subject;
      } catch { /* not discoverable */ }
    }
  }

  // Order API (Azure) -> discovered API_HOST; contract verified by a read-only GET
  if (r.mockApi) {
    if (azure && ctx.resourceGroup) {
      const apps = (await azure.functionApps(ctx.resourceGroup)).filter(a => a.tags.owner === "dl-demolab");
      for (const a of apps) {
        const ownerKey = a.tags["dl-key"] ?? (a.tags.purpose === "milestone0-spike" ? "mockapi:milestone0-spike" : undefined);
        const order = (d.orders ?? [])[0];
        const ok = !!order && !!ctx.apiAppId && await azure.ordersContract(a.host, ctx.apiAppId, order);
        resources.push({ kind: "mockApi", name: r.mockApi.name, owned: true, ...(ownerKey ? { ownerKey } : {}),
          fields: { name: r.mockApi.name, contract: ok ? r.mockApi.contract : "unverified" } });
      }
      if (apps.length === 1) discovered.API_HOST = apps[0].host;
    } else capabilities["azure-functions"] = false;
  }

  // Agent (manual until M0-B)
  if (r.agent) {
    const bots = await dv.list(`bots?$select=botid,name,schemaname,configuration,modifiedon&$filter=name eq '${odata(r.agent.displayName)}'`);
    track(r.agent.key, bots, "botid");
    for (const b of bots) {
      const comps = await dv.list(`botcomponents?$select=schemaname,data&$filter=_parentbotid_value eq ${b.botid}`);
      let cfg: any = {};
      try { cfg = JSON.parse(b.configuration ?? "{}"); } catch { cfg = {}; }
      const gpt = comps.find((c: any) => /\.gpt\.default$/.test(c.schemaname ?? ""));
      const wb = /webBrowsing:\s*(true|false)/.exec(gpt?.data ?? "");
      const tools = comps.filter((c: any) => /\.action\./.test(c.schemaname ?? "")).map((c: any) => ({
        operationId: /operationId:\s*(\S+)/.exec(c.data ?? "")?.[1] ?? "unknown",
        credentials: /mode:\s*Maker/.test(c.data ?? "") ? "maker" : /mode:\s*Invoker/.test(c.data ?? "") ? "invoker" : "unknown",
      })).sort((x: any, y: any) => (x.operationId < y.operationId ? -1 : 1));
      resources.push({ kind: "agent", name: b.name, owned: false,
        fields: { name: b.name, schemaName: b.schemaname, webBrowsing: wb ? wb[1] === "true" : null, useModelKnowledge: cfg?.aISettings?.useModelKnowledge ?? null, tools },
        facts: { toolCredentials: tools.length && tools.every((t: any) => t.credentials === "maker") ? "maker" : "not-maker" } });
    }
  }

  // Owned demo data
  const accountKeys: string[] = [], contactKeys: string[] = [];
  for (const a of d.accounts ?? []) {
    const rows = await dv.list(`accounts?$select=accountid,name,description,modifiedon&$filter=name eq '${odata(a.name)}'`);
    track(a.key, rows, "accountid"); accountKeys.push(a.key);
    for (const x of rows) resources.push({ kind: "account", name: x.name, ...ownership(x.description, s.id), fields: { name: x.name } });
  }
  for (const c of d.contacts ?? []) {
    const rows = await dv.list(`contacts?$select=contactid,firstname,lastname,emailaddress1,description,_parentcustomerid_value,modifiedon&$filter=firstname eq '${odata(c.firstName)}' and lastname eq '${odata(c.lastName)}'`);
    track(c.key, rows, "contactid"); contactKeys.push(c.key);
    for (const x of rows) resources.push({ kind: "contact", name: `${x.firstname} ${x.lastname}`, ...ownership(x.description, s.id),
      fields: { firstName: x.firstname, lastName: x.lastname, email: x.emailaddress1 ?? null, account: keyOfId(x._parentcustomerid_value, accountKeys) } });
  }
  for (const c of d.cases ?? []) {
    const rows = await dv.list(`incidents?$select=incidentid,title,description,_customerid_value,modifiedon&$filter=title eq '${odata(c.title)}'`);
    track(c.key, rows, "incidentid");
    for (const x of rows) {
      const qi = await dv.list(`queueitems?$select=_queueid_value&$filter=_objectid_value eq ${x.incidentid} and statecode eq 0`);
      const order = (d.orders ?? []).find((o: any) => (x.description ?? "").includes(o.orderNumber));
      resources.push({ kind: "case", name: x.title, ...ownership(x.description, s.id),
        fields: { title: x.title, customer: keyOfId(x._customerid_value, contactKeys), queue: qi.length === 1 ? keyOfId(qi[0]._queueid_value, queueKeys) : null, order: order?.key ?? null },
        facts: { activeQueueItems: qi.length } });
    }
  }

  return { snapshot: { schemaVersion: "1.0", capabilities, resources }, discovered, ids, modifiedOn };
}
