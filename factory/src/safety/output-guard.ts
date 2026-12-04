// Runtime output-safety guard (owner correction 6). Before any plan or report is written or uploaded, every string
// (keys included) is scanned for every resolved binding value and simple encodings of it. Fails closed. The error names
// the JSON path and the binding NAME, never the value.
import { createHash } from "node:crypto";
import { assertResolvedBindingsSafe } from "./binding-values.ts";

export class OutputSafetyError extends Error {
  readonly findings: { path: string; binding: string; form: string }[];
  constructor(findings: { path: string; binding: string; form: string }[]) {
    super(`Output contains resolved binding values: ${findings.map(f => `${f.binding} (${f.form}) at ${f.path}`).join("; ")}`);
    this.findings = findings;
  }
}

function forms(value: string): { form: string; test: (s: string) => boolean }[] {
  // Values are at least MIN_SENSITIVE_VALUE_LENGTH long (shorter ones are rejected), so plain substring matching is
  // reliable and there is no whole-token exception.
  const v = value.trim(), lower = v.toLowerCase();
  const out: { form: string; test: (s: string) => boolean }[] = [{ form: "raw", test: s => s.toLowerCase().includes(lower) }];
  const bare = lower.replace(/^https?:\/\//, "").replace(/\/$/, "");
  if (bare !== lower && bare.length > 0) out.push({ form: "host", test: s => s.toLowerCase().includes(bare) });
  const sha = createHash("sha256").update(v, "utf8").digest("hex");
  const b64 = Buffer.from(v, "utf8").toString("base64").replace(/=+$/, "");
  out.push({ form: "sha256", test: s => s.toLowerCase().includes(sha) });
  out.push({ form: "base64", test: s => s.includes(b64) });
  return out;
}

/** Throws OutputSafetyError if any resolved binding value (or its SHA-256/base64) appears anywhere in `doc`. */
export function assertNoBindingValues(doc: unknown, values: Readonly<Record<string, string | undefined>>): void {
  assertResolvedBindingsSafe(values);
  const checks = Object.entries(values).filter(([, v]) => !!v && v.trim()).map(([name, v]) => ({ name, forms: forms(v!) }));
  const findings: { path: string; binding: string; form: string }[] = [];
  const visit = (x: unknown, path: string) => {
    if (typeof x === "string") {
      for (const c of checks) for (const f of c.forms) if (f.test(x)) findings.push({ path, binding: c.name, form: f.form });
    } else if (Array.isArray(x)) x.forEach((v, i) => visit(v, `${path}[${i}]`));
    else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) { visit(k, `${path}{key}`); visit(v, `${path}.${k}`); }
    else if (typeof x === "number") visit(String(x), path);
  };
  visit(doc, "$");
  if (findings.length) throw new OutputSafetyError(findings);
}
