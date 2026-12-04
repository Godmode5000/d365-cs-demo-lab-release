// Authoring helper: removes generated platform state (allowlist.generatedStateKeys) from a package's .mcs.yml files.
// Usage: node factory/src/cli/sanitize-agent.ts scenarios/<id>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { listFiles } from "../schema/package.ts";
import { loadAllowlist, sanitizeAgentText } from "../schema/agent-source.ts";

const dir = process.argv[2];
if (dir && process.argv[1]?.endsWith("sanitize-agent.ts")) {
  const allow = loadAllowlist();
  for (const rel of listFiles(dir).filter(p => p.endsWith(".mcs.yml"))) {
    const p = join(dir, rel), before = readFileSync(p, "utf8"), after = sanitizeAgentText(before, allow);
    if (after !== before) { writeFileSync(p, after); console.log(`sanitized ${rel}`); }
  }
}
