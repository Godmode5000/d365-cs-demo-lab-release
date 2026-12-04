// Owner correction (pre-WP4): no known leakage exception. Every resolved binding value is sensitive (contract sensitivity
// is personal or identifier) and must be long enough to be detected and redacted reliably by plain substring matching.
// Shorter values are rejected at binding resolution, before anything is planned, fingerprinted, reported or written.
import { BindingValueError } from "../hash/fingerprint.ts";

export const MIN_SENSITIVE_VALUE_LENGTH = 8;

export class BindingValueTooShortError extends BindingValueError {
  constructor(names: string[]) {
    super(names);
    this.message = `Binding value(s) shorter than ${MIN_SENSITIVE_VALUE_LENGTH} characters cannot be redacted reliably and are rejected: ${names.join(", ")}`;
  }
}

/** Throws (names only) if any provided binding value is shorter than the minimum. */
export function assertResolvedBindingsSafe(values: Readonly<Record<string, string | undefined>>): void {
  const short = Object.entries(values).filter(([, v]) => v !== undefined && v.trim().length > 0 && v.trim().length < MIN_SENSITIVE_VALUE_LENGTH).map(([n]) => n).sort();
  if (short.length) throw new BindingValueTooShortError(short);
}
