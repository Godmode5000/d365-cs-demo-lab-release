// Recording test doubles for the read-only preflight. In-memory Dataverse mirroring the Milestone 0 sandbox, with
// synthetic IDs and the synthetic bindings from plan-helpers. Every request is recorded so tests can assert GET-only.
import type { HttpRequest, HttpResponse, Transport } from "../../factory/src/dataverse/readonly.ts";
import { SYNTHETIC_BINDINGS } from "./plan-helpers.ts";

const id = (n: number) => `00000000-0000-0000-0000-${n.toString(16).padStart(12, "0")}`;
export const IDS = { factory: id(1), agentUser: id(2), admin: id(3), bu: id(10), team: id(11), chatQueue: id(12), caseQueue: id(13), workstream: id(14), connector: id(15), bot: id(16) };
const marker = (key: string) => `[dl-factory scenario=retail-delayed-order-chat run=4700000000 key=${key}]`;
const T = "2026-12-01T10:00:00Z";

export function m0World(opts: { useModelKnowledge?: boolean; agentInQueue?: boolean } = {}) {
  const agentCfg = JSON.stringify({ aISettings: { useModelKnowledge: opts.useModelKnowledge ?? true } });
  return {
    systemusers: [
      { systemuserid: IDS.factory, applicationid: SYNTHETIC_BINDINGS.AZURE_CLIENT_ID, domainname: "factory-app", isdisabled: false,
        systemuserroles_association: ["DL Demo Lab Factory (spike)", "Omnichannel administrator", "System Customizer", "Bot Author", "Environment Maker"].map(name => ({ name })) },
      { systemuserid: IDS.agentUser, domainname: SYNTHETIC_BINDINGS.RETAIL_AGENT_UPN, isdisabled: false },
    ],
    solutions: ["UnifiedRouting", "OmnichannelChat", "msdyn_CustomerServiceWorkspace"].map(uniquename => ({ uniquename })),
    businessunits: [{ businessunitid: IDS.bu, name: "DL-Spike Retail Demo", description: marker("bu:retail-demo"), modifiedon: T }],
    teams: [{ teamid: IDS.team, name: "DL-Spike Retail Agents", description: marker("team:retail-agents"), _businessunitid_value: IDS.bu, modifiedon: T }],
    queues: [
      { queueid: IDS.chatQueue, name: "DL-Spike Delayed Orders", description: marker("queue:delayed-order"), msdyn_queuetype: 192350000, modifiedon: T },
      { queueid: IDS.caseQueue, name: "DL-Spike Delayed Order Cases", description: marker("queue:delayed-order-cases"), msdyn_queuetype: 192350001, modifiedon: T },
    ],
    teammembership: { [IDS.team]: [IDS.agentUser] } as Record<string, string[]>,
    queuemembership: { [IDS.chatQueue]: opts.agentInQueue === false ? [] : [IDS.agentUser], [IDS.caseQueue]: [IDS.agentUser] } as Record<string, string[]>,
    msdyn_liveworkstreams: [{ msdyn_liveworkstreamid: IDS.workstream, msdyn_name: "DL-Spike Retail Chat", msdyn_streamsource: 192360000, msdyn_workdistributionmode: 192350000,
      _msdyn_defaultqueue_value: IDS.chatQueue, statecode: 0, modifiedon: T }],
    connectors: [{ connectorid: IDS.connector, displayname: "DL-Spike Demo Orders", connectorinternalid: SYNTHETIC_BINDINGS.CONNECTOR_API_NAME, _ownerid_value: IDS.admin, modifiedon: T,
      connectionparameters: JSON.stringify({ token: { oAuthSettings: { identityProvider: "aad", clientAssertionType: "GenericFederatedIdentityCredential",
        properties: { FederatedIdentityCredentials: { Subject: SYNTHETIC_BINDINGS.CONNECTOR_MI_SUBJECT, Audience: "api://AzureADTokenExchange" } } } } }),
      openapidefinition: JSON.stringify({ swagger: "2.0", host: SYNTHETIC_BINDINGS.API_HOST, paths: { "/api/orders/{orderNumber}": { get: { operationId: "GetOrder" } } } }), policytemplateinstances: null }],
    connectionreferences: [{ connectionreferencelogicalname: "dlspk_orders_ref", connectorid: `/providers/Microsoft.PowerApps/apis/${SYNTHETIC_BINDINGS.CONNECTOR_API_NAME}`,
      connectionid: SYNTHETIC_BINDINGS.CONNECTION_ID, statecode: 0 }] as any[],
    bots: [{ botid: IDS.bot, name: "DL-Spike Retail Assistant", schemaname: "dlspk_retailassistant", configuration: agentCfg, modifiedon: T,
      publishedon: "2026-12-01T09:00:00Z" as string | null, statecode: 0, statuscode: 1 }] as any[],
    botcomponents: [
      { _parentbotid_value: IDS.bot, componenttype: 15, schemaname: "dlspk_retailassistant.gpt.default", data: "kind: GptComponentMetadata\ngptCapabilities:\n  webBrowsing: false\n" },
      { _parentbotid_value: IDS.bot, componenttype: 9, schemaname: "dlspk_retailassistant.action.Getorderstatus", data: "action:\n  kind: InvokeConnectorTaskAction\n  connectionProperties:\n    mode: Maker\n  operationId: GetOrder\n" },
      { _parentbotid_value: IDS.bot, componenttype: 9, schemaname: "dlspk_retailassistant.topic.Greeting", data: "kind: AdaptiveDialog\n" },
    ],
    accounts: [] as any[], contacts: [] as any[], incidents: [] as any[], queueitems: [] as any[],
    msdyn_ocliveworkitems: [], msdyn_decisionrulesets: [], knowledgearticles: [], incident_probe: [],
  };
}

type World = ReturnType<typeof m0World>;
const PROFILE_SETS = new Set(["incidents", "queues", "queueitems", "msdyn_liveworkstreams", "msdyn_ocliveworkitems", "msdyn_decisionrulesets", "knowledgearticles", "bots", "botcomponents"]);

function matches(row: any, filter: string): boolean {
  return filter.split(" and ").every(cond => {
    const m = /^(\w+) eq (?:'((?:[^']|'')*)'|(\S+))$/.exec(cond.trim());
    if (!m) throw new Error(`fake Dataverse cannot parse filter: ${cond}`);
    const [, field, str, raw] = m;
    const want = str !== undefined ? str.replace(/''/g, "'") : raw === "false" ? false : raw === "true" ? true : /^\d+$/.test(raw) ? Number(raw) : raw;
    const have = row[field];
    return typeof want === "string" && typeof have === "string" ? have.toLowerCase() === want.toLowerCase() : have === want;
  });
}

export interface Faults { failBeforeWrite?: number | number[]; failAfterWrite?: number | number[]; status429OnWrite?: number | number[]; status5xxOnWrite?: number | number[] }
const hit = (f: number | number[] | undefined, n: number) => Array.isArray(f) ? f.includes(n) : f === n;
let idSeq = 0x1000;
const newId = () => `00000000-0000-0000-0001-${(idSeq++).toString(16).padStart(12, "0")}`;
const bindId = (v: unknown) => (typeof v === "string" ? /\(([^)]+)\)/.exec(v)?.[1] ?? null : null);

export function recordingTransport(world: World, faults: Faults = {}): { transport: Transport; requests: HttpRequest[] } {
  const requests: HttpRequest[] = [];
  let writes = 0;
  const transport: Transport = async (req): Promise<HttpResponse> => {
    requests.push(req);
    if (req.method !== "GET") {
      writes++;
      if (hit(faults.failBeforeWrite, writes)) throw new Error("injected network failure before the write");
      if (hit(faults.status429OnWrite, writes)) return { status: 429, json: { error: { message: "throttled" } } };
      if (hit(faults.status5xxOnWrite, writes)) return { status: 503, json: { error: { message: "unavailable" } } };
      const res = applyWrite(world, req);
      if (hit(faults.failAfterWrite, writes)) throw new Error("injected network failure after the write (unknown outcome)");
      return res;
    }
    const rel = decodeURIComponent(req.url.split("/api/data/v9.2/")[1]);
    const [path, query = ""] = rel.split("?");
    const params = new URLSearchParams(query.replace(/\+/g, "%2B"));
    const filter = params.get("$filter");
    const ok = (json: any) => ({ status: 200, json });
    if (path === "WhoAmI") return ok({ UserId: IDS.factory });
    let m = /^systemusers\(([^)]+)\)$/.exec(path);
    if (m) return ok(world.systemusers.find(u => u.systemuserid === m![1]));
    m = /^(teams|queues)\(([^)]+)\)\/(teammembership|queuemembership)_association$/.exec(path);
    if (m) return ok({ value: ((m[1] === "teams" ? world.teammembership : world.queuemembership)[m[2]] ?? []).map(systemuserid => ({ systemuserid })) });
    m = /^(\w+)\(([^)]+)\)$/.exec(path);
    if (m) {
      const rows: any[] = (world as any)[m[1]] ?? [];
      const row = rows.find(r => Object.entries(r).some(([k, v]) => k.endsWith("id") && v === m![2]));
      return row ? ok(row) : { status: 404, json: { error: { message: "not found" } } };
    }
    if (params.get("$top") === "1" && PROFILE_SETS.has(path)) return ok({ value: [] });
    const rows: any[] = (world as any)[path];
    if (!rows) return { status: 404, json: { error: { message: `unknown entity set ${path}` } } };
    return ok({ value: filter ? rows.filter(r => matches(r, filter)) : rows });
  };
  return { transport, requests };
}

export function fakeAzure(apps = [{ name: "dl-demolab-dev-orders-example", host: SYNTHETIC_BINDINGS.API_HOST, tags: { owner: "dl-demolab", purpose: "milestone0-spike", env: "dev" } }]) {
  const execCalls: string[][] = [], httpCalls: { url: string }[] = [];
  const exec = async (args: string[]) => {
    execCalls.push(args);
    if (args[0] === "functionapp") return JSON.stringify(apps);
    if (args[0] === "account") return "synthetic-token-for-tests";
    throw new Error("unexpected az call");
  };
  const httpGet = async (url: string) => {
    httpCalls.push({ url });
    return { status: 200, json: { orderNumber: "DELAY-1001", status: "delayed", promisedDate: "2026-11-28", revisedDate: "2026-12-05" } };
  };
  return { exec, httpGet, execCalls, httpCalls };
}

/** Minimal Dataverse write semantics for Slice 1 (create accounts/contacts/incidents, AddToQueue, DELETE). */
function applyWrite(world: any, req: HttpRequest): HttpResponse {
  const rel = req.url.split("/api/data/v9.2/")[1];
  const body = req.body ? JSON.parse(req.body) : {};
  const t = "2026-12-02T21:00:00Z";
  if (req.method === "POST" && rel === "accounts") { const r = { accountid: newId(), name: body.name, description: body.description, modifiedon: t }; world.accounts.push(r); return { status: 201, json: r }; }
  if (req.method === "POST" && rel === "contacts") {
    const r = { contactid: newId(), firstname: body.firstname, lastname: body.lastname, emailaddress1: body.emailaddress1 ?? null, description: body.description,
      _parentcustomerid_value: bindId(body["parentcustomerid_account@odata.bind"]), modifiedon: t };
    world.contacts.push(r); return { status: 201, json: r };
  }
  if (req.method === "POST" && rel === "incidents") {
    const r = { incidentid: newId(), title: body.title, description: body.description, _customerid_value: bindId(body["customerid_contact@odata.bind"]), modifiedon: t };
    world.incidents.push(r); return { status: 201, json: r };
  }
  let m = /^queues\(([^)]+)\)\/Microsoft\.Dynamics\.CRM\.AddToQueue$/.exec(rel);
  if (req.method === "POST" && m) { world.queueitems.push({ queueitemid: newId(), _queueid_value: m[1], _objectid_value: body.Target.incidentid, statecode: 0 }); return { status: 200, json: {} }; }
  m = /^(accounts|contacts|incidents)\(([^)]+)\)$/.exec(rel);
  if (req.method === "DELETE" && m) {
    const idField = { accounts: "accountid", contacts: "contactid", incidents: "incidentid" }[m[1]]!;
    const before = world[m[1]].length;
    world[m[1]] = world[m[1]].filter((r: any) => r[idField] !== m![2]);
    if (m[1] === "incidents") world.queueitems = world.queueitems.filter((q: any) => q._objectid_value !== m![2]);
    return { status: before === world[m[1]].length ? 404 : 204, json: undefined };
  }
  throw new Error(`fake Dataverse: unsupported write ${req.method} ${rel}`);
}
