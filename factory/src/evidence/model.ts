// Factory evidence model (WP5). Scoped conclusions: a preflight can at most be "preflight-complete"; only a complete
// scenario validation may conclude "demo-ready". Manual evidence never counts as automated proof.

export type Scope = "preflight" | "scenario-validation" | "apply" | "reset";
export type Status = "pass" | "fail" | "blocked" | "manual-evidence-required" | "not-run" | "technical-spike-required";
export type Conclusion = "fail" | "incomplete"
  | "preflight-complete-with-manual-evidence" | "preflight-complete"
  | "demo-ready-with-manual-evidence" | "demo-ready"
  | "apply-complete-with-manual-evidence" | "apply-complete" | "reset-complete-with-manual-evidence" | "reset-complete";

export type Method = "automated" | "owner-attested" | "independently-attested";
export interface Assertion { id: string; description: string; status: Status; method?: Method; expected?: unknown; actual?: unknown; evidence?: unknown; at: string }
export interface Verdict { scope: Scope; conclusion: Conclusion; failing: string[]; remaining: string[]; manualEvidenceRequired: string[] }

export const STATUSES: readonly Status[] = ["pass", "fail", "blocked", "manual-evidence-required", "not-run", "technical-spike-required"];
const READY: Record<Scope, [Conclusion, Conclusion]> = {
  "preflight": ["preflight-complete", "preflight-complete-with-manual-evidence"],
  "scenario-validation": ["demo-ready", "demo-ready-with-manual-evidence"],
  "apply": ["apply-complete", "apply-complete-with-manual-evidence"],
  "reset": ["reset-complete", "reset-complete-with-manual-evidence"],
};

/** fail > incomplete (blocked / not-run / technical-spike-required / no assertions) > with-manual-evidence > complete. */
export function conclude(assertions: readonly Pick<Assertion, "id" | "status" | "description">[], scope: Scope): Verdict {
  const line = (a: Pick<Assertion, "id" | "status" | "description">) => `${a.id} (${a.status}): ${a.description}`;
  const failing = assertions.filter(a => a.status === "fail").map(line);
  const remaining = assertions.filter(a => a.status === "blocked" || a.status === "not-run" || a.status === "technical-spike-required").map(line);
  const manualEvidenceRequired = assertions.filter(a => a.status === "manual-evidence-required").map(line);
  if (assertions.length === 0) remaining.push("No assertions were recorded.");
  const [complete, withManual] = READY[scope];
  const conclusion: Conclusion = failing.length ? "fail" : remaining.length ? "incomplete" : manualEvidenceRequired.length ? withManual : complete;
  return { scope, conclusion, failing, remaining, manualEvidenceRequired };
}
