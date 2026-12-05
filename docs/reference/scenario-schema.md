# Reference: scenario package, binding contract and profile

Schemas: [`schemas/`](../../schemas). JSON Schema 2020-12, validated with Ajv in strict mode; only `strictRequired` is relaxed ([ADR 0001](../adr/0001-authoring-format.md)). Run the validation offline with `npm run validate:scenarios`.

## Package layout

```
scenarios/<scenario-id>/
  scenario.json                     scenario (schemas/scenario.schema.json)
  package.manifest.json             every file + role + sha256 (schemas/package.schema.json)
  agent/                            Copilot Studio agent source (.mcs.yml), binding tokens only
  connector/apiDefinition.swagger.json   connector definition the admin imports
  deploymentSettings.template.json  connection-reference binding (provisional until M0-B)
  README.md
```

Package validation (`factory/src/schema/package.ts`) rejects:

- a manifest that fails its schema;
- a **modified**, **unlisted** or **missing** file. Text is hashed after CRLF-to-LF normalisation.

Package validation also runs the **scenario validation** below and the **agent-source scan** (`factory/src/schema/agent-source.ts`). The agent-source scan fails on:

- any GUID, URL or placeholder not listed with provenance in [`contracts/agent-source-allowlist.json`](../../contracts/agent-source-allowlist.json);
- any UPN, connector API name, connection ID or environment host;
- generated platform state such as `publishedOn`, which `npm run sanitize:agent` removes.

Regenerate the manifest after any change with `npm run package:manifest -- scenarios/<id>`.

## Scenario (`scenario.json`)

| Section | Content | Rules beyond the schema (`factory/src/schema/scenario.ts`) |
|---|---|---|
| `id`, `version`, `title`, `description` | kebab-case ID, semver | |
| `compatibility` | `namingBaseline: m0-legacy` with a `legacyOwnership` map, for the Milestone 0 sandbox only | Legacy `DL-Spike` names require the baseline. New scenarios use `DL-Retail-*`. Map entries need a known M0 marker (`factory/src/plan/legacy.ts`), the same kind and the exact name |
| `profile` | platform profile ID | The profile file must exist |
| `bindings[]` | binding **names** and purpose. Never values | Each name must exist in the contract. Every binding the contract requires for the resource kinds present (`requiredFor`) must be declared |
| `resources` | `businessUnit`, `team`, `queues[]` (`messaging` or `records`), `workstream` (manual), `connector` (manual, managed identity), `mockApi` (automated), `agent` (manual until M0-B) | Unique keys. The fallback queue must be `messaging`; a case queue must be `records`. Members are referenced by binding name |
| `data` | fictional `accounts`, `contacts` (reserved e-mail domains), `orders`, `cases` | Order number pattern, references between keys, reset covers every owned kind |
| `manualPrerequisites[]` | `MP-*` with the procedure (a doc anchor that must exist) and validation IDs | Validations must exist. Preflight runs exactly these validations |
| `validations[]` | `V-*`, `automated` or `manual`, `target`, `expect` (pass criteria as data) | The target key must exist |
| `reset.dataOrder` | dependency order for data reset | |

**Environment-value check** ([ADR 0003](../adr/0003-binding-resolution.md)): every string must be free of:

- Dataverse hosts (except `example` and `contoso`) and org names;
- GUIDs (except the all-zero GUID) and 32-hex connection IDs;
- `shared_…` connector names;
- `onmicrosoft.com` UPNs and Azure hosts;
- e-mail addresses outside reserved example domains.

Business values such as `DELAY-1001`, `Elena Fischer` and queue names are valid.

## Binding contract (`contracts/environment-bindings.json`)

Each binding states:

- `source`: `github-secret`, `github-variable-or-secret`, `discovered` (with a `discovery` rule) or `manual-then-secret`;
- `sensitivity`: `personal` or `identifier`. Both are redacted everywhere;
- `provisional`: pending M0-B;
- `fingerprinted`;
- `requiredFor`: resource kinds, where `*` means every scenario.

The factory workflows read identifiers from **Environment secrets only**. Values must be at least 8 characters long ([security](../security.md)). The fingerprint key `DL_BINDING_FINGERPRINT_KEY` is a per-environment secret and is not itself a binding.

## Profile (`profiles/<id>.json`)

The profile lists the required tables (logical name and entity set) and solutions, and the identity role policy:

- `allowedRoles`: an allow-list;
- `forbiddenRoles`: must contain `System Administrator`.

Preflight probes tables read-only. A 403 counts as *present*, never as *absent*.
