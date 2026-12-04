# Reference: factory evidence model

Code: `factory/src/evidence/`. Schemas:

- [`schemas/evidence.schema.json`](../../schemas/evidence.schema.json): strict factory reports;
- [`schemas/legacy-spike-evidence.schema.json`](../../schemas/legacy-spike-evidence.schema.json): read-only Milestone 0 reports.

User-level overview: [evidence-and-reset.md](../evidence-and-reset.md).

## Scopes and conclusions

| Scope | Best conclusion | With manual evidence | Otherwise |
|---|---|---|---|
| `preflight` | `preflight-complete` | `preflight-complete-with-manual-evidence` | `fail`, `incomplete` |
| `scenario-validation` | `demo-ready` | `demo-ready-with-manual-evidence` | `fail`, `incomplete` |

The precedence is `fail` (any fail), then `incomplete` (any blocked, not-run or technical-spike-required, or no assertions), then with-manual-evidence, then complete. **Only `scenario-validation` may ever be `demo-ready`.** `validate.yml` produces it.

## Methods and owner attestations (Milestone 2 Slice 3)

- In a scenario-validation report every `pass` or `fail` assertion carries `method`: `automated` (the factory established it) or `owner-attested` (a manual check the repository owner performed and recorded with `attest.yml`). The Markdown shows it next to the status, for example `pass (owner-attested)`.
- A report with any owner-attested assertion must carry `attestationSummary: { ownerAttested: [...], basis: "sandbox-owner-confirmation" }`, and only scenario-validation reports may contain either (schema-enforced).
- The attestation artifact has its own strict schema, [`schemas/attestation.schema.json`](../../schemas/attestation.schema.json): validation ID, result, `method: owner-attested`, `approvalMode: sandbox-owner-confirmation`, scenario ID and version, `packageHash`, `githubEnvironment: development`, `subject {kind, hash, keyId, facts}`, `producedBy {workflow, runId, commit}`, `attestedAt`, and an optional constrained `note`. No identity, credential or environment identifier.
- **Subject hash:** HMAC-SHA256 keyed with `DL_BINDING_FINGERPRINT_KEY`, over the scenario ID, GitHub Environment and the observed subject:
  - connector (V-CN-03): internal name, auth settings, API definition, policy templates and the `CONNECTION_ID` binding;
  - agent (V-AG-02, V-AG-03): configuration, publish time and state, every component's content, the tool connector's connection references, and the connector subject hash.
- **Judgement in validate** (newest successful `attest.yml` run on `main` for this GitHub Environment, per validation):

  | Attestation | Status |
  |---|---|
  | none | `manual-evidence-required` |
  | result `pass`, consistent, current package, current subject and key, at most 7 days old | `pass` (`owner-attested`) |
  | result `fail` | `fail` |
  | malformed, provenance-invalid (workflow, event, success, branch, environment deployment, artifact name or digest), or inconsistent with its run or environment | `fail` |
  | stale subject, changed package or version, rotated key, older than 7 days | `manual-evidence-required` (re-attest) |
  | subject not observable now | `blocked` |
- Owner attestation is the owner's own observation under the development sandbox exception; it is not independent approval.

## Report pipeline

1. **Reserved IDs:** a caller-supplied ID starting with `PF-PLAN-` is rejected.
2. **Conclude** with scope.
3. **Plan attachment:** the report gets `planHash`, `packageHash`, `bindingsFingerprint`, `planSummary`, and an automatic `PF-PLAN-01` computed from `plan.executable`.
4. **Redact:** every contract binding marked `personal` or `identifier` becomes `<NAME>` in strings and keys.
5. **Output guard** and **strict schema**: either one failing stops the run.
6. **Write** JSON and deterministic Markdown. The writer re-runs the guard and the schema, and also guards the Markdown.

## Run reports

`createRunReport` aggregates step reports only if all of these hold:

- they share the scenario ID and version, scope, GitHub Environment, run ID and commit;
- each step's time range is valid;
- step names and assertion IDs are unique;
- no plan is attached to a part.

`provenance.steps` records each step's time range and assertion IDs.

## Privacy

Reports contain no GitHub actor, no record or user IDs and no binding values. The run ID is the audit link.

## Historical live examples (private development repository)

> **Historical evidence.** Live results in this section come from the maintainer's **private development repository** and one development sandbox. Those runs, logs and artifacts (including owner attestations) do not transfer to a clean repository and expire; they cannot be reproduced from the public preview. See [evidence status](../evidence-status.md).

| Historical preflight | Conclusion | Why |
|---|---|---|
| First | `fail` | V-AG-01 and PF-PLAN-01: the agent had `useModelKnowledge: true` |
| Second | `preflight-complete-with-manual-evidence` | After the admin fix. The run reported V-CN-03 and V-AG-02 (V-AG-03 was not yet attached to a prerequisite) |
| Third | `preflight-complete-with-manual-evidence` | All **three** manual validations reported: V-CN-03, V-AG-02, V-AG-03 |
