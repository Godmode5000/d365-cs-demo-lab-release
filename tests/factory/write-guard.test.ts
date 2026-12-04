// Public-preview hardening: the pre-credential write gate (factory/src/cli/write-guard.ts) that apply.yml, reset.yml
// and attest.yml run in a separate job BEFORE the job that receives the GitHub Environment, secrets and OIDC.
// Private repository: development sandbox exception only. Public repository: only the full independent-review
// configuration plus a protected main; owner attestation is refused whenever the repository is public.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { writeGuard, main, GuardUsageError, type WriteOp } from "../../factory/src/cli/write-guard.ts";
import { fakeGitHub, MAIN_SHA } from "../tools/fake-github.ts";

const BASE = { TARGET_ENVIRONMENT: "development", GITHUB_REF: "refs/heads/main", GITHUB_SHA: MAIN_SHA, GITHUB_ACTOR: "owner" };
const CONF: Record<WriteOp, string> = { apply: "APPLY", reset: "RESET", attest: "ATTEST" };
const protectedEnv = { protection_rules: [{ type: "required_reviewers", prevent_self_review: true, reviewers: [{ type: "User", reviewer: { login: "second-reviewer" } }] }],
  deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } } as any;
const ghFor = (o: { private?: boolean; protectedEnv?: boolean; mainProtected?: boolean; env?: string } = {}) => fakeGitHub({
  private: o.private ?? true, mainProtected: o.mainProtected ?? false,
  ...(o.protectedEnv ? { environments: { [o.env ?? "development"]: protectedEnv }, branchPolicies: { [o.env ?? "development"]: [{ name: "main" }] } } : {}),
});
const failed = (r: Awaited<ReturnType<typeof writeGuard>>) => r.checks.filter(c => !c.ok).map(c => c.id);

for (const op of ["apply", "reset", "attest"] as WriteOp[]) {
  test(`${op}: private repository + development + exact ${CONF[op]} on the current main head -> allowed (sandbox exception)`, async () => {
    const r = await writeGuard(op, { ...BASE, CONFIRM: CONF[op], MODE: "execute" }, ghFor());
    assert.equal(r.allowed, true, JSON.stringify(failed(r))); assert.equal(r.approvalMode, "sandbox-owner-confirmation");
  });
  for (const [name, env, id] of [
    ["wrong confirmation", { CONFIRM: CONF[op].toLowerCase() }, "WG-GATE-CONFIRM"],
    ["confirmation with a trailing space", { CONFIRM: CONF[op] + " " }, "WG-GATE-CONFIRM"],
    ["not on main", { CONFIRM: CONF[op], GITHUB_REF: "refs/heads/feature" }, "WG-REF-MAIN"],
    ["not the current head of main", { CONFIRM: CONF[op], GITHUB_SHA: "2".repeat(40) }, "WG-SHA-HEAD"],
    ["another environment without independent review", { CONFIRM: CONF[op], TARGET_ENVIRONMENT: "staging" }, "WG-GATE-REVIEWERS"],
  ] as [string, Record<string, string>, string][]) test(`${op}: refused before credentials (${name})`, async () => {
    const r = await writeGuard(op, { ...BASE, MODE: "execute", ...env }, ghFor());
    assert.equal(r.allowed, false); assert.ok(failed(r).includes(id), JSON.stringify(failed(r)));
  });
  test(`${op}: PUBLIC repository without independent review -> refused, even in development`, async () => {
    const r = await writeGuard(op, { ...BASE, CONFIRM: CONF[op], MODE: "execute" }, ghFor({ private: false }));
    assert.equal(r.allowed, false);
    assert.ok(r.checks.some(c => c.id === "WG-GATE-PUBLIC"), "records that the sandbox exception does not apply");
    assert.ok(failed(r).includes("WG-GATE-REVIEWERS"));
  });
  test(`${op}: PUBLIC repository with independent review but an unprotected main -> refused`, async () => {
    const r = await writeGuard(op, { ...BASE, CONFIRM: CONF[op], MODE: "execute" }, ghFor({ private: false, protectedEnv: true, mainProtected: false }));
    assert.equal(r.allowed, false);
    assert.ok(failed(r).includes(op === "attest" ? "WG-ATTEST-SANDBOX-ONLY" : "WG-MAIN-PROTECTED"), JSON.stringify(failed(r)));
  });
}
test("apply and reset: PUBLIC repository with the full independent-review configuration and a protected main -> allowed (independent-review)", async () => {
  for (const op of ["apply", "reset"] as WriteOp[]) {
    const r = await writeGuard(op, { ...BASE, CONFIRM: CONF[op], MODE: "execute" }, ghFor({ private: false, protectedEnv: true, mainProtected: true }));
    assert.equal(r.allowed, true, `${op}: ${JSON.stringify(failed(r))}`); assert.equal(r.approvalMode, "independent-review");
  }
});
test("attest: refused whenever the repository is public, even with full independent review (owner attestation is sandbox-only)", async () => {
  const r = await writeGuard("attest", { ...BASE, CONFIRM: "ATTEST" }, ghFor({ private: false, protectedEnv: true, mainProtected: true }));
  assert.equal(r.allowed, false); assert.deepEqual(failed(r), ["WG-ATTEST-SANDBOX-ONLY"]);
});
test("reset dry run is read-only: allowed without a confirmation, also in a public repository", async () => {
  for (const priv of [true, false]) {
    const r = await writeGuard("reset", { ...BASE, MODE: "dry-run" }, ghFor({ private: priv }));
    assert.equal(r.allowed, true); assert.equal(r.checks[0].id, "WG-READ-ONLY");
  }
});
test("main(): exit 0 allowed, 1 refused; usage errors throw GuardUsageError", async () => {
  const lines: string[] = [];
  assert.equal(await main(["apply"], { ...BASE, CONFIRM: "APPLY" }, { gh: ghFor(), log: s => lines.push(s) }), 0);
  assert.match(lines.at(-1)!, /write gate passed \(sandbox-owner-confirmation\)/);
  assert.equal(await main(["apply"], { ...BASE, CONFIRM: "nope" }, { gh: ghFor(), log: s => lines.push(s) }), 1);
  assert.match(lines.at(-1)!, /write gate refused/);
  await assert.rejects(() => main(["delete"], BASE, { gh: ghFor(), log: () => {} }), GuardUsageError);
  await assert.rejects(() => main(["apply"], { ...BASE, TARGET_ENVIRONMENT: "" }, { gh: ghFor(), log: () => {} }), GuardUsageError);
  await assert.rejects(() => main(["apply"], BASE, { log: () => {} }), GuardUsageError); // no repository/token
});
for (const [args, env] of [[["bogus"], {}], [["apply"], { TARGET_ENVIRONMENT: "development" }]] as [string[], Record<string, string>][])
  test(`process: node write-guard.ts ${args.join(" ")} with invalid usage exits 2 and writes nothing`, () => {
    const cwd = mkdtempSync(join(tmpdir(), "dl-wg-"));
    try {
      const r = spawnSync(process.execPath, [resolve("factory/src/cli/write-guard.ts"), ...args], { cwd, env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", ...env }, encoding: "utf8", timeout: 60_000 });
      assert.equal(r.status, 2, r.stderr); assert.match(r.stderr, /write-guard failed: GuardUsageError/);
      assert.deepEqual(readdirSync(cwd), []);
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  });
