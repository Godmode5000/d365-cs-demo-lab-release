import { test } from "node:test";
import assert from "node:assert/strict";
import { conclude, redact, type Status } from "../spikes/lib.ts";

const a = (id: string, status: Status) => ({ id, status, description: `check ${id}` });

test("spike scope: all pass is spike-complete, never demo-ready", () => {
  const v = conclude([a("1", "pass"), a("2", "pass")]);
  assert.equal(v.scope, "spike");
  assert.equal(v.conclusion, "spike-complete");
});

test("spike scope with manual evidence is spike-complete-with-manual-evidence", () => {
  const v = conclude([a("1", "pass"), a("2", "manual-evidence-required")]);
  assert.equal(v.conclusion, "spike-complete-with-manual-evidence");
  assert.deepEqual(v.manual, ["2 (manual-evidence-required): check 2"]);
});

test("only scenario-validation scope can be demo-ready", () => {
  assert.equal(conclude([a("1", "pass")], "scenario-validation").conclusion, "demo-ready");
  assert.equal(conclude([a("1", "pass"), a("2", "manual-evidence-required")], "scenario-validation").conclusion, "demo-ready-with-manual-evidence");
});

for (const scope of ["spike", "scenario-validation"] as const) {
  for (const s of ["not-run", "technical-spike-required", "blocked"] as Status[]) {
    test(`${scope}: ${s} yields incomplete and is listed as remaining`, () => {
      const v = conclude([a("1", "pass"), a("2", "manual-evidence-required"), a("3", s)], scope);
      assert.equal(v.conclusion, "incomplete");
      assert.deepEqual(v.remaining, [`3 (${s}): check 3`]);
    });
  }
  test(`${scope}: any fail yields fail`, () => {
    assert.equal(conclude([a("1", "pass"), a("2", "not-run"), a("3", "fail")], scope).conclusion, "fail");
  });
  test(`${scope}: no assertions is incomplete`, () => {
    const v = conclude([], scope);
    assert.equal(v.conclusion, "incomplete");
    assert.equal(v.remaining.length, 1);
  });
}

test("redact replaces bound identifiers (case-insensitive, URL variants) and leaves other text", () => {
  const vals = { DATAVERSE_URL: "https://example.crm.dynamics.com/", AZURE_CLIENT_ID: "11111111-2222-3333-4444-555555555555", CONNECTION_ID: "abc" };
  const out = redact("u=https://example.crm.dynamics.com h=EXAMPLE.crm.dynamics.com c=11111111-2222-3333-4444-555555555555 k=abc", vals);
  assert.equal(out, "u=<DATAVERSE_URL> h=<DATAVERSE_URL> c=<AZURE_CLIENT_ID> k=abc");
});
