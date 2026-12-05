# Troubleshooting

## OIDC subject mismatch (AADSTS700213)

`No matching federated identity record found for presented assertion subject`.

- GitHub may present an **immutable-ID subject**: `repo:<owner>@<ownerId>/<repo>@<repoId>:environment:<env>`.
- Copy the exact subject from the error into the federated credential. Use **Other issuer**, issuer `https://token.actions.githubusercontent.com`, audience `api://AzureADTokenExchange`.
- The `environment:` part must match the GitHub Environment the job runs in. Every target environment needs its own credential.

## Dataverse 403 vs 404

- **403** on a table read means the table **exists** but the identity lacks privileges. Capability probes treat 403 as *present*, never as *absent*.
- **404** on an entity set means the table does not exist, so the profile is not met.
- Metadata reads (`EntityDefinitions`) need `prvReadEntity` and `prvReadAttribute`. App modules are filtered by app access, so 0 rows does not prove absence.
- `ISV code reduced the open transaction count` is a **masked** error from a first-party plug-in. Request it again with `Prefer: odata.include-annotations="*"` to see the plug-in name.

## Connector visibility and ownership

- **The factory cannot see a portal-created connector.** Connectors created outside a solution are not Dataverse records. Add the connector to a solution (Add existing → Custom connector → *Outside Dataverse*).
- **The Security settings are read-only for the admin.** The connector was created by the factory identity, and only its owner can edit authentication. Dataverse also refuses to change a connector's owner. Delete it and create it as the admin ([manual prerequisites § 2](manual-prerequisites.md#2-admin-owned-custom-connector-with-managed-identity)).
- **The "Managed identity" field is empty after saving.** Reopen the connector; the issuer and subject also appear on the connector details page.
- **401 from the API through the connector.** Check:
  - the federated credential on the connector app (issuer, subject, audience `api://AzureADTokenExchange`);
  - the per-connector redirect URL on the connector app;
  - that the connector app's client ID is in the API's Easy Auth `allowedApplications`.

## Workstream creation fails

Creating a workstream as the factory application user fails inside Microsoft's `UpdateLiveWorkStreamTemplates` plug-in. That is a platform limitation, so create the workstream manually ([manual prerequisites § 1](manual-prerequisites.md#1-chat-workstream)). If S3 reports `manual-evidence-required` for `S3-WS-01`, the workstream is missing or its name doesn't match exactly.

## Power Platform CLI (pac)

| Symptom | Cause and fix |
|---|---|
| `pac: command not found` after `actions-install` | The install action only exports `POWERPLATFORMTOOLS_PACPATH`. The workflows add it to `PATH` |
| `Copilot with ID '<schema>' not found` on publish | `pac copilot publish` needs the bot **GUID**. The workflows resolve it from `pac copilot list` |
| `'bot' entity doesn't contain attribute ... componentstate_Property` | A defect in `pac copilot status`. Verify in Dataverse instead (`bots.publishedon`) |
| `Async operations are currently disabled` on a new environment | Wait and retry |

## Trial expiry

Trial environments expire, typically 30 days after creation. Check the expiry in the Power Platform admin center. Plan replication before expiry: everything environment-specific is a binding, so a new environment only needs the [bootstrap](bootstrap-environment.md) and [manual prerequisites](manual-prerequisites.md).

## CI did not run after a push

Seen once during the original development project (historical): two pushes at 18:38 and 18:43 UTC produced no CI runs, while an earlier push at 16:48 UTC did.

- **Repository settings checked:**
  - Actions is enabled (`allowed_actions: all`) and the CI workflow is `active`.
  - There are no webhooks or rulesets.
  - A workflow-file error would still have produced a failed run, and no run existed for those commits at all.
- **Cause:** a GitHub service incident, "Incident with Webhooks and Actions" (githubstatus.com, first update 16:26 UTC). At 18:48 UTC it still reported that some Actions processing was paused and runs might be delayed. Push events in that window were **delayed, not dropped**: the push runs for those two pushes were created about 20 minutes late (18:58 and 19:02 UTC).
- **Verified fix:** no repository change was needed. The next push triggered CI on its own (green, about 12 minutes late while GitHub recovered). If CI is needed urgently during an incident, dispatch it manually: `gh workflow run ci.yml --ref main`.

## Failed validation

1. Open the evidence artifact. Read **Failing** first, then **Remaining**.
2. For `fail`, compare **Expected** and **Actual** in the table. The `evidence` field often contains the platform's error message.
3. `incomplete` means something was not executed or was refused. For preflight and validation the run stays green; for **apply and reset the run is red**, because the change did not finish. Read the failing or blocked assertion, then follow the [operator runbook](operator-runbook.md).
4. `spike-complete-with-manual-evidence` (or `demo-ready-with-manual-evidence` for a scenario validation) means the automated part is green and a person must perform the listed checks.
