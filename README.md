# Dynamics 365 Customer Service Demo Lab

Dynamics 365 Customer Service Demo Lab helps you prepare a repeatable demo without rebuilding the sample data by hand every time. A scenario file describes the demo: the sample customer, contact, support case, queue placement and order-status behaviour.

GitHub Actions can check whether a demo sandbox is ready, create only the demo data the scenario owns, validate the result, produce a redacted evidence report, and later remove only that demo data. Everything runs from GitHub Actions and signs in to Microsoft with GitHub-to-Microsoft sign-in (OpenID Connect, OIDC), so no credentials are stored in source code.

There are two ways to use it:

1. **Learn from it:** read or clone the project and run the [offline checks](#safe-first-path-read-the-source-and-run-offline-validation-no-cloud-no-secrets) to study the reference implementation. No cloud account or secret is needed.
2. **Adapt it:** in your own private copy, with your own demo sandbox, Microsoft Entra setup, Azure subscription, GitHub Environment secrets and [manual prerequisites](docs/manual-prerequisites.md).

## What it does today

- Checks a Dynamics 365 Customer Service demo sandbox before making changes (read-only preflight).
- Creates, validates and resets the account, contact and case data that the scenario owns.
- Verifies that the case lands in the expected queue, and records evidence for every check.
- Supports a Copilot order-status demo where the required connector and agent have been prepared manually. Agent and connector setup are not automated.

## Quick start

Start with the offline path. The live path needs your own private copy and demo sandbox; follow the [operator runbook](docs/operator-runbook.md).

### Safe first path: read the source and run offline validation (no cloud, no secrets)

You need Git and **Node.js 24 or later** (CI runs on Node.js 24). Clone this repository, or your own fork of it:

```
git clone <URL of this repository or of your fork>
cd <your-repository>
npm ci --ignore-scripts
npm run typecheck
npm test                     # unit, schema, golden, contract and workflow tests with fakes
npm run validate:scenarios   # scenario package, binding contract and profile validation
```

None of these commands contacts Microsoft clouds or needs a secret. The live workflow path (preflight, apply, attest, validate, reset) is separate and needs everything listed under [Who this is for](#who-this-is-for-and-not-for); see the [operator runbook](docs/operator-runbook.md).

### Live path: your own private copy and demo sandbox

1. Read [docs/getting-started.md](docs/getting-started.md) and use a **demo sandbox**, never production.
2. Do the one-time setup in [docs/bootstrap-environment.md](docs/bootstrap-environment.md).
3. Complete the [manual prerequisites](docs/manual-prerequisites.md) the scenario needs (workstream, admin-owned connector with managed identity, connection).
4. Run **Actions → "Preflight (read-only)"** with your GitHub Environment and the scenario `scenarios/retail-delayed-order-chat`. It is **read-only**: it checks identity, profile, bindings and manual prerequisites, then writes a **plan** and a redacted **evidence report** as an artifact. It deploys nothing and changes nothing. A blocked plan or drift shows as `fail`; `preflight-complete-with-manual-evidence` lists the checks a person still has to do.
5. For the full supported cycle in the `development` sandbox (preflight, apply, browser checks, attest, validate, reset), follow the [operator runbook](docs/operator-runbook.md). [docs/running-a-scenario.md](docs/running-a-scenario.md) lists every workflow and what is still planned.

## Architecture

```mermaid
flowchart LR
  subgraph GitHub
    R[Repository<br/>scenario source, spike code,<br/>no credentials]
    W[GitHub Actions workflow<br/>protected Environment]
    E[(Evidence artifacts<br/>JSON + Markdown)]
  end
  subgraph Entra[Microsoft Entra ID]
    F[Factory app registration<br/>federated credential only]
    C[Connector app registration<br/>federated credential only]
  end
  subgraph PP[Power Platform environment: demo sandbox]
    D[Dataverse<br/>BU, team, queues, cases]
    UR[Unified Routing<br/>workstream: admin-created]
    CS[Copilot Studio agent]
    CN[Custom connector<br/>admin-owned, managed identity]
  end
  subgraph Azure
    API[Mock order API<br/>Azure Functions + Easy Auth]
  end
  R --> W
  W -- OIDC token --> F
  F -- Web API / pac CLI --> D
  F -- Bicep deploy --> API
  W --> E
  CS -- tool call --> CN
  CN -- federated credential --> C
  C -- Entra token --> API
  D --- UR
```

## Guides

### Start here

| Guide | Purpose |
|---|---|
| [Getting started](docs/getting-started.md) | From fork to the first read-only preflight |
| [Release record](docs/release-record.md) | What this public-preview repository is, what it contains and what it does not |
| [Known limitations](docs/known-limitations.md) | Platform limits and open spikes |

### Run it

| Guide | Purpose |
|---|---|
| [Bootstrap an environment](docs/bootstrap-environment.md) | One-time Entra, GitHub, Dataverse and Azure setup |
| [Manual prerequisites](docs/manual-prerequisites.md) | Exact browser steps the factory cannot automate |
| [Operator runbook](docs/operator-runbook.md) | The supported `development` cycle step by step: inputs, approvals, artifacts, expiry, owner-attestation limits |
| [Running a scenario](docs/running-a-scenario.md) | Plan, approve, apply, validate, reset, teardown (current vs planned) |
| [Evidence and reset](docs/evidence-and-reset.md) | Evidence statuses, conclusions, ownership, reset safety |
| [Troubleshooting](docs/troubleshooting.md) | Common failures and what they mean |

### Reference

| Guide | Purpose |
|---|---|
| [Reference: scenario package](docs/reference/scenario-schema.md) | Schemas, binding contract, profile, validation rules |
| [Reference: plan and hashes](docs/reference/plan-and-hashes.md) | Canonical hashing, HMAC fingerprint, decisions, stale-plan rule |
| [Reference: evidence model](docs/reference/evidence-model.md) | Scopes, conclusions, report pipeline, run reports |
| [Security](docs/security.md) | Threat model, trust boundaries, secrets policy, residual risks |
| [Contributing](docs/contributing.md) | Rules for scenarios, code and evidence |

### Background

| Guide | Purpose |
|---|---|
| [Evidence status](docs/evidence-status.md) | Historical sandbox evidence vs non-transferable attestations and artifacts vs what the public preview can show |
| [M0-B portability acceptance](docs/spikes/replication.md) | Repeatable fresh-environment procedure (pending) |
| [Milestone 0 record](docs/spikes/milestone-0.md) | What was proven, how, and with which evidence |

## Important limits

> [!IMPORTANT]
> - Experimental public preview, not a customer-ready deployment tool.
> - Do not use it in production or customer environments.
> - This public repository is for reading, learning and adapting in your own private copy.
> - Cross-environment portability is not yet proven (M0-B is pending).
> - In this public repository, write workflows intentionally refuse to run ([why](#in-a-public-repository-live-writes-are-refused)).

## Key terms

| Term | Meaning |
|---|---|
| Scenario | A versioned package under `scenarios/` that describes one demo: its sample data, queues, expected results and the manual steps it needs. |
| Factory | The TypeScript code in `factory/` and the GitHub Actions workflows that check, apply, validate and reset a scenario. |
| Spike | Early experimental code in `spikes/` that tested whether something can be done at all (Milestone 0). Spike results are not factory features, and spike workflows are not supported deployment paths. |
| M0-A / M0-B | The two Milestone 0 gates. **M0-A** (feasibility in one sandbox) is accepted. **M0-B** (repeating the setup in a second, fresh sandbox) is pending, so portability is not claimed. |
| `development` environment | The GitHub Environment name for the demo sandbox. It is the only environment where live writes can run without a second reviewer, under the sandbox exception, and only in a private repository. |
| Sandbox exception | The owner-authorised rule that lets writes run in `development` after a typed confirmation (such as `APPLY` or `RESET`) instead of an independent reviewer. It is **not independent approval**. |
| Owner attestation | The repository owner's record of a browser check they did themselves, such as a test chat with the agent. It goes stale when the checked connector, agent or scenario changes, expires after 7 days, and is **not independent approval**. |
| HMAC fingerprint | A keyed hash (HMAC-SHA256) of the environment-specific values a plan was made for. A later run can tell that those values changed without the plan storing them ([reference](docs/reference/plan-and-hashes.md)). |
| Check IDs | Every check in an evidence report has an ID whose prefix names its stage: `PF-` preflight, `AP-` apply, `RS-` reset, `V-` validation; spike checks have their own IDs, such as `S4-04`. For example, `V-CN-03` is the connector test call, and `V-AG-02` and `V-AG-03` are the agent test chats; these three are the manual checks. |

## Release status and evidence

> **Release status: experimental public preview (reference implementation).**
> This repository starts from a **clean, single-commit history**: the original development repository's history, workflow runs, logs, artifacts and attestations were not transferred, and this repository has no GitHub Environment, secrets or connection to a live environment ([release record](docs/release-record.md)).
> This is a development-sandbox reference implementation. It is **not** cross-environment proven (M0-B is pending), **not** customer-ready, **not** independently approved, and **not** a supported self-service deployment tool. Every live result in this repository comes from **one** development sandbox owned by the maintainer. The `demo-ready` result described here is **historical evidence from the private development repository**; owner attestations and workflow artifacts do not transfer and expire, and the public preview cannot run, validate, reset or reproduce that result ([evidence status](docs/evidence-status.md)). Read [Who this is for](#who-this-is-for-and-not-for) first.

> **Maturity: Milestone 1 Foundation closed (owner-approved). Milestone 2 Slice 1 implemented, tested against fakes, and live-tested once end to end in the `development` demo sandbox only. Milestone 2 Slice 3 (owner attestations) implemented, tested against fakes, and live-tested once in `development`: three owner attestations, then a read-only validation that reached `demo-ready` with V-CN-03, V-AG-02 and V-AG-03 listed as owner-attested. Not a finished factory.**
>
> - **Exists now:** versioned scenario packages with schema and package validation; the environment-binding contract; the deterministic plan model with HMAC binding fingerprints and the stale-plan rule; strict, redacted factory evidence; and the **`Preflight (read-only)`** workflow, live-verified in the current sandbox. It produces a plan and an evidence report and changes nothing.
> - **Milestone 2 Slice 1 (owned demo data only):** `Apply (Slice 1: owned demo data)`, `Validate scenario (read-only)` and `Reset owned demo data`. They create, validate and reset the scenario's account, contact and case, and add the case to the records queue. Live writes are allowed **only in the `development` demo sandbox**, under an owner-authorised **sandbox exception** (typed `APPLY`/`RESET` confirmation, evidence `approvalMode: sandbox-owner-confirmation`). That is **not independent approval**. Every other environment requires independent review and stays fail-closed.
> - **Milestone 2 Slice 3 (owner attestations, `development` only):** `Attest manual validation (owner)` records the owner's own result for V-CN-03, V-AG-02 or V-AG-03 as a redacted artifact bound to the scenario package and an HMAC hash of the observed connector or agent. It changes nothing. `Validate scenario (read-only)` then reports `demo-ready` only when every automated check passes **and** all three manual checks have current owner-attested passes; the report lists them as owner-attested. Owner attestation is the owner's own observation, **not independent approval**, and makes no portability, public-readiness or customer-environment claim.
> - **Not implemented:** configuration create or update (business unit, team, queues, memberships), agent, Azure and connector changes, configuration teardown, and independently approved attestations. The Milestone 0 data reset (spike S7) is spike code only.
> - **Gates:** **M0-A** (single-environment feasibility) is accepted. **M0-B** (cross-environment portability acceptance) is pending until a second compatible sandbox is available, so **portability is not claimed**. M0-B is **not** required for the experimental public preview; it **is** required before any portability, reusable-product, customer-use or general-availability claim.

## Who this is for and not for

| For | Not for |
|---|---|
| Engineers and Dynamics consultants who want to **read** a worked example of scenario-as-code, read-only preflight, HMAC-bound plans, guarded writes and redacted evidence | Anyone who needs a supported tool to deploy demos into their own or a customer's environment |
| People who will **run the offline checks** (schemas, plan model, tests) on their own machine | Production or customer environments, in any form |
| Experienced builders who will create and own **their own** demo sandbox and adapt the code at their own risk | Anyone expecting the maintainer's environment, identifiers or evidence to work for them |

**If you run anything live, everything is yours:** your own demo-only Power Platform environment with Dynamics 365 Customer Service and Copilot Studio, your own Microsoft Entra application registration and federated credential, your own Azure subscription, your own GitHub repository (a copy or fork) with your own GitHub Environment secrets, and the [manual prerequisites](docs/manual-prerequisites.md) done by you. Never reuse the maintainer's environment, identifiers, run IDs or evidence artifacts: they prove nothing about your environment, and the live evidence here is historical, from one development sandbox in the maintainer's private repository ([evidence status](docs/evidence-status.md)).

### In a public repository, live writes are refused

Every workflow that can change Dataverse, Copilot Studio, Power Platform or Azure first runs a guard job **before any credentials are issued**:

- the factory workflows (`Apply`, `Reset` execute, `Attest`) are refused in a public repository unless the full independent-review configuration (required reviewers, prevent self-review, a reviewer other than the initiator, `main`-only deployment branches) and a protected `main` are in place. Owner attestation is refused whenever the repository is public;
- the Milestone 0 spike workflows are refused **always** in a public repository.

The read-only `Preflight` and `Validate` workflows and all offline checks remain available.

## What it does and does not do

| It does (or will do) | It does not |
|---|---|
| Prepare a Customer Service demo from a versioned scenario: business unit, team, queues, data, Copilot agent, connector to a mock API | Configure production environments. The factory identity is deliberately broad and is meant for **demo sandboxes only** |
| Validate the result and write evidence (JSON and Markdown) for every check | Claim that a manual step is automated. Manual steps are listed and checked separately |
| Reset only the records it created | Delete data it does not own, or configuration during a data reset |
| Run entirely in GitHub Actions with OIDC | Run local CLIs against your environments, store secrets in the repository, or automate the browser UI |

## Current status

> **Historical evidence.** Live results in this section come from the maintainer's **private development repository** and one development sandbox. Those runs, logs and artifacts (including owner attestations) do not transfer to a clean repository and expire; they cannot be reproduced from the public preview. See [evidence status](docs/evidence-status.md).

### Milestone 1 Foundation (implemented)

Acceptance criteria and evidence: [docs/plans/milestone-1-foundation.md](docs/plans/milestone-1-foundation.md#acceptance-status-close-out-owner-approved-2026-12-02).

| Capability | State |
|---|---|
| Scenario packages (`scenarios/`), JSON Schemas (`schemas/`), environment-binding contract, platform profile | Implemented; validated offline in CI (`npm run validate:scenarios`) |
| Deterministic plan model: canonical hashing, HMAC binding fingerprint, decisions, stale-plan rule | Implemented and tested ([reference](docs/reference/plan-and-hashes.md)) |
| Strict, redacted factory evidence (scoped conclusions, output guard) | Implemented and tested ([reference](docs/reference/evidence-model.md)) |
| `Preflight (read-only)` workflow | Live-verified read-only in `development` (historical: three preflights in the original development project) |
| Milestone 2 Slice 1: apply, validate and reset of owned demo data | Implemented and live-tested in `development` only, under the sandbox exception: the first end-to-end sandbox cycle (preflight, apply, validation, reset dry run, reset, final preflight) passed in `development` on 2026-12-02 ([evidence summary](docs/plans/milestone-2-apply-and-validation.md#12c-first-live-sandbox-cycle-2026-12-02), [design](docs/plans/milestone-2-apply-and-validation.md#2c-development-sandbox-exception-owner-authorised-2026-12-02)) |
| Milestone 2 Slice 3: owner attestations and scenario validation | Implemented and live-tested in `development` only: a historical read-only validation reached `demo-ready`, owner-attested for the three manual checks; not independent approval ([evidence summary](docs/plans/milestone-2-apply-and-validation.md#12e-first-live-slice-3-cycle-2026-12-02), [design](docs/plans/milestone-2-apply-and-validation.md#7-scenario-validation-and-attestations)) |
| Configuration apply, configuration teardown, independently approved attestations | **Not implemented** |

### Milestone 0 feasibility (spikes)

Full detail: [docs/spikes/milestone-0.md](docs/spikes/milestone-0.md). These are spike results, not factory features.

| Category | Capabilities |
|---|---|
| **Proven automatically** (live, from GitHub Actions) | OIDC sign-in to Dataverse and the Power Platform CLI. Customer Service profile detection. Business unit, team, messaging queue and records queue (idempotent). Case creation and queue assignment (idempotent). Reset of factory-owned data only (spike S7; no factory reset engine yet). Mock API deployment to Azure Functions behind Microsoft Entra ID, with a deterministic contract. Copilot agent from source: init, pack, import, publish. Read-only validation of the admin-created workstream and connector. Read-only capture of agent source |
| **Proven through guided manual evidence** | Connector test call `GetOrder(DELAY-1001)` through a managed-identity connection. Copilot agent test pane answering the delayed-order question through the order tool |
| **Manual prerequisite** (one-time, by an administrator) | Entra app registrations and federated credentials, Dataverse application user and roles, Azure resource-provider registration, chat workstream, admin-owned custom connector with managed identity, connection and consent, first-time agent tool and connection reference. See [docs/manual-prerequisites.md](docs/manual-prerequisites.md) |
| **Unsupported for the factory identity** | Creating workstreams (Microsoft's plug-in rejects application users). Setting authentication on a connector the factory created. Authoring route-to-queue rules (undocumented format). `pac copilot status` (CLI defect) |
| **Not yet proven** | Replication of the connector, managed identity, connection reference and agent tool into a second environment. Chat-channel attachment and readiness. A case created by the agent with the expected customer, order context and queue. Multi-rule routing through supported automation. A fully automated end-to-end customer chat validation |

## Supported platform profile

Profile `d365-cs-unified-routing-v1` (checked by spike S2):

- A Power Platform environment with Dataverse and **Dynamics 365 Customer Service** (tables `incident`, `queue`, `queueitem`).
- **Unified Routing** and **Omnichannel Chat** (`msdyn_liveworkstream`, `msdyn_ocliveworkitem`), plus the Copilot Service workspace.
- **Copilot Studio** in the same environment (`bot`, `botcomponent`).
- Licences: a Customer Service licence with chat (Enterprise or a trial) for the demo agent user, and Copilot Studio capacity for the agent. A Microsoft 365 or Dynamics trial tenant is enough for a sandbox.
- An Azure subscription for the mock API (Flex Consumption Function, storage, Application Insights).
- A GitHub repository with Environments. Required reviewers (and prevent self-review) are public-repository-only on GitHub Free, Pro and Team; a private repository needs GitHub Enterprise. Without them, factory live writes are refused (fail-closed) in every GitHub Environment except `development`, where an owner-authorised **sandbox exception** (typed confirmation, private repository) applies; that exception is not independent approval.

## Security model (summary)

Full detail: [docs/security.md](docs/security.md).

- **No credentials in source.** GitHub Actions gets a short-lived OIDC token, and Entra trusts it through a federated credential scoped to one repository and one GitHub Environment.
- **Guarded before credentials.** A separate guard job runs before any job that receives the GitHub Environment, its secrets or the OIDC sign-in; in a public repository it refuses every write unless independent review is configured, and it always refuses the legacy spikes.
- **Explicit confirmation, sandbox-only writes.** Every workflow that changes a target requires a typed confirmation. Factory writes (apply, reset) and owner attestations are allowed only in the `development` demo sandbox under the **sandbox exception** (`approvalMode: sandbox-owner-confirmation`, private repository). The sandbox exception applies only in a private repository; without required reviewers there is **no independent approval**, and every other environment is refused. This public-preview repository has no GitHub Environment or secrets, so its workflows cannot reach a live environment at all. The Milestone 0 spike workflows are experimental, contained to `development` on the current `main` with `SPIKE`, and are not supported deployment paths.
- **Factory-owned-only reset.** `Reset owned demo data` deletes only the records in a reviewed dry-run impact (identified by its `impactHash`) that carry the factory ownership marker, after typed `RESET` confirmation. Configuration is never deleted by a data reset.
- **Known residual risks** (accepted for demo sandboxes only):
  - The factory identity holds broad Microsoft product roles, including user and role privileges. **This is not least privilege.**
  - The mock API Function uses a storage connection string held in Azure app settings.

## Automatic, manual and unsupported

- **Automatic:** a GitHub Actions workflow performs it and records evidence.
- **Manual prerequisite:** a browser step by an administrator, done once per environment. The factory then validates the result read-only and never edits it.
- **Guided manual evidence:** a person performs a check (for example, a chat in the test pane) and the result is recorded as `manual-evidence-required` until the owner records it with `Attest manual validation (owner)` (`development` only). An attestation goes stale when the observed connector or agent, or the scenario package, changes, and expires after 7 days.
- **Unsupported:** no supported API or tool exists for the factory identity. It is documented with a workaround.

Workflow runs are **red** when the evidence concludes `fail`; apply and reset runs are also red on `incomplete`. Evidence artifacts are uploaded either way. Spike reports conclude at most `spike-complete`. Only a complete scenario validation may conclude `demo-ready`, and never while a manual check lacks a current owner-attested pass or a not-run, blocked or spike-required check remains. See [docs/evidence-and-reset.md](docs/evidence-and-reset.md).

## Public-preview release record

This repository is the **experimental public preview**. The [release record](docs/release-record.md) states what it is, what it contains and what it does not. M0-B is **not** a public-preview gate; it is a [general-availability gate](#general-availability-gates-not-required-for-the-public-preview).

- [x] MIT licence and copyright notice ([LICENSE](LICENSE)).
- [x] **Clean, single-commit history.** Built from tracked source files only; the original development repository's history, workflow runs, logs, artifacts and attestations were not transferred.
- [x] **No credentials or live connection.** No GitHub Environment, no secrets, no variables and no federated credential for this repository.
- [x] Every third-party action pinned to a full commit SHA, with Dependabot for Actions and npm; the workflow token is read-only by default.
- [x] CI with credential-free validation, type-check, unit and contract tests, `npm audit` and a working-tree secret scan.
- [x] Working tree free of environment URLs, tenant IDs, user identifiers, connection IDs and credentials (gitleaks with custom rules).
- [x] **Write-capable workflows refuse before credentials in a public repository:** factory writes need the full independent-review configuration and a protected `main`; owner attestation and all legacy spikes are refused. Tested.
- [x] **Milestone 0 spike workflows contained:** experimental, `development` only, current head of `main`, typed `SPIKE`, enforced by a secret-free guard job and tested. This is not branch protection and not independent approval.
- [x] Full-history secret and identifier scan (`Public readiness`) green on this repository.
- [x] `main` branch protection (pull requests and CI checks required, no force push or deletion), applied when the repository became public.
- [x] Secret scanning with push protection and private vulnerability reporting, enabled when the repository became public ([security policy](SECURITY.md)).
- [x] Final review by the repository owner, then visibility changed to public.

### General-availability gates (not required for the public preview)

Required before calling this portable, reusable, supported, customer-ready or generally available:

- [ ] **M0-B** cross-environment portability acceptance passed and reviewed in a second, fresh environment.
- [ ] Required-reviewer protection with **a second trusted reviewer** on every write environment, so factory writes and attestations run under independent approval (in a public repository, until then, every write is refused).
- [ ] Independently approved attestations implemented and verified.
- [ ] Configuration apply and teardown (later slices) implemented and live-tested.

## Licence and independence

MIT licensed. See [LICENSE](LICENSE). This project is independently implemented. It contains no code, assets, documentation or schemas copied from third-party Dynamics repositories, and it does not depend on them. It is not affiliated with or endorsed by Microsoft.

Microsoft, Dynamics 365, Dataverse, Power Platform, Copilot Studio, Microsoft Entra, and Azure are trademarks of the Microsoft group of companies.
