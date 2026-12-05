// M1-AC-04: every schema has >= 3 valid and >= 5 invalid fixtures; invalid fixtures fail at the expected path/keyword.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { validateSchema, type SchemaKind } from "../../factory/src/schema/validator.ts";

const DIR = "tests/fixtures/schemas";
const kinds: SchemaKind[] = ["scenario", "package", "profile", "bindings", "plan", "evidence", "legacy-spike-evidence", "agent-allowlist", "attestation"];
const load = (p: string) => JSON.parse(readFileSync(p, "utf8"));

for (const kind of kinds) {
  const valid = readdirSync(join(DIR, kind, "valid")), invalid = readdirSync(join(DIR, kind, "invalid"));
  test(`${kind}: fixture counts (>=3 valid, >=5 invalid)`, () => {
    assert.ok(valid.length >= 3, `${valid.length} valid`);
    assert.ok(invalid.length >= 5, `${invalid.length} invalid`);
  });
  for (const f of valid) test(`${kind}: valid/${f}`, () => {
    const r = validateSchema(kind, load(join(DIR, kind, "valid", f)).document);
    assert.deepEqual(r.issues, []);
  });
  for (const f of invalid) test(`${kind}: invalid/${f}`, () => {
    const fx = load(join(DIR, kind, "invalid", f));
    const r = validateSchema(kind, fx.document);
    assert.equal(r.valid, false);
    assert.ok(r.issues.some(i => i.path === fx.expect.path && i.keyword === fx.expect.keyword),
      `expected ${fx.expect.keyword} at ${fx.expect.path}; got ${JSON.stringify(r.issues)}`);
  });
}

test("new example scenarios use DL-Retail-* names; DL-Spike-* only in the declared M0 legacy baseline", () => {
  for (const f of readdirSync(join(DIR, "scenario", "valid"))) {
    const doc = load(join(DIR, "scenario", "valid", f)).document;
    const text = JSON.stringify(doc.resources);
    if (doc.compatibility?.namingBaseline === "m0-legacy") continue;
    assert.ok(!/DL-Spike/.test(text), `${f} uses legacy names without the baseline`);
    assert.ok(/DL-Retail-/.test(text), `${f} should use DL-Retail-* names`);
  }
});
