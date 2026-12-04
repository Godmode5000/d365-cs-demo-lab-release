// Milestone 0 spike support code. Spike-grade on purpose: Milestone 1 replaces it with automation/.
// Runs only on GitHub-hosted runners after azure/login (OIDC). The token stays in process memory and is never logged.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

export type Status = "pass" | "fail" | "blocked" | "manual-evidence-required" | "not-run" | "technical-spike-required";
// Aggregate conclusion, scoped. A spike proves one capability and can at most be "spike-complete". Only a complete
// scenario validation may ever conclude "demo-ready". Manual evidence never silently counts as automated proof.
export type Scope = "spike" | "scenario-validation";
export type Conclusion = "fail" | "incomplete"
  | "spike-complete-with-manual-evidence" | "spike-complete"
  | "demo-ready-with-manual-evidence" | "demo-ready";
export interface Verdict { scope: Scope; conclusion: Conclusion; failing: string[]; remaining: string[]; manual: string[] }

/** Pure aggregation rule (unit-tested): fail > incomplete (blocked / not-run / technical-spike-required) > manual evidence > ready. */
export function conclude(assertions: Pick<Assertion, "id" | "status" | "description">[], scope: Scope = "spike"): Verdict {
  const ids = (...st: Status[]) => assertions.filter(a => st.includes(a.status)).map(a => `${a.id} (${a.status}): ${a.description}`);
  const failing = ids("fail");
  const remaining = ids("blocked", "not-run", "technical-spike-required");
  const manual = ids("manual-evidence-required");
  const ready = scope === "scenario-validation" ? "demo-ready" : "spike-complete";
  const conclusion: Conclusion = assertions.length === 0 ? "incomplete"
    : failing.length ? "fail" : remaining.length ? "incomplete" : manual.length ? `${ready}-with-manual-evidence` : ready;
  if (assertions.length === 0) remaining.push("No assertions were recorded.");
  return { scope, conclusion, failing, remaining, manual };
}
export interface Assertion { id: string; description: string; expected: unknown; actual: unknown; status: Status; evidence?: unknown; at: string }

export const env = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
};

export class Dataverse {
  readonly url: string;
  readonly base: string;
  private token: string;
  constructor(url: string) {
    this.url = url;
    this.base = `${url.replace(/\/$/, "")}/api/data/v9.2`;
    // az runs after azure/login with OIDC; no secret exists anywhere.
    this.token = execFileSync("az", ["account", "get-access-token", "--resource", url, "--query", "accessToken", "-o", "tsv"],
      { encoding: "utf8", shell: process.platform === "win32" }).trim();
    if (!this.token) throw new Error("Could not obtain a Dataverse token from the OIDC session");
  }
  async req(method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
    const res = await fetch(path.startsWith("http") ? path : `${this.base}/${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`, Accept: "application/json", "Content-Type": "application/json",
        "OData-Version": "4.0", "OData-MaxVersion": "4.0",
        Prefer: 'return=representation,odata.include-annotations="OData.Community.Display.V1.FormattedValue"', ...extra,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: any = undefined;
    try { json = text ? JSON.parse(text) : undefined; } catch { json = { raw: text.slice(0, 500) }; }
    return { status: res.status, ok: res.ok, json, entityId: res.headers.get("OData-EntityId") };
  }
  async get(path: string) { const r = await this.req("GET", path); if (!r.ok) throw new DvError("GET", path, r); return r.json; }
  async list(path: string): Promise<any[]> { return (await this.get(path)).value; }
  async create(set: string, body: unknown): Promise<any> { const r = await this.req("POST", set, body); if (!r.ok) throw new DvError("POST", set, r); return r.json; }
  async update(set: string, id: string, body: unknown) { const r = await this.req("PATCH", `${set}(${id})`, body, { "If-Match": "*" }); if (!r.ok) throw new DvError("PATCH", set, r); return r.json; }
  async del(set: string, id: string) { const r = await this.req("DELETE", `${set}(${id})`); if (!r.ok && r.status !== 404) throw new DvError("DELETE", set, r); return r.status; }
}

export class DvError extends Error {
  readonly r: { status: number; json: any };
  constructor(method: string, path: string, r: { status: number; json: any }) {
    super(`${method} ${path.split("?")[0]} -> ${r.status}: ${r.json?.error?.message ?? JSON.stringify(r.json).slice(0, 300)}`);
    this.r = r;
  }
}

export const q = (s: string) => encodeURIComponent(s).replace(/'/g, "%27");
export const odataStr = (s: string) => s.replace(/'/g, "''");

// Binding values that identify a tenant, environment, identity or person. Evidence may become public, so these are
// replaced by <NAME> before anything is written (artifacts, step summary).
export const REDACTED_BINDINGS = ["DATAVERSE_URL", "AZURE_TENANT_ID", "AZURE_CLIENT_ID", "AZURE_SUBSCRIPTION_ID", "MOCK_API_APP_ID",
  "CONNECTOR_APP_ID", "RETAIL_AGENT_UPN", "CONNECTION_ID", "CONNECTOR_API_NAME", "MOCK_API_BASE_URL"] as const;

/** Replaces every occurrence of each bound value (case-insensitive) with <NAME>. Values shorter than 6 chars are ignored. */
export function redact(text: string, values: Record<string, string | undefined> = process.env): string {
  const pairs = REDACTED_BINDINGS.map(n => [n, values[n]] as const).filter(([, v]) => !!v && v.length >= 6)
    .sort((a, b) => b[1]!.length - a[1]!.length);
  for (const [name, v] of pairs) {
    const variants = new Set([v!, v!.replace(/\/$/, ""), v!.replace(/^https?:\/\//, "").replace(/\/$/, "")]);
    for (const x of variants) text = text.replace(new RegExp(x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), `<${name}>`);
  }
  return text;
}

export class Evidence {
  readonly assertions: Assertion[] = [];
  readonly notes: string[] = [];
  readonly ledger: { table: string; id: string; key: string; action: string }[] = [];
  readonly spike: string;
  readonly meta: Record<string, unknown>;
  constructor(spike: string, meta: Record<string, unknown>) { this.spike = spike; this.meta = meta; }
  check(id: string, description: string, expected: unknown, actual: unknown, ok: boolean, evidence?: unknown) {
    const a: Assertion = { id, description, expected, actual, status: ok ? "pass" : "fail", evidence, at: new Date().toISOString() };
    this.assertions.push(a);
    console.log(`[${a.status.toUpperCase()}] ${id}: ${description}`);
    return ok;
  }
  mark(id: string, description: string, status: Status, detail: unknown) {
    this.assertions.push({ id, description, expected: null, actual: detail, status, at: new Date().toISOString() });
    console.log(`[${status.toUpperCase()}] ${id}: ${description}`);
  }
  note(s: string) { this.notes.push(s); console.log(`  note: ${s}`); }
  own(table: string, id: string, key: string, action: string) { this.ledger.push({ table, id, key, action }); }
  /** Writes evidence JSON/Markdown and returns the number of failing (fail/blocked) assertions for the process exit code. */
  write(dir = "evidence") {
    mkdirSync(dir, { recursive: true });
    const v = conclude(this.assertions, "spike");
    const out = { spike: this.spike, ...this.meta, finishedAt: new Date().toISOString(), scope: v.scope, conclusion: v.conclusion,
      failing: v.failing, remaining: v.remaining, manualEvidenceRequired: v.manual, assertions: this.assertions, notes: this.notes, ledger: this.ledger };
    writeFileSync(`${dir}/${this.spike}.json`, redact(JSON.stringify(out, null, 2)));
    const list = (title: string, xs: string[]) => xs.length ? [`### ${title}`, ...xs.map(x => `- ${x}`), ""] : [];
    const md = [`# Spike ${this.spike}: ${v.conclusion.toUpperCase()} (scope: ${v.scope})`, "", ...Object.entries(this.meta).map(([k, v]) => `- **${k}:** ${v}`), "",
      ...list("Failing", v.failing), ...list("Remaining before this spike is complete", v.remaining), ...list("Needs manual evidence", v.manual),
      "| ID | Status | Description | Expected | Actual |", "|---|---|---|---|---|",
      ...this.assertions.map(a => `| ${a.id} | ${a.status} | ${a.description} | \`${JSON.stringify(a.expected)}\` | \`${JSON.stringify(a.actual).slice(0, 200)}\` |`),
      "", "## Notes", ...this.notes.map(n => `- ${n}`), "", "## Ownership ledger", ...this.ledger.map(l => `- ${l.action} ${l.table} ${l.key} \`${l.id}\``)].join("\n");
    writeFileSync(`${dir}/${this.spike}.md`, redact(md));
    if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, redact(md) + "\n", { flag: "a" });
    return this.assertions.filter(a => a.status === "fail" || a.status === "blocked").length;
  }
}

// Ownership marker. Milestone 2 replaces it with dl_ columns and dl_factoryownership; the description marker exists only for the spikes.
export const SCENARIO = "retail-delayed-order-chat";
export const marker = (scenario: string, run: string, key: string) => `[dl-factory scenario=${scenario} run=${run} key=${key}]`;
export const markerPrefix = (scenario: string) => `[dl-factory scenario=${scenario} `;
