# Milestone 2: apply engine and scenario validation (design for review)

**Status: Slice 1 implemented, tested against fakes (fake GitHub API, fake Dataverse with fault injection), code-reviewed by the owner, and live-tested once end to end in `development` only (§12c). Slice 3 (owner attestations, §7, §12d) approved by the owner and live-tested once in `development` (§12e).**

- **Owner authorisation (2026-12-02):** Slice 1 may be used live **only** in the existing `development` demo sandbox, under the **development sandbox exception** in §2c.
- **Every other environment:** live writes stay **fail-closed**. They require the independent-review gate in §2a, which is unavailable for this private repository (D1, D2).
- **Claims:** the exception is **not independent approval**. It doesn't imply portability or public readiness.

**Guardrails carried forward:**

- **M0-B** stays deferred. No portability or public-readiness claim. Live work happens in the `development` sandbox only.
- No history rewrite, run deletion or secret deletion without explicit approval.

## 1. Goals and non-goals

| Goals | Non-goals (later or never) |
|---|---|
| Apply a **fresh, verified, executable** plan to factory-owned resources | Anything in production; anything not owned by the factory |
| Scenario validation that can conclude `demo-ready` only when every required check, including V-CN-03, V-AG-02 and V-AG-03, is recorded and fresh | Automating manual prerequisites (workstream, connector auth, connection, first-time tool) |
| Separate workflows and approvals for apply, validation, attestation, data reset and configuration teardown | Agent deployment from source (pending M0-B R-10); route-to-queue rules |
| Safe retries: deterministic ownership markers, idempotency, journalling, reconciliation | Cross-environment portability (M0-B) |

## 2. Rules from the owner, and how the design enforces them

| Rule | Enforcement |
|---|---|
| Apply only a fresh, verified, executable plan whose fingerprint and observed hash still match | Apply accepts a plan only through the **provenance checks** in §2b. It then checks: not tampered; `planHash` equals the approved input; `executable: true`; `packageHash` equals the checked-out package; age ≤ the maximum (D5). It **recomputes a fresh plan read-only** and requires `verifyPlan().fresh` (same fingerprint, `keyId` and `observedHash`). Before each write, it re-reads that resource. |
| Explicit, independent protected-environment approval before any write | §2a: required reviewers, **prevent self-review**, at least one trusted reviewer other than the initiator, and a `main`-only deployment branch policy. All are verified through the GitHub API as the first step, fail-closed. **Not available for this private repository today** (D1). |
| Create or update only factory-owned resources; stop on conflict, unexpected drift or manual drift | Planner decisions: `conflict`, `manual-drift`, `manual-missing` and `unsupported` make the plan non-executable. Apply executes only `create` and `update-owned`. An allow-listed write client (§5) refuses any other operation. A per-action re-read plus `If-Match` ETag means a concurrent change gives HTTP 412, and the run stops. |
| Separate workflows and approvals | Six workflows (§6), each changing one in its own GitHub Environment with its own reviewers, branch policy and typed confirmation. |
| Safe retries | Deterministic marker v2 (§4); every operation idempotent; write-ahead journal (§5); reconcile by re-planning from observed state. |
| Redacted evidence; no `demo-ready` while manual checks are unrecorded | New scopes `apply`, `reset` and `teardown` can never be `demo-ready`. Scenario validation needs a **fresh, independently approved attestation** for every manual validation (§7). The output guard and redaction cover every artifact. |
| No portability or public-readiness claim | The `docs-claims` tests cover the new documents. |

## 2a. Independent approval (owner correction)

Every write environment (`<env>-apply`, `<env>-attest`, `<env>-reset`, `<env>-teardown`) must have **all** of the following. Each changing workflow checks them through the GitHub REST API (`GET /repos/{owner}/{repo}/environments/{env}` and its deployment branch policies) **as its first step, before any network write**. If any is missing, the run is `blocked` with **zero writes**.

1. **Required reviewers** protection rule.
2. **Prevent self-review** enabled (`prevent_self_review: true`). GitHub's documentation: *"users who initiate a deployment cannot approve the deployment job, even if they are a required reviewer."* So **the initiator of an apply, reset, teardown or attestation run can never approve it.**
3. **At least one trusted reviewer or admin other than the initiator.** The check reads the reviewer list and the run's `triggering_actor`, and requires a reviewer who is not that actor. It reads the actor to decide; it never writes the actor to evidence. In practice the owner must add at least one **additional trusted reviewer** account. With a single person, no live write is possible, by design.
4. **Deployment branch policy restricted to `main`**: "Selected branches and tags" with exactly the pattern `main`. "No restriction" fails, and so does "Protected branches only" without a branch protection rule on `main`.

If GitHub cannot provide any of these for the repository's plan and visibility, **every live write stays fail-closed**. No workaround (typed confirmation, a second workflow, a label) substitutes for independent approval.

## 2c. Development sandbox exception (owner-authorised 2026-12-02)

A deliberate, tightly scoped exception to the independent-review gate. It is implemented in `factory/src/apply/gate.ts`.

- **Where:** only the GitHub Environment named `development` (the existing demo sandbox), and only while the repository is **private**. If the repository becomes public, the exception no longer applies and §2a is required.
- **How:** the changing workflows require the exact typed confirmation `APPLY` (apply) or `RESET` (reset execute). No other input substitutes.
- **Recorded as:** `approvalMode: sandbox-owner-confirmation` in every apply and reset report. It is **never** described as independent approval. Owner-attested manual checks (when attestations are added in a later slice) are labelled `method: owner-attested`, never independently approved.
- **Everything else is retained:**
  - plan-artifact provenance (§2b) and the executing-commit checks;
  - the fresh read-only re-plan and allow-listed write clients;
  - the write-ahead journal, convergence and V-CS-01;
  - redacted and guarded evidence, and the separate reset with its dry-run impact hash;
  - Environment secrets only, scoped per step.
- **Branch protection on `main`** is unavailable for this private repository on its current plan. The exception records `main protected = false` instead of requiring it. The independent-review path still requires it.
- **Separate GitHub Environments per operation (D3)** are not used for the exception: apply, validate and reset run in `development`, which holds the existing federated credential and secrets. The non-sandbox path keeps the separate-environment design.
- **What the exception does NOT cover:** any other environment, configuration, agent, Azure or connector writes, teardown, and any claim of independent approval, portability or public readiness.

## 2b. Source-branch and artifact provenance (owner correction)

Before any write, apply (and likewise reset and teardown, for their dry-run artifacts) verifies, in this order. Each failure is `fail` with **zero writes**:

1. **Executing commit:**
   - `GITHUB_REF` is `refs/heads/main`.
   - `GITHUB_SHA` equals the current head of `main` (`GET /repos/{o}/{r}/branches/main`).
   - `main` is protected.

   A non-`main` ref, a stale commit, or an unprotected `main` is refused.
2. **Plan run** (`GET /repos/{o}/{r}/actions/runs/{plan_run_id}`):
   - `path` is `.github/workflows/preflight.yml`, and the workflow name is `Preflight (read-only)`;
   - `event` is `workflow_dispatch`;
   - `status` is `completed` and `conclusion` is `success`;
   - `head_branch` is `main`;
   - `head_sha` equals the apply's `GITHUB_SHA`. If `main` moved, re-plan;
   - the run's environment equals the requested environment, read from the run's deployment record for that environment and SHA.
3. **Artifact:**
   - downloaded **only** from that run, by its exact name `preflight-<plan_run_id>`;
   - its digest is verified against the run's artifact listing;
   - an artifact from any other run, workflow, branch or commit is refused.
4. **Plan content:**
   - `scenario` (ID and version), `githubEnvironment`, `packageHash` and `planHash` equal the apply request and the checked-out package;
   - the plan is untampered (the recomputed `planHash` matches);
   - `executable: true`.

Artifacts from other workflows, branches, commits, environments or failed runs are rejected before any write.

## 3. Architecture

```mermaid
flowchart LR
  PF[Preflight / plan<br/>read-only, main] -->|plan artifact + planHash| AP
  subgraph AP[apply: env-apply, independent reviewer, main only]
    G[approval gate: reviewers + prevent self-review + other reviewer + main policy] --> P[provenance: main HEAD, plan run, artifact, plan content]
    P --> V3[fresh read-only re-plan<br/>verifyPlan fresh?]
    V3 --> W[journalled writes<br/>allow-listed client, preconditions]
    W --> RB[read-back + re-plan<br/>converged?]
  end
  AP -->|apply evidence + journal| VA[validate<br/>read-only + attestations]
  AT[attest: env-attest, independent reviewer] -->|attestation artifacts| VA
  RS[reset: env-reset] -.->|owned data only| DV[(Dataverse)]
  TD[teardown: env-teardown] -.->|owned config only| DV
  W --> DV
```

## 4. Ownership marker v2 (deterministic)

- **Format:** `[dl-factory v=2 scenario=<id> key=<key>]`, stored in `description` (proven in Milestone 0).
- The **run ID is not part of the marker**. The marker text is a pure function of scenario and key; the journal records the run.
- **Creating a record sets the marker in the same request**, so a record never exists without its marker.
- **Legacy M0 records:** a new explicit plan action, `adopt-legacy`. It is allowed only through the existing `m0-legacy` map (known marker, kind and exact name). It rewrites the marker to v2 with `If-Match` and is journalled. Once every legacy record is migrated, the map is removed.

## 5. Apply engine

**Allow-listed write client** (`factory/src/dataverse/write.ts`): a new class alongside the read-only client, not a mode of it.

| Operation | Allowed targets |
|---|---|
| `POST` create, body must contain the v2 marker | `businessunits`, `teams`, `queues`, `accounts`, `contacts`, `incidents` |
| `PATCH` with `If-Match` | the same sets, **owned records only** (marker checked in the precondition read) |
| Associate or disassociate `$ref` | `teammembership_association`, `queuemembership_association` (bound principals only) |
| `AddToQueue` | `incidents` to a scenario **records** queue |

There is **no `DELETE`** in the apply client. Anything else throws before the transport is called.

**Journal** (artifact `journal.jsonl`, redacted and guarded, schema-validated):

- For each action: `{seq, actionId, intent, preconditionHash, status: intended | done | failed | unknown, outcome}`.
- `intended` is written **before** the request, and `done`, `failed` or `unknown` after it.

**Idempotency:**

| Operation | How it stays idempotent |
|---|---|
| Create | Look up by name and v2 marker first; if present, record `done (already present)`. |
| Update | `If-Match`; a 412 stops the run. |
| Association | Add only if missing. |
| `AddToQueue` | Only if no active queue item exists. |

**Unknown outcome:** reconcile by read before any retry. Present means `done`; absent means one identical retry; still unknown means `incomplete`.

**Throttling:** `429` and `Retry-After` are honoured, with bounded retries, for reads and idempotent writes only.

**Completion:** read everything back, then re-plan. Every applied resource must be `reuse-owned` (convergence). Then write the apply evidence.

**Partial failure** leaves owned, marked records. The next run needs a **new** plan and a **new** independent approval, because the old plan is stale.

## 6. Workflow contracts

Common to every workflow:

- `workflow_dispatch` only;
- no job-level secrets; identifiers only from Environment secrets, scoped per step;
- `npm ci --ignore-scripts`; SHA-pinned actions;
- a concurrency group per environment, never cancelled in progress;
- changing workflows run the §2a gate and the §2b provenance checks **first**.

| Workflow | GitHub Environment | Inputs | Writes | Approval (§2a) | Output |
|---|---|---|---|---|---|
| `preflight.yml` (exists) | `<env>` | environment, scenario | none | none | plan, preflight evidence |
| `apply.yml` | `<env>-apply` (`main` only) | environment, scenario, `plan_run_id`, `plan_hash`, `confirm=APPLY` | create and update owned (allowlist) | independent reviewer, prevent self-review | apply evidence, journal, post-apply plan |
| `validate.yml` | `<env>` | environment, scenario, `attestation_run_ids` | none | none | scenario-validation evidence |
| `attest.yml` | `<env>-attest` (`main` only) | environment, scenario, `validation_id`, `result`, `note` | none (artifact only) | independent reviewer, prevent self-review; the approving reviewer is the attester and cannot be the initiator | attestation artifact |
| `reset.yml` | `<env>-reset` (`main` only) | environment, scenario, `dry_run_run_id`, `impact_hash`, `confirm=RESET` | DELETE owned **data** only | independent reviewer, prevent self-review | reset evidence, journal |
| `teardown.yml` | `<env>-teardown` (`main` only) | environment, scenario, `impact_hash`, `confirm=TEARDOWN-<scenario-id>` | DELETE owned **configuration** only; refuses while owned data exists; never touches manual prerequisites | independent reviewer, prevent self-review | teardown evidence, journal |

Reset and teardown use a read-only dry run that produces an impact report with an `impact_hash`. The approval binds to it, its artifact passes the §2b provenance checks (dry-run workflow, success, `main`, same commit and environment), and execution recomputes the impact and requires the same hash.

## 7. Scenario validation and attestations

**Slice 3 (owner-directed 2026-12-02): owner attestation in `development` only.** This replaces the earlier independent-attestation design for the sandbox. Independently approved attestations remain the requirement for any other environment and are not implemented.

- **`attest.yml`** (`workflow_dispatch`): the owner records the result of **one** manual validation they performed (V-CN-03, V-AG-02 or V-AG-03).
  - **Gate:** typed `ATTEST`, private repository, GitHub Environment `development` (the sandbox exception); `main` at its current head. Anything else is refused and nothing is recorded.
  - **Writes nothing:** Dataverse GET-only, GitHub GET-only. The only output is the artifact `attestation-<validationId>-<runId>` (strict schema `schemas/attestation.schema.json`).
  - **Recorded:** validation ID, result, `method: owner-attested`, `approvalMode: sandbox-owner-confirmation`, scenario ID and version, `packageHash`, `githubEnvironment`, subject `{kind, hash, keyId, facts}`, `producedBy {workflow, runId, commit}`, `attestedAt`, and an optional note.
  - **Privacy:** no identity (the run ID is the audit link), no credentials, no environment identifiers. The note is optional, at most 200 characters of letters, digits, spaces and `. , ; : ! ? ( ) ' -`. Notes that look like identifiers, hosts, addresses or binding values are **rejected**, not silently rewritten.
- **Subject binding** (`factory/src/attest/subject.ts`): HMAC-SHA256 keyed with `DL_BINDING_FINGERPRINT_KEY` over the scenario ID, GitHub Environment and the observed subject:
  - **connector** (V-CN-03): internal name, auth settings, API definition, policy templates, and the `CONNECTION_ID` the Test tab uses;
  - **agent** (V-AG-02, V-AG-03): configuration, publish time and state, every component's content (instructions, topics, tools), the tool connector's connection references, and the connector subject hash. A connector change therefore stales all three checks.
  - `modifiedon` alone, demo data and component order do not stale an attestation.
- **`validate.yml`** (read-only; `actions: read` and `deployments: read` only): for each manual validation it takes the **newest** successful `attest.yml` run on `main` that deployed to this GitHub Environment, verifies its provenance (workflow path and name, event, success, branch, environment deployment, artifact name and digest, entry), and judges it against the current scenario, package and freshly observed subject. The judgement table is in [the evidence reference](../reference/evidence-model.md#methods-and-owner-attestations-milestone-2-slice-3).
- **Freshness:** a stale subject, changed package or version, rotated key, or an attestation older than 7 days needs a new attestation. The attestation's commit is recorded and must match its run, but need not equal the validating commit, because the package hash and subject hash bind the content.
- **Conclusion:** `demo-ready` only when every automated check passes **and** V-CN-03, V-AG-02 and V-AG-03 each have a current owner-attested `pass`. Any failure (automated, attested `fail`, or a malformed, inconsistent or provenance-invalid attestation) is `fail`. Otherwise at most `demo-ready-with-manual-evidence`.
- **Transparency:** every decided assertion carries `method: automated | owner-attested`; the report carries `attestationSummary`; the Markdown prints `pass (owner-attested)` and an "Owner-attested" line. Owner attestation is never described as independent approval and makes no portability, public-readiness or customer-environment claim.
- **Known limitation:** the owner performs the check in the browser and then attests; the subject hash is observed at attestation time. A change between the check and the attestation is not detected.
- **V-CS-01** needs the owned demo data, so a `demo-ready` validation requires a Slice 1 apply first.

## 8. Evidence model changes (schema v1.1, strict)

- New scopes and conclusions: `apply` (`apply-complete`, `incomplete`, `fail`), `reset`, `teardown`. None can be `demo-ready`.
- Assertions gain an optional `method` and an `attestationRunId`.
- New strict schemas: `journal.schema.json` and `attestation.schema.json`, both guarded and redacted.
- `planSummary` gains `appliedActions` and `convergence`.
- Gate and provenance results become assertions (`AP-GATE-*`, `AP-PROV-*`), computed by the factory under a reserved prefix.

## 9. Failure and recovery cases

| Case | Behaviour |
|---|---|
| Environment lacks required reviewers, prevent self-review or an additional reviewer, or the branch policy is not `main` only | `blocked`; **zero writes** |
| Initiator is the only possible approver | `blocked`; zero writes |
| Executing ref is not `main`, `GITHUB_SHA` is not the `main` head, or `main` is unprotected | `fail`; zero writes |
| Plan run is from another workflow, failed or cancelled, ran on a non-`main` branch, a different commit or a different environment, or the artifact digest doesn't match | `fail`; zero writes |
| Plan artifact missing or expired | `blocked`; produce a new plan |
| Plan tampered, wrong hash, not executable, wrong package, too old | `fail`; zero writes |
| Fresh re-plan differs (fingerprint, `keyId`, observed state) | `fail`; zero writes; stale components listed |
| Concurrent change during apply (412 or precondition mismatch) | Stop; journal shows the last `done` step; re-plan and re-approve |
| Timeout or 5xx with unknown outcome | Reconcile by read; then `done`, one retry, or `incomplete` |
| 429 throttling | Bounded backoff for reads and idempotent writes only |
| Token expiry mid-run | Refresh through OIDC; the in-flight request is treated as unknown outcome |
| Runner crash or cancel | Next run: fresh plan from observed state; converge with a new approval |
| GitHub incident delays | Plan age limit expires stale approvals |
| Manual prerequisite changes after apply | `validate` fails; attestations stale through `subjectHash` |
| Binding value in a journal or report | Output guard fails closed; nothing uploaded |
| Reset or teardown impact differs from the approved dry run | `fail` before deletes |

## 10. Test strategy

- **Zero-write gate tests** use a fake GitHub API and a recording fake Dataverse. **Each case must record zero write requests:**
  - required reviewers missing;
  - prevent self-review disabled;
  - only the initiator can approve;
  - branch policy missing, "No restriction", or a pattern other than `main`;
  - "Protected branches only" without protection on `main`;
  - executing ref not `main`;
  - `GITHUB_SHA` not the `main` head;
  - `main` unprotected.
- **Zero-write provenance tests**, one per invalid condition:
  - plan run from another workflow path or name;
  - non-`workflow_dispatch` event;
  - run not completed or not `success`;
  - `head_branch` not `main`;
  - `head_sha` differs;
  - environment differs;
  - artifact name or digest mismatch;
  - artifact from another run;
  - plan `scenario`, `githubEnvironment`, `packageHash` or `planHash` differs;
  - plan tampered or non-executable;
  - plan too old.
- **Write-client guard:** operations outside the allowlist throw before the transport; the whole apply against a recording fake issues only allow-listed requests; no DELETE in apply.
- **Fault injection:** failure after the *k*-th write, unknown outcome, 412, 429, 5xx.
- **Property tests:**
  - convergence (apply, then re-plan, gives only `reuse-owned` or manual decisions);
  - idempotency (a second apply issues zero writes);
  - crash at every *k*, then re-plan and re-apply, converges with no duplicates and no unowned writes.
- **Freshness:** every `verifyPlan` component changed in turn means zero writes.
- **Attestations:**
  - missing, stale, wrong package or environment, failed provenance, `result: fail` and a self-approved attestation run each block `demo-ready`;
  - all fresh and independently approved allows `demo-ready`.
- **Workflow contract tests:**
  - per-step secret scope;
  - write environments only on changing jobs;
  - the gate and provenance steps are first;
  - confirm inputs;
  - no DELETE in `apply.yml`;
  - distinct environments per workflow;
  - `actions: read` only where artifacts are fetched.
- **Golden artifacts:** apply evidence, journal, attestation and validation reports, with synthetic bindings, guard-checked.
- **Live:** only after D1 and D2 are satisfied and the owner approves each run.

## 11. Acceptance criteria (M2-AC)

| ID | Criterion |
|---|---|
| 01 | Every changing workflow verifies **required reviewers**, **prevent self-review**, **at least one reviewer other than the initiator** and a **`main`-only deployment branch policy** through the GitHub API before any write. Each missing condition gives `blocked` with **zero recorded writes** (fake API tests). Verified live only once D1 is satisfied |
| 02 | The executing ref must be `main` at the current `main` head, with `main` protected. A non-`main` ref, a stale SHA or an unprotected `main` gives zero writes |
| 03 | Plan-artifact provenance (§2b): another workflow, event, branch, commit, environment, failed run, artifact name or digest, or mismatched plan content each give **zero writes** |
| 04 | A plan that is tampered, has a different hash, is non-executable, has a different package or is too old gives zero writes |
| 05 | A fresh re-plan with a different fingerprint, `keyId` or `observedHash` gives zero writes |
| 06 | The write-client allowlist is proven like the read-only guard; apply has no DELETE |
| 07 | Every create carries the v2 marker in the same request; updates use `If-Match` on owned records only; a 412 stops the run |
| 08 | Convergence, idempotency and crash-at-every-k property tests pass |
| 09 | The journal is written ahead of each write, redacted, guarded and schema-valid |
| 10 | `adopt-legacy` migrates only records in the explicit `m0-legacy` map; negative cases issue no write |
| 11 | `validate.yml` is read-only (GET-only proof); attestations bind by `subjectHash` and provenance; a stale, self-approved or provenance-failed attestation means not `demo-ready` |
| 12 | No `apply`, `reset` or `teardown` report can be `demo-ready`; `scenario-validation` is `demo-ready` only with current `pass` attestations for V-CN-03, V-AG-02, V-AG-03 and every other manual check: owner-attested in `development` (Slice 3), independently approved elsewhere (not implemented) |
| 13 | `reset.yml` deletes only owned data matching the approved, provenance-verified impact hash; never configuration |
| 14 | `teardown.yml` refuses while owned data exists, never deletes manual prerequisites, and matches the approved, provenance-verified impact hash |
| 15 | Workflow contract tests enforce secret scope, separate environments, gate and provenance steps first, and confirm inputs |
| 16 | Evidence schema v1.1 stays strict; output guard on every artifact |
| 17 | **LIVE** (`development` only, sandbox exception §2c, each step owner-approved): Slice 1 applied, validated and reset; post-apply re-plan converged; evidence redacted and labelled `approvalMode: sandbox-owner-confirmation`. Outside `development`, only after D1 and D2 are satisfied |
| 20 | The sandbox exception applies only to `development` while the repository is private, with the exact typed confirmation. Tested: a public repository, a wrong confirmation, or any non-`development` environment without independent review means zero writes. Evidence never claims independent approval |
| 18 | Docs and `docs-claims` tests updated; no portability or public-readiness claim |
| 19 | Coverage gate still ≥ 90 % of lines on `factory/src`, with the new modules included |
| 21 | **Slice 3:** `attest.yml` is `workflow_dispatch`, refuses anything but `development` with typed `ATTEST` on the current `main`, and writes nothing except the strict, redacted attestation artifact. Tested: every refusal, zero Dataverse writes, GET-only GitHub access, no identity, no identifiers, no binding values |
| 22 | **Slice 3:** attestations are bound to scenario ID and version, package hash, GitHub Environment, validation ID, result, HMAC subject hash and key ID, producing workflow, run and commit. Tested: connector changes stale V-CN-03, V-AG-02 and V-AG-03; agent configuration, publishing, component, tool or connection-reference changes stale V-AG-02 and V-AG-03 |
| 23 | **Slice 3:** validation rejects missing, failed, wrong-environment, wrong-package, stale, expired, key-rotated, malformed, inconsistent and provenance-invalid attestations; the newest attestation wins; `demo-ready` only with all automated checks passing and three current owner-attested passes |
| 24 | **Slice 3:** every scenario-validation assertion is labelled `automated` or `owner-attested`; `attestationSummary` is required with owner attestations and allowed only in scenario validation; no claim of independent approval, portability, public readiness or customer-environment support |
| 25 | **LIVE Slice 3** (`development` only, after owner review): three owner attestations, then a read-only validation reaching `demo-ready` with the three checks listed as owner-attested |

## 12. Smallest safe first slice

**Slice 1: owned demo data only, with the full safety envelope.**

- **Writes:** `create` for `account`, `contact` and `case`, plus `AddToQueue` into the **records** queue. Any other `create`, `update-owned` or `adopt-legacy` action is refused as "not in slice 1".
- **Included:**
  - the §2a gate and §2b provenance checks;
  - plan verification and a fresh re-plan;
  - a write client with a slice-1 allowlist;
  - the journal, read-back and convergence check;
  - apply evidence;
  - `validate.yml` with V-CS-01 (no attestations yet, so never `demo-ready`);
  - `reset.yml` for the same data kinds.
- **Implementation order once separately approved:**
  1. Offline implementation and tests against fakes (fake GitHub API, fake Dataverse with fault injection). Every real write workflow stays fail-closed: the gate blocks it.
  2. Live runs only after D1 and D2 are satisfied and the owner approves each run.
- **Later slices:**
  - slice 2: `adopt-legacy` and configuration create/update, including memberships;
  - slice 3: attestations and `demo-ready`;
  - slice 4: mock API apply (Bicep what-if, then deploy);
  - slice 5: teardown.

## 12a. Slice 1 as implemented (notes for review)

- **Code:**
  - `factory/src/apply/` (`gate.ts`, `provenance.ts`, `journal.ts`, `apply.ts`) and `factory/src/reset/reset.ts`;
  - `factory/src/dataverse/write.ts` (`SliceOneWriteClient`, `OwnedDataDeleteClient`) and `factory/src/github/api.ts` (GET-only);
  - `factory/src/plan/marker.ts` (marker v2);
  - CLIs `apply.ts` and `reset.ts`, and `preflight.ts --validate`.
- **Workflows:** `apply.yml`, `validate.yml`, `reset.yml`.
- **Slice scope:**
  - `create` for account, contact and case;
  - `update-owned` for a case **only** when its only difference is missing queue placement. That is fixed with `AddToQueue`, never a PATCH, and it was needed so a partially failed apply can be completed.
  - Everything else is refused (`AP-SLICE-01`).
- **ETags:** Slice 1 performs no updates, so no `If-Match` request exists yet; ETag preconditions arrive with configuration updates in slice 2. Every Slice 1 write is guarded by a read precondition: owned and absent before create, not already queued before `AddToQueue`. An unowned record with the same name stops the run.
- **Unknown outcomes:** creates and `AddToQueue` reconcile by read before a single retry. `429` is retried after backoff.
- **Validation:** `validate.yml` evaluates every scenario validation with scope `scenario-validation`. V-CN-03, V-AG-02 and V-AG-03 stay `manual-evidence-required`, because attestations are slice 3, so the result is never `demo-ready`.
- **Reset dry run:** reported under scope `preflight` with step `reset`, because it changes nothing. Execution is scope `reset` with `approvalMode`.
- **Reset delete recovery (owner correction before the first live run):** every delete targets only an id from the freshly recomputed impact set whose hash equals the approved one; the delete client enforces the same allowlist.
  - 2xx or 404: done.
  - HTTP 429: bounded backoff (at most `MAX_THROTTLE_RETRIES` = 3 retries, 1 s, 2 s, 3 s), then `incomplete`.
  - Thrown error, timeout or 5xx: re-read that exact record. Absent: `done` (reconciled). Present: retry the **same** delete once. Still unresolved, or its state unreadable: stop as `incomplete`.
  - Other 4xx: `fail`.
  - After a stop, `RS-VERIFY-01` is `blocked` (not `fail`) and the remaining owned records are reported. Completion needs a **new dry run**: once anything was deleted, the old impact hash no longer matches, so the old approval is refused with zero deletes.
  - Tested against fakes for every owned-data deletion (account, contact, case): lost response, lost request, 429, 5xx, unresolved then a new dry run to completion, 429 beyond budget; non-owned same-name records survive every path.

## 12b. Live sequence for Slice 1 (owner-defined review points)

All four review points were completed on 2026-12-02 (§12c).

1. Code review of Slice 1.
2. After approval: a live `development` preflight, then a live apply with the typed `APPLY` confirmation. Report the redacted evidence, convergence and the validation result.
3. A reset **dry run**, then stop for the owner's review of its impact artifact.
4. After approval: the real reset (`RESET`), then a final read-only preflight proving the owned demo data is gone and the configuration is intact.

## 12c. First live sandbox cycle (2026-12-02)

> **Historical evidence.** Live results in this section come from the maintainer's **private development repository** and one development sandbox. Those runs, logs and artifacts (including owner attestations) do not transfer to a clean repository and expire; they cannot be reproduced from the public preview. See [evidence status](../evidence-status.md).

`development` only, sandbox exception (§2c), every report `approvalMode: sandbox-owner-confirmation` (not independent approval). All runs on the same `main` commit after green CI.

| Step | Result |
|---|---|
| Preflight (read-only) | `preflight-complete-with-manual-evidence`; plan executable, no drift; 3 creates (account, contact, case), 5 reuse-owned, 3 manual-present |
| Apply (`APPLY`) | `apply-complete`; every gate, provenance and plan check passed, including `PROV-RUN-ENV` and `PROV-ARTIFACT-DIGEST` (verified live for the first time); 4 writes (3 creates, 1 `AddToQueue`), journal 8 entries; re-plan converged (all reuse-owned); V-CS-01 pass |
| Validation after apply | `demo-ready-with-manual-evidence`: V-CN-03, V-AG-02 and V-AG-03 remain manual, so not `demo-ready` |
| Reset dry run | 3 owned records (1 case, 1 contact, 1 account); impact hash recorded; nothing deleted |
| Reset (`RESET`) | `reset-complete`; impact recomputed equal to the approved hash; 3 deletes (HTTP 204), no retries; none remaining; business unit and both scenario queues intact |
| Final preflight (read-only) | `preflight-complete-with-manual-evidence`; plan executable, again 3 demo-data creates; plan hash identical to the pre-apply plan (a clean round trip) |

Identifier scans of every artifact found no GUIDs, hosts or addresses. This is one sandbox cycle in one environment: it makes no portability, public-readiness or independent-approval claim (M0-B pending).

## 12d. Slice 3 as implemented (notes for review)

- **Code:** `factory/src/attest/` (`subject.ts`, `attest.ts`, `verify.ts`), `factory/src/cli/attest.ts`, `preflight.ts --validate` (attestation lookup), evidence `method` labelling and `attestationSummary`; schema `schemas/attestation.schema.json`.
- **Workflows:** new `attest.yml`; `validate.yml` gains `actions: read`, `deployments: read` and the read-only token in its main step.
- **Tests:** `tests/factory/attest.test.ts` and schema fixtures (`tests/fixtures/schemas/attestation/`, evidence 04 and 11–13).
- **Live unknowns, all fail-closed:**
  - the subject reads select `connectors.openapidefinition` and `policytemplateinstances`, `bots.publishedon`, `statecode` and `statuscode`, `botcomponents.componenttype`, and `connectionreferences`. A column or table that is not readable makes `attest.yml` refuse, with no output, and leaves validation at `demo-ready-with-manual-evidence`;
  - `GET /actions/workflows/attest.yml/runs` with the workflow's token.

## 12e. First live Slice 3 cycle (2026-12-02)

> **Historical evidence.** Live results in this section come from the maintainer's **private development repository** and one development sandbox. Those runs, logs and artifacts (including owner attestations) do not transfer to a clean repository and expire; they cannot be reproduced from the public preview. See [evidence status](../evidence-status.md).

`development` only. Owner attestation is the owner's own observation under the sandbox exception, not independent approval. No portability, public-readiness or customer-environment claim.

| Step | Result |
|---|---|
| Preflight (read-only) | `preflight-complete-with-manual-evidence`; plan executable, no drift; 3 demo-data creates |
| Apply (`APPLY`) | `apply-complete`; 26 of 26 checks pass; 4 writes; converged; V-CS-01 pass |
| Owner's browser checks | V-CN-03: Test tab `GetOrder(DELAY-1001)` returned 200, `delayed`, revised date 2026-12-05 (a first attempt returned 400 because the parameter field held `orderNumber = DELAY-1001` instead of the value; corrected input, not a product change). V-AG-02: tool `Get order status` completed and the answer was delayed, revised 5 December 2026. V-AG-03: "What is the capital of France?" received only the fallback |
| Attestations (`ATTEST`, `pass`) | three historical runs (V-CN-03, V-AG-02, V-AG-03): all gate, provenance and schema checks pass; the connector and agent subject reads work live; no identity or identifiers |
| Validate (read-only) | historical run: **`demo-ready`**; 25 automated passes plus 3 owner-attested passes, each with `subject: current`; `attestationSummary.ownerAttested = [V-AG-02, V-AG-03, V-CN-03]`; plan executable, all reuse-owned or manual-present |

Live unknowns from §12d are resolved: the subject columns and tables are readable, and the attestation run listing works with the workflow token.

## 13. Decisions for the owner

| # | Decision | Status and recommendation |
|---|---|---|
| **D1 (blocker for live writes outside `development`)** | GitHub documents **required reviewers** (and wait timers) as **public-repository-only on GitHub Free, Pro and Team**. For this **private** repository, the GitHub-native options are **GitHub Enterprise**, or keeping live writes disabled until the repository can safely become public after the public-preview release checklist (owner decision 2026-12-03: M0-B is no longer required for an experimental public preview; it remains required for portability and general-availability claims). **GitHub Pro does not enable required reviewers on private repositories**, which corrects the earlier draft. GitHub also documents environments, environment secrets and deployment branch policies in private repositories as Pro, Team or Enterprise features. The `development` environment and its secrets work today, but it has **no protection rules and no branch policy**, and the account's plan could not be read through the API. | **Live writes outside `development`: BLOCKED** (fail-closed §2a gate). In `development`, the owner-authorised **sandbox exception** (§2c) replaces D1 for Slice 1 only. The independent-review path remains mandatory for every other environment and for any public or customer use: GitHub Enterprise, or a public repository with a second trusted reviewer. Since the public-preview hardening, a pre-credential `write-guard` job enforces this before any secrets are issued. No GitHub Pro recommendation. |
| **D2 (blocker for live writes outside `development`)** | Independent review: prevent self-review on every write environment, and **at least one additional trusted reviewer or admin** besides the owner | Required for every non-`development` environment. Not satisfied by the sandbox exception, which is recorded as `sandbox-owner-confirmation`, not independent approval. |
| D3 | Separate GitHub Environments per operation, each with its own federated credential subject | Yes (part of §6). |
| D4 | A read-only Entra identity for preflight and validate; the broad identity only for writes | Yes, in slice 2 or later; gives the read path true least privilege. |
| D5 | Ownership store: description marker v2, `dl_` columns, or a ledger table | Marker v2 now; revisit with the core solution. |
| D6 | Maximum plan age between plan and apply | 4 hours |
| D7 | Mock API apply | Slice 4 |
| D8 | Attestation: one independent attester, or two distinct reviewers, for `demo-ready` | One independent attester (never the initiator); configurable to two |
| D9 | Journal storage | Artifact only (immutable, redacted); reconciliation uses observed state |
| **D10** | Slice 1 implementation | **Approved by the owner on 2026-12-02** for implementation and for live end-to-end testing in `development` only, under §2c. Live runs follow the review points in §12b. |
