// Regenerates the committed example plans and example evidence reports (golden files). Usage: npm run test:update-golden
import { writeFileSync, mkdirSync } from "node:fs";
import { buildPlan } from "../../factory/src/plan/plan.ts";
import { createReport, renderMarkdown } from "../../factory/src/evidence/report.ts";
import { loadContract } from "../../factory/src/schema/scenario.ts";
import { inputs, observed, SYNTHETIC_BINDINGS } from "./plan-helpers.ts";
import { preflightCurrentSandbox, preflightAfterFix } from "./evidence-helpers.ts";

for (const name of ["m0-sandbox", "empty"]) {
  const plan = buildPlan(inputs({ observed: observed(name) }));
  writeFileSync(`tests/fixtures/plan/expected-${name}.plan.json`, JSON.stringify(plan, null, 2) + "\n");
  console.log(`expected-${name}.plan.json  planHash=${plan.planHash}  executable=${plan.executable}`);
}
mkdirSync("tests/fixtures/evidence", { recursive: true });
const secrets = { contract: loadContract(), bindingValues: SYNTHETIC_BINDINGS };
for (const [name, input] of [["preflight-current-sandbox", preflightCurrentSandbox()], ["preflight-after-fix", preflightAfterFix()]] as const) {
  const r = createReport(input, secrets);
  writeFileSync(`tests/fixtures/evidence/${name}.json`, JSON.stringify(r, null, 2) + "\n");
  writeFileSync(`tests/fixtures/evidence/${name}.md`, renderMarkdown(r));
  console.log(`${name}: ${r.conclusion}`);
}
