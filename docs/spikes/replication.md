# M0-B: cross-environment portability acceptance

**Status: pending; ready to execute.** It is deferred until the repository owner provides a second compatible sandbox. This is an **acceptance gate, not an implementation blocker**: Milestone 1 Foundation proceeds in parallel. Until it passes, the factory must not be described as portable, and public release does not start.

## What it proves or disproves

| # | Claim | How it is checked |
|---|---|---|
| R-A | The source is environment-neutral: rendering needs only GitHub Environment values or read-only discovery | Unit test `committed agent source is environment-neutral` and the renderer failing closed (missing value or leftover token) |
| R-B | Fresh OIDC to Dataverse binding works in the new environment | `preflight`: S1, S2 |
| R-C | Scenario configuration applies from scratch | `config`: S3 (BU, team, queues; workstream validation) |
| R-D | The admin-owned connector with managed identity can be set up from the rendered definition | Manual prerequisite, then `validate`: S5-08, S5-09, S5-10 |
| R-E | The connector's environment-specific API name is discoverable, not hard-coded | `agent`: `bind` R-01, R-02, R-03 |
| R-F | The agent with the order tool imports from source, and the connection reference binds to the new connection through deployment settings | `agent`: `pac copilot pack` → `pac solution import --settings-file` → S8 R-10, R-11, R-12 |
| R-G | The deterministic settings survive import (Maker credentials, web browsing off, ungrounded answers off) | S8 R-12, R-13 |
| R-H | The agent publishes | S8 R-14 |
| R-I | The order tool answers deterministically | Guided: R-15 (DELAY-1001) and R-16 (off-topic question) |
| R-J | Case, queue and reset work in the new environment | `validate`: S6, S7 |

## Environment-binding contract

Values a new environment must provide. None of them is in source.

| Binding | Source | Used by |
|---|---|---|
| `DATAVERSE_URL`, `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` | GitHub Environment (secrets recommended) | all phases |
| `AZURE_SUBSCRIPTION_ID`, `MOCK_API_RESOURCE_GROUP` | GitHub Environment | `render-connector` |
| `MOCK_API_APP_ID`, `CONNECTOR_APP_ID` | GitHub Environment | `validate` (S5) |
| `RETAIL_AGENT_UPN` | GitHub Environment (secret) | S3 |
| `CONNECTION_ID` | GitHub Environment, set by the admin after creating the connection | `agent` |
| `API_HOST` | discovered from the resource group | `render-connector` |
| `CONNECTOR_API_NAME` | discovered from Dataverse (`connector.connectorinternalid`) | `agent` |

If the spike shows that another value changes between environments, add it to this table and to the renderer's allowed bindings, rather than hard-coding the current environment's value.

## Procedure

Assumption: the new environment is in the **same tenant**, so the Entra apps and the mock API are reused. For a different tenant, do the whole [bootstrap](../bootstrap-environment.md) first.

1. **Bootstrap (admin, one-time):**
   - Create GitHub Environment `replica`.
   - Add a federated credential on the factory app for `environment:replica`.
   - Create the application user and roles in the new environment ([bootstrap § 2](../bootstrap-environment.md#2-dataverse-application-user-and-roles)).
   - Set the binding values on `replica`, except `CONNECTION_ID`.
2. **Preflight:** run `spike-replicate.yml` with phase `preflight` and confirmation `SPIKE`. Expect S1 to pass; S2 must pass. **Note (public-readiness batch 1):** the spike workflows are now contained to `development`, so this procedure cannot target `replica` until a deliberate, reviewed change allows it for M0-B.
3. **Config:** run phase `config`. Expect S3 to pass, except `S3-WS-01`, which stays `manual-evidence-required` until step 4.
4. **Workstream (admin):** [manual prerequisites § 1](../manual-prerequisites.md#1-chat-workstream). Re-run `config`; `S3-WS-01` and `S3-WS-02` must pass.
5. **Connector definition:** run phase `render-connector` and download the artifact.
6. **Connector, managed identity, connection (admin):** [manual prerequisites § 2 and § 3](../manual-prerequisites.md#2-admin-owned-custom-connector-with-managed-identity).
   - Add the new federated credential and redirect URL to the connector app.
   - Add the connector to a solution.
   - Set `CONNECTION_ID` on `replica`.
7. **Agent:** run phase `agent`. Expect R-01 to R-03 and R-10 to R-14 to pass.
   - If R-10 fails, the deployment-settings binding route is disproved. Fall back to [manual prerequisites § 4](../manual-prerequisites.md#4-first-time-agent-tool-and-connection-reference) and record it.
8. **Validate:** run phase `validate`. Expect S5-08 to S5-10, S6 and S7 to pass.
9. **Guided checks (admin):** R-15 and R-16 in the Copilot Studio test pane ([manual prerequisites § 5](../manual-prerequisites.md#5-guided-checks-manual-evidence)).
10. **Record:**
    - Add the run IDs and the R-A to R-J outcomes to [milestone-0.md](milestone-0.md).
    - Record any binding that changed between environments in the contract above.
    - Then stop for review.

## Expected outcomes to watch

- **Managed-identity subject.** Microsoft states that a new managed identity is generated when a connector is imported elsewhere, so the federated credential is per environment.
- **Connector API name.** The name is environment-specific (`shared_<name>-<suffix>`). Discovery handles it.
- **Connection reference.** It is not known yet whether the factory identity can bind a connection reference to an **admin-owned** connection at import. This is the key unknown (R-10).
