// Package integrity: manifest schema, per-file hashes (platform-independent), no unlisted or missing files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validatePackage, fileSha256 } from "../../factory/src/schema/package.ts";
import { buildManifest } from "../../factory/src/cli/build-manifest.ts";

const PKG = "scenarios/retail-delayed-order-chat";
const copy = () => { const d = mkdtempSync(join(tmpdir(), "dl-pkg-")); cpSync(PKG, d, { recursive: true }); return d; };

test("the shipped package is valid and its manifest is current", () => {
  assert.deepEqual(validatePackage(PKG), []);
  const committed = JSON.parse(readFileSync(join(PKG, "package.manifest.json"), "utf8"));
  assert.deepEqual(committed.files, buildManifest(PKG).files, "run: npm run package:manifest -- " + PKG);
});
test("a modified file is a hash mismatch", () => {
  const d = copy(); writeFileSync(join(d, "README.md"), "changed\n");
  assert.ok(validatePackage(d).some(i => i.rule === "package:hash-mismatch" && i.path === "README.md"));
});
test("an unlisted file is rejected", () => {
  const d = copy(); writeFileSync(join(d, "extra.json"), "{}");
  assert.ok(validatePackage(d).some(i => i.rule === "package:unlisted-file" && i.path === "extra.json"));
});
test("a missing file is rejected", () => {
  const d = copy(); rmSync(join(d, "README.md"));
  assert.ok(validatePackage(d).some(i => i.rule === "package:missing-file" && i.path === "README.md"));
});
test("text hashes are line-ending independent; binary hashes are exact", () => {
  const d = mkdtempSync(join(tmpdir(), "dl-eol-"));
  writeFileSync(join(d, "a.json"), "{\n\"x\":1\n}\n"); writeFileSync(join(d, "b.json"), "{\r\n\"x\":1\r\n}\r\n");
  assert.equal(fileSha256(join(d, "a.json")), fileSha256(join(d, "b.json")));
  writeFileSync(join(d, "a.png"), Buffer.from("x\ny")); writeFileSync(join(d, "b.png"), Buffer.from("x\r\ny"));
  assert.notEqual(fileSha256(join(d, "a.png")), fileSha256(join(d, "b.png")));
});
