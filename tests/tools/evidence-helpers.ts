// Synthetic example evidence inputs (WP5). Uses the synthetic bindings from plan-helpers; binding values exist only in code.
import { buildPlan } from "../../factory/src/plan/plan.ts";
import type { ReportInput } from "../../factory/src/evidence/report.ts";
import { inputs, observed, SYNTHETIC_BINDINGS } from "./plan-helpers.ts";

export const context = { githubEnvironment: "development", runId: "4700000001", commit: "0a1b2c3", startedAt: "2026-12-02T12:00:00Z", finishedAt: "2026-12-02T12:00:09Z" };
export const scenarioRef = { id: "retail-delayed-order-chat", version: "0.1.0" };
const at = "2026-12-02T12:00:05Z";

/** Current sandbox: the agent still has useModelKnowledge=true, so the plan is blocked and preflight fails. */
export function preflightCurrentSandbox(): ReportInput {
  const plan = buildPlan(inputs({ observed: observed("m0-sandbox") }));
  return {
    step: "preflight", scope: "preflight", scenario: scenarioRef, context, plan,
    assertions: [
      { id: "PF-ID-01", description: "OIDC identity is bound to the factory application user", status: "pass", expected: "bound", actual: "bound", at },
      { id: "PF-ID-02", description: "Factory roles are on the allow-list (never System Administrator)", status: "pass", at },
      { id: "PF-PROFILE-01", description: "Profile d365-cs-unified-routing-v1 tables and solutions present", status: "pass", at },
      // The resolved URL is placed here on purpose: redaction must turn it into <DATAVERSE_URL>.
      { id: "PF-BIND-01", description: "Required bindings resolved", status: "pass", expected: "resolved", actual: { DATAVERSE_URL: SYNTHETIC_BINDINGS.DATAVERSE_URL, resolved: 12 }, at },
      { id: "V-WS-01", description: "Workstream exists exactly once by name", status: "pass", at },
      { id: "V-AG-01", description: "Live agent settings match source", status: "fail", expected: { useModelKnowledge: false }, actual: { useModelKnowledge: true }, at },
      { id: "V-CN-03", description: "Connector Test tab GetOrder(DELAY-1001)", status: "manual-evidence-required", at },
    ],
    notes: ["Provisional bindings (pending M0-B): CONNECTOR_API_NAME, CONNECTOR_MI_SUBJECT, CONNECTION_ID."],
  };
}

/** After the admin switches ungrounded responses off: only the manual connector check remains. */
export function preflightAfterFix(): ReportInput {
  const o = observed("m0-sandbox"); (o.resources.find(r => r.kind === "agent")!.fields as any).useModelKnowledge = false;
  const base = preflightCurrentSandbox();
  return { ...base, plan: buildPlan(inputs({ observed: o })),
    assertions: base.assertions.map(a => a.id === "V-AG-01" ? { ...a, status: "pass" as const, actual: { useModelKnowledge: false } } : a) };
}
