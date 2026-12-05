// S5 spike: prove the deployed mock API is Entra-protected and deterministic. Usage: node spikes/mock-api-test.ts <phase>
// phase "contract" runs the auth and contract checks; phase "unavailable" checks the documented 503.
import { execFileSync } from "node:child_process";
import { Evidence, env } from "./lib.ts";

const phase = process.argv[2] ?? "contract";
const base = env("MOCK_API_BASE_URL");
const apiAppId = env("MOCK_API_APP_ID");
const ev = new Evidence(`s5-${phase}`, { githubEnvironment: process.env.TARGET_ENVIRONMENT ?? "unknown", runId: process.env.GITHUB_RUN_ID ?? "local", commit: process.env.GITHUB_SHA ?? "?", startedAt: new Date().toISOString() });
const token = execFileSync("az", ["account", "get-access-token", "--resource", `api://${apiAppId}`, "--query", "accessToken", "-o", "tsv"], { encoding: "utf8" }).trim();
const cid = `spike-${process.env.GITHUB_RUN_ID ?? Date.now()}`;

async function call(path: string, opts: { auth?: boolean; cid?: string | null } = {}) {
  const headers: Record<string, string> = {};
  if (opts.auth !== false) headers.Authorization = `Bearer ${token}`;
  if (opts.cid !== null) headers["x-demo-lab-correlation-id"] = opts.cid ?? cid;
  // Flex Consumption cold start: retry 5xx a few times before judging (except in the 503 phase).
  for (let i = 0; ; i++) {
    const r = await fetch(`${base}${path}`, { headers });
    const text = await r.text();
    let body: any; try { body = JSON.parse(text); } catch { body = text.slice(0, 200); }
    if (phase === "contract" && r.status >= 500 && i < 6) { await new Promise(s => setTimeout(s, 10000)); continue; }
    return { status: r.status, body, echoed: r.headers.get("x-demo-lab-correlation-id") };
  }
}

if (phase === "contract") {
  const anon = await call("/api/v1/orders/DELAY-1001", { auth: false });
  ev.check("S5-01", "Anonymous request is rejected at the platform edge", 401, anon.status, anon.status === 401);
  const ok = await call("/api/v1/orders/DELAY-1001");
  ev.check("S5-02", "Entra token from the GitHub OIDC identity: DELAY-1001 returns the deterministic delayed state",
    { status: 200, orderStatus: "delayed", revisedDate: "2026-12-05", correlationEchoed: cid },
    { status: ok.status, orderStatus: ok.body?.status, revisedDate: ok.body?.revisedDate, correlationEchoed: ok.echoed },
    ok.status === 200 && ok.body?.status === "delayed" && ok.body?.revisedDate === "2026-12-05" && ok.echoed === cid, ok.body);
  const again = await call("/api/v1/orders/DELAY-1001");
  ev.check("S5-03", "Response is deterministic across calls", JSON.stringify(ok.body), JSON.stringify(again.body), JSON.stringify(ok.body) === JSON.stringify(again.body));
  const nf = await call("/api/v1/orders/NONE-9999");
  ev.check("S5-04", "Unknown order returns documented 404", 404, nf.status, nf.status === 404, nf.body);
  const bad = await call("/api/v1/orders/not_valid!");
  ev.check("S5-05", "Invalid order number returns documented 400", 400, bad.status, bad.status === 400, bad.body);
  const nocid = await call("/api/v1/orders/DELAY-1001", { cid: null });
  ev.check("S5-06", "Missing correlation header returns 400", 400, nocid.status, nocid.status === 400, nocid.body);
  ev.note("Allowed callers are restricted with Easy Auth defaultAuthorizationPolicy.allowedApplications (the GitHub OIDC app). A Copilot connector client must be added explicitly.");
} else {
  const u = await call("/api/v1/orders/DELAY-1001");
  ev.check("S5-07", "Dependency unavailable returns documented 503", 503, u.status, u.status === 503, u.body);
}
process.exit(ev.write() ? 1 : 0);
