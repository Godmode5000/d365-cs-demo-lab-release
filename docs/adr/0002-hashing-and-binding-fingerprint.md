# ADR 0002: Content hashing and the HMAC binding fingerprint

- **Status:** implemented in WP3 (`factory/src/hash/canonical.ts`, `factory/src/hash/fingerprint.ts`, `factory/src/plan/plan.ts`); awaiting owner review.
- **Date:** 2026-12-02
- **Owner refinement 1:** a binding change must invalidate a plan, but binding values must never appear in plans, reports, source or artifacts. Use a per-environment HMAC key held only as a GitHub Environment secret, never a plain hash of a URL, ID or UPN.

## Context

A plan is approved and later applied. The approval must cover exactly what was planned: the package content, the target environment, and the state observed in it.

The target environment is identified by binding values: URL, tenant, client IDs, the agent's UPN, connection ID. These are low-entropy and guessable. A plain SHA-256 of `https://<org>.crm.dynamics.com` can be confirmed by anyone who guesses the org name. Writing such hashes into a plan artifact would therefore leak the values.

## Decision

### Package content (implemented in WP2)

- `fileSha256(path)` is SHA-256 of the file bytes. **Text files** (`.json .yml .yaml .md .txt .xml`) are normalised from CRLF to LF first, so hashes are identical on Windows and Linux. Binary files are hashed exactly. `.gitattributes` also pins `eol=lf` for hashed directories.
- `package.manifest.json` lists every file with its role and hash. Validation fails if a file is modified, unlisted or missing.
- `packageHash` (WP3) is `sha256:` + SHA-256 of the canonical manifest.

### Canonical JSON (WP3)

- Object keys are sorted by UTF-16 code unit, with no insignificant whitespace.
- Numbers use the shortest round-trip form, and strings are NFC-normalised.
- `observedHash` and `planHash` are `sha256:` + SHA-256 of canonical JSON.

### Binding fingerprint (WP3)

```
key         = DL_BINDING_FINGERPRINT_KEY        # GitHub Environment SECRET, >= 32 random bytes, per environment
message     = canonical({ contractVersion, scenarioId, bindings: [[name, value], ...] sorted by name })
fingerprint = "hmac-sha256:" + hex(HMAC-SHA256(key, message))
keyId       = hex(HMAC-SHA256(key, "dl-binding-key-id"))[0:16]
```

- Every binding with `fingerprinted: true` is included. Today that is every binding in the contract, including discovered ones such as `CONNECTOR_API_NAME` after resolution, and manual ones such as `CONNECTION_ID`.
- The plan stores the `fingerprint`, the `keyId` and the binding **names**. It never stores values. `plan.schema.json` rejects a `values` property and a plain `sha256:` fingerprint.
- `planHash` covers `{ schemaVersion, packageHash, bindings.fingerprint, bindings.keyId, observedHash, actions }`. Any binding change therefore changes the fingerprint, which changes the `planHash`, and a stale plan is refused at apply.
- **Key rotation** changes `keyId` and invalidates existing plans. That is intended: re-plan after rotating.
- **Missing key:** preflight and plan fail closed with `blocked` and never fall back to an unkeyed hash.
- The key is created once per GitHub Environment by the owner (a GitHub configuration step, not an environment change). Example: `openssl rand -hex 32`, stored as an Environment secret.

## Implementation notes (WP3)

- Canonical JSON:
  - Strings **and keys** are NFC-normalised. Keys that collide after NFC are an error.
  - `undefined` values, non-finite numbers, BigInt, functions, symbols and non-plain objects (Date, Map, class instances) throw. They are never silently dropped.
- The key secret is hex-encoded (at least 64 hex characters, 32 bytes). Missing, non-hex, odd-length or short keys throw `BindingKeyError`. A missing binding value throws `BindingValueError` listing **names only**.
- `planHash` covers `schemaVersion, scenario, githubEnvironment, packageHash, bindings {contractVersion, fingerprint, keyId, names}, observedHash, executable, blockers, actions`. `createdAt` is excluded so identical inputs reproduce the same hash.
- The observed snapshot contains business fields, an ownership flag and the scenario key only. There are no record IDs and no binding values. Members such as the agent UPN are not compared by the planner.
- `verifyPlan(approved, current)` reports `fresh`, `tampered` (the recomputed hash differs from the stored `planHash`) and which components changed.
- Example plans are committed at `tests/fixtures/plan/expected-m0-sandbox.plan.json` and `expected-empty.plan.json`, regenerated with `npm run test:update-golden`. They are produced with synthetic bindings and a fixed test key that live only in `tests/tools/plan-helpers.ts`.

## Owner corrections after WP3 review (implemented)

- **Fingerprint scope:** every contract binding has `requiredFor` (resource kinds). The planner fingerprints the bindings the scenario declares **plus** every binding required by the resource kinds present. Validation fails if a required binding is undeclared. The scenario models the order API as `resources.mockApi`, so `AZURE_SUBSCRIPTION_ID` and `MOCK_API_RESOURCE_GROUP` are always fingerprinted, and changing the Azure target invalidates an approved plan.
- **Runtime output guard** (`factory/src/safety/output-guard.ts`): before a plan is returned, every string and key is scanned for every resolved binding value, in these forms:
  - raw value (case-insensitive);
  - host form of a URL;
  - SHA-256;
  - base64.

  If anything matches, it fails closed with `OutputSafetyError` naming the path and binding, never the value. Values shorter than 6 characters are matched as whole tokens, because substring matching on them would produce false positives.

## Consequences

- Plans and reports can be shared without revealing environment identity. Without the key, the fingerprint cannot be brute-forced.
- Plans from different environments, or produced with different keys, cannot be compared by fingerprint. That is acceptable: approvals are per environment.
- A test in WP3 must prove that the same values with different keys give different fingerprints, and that no plain SHA-256 of any value appears in outputs (AC-13).
