// M1-AC-02 and M1-AC-03: factory code never imports from the frozen spikes; required ADRs exist.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";

const walk = (d: string): string[] => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });

test("no file under factory/ imports from spikes/", () => {
  for (const f of walk("factory").filter(p => p.endsWith(".ts"))) {
    const src = readFileSync(f, "utf8");
    assert.ok(!/from\s+["'][^"']*spikes\//.test(src) && !/import\(\s*["'][^"']*spikes\//.test(src), `${f} imports from spikes/`);
  }
});
test("ADRs 0001-0003 exist", () => {
  for (const n of ["0001", "0002", "0003"]) assert.ok(readdirSync("docs/adr").some(f => f.startsWith(n)), `ADR ${n}`);
});
test("every schema file is referenced by a fixture directory", () => {
  for (const f of readdirSync("schemas")) assert.ok(existsSync(join("tests/fixtures/schemas", f.replace(".schema.json", ""))), f);
});
test("M1-AC-28: every third-party action in every workflow is pinned to a full commit SHA with a version comment", () => {
  for (const f of readdirSync(".github/workflows")) {
    const wf = readFileSync(join(".github/workflows", f), "utf8");
    for (const m of wf.matchAll(/^\s*-?\s*uses:\s*(\S+)(.*)$/gm)) {
      assert.match(m[1], /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, `${f}: ${m[1]} is not SHA-pinned`);
      assert.match(m[2], /#\s*v\d+\.\d+\.\d+/, `${f}: ${m[1]} lacks a version comment`);
    }
  }
});
test("Dependabot covers GitHub Actions and both npm packages (root, mock API)", () => {
  const d = readFileSync(".github/dependabot.yml", "utf8");
  for (const s of ["package-ecosystem: github-actions", "directory: /\n", "directory: /spikes/mock-api"]) assert.ok(d.replace(/\r\n/g, "\n").includes(s), s);
});
