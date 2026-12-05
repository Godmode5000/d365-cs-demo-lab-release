// Read-only compatibility reader for Milestone 0 spike reports (legacy-spike-evidence.schema.json). Kept separate so
// legacy reports never weaken the strict factory evidence contract: they cannot be converted into factory reports and
// writeReport() rejects them (strict schema).
import { validateSchema } from "../schema/validator.ts";

export interface LegacySpikeReport { readonly legacy: true; readonly spike: string; readonly conclusion: string; readonly raw: unknown }

export function readLegacySpikeReport(doc: unknown): LegacySpikeReport {
  const r = validateSchema("legacy-spike-evidence", doc);
  if (!r.valid) throw new Error(`Not a valid Milestone 0 spike report: ${r.issues.map(i => `${i.path} ${i.keyword}`).join("; ")}`);
  const d = doc as any;
  return Object.freeze({ legacy: true as const, spike: d.spike, conclusion: d.conclusion, raw: Object.freeze(structuredClone(d)) });
}
