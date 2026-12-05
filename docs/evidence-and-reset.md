# Evidence and reset

## Evidence files

Every spike writes `evidence/<spike>.json` and `evidence/<spike>.md`, uploads them as a workflow artifact, and appends the Markdown to the run summary. Evidence identifies the **GitHub Environment name**, commit, actor and run ID. Before anything is written, `redact()` in [spikes/lib.ts](../spikes/lib.ts) replaces every binding value with `<NAME>`: environment URL, tenant, subscription and client IDs, the demo user's sign-in name, the connection ID and the connector API name. It is unit-tested.

## Assertion statuses

| Status | Meaning |
|---|---|
| `pass` | Checked automatically and matched the expected value |
| `fail` | Checked automatically and did not match |
| `blocked` | Could not be checked because a dependency is missing (for example, no permission) |
| `manual-evidence-required` | A person must perform or confirm this check |
| `not-run` | Deliberately not executed in this run |
| `technical-spike-required` | No proven route exists yet |

## Conclusions

The conclusion is computed by `conclude()` in [spikes/lib.ts](../spikes/lib.ts) and unit-tested in [tests/evidence.test.ts](../tests/evidence.test.ts). Every report carries a **scope**:

- `spike`: one capability was checked. The best possible result is `spike-complete`.
- `scenario-validation`: a complete scenario was validated end to end. **Only this scope may ever conclude `demo-ready`.** `Validate scenario (read-only)` produces it; manual checks count only through current owner attestations (`development` only, see [the evidence reference](reference/evidence-model.md#methods-and-owner-attestations-milestone-2-slice-3)).

The first matching row applies:

| Condition | `spike` scope | `scenario-validation` scope |
|---|---|---|
| Any `fail` | `fail` | `fail` |
| Any `blocked`, `not-run` or `technical-spike-required` (or no assertions) | `incomplete` | `incomplete` |
| Any `manual-evidence-required` | `spike-complete-with-manual-evidence` | `demo-ready-with-manual-evidence` |
| Everything `pass` | `spike-complete` | `demo-ready` |

Unrecorded manual checks therefore never produce a plain `spike-complete` or `demo-ready`; in scenario validation a manual check is decided only by a current owner attestation, and the report labels it `owner-attested`. Each report lists what remains under **Failing**, **Remaining before this can be called demo-ready**, and **Needs manual evidence**.

**Workflow run status.** Preflight and validation runs fail (red) when the evidence concludes `fail`; `incomplete` and `…-with-manual-evidence` runs succeed technically, but the report says what is not ready. Apply and reset runs fail on `fail` **and** on `incomplete` (refused approval or provenance, changed impact, a partial change), so an unfinished change is never green. An attestation run fails when it is refused, and then records nothing. Invalid usage (for example a malformed run ID or hash) fails before anything is read or written. Evidence artifacts are uploaded even when the run fails.

## Factory evidence (Milestone 1, strict)

Reports written by the factory (preflight now, scenario validation later) follow [`schemas/evidence.schema.json`](../schemas/evidence.schema.json). There are no extra fields, and the scopes are `preflight` and `scenario-validation` only. Milestone 0 spike reports are read only through [`legacy-spike-evidence.schema.json`](../schemas/legacy-spike-evidence.schema.json) (`factory/src/evidence/legacy.ts`). They can never be written or converted as factory evidence.

Every factory report passes this pipeline (`factory/src/evidence/report.ts`). A report that fails a step is never returned or written:

1. **Conclude** with scope. `preflight` reaches at most `preflight-complete` or `preflight-complete-with-manual-evidence`; only `scenario-validation` can be `demo-ready`.
2. **Plan attachment.** When a plan is attached, the report carries `planHash`, `packageHash`, `bindingsFingerprint` and a `planSummary`, plus an automatic assertion `PF-PLAN-01`. A blocked plan therefore always makes the report `fail`.
3. **Redact.** Every binding the contract marks as `personal` or `identifier` becomes `<NAME>` in strings and object keys. This is driven by the contract, so a new binding needs no code change.
4. **Output guard.** If any resolved binding value is still present (raw, host form, SHA-256 or base64), the run fails closed.
5. **Strict schema validation**, which also fails closed.
6. **Write** JSON and a deterministic Markdown rendering. The writer re-runs steps 4 and 5 and also guards the Markdown.

Additional rules:

- **Reserved IDs.** Assertion IDs starting with `PF-PLAN-` are computed by the factory. A caller-supplied one is rejected, so a blocked plan can never appear as passing.
- **Run reports** (`createRunReport`) aggregate parts only if every part shares the scenario ID and version, scope, GitHub Environment, run ID and commit. Each part's time range must be valid, and assertion IDs and step names must be unique. `provenance.steps` records each child step's time range and assertion IDs.
- **No actor.** The GitHub actor is never written into factory evidence or Markdown, and the schema rejects an `actor` field. The run ID is the audit link.
- **Minimum value length.** Binding values shorter than 8 characters are rejected at resolution (planner, redactor and guard all fail closed), so redaction and the guard use plain substring matching with no exception.

Examples, using synthetic bindings:

- [preflight-current-sandbox.md](../tests/fixtures/evidence/preflight-current-sandbox.md): `fail`, because of the agent's required drift.
- [preflight-after-fix.md](../tests/fixtures/evidence/preflight-after-fix.md): `preflight-complete-with-manual-evidence`.

## Ownership model

- Every record the factory creates carries an ownership marker in its `description` field, set in the same request that creates it. The factory (Milestone 2) writes the deterministic **v2 marker** `[dl-factory v=2 scenario=<scenario id> key=<stable key>]`; it names no run, and the run is recorded in the journal instead. Records created by the Milestone 0 spikes carry the older marker `[dl-factory scenario=<id> run=<run id> key=<key>]`, which the factory recognises only through the scenario's explicit `m0-legacy` ownership map. There are no dedicated ownership columns.
- Before creating, the factory looks for an existing record by name:
  - not found: **create**;
  - found with the factory marker: **reuse-owned** or **update-owned**;
  - found without the marker: **conflict**. The factory stops and never takes over a record it did not create.
- Admin-created prerequisites (workstream, connector) are **bound by name and validated read-only**. The factory never modifies them.

## Reset (data)

The factory reset is the `Reset owned demo data` workflow (Milestone 2 Slice 1, `development` only). Step by step: [operator runbook](operator-runbook.md#step-6-reset-owned-demo-data-dry-run-read-only).

1. **Dry run (read-only).** Finds this scenario's owned demo data (cases, then contacts, then accounts) by name and exact ownership marker, and writes `impact.json` with counts and an `impactHash`. The hash binds the approval to the exact records; record IDs are hashed in and never written out.
2. **Execute** needs the typed `RESET` confirmation, the dry-run run ID and its `impactHash`. It verifies the approval gate, that the run is on the current head of `main`, and the dry-run run and artifact (same workflow, successful, same commit, at most 4 hours old, matching digest). It then **recomputes** the impact. Any difference means zero deletes.
3. **Deletes** only IDs in that verified set, through an allow-listed delete client. Recovery: a lost response, timeout or 5xx re-reads the exact record (absent: done; present: one retry of the same delete; still unresolved: `incomplete`); 429 gets bounded backoff.
4. **Verifies** that no owned demo data remains and that the business unit and scenario queues are intact. An `incomplete` reset needs a new dry run and a new approval.

The Milestone 0 spike S7 was the feasibility version of this reset. It remains spike code only and is not the factory reset.

## Teardown (configuration)

Removing factory-owned **configuration** (business unit, team, queues, agent, solution) is a separate operation. It needs its own approval and is never part of a data reset. ⏳ Not implemented yet.

Admin-created prerequisites are **never** torn down by the factory. Remove them in the portal.
