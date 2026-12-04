// Ownership markers. v2 is deterministic: a pure function of scenario and key (no run id), so retries and re-runs
// produce byte-identical markers. Legacy Milestone 0 markers (with run=) are still parsed for reading.

export const markerV2 = (scenarioId: string, key: string) => `[dl-factory v=2 scenario=${scenarioId} key=${key}]`;

const V2 = /\[dl-factory v=2 scenario=(\S+) key=([^\]\s]+)\]/;
const LEGACY = /\[dl-factory scenario=(\S+) run=\S+ key=([^\]]+)\]/;

export interface ParsedMarker { version: 1 | 2; scenarioId: string; key: string }

export function parseMarker(text: string | null | undefined): ParsedMarker | null {
  if (!text) return null;
  const v2 = V2.exec(text);
  if (v2) return { version: 2, scenarioId: v2[1], key: v2[2] };
  const v1 = LEGACY.exec(text);
  return v1 ? { version: 1, scenarioId: v1[1], key: v1[2] } : null;
}

/** Ownership for a scenario: owned only if the marker names this scenario. */
export function ownershipOf(text: string | null | undefined, scenarioId: string): { owned: boolean; ownerKey?: string } {
  const m = parseMarker(text);
  return m && m.scenarioId === scenarioId ? { owned: true, ownerKey: m.key } : { owned: false };
}
