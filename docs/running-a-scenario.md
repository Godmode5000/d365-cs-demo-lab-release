# Running a scenario

This describes the **intended** operating model from the approved design, and marks exactly what exists today. For the supported cycle step by step, use the [operator runbook](operator-runbook.md).

Legend:

- ✅ **Available now**: a workflow exists and has been run live.
- 🧪 **Spike only**: the capability is proven by Milestone 0 spike code, not by the factory.
- ⏳ **Not implemented yet**: planned for a later milestone.

## Lifecycle

```mermaid
flowchart LR
  P[Plan] --> A[Approve] --> X[Apply] --> V[Validate] --> E[Evidence]
  E --> R[Reset data]
  R --> X
  E --> T[Teardown configuration]
```

| Step | Meaning | Status |
|---|---|---|
| **Plan** | Compile a scenario package against the target environment's profile. List each action with its decision, without changing anything. | ✅ Read-only, through the `Preflight (read-only)` workflow ([plan reference](reference/plan-and-hashes.md)) |
| **Approve** | A required reviewer on a protected GitHub Environment approves the run (independent approval). | ⏳ Not available for this private repository. In `development` only, the owner-authorised **sandbox exception** applies instead: typed `APPLY`, `RESET` or `ATTEST` while the repository is private, recorded as `approvalMode: sandbox-owner-confirmation`. That is not independent approval; every other environment is refused |
| **Apply** | Create or update only factory-owned configuration and data. Stop at conflicts. | ✅ Owned demo data (Slice 1) in `development`: `Apply (Slice 1: owned demo data)`, live-tested. ⏳ Configuration apply |
| **Validate** | Re-read the target and assert the expected state. Manual checks count only through current owner attestations. | ✅ `Validate scenario (read-only)` and `Attest manual validation (owner)` in `development`, live-tested |
| **Evidence** | JSON and Markdown per run, uploaded as workflow artifacts, with a conclusion. | ✅ ([evidence-and-reset.md](evidence-and-reset.md)) |
| **Reset data** | Delete only factory-owned *data* (cases, contacts, accounts) so the demo can run again. Configuration stays. | ✅ `Reset owned demo data` (dry run, then execute with the reviewed impact hash) in `development`, live-tested |
| **Teardown configuration** | Remove factory-owned *configuration* (BU, team, queues, agent) after an explicit, separate approval. Never part of a data reset. | ⏳ |

## What you can run today

**Factory workflows** (supported; live writes only in `development` under the sandbox exception). Runs are red when the evidence concludes `fail`, and apply and reset runs also when it is `incomplete`; the evidence artifact is uploaded either way.

| Workflow | Input | What it does | Changes the target? |
|---|---|---|---|
| `Preflight (read-only)` | environment, scenario | Identity, profile, bindings (provided and discovered), manual prerequisites, observed snapshot, plan, strict redacted evidence. ✅ Live-verified read-only in `development` (historical, in the original development project: first `fail` on agent drift, then `preflight-complete-with-manual-evidence`, then the same reporting all three manual validations V-CN-03, V-AG-02, V-AG-03) | No (GET-only client; allow-listed read-only `az`) |
| `Apply (Slice 1: owned demo data)` | environment, scenario, plan_run_id, plan_hash, confirm=`APPLY` | Gate, provenance, fresh re-plan, then creates the owned account, contact and case and queues the case; journalled; convergence and V-CS-01 checked | **Yes**, owned demo data only; `development` sandbox exception only |
| `Attest manual validation (owner)` | environment (`development` only), scenario, validation_id (V-CN-03, V-AG-02, V-AG-03), result (pass or fail), optional plain-words note, confirm=`ATTEST` | Records **your own** result of one manual check as the artifact `attestation-<id>-<run>`, bound to the scenario package and an HMAC hash of the observed connector or agent. Reads only. No identity is recorded | No (artifact only) |
| `Validate scenario (read-only)` | environment, scenario | All scenario validations, scope `scenario-validation`. Each manual check uses the newest provenance-verified attestation: a current owner-attested pass counts; a failed one fails; a stale, expired or changed-package one is still required. `demo-ready` only with every automated check passing and all three current owner-attested passes | No |
| `Reset owned demo data` | environment, scenario, mode (`dry-run`, then `execute` with dry_run_run_id, impact_hash, confirm=`RESET`) | Dry run: read-only impact and `impactHash`. Execute: deletes only the owned demo data in that impact; configuration stays | **Yes** (execute), owned demo data only; `development` sandbox exception only |
| `CI`, `Public readiness` | | Credential-free checks and scans | No |

## Milestone 0 spike workflows (experimental, not supported)

These are **not factory workflows** and **not supported deployment paths**. They are kept as feasibility evidence from Milestone 0. Each one first runs a secret-free `guard` job that refuses unless the GitHub Environment is `development`, the run is on the current head of `main`, and the confirmation is exactly `SPIKE` (required for every run, including read-only spikes). This containment prevents accidental use elsewhere; it is **not** branch protection and **not** independent approval. The replication spike therefore no longer runs against a second environment: the M0-B portability test needs a deliberate, reviewed change first.

| Workflow | Input | What it does | Changes the target? |
|---|---|---|---|
| `Milestone 0: feasibility spike` | `s1` | Identity binding and privilege inventory | No |
| | `s2` | Profile detection; creates and deletes one benign record | Yes (`SPIKE`) |
| | `s3` | BU, team, queues; validates the admin-created workstream | Yes (`SPIKE`) |
| | `s6` | Case for the scenario contact, added to the records queue | Yes (`SPIKE`) |
| | `s7` | Reset of factory-owned data (`dry_run` = impact report only) | Yes unless dry run |
| `Milestone 0: S5 mock API spike` | | Deploys the mock API (Bicep) and proves its contract | Yes, in Azure (`SPIKE`) |
| `Milestone 0: S4 Copilot agent from source spike` | | `pac copilot init`, pack, import, publish (agent without tools) | Yes (`SPIKE`) |
| `Milestone 0: S5 connector (Entra OAuth) spike` | | Validates the admin-owned connector | No |
| `Milestone 0: capture agent source (read-only)` | | Clones the agent and exports the solution as an artifact | No |
| `Milestone 0: fresh-environment replication spike` | phase | See [replication.md](spikes/replication.md) | Depends on the phase |

## Ordering for the Milestone 0 scenario (historical)

1. Run `s1`, then `s2`. Then run `s3`, which creates the queues.
2. Do the [manual prerequisites](manual-prerequisites.md): workstream, connector, connection.
3. Deploy the agent: S4 for an agent without tools, or the replication `agent` phase for the full agent with the order tool.
4. Do the guided checks, then run `s6` and `s7`.

For the factory path, run **`Preflight (read-only)`** instead of the spikes. It checks the same prerequisites read-only and writes a plan and evidence.

Today the factory path is: the read-only preflight and plan (Milestone 1), then Milestone 2 Slice 1 apply and reset of owned demo data and Slice 3 owner attestations with scenario validation, all live-tested in `development` only. See the [operator runbook](operator-runbook.md). ⏳ Configuration apply and configuration teardown are later slices; there is no single "run scenario" command.
