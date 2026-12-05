# Known limitations

> **Public preview positioning.** This repository is an experimental, development-sandbox reference implementation. Every live result comes from **one** development sandbox owned by the maintainer. It is not cross-environment proven, not customer-ready, not independently approved, and not a supported self-service deployment tool. M0-B is not required for the public preview but is required before any portability, reusable-product, customer-use or general-availability claim.

Evidence for each item: [docs/spikes/milestone-0.md](spikes/milestone-0.md) (finding numbers in brackets).

## Platform limitations (unsupported for the factory identity)

| Limitation | Consequence | Workaround |
|---|---|---|
| Workstream creation by an application user fails in Microsoft's `UpdateLiveWorkStreamTemplates` plug-in, even with Omnichannel administrator [11] | Workstreams are not automated | Manual prerequisite. The factory binds by name and validates |
| Route-to-queue rules (`msdyn_decisionruleset`) are undocumented XML with embedded queue GUIDs [4] | Multi-rule routing is not authored by the factory | Single-queue scenarios use the workstream fallback queue. Multi-rule routing is manual |
| A connector created by the factory cannot have its authentication edited by others, and its owner cannot be changed [16] | The connector cannot be fully automated | The admin creates the connector from the rendered definition. The factory validates |
| Portal-created connectors are invisible to the factory until added to a solution [17] | Discovery needs a solution | Add the connector to a solution |
| Connector actions need a connection reference that Microsoft's tooling says can only be created in the Copilot Studio UI | The first tool is manual | The replication spike tests import plus deployment-settings binding as the automated route |
| `pac copilot status` fails on the `bot` table attribute `componentstate` [S4] | No CLI status check | Verify in Dataverse |
| Cases can only be queued in records (entity) queues [1] | Two queues per chat-to-case scenario | Messaging queue for chat, records queue for cases |
| Product roles needed by first-party plug-ins include user and role privileges [12] | Least privilege is not achievable | Accepted demo-sandbox residual risk ([security](security.md#residual-risk-broad-factory-identity)) |
| "Allow ungrounded responses" off does not guarantee the agent never uses general knowledge (Microsoft) | Determinism is best-effort | Tool-only instructions, web browsing off, guided off-topic check |

## Repository and hosting limitations

| Limitation | Consequence |
|---|---|
| Required reviewers are public-repository-only on GitHub Free, Pro and Team (HTTP 422 on this private repository) [3] | Private repositories need GitHub Enterprise. Until independent approval exists, factory live writes are refused (fail-closed) in every environment except `development`, where the owner-authorised sandbox exception (typed confirmation, private repository) applies; it is not independent approval (Milestone 2 D1, D2). Milestone 0 spikes are contained to `development` on the current `main` with `SPIKE` |
| The mock API uses a storage connection string in Azure app settings [10] | A cloud-held secret exists. The migration path is in [security](security.md#azure-functions-storage-connection-string) |
| Azure resource providers need a one-time subscription-level registration [9] | An administrator does it during bootstrap |
| Trial environments expire [15] | Use bindings and re-bootstrap; never hard-code a previous environment |

## Public-repository behaviour

| Limitation | Consequence |
|---|---|
| In a public repository the development sandbox exception does not apply | Apply and reset are refused before credentials unless required reviewers (with a second trusted reviewer), prevent self-review, `main`-only deployment branches and a protected `main` are configured. With a single maintainer, every live write is refused |
| Owner attestation exists only under the sandbox exception | Attestations are refused in a public repository; `demo-ready` cannot be renewed there (independently approved attestations are not implemented) |
| Legacy Milestone 0 spikes are refused in a public repository | They remain only as source and historical evidence |
| Actions logs and artifacts of a public repository are readable by others | Evidence is redacted and guarded, but run only what you are willing to publish |
| The maintainer's live evidence (including `demo-ready` on 2026-12-02) is historical, from a private repository | It cannot be opened, renewed or reproduced from the public preview; attestations and artifacts do not transfer and expire ([evidence status](evidence-status.md)) |

## Owner attestation limits (Milestone 2 Slice 3)

| Limitation | Consequence |
|---|---|
| The repository owner attests their own browser checks (V-CN-03, V-AG-02, V-AG-03) | `demo-ready` in `development` rests partly on the owner's own observation. It is labelled `owner-attested` and is not independent approval |
| The subject hash is taken when the attestation runs, not when the browser check happened | A change between the check and the attestation is not detected. Attest immediately after checking |
| Attestations expire after 7 days and go stale when the connector, agent or package changes | Repeat the browser checks and attest again |
| Attestations are limited to `development` | No other environment can reach `demo-ready` |

## Not yet proven

These are **not** claimed as working:

1. **Cross-environment portability (gate M0-B)**: connector, managed identity, connection reference binding, agent tool import and publish from source in a second sandbox. The procedure is ready in [spikes/replication.md](spikes/replication.md); it is deferred until a second sandbox exists.
2. **Chat-channel attachment and readiness**: the agent connected to Omnichannel, added to the workstream, and the chat widget live.
3. **Agent-created case**: the agent creates a case with the expected customer (Elena Fischer), the order context (`DELAY-1001`) and the records-queue outcome.
4. **Multi-rule routing** configured through supported automation.
5. **Fully automated end-to-end customer chat validation**: a scripted customer conversation through the live channel, with assertions. Today the conversation checks are guided manual evidence.
6. **Managed-identity storage** for the mock API Function.
7. **Off-topic behaviour with `useModelKnowledge: false`.** The setting is now **verified live** (historical preflight in the original development project, V-AG-01 pass, after the admin switched it off and republished). What remains unproven is the actual answer to an off-topic question: guided check V-AG-03 / R-16.
