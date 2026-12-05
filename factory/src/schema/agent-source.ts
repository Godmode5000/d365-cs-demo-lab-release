// Owner correction (pre-WP3): agent source (.mcs.yml), the connector definition and the deployment-settings template are
// scanned like every other source file. Template GUIDs and URLs are NOT blanket-exempt: each exception must be listed with
// provenance in contracts/agent-source-allowlist.json. Generated platform state (publishedOn) is removed, not committed.
import { readFileSync } from "node:fs";
import { join, extname } from "node:path";
import { REPO_ROOT, validateSchema } from "./validator.ts";
import { scanString } from "./environment-values.ts";

export interface AgentSourceIssue { path: string; rule: string; message: string }
const GUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const ZERO_GUID = "00000000-0000-0000-0000-000000000000";
const URL = /\bhttps?:\/\/[^\s"'<>)]+/gi;
const TOKEN = /__([A-Z][A-Z0-9_]*)__/g;
const BINARY_OK = new Set([".png"]);
const TEXT = new Set([".yml", ".yaml", ".json", ".md", ".xml", ".txt"]);

export function loadAllowlist(path = join(REPO_ROOT, "contracts", "agent-source-allowlist.json")): any {
  const doc = JSON.parse(readFileSync(path, "utf8").replace(/^﻿/, ""));
  const r = validateSchema("agent-allowlist", doc);
  if (!r.valid) throw new Error(`Agent-source allowlist invalid: ${JSON.stringify(r.issues)}`);
  return doc;
}

/** Validates one agent-source file's text. `rel` is the package-relative path. */
export function scanAgentText(rel: string, text: string, allow: any): AgentSourceIssue[] {
  const issues: AgentSourceIssue[] = [];
  const add = (rule: string, message: string) => issues.push({ path: rel, rule: `agent-source:${rule}`, message });
  for (const key of allow.generatedStateKeys as string[]) {
    if (new RegExp(`^\\s*"?${key}"?\\s*:`, "m").test(text)) add("generated-state", `'${key}' is generated platform state; remove it (npm run sanitize:agent)`);
  }
  const placeholders = new Set<string>(allow.placeholders);
  for (const m of text.matchAll(TOKEN)) if (!placeholders.has(m[1])) add("unknown-placeholder", `placeholder __${m[1]}__ is not allowlisted`);
  const guidOk = (g: string) => g === ZERO_GUID || allow.guids.some((e: any) => e.value === g.toLowerCase() && e.files.includes(rel));
  for (const m of text.matchAll(GUID)) if (!guidOk(m[0])) add("guid", `GUID ${m[0].slice(0, 4)}… is not allowlisted for this file`);
  for (const m of text.matchAll(URL)) {
    if (!allow.urlPrefixes.some((u: any) => m[0].startsWith(u.prefix))) add("url", `URL ${m[0].slice(0, 12)}… is not allowlisted`);
  }
  // Remaining environment rules (hosts, org names, connection ids, connector API names, UPNs, e-mail), placeholders removed
  // first so tokens such as __CONNECTION_ID__ are not mistaken for values. GUIDs and URLs were checked above.
  const stripped = text.replace(TOKEN, "TOKEN").replace(URL, "URL");
  for (const f of scanString(stripped, rel, ["guid"])) add(f.rule, `environment-specific value (${f.excerpt})`);
  return issues;
}

/** Validates every agent-source-like file of a package. */
export function validateAgentSource(dir: string, files: { path: string; role: string }[], allow = loadAllowlist()): AgentSourceIssue[] {
  const roles = new Set(["agent-source", "connector-definition", "deployment-settings-template"]);
  const issues: AgentSourceIssue[] = [];
  for (const f of files.filter(f => roles.has(f.role))) {
    const ext = extname(f.path).toLowerCase();
    if (BINARY_OK.has(ext)) continue;
    if (!TEXT.has(ext)) { issues.push({ path: f.path, rule: "agent-source:file-type", message: `file type ${ext || "(none)"} is not allowed in agent source` }); continue; }
    issues.push(...scanAgentText(f.path, readFileSync(join(dir, f.path), "utf8"), allow));
  }
  return issues;
}

/** Removes generated platform state from agent source text (idempotent). */
export function sanitizeAgentText(text: string, allow: any): string {
  let out = text;
  for (const key of allow.generatedStateKeys as string[]) out = out.replace(new RegExp(`^[ \\t]*${key}:.*(\\r?\\n|$)`, "gm"), "");
  return out;
}
