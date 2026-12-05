# Reference: plan, hashes and the binding fingerprint

Code: `factory/src/hash/`, `factory/src/plan/`. Decisions: [ADR 0002](../adr/0002-hashing-and-binding-fingerprint.md), [ADR 0003](../adr/0003-binding-resolution.md). Schema: [`schemas/plan.schema.json`](../../schemas/plan.schema.json).

## Canonical JSON and content hashes

- Object keys are sorted by UTF-16 code unit. Strings and keys are NFC-normalised, and keys that collide after NFC are rejected.
- Arrays keep their order. Numbers use the shortest round-trip form, with `-0` written as `0`. There is no whitespace.
- `undefined`, NaN, Infinity, BigInt, functions, symbols and non-plain objects throw. They are never dropped.
- `contentHash(x)` = `sha256:` + SHA-256(canonical JSON).
- `packageHash` is the content hash of the manifest without `$schema`.
- `observedHash` is the content hash of the observed snapshot.

## Binding fingerprint

```
fingerprint = "hmac-sha256:" + HMAC-SHA256(DL_BINDING_FINGERPRINT_KEY, canonical{contractVersion, scenarioId, [[name, value]...]})
keyId       = HMAC-SHA256(key, "dl-binding-key-id")[0:16]
```

- **Scope:** the declared bindings plus every binding the contract requires for the resource kinds present. For the retail scenario that is all 12, including the Azure target.
- **Fails closed** with a missing, non-hex or short key, or a missing value. Errors list **names only**. A value shorter than 8 characters is rejected at resolution.
- The plan stores the `fingerprint`, the `keyId` and the binding **names**, never values. A plain hash of a value never appears.

## Decisions

| Decision | When | Blocks? |
|---|---|---|
| `create` | Automated resource, no record with the name | no |
| `reuse-owned` | Owned (factory marker with this key, or an explicit `m0-legacy` mapping), fields equal | no |
| `update-owned` | Owned, fields differ (diff with severity) | no |
| `conflict` | Unowned record with the name, owned under another key, or more than one record after NFC, case-insensitive matching | **yes** |
| `manual-present` | Manual prerequisite found; no drift, or only advisory drift (reported in `warnings`) | no |
| `manual-drift` | Manual prerequisite found with **required** drift, for example agent `useModelKnowledge` | **yes** |
| `manual-missing` | Manual prerequisite not found | **yes** |
| `unsupported` | The environment lacks a required capability | **yes** |

- **Severity** is set by the factory per field. Only the display case of `name` is advisory.
- **Membership** is compared as `boundMembers: { <BINDING_NAME>: boolean }`. It never contains identities.
- **Agents** are `manual` until M0-B. **Orders** are mock-API data and are not planned.

## Plan hash and the stale-plan rule

- `planHash` covers `schemaVersion, scenario, githubEnvironment, packageHash, bindings, observedHash, executable, blockers, warnings, actions`. `createdAt` is excluded.
- An approval binds to `planHash`. `verifyPlan(approved, current)` reports:
  - `fresh`;
  - `tampered`: the stored hash doesn't match the content;
  - which parts changed: scenario, environment, package, fingerprint, `keyId`, names, observed state, actions.

  Apply will refuse a stale or tampered plan.
- **Live example:** two historical preflights in the original development project had the same fingerprint (bindings unchanged) but different plan hashes (the agent was fixed in between). The first plan is therefore stale.

## Output guard

Before a plan or report is returned or written, every string and key is scanned for every resolved binding value in raw, host, SHA-256 and base64 form (`factory/src/safety/output-guard.ts`). If anything matches, it throws `OutputSafetyError`, which names the path and binding, never the value.

## Examples

- [`tests/fixtures/plan/expected-m0-sandbox.plan.json`](../../tests/fixtures/plan/expected-m0-sandbox.plan.json): blocked by agent drift.
- [`tests/fixtures/plan/expected-empty.plan.json`](../../tests/fixtures/plan/expected-empty.plan.json): blocked by 3 missing prerequisites.

Both use synthetic bindings and a fixed test key. Regenerate them with `npm run test:update-golden`.
