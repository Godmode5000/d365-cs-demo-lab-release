// Owner refinement 2: scenario/package source must not contain ENVIRONMENT-BINDING values, while ordinary business
// content (fictional customers, queue names, order numbers, case titles) stays valid. Environment values are referenced
// by binding name only. This check complements JSON Schema, which cannot express a rule over every string.

export interface EnvironmentValueFinding { path: string; rule: string; excerpt: string }

interface Rule { id: string; pattern: RegExp; allow?: RegExp; explain: string }

// Reserved documentation/test domains (RFC 2606 / RFC 6761). Fictional e-mail addresses must use one of these.
const RESERVED_EMAIL_DOMAIN = /@([a-z0-9-]+\.)*(example\.(com|org|net)|example|test|invalid)$/i;

export const RULES: readonly Rule[] = [
  { id: "dataverse-url", pattern: /\b[a-z0-9-]+\.crm\d*\.dynamics\.com\b/i, allow: /\b(example|contoso)\.crm\d*\.dynamics\.com\b/i,
    explain: "Dataverse environment host; reference the DATAVERSE_URL binding instead" },
  { id: "dataverse-org-name", pattern: /\borg[0-9a-f]{8}\b/, explain: "Dataverse organization unique name" },
  { id: "guid", pattern: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i, allow: /^0{8}-0{4}-0{4}-0{4}-0{12}$/,
    explain: "GUIDs identify tenant/environment records; use keys and bindings" },
  { id: "connection-id", pattern: /\b[0-9a-f]{32}\b/i, explain: "Power Platform connection IDs are environment-specific (CONNECTION_ID binding)" },
  { id: "connector-api-name", pattern: /\bshared_[a-z0-9-]+-[0-9a-f]{10,}/i, explain: "Connector API names are environment-specific (CONNECTOR_API_NAME binding)" },
  { id: "tenant-upn", pattern: /@[a-z0-9-]+\.onmicrosoft\.com\b/i, explain: "Tenant user principal names are personal/tenant data (RETAIL_AGENT_UPN binding)" },
  { id: "azure-host", pattern: /\b[a-z0-9-]+\.(azurewebsites\.net|blob\.core\.windows\.net|vault\.azure\.net|azure-api\.net)\b/i,
    explain: "Azure resource hosts are environment-specific (discovered binding)" },
  { id: "non-reserved-email", pattern: /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/i, allow: RESERVED_EMAIL_DOMAIN,
    explain: "Fictional e-mail addresses must use a reserved domain such as example.com" },
];

/** JSON paths whose values are content hashes, not environment values. */
const HASH_FIELD = /\/(sha256|packageHash|planHash|observedHash|fingerprint)$/;

/** Scans one string with every rule (optionally skipping some). Findings carry only a short excerpt, never the value. */
export function scanString(text: string, path: string, skip: readonly string[] = []): EnvironmentValueFinding[] {
  const out: EnvironmentValueFinding[] = [];
  for (const r of RULES) {
    if (skip.includes(r.id)) continue;
    const re = new RegExp(r.pattern.source, r.pattern.flags.includes("g") ? r.pattern.flags : r.pattern.flags + "g");
    for (const m of text.matchAll(re)) {
      if (r.allow && r.allow.test(m[0])) continue;
      out.push({ path: path || "/", rule: r.id, excerpt: `${m[0].slice(0, 4)}…` });
    }
  }
  return out;
}

export function findEnvironmentValues(doc: unknown, path = ""): EnvironmentValueFinding[] {
  if (typeof doc === "string") return HASH_FIELD.test(path) ? [] : scanString(doc, path);
  if (Array.isArray(doc)) return doc.flatMap((v, i) => findEnvironmentValues(v, `${path}/${i}`));
  if (doc && typeof doc === "object") return Object.entries(doc).flatMap(([k, v]) => findEnvironmentValues(v, `${path}/${k}`));
  return [];
}
