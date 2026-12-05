// Known Milestone 0 ownership markers (fixed in code; a scenario cannot invent new ones). Used only through an explicit
// compatibility.legacyOwnership map under namingBaseline "m0-legacy". One-time: apply migrates these markers to scenario
// keys, after which the map is removed from the scenario.
export const KNOWN_M0_MARKERS: Readonly<Record<string, string>> = Object.freeze({
  "bu:retail-demo": "businessUnit",          // spike S3 business unit marker key
  "team:retail-agents": "team",               // spike S3 team
  "queue:delayed-order": "queue",             // spike S3 messaging queue
  "queue:delayed-order-cases": "queue",       // spike S3 records queue
  "mockapi:milestone0-spike": "mockApi",      // S5 Bicep tags owner=dl-demolab, purpose=milestone0-spike
});

export interface LegacyOwnership { key: string; kind: string; name: string; marker: string }
