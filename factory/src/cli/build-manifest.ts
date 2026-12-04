// Authoring helper (local or CI, no environment access): writes package.manifest.json for a scenario package.
// Usage: node factory/src/cli/build-manifest.ts scenarios/<id>
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileSha256, listFiles, MANIFEST } from "../schema/package.ts";

export function roleFor(path: string): string {
  if (path === "scenario.json") return "scenario";
  if (path.startsWith("agent/")) return "agent-source";
  if (path.startsWith("connector/")) return "connector-definition";
  if (path === "deploymentSettings.template.json") return "deployment-settings-template";
  if (path.endsWith(".md")) return "documentation";
  throw new Error(`No package role for ${path}`);
}

export function buildManifest(dir: string) {
  return {
    $schema: "../../schemas/package.schema.json",
    schemaVersion: "1.0",
    scenario: "scenario.json",
    factory: { minVersion: "0.1.0" },
    files: listFiles(dir).filter(p => p !== MANIFEST).map(path => ({ path, role: roleFor(path), sha256: fileSha256(join(dir, path)) })),
  };
}

const dir = process.argv[2];
if (dir && process.argv[1]?.endsWith("build-manifest.ts")) {
  writeFileSync(join(dir, MANIFEST), JSON.stringify(buildManifest(dir), null, 2) + "\n");
  console.log(`Wrote ${join(dir, MANIFEST)}`);
}
