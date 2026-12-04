# Getting started

This guide takes you from a fork to the first **read-only preflight** against your own demo sandbox. The factory's Milestone 1 Foundation (scenario packages, plan model, strict evidence, read-only preflight) exists. Apply, factory reset and configuration teardown do not exist yet.

> **Experimental public preview / reference implementation.** Not cross-environment proven, not customer-ready, not independently approved, not a supported self-service deployment tool. Start with the offline path in the [README](../README.md#safe-first-path-read-the-source-and-run-offline-validation-no-cloud-no-secrets). For anything live you need your **own** demo environment, Entra app registration, Azure subscription, GitHub Environment secrets and manual prerequisites, and a **private** copy of the repository (live writes are refused in a public repository). Never reuse the maintainer's identifiers or evidence.

## 1. Decide where it runs

- Use a **demo sandbox** or trial environment. Never bind the factory to production: its identity holds broad Microsoft product roles ([security](security.md#residual-risk-broad-factory-identity)).
- The environment must pass profile `d365-cs-unified-routing-v1`: Customer Service, Unified Routing, Omnichannel Chat and Copilot Studio ([README](../README.md#supported-platform-profile)).
- You need to be a Power Platform administrator for that environment, an Entra administrator who can create app registrations, and an owner of an Azure resource group.

## 2. Fork or copy the repository

1. Fork the repository, or use it as a template. Keep your copy **private** until you have read the [release record](release-record.md) and [security](security.md), and never publish a copy whose history or workflow logs contain your environment's identifiers.
2. Under **Settings → Actions → General**, allow GitHub Actions and allow workflows to request OIDC tokens. The `id-token: write` permission is already declared per workflow.
3. Check that **CI** passes on your copy. It needs no credentials.

## 3. Bootstrap once

Follow [bootstrap-environment.md](bootstrap-environment.md). At the end you have:

- An Entra app registration with a **federated credential** for your repository and GitHub Environment, and no secret.
- A Dataverse **application user** for that app, with the documented roles.
- A GitHub Environment (for example `development`) with every binding value and `DL_BINDING_FINGERPRINT_KEY` as **Environment secrets** (no variables).

## 4. Run the first read-only preflight

1. Complete the [manual prerequisites](manual-prerequisites.md) first (workstream, admin-owned connector with managed identity, connection). Without them, the preflight reports them as missing.
2. **Actions → "Preflight (read-only)" → Run workflow.** Choose your GitHub Environment and the scenario `scenarios/retail-delayed-order-chat`. There is no confirmation input, because the workflow cannot write.
3. Open the `preflight-*` artifact. It contains `preflight.md` and `preflight.json` (redacted evidence) and `plan.json` (the plan). The conclusion is one of:
   - `preflight-complete-with-manual-evidence`: everything automated passed and the plan is executable; the listed manual checks remain for a person.
   - `fail`: something is wrong; read **Failing** first. A blocked plan (for example agent drift) always fails through `PF-PLAN-01`.
   - `incomplete`: something could not be checked, for example a missing `DL_BINDING_FINGERPRINT_KEY` or `CONNECTION_ID`.

If the run fails at sign-in with `AADSTS700213`, the federated credential subject does not match. See [troubleshooting](troubleshooting.md#oidc-subject-mismatch-aadsts700213). The Milestone 0 identity spike (`Milestone 0: feasibility spike`, `s1`) still exists as a diagnostic, but it is not the preflight.

## 5. Next steps

- Read the [plan reference](reference/plan-and-hashes.md) and the [evidence reference](reference/evidence-model.md) to interpret the artifact.
- To run the supported cycle in the `development` sandbox (apply, browser checks, attest, validate, reset), follow the [operator runbook](operator-runbook.md).
- Read [running-a-scenario.md](running-a-scenario.md) for every workflow and what is still planned. The Milestone 0 spike workflows are experimental feasibility evidence, not factory workflows; do not use them for demos.
