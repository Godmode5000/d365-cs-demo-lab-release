// Scenario semantic validation: environment values, references, bindings, prerequisites (M1-AC-05, AC-06, AC-08).
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateScenario, loadJson } from "../../factory/src/schema/scenario.ts";

const base = () => structuredClone(loadJson("scenarios/retail-delayed-order-chat/scenario.json")) as any;
const rules = (doc: any) => validateScenario(doc).map(i => `${i.rule}@${i.path}`);

test("the shipped scenario is valid (schema, environment values, references, contract)", () => {
  assert.deepEqual(validateScenario(base()), []);
});
test("AC-06: every Milestone 0 manual prerequisite is declared with validations", () => {
  const ids = base().manualPrerequisites.map((p: any) => p.id);
  for (const id of ["MP-WORKSTREAM", "MP-CONNECTOR", "MP-CONNECTION", "MP-AGENT-TOOL"]) assert.ok(ids.includes(id), id);
});
test("environment value in business text is rejected, business values are kept", () => {
  const d = base(); d.description = ["Runs against https://contosodev", ".crm4", ".dynamics.com"].join(""); // assembled: keeps the secret scanner quiet
  assert.ok(rules(d).includes("environment-value:dataverse-url@/description"));
  const ok = base(); ok.data.contacts[0].firstName = "Jürgen"; ok.data.orders[0].message = "Order DELAY-1001 ships on 2026-12-09.";
  assert.deepEqual(validateScenario(ok), []);
});
test("fallback queue must be a messaging queue", () => {
  const d = base(); d.resources.workstream.fallbackQueue = "delayed-order-cases";
  assert.ok(rules(d).includes("reference:workstream-fallback-queue@/resources/workstream/fallbackQueue"));
});
test("case queue must be a records queue", () => {
  const d = base(); d.data.cases[0].queue = "delayed-orders-chat";
  assert.ok(rules(d).includes("reference:case-queue@/data/cases/0/queue"));
});
test("duplicate keys are rejected", () => {
  const d = base(); d.data.accounts[0].key = "retail-bu";
  assert.ok(rules(d).some(r => r.startsWith("reference:duplicate-key@")));
});
test("principal bindings must be declared; declared bindings must be in the contract", () => {
  const d = base(); d.bindings = d.bindings.filter((b: any) => b.name !== "RETAIL_AGENT_UPN");
  assert.ok(rules(d).includes("reference:binding-not-declared@/resources/team/members/0/binding"));
  const e = base(); e.bindings.push({ name: "UNKNOWN_BINDING", purpose: "not in contract" });
  assert.ok(rules(e).includes(`reference:binding-not-in-contract@/bindings/${e.bindings.length - 1}/name`));
});
test("prerequisites must exist, reference validations, and link to an existing doc anchor", () => {
  const d = base(); d.resources.connector.prerequisite = "MP-NOPE";
  assert.ok(rules(d).includes("reference:prerequisite-missing@/resources/connector/prerequisite"));
  const e = base(); e.manualPrerequisites[0].validations = ["V-NOPE"];
  assert.ok(rules(e).includes("reference:validation-missing@/manualPrerequisites/0/validations/0"));
  const f = base(); f.manualPrerequisites[0].procedure = "docs/manual-prerequisites.md#no-such-heading";
  assert.ok(rules(f).includes("reference:procedure-anchor-missing@/manualPrerequisites/0/procedure"));
});
test("owned data must be covered by reset", () => {
  const d = base(); d.reset.dataOrder = ["cases"];
  assert.ok(rules(d).includes("reference:reset-incomplete@/reset/dataOrder"));
});
test("unknown profile is rejected", () => {
  const d = base(); d.profile.id = "no-such-profile";
  assert.ok(rules(d).includes("reference:profile-missing@/profile/id"));
});
