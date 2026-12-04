# Milestone 1 Foundation: implementation plan

**Status: CLOSED. Owner-approved on 2026-12-02.** All acceptance criteria AC-01 to AC-28 are met (the LIVE criteria in `development` only; portability is not claimed, because M0-B is pending). The three manual validations V-CN-03, V-AG-02 and V-AG-03 remain intentionally open.

_Original approval note:_ approved by the owner on 2026-12-02, with three refinements (below). Work proceeds WP1 + WP2 first, then stops for the owner's review of the schemas and the binding contract.

## Owner refinements (binding on every work package)

1. **Binding changes invalidate a plan, but values are never exposed.** The plan carries an **HMAC-SHA256 fingerprint** of the resolved binding values. It is keyed with a per-environment secret (`DL_BINDING_FINGERPRINT_KEY`) that exists only as a GitHub Environment secret. A plain hash of a URL, ID or UPN is never written, because low-entropy values are guessable. Binding values never appear in plans, reports, source or artifacts.
2. **Schemas reject only environment-binding values.** Scenario and package source must not contain environment-specific values (environment URLs, tenant, client or record GUIDs, tenant UPNs, connection IDs, connector API names, Azure hostnames). Normal business scenario content (fictional customer data, queue and team names, order numbers, case titles) is valid declarative content.
3. **Read-only is proven in code.** The read-only preflight is proven at unit and integration-test level, with a test double and an HTTP-method guard, to be unable to issue a non-GET request. `modifiedon` or audit evidence is supporting evidence only, never the proof.

## Context and gates

- **M0-A** (single-environment feasibility) is reviewed and accepted. **M0-B** (cross-environment portability acceptance) is pending until a second sandbox exists. See [milestone-0.md](../spikes/milestone-0.md).
- Milestone 1 Foundation builds the factory's **static and read-only core**. It does not change any environment.
- **Guardrails for the whole milestone:**
  - no apply, reset or teardown implementation;
  - no environment write of any kind (live runs are read-only, `development` sandbox only);
  - no claim of portability;
  - no public release;
  - no history rewrite, run deletion or secret deletion without explicit owner approval.

## Scope

| In scope | Out of scope (later milestones) |
|---|---|
| Scenario, package, profile, binding, plan and evidence **schemas** | Apply engine, data seeding, reset, configuration teardown |
| The first scenario package (`retail-delayed-order-chat`) expressed in the schema | Agent, connector or mock-API changes |
| **Plan and hash model**: canonical hashing, desired vs observed state, decision set, plan hash, stale-plan rule | Approval workflow that executes a plan |
| **Read-only preflight** workflow (current sandbox) | Chat-channel, agent-created case and end-to-end chat validation |
| **Evidence and reporting model**: scopes, conclusions, redaction, schema-validated reports | Scenario validation that can conclude `demo-ready` (the model only defines it) |
| Documentation, tests, CI | Public release, portability claims |

## Work packages and exact acceptance criteria

Every criterion is checked by CI (unit, schema or fixture tests, with no credentials) unless it is marked **LIVE**. LIVE means a read-only workflow run in the `development` sandbox, with evidence.

### WP1: Repository structure

- `factory/src/` holds TypeScript (Node 24, type stripping, `erasableSyntaxOnly`), split into modules `schema/`, `hash/`, `plan/`, `preflight/`, `evidence/` and `dataverse/`.
- `schemas/` holds JSON Schema 2020-12 files. `scenarios/` holds packages. `profiles/` holds platform profiles. `spikes/` is frozen; it is reference only, and new code must not import from it.
- A schema validator dependency is added: Ajv, MIT, pinned through the lockfile and watched by Dependabot. The choice is recorded in an ADR.

| ID | Acceptance criterion |
|---|---|
| M1-AC-01 | `npm run typecheck` and `npm test` pass at the root. CI runs them on every push and pull request |
| M1-AC-02 | A CI check fails if any file under `factory/` imports from `spikes/` |
| M1-AC-03 | ADRs exist for the JSON authoring format, the hash canonicalisation, and the binding-resolution model (`docs/adr/0001`–`0003`) |

### WP2: Schemas

Files:
- `scenario.schema.json`
- `package.schema.json`
- `profile.schema.json`
- `bindings.schema.json`
- `plan.schema.json`
- `evidence.schema.json`

What they cover:
- **Scenario:** `id` (kebab-case), `version` (semver) and a `profile` requirement. Bindings are declared by **name only**, with no values.
- **Resources:**
  - business unit and team;
  - `queues[]` with `type: messaging | records`;
  - `workstream` marked `manual: true` with a `fallbackQueue` key;
  - `connector` marked `manual: true` with a definition reference;
  - `agent` with a source reference.
- **Fictional data:** accounts, contacts and cases, each with a stable `key`.
- **Manual prerequisites and validations:**
  - `manualPrerequisites[]`, each with a procedure link and the IDs of its validation assertions;
  - `validations[]` with `kind: automated | manual`;
  - reset order.
- **Bindings:** each binding has a `source` (`github-variable | github-secret | discovered | manual`), a `sensitivity` (any binding marked sensitive is redacted), and a `provisional` flag for M0-B-dependent bindings.
- **Profile:** `d365-cs-unified-routing-v1` as data: required tables, required solutions, optional capabilities.

| ID | Acceptance criterion |
|---|---|
| M1-AC-04 | Each schema has at least 3 valid and 5 invalid fixtures, and the tests assert the expected validation result and error path for each |
| M1-AC-05 | `scenarios/retail-delayed-order-chat/scenario.json` validates. It contains no environment URLs, GUIDs, UPNs or connection IDs (checked by the gitleaks rules and a dedicated test) |
| M1-AC-06 | Every Milestone 0 manual prerequisite (workstream, connector with managed identity, connection, first-time tool) appears in the scenario as `manualPrerequisites[]` with a validation ID |
| M1-AC-07 | The binding contract lists every binding from [replication.md](../spikes/replication.md#environment-binding-contract). `CONNECTOR_API_NAME`, `CONNECTION_ID` and the connector managed-identity subject are marked `provisional: true` until M0-B |
| M1-AC-08 | Scenario and package validation rejects **environment-binding values** (environment URLs, GUIDs, tenant UPNs, connection IDs, connector API names, Azure hostnames). It **accepts** business values: fictional names, `@example.com` e-mail addresses, queue names, order numbers. Both directions have fixtures |

### WP3: Plan and hash model

- **Canonical JSON:** keys sorted by UTF-16 code unit, no insignificant whitespace, and numbers normalised. Hashing is SHA-256 of the UTF-8 bytes.
- **`packageHash`:** the hash of the manifest plus the per-file hashes. **`scenarioHash`:** the hash of the canonical scenario.
- **`bindingsFingerprint`:** `HMAC-SHA256(key = DL_BINDING_FINGERPRINT_KEY, message = canonical {contractVersion, scenarioId, [[name, value]…]})`, written as `hmac-sha256:<hex>` together with a non-reversible `keyId`. Only the fingerprint is stored, never the values. Without the key, the fingerprint cannot be brute-forced. See ADR 0002.
- **`observedHash`:** the hash of the canonical read-only snapshot of owned and bound resources.
- **Plan:** a list of `{ resourceKey, kind, decision, reason, diff }`.
  - `decision` is one of `create`, `reuse-owned`, `update-owned`, `conflict`, `manual-present`, `manual-missing`, `unsupported`.
- **`planHash`:** the hash of `{ schemaVersion, packageHash, bindingsFingerprint, observedHash, actions }`.
- **Stale-plan rule (defined and tested now, enforced by apply later):** an approval binds to a `planHash`. Recomputing at apply time with any changed input must yield a different hash, and the plan is then refused.

| ID | Acceptance criterion |
|---|---|
| M1-AC-09 | Canonicalisation is order-independent: the same object with permuted keys gives the same hash. A property-based test runs 1,000 random objects |
| M1-AC-10 | Golden fixtures: given scenario + bindings + observed snapshot fixtures, `plan()` produces exactly the committed expected plan JSON and `planHash` |
| M1-AC-11 | The decision rules are covered one-for-one by fixtures. Each fixture produces the expected decision: absent → `create`; owned and equal → `reuse-owned`; owned and different → `update-owned`; same name but unowned → `conflict`; a manual resource present by name → `manual-present`, absent → `manual-missing`; an unsupported kind → `unsupported` |
| M1-AC-12 | Changing any single input (one scenario field, one binding value, one observed field) changes `planHash`. Changing only key order or whitespace does not |
| M1-AC-13 | Binding values never appear in a plan, report or artifact (the test searches the outputs for the fixture values). The fingerprint is HMAC-keyed: the same values with a different key give a different fingerprint, and a plain SHA-256 of any value never appears |
| M1-AC-14 | A plan that contains `conflict`, `manual-missing` or `unsupported` is marked `executable: false` and lists the reasons |

### WP4: Read-only preflight

- **Workflow `preflight.yml`:**
  - `workflow_dispatch`, with `environment` and `scenario` inputs;
  - `permissions: contents: read, id-token: write`;
  - runs behind the protected GitHub Environment;
  - no confirmation input, because it cannot write.
- **Read-only by construction:** `ReadOnlyDataverse` exposes only `GET` and the read-only functions (`WhoAmI`, `RetrieveUserPrivileges`). Any other method throws before a request is made.
- **Checks:**
  1. Identity binding and role allow-list (from S1).
  2. Profile requirement from `profiles/*.json` (from S2, probe-only, with no record creation).
  3. Binding resolution: required bindings present, discovered bindings resolvable, provisional bindings flagged.
  4. Manual prerequisites present and valid (workstream, connector and agent rules from S3, S5c and S4).
  5. Observed snapshot, then the plan from WP3, rendered as a report only.
- Output: evidence with scope `preflight`, plus `plan.json`, both schema-validated and redacted.

| ID | Acceptance criterion |
|---|---|
| M1-AC-15 | **Proof of read-only (code level):**<br>- `ReadOnlyDataverse` has an HTTP-method guard: any method other than `GET` throws **before** the transport is called (unit test with a recording test double);<br>- the whole preflight runs against a recording fake transport over fixture data, and the test asserts that every recorded request is `GET`;<br>- the transport is injected, so the preflight cannot construct a writable client (type-level test) |
| M1-AC-16 | `preflight.yml` declares no input that enables writes, and `actionlint` passes |
| M1-AC-17 | **LIVE** (`development` only): `preflight.yml` completes. Its evidence validates against `evidence.schema.json` with `scope: preflight` and conclusion `preflight-complete-with-manual-evidence` or better, and identifier scanning of the artifact is clean |
| M1-AC-18 | **LIVE**: the plan for `retail-delayed-order-chat` in `development` matches the Milestone 0 state:<br>- BU, team and both queues are `reuse-owned`;<br>- the workstream and connector are `manual-present`;<br>- the data is `create` (after a reset) or `reuse-owned`;<br>- the agent is `manual-present`, or flagged as drift from source (see AC-19) |
| M1-AC-19 | **LIVE**: preflight reports drift between the agent source settings and the live agent, for example `useModelKnowledge` live `true` vs source `false`, until the owner applies the change |
| M1-AC-20 | **LIVE (supporting evidence only)**: `modifiedon` of scenario-owned and bound records is unchanged before and after the run. The proof of read-only behaviour is AC-15 |

### WP5: Evidence and reporting model

> **Owner correction (pre-WP3):** factory evidence stays strict (`evidence.schema.json`: `additionalProperties: false`, scopes `preflight` and `scenario-validation` only). Milestone 0 spike reports are read only through the separate `legacy-spike-evidence.schema.json`, so they never weaken the factory contract.


- **Scopes:** `spike`, `preflight` and `scenario-validation`. Only `scenario-validation` may conclude `demo-ready`.
- **Conclusions per scope:** `fail`, `incomplete`, `<scope>-complete-with-manual-evidence` and `<scope>-complete`. For `scenario-validation`, the last two are `demo-ready-with-manual-evidence` and `demo-ready`.
- **Run report:** aggregates the step reports and plan summary into one JSON and Markdown file, with the scope, conclusion, failing, remaining and manual lists, `packageHash`, `planHash` and a hash of the redacted `bindingsFingerprint`.
- **Redaction:** a sensitive binding is never written; the binding contract drives this, replacing the fixed list.

| ID | Acceptance criterion |
|---|---|
| M1-AC-21 | The table-driven tests cover every scope × status combination, and no `spike` or `preflight` report can produce `demo-ready` |
| M1-AC-22 | Every report the factory writes validates against `evidence.schema.json`, checked in tests and in the workflow before upload |
| M1-AC-23 | Redaction is driven by `bindings.schema.json` sensitivity. A test proves that a newly added sensitive binding is redacted without code changes |
| M1-AC-24 | The Markdown report shows Failing, Remaining and Manual sections, and the scope, in its title (snapshot test) |

### WP6: Documentation

| ID | Acceptance criterion |
|---|---|
| M1-AC-25 | New `docs/reference/scenario-schema.md`, `docs/reference/plan-and-hashes.md` and `docs/reference/evidence-model.md`. `running-a-scenario.md` marks preflight as ✅ and keeps apply, reset and teardown as ⏳ |
| M1-AC-26 | The docs link test passes, and no doc claims portability, apply or `demo-ready` capability |

### WP7: Tests and CI

| ID | Acceptance criterion |
|---|---|
| M1-AC-27 | CI adds schema-fixture, golden-plan, property-based-hash and read-only-guard tests. Coverage on `factory/src` is ≥ 90 % of lines (`node --test --experimental-test-coverage`, enforced) |
| M1-AC-28 | All new actions are SHA-pinned. CI and the working-tree gitleaks scan are green, and Dependabot covers the new dependency |

## Blocked by M0-B (the future replication environment)

These parts are built and unit-tested in Milestone 1. Their acceptance waits for M0-B:

| Element | Why it waits |
|---|---|
| `provisional` bindings (`CONNECTOR_API_NAME`, `CONNECTION_ID`, connector managed-identity subject) become final | Only a second environment shows which values change and how they are discovered |
| Preflight LIVE criteria (AC-17 to AC-20) in **any environment other than `development`** | Portability is not claimed until M0-B |
| The agent deploy path through `pac copilot pack` with deployment-settings binding (R-10) as the factory's apply route for agents | Unproven; it is the key M0-B unknown |
| Any documentation statement claiming portability or reproducibility in another environment | M0-B acceptance |
| Public release and the required-reviewer gate | Owner decision after M0-B and the release checklist. **Superseded 2026-12-03:** an experimental public preview no longer requires M0-B (see the [release record](../release-record.md)); M0-B remains required for portability and general availability |

## Not blocked, but pending owner action

- **`useModelKnowledge` live:** the live agent shows `true` (historical read-only capture). To apply it: switch "Allow ungrounded responses" off in Copilot Studio, republish, then re-run the read-only capture. AC-19 detects this drift until then.
- **Public-preview release:** handled outside Milestone 1; see the [release record](../release-record.md).

## Sequencing and review points

1. WP1 + WP2: schemas and scenario package. **Review point:** schema shapes and the binding contract.
2. WP3: plan and hash model with golden fixtures. **Review point:** decision rules and hash inputs.
3. WP5: evidence model generalisation.
4. WP4: read-only preflight, then the LIVE run in `development`. **Review point:** first plan report.
5. WP6 + WP7 throughout. Milestone 1 Foundation closes with a review of AC-01 to AC-28.

## Acceptance status (close-out, owner-approved 2026-12-02)

LIVE evidence comes from the `development` sandbox only (read-only), so portability is not claimed (M0-B).

| AC | Status | Evidence |
|---|---|---|
| 01 | ✅ | CI job "Type-check, unit-test, validate scenarios" |
| 02 | ✅ | `tests/factory/structure.test.ts` (no `spikes/` imports) |
| 03 | ✅ | `docs/adr/0001` to `0003` |
| 04 | ✅ | 8 schemas, each with at least 3 valid and 5 invalid fixtures, path and keyword asserted |
| 05 | ✅ | `npm run validate:scenarios`; environment-value check |
| 06 | ✅ | MP-WORKSTREAM, MP-CONNECTOR, MP-CONNECTION, MP-AGENT-TOOL |
| 07 | ✅ | Contract 1.1.0; `CONNECTOR_API_NAME`, `CONNECTOR_MI_SUBJECT`, `CONNECTION_ID` provisional |
| 08 | ✅ | `tests/factory/environment-values.test.ts` (both directions) |
| 09 | ✅ | 1,000-object permutation property test |
| 10 | ✅ | Golden plans `tests/fixtures/plan/*.plan.json` |
| 11 | ✅ | One-for-one decision tests, including `manual-drift` |
| 12 | ✅ | Hash sensitivity and invariance tests |
| 13 | ✅ | HMAC fingerprint, leak tests, runtime output guard with injection tests |
| 14 | ✅ | `executable: false` with blockers (schema and tests) |
| 15 | ✅ | GET-only client, method guard before I/O, recording fake over the whole preflight, az allowlist |
| 16 | ✅ | Workflow tests (inputs, secret scope, no write commands); actionlint |
| 17 | ✅ LIVE | Two historical preflights: `preflight-complete-with-manual-evidence`, schema-valid, identifier scan clean; the latter reports all three manual validations |
| 18 | ✅ LIVE | Live plan actions equal the golden m0-sandbox actions (legacy adoption, manual-present, data create) |
| 19 | ✅ LIVE | Historical preflight: `useModelKnowledge` drift, blocking `manual-drift` |
| 20 | ✅ LIVE (supporting) | PF-RO-01: 7 records, 0 changed, in both runs |
| 21 | ✅ | 63 status combinations × 2 scopes |
| 22 | ✅ | `createReport` and `writeReport` validate before returning and writing |
| 23 | ✅ | Contract-driven redaction test (new binding, no code change) |
| 24 | ✅ | Markdown golden and snapshot tests |
| 25 | ✅ | `docs/reference/*`; `running-a-scenario.md` (plan and preflight ✅; apply, teardown ⏳; reset only as spike S7) |
| 26 | ✅ | `tests/factory/docs-claims.test.ts` and the docs link test |
| 27 | ✅ | `npm run test:coverage` gate, `factory/src` lines ≥ 90 % (99.2 %; the `cli/` entry points are excluded and exercised by CI validation and the live runs); branch coverage about 80 %, not gated |
| 28 | ✅ | Pinning and Dependabot tests; gitleaks in CI |

