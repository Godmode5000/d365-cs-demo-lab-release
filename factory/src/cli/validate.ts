// Validates the binding contract, every profile and every scenario package. Exit 1 on any issue. No environment access.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT, validateSchema } from "../schema/validator.ts";
import { loadContract, loadJson } from "../schema/scenario.ts";
import { validatePackage } from "../schema/package.ts";

let bad = 0;
const report = (what: string, issues: { path: string; rule?: string; keyword?: string; message: string }[]) => {
  if (!issues.length) { console.log(`ok   ${what}`); return; }
  bad += issues.length;
  for (const i of issues) console.log(`FAIL ${what} ${i.path} [${i.rule ?? i.keyword}] ${i.message}`);
};
const contract = loadContract();
report("contracts/environment-bindings.json", []);
for (const f of readdirSync(join(REPO_ROOT, "profiles"))) report(`profiles/${f}`, validateSchema("profile", loadJson(join(REPO_ROOT, "profiles", f))).issues);
for (const s of readdirSync(join(REPO_ROOT, "scenarios"))) report(`scenarios/${s}`, validatePackage(join(REPO_ROOT, "scenarios", s), contract));
process.exit(bad ? 1 : 0);
