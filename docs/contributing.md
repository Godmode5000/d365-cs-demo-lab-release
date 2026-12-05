# Contributing

## Ground rules

- **Independent implementation.** Do not copy code, assets, documentation, schemas, names or implementation details from other Dynamics or Copilot repositories, and do not add a runtime or build dependency on them. Reading public material for general patterns is fine. Write your own implementation.
- **No credentials, ever.** No passwords, client secrets, certificates, tokens, keys or connection strings, in code, tests, fixtures, docs or exports. CI and `public-readiness.yml` run gitleaks and will fail the change.
- **No environment-specific values.** No environment URLs, tenant IDs, user names or e-mail addresses, connection IDs or connector API names. Use `__PLACEHOLDER__` bindings rendered from GitHub Environment values ([spikes/render.ts](../spikes/render.ts)), and neutral examples such as `https://example.crm.dynamics.com`.
- **No local operation of environments.** Environment changes run from GitHub Actions with OIDC. Local tools are for authoring and tests only.
- **No unsupported UI automation.** If a step has no supported API, document it as a manual prerequisite with read-only validation.
- **TypeScript only** for factory and spike code (Node 24, native type stripping, `erasableSyntaxOnly`).
- Commit as yourself (or the bot identity) using a GitHub `noreply` e-mail address.

## Scenario packages (from Milestone 1)

A scenario contribution must contain:

- the scenario manifest, with a profile requirement (for example `d365-cs-unified-routing-v1`);
- fictional demo data only (no real people, companies or order numbers);
- an explicit list of manual prerequisites, each with a read-only validation;
- the expected evidence: assertion IDs and the pass criteria expressed as data;
- reset semantics: which records are owned data (reset) and which are configuration (teardown only).

## Code changes

- Keep pure logic separate from platform calls, and unit-test it (`node --test`). Examples: [spikes/lib.ts](../spikes/lib.ts) `conclude()`, [spikes/render.ts](../spikes/render.ts), [spikes/mock-api/src/orders-logic.ts](../spikes/mock-api/src/orders-logic.ts).
- `npm run typecheck` and `npm test` must pass at the root. `npm test` must pass in `spikes/mock-api`.
- Pin new GitHub Actions to a full commit SHA with a version comment.
- Workflows that change a target must use a protected GitHub Environment and require a typed confirmation.

## Evidence required for platform claims

A platform capability may only be described as **automated** with a linked workflow run whose evidence shows `pass` for the relevant assertions. Otherwise classify it honestly: implemented but untested, manual prerequisite, guided manual evidence, technical spike required, or unsupported. Update [docs/spikes/milestone-0.md](spikes/milestone-0.md) or the relevant milestone record.
