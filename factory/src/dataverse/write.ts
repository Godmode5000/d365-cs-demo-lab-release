// Allow-listed Dataverse write clients (Milestone 2 Slice 1). Separate classes, not modes of the read-only client.
// Every request is checked against an explicit allowlist BEFORE the token or transport is touched.
//  - SliceOneWriteClient: POST create of accounts/contacts/incidents whose description carries this scenario's v2 marker;
//    AddToQueue of an incident into an allowed (records) queue. No PATCH, no DELETE, no other entity set.
//  - OwnedDataDeleteClient: DELETE of accounts/contacts/incidents by id, only ids passed in from a verified impact set.
import type { Transport, HttpResponse } from "./readonly.ts";
import { markerV2 } from "../plan/marker.ts";

export class WriteNotAllowed extends Error {}
export const SLICE1_CREATE_SETS = ["accounts", "contacts", "incidents"] as const;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Base { url: string; transport: Transport; token: () => Promise<string> }
async function send(b: Base, method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<HttpResponse> {
  return b.transport({ method, url: `${b.url.replace(/\/$/, "")}/api/data/v9.2/${path}`, headers: {
    Authorization: `Bearer ${await b.token()}`, Accept: "application/json", "Content-Type": "application/json", "OData-Version": "4.0", "OData-MaxVersion": "4.0",
    Prefer: "return=representation", ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) } as any);
}

export class SliceOneWriteClient {
  readonly #b: Base; readonly #scenarioId: string; readonly #queues: ReadonlySet<string>;
  constructor(url: string, transport: Transport, token: () => Promise<string>, scenarioId: string, allowedRecordsQueueIds: string[]) {
    this.#b = { url, transport, token }; this.#scenarioId = scenarioId; this.#queues = new Set(allowedRecordsQueueIds.map(q => q.toLowerCase()));
  }
  /** Allowlist check for a create; exposed for zero-write tests. */
  assertCreateAllowed(set: string, key: string, body: Record<string, unknown>): void {
    if (!(SLICE1_CREATE_SETS as readonly string[]).includes(set)) throw new WriteNotAllowed(`create on ${set} is not in Slice 1`);
    if (body.description === undefined || !String(body.description).includes(markerV2(this.#scenarioId, key)))
      throw new WriteNotAllowed(`create on ${set} must carry the v2 ownership marker for '${key}' in the same request`);
    for (const k of Object.keys(body)) if (/^(ownerid|owningbusinessunit|statecode|statuscode)/i.test(k)) throw new WriteNotAllowed(`field ${k} is not allowed in Slice 1`);
  }
  async create(set: string, key: string, body: Record<string, unknown>): Promise<HttpResponse> {
    this.assertCreateAllowed(set, key, body);
    return send(this.#b, "POST", set, body);
  }
  assertAddToQueueAllowed(queueId: string, incidentId: string): void {
    if (!GUID.test(queueId) || !this.#queues.has(queueId.toLowerCase())) throw new WriteNotAllowed("AddToQueue target is not the scenario's records queue");
    if (!GUID.test(incidentId)) throw new WriteNotAllowed("AddToQueue needs an incident id");
  }
  async addToQueue(queueId: string, incidentId: string): Promise<HttpResponse> {
    this.assertAddToQueueAllowed(queueId, incidentId);
    return send(this.#b, "POST", `queues(${queueId})/Microsoft.Dynamics.CRM.AddToQueue`,
      { Target: { "@odata.type": "Microsoft.Dynamics.CRM.incident", incidentid: incidentId } });
  }
}

export class OwnedDataDeleteClient {
  readonly #b: Base; readonly #allowed: ReadonlyMap<string, ReadonlySet<string>>;
  /** `allowed`: entity set -> record ids from the verified impact set. Nothing else can be deleted. */
  constructor(url: string, transport: Transport, token: () => Promise<string>, allowed: Record<string, string[]>) {
    this.#b = { url, transport, token };
    this.#allowed = new Map(Object.entries(allowed).map(([k, v]) => [k, new Set(v.map(x => x.toLowerCase()))]));
  }
  assertDeleteAllowed(set: string, id: string): void {
    if (!(SLICE1_CREATE_SETS as readonly string[]).includes(set)) throw new WriteNotAllowed(`delete on ${set} is not allowed (owned demo data only)`);
    if (!GUID.test(id) || !this.#allowed.get(set)?.has(id.toLowerCase())) throw new WriteNotAllowed("record is not in the verified impact set");
  }
  async delete(set: string, id: string): Promise<HttpResponse> {
    this.assertDeleteAllowed(set, id);
    return send(this.#b, "DELETE", `${set}(${id})`);
  }
}

/** Production transport for the write clients. Only POST and DELETE ever reach it (allowlists above); PATCH/PUT refused. */
export const fetchWriteTransport: Transport = async req => {
  if (!["GET", "POST", "DELETE"].includes(req.method)) throw new WriteNotAllowed(`HTTP ${req.method} is not allowed in Slice 1`);
  const res = await fetch(req.url, { method: req.method, headers: req.headers, body: req.body });
  const text = await res.text();
  let json: any; try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
  return { status: res.status, json };
};
