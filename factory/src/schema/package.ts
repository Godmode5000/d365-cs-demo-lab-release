// Scenario package validation: manifest schema, per-file content hashes, no unlisted files, scenario validity.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, extname, sep } from "node:path";
import { validateSchema } from "./validator.ts";
import { validateScenario, loadJson, type ScenarioIssue } from "./scenario.ts";
import { findEnvironmentValues } from "./environment-values.ts";
import { validateAgentSource } from "./agent-source.ts";

export const MANIFEST = "package.manifest.json";
const TEXT = new Set([".json", ".yml", ".yaml", ".md", ".txt", ".xml"]);

/** SHA-256 of a package file. Text files are hashed after CRLF->LF normalisation so the hash is platform-independent (ADR 0002). */
export function fileSha256(path: string): string {
  const raw = readFileSync(path);
  const bytes = TEXT.has(extname(path).toLowerCase()) ? Buffer.from(raw.toString("utf8").replace(/\r\n/g, "\n"), "utf8") : raw;
  return createHash("sha256").update(bytes).digest("hex");
}

/** All files under `root`, as sorted forward-slash paths relative to `root`. */
export function listFiles(root: string, dir = root): string[] {
  return readdirSync(dir).flatMap(n => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? listFiles(root, p) : [relative(root, p).split(sep).join("/")];
  }).sort();
}

export function validatePackage(dir: string, contract?: any): ScenarioIssue[] {
  const issues: ScenarioIssue[] = [];
  const manifest: any = loadJson(join(dir, MANIFEST));
  const schema = validateSchema("package", manifest);
  issues.push(...schema.issues.map(i => ({ path: `${MANIFEST}${i.path}`, rule: `schema:${i.keyword}`, message: i.message })));
  issues.push(...findEnvironmentValues(manifest).map(f => ({ path: `${MANIFEST}${f.path}`, rule: `environment-value:${f.rule}`, message: "environment-specific value in source" })));
  if (!schema.valid) return issues;

  const listed = new Map<string, any>(manifest.files.map((f: any) => [f.path, f]));
  const present = listFiles(dir).filter(p => p !== MANIFEST);
  for (const p of present) if (!listed.has(p)) issues.push({ path: p, rule: "package:unlisted-file", message: "file is not listed in the manifest" });
  for (const [p, f] of listed) {
    if (!present.includes(p)) { issues.push({ path: p, rule: "package:missing-file", message: "listed file does not exist" }); continue; }
    if (fileSha256(join(dir, p)) !== f.sha256) issues.push({ path: p, rule: "package:hash-mismatch", message: "sha256 does not match file content" });
  }
  issues.push(...validateAgentSource(dir, manifest.files.filter((f: any) => present.includes(f.path))));
  if (!listed.has(manifest.scenario) || listed.get(manifest.scenario).role !== "scenario")
    issues.push({ path: `${MANIFEST}/scenario`, rule: "package:scenario-role", message: "scenario.json must be listed with role 'scenario'" });
  else issues.push(...validateScenario(loadJson(join(dir, manifest.scenario)), contract).map(i => ({ ...i, path: `scenario.json${i.path}` })));
  return issues;
}
