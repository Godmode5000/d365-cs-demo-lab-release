# Evidence status: what the live results in this repository mean

This page separates three things that are easy to confuse. Read it before relying on any run ID, conclusion or `demo-ready` result mentioned in these docs.

| | What it is | Where it lives | Can you use or reproduce it? |
|---|---|---|---|
| **1. Historical sandbox evidence** | Live runs from 2026-12-01 to 2026-12-03 in the maintainer's **private development repository**, against **one** development sandbox (a Dynamics 365 Customer Service trial) | The private repository's Actions history only. These docs describe the results; they cite no run IDs or commits and never link to that repository | No. It is a historical record of what happened once, in one sandbox |
| **2. Owner attestations and workflow artifacts** | Attestation, plan, impact and evidence artifacts produced by those runs | Attached to the runs of the repository that produced them | No. They do **not** transfer to another repository, and they **expire** |
| **3. The public preview** | Source code, tests, schemas, the scenario package and documentation | This source tree | You can read it and run the offline checks. You **cannot** run, validate, reset or reproduce the maintainer's live sandbox result from it |

## 1. Historical development-sandbox evidence (private repository)

- Every live result described in these docs comes from the maintainer's private repository. That covers the Milestone 0 spikes, the read-only preflights, the Milestone 2 Slice 1 apply and reset cycles, the three owner attestations, and the read-only validation that reached `demo-ready` on 2026-12-02.
- The runs, logs and artifacts are **not** part of this repository. The public preview was created as a new repository with a clean, single-commit history; that history, those runs, logs and artifacts were not transferred and stay private.
- **What it shows:** on those dates, in that one sandbox, the workflows behaved as described. **What it does not show:** portability to any other environment (M0-B is pending), independent approval, customer readiness, or that your environment will behave the same way.
- The `demo-ready` result was **owner-attested**: the three manual checks rest on the maintainer's own observation under the development sandbox exception.

## 2. Owner attestations and workflow artifacts do not transfer and expire

- `Validate scenario (read-only)` looks up attestations only among the `Attest manual validation (owner)` runs **of its own repository**. This repository has none, so V-CN-03, V-AG-02 and V-AG-03 would be `manual-evidence-required` here. The best possible result is `demo-ready-with-manual-evidence` until new attestations are recorded.
- Attestations **expire 7 days** after they are recorded. The 2026-12-02 attestations stop counting on 2026-12-09 in any repository. They also go stale when the connector, the agent or the scenario package changes, and when the binding fingerprint key changes; every repository must use its own key.
- Plan and reset dry-run artifacts are valid for **4 hours**, and only on the same commit of the same repository.
- GitHub deletes workflow logs and artifacts after the repository's retention period.
- In a **public** repository, owner attestations are refused and live writes are blocked. A `demo-ready` result therefore cannot be renewed there.

## 3. The public preview: source, tests and documentation, not a reproducible live result

- The sandbox, its identities, the Entra application registration, the GitHub Environment secrets and the manual prerequisites belong to the maintainer and are not part of the preview.
- This repository has no GitHub Environment, secrets or federated credential, so none of its workflows can reach a live environment. In a public repository every live write (apply, reset, attestation, legacy spikes) is also refused before credentials are issued.
- **What you can do with the preview:** read the source and documentation, and run the offline checks (`npm ci --ignore-scripts`, `npm run typecheck`, `npm test`, `npm run validate:scenarios`).
- **If you build your own copy:** use a **private** repository with your own demo environment, Entra app registration, Azure subscription, GitHub Environment secrets and manual prerequisites. Your results are your own evidence; the maintainer's evidence says nothing about your environment, and you must never reuse the maintainer's identifiers, run IDs or artifacts.
