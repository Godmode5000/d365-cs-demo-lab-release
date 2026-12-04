# Scenario package: retail-delayed-order-chat

A customer (fictional: Elena Fischer) asks in chat why order `DELAY-1001` is late. The Copilot agent calls the order API through an admin-owned connector with managed identity and explains the revised delivery date. A follow-up case is queued in the records queue.

| File | Role |
|---|---|
| `scenario.json` | Declarative scenario (validated by `schemas/scenario.schema.json`) |
| `agent/` | Copilot Studio agent source (`.mcs.yml`); environment values are double-underscore binding tokens |
| `connector/apiDefinition.swagger.json` | Connector definition the admin imports (manual prerequisite) |
| `deploymentSettings.template.json` | Connection-reference binding for import (provisional until M0-B) |
| `package.manifest.json` | File list with content hashes (`npm run package:manifest`) |

Contains no environment-specific values. All data is fictional. Names keep the Milestone 0 values so preflight can match the existing sandbox.
