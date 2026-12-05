// Milestone 0 spike runner. Usage (GitHub Actions only): node spikes/run.ts <spike> [--dry-run]
import { writeFileSync } from "node:fs";
import { Dataverse, DvError, Evidence, env, q, odataStr, marker, markerPrefix, SCENARIO } from "./lib.ts";

const spike = process.argv[2];
const dryRun = process.argv.includes("--dry-run");
const URL_ = env("DATAVERSE_URL");
const RUN = process.env.GITHUB_RUN_ID ?? `local-${Date.now()}`;
const meta = {
  // Evidence names the GitHub Environment, never the environment URL, tenant, or identity IDs (artifacts may become public).
  githubEnvironment: process.env.TARGET_ENVIRONMENT ?? "unknown", // no actor: personal data; runId is the audit link
  commit: process.env.GITHUB_SHA ?? "?", runId: RUN, dryRun, startedAt: new Date().toISOString(),
};
const dv = new Dataverse(URL_);
const ev = new Evidence(spike, meta);

const NAMES = {
  bu: "DL-Spike Retail Demo", team: "DL-Spike Retail Agents", queue: "DL-Spike Delayed Orders", caseQueue: "DL-Spike Delayed Order Cases",
  workstream: "DL-Spike Retail Chat",
};

async function whoAmI() { return dv.get("WhoAmI"); }
async function rootBu(): Promise<string> {
  return (await dv.list("businessunits?$select=businessunitid&$filter=_parentbusinessunitid_value%20eq%20null"))[0].businessunitid;
}
const owns = (desc: string | null | undefined) => !!desc && desc.includes(markerPrefix(SCENARIO));

// ---------- S1: OIDC binding + identity privilege inventory (broad product roles = accepted demo-sandbox residual risk) ----------
async function s1() {
  const me = await whoAmI();
  ev.check("S1-01", "OIDC token accepted by Dataverse (WhoAmI)", "200 + UserId", me.UserId ? "200 + UserId" : me, !!me.UserId);
  const u = await dv.get(`systemusers(${me.UserId})?$select=applicationid,fullname,accessmode&$expand=systemuserroles_association($select=name)`);
  ev.check("S1-02", "Caller is the dedicated application user bound to the GitHub OIDC app registration",
    env("AZURE_CLIENT_ID"), u.applicationid, u.applicationid?.toLowerCase() === env("AZURE_CLIENT_ID").toLowerCase());
  const roles = u.systemuserroles_association.map((r: any) => r.name);
  // Decision A (2026-12-02): Microsoft product roles are allowed so first-party plug-ins (workstreams, solution import,
  // Copilot publish) work without reverse-engineering their internal privileges. System Administrator is never allowed.
  const allowed = ["DL Demo Lab Factory (spike)", "Omnichannel administrator", "System Customizer", "Bot Author", "Environment Maker"];
  ev.check("S1-03", "Application user holds only allow-listed roles (never System Administrator)",
    allowed, roles, roles.every((r: string) => allowed.includes(r)) && !roles.includes("System Administrator"));
  // Effective privileges across all assigned roles (read-only). Escalation privileges must be absent.
  const eff = (await dv.get(`systemusers(${me.UserId})/Microsoft.Dynamics.CRM.RetrieveUserPrivileges()`)).RolePrivileges as { PrivilegeName: string; Depth: string }[];
  const effNames = new Set(eff.map(p => p.PrivilegeName));
  const forbidden = ["prvAssignRole", "prvCreateUser", "prvWriteUser", "prvBulkDelete", "prvWriteOrganization", "prvDeleteUser"];
  const present = forbidden.filter(p => effNames.has(p));
  // Finding (decision A): Microsoft's Omnichannel administrator role carries prvAssignRole/prvCreateUser/prvWriteUser and
  // System Customizer grants user-level create on nearly every table. The identity is NOT least-privilege; this is an
  // accepted demo-sandbox residual risk (docs/security.md).
  // Recorded as evidence (read-only). Whether these allow self-elevation is not probed live: a probe would have to attempt
  // a privileged role assignment, which the factory never does. Residual risk documented in docs/spikes/milestone-0.md.
  ev.note(`Effective privileges: ${eff.length}. Escalation-class privileges present: ${present.join(", ") || "none"}.`);
  ev.note("RESIDUAL RISK (accepted for demo sandboxes, not least privilege): the factory identity holds Microsoft product roles with " +
    "user/role-related privileges. Do not bind the factory to production environments. See docs/security.md.");
  ev.note("No client secret, certificate, or password exists for the app registration; token came from GitHub OIDC federation (azure/login).");
}

// ---------- S2: profile capabilities + benign owned record ----------
async function s2() {
  // Entity-set probe: 200 (readable) or 403 (exists, not granted) both prove presence; 404 means absent.
  const tables: Record<string, string> = { incident: "incidents", queue: "queues", queueitem: "queueitems", msdyn_liveworkstream: "msdyn_liveworkstreams",
    msdyn_ocliveworkitem: "msdyn_ocliveworkitems", msdyn_decisionruleset: "msdyn_decisionrulesets", knowledgearticle: "knowledgearticles", bot: "bots", botcomponent: "botcomponents" };
  for (const [t, set] of Object.entries(tables)) {
    const r = await dv.req("GET", `${set}?$top=1&$select=createdon`);
    const present = r.ok || r.status === 403;
    ev.check(`S2-T-${t}`, `Profile capability: table ${t} present`, "present (200|403)", `${present ? "present" : "absent"} (${r.status})`, present,
      r.ok ? undefined : r.json?.error?.message?.slice(0, 200));
  }
  const md = await dv.req("GET", "EntityDefinitions(LogicalName='incident')?$select=LogicalName");
  ev.note(`Metadata read (EntityDefinitions) as the app user: HTTP ${md.status}${md.ok ? "" : ` — ${md.json?.error?.message?.slice(0, 200)}`}`);
  const sols = ["UnifiedRouting", "OmnichannelChat", "msdyn_CustomerServiceWorkspace"];
  for (const s of sols) {
    const r = await dv.req("GET", `solutions?$select=uniquename,version&$filter=uniquename%20eq%20'${s}'`);
    const v = r.json?.value?.[0]?.version;
    ev.check(`S2-S-${s}`, `Profile capability: solution ${s} installed`, "installed", r.ok ? (v ?? "absent") : `HTTP ${r.status}`, !!v);
  }
  ev.note("App modules are filtered by the caller's app access, so 0 rows is not proof of absence. The workspace is checked through its solution (msdyn_CustomerServiceWorkspace) instead.");

  const key = `benign-${RUN}`;
  const created = await dv.create("accounts", { name: `DL-Spike Benign ${RUN}`, description: marker("spike-benign", RUN, key) });
  ev.own("account", created.accountid, key, "create");
  ev.check("S2-R-01", "Create factory-owned benign record", "201 + id", created.accountid ? "201 + id" : created, !!created.accountid);
  const read = await dv.get(`accounts(${created.accountid})?$select=name,description`);
  ev.check("S2-R-02", "Read back with ownership marker", marker("spike-benign", RUN, key), read.description, read.description === marker("spike-benign", RUN, key));
  const d = await dv.del("accounts", created.accountid);
  const gone = await dv.req("GET", `accounts(${created.accountid})?$select=name`);
  ev.check("S2-R-03", "Delete owned record; it no longer exists", "204 then 404", `${d} then ${gone.status}`, d === 204 && gone.status === 404);
}

// ---------- S3: scenario-owned configuration (create or reuse, update, read back) ----------
type Decision = "create" | "reuse-owned" | "update-owned" | "conflict";
async function ensure(set: string, idField: string, name: string, key: string, filterExtra: string, body: Record<string, unknown>, select: string) {
  const existing = await dv.list(`${set}?$select=${idField},description,${select}&$filter=name%20eq%20'${q(odataStr(name))}'${filterExtra}`);
  if (existing.length > 1) return { decision: "conflict" as Decision, id: null, reason: `${existing.length} records named ${name}` };
  if (existing.length === 1) {
    const e = existing[0];
    if (!owns(e.description)) return { decision: "conflict" as Decision, id: e[idField], reason: "exists without factory ownership marker" };
    return { decision: "reuse-owned" as Decision, id: e[idField] };
  }
  const c = await dv.create(set, { name, description: marker(SCENARIO, RUN, key), ...body });
  ev.own(set, c[idField], key, "create");
  return { decision: "create" as Decision, id: c[idField] };
}

async function s3() {
  const root = await rootBu();
  const agentUpn = env("RETAIL_AGENT_UPN");
  const agent = (await dv.list(`systemusers?$select=systemuserid,fullname&$filter=domainname%20eq%20'${q(odataStr(agentUpn))}'`))[0];
  ev.check("S3-00", "Binding retailAgent resolves to an enabled user", "1 user", agent ? "1 user" : "0", !!agent);

  // Business unit
  const bu = await ensure("businessunits", "businessunitid", NAMES.bu, "bu:retail-demo", "", { "parentbusinessunitid@odata.bind": `/businessunits(${root})` }, "name");
  ev.check("S3-BU-01", "Business unit create-or-reuse via Web API", "create|reuse-owned", bu.decision, bu.decision !== "conflict", bu);
  if (!bu.id || bu.decision === "conflict") return;
  const buDesc = `${marker(SCENARIO, RUN, "bu:retail-demo")} updated`;
  await dv.update("businessunits", bu.id, { description: buDesc });
  const buRead = await dv.get(`businessunits(${bu.id})?$select=description,isdisabled`);
  ev.check("S3-BU-02", "Business unit update-owned and read back", buDesc, buRead.description, buRead.description === buDesc);

  // Owner team in the scenario BU + member from binding
  const team = await ensure("teams", "teamid", NAMES.team, "team:retail-agents", "", { teamtype: 0, "businessunitid@odata.bind": `/businessunits(${bu.id})` }, "name");
  ev.check("S3-TM-01", "Owner team create-or-reuse in scenario BU", "create|reuse-owned", team.decision, team.decision !== "conflict", team);
  if (team.id && team.decision !== "conflict" && agent) {
    const r = await dv.req("POST", `teams(${team.id})/Microsoft.Dynamics.CRM.AddMembersTeam`, { Members: [{ "@odata.type": "Microsoft.Dynamics.CRM.systemuser", systemuserid: agent.systemuserid }] });
    const members = await dv.list(`teams(${team.id})/teammembership_association?$select=systemuserid`);
    ev.check("S3-TM-02", "Add binding user to team (AddMembersTeam), membership readable", true, { http: r.status, members: members.length },
      members.some((m: any) => m.systemuserid === agent.systemuserid), r.ok ? undefined : r.json?.error?.message);
  }

  // Messaging queue for chat
  const queue = await ensure("queues", "queueid", NAMES.queue, "queue:delayed-order", "",
    { "businessunitid@odata.bind": `/businessunits(${bu.id})`, queueviewtype: 1, msdyn_isomnichannelqueue: true, msdyn_queuetype: 192350000 }, "name,msdyn_queuetype");
  ev.check("S3-Q-01", "Unified Routing messaging queue create-or-reuse", "create|reuse-owned", queue.decision, queue.decision !== "conflict", queue);
  if (!queue.id || queue.decision === "conflict") return;
  if (agent) {
    const r = await dv.req("POST", `queues(${queue.id})/queuemembership_association/$ref`, { "@odata.id": `${dv.base}/systemusers(${agent.systemuserid})` });
    const m = await dv.list(`queues(${queue.id})/queuemembership_association?$select=systemuserid`);
    ev.check("S3-Q-02", "Add binding user as queue member", true, { http: r.status, members: m.length }, m.some((x: any) => x.systemuserid === agent.systemuserid),
      r.ok || r.status === 412 ? undefined : r.json?.error?.message);
  }
  const qRead = await dv.get(`queues(${queue.id})?$select=msdyn_queuetype,msdyn_isomnichannelqueue,_msdyn_assignmentinputcontractid_value,msdyn_assignmentstrategy`);
  ev.check("S3-Q-03", "Queue reads back as omnichannel messaging queue", { type: 192350000, omni: true },
    { type: qRead.msdyn_queuetype, omni: qRead.msdyn_isomnichannelqueue, assignmentContract: qRead._msdyn_assignmentinputcontractid_value, strategy: qRead.msdyn_assignmentstrategy },
    qRead.msdyn_queuetype === 192350000 && qRead.msdyn_isomnichannelqueue === true);
  if (!qRead._msdyn_assignmentinputcontractid_value) ev.note("Queue created via API has no assignment input contract; agent offering needs browser verification.");
  else ev.note("Platform auto-provisioned the queue's assignment input contract on API create.");

  // The creating identity is auto-added as a queue member; a service identity must never be offered work.
  const me = (await dv.get("WhoAmI")).UserId;
  const rm = await dv.req("DELETE", `queues(${queue.id})/queuemembership_association(${me})/$ref`);
  const after = await dv.list(`queues(${queue.id})/queuemembership_association?$select=systemuserid`);
  ev.check("S3-Q-04", "Factory app user removed from the auto-added queue membership", false, after.some((x: any) => x.systemuserid === me),
    !after.some((x: any) => x.systemuserid === me), rm.ok || rm.status === 404 ? undefined : rm.json?.error?.message);

  // Cases can only be queued in Entity (records) queues -> separate records queue for the case outcome.
  const cq = await ensure("queues", "queueid", NAMES.caseQueue, "queue:delayed-order-cases", "",
    { "businessunitid@odata.bind": `/businessunits(${bu.id})`, queueviewtype: 1, msdyn_isomnichannelqueue: true, msdyn_queuetype: 192350001 }, "name,msdyn_queuetype");
  ev.check("S3-Q-05", "Unified Routing records (entity) queue for cases create-or-reuse", "create|reuse-owned", cq.decision, cq.decision !== "conflict", cq);
  if (cq.id && cq.decision !== "conflict") {
    await dv.req("DELETE", `queues(${cq.id})/queuemembership_association(${me})/$ref`);
    if (agent) await dv.req("POST", `queues(${cq.id})/queuemembership_association/$ref`, { "@odata.id": `${dv.base}/systemusers(${agent.systemuserid})` });
  }

  // Workstream: decision C (2026-12-02) = manual prerequisite. The factory app user cannot create workstreams (Microsoft's
  // UpdateLiveWorkStreamTemplates plug-in rejects application users; see milestone-0 finding 11). The admin creates it once in
  // the admin center; the factory binds by exact name and validates read-only. It never creates or modifies it.
  const ws = (await dv.list(`msdyn_liveworkstreams?$select=msdyn_liveworkstreamid,msdyn_name,msdyn_streamsource,msdyn_workdistributionmode,_msdyn_defaultqueue_value,statecode&$filter=msdyn_name%20eq%20'${q(NAMES.workstream)}'`));
  if (ws.length !== 1) {
    ev.mark("S3-WS-01", `Admin-created chat workstream '${NAMES.workstream}' exists exactly once`, "manual-evidence-required",
      `Found ${ws.length}. Manual prerequisite: Copilot Service admin center > Workstreams > New: name '${NAMES.workstream}', type Messaging, channel Chat, Push, fallback queue '${NAMES.queue}'.`);
  } else {
    const w = ws[0];
    ev.check("S3-WS-01", `Admin-created chat workstream '${NAMES.workstream}' exists exactly once`, 1, ws.length, true, { id: w.msdyn_liveworkstreamid });
    ev.check("S3-WS-02", "Workstream is live chat, push distribution, active, fallback queue = scenario messaging queue",
      { streamsource: 192360000, workdistributionmode: 192350000, state: 0, defaultQueue: queue.id },
      { streamsource: w.msdyn_streamsource, workdistributionmode: w.msdyn_workdistributionmode, state: w.statecode, defaultQueue: w._msdyn_defaultqueue_value },
      w.msdyn_streamsource === 192360000 && w.msdyn_workdistributionmode === 192350000 && w.statecode === 0 && w._msdyn_defaultqueue_value === queue.id);
    const rc = await dv.list(`msdyn_routingconfigurations?$select=msdyn_name,msdyn_isactiveconfiguration&$filter=_msdyn_liveworkstreamid_value%20eq%20${w.msdyn_liveworkstreamid}`);
    ev.note(`Routing configurations on the workstream: ${rc.length} (${rc.filter((r: any) => r.msdyn_isactiveconfiguration).length} active).`);
  }
  ev.mark("S3-RT-01", "Route-to-queue ruleset authoring through a supported API", "manual-evidence-required",
    "No documented API or schema for msdyn_rulesetdefinition. Single-queue scenarios use the workstream fallback queue (msdyn_defaultqueue); multi-queue rules are a manual prerequisite.");
}

// ---------- S6: case creation + queue assignment ----------
async function s6() {
  const queue = (await dv.list(`queues?$select=queueid,description&$filter=name%20eq%20'${q(NAMES.caseQueue)}'`))[0];
  if (!queue || !owns(queue.description)) { ev.mark("S6-00", "Scenario records queue from S3 exists and is factory-owned", "blocked", queue ?? "absent"); return; }
  const acc = await dv.create("accounts", { name: "DL-Retail Spike Customer Co", description: marker(SCENARIO, RUN, "account:spike-customer") });
  ev.own("account", acc.accountid, "account:spike-customer", "create");
  const con = await dv.create("contacts", { firstname: "Elena", lastname: "Fischer (DL-Spike)", emailaddress1: "elena.fischer@example.com",
    "parentcustomerid_account@odata.bind": `/accounts(${acc.accountid})`, description: marker(SCENARIO, RUN, "contact:elena-fischer") });
  ev.own("contact", con.contactid, "contact:elena-fischer", "create");
  const inc = await dv.create("incidents", { title: "Delayed order DELAY-1001", "customerid_contact@odata.bind": `/contacts(${con.contactid})`,
    description: `${marker(SCENARIO, RUN, "case:DELAY-1001")} orderKey=DELAY-1001` });
  ev.own("incident", inc.incidentid, "case:DELAY-1001", "create");
  ev.check("S6-01", "Case created via Web API with customer contact", "201 + ticketnumber", inc.ticketnumber ? "201 + ticketnumber" : inc, !!inc.incidentid, { ticketnumber: inc.ticketnumber });

  for (const attempt of [1, 2]) {
    const r = await dv.req("POST", `queues(${queue.queueid})/Microsoft.Dynamics.CRM.AddToQueue`, { Target: { "@odata.type": "Microsoft.Dynamics.CRM.incident", incidentid: inc.incidentid } });
    ev.check(`S6-02-${attempt}`, `AddToQueue case -> scenario records queue (attempt ${attempt})`, 200, r.status, r.ok, r.ok ? undefined : r.json?.error?.message);
  }
  const qi = await dv.list(`queueitems?$select=queueitemid,_queueid_value,title&$filter=_objectid_value%20eq%20${inc.incidentid}%20and%20statecode%20eq%200`);
  ev.check("S6-03", "Exactly one active queue item for the case, in the scenario queue (idempotent re-add)", { count: 1, queue: queue.queueid },
    { count: qi.length, queues: qi.map((x: any) => x._queueid_value) }, qi.length === 1 && qi[0]._queueid_value === queue.queueid);
  const c = await dv.get(`incidents(${inc.incidentid})?$select=title,ticketnumber,_customerid_value,description`);
  ev.check("S6-04", "Case fields read back: title, customer, order key", { title: "Delayed order DELAY-1001", customer: con.contactid, orderKey: "DELAY-1001" },
    { title: c.title, customer: c._customerid_value, orderKey: c.description?.includes("orderKey=DELAY-1001") ? "DELAY-1001" : null },
    c.title === "Delayed order DELAY-1001" && c._customerid_value === con.contactid && c.description.includes("orderKey=DELAY-1001"));
  ev.note("Case created by the spike identity, not by the Copilot agent. Agent-created cases depend on S4/S5 (Copilot lifecycle and connector).");
  ev.note("Order key is held in description until DemoLabCore adds dl_ordernumber on incident (Milestone 2).");
}

// ---------- S7: factory-owned-only data reset ----------
const DATA_TABLES = [
  { set: "incidents", id: "incidentid", name: "title" },   // dependency-safe order: children first
  { set: "contacts", id: "contactid", name: "fullname" },
  { set: "accounts", id: "accountid", name: "name" },
];
async function count(set: string): Promise<number> {
  const r = await dv.req("GET", `${set}/$count`);
  return Number(r.json ?? NaN);
}
async function s7() {
  // contains() becomes SQL LIKE where '[' starts a character class: filter on a bracket-free substring, then verify the exact marker client-side.
  const prefix = markerPrefix(SCENARIO).slice(1);
  const selected: Record<string, any[]> = {};
  const before: Record<string, number> = {};
  for (const t of DATA_TABLES) {
    selected[t.set] = (await dv.list(`${t.set}?$select=${t.id},${t.name},description&$filter=contains(description,'${q(odataStr(prefix))}')`))
      .filter(r => owns(r.description)); // double-check client side
    before[t.set] = await count(t.set);
  }
  const impact = Object.fromEntries(DATA_TABLES.map(t => [t.set, selected[t.set].length]));
  ev.check("S7-01", "Impact report: owned records selected by marker, before deletion", "> 0 owned records", impact, Object.values(impact).some(n => n > 0),
    Object.fromEntries(DATA_TABLES.map(t => [t.set, selected[t.set].map(r => r[t.name])])));
  // Safety: configuration tables are never selected by data reset.
  ev.note("Data reset never touches businessunits, teams, queues, or workstreams (configuration is destroy-config only).");
  if (dryRun) { ev.note("Dry run: nothing deleted."); return; }
  for (const t of DATA_TABLES) for (const r of selected[t.set]) { const s = await dv.del(t.set, r[t.id]); ev.own(t.set, r[t.id], "", `delete(${s})`); }
  for (const t of DATA_TABLES) {
    const left = (await dv.list(`${t.set}?$select=${t.id},description&$filter=contains(description,'${q(odataStr(prefix))}')`)).filter(r => owns(r.description)).length;
    const after = await count(t.set);
    const externalBefore = before[t.set] - selected[t.set].length;
    ev.check(`S7-02-${t.set}`, `No owned ${t.set} remain; non-owned count unchanged`, { ownedLeft: 0, external: externalBefore },
      { ownedLeft: left, external: after }, left === 0 && after === externalBefore);
  }
  const queue = (await dv.list(`queues?$select=queueid&$filter=name%20eq%20'${q(NAMES.queue)}'`))[0];
  ev.check("S7-03", "Scenario configuration (queue) survives data reset", "present", queue ? "present" : "absent", !!queue);
}

// S4 verification: runs after the workflow has done pac copilot init -> pack -> solution import -> publish.
// Evidence comes from Dataverse, not from CLI exit codes.
async function s4() {
  const schema = env("AGENT_SCHEMA"), solution = env("AGENT_SOLUTION");
  const sol = (await dv.list(`solutions?$select=uniquename,version,ismanaged,installedon&$filter=uniquename%20eq%20'${q(odataStr(solution))}'`))[0];
  ev.check("S4-01", "Agent solution imported from source", { uniquename: solution, ismanaged: false },
    sol ? { uniquename: sol.uniquename, ismanaged: sol.ismanaged } : null, !!sol && sol.ismanaged === false, sol);
  const bot = (await dv.list(`bots?$select=botid,name,schemaname,statecode,statuscode,publishedon,language,authenticationmode&$filter=schemaname%20eq%20'${q(odataStr(schema))}'`))[0];
  ev.check("S4-02", "Copilot agent exists with the source schema name", schema, bot?.schemaname ?? null, !!bot, bot);
  if (!bot) return;
  const comps = await dv.list(`botcomponents?$select=name,componenttype,schemaname&$filter=_parentbotid_value%20eq%20${bot.botid}`);
  ev.check("S4-03", "Agent components (topics etc.) were provisioned from source", ">0", comps.length, comps.length > 0,
    comps.map((c: any) => `${c.componenttype}:${c.schemaname}`).slice(0, 40));
  const after = process.env.AGENT_PUBLISH_AFTER;
  ev.check("S4-04", "Agent published by this run (publishedon at or after the publish step started)", `>= ${after ?? "?"}`,
    bot.publishedon ?? null, !!bot.publishedon && (!after || Date.parse(bot.publishedon) >= Date.parse(after) - 1000));
  ev.note("Channel readiness (Omnichannel chat channel / handoff to the workstream) is checked separately; publishing alone does not attach a channel.");
}

// S5 connector leg: custom connector deployed from source with Entra OAuth (delegated) and no secret in source or CI.
async function s5c() {
  const display = env("CONNECTOR_DISPLAY_NAME"), clientId = env("CONNECTOR_APP_ID");
  const rows = await dv.list(`connectors?$select=connectorid,name,displayname,connectionparameters,connectorinternalid&$filter=displayname%20eq%20'${q(odataStr(display))}'`);
  ev.check("S5-08", "Admin-owned custom connector exists exactly once in Dataverse (added to a solution)", 1, rows.length, rows.length === 1,
    rows.map((r: any) => ({ id: r.connectorid, name: r.name, internal: r.connectorinternalid })));
  if (rows.length !== 1) return;
  const cp = JSON.parse(rows[0].connectionparameters ?? "{}");
  const oauth = cp?.token?.oAuthSettings ?? {};
  // The portal stores customParameters with different casing (ResourceUri) than the API definition (resourceUri).
  const custom = Object.fromEntries(Object.entries(oauth.customParameters ?? {}).map(([k, v]: [string, any]) => [k.toLowerCase(), v?.value]));
  const audience = `api://${env("MOCK_API_APP_ID")}`;
  ev.check("S5-09", "Connector uses Entra OAuth with the dedicated connector app and the mock API audience",
    { identityProvider: "aad", clientId, resourceUri: audience },
    { identityProvider: oauth.identityProvider, clientId: oauth.clientId, resourceUri: custom.resourceuri },
    oauth.identityProvider === "aad" && oauth.clientId === clientId && custom.resourceuri === audience);
  const fic = oauth.properties?.FederatedIdentityCredentials;
  ev.check("S5-10", "Connector authenticates with a managed identity (federated credential), not a client secret",
    { clientAssertionType: "GenericFederatedIdentityCredential", audience: "api://AzureADTokenExchange" },
    { clientAssertionType: oauth.clientAssertionType ?? null, audience: fic?.Audience ?? null },
    oauth.clientAssertionType === "GenericFederatedIdentityCredential" && fic?.Audience === "api://AzureADTokenExchange");
  ev.mark("S5-10b", "Connection created and consented; Test tab GetOrder(DELAY-1001) returns delayed / 2026-12-05", "manual-evidence-required",
    "Admin creates the connection in the portal (one-time consent). The federated credential on the connector app was added from the connector's issuer/subject.");
  ev.mark("S5-11", "Agent action calls GetOrder(DELAY-1001) and answers with the revised date", "manual-evidence-required",
    "Guided test in the Copilot Studio test pane after S5-10.");
}

// Replication: discover the admin-owned connector's environment-specific identifiers (read-only) and export them as
// binding values for the renderer. Never hard-codes a previous environment's values.
async function bind() {
  const display = env("CONNECTOR_DISPLAY_NAME");
  const me = (await dv.get("WhoAmI")).UserId;
  const rows = await dv.list(`connectors?$select=connectorid,connectorinternalid,_ownerid_value&$filter=displayname%20eq%20'${q(odataStr(display))}'`);
  ev.check("R-01", "Exactly one connector with the scenario display name is visible in Dataverse (admin added it to a solution)", 1, rows.length, rows.length === 1);
  if (rows.length !== 1) return;
  ev.check("R-02", "Connector is admin-owned, not owned by the factory identity (finding 16)", "not factory", rows[0]._ownerid_value === me ? "factory" : "other",
    rows[0]._ownerid_value !== me);
  ev.check("R-03", "Connector API name discovered", "shared_*", rows[0].connectorinternalid ?? null, /^shared_/.test(rows[0].connectorinternalid ?? ""));
  if (process.env.GITHUB_ENV) writeFileSync(process.env.GITHUB_ENV, `CONNECTOR_API_NAME=${rows[0].connectorinternalid}\n`, { flag: "a" });
}

// Replication verification after rendering + pac copilot pack + import + publish in the fresh environment.
async function s8() {
  const schema = env("AGENT_SCHEMA"), connectionId = env("CONNECTION_ID"), apiName = env("CONNECTOR_API_NAME");
  const crs = await dv.list(`connectionreferences?$select=connectionreferencelogicalname,connectionid,connectorid&$filter=startswith(connectionreferencelogicalname,'${q(odataStr(schema))}.')`);
  const cr = crs.find((c: any) => c.connectorid === `/providers/Microsoft.PowerApps/apis/${apiName}`);
  ev.check("R-10", "Connection reference created from source and bound to this environment's connection",
    { connector: apiName, connection: "bound to CONNECTION_ID" }, cr ? { connector: apiName, connection: cr.connectionid === connectionId ? "bound to CONNECTION_ID" : "other/unbound" } : null,
    !!cr && cr.connectionid === connectionId);
  const bot = (await dv.list(`bots?$select=botid,publishedon,configuration&$filter=schemaname%20eq%20'${q(odataStr(schema))}'`))[0];
  ev.check("R-11", "Agent exists in the fresh environment", schema, bot ? schema : null, !!bot);
  if (!bot) return;
  const comps = await dv.list(`botcomponents?$select=schemaname,data&$filter=_parentbotid_value%20eq%20${bot.botid}`);
  const action = comps.find((c: any) => /\.action\./.test(c.schemaname ?? ""));
  ev.check("R-12", "Order tool (connector action) imported, Maker credentials, GetOrder operation",
    { present: true, mode: "Maker", operationId: "GetOrder" },
    { present: !!action, mode: /mode:\s*Maker/.test(action?.data ?? "") ? "Maker" : "other", operationId: /operationId:\s*GetOrder/.test(action?.data ?? "") ? "GetOrder" : "other" },
    !!action && /mode:\s*Maker/.test(action.data ?? "") && /operationId:\s*GetOrder/.test(action.data ?? ""));
  const gpt = comps.find((c: any) => /\.gpt\.default$/.test(c.schemaname ?? ""));
  const cfg = (() => { try { return JSON.parse(bot.configuration ?? "{}"); } catch { return {}; } })();
  ev.check("R-13", "Deterministic MVP settings: web browsing off, ungrounded (model-knowledge) answers off",
    { webBrowsing: false, useModelKnowledge: false },
    { webBrowsing: /webBrowsing:\s*true/.test(gpt?.data ?? "") ? true : false, useModelKnowledge: cfg?.aISettings?.useModelKnowledge ?? null },
    !/webBrowsing:\s*true/.test(gpt?.data ?? "") && cfg?.aISettings?.useModelKnowledge === false);
  const after = process.env.AGENT_PUBLISH_AFTER;
  ev.check("R-14", "Agent published by this run", `>= ${after ?? "?"}`, bot.publishedon ?? null,
    !!bot.publishedon && (!after || Date.parse(bot.publishedon) >= Date.parse(after) - 1000));
  ev.mark("R-15", "Test pane: 'Where is my order DELAY-1001?' answers delayed / revised 5 Dec 2026", "manual-evidence-required",
    "Guided check in Copilot Studio (docs/spikes/replication.md step 9).");
  ev.mark("R-16", "Test pane: an off-topic question ('What is the capital of France?') is not answered from model knowledge", "manual-evidence-required",
    "Guided check. Microsoft notes that disabling ungrounded responses does not guarantee general knowledge is never used.");
}

const spikes: Record<string, () => Promise<void>> = { s1, s2, s3, s4, s5c, s6, s7, bind, s8 };
if (!spikes[spike]) { console.error(`Unknown spike '${spike}'. Use one of: ${Object.keys(spikes).join(", ")}`); process.exit(2); }
try { await spikes[spike](); }
catch (e) {
  const msg = e instanceof DvError ? e.message : String(e);
  ev.mark(`${spike.toUpperCase()}-ERR`, "Unhandled error", "fail", msg);
}
const failed = ev.write();
process.exit(failed ? 1 : 0);
