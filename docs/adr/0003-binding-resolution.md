# ADR 0003: Environment-binding contract and resolution model

- **Status:** proposed for review (WP2). Bindings marked provisional are finalised by M0-B.
- **Date:** 2026-12-02
- **Owner refinement 2:** reject environment-specific binding values in scenario and package source, but allow normal business scenario values.

## Context

Milestone 0 showed which values differ per environment: URL, tenant, client IDs, the agent user, connector API name, managed-identity subject, connection ID and API host. Some come from GitHub configuration, some are discovered read-only, and some exist only after a manual step. Scenario source must stay environment-neutral but keep its business content.

## Decision

1. **One contract:** `contracts/environment-bindings.json` (`schemas/bindings.schema.json`) lists every binding by **name**, with:
   - `source`:
     - `github-secret`;
     - `github-variable-or-secret` (secret preferred, so logs are masked);
     - `discovered` (read-only, with a `discovery` rule);
     - `manual-then-secret` (an admin records it after a manual prerequisite);
   - `sensitivity`: `personal` (secret only) or `identifier`. Both are redacted from every output;
   - `provisional`: `true` while cross-environment behaviour is unproven. Today that is `CONNECTOR_API_NAME`, `CONNECTOR_MI_SUBJECT` and `CONNECTION_ID`, pending M0-B;
   - `fingerprinted`: included in the HMAC plan fingerprint (ADR 0002);
   - `usedBy`: phases.
2. **Scenarios reference bindings by name** (`bindings[].name`, `members[].binding`). The schema has no field that can hold a binding value. Validation also requires every used binding to be declared and every declared binding to exist in the contract.
3. **Environment-value check** (`factory/src/schema/environment-values.ts`) runs over every string in scenario and package documents. It rejects:
   - Dataverse hosts (except `example` and `contoso`);
   - org unique names;
   - GUIDs (except the all-zero GUID);
   - 32-hex connection IDs;
   - `shared_…` connector API names;
   - `*.onmicrosoft.com` UPNs;
   - Azure resource hosts;
   - e-mail addresses outside reserved domains (RFC 2606/6761: `example.com/org/net`, `.example`, `.test`, `.invalid`).

   Business values stay valid: fictional names, `@example.com` addresses, queue and team names, order numbers (`DELAY-1001`), dates, case titles, and double-underscore binding tokens in agent source. Hash fields (`sha256`, `*Hash`, `fingerprint`) are exempt. Findings show only a 4-character excerpt, never the full value.
4. **Resolution order at run time (WP4):**
   1. read GitHub-provided bindings;
   2. resolve discovered bindings read-only;
   3. report missing manual bindings as `manual-evidence-required` or `blocked`;
   4. fingerprint;
   5. redact.

   Provisional bindings are resolved, but every report flags them as provisional.

## Owner corrections after WP3 review (implemented)

- **Legacy ownership:**
  - It uses an explicit, one-time `compatibility.legacyOwnership` map, valid only under `m0-legacy`.
  - Markers must be in the factory's fixed `KNOWN_M0_MARKERS` (`factory/src/plan/legacy.ts`); a scenario cannot invent them.
  - Adoption requires the factory ownership flag, that exact marker, the same kind and the exact (case-sensitive, NFC) name. A resource is never adopted by name alone.
- **Drift severity** is defined by the factory per field (`severityOf`). The display case of `name` is advisory; every other compared field is required. Required drift on a manual resource gives `manual-drift`, which blocks the plan. Advisory drift goes to `warnings`.
- **Membership** is compared as `boundMembers: { <BINDING_NAME>: boolean }`. Preflight resolves identities internally. UPNs, user GUIDs and hashes of either never enter snapshots, plans or reports.
- **Name matching** is NFC-normalised and case-insensitive, like Dataverse. Display case is preserved, and more than one normalised match is a conflict.

## Consequences

- The same package can target any environment that supplies the contract's bindings. **That this works in practice is claimed only after M0-B.**
- A false positive in the environment-value check (for example, a fictional order number that happens to be 32 hex characters) is fixed by changing the business value, not by weakening the rule.
- **Agent source is scanned too** (owner correction): `.mcs.yml`, the connector definition and the deployment-settings template go through `factory/src/schema/agent-source.ts`. There is no blanket exemption.
  - GUIDs, URLs and placeholders pass only if `contracts/agent-source-allowlist.json` lists them, with provenance. The allowlist is schema-validated by `agent-allowlist.schema.json`.
  - Today it holds one Microsoft template node GUID (proven by the S4 scaffold), two public Microsoft identity endpoints, and three binding placeholders.
  - Every other GUID, URL, UPN, connector API name, connection ID or environment host fails.
- **`publishedOn` is removed from source.** It is generated platform state. The `pac copilot init` scaffold omits it, and that scaffold was packed, imported and published successfully (Milestone 0 spike S4), so the source format does not need it. `npm run sanitize:agent` strips it, and validation fails if it reappears.
