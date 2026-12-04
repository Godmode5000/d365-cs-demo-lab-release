# Bootstrap an environment (one-time)

An administrator does these steps once per target environment. No step creates a password, client secret or certificate. Values below are placeholders. Replace them with your own and never commit them.

| Placeholder | Example |
|---|---|
| Environment URL | `https://example.crm.dynamics.com` |
| Tenant ID | `00000000-0000-0000-0000-000000000000` |
| GitHub repository | `your-org/<your-repository>` |
| GitHub Environment | `development` (one per target environment, for example `replica`) |

## 1. Microsoft Entra: factory app registration (no secret)

1. **Entra admin center → App registrations → New registration.** Name it `<prefix>-github-<environment>` (choose your own `<prefix>`), single tenant, with no redirect URI.
2. **Certificates & secrets → Federated credentials → Add credential → GitHub Actions deploying Azure resources.**
   - Organization and repository: your repository.
   - Entity type: **Environment**. Name: your GitHub Environment (for example `development`).
   - GitHub may present an **immutable-ID subject** such as `repo:<owner>@<ownerId>/<repo>@<repoId>:environment:<env>`. If the first run fails with `AADSTS700213`, copy the subject printed in the error and use it as an **Other issuer** credential: issuer `https://token.actions.githubusercontent.com`, audience `api://AzureADTokenExchange`.
3. Do **not** add a client secret or certificate.

## 2. Dataverse application user and roles

1. **Power Platform admin center → Environments → your environment → Settings → Users + permissions → Application users → New app user.** Select the app registration and the root business unit.
2. Assign roles. Decision A in [milestone-0.md](spikes/milestone-0.md) explains why the product roles are needed and why this is a residual risk, not least privilege:
   - a custom role with the privileges listed in [milestone-0.md § privilege inventory](spikes/milestone-0.md#privilege-inventory-for-the-factory-role-as-discovered);
   - **Omnichannel administrator**, **System Customizer**, **Bot Author** and **Environment Maker**.
   - Never assign System Administrator. Spike S1 fails if it is present.
3. Give the person who presents the demo **Omnichannel agent**, **Omnichannel supervisor** and **Customer Service Representative**.

## 3. Azure (mock API)

1. Create a resource group (for example `example-demo-rg`) with tag `owner=dl-demolab`. The tag value is required: preflight finds the mock API Function App by it.
2. Give the factory app registration's service principal **Contributor on that resource group only**. It cannot assign roles.
3. An administrator registers these resource providers once per subscription: `Microsoft.Web`, `Microsoft.Storage`, `Microsoft.Insights` and `Microsoft.OperationalInsights`.
4. Create a second app registration, `<prefix>-mockapi-<env>`, with an Application ID URI `api://<appId>` and a delegated scope `Orders.Read`. It needs no secret.

## 4. Connector app registration (managed identity, no secret)

1. Create `<prefix>-connector-<env>`: single tenant, Web redirect URI `https://global.consent.azure-apim.net/redirect`, and delegated API permission `Orders.Read` on the mock API app.
2. Do **not** add a client secret. The connector uses a **federated credential** that you add after the connector exists ([manual prerequisites § 2](manual-prerequisites.md#2-admin-owned-custom-connector-with-managed-identity)).

## 5. GitHub Environment

1. **Settings → Environments → New environment** with the same name used in the federated credential.
2. For write environments, add **required reviewers** with **prevent self-review**, and restrict deployment branches to `main`. Required reviewers are public-repository-only on GitHub Free, Pro and Team; a private repository needs GitHub Enterprise ([known limitations](known-limitations.md)).
3. Add the binding values as **Environment secrets**, never as variables. GitHub masks secrets in logs. The read-only preflight reads secrets only (no variable fallback), so a live run fails closed if a value is missing or stored as a variable. Workflows scope them narrowly: IDs go only to the Azure login step; bindings and the fingerprint key go only to the step that needs them.

| Secret | Value | Notes |
|---|---|---|
| `DATAVERSE_URL` | `https://example.crm.dynamics.com` | |
| `AZURE_TENANT_ID` | tenant GUID | |
| `AZURE_CLIENT_ID` | factory app (client) ID | |
| `AZURE_SUBSCRIPTION_ID` | subscription GUID | Azure target of the order API |
| `MOCK_API_RESOURCE_GROUP` | resource group name (at least 8 characters) | Azure target of the order API |
| `MOCK_API_APP_ID` | mock API app (client) ID | |
| `CONNECTOR_APP_ID` | connector app (client) ID | |
| `RETAIL_AGENT_UPN` | the demo agent's sign-in name | personal data |
| `CONNECTION_ID` | set after the connection exists ([manual prerequisites](manual-prerequisites.md#3-connection-and-consent)) | |
| `DL_BINDING_FINGERPRINT_KEY` | 32 random bytes, hex (`openssl rand -hex 32`) | per environment; key for the HMAC plan fingerprint (ADR 0002) |

Every binding value must be at least 8 characters long. Shorter values cannot be redacted reliably and are rejected. API host, connector API name and managed-identity subject are **discovered** read-only, so they are not stored.

After moving a value to a secret, delete the old **variable** with the same name, so it can no longer be used by mistake. The Milestone 0 spike workflows still accept either a secret or a variable (`secrets.X || vars.X`); the factory workflows accept secrets only.

## 6. Verify

Run the **"Preflight (read-only)"** workflow ([getting started § 4](getting-started.md#4-run-the-first-read-only-preflight)).
