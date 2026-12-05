# ADR 0001: JSON with JSON Schema 2020-12 as the authoring format

- **Status:** proposed for review (Milestone 1 Foundation, WP1/WP2)
- **Date:** 2026-12-02

## Context

Scenarios, packages, profiles and the binding contract must be:

- validated in CI without credentials;
- diffable in review;
- editable with schema assistance in common editors.

The factory runs on Node 24 with native type stripping, so it avoids build steps. The copilot agent source is Microsoft's own `.mcs.yml` format and is not ours to redefine.

## Decision

- Factory documents are **JSON** (`scenario.json`, `package.manifest.json`, `profiles/*.json`, `contracts/environment-bindings.json`). Each declares `$schema` for editor validation.
- Schemas are **JSON Schema 2020-12** in `/schemas`, validated with **Ajv** (MIT) in strict mode. Only `strictRequired` is relaxed, so that conditional `required` inside `if/then` is allowed.
- Rules that JSON Schema cannot express are implemented in code next to the schema and run by the same validator entry point (`validateScenario`, `validatePackage`):
  - the **environment-value check** across every string;
  - **referential integrity** between keys;
  - **binding names checked against the contract**;
  - **package file hashes**.
- Agent source stays `.mcs.yml` inside the package. It is hashed, but not schema-validated by us.

## Consequences

- One small runtime dependency (Ajv), pinned by the lockfile and watched by Dependabot.
- JSON is more verbose to author than YAML. If authors need YAML later, it can be added as an input format that compiles to the same JSON and schemas, without changing the model.
- Schema changes are versioned with `schemaVersion` and `$id` (`urn:dl-demolab:schema:<kind>:1`).
