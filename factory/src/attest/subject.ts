// Attestation subjects (Milestone 2 Slice 3). An owner attestation is bound to an HMAC hash of the observed subject, so
// any relevant change makes it stale:
//  - connector (V-CN-03): the connector's internal name, auth settings (connectionparameters), API definition and policy
//    templates, and the CONNECTION_ID binding used by the Test tab;
//  - agent (V-AG-02, V-AG-03): the agent's configuration, publish time and state, every component's content (instructions,
//    topics, tools), the connection references of its tool connector, and the connector subject hash.
// Read-only (GET via ReadOnlyDataverse). Raw material never leaves this module: only the keyed hash, the key id and a
// small non-identifying fact summary are returned. Keyed with DL_BINDING_FINGERPRINT_KEY so low-entropy material cannot
// be confirmed by guessing.
import { createHash, createHmac } from "node:crypto";
import { odata, type ReadOnlyDataverse } from "../dataverse/readonly.ts";
import { canonicalJson } from "../hash/canonical.ts";
import { keyIdOf, parseFingerprintKey } from "../hash/fingerprint.ts";

export type SubjectKind = "connector" | "agent";
export interface SubjectFacts { auth?: "entra-managed-identity" | "other"; definitionPresent?: boolean; published?: boolean; components?: number; tools?: number;
  toolCredentials?: "maker" | "not-maker"; useModelKnowledge?: boolean | null; connectionReferences?: number }
export interface Subject { kind: SubjectKind; hash: string; keyId: string; facts: SubjectFacts }
export interface Subjects { connector: Subject | null; agent: Subject | null; problems: string[] }

const PURPOSE = "dl-attestation-subject-v1";
const sha = (s: unknown) => createHash("sha256").update(typeof s === "string" ? s : JSON.stringify(s ?? null), "utf8").digest("hex");

/** Which subject a manual validation attests (by its target), or null if the target has no attestable subject. */
export function subjectKindOf(scenario: any, validationId: string): SubjectKind | null {
  const v = (scenario.validations ?? []).find((x: any) => x.id === validationId);
  if (!v || v.kind !== "manual") return null;
  if (scenario.resources.connector?.key === v.target) return "connector";
  if (scenario.resources.agent?.key === v.target) return "agent";
  return null;
}

export async function readSubjects(dv: ReadOnlyDataverse, i: { scenario: any; githubEnvironment: string; connectionId: string | undefined; fingerprintKey: string | undefined }): Promise<Subjects> {
  const key = parseFingerprintKey(i.fingerprintKey); // fails closed (BindingKeyError) without a valid key
  const keyId = keyIdOf(key);
  const problems: string[] = [];
  const hmac = (kind: SubjectKind, material: unknown) => `hmac-sha256:${createHmac("sha256", key).update(canonicalJson({
    purpose: PURPOSE, scenarioId: i.scenario.id, githubEnvironment: i.githubEnvironment, kind, material }), "utf8").digest("hex")}`;
  const r = i.scenario.resources;

  // Connector
  let connector: Subject | null = null, apiName: string | null = null;
  if (r.connector) {
    const rows = await dv.list(`connectors?$select=connectorid,connectorinternalid,connectionparameters,openapidefinition,policytemplateinstances&$filter=displayname eq '${odata(r.connector.displayName)}'`);
    if (rows.length !== 1) problems.push(`connector found ${rows.length} times`);
    else if (!i.connectionId) problems.push("CONNECTION_ID binding not provided");
    else {
      const c = rows[0];
      apiName = c.connectorinternalid ?? null;
      let oauth: any = {};
      try { oauth = JSON.parse(c.connectionparameters ?? "{}")?.token?.oAuthSettings ?? {}; } catch { oauth = {}; }
      const mi = oauth.identityProvider === "aad" && oauth.clientAssertionType === "GenericFederatedIdentityCredential";
      connector = { kind: "connector", keyId, facts: { auth: mi ? "entra-managed-identity" : "other", definitionPresent: !!c.openapidefinition },
        hash: hmac("connector", { connectorId: String(c.connectorid).toLowerCase(), apiName, connectionParameters: sha(c.connectionparameters),
          definition: sha(c.openapidefinition), policies: sha(c.policytemplateinstances), connectionId: i.connectionId.toLowerCase() }) };
    }
  }

  // Agent
  let agent: Subject | null = null;
  if (r.agent) {
    const bots = await dv.list(`bots?$select=botid,schemaname,configuration,publishedon,statecode,statuscode&$filter=name eq '${odata(r.agent.displayName)}'`);
    if (bots.length !== 1) problems.push(`agent found ${bots.length} times`);
    else if (r.connector && !connector) problems.push("agent tool connector subject unavailable");
    else {
      const b = bots[0];
      const comps = await dv.list(`botcomponents?$select=schemaname,componenttype,data&$filter=_parentbotid_value eq ${b.botid}`);
      const components = comps.map((c: any) => ({ schemaName: c.schemaname ?? "", type: c.componenttype ?? null, data: sha(c.data ?? "") }))
        .sort((x: any, y: any) => (x.schemaName < y.schemaName ? -1 : x.schemaName > y.schemaName ? 1 : 0));
      const refs = apiName
        ? (await dv.list(`connectionreferences?$select=connectionreferencelogicalname,connectionid,statecode&$filter=connectorid eq '/providers/Microsoft.PowerApps/apis/${odata(apiName)}'`))
          .map((x: any) => ({ name: x.connectionreferencelogicalname ?? "", connection: String(x.connectionid ?? "").toLowerCase(), state: x.statecode ?? null }))
          .sort((x: any, y: any) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0))
        : [];
      const tools = comps.filter((c: any) => /\.action\./.test(c.schemaname ?? ""));
      let cfg: any = {};
      try { cfg = JSON.parse(b.configuration ?? "{}"); } catch { cfg = {}; }
      agent = { kind: "agent", keyId,
        facts: { published: !!b.publishedon, components: comps.length, tools: tools.length,
          toolCredentials: tools.length && tools.every((t: any) => /mode:\s*Maker/.test(t.data ?? "")) ? "maker" : "not-maker",
          useModelKnowledge: typeof cfg?.aISettings?.useModelKnowledge === "boolean" ? cfg.aISettings.useModelKnowledge : null, connectionReferences: refs.length },
        hash: hmac("agent", { botId: String(b.botid).toLowerCase(), schemaName: b.schemaname, configuration: sha(b.configuration), publishedOn: b.publishedon ?? null,
          state: b.statecode ?? null, status: b.statuscode ?? null, components, connectionReferences: refs, connector: connector?.hash ?? null }) };
    }
  }
  return { connector, agent, problems };
}
