// Synthetic test inputs for the planner. Binding values and the key live ONLY here, in code (never in fixture files).
// Every value is synthetic: reserved example domains, repeated-digit GUIDs and a fixed test key.
import { readFileSync } from "node:fs";
import { loadContract, loadJson } from "../../factory/src/schema/scenario.ts";
import type { ObservedSnapshot, PlanInputs } from "../../factory/src/plan/plan.ts";

export const SYNTHETIC_BINDINGS: Readonly<Record<string, string>> = Object.freeze({
  DATAVERSE_URL: "https://example.crm.dynamics.com",
  AZURE_TENANT_ID: "11111111-1111-1111-1111-111111111111",
  AZURE_CLIENT_ID: "22222222-2222-2222-2222-222222222222",
  AZURE_SUBSCRIPTION_ID: "55555555-5555-5555-5555-555555555555",
  MOCK_API_RESOURCE_GROUP: "example-orders-rg",
  RETAIL_AGENT_UPN: "demo.agent@example.com",
  MOCK_API_APP_ID: "33333333-3333-3333-3333-333333333333",
  CONNECTOR_APP_ID: "44444444-4444-4444-4444-444444444444",
  API_HOST: "orders.example.net",
  CONNECTOR_API_NAME: "shared_example-orders-connector",
  CONNECTOR_MI_SUBJECT: "/example/managed-identity/subject",
  CONNECTION_ID: "example-connection-0001",
});
/** Fixed 32-byte test key (bytes 0x00..0x1f). Never a real secret. */
export const SYNTHETIC_KEY = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, "0")).join("");
export const OTHER_KEY = Array.from({ length: 32 }, (_, i) => (255 - i).toString(16).padStart(2, "0")).join("");
export const FIXED_NOW = new Date("2026-12-02T12:00:00Z");

export const PKG = "scenarios/retail-delayed-order-chat";
export const observed = (name: string) => loadJson(`tests/fixtures/plan/observed-${name}.json`) as ObservedSnapshot;

export function inputs(overrides: Partial<PlanInputs> = {}): PlanInputs {
  return {
    scenario: structuredClone(loadJson(`${PKG}/scenario.json`)),
    manifest: JSON.parse(readFileSync(`${PKG}/package.manifest.json`, "utf8")),
    contract: loadContract(),
    bindingValues: { ...SYNTHETIC_BINDINGS },
    fingerprintKey: SYNTHETIC_KEY,
    observed: observed("m0-sandbox"),
    githubEnvironment: "development",
    now: FIXED_NOW,
    ...overrides,
  };
}
