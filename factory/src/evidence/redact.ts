// Contract-driven redaction (AC-23). Every binding the contract marks as sensitive (personal or identifier) is replaced
// by <NAME> wherever its resolved value appears, in strings and object keys. Adding a binding to the contract is enough;
// no code change. The output guard runs afterwards as a fail-closed backstop.
import { assertResolvedBindingsSafe } from "../safety/binding-values.ts";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function redactor(contract: any, values: Readonly<Record<string, string | undefined>>): (text: string) => string {
  assertResolvedBindingsSafe(values); // short values are rejected, so substring replacement is reliable (no exception)
  const rules: { name: string; re: RegExp }[] = [];
  for (const b of contract.bindings as any[]) {
    if (b.sensitivity !== "personal" && b.sensitivity !== "identifier") continue;
    const v = values[b.name]?.trim();
    if (!v) continue;
    const variants = new Set([v, v.replace(/\/$/, ""), v.replace(/^https?:\/\//i, "").replace(/\/$/, "")].filter(x => x.length > 0));
    for (const x of variants) rules.push({ name: b.name, re: new RegExp(escape(x), "gi") });
  }
  rules.sort((a, b) => b.re.source.length - a.re.source.length); // longest first (URL before host)
  return (text: string) => rules.reduce((t, r) => t.replace(r.re, `<${r.name}>`), text);
}

/** Deep redaction of strings and keys; numbers/booleans/null are left as they are. */
export function redactDeep<T>(doc: T, redact: (s: string) => string): T {
  const walk = (x: unknown): unknown => {
    if (typeof x === "string") return redact(x);
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [redact(k), walk(v)]));
    return x;
  };
  return walk(doc) as T;
}
