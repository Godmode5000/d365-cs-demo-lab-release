# Agent source (Milestone 0 spike)

- `agent/`: **deployable source**. The Copilot Studio agent as `.mcs.yml` files (instructions, settings, topics, the `Get order status` connector action, the connection reference). It is packed with `pac copilot pack` by `spike-replicate.yml`. Environment-specific values are double-underscore placeholder tokens that `spikes/render.ts` fills from GitHub Environment values or read-only discovery.
- `deploymentSettings.template.json`: binds the connection reference to the target environment's connection at import (`pac solution import --settings-file`).
- `reference-export/`: an unpacked export of the spike solution, captured read-only for reference. **It is not imported**: it contains the connector, which must stay admin-owned (Milestone 0 finding 16). Environment-specific identifiers are replaced with placeholders or neutral GUIDs.

Deterministic MVP settings in source: tool `mode: Maker`, `webBrowsing: false`, `useModelKnowledge: false` (Milestone 0 findings 19 and 20).
