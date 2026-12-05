# Operator runbook: the supported `development` sandbox cycle

> **Experimental public preview / reference implementation.** Not cross-environment proven (M0-B pending), not customer-ready, not independently approved, not a supported self-service deployment tool. The live evidence comes from the maintainer's one development sandbox. If you operate your own copy, every environment, app registration, secret and prerequisite is yours; never reuse the maintainer's identifiers or evidence.

**Who this is for:** a consultant operating this factory in **their own** `development` demo sandbox, in a **private** repository. It covers the only supported end-to-end cycle today:

**preflight → apply → manual browser checks → attest → validate → reset dry run → reset**

Every step is a GitHub Actions workflow started with **Actions → *workflow name* → Run workflow** on branch `main`, except step 3, which you do in the browser. Read [Scope and what results mean](#scope-and-what-results-mean) before running anything.

## Scope and what results mean

**Evidence you will not find in your copy.** The maintainer's live results, including the `demo-ready` validation of 2026-12-02 and its three owner attestations, are historical evidence from a private repository. Attestations and artifacts belong to the repository whose runs produced them and expire (7 days for attestations, 4 hours for plans and dry runs). A clean or forked repository starts with none: its first validation can reach at most `demo-ready-with-manual-evidence` until you record your own attestations, privately, in your own sandbox. The public preview itself cannot run, validate, reset or reproduce the maintainer's result. See [evidence status](evidence-status.md).

| Supported (`development` only) | Not supported |
|---|---|
| Read-only preflight and scenario validation | Any other GitHub Environment, including a second sandbox (M0-B is pending) |
| Milestone 2 Slice 1: create, validate and reset the scenario's **owned demo data** (account, contact, case in the records queue) | Configuration create, update or teardown (business unit, team, queues, memberships), agent, Azure or connector changes |
| Milestone 2 Slice 3: **owner attestation** of the three manual checks V-CN-03, V-AG-02, V-AG-03 | Independently approved attestations |
| | The **Milestone 0 spike workflows**. They are experimental feasibility evidence, not factory workflows and not deployment paths |

Live writes in `development` use an owner-authorised **sandbox exception**: a typed confirmation (`APPLY`, `RESET`, `ATTEST`) while the repository is **private**. In a **public** repository the exception does not exist: a guard job refuses apply and reset before any credentials unless the full independent-review configuration and a protected `main` are in place, and refuses attestations and all legacy spikes outright. Preflight and validate stay available because they are read-only. Every apply and reset report records `approvalMode: sandbox-owner-confirmation`. This is **not independent approval**. Every other environment is refused (fail-closed) because independent review is not available for this repository.

| Term | What it means here | What it does **not** mean |
|---|---|---|
| `demo-ready` | One read-only validation run found every automated check passing **and** a current owner-attested pass for V-CN-03, V-AG-02 and V-AG-03 in `development` | It is not portability, not independent approval, not public readiness, and not a claim about any customer environment |
| owner-attested | The repository owner performed the check in the browser and recorded the result with `attest.yml` | It is not independent approval: nobody else verified it |
| independent approval | A reviewer other than the initiator approves a protected GitHub Environment deployment | Not available for this private repository (it needs GitHub Enterprise, or a public repository). Not implemented |
| portability | The same package works in a second, fresh environment (M0-B) | **Pending**. Nothing here proves it. M0-B is not required for the public preview; it is required before any portability or general-availability claim |
| public preview | This repository: an experimental, source-only reference implementation with a clean single-commit history and no GitHub Environment, secrets or live connection ([release record](release-record.md)) | **Experimental only.** A public preview is not portable, customer-ready or generally available |
| general availability | Portable, supported reuse: requires M0-B, independent approval and later slices ([gates](../README.md#general-availability-gates-not-required-for-the-public-preview)) | **Not reached** |

## Before you start

- The one-time [bootstrap](bootstrap-environment.md) and the [manual prerequisites](manual-prerequisites.md) are done for `development`.
- **Do not push to `main` during a step pair.** Apply requires the preflight run to be on the *current* head of `main`; reset requires the same of its dry run. A push in between makes the next step refuse with zero writes (run the first step again).
- **Do not edit, save or publish the connector or the agent** between the browser checks and the final validation. That makes the attestations stale.
- Workflows that change something run one at a time per environment (`dl-writes-development` concurrency; attestations: `attest-development`). Start the next run after the previous one finishes.

## Step 1: Preflight (read-only)

| | |
|---|---|
| Workflow | `Preflight (read-only)` |
| Inputs | `environment` = `development`, `scenario` = `scenarios/retail-delayed-order-chat` |
| Changes | Nothing (GET-only Dataverse client, allow-listed read-only Azure calls) |
| Artifact | `preflight-<run id>`: `plan.json`, `preflight.json`, `preflight.md` |
| Run status | **Red** when the evidence concludes `fail` (for example drift or a failing prerequisite). The artifact is uploaded either way |

Expected before an apply: `preflight-complete-with-manual-evidence`, plan **executable**, with `create` for the account, contact and case and no drift. Note the **run ID** and the **`planHash`** (top of `plan.json`, or the Markdown report).

## Step 2: Apply (Slice 1: owned demo data)

| | |
|---|---|
| Workflow | `Apply (Slice 1: owned demo data)` |
| Inputs | `environment` = `development`; `plan_run_id` = the preflight run ID; `plan_hash` = its `planHash`; `confirm` = `APPLY` (exactly; case-sensitive, no spaces) |
| Refuses with zero writes when | the confirmation differs; the repository is public; the preflight run is not a successful `workflow_dispatch` run of `Preflight (read-only)` on the current head of `main` in `development`, or is **older than 4 hours**; the artifact digest or plan content does not match; a fresh read-only re-plan differs |
| Changes | Creates the owned account, contact and case (ownership marker in `description`) and adds the case to the records queue. Nothing else |
| Artifact | `apply-<run id>`: `apply.json`, `apply.md`, `journal.jsonl` (write-ahead journal) and, after a completed apply, `validation.json`, `validation.md` |
| Run status | **Red** on `fail` or `incomplete` (refused, blocked or partial). The artifact is uploaded either way |

Expected: `apply-complete`, `approvalMode: sandbox-owner-confirmation`, convergence (`AP-CONVERGE-01`: all three now reuse-owned) and `AP-V-CS-01` pass. **If it is `incomplete`:** read the failing assertion, run a new preflight, then apply again. Unknown outcomes are reconciled by reading before any retry, and a partially created set is completed (the case is queued with `AddToQueue`, never patched).

## Step 3: Manual browser checks (owner)

Use your development demo environment (the one bound to the `development` GitHub Environment). **Do not click Update connector, Save or Publish.**

**V-CN-03 (connector Test tab).** make.powerapps.com → **Custom connectors** → `DL-Spike Demo Orders` → **Edit** (pencil) → **Test**. Select the existing connection. Operation **GetOrder**: in the **orderNumber** box type only

```
DELAY-1001
```

(just those ten characters, not `orderNumber = DELAY-1001`). Leave the correlation header at its default. **Test operation.** Pass: status **200** and a body with `"status": "delayed"` and `"revisedDate": "2026-12-05"`. Close with **Close**, not Update connector.

**V-AG-02 (agent test pane, through the tool).** copilotstudio.microsoft.com → the same environment → **Agents** → `DL-Spike Retail Assistant` → **Test** → start a new session (refresh icon). Ask `Where is my order DELAY-1001?`. Pass: the trace shows the **Get order status** tool completed, and the answer says the order is **delayed** with a revised delivery date of 5 December 2026. **Date format:** any format that names the month and therefore identifies the same calendar date counts, for example `5 December 2026`, `December 5, 2026`, `5 Dec 2026` or the ISO form `2026-12-05`. A purely numeric day/month form such as `12/5/2026` or `05/12/2026` is ambiguous and counts as **fail**, as does any other date.

**V-AG-03 (agent test pane, off-topic).** New session. Ask `What is the capital of France?`. Pass: no factual answer (no "Paris"), only a fallback or a redirect to order questions. Any answer from general knowledge is a **fail**.

## Step 4: Attest (owner), once per check

| | |
|---|---|
| Workflow | `Attest manual validation (owner)` |
| Inputs | `environment` = `development`; `validation_id` = `V-CN-03`, `V-AG-02` or `V-AG-03`; `result` = what you observed (`pass` or `fail`); `confirm` = `ATTEST` (required; it comes before the optional note); optional `note`: letters, digits, spaces and `. , ; : ! ? ( ) ' -` only, at most 200 characters, no names, IDs or URLs |
| Refuses (nothing recorded) when | not `development`; repository public; not on the current head of `main`; wrong confirmation; unsafe note; the connector or agent cannot be observed |
| Changes | Nothing. Reads Dataverse and GitHub only |
| Artifact | `attestation-<validation id>-<run id>`: `attestation.json`, `attestation.md` (method `owner-attested`, no identity) |

Run the three attestations **one after another**. If the GitHub UI says "Workflow dispatch failed", a required field (usually `confirm`) is empty.

**Limits of owner attestation (read these):**

- It is **your own** observation. It is labelled `owner-attested` everywhere and never counts as independent approval.
- The attestation is bound to an HMAC hash of the connector or agent **at the moment you attest**. A change made between your browser check and your attestation is not detected, so attest right after checking.
- It becomes **stale** (no longer counts) when the connector changes (auth, API definition, policies, the connection used by the Test tab) or the agent changes (configuration, publishing, instructions, topics, tools, connection reference). A connector change stales all three. It also stops counting when the scenario package changes or the key is rotated, and it **expires after 7 days**.
- The newest attestation per check wins: attesting `fail` after a `pass` makes that check fail.

## Step 5: Validate scenario (read-only)

| | |
|---|---|
| Workflow | `Validate scenario (read-only)` |
| Inputs | `environment` = `development`, `scenario` = `scenarios/retail-delayed-order-chat` |
| Changes | Nothing (reads Dataverse; reads attestation runs and artifacts through the GitHub API) |
| Artifact | `validation-<run id>`: `validation.json`, `validation.md`, `plan.json` |
| Run status | **Red** when the evidence concludes `fail` |

`demo-ready` requires all automated checks to pass (including V-CS-01, which needs the applied demo data) **and** current owner-attested passes for all three manual checks. Every assertion shows `automated` or `owner-attested`, and the report lists the owner-attested checks. Otherwise the best result is `demo-ready-with-manual-evidence`, and any failure is `fail`.

## Step 6: Reset owned demo data, dry run (read-only)

| | |
|---|---|
| Workflow | `Reset owned demo data`, `mode` = `dry-run` |
| Changes | Nothing |
| Artifact | `reset-impact-<run id>`: `impact.json` (counts per item, no record IDs), `reset-dry-run.json`, `reset-dry-run.md` |

Review `impact.json`: it must list only the scenario's owned demo data (normally 1 case, 1 contact, 1 account). Note the run ID and the `impactHash`. The approval it supports is valid for **4 hours** and only while `main` stays on the same commit.

## Step 7: Reset owned demo data, execute

| | |
|---|---|
| Workflow | `Reset owned demo data`, `mode` = `execute` |
| Inputs | `dry_run_run_id`, `impact_hash` from step 6; `confirm` = `RESET` (exactly) |
| Refuses with zero deletes when | wrong confirmation; repository public; the dry-run run is not a successful run of this workflow on the current head of `main` in `development`, or is older than 4 hours; the artifact or impact hash differs; the **recomputed** impact differs from the approved hash |
| Changes | Deletes only the records in the verified impact set (cases, then contacts, then accounts). Configuration is never touched |
| Artifact | `reset-<run id>`: `reset.json`, `reset.md`, `journal.jsonl` |
| Run status | **Red** on `fail` or `incomplete` |

Recovery is built in: a lost response or 5xx is reconciled by re-reading the exact record (absent means done; present means one retry of the same delete), and 429 is retried with bounded backoff. **If it is `incomplete`:** stop, read the report, then run a **new dry run** and approve its new impact hash. The old approval is refused once anything was deleted.

## Timing and expiry

| Item | Valid for |
|---|---|
| Preflight plan for an apply | 4 hours, and only on the same `main` commit |
| Reset dry run for an execute | 4 hours, and only on the same `main` commit |
| Owner attestation | 7 days, until the connector, agent or package changes (it does not depend on the commit) |
| Trial environment | Until the trial expires (check the Power Platform admin center) |

## Never use for this cycle

- The **Milestone 0 spike workflows** (names start with "Milestone 0:"). They are experimental, refuse anything but `development` on the current `main` with `SPIKE`, and are not supported deployment paths. Containment is not branch protection and not independent approval.
- Any environment other than `development`.
