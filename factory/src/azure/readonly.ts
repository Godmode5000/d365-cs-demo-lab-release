// Read-only Azure access for preflight. Only allow-listed read commands can run; the order-API contract check is a GET.
// The executor is injected, so tests can prove that nothing else is ever executed.

export interface FunctionApp { name: string; host: string; tags: Record<string, string> }
export interface AzureReader {
  functionApps(resourceGroup: string): Promise<FunctionApp[]>;
  /** GET the deterministic order and compare with the scenario's order data. */
  ordersContract(host: string, apiAppId: string, order: { orderNumber: string; status: string; revisedDate?: string }): Promise<boolean>;
}
export type Exec = (args: string[]) => Promise<string>;
export type HttpGet = (url: string, headers: Record<string, string>) => Promise<{ status: number; json: any }>;

export class AzureReadOnlyViolation extends Error {}

/** Allow-listed az command prefixes. Everything else is refused before execution. */
export const ALLOWED_AZ = [["functionapp", "list"], ["account", "get-access-token"]] as const;
export function assertAllowedAz(args: string[]): void {
  if (!ALLOWED_AZ.some(p => p.every((x, i) => args[i] === x))) throw new AzureReadOnlyViolation(`az ${args.slice(0, 2).join(" ")} is not an allowed read-only command`);
}

export function azureReader(exec: Exec, httpGet: HttpGet): AzureReader {
  const az = (args: string[]) => { assertAllowedAz(args); return exec(args); };
  return {
    async functionApps(resourceGroup) {
      const out = await az(["functionapp", "list", "-g", resourceGroup, "--query", "[].{name:name, host:defaultHostName, tags:tags}", "-o", "json"]);
      return (JSON.parse(out || "[]") as any[]).map(a => ({ name: a.name, host: a.host, tags: a.tags ?? {} }));
    },
    async ordersContract(host, apiAppId, order) {
      const token = (await az(["account", "get-access-token", "--resource", `api://${apiAppId}`, "--query", "accessToken", "-o", "tsv"])).trim();
      const r = await httpGet(`https://${host}/api/v1/orders/${encodeURIComponent(order.orderNumber)}`,
        { Authorization: `Bearer ${token}`, "x-demo-lab-correlation-id": "dl-preflight" });
      return r.status === 200 && r.json?.orderNumber === order.orderNumber && r.json?.status === order.status
        && (order.revisedDate === undefined || r.json?.revisedDate === order.revisedDate);
    },
  };
}
