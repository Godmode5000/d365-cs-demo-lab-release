// Read-only Dataverse client (WP4, owner refinement 3). Proof of read-only behaviour is in code:
//  - the only public operations are GETs (no create/update/delete/associate/action methods exist);
//  - an HTTP-method guard throws BEFORE the transport is called for any method other than GET;
//  - the transport is injected, so tests can record every request with a test double.

export interface HttpRequest { method: string; url: string; headers: Record<string, string>; body?: string }
export interface HttpResponse { status: number; json: any }
export type Transport = (req: HttpRequest) => Promise<HttpResponse>;

export class ReadOnlyViolation extends Error {}
export class DataverseReadError extends Error {
  readonly status: number;
  constructor(status: number, what: string) { super(`Dataverse read failed (${status}) for ${what}`); this.status = status; }
}

/** OData string literal: single quotes doubled, then URL-encoded. */
export const odata = (s: string) => encodeURIComponent(s.replace(/'/g, "''")).replace(/'/g, "%27");

export class ReadOnlyDataverse {
  readonly #base: string;
  readonly #transport: Transport;
  readonly #token: () => Promise<string>;

  constructor(environmentUrl: string, transport: Transport, token: () => Promise<string>) {
    this.#base = `${environmentUrl.replace(/\/$/, "")}/api/data/v9.2/`;
    this.#transport = transport;
    this.#token = token;
  }

  /** The method guard. Exposed so tests can prove that non-GET methods are refused before any I/O. */
  static assertReadOnly(method: string): void {
    if (method !== "GET") throw new ReadOnlyViolation(`Read-only client refuses HTTP ${method}`);
  }

  async #send(method: string, path: string): Promise<HttpResponse> {
    ReadOnlyDataverse.assertReadOnly(method); // before token acquisition and before the transport
    return this.#transport({ method, url: this.#base + path, headers: {
      Authorization: `Bearer ${await this.#token()}`, Accept: "application/json", "OData-Version": "4.0", "OData-MaxVersion": "4.0" } });
  }

  /** GET returning the raw status (used where 403 means "present but not readable"). */
  async probe(path: string): Promise<HttpResponse> { return this.#send("GET", path); }

  async get(path: string): Promise<any> {
    const r = await this.#send("GET", path);
    if (r.status < 200 || r.status >= 300) throw new DataverseReadError(r.status, path.split("?")[0]);
    return r.json;
  }

  async list(path: string): Promise<any[]> { return (await this.get(path))?.value ?? []; }

  async whoAmI(): Promise<{ UserId: string }> { return this.get("WhoAmI"); }
}

/** Production transport (fetch). Never used by tests. */
export const fetchTransport: Transport = async req => {
  ReadOnlyDataverse.assertReadOnly(req.method); // defence in depth at the transport boundary
  const res = await fetch(req.url, { method: req.method, headers: req.headers });
  const text = await res.text();
  let json: any = undefined;
  try { json = text ? JSON.parse(text) : undefined; } catch { json = undefined; }
  return { status: res.status, json };
};
