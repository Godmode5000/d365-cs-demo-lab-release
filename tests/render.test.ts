import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render, placeholders, renderTree } from "../spikes/render.ts";

test("placeholders lists unique tokens", () => {
  assert.deepEqual(placeholders("a __B__ c __A__ __B__"), ["A", "B"]);
});

test("render replaces every token", () => {
  assert.equal(render("api://__API_APP_ID__ at __API_HOST__", { API_APP_ID: "x", API_HOST: "h.example.com" }), "api://x at h.example.com");
});

test("render fails closed on missing values and names all of them", () => {
  assert.throws(() => render("__A__ __B__", { A: "1" }), /Missing binding value\(s\): B/);
  assert.throws(() => render("__A__", { A: "" }), /Missing binding value\(s\): A/);
});

test("render refuses values that reintroduce tokens", () => {
  assert.throws(() => render("__A__", { A: "__B__" }), /Unrendered placeholder\(s\) remain: B/);
});

test("renderTree renders text, copies binaries, reports bindings", () => {
  const src = mkdtempSync(join(tmpdir(), "dl-src-")), dst = mkdtempSync(join(tmpdir(), "dl-dst-"));
  mkdirSync(join(src, "sub"));
  writeFileSync(join(src, "sub", "a.json"), '{"t":"__TENANT_ID__"}');
  writeFileSync(join(src, "icon.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x5f, 0x5f]));
  const used = renderTree(src, dst, { TENANT_ID: "00000000-0000-0000-0000-000000000000" });
  assert.deepEqual(used, ["TENANT_ID"]);
  assert.equal(readFileSync(join(dst, "sub", "a.json"), "utf8"), '{"t":"00000000-0000-0000-0000-000000000000"}');
  assert.deepEqual([...readFileSync(join(dst, "icon.png"))], [0x89, 0x50, 0x4e, 0x47, 0x5f, 0x5f]);
});

test("committed agent source is environment-neutral: only known binding tokens are used", () => {
  const allowed = new Set(["API_APP_ID", "API_HOST", "CONNECTION_ID", "CONNECTOR_API_NAME", "CONNECTOR_APP_ID",
    "CONNECTOR_FIC_SUBJECT", "CONNECTOR_REDIRECT_NAME", "TENANT_ID"]);
  const dst = mkdtempSync(join(tmpdir(), "dl-agent-"));
  const fake = Object.fromEntries([...allowed].map(k => [k, `fake-${k.toLowerCase()}`]));
  const used = renderTree("spikes/agent-source", dst, fake);
  for (const u of used) assert.ok(allowed.has(u), `unexpected binding ${u}`);
});
