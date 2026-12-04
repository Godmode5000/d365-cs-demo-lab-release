# Milestone 0: historical feasibility summary

> **Historical evidence.** This is a concise, sanitized summary of the Milestone 0 feasibility spikes, run in the maintainer's **private development repository** against **one** development sandbox (a Dynamics 365 Customer Service trial). The runs, logs and artifacts are not part of this repository and cannot be reproduced from it. It is not proof of portability, independent approval or customer readiness. See [evidence status](../evidence-status.md).

## Gates

| Gate | Meaning | Status |
|---|---|---|
| **M0-A: single-environment feasibility** | Every capability classified with evidence in one sandbox | Accepted by the owner |
| **M0-B: cross-environment portability** | The procedure in [replication.md](replication.md) passes in a second, fresh sandbox | **Pending.** Not required for the experimental public preview; required before any portability, reusable-product, customer-use or general-availability claim |

## Classification

| Code | Meaning |
|---|---|
| **LT** | Implemented and live-tested in that one sandbox, with workflow evidence |
| **GE** | Proven through guided manual evidence (a person performed and confirmed the check) |
| **MP** | Manual prerequisite (one-time admin step; validated read-only afterwards) |
| **TS** | Not yet proven: a technical spike is still required |
| **US** | Unsupported for the factory's application identity |

## Results by category

| Category | Capabilities |
|---|---|
| **LT** | GitHub OIDC to Entra to Dataverse with an application user and no secret; role allow-list. Profile detection (tables and solutions). Prefixed business unit, owner team, Unified Routing messaging queue and records queue, idempotent. Case creation and queue assignment, idempotent. Owned-data reset with impact report and dry run. Mock order API on Azure Functions behind Entra, deterministic contract. Agent from source (`pac copilot init`, pack, import, publish) without a secret. Read-only validation of the admin-created workstream and connector, and read-only agent capture |
| **GE** | Connector Test tab `GetOrder(DELAY-1001)`. Agent test pane answer through the order tool |
| **MP** | Entra app registrations and federated credentials. Dataverse application user and roles. Azure resource-provider registration. Chat workstream. Admin-owned connector with managed identity, connection and consent. First-time agent tool and connection reference. Agent settings (web search off, ungrounded answers off) |
| **US** | Workstream creation by the application user. Editing authentication on, or changing the owner of, a connector created by the application user. Route-to-queue rule authoring through a supported API. Least privilege with Microsoft product roles |
| **TS** | Replication into a second environment (M0-B). Chat-channel attachment and readiness. Agent-created case with customer, order context and queue outcome. Multi-rule routing. Fully automated end-to-end chat validation |

## Findings that shaped the design

1. **Two queues per chat-to-case scenario.** Cases can only be queued in records (entity) queues, so a scenario needs a messaging queue for chat and a records queue for the case.
2. **OIDC subject format.** GitHub may present an immutable-ID subject (`repo:<owner>@<ownerId>/<repo>@<repoId>:environment:<env>`). Read it from the first failed sign-in (`AADSTS700213`) and register exactly that subject.
3. **Required reviewers.** Required-reviewer protection is unavailable for private repositories on GitHub Free, Pro and Team. The factory therefore uses a typed-confirmation sandbox exception in a private repository, and refuses every write in a public repository unless full independent review is configured.
4. **Route-to-queue rules** are undocumented XML that embeds environment queue GUIDs; multi-rule routing stays a manual prerequisite.
5. **Platform side effects:** creating a queue provisions a mailbox and an assignment contract and adds the creator as a member; the factory removes its own membership.
6. **"Cannot see" is not "absent":** capability probes treat 200 and 403 as present and only 404 as absent.
7. **Server-side `contains()` becomes SQL `LIKE`,** so ownership selection filters by name and rechecks the exact marker client-side. The factory's v2 marker lives in `description`.
8. **Product roles over hand-built roles:** first-party Omnichannel plug-ins fail for a hand-built role, so the factory identity uses Microsoft product roles. This is broad, not least privilege, and accepted only for demo sandboxes.
9. **Azure prerequisites** (resource-provider registration) are subscription-scoped one-time admin steps; the factory identity has Contributor on one resource group only.
10. **Workstreams cannot be created by the application user** (a first-party plug-in rejects it), so the workstream is a manual prerequisite that the factory validates.
11. **The connector must be admin-owned** with managed identity (a federated credential, no secret); the factory ships the definition and validates the result read-only.
12. **Agent source:** the `.mcs.yml` folder is the deployable source. Portal defaults (Invoker credentials, web browsing on) differ from what a deterministic demo needs; the source sets Maker credentials and web browsing off, and ungrounded answers must be switched off.
13. **Public Actions logs** expose expanded values, so identifiers are held as GitHub Environment secrets and evidence never records URLs or IDs.

## Privilege inventory for the factory role (as discovered)

| Area | Privileges |
|---|---|
| Configuration | Create, read, write, delete, append and append-to on business unit, team and queue |
| Unified Routing | The same on live workstream, decision rule set and contract, routing and assignment configuration (and steps) |
| Data | The same on account, contact and case (incident) |
| Read-only | User, knowledge article, solution, bot, bot component, organization, role, entity and attribute metadata, async operation, publisher |
| Platform side effects | Mailbox; append user and append-to user |
| Microsoft product roles | Omnichannel administrator, System Customizer, Bot Author, Environment Maker. These include user- and role-management privileges, so the effective set is far broader than the factory needs |
