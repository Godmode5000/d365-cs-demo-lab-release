# Security

## Scope and intended use

The factory prepares **demo sandboxes**. Its identity is deliberately broad (see the residual risks below), so it must never be bound to a production environment or a tenant that holds real customer data. All scenario data is fictional.

## Trust boundaries

```mermaid
flowchart LR
  GH[GitHub Actions job<br/>in a protected Environment] -- OIDC token<br/>iss=token.actions.githubusercontent.com<br/>sub=repo + environment --> EN[Microsoft Entra ID<br/>federated credential]
  EN -- access token --> DV[Dataverse / Power Platform]
  EN -- access token --> AZ[Azure Resource Manager<br/>one resource group]
  CN[Admin-owned connector] -- federated credential --> EN2[Entra: connector app]
  EN2 -- delegated token --> API[Mock API<br/>Easy Auth]
```

- **GitHub → Entra.** Each federated credential trusts one repository **and** one GitHub Environment (the `sub` claim). A workflow in another repository, another branch's environment, or a fork cannot obtain a token. Protect the Environment with required reviewers.
- **Entra → Dataverse.** The token is valid only for the application user and its assigned roles.
- **Entra → Azure.** The GitHub identity is Contributor on **one** resource group and cannot assign roles.
- **Connector → API.** The connector authenticates with a **managed identity** (a federated credential on the connector app), not a client secret. The API accepts only tokens for its audience from allow-listed client applications. It returns 401 to anonymous callers at the platform edge, before any code runs.

## Threat model (summary)

| Threat | Mitigation | Residual |
|---|---|---|
| Credential leak from the repository | There are no credentials in source. OIDC only. gitleaks runs in CI (working tree) and in `public-readiness.yml` (full history), with custom rules for environment URLs, org names, UPNs and storage keys | Identifiers in **old** workflow logs (see the release checklist) |
| Malicious workflow change | Typed confirmation for every changing run. Factory writes and attestations only in `development` under the owner-authorised sandbox exception (private repository; `approvalMode: sandbox-owner-confirmation`); every other environment is refused. Milestone 0 spike workflows contained by a secret-free guard job (`development`, current `main`, `SPIKE`). Actions pinned to commit SHAs. Dependabot | Required reviewers are public-repository-only on GitHub Free, Pro and Team; a private repository needs GitHub Enterprise, so there is **no independent approval**. `main` is not protected and the `development` environment has no deployment branch policy: a person with write access can change a workflow. Containment and the sandbox exception do not replace branch protection or independent review |
| Supply-chain compromise of an action or package | SHA pinning, Dependabot, `npm audit`, CodeQL and dependency review (public repositories) | The time window before an advisory is published |
| Factory deletes someone else's data | v2 ownership marker in `description`, set in the creating request; conflict on unowned records; reset deletes only the reviewed dry-run impact (`impactHash`), recomputed before deleting; allow-listed delete client; reconcile before retry; separate configuration teardown | Ownership rests on the marker text in `description`; a person who copies the exact marker onto another record would make it look factory-owned |
| Factory identity abused for privilege escalation | Role allow-list asserted by S1. System Administrator is never assigned. Demo sandboxes only | **Broad product roles** (below) |
| Prompt or answer drift in the agent | The order tool is the only data source. Web browsing is off. Ungrounded (model-knowledge) answers are off in source | Microsoft notes that ungrounded-off does not guarantee general knowledge is never used. Checked by guided evidence |

## Secrets policy

- The repository holds **no** passwords, client secrets, certificates, tokens or keys. CI enforces this with gitleaks.
- GitHub holds **no credentials**. Identifying values (environment URL, tenant and client IDs, the demo user's sign-in name) **should** be stored as Environment **secrets**, only so they are masked in logs. They grant no access on their own.
- Cloud-held secrets that exist today (not in source control):
  - **Azure Functions storage connection string**, held in the Function App's app settings (see below).

### Azure Functions storage connection string

The mock API's Bicep (`spikes/mock-api/infra/main.bicep`) puts a storage connection string with the account key into the Function App settings `AzureWebJobsStorage` and `DEPLOYMENT_STORAGE_CONNECTION_STRING`. It is not in source control, but it **is** a cloud-held secret. The deployed Function is therefore **not** entirely secret-free.

Migration path to managed identity. It needs a role assignment, which the GitHub identity (Contributor) is not allowed to make, so an administrator runs it once:

1. Enable the Function App's system-assigned identity, and set `functionAppConfig.deployment.storage.authentication` to `{ type: 'SystemAssignedIdentity' }`.
2. Replace `AzureWebJobsStorage` with `AzureWebJobsStorage__accountName = <storage account name>`, and remove `DEPLOYMENT_STORAGE_CONNECTION_STRING`.
3. As an administrator, assign the Function identity **Storage Blob Data Owner** on the storage account. Add Queue and Table Data Contributor if triggers need them.
4. Set `allowSharedKeyAccess: false` on the storage account.
5. Re-run the S5 mock API spike and confirm 7/7.

Status: **documented, not implemented.** It is tracked in [known limitations](known-limitations.md).

### Unused connector client secret

**Deleted (2026-12-04).** A client secret was created on the connector app registration during the client-secret attempt in Milestone 0. The admin-owned connector authenticates with a federated credential (managed identity), so it was never part of the connector configuration (evidence S5-10: `clientAssertionType = GenericFederatedIdentityCredential`, audience `api://AzureADTokenExchange`).

What was done, with the owner's approval:

1. Read-only check: the connector's OAuth settings use the federated credential and hold no client secret; the Entra sign-in log showed no client-secret sign-in for the connector app.
2. Only that one secret was deleted. The app's federated credential is unchanged.
3. The owner re-tested the connector (**Custom connectors → Test → GetOrder DELAY-1001**): status 200, delayed, correct revised date. A read-only `Validate` stayed `demo-ready`.

The connector app now holds no client secret. If you build your own copy, never add one ([bootstrap guide](bootstrap-environment.md)).

## Residual risk: broad factory identity

The factory identity holds Microsoft **product roles**: Omnichannel administrator, System Customizer, Bot Author and Environment Maker. Microsoft's own plug-ins and the solution import need them.

- Their effective privileges include `prvAssignRole`, `prvCreateUser`, `prvWriteUser` and `prvWriteOrganization`, and user-level create on nearly every table.
- **This is not least privilege.** It is an **accepted demo-sandbox residual risk**.
- Spike S1 records the effective privilege set as evidence on every run and fails if System Administrator is assigned.
- Self-elevation was deliberately **not** probed live, because the probe would itself attempt a privileged role assignment.

Mitigations: demo sandboxes only, protected GitHub Environment, the federated credential scoped to one environment, and no secret that could be exfiltrated.

## This public-preview repository

See the [release record](release-record.md) for the full statement. In short:

- **Clean history.** The repository starts from a single commit built from tracked source files only. The original development repository's history, workflow runs, logs, artifacts and attestations were not transferred. The full-history secret and identifier scan covers that one commit.
- **No credentials or live connection.** There is no GitHub Environment, no repository or Environment secret, no variable and no federated credential for this repository, so no workflow here can sign in to Azure or reach Dataverse.
- **Writes refused before credentials.** In a public repository, every write-capable workflow is refused by a guard job before credentials are issued unless independent review is configured (factory apply and reset), and owner attestations and the legacy spikes are refused outright.
- **Supply chain.** Every action is pinned to a full commit SHA, the workflow token is read-only by default, and Dependabot alerts and security updates are on.

If you build your own copy, follow the [bootstrap guide](bootstrap-environment.md#5-github-environment): identifiers as GitHub Environment secrets only, no variables, a `main`-only deployment branch policy and branch protection on `main`.
