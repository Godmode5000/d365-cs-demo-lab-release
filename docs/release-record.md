# Public-preview release record

## Purpose

This repository is an **experimental public preview**: a reference implementation of scenario-as-code for Dynamics 365 Customer Service demos. It shows how a scenario package, a read-only preflight, HMAC-bound plans, guarded writes and redacted evidence fit together, and it lets you run the offline checks on your own machine.

## Status

- **Experimental and development-sandbox only.** Every live result described in these docs comes from **one** development sandbox owned by the maintainer, and is historical ([evidence status](evidence-status.md)).
- It is **not** cross-environment proven, **not** customer-ready, **not** independently approved, **not** generally available and **not** a supported self-service deployment tool.
- **M0-B** (cross-environment portability) is **not** required for this preview. It is required before any portability, reusable-product, customer-use or general-availability claim ([general-availability gates](../README.md#general-availability-gates-not-required-for-the-public-preview)).

## Clean, independent history

- The repository was created as a **new repository with a clean, single-commit history**, built from tracked source files only.
- The original development repository's Git history, workflow runs, logs, artifacts and owner attestations were **not** transferred. Historical sections of these docs describe results from that repository without citing its run IDs or commits, and never link to it.
- The commit was checked before publication with the repository's own secret and identifier rules (gitleaks with custom rules), the full test suite and scenario validation.

## What is not included

- **No credentials:** no passwords, client secrets, certificates, tokens or keys, in source or in repository settings.
- **No live environment connection:** no GitHub Environment, no repository or Environment secrets, no variables and no federated credential for this repository. No workflow here can sign in to Azure or reach Dataverse.
- **No private configuration:** no environment URLs, tenant or client IDs, connection IDs, user identifiers, evidence artifacts or workflow logs.
- In a public repository, every write-capable workflow is also refused by a guard job before any credential is issued ([security](security.md#this-public-preview-repository)).

## Current limitations

- Only the offline path works out of the box: `npm ci --ignore-scripts`, `npm run typecheck`, `npm test`, `npm run validate:scenarios`.
- The live workflows need your **own** demo sandbox, Entra app registration, Azure subscription, GitHub Environment secrets and manual prerequisites ([getting started](getting-started.md), [bootstrap](bootstrap-environment.md)). The maintainer's results say nothing about your environment.
- Configuration apply and teardown, and independently approved attestations, are **not implemented**. Owner attestation is the owner's own observation, not independent approval.
- Portability is unproven until M0-B passes.
- Platform limits and open spikes: [known limitations](known-limitations.md).
