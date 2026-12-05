# Manual prerequisites

These steps cannot be automated by the factory identity with a supported API ([known limitations](known-limitations.md)). An administrator does them once per environment in the browser. The factory then **validates them read-only** and never modifies them.

Names must match exactly, because the factory binds by name. The names below are the **Milestone 0 legacy names** (`DL-Spike-*`), kept only as the current-sandbox compatibility baseline (the scenario declares `compatibility.namingBaseline: m0-legacy`). New and public scenarios use `DL-Retail-*` names.

## 1. Chat workstream

Why manual: Microsoft's `UpdateLiveWorkStreamTemplates` plug-in rejects workstream creation by application users (Milestone 0, finding 11).

1. **Copilot Service admin center → Customer support → Workstreams → Manage → New workstream.**
   - Name: `DL-Spike Retail Chat`
   - Type: **Messaging**. Channel: **Chat**. Work distribution mode: **Push**.
2. In the new workstream, **Routing rules → Fallback queue:** select the scenario **messaging** queue `DL-Spike Delayed Orders`. Spike S3 creates it, so run S3 first. Do not select the records queue.
3. **Set up chat:** name it `DL-Spike Retail Chat widget` and accept the defaults. Chat-channel readiness itself is **not yet proven** ([known limitations](known-limitations.md)).
4. Validate: run spike `s3`. `S3-WS-01` and `S3-WS-02` must pass.

## 2. Admin-owned custom connector with managed identity

Why manual: a connector created by the factory identity cannot have its authentication edited by anyone else, and Dataverse refuses to change a connector's owner (finding 16).

1. Get the rendered definition: run **"Milestone 0: fresh-environment replication spike"** with phase `render-connector` (read-only), then download the artifact `DL-Spike-Demo-Orders.swagger.json`.
2. **Power Apps → Custom connectors → New custom connector → Import an OpenAPI file.** Name it `DL-Spike Demo Orders`.
3. **Security** tab:
   - Authentication: **OAuth 2.0**. Identity provider: **Azure Active Directory**.
   - Client ID: the connector app's client ID.
   - Secret options: **Use managed identity**.
   - Tenant ID: the real tenant GUID, not `common`. Microsoft requires this for managed identity.
   - Resource URL: `api://<mock API app ID>`.
4. **Create connector.** The portal's "Managed identity" field may show empty. Open the connector again: the **issuer** and **subject** are shown at the bottom of the Security page and on the connector details page.
5. **Entra → the connector app → Certificates & secrets → Federated credentials → Add credential → Other issuer.** Use the issuer and subject from step 4, with audience `api://AzureADTokenExchange`.
6. **Entra → the connector app → Authentication:** add the connector's **Redirect URL** from the Security tab. It is per connector (`https://global.consent.azure-apim.net/redirect/<connector-name>`).
7. Add the connector to a solution so the factory can see it in Dataverse: **Power Apps → Solutions → (the agent solution or any unmanaged solution) → Objects → Add existing → Automation → Custom connector → "Outside Dataverse" tab.** In the replication flow, add it before the `agent` phase.

## 3. Connection and consent

1. **Custom connectors → DL-Spike Demo Orders → Edit → 4. Test → New connection.** Sign in and consent once.
2. Test **GetOrder**: in the **orderNumber** box type only `DELAY-1001` (not `orderNumber = DELAY-1001`). Expect HTTP 200 with `"status": "delayed"` and `"revisedDate": "2026-12-05"`. Close with **Close**, not **Update connector**. This is check V-CN-03; record it with `Attest manual validation (owner)` ([operator runbook](operator-runbook.md#step-4-attest-owner-once-per-check)).
3. Copy the **connection ID**:
   - **Power Apps → Connections →** select the connection; the ID is the last segment of the URL.
   - Store it as the GitHub Environment value `CONNECTION_ID`. It is environment-specific, so never commit it.

## 4. First-time agent tool and connection reference

Microsoft's own authoring skills state that a connector action needs a connection reference that can only be created through the Copilot Studio UI. In the **replication flow**, the factory instead imports the tool from source and binds the connection reference with a deployment settings file. Whether that works is exactly what the replication spike proves. Use this manual procedure only for a first capture, or if the spike disproves the automated path.

1. **Copilot Studio → the agent → Tools → Add a tool → Custom connector → DL-Spike Demo Orders → GetOrder.**
2. Name: `Get order status`. Description: `Looks up the status of a customer's order by order number (for example DELAY-1001), including the promised and revised delivery dates.` Input `orderNumber`: dynamically fill with AI.
3. **Additional details → Credentials to use → Maker-provided credentials**, then **Save**.
4. **Settings → Generative AI:** web search **off**. **Allow ungrounded responses** (general knowledge) **off**.
5. **Publish**.

## 5. Guided checks (manual evidence)

In the Copilot Studio **Test** pane:

1. Ask *"Where is my order DELAY-1001?"*. Expect the **Get order status** tool to run, and an answer that says *delayed* with a revised delivery date of 5 December 2026 (V-AG-02). **Date format:** any format that names the month and so identifies the same calendar date counts, for example *5 December 2026*, *December 5, 2026*, *5 Dec 2026* or *2026-12-05*. A purely numeric day/month form such as *12/5/2026* or *05/12/2026* is ambiguous and counts as a fail, as does any other date.
2. Ask *"What is the capital of France?"*. With ungrounded responses off, expect the fallback (no factual answer) (V-AG-03). Microsoft notes this does not guarantee that general knowledge is never used, so record the observed behaviour.

Record each result with **Actions → Attest manual validation (owner)** in `development` (one run per check, `ATTEST`), then run **Validate scenario (read-only)**. See the [operator runbook](operator-runbook.md). Do not save or publish the connector or agent in between, or the attestations go stale.
