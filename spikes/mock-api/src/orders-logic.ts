// Pure, dependency-free order logic for the deterministic mock API. Unit-tested without Azure or credentials.

export interface Order { orderNumber: string; status: string; promisedDate: string; revisedDate: string; message: string; customerKey: string }
export interface OrderResult { status: number; body: unknown; headers: Record<string, string> }

// Scenario-owned demo data (fictional). Milestone 2 sources this from the scenario package.
export const ORDERS: Readonly<Record<string, Order>> = Object.freeze({
  "DELAY-1001": {
    orderNumber: "DELAY-1001",
    status: "delayed",
    promisedDate: "2026-11-28",
    revisedDate: "2026-12-05",
    message: "Your order DELAY-1001 is delayed because of a carrier backlog. The revised delivery date is 5 December 2026.",
    customerKey: "contact:elena-fischer",
  },
});

export const ORDER_PATTERN = /^[A-Z]{2,10}-\d{3,6}$/;
export const CORRELATION_HEADER = "x-demo-lab-correlation-id";

const json = (status: number, body: unknown, correlationId?: string): OrderResult => ({
  status, body, headers: { "content-type": "application/json", ...(correlationId ? { [CORRELATION_HEADER]: correlationId } : {}) },
});

/** Documented contract: 400 missing/invalid correlation id or order number, 503 forced outage, 404 unknown, 200 known. */
export function lookupOrder(input: { orderNumber?: string | null; correlationId?: string | null; forceUnavailable?: boolean }): OrderResult {
  const correlationId = input.correlationId ?? "";
  if (!correlationId || correlationId.length > 128) return json(400, { error: "missing-or-invalid-correlation-id" });
  if (input.forceUnavailable) return json(503, { error: "dependency-unavailable" }, correlationId);
  const orderNumber = (input.orderNumber ?? "").toUpperCase();
  if (!ORDER_PATTERN.test(orderNumber)) return json(400, { error: "invalid-order-number" }, correlationId);
  const order = ORDERS[orderNumber];
  if (!order) return json(404, { error: "order-not-found", orderNumber }, correlationId);
  return json(200, order, correlationId);
}
