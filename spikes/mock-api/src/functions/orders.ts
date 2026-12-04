// Milestone 0 spike: deterministic mock order API. Authentication is enforced by App Service Authentication before
// this code runs (authLevel anonymous = no function keys as credentials).
import { app, type HttpRequest, type HttpResponseInit, type InvocationContext } from "@azure/functions";
import { CORRELATION_HEADER, lookupOrder } from "../orders-logic.js";

export async function getOrderStatus(req: HttpRequest, ctx: InvocationContext): Promise<HttpResponseInit> {
  const correlationId = req.headers.get(CORRELATION_HEADER);
  const result = lookupOrder({
    orderNumber: req.params.orderNumber, correlationId, forceUnavailable: process.env.DEMO_LAB_FORCE_UNAVAILABLE === "true",
  });
  // Structured, non-sensitive telemetry only (no tokens, no customer PII).
  ctx.log(JSON.stringify({ event: "getOrderStatus", correlationId, status: result.status,
    caller: req.headers.get("x-ms-client-principal-id") ? "authenticated" : "unknown" }));
  return { status: result.status, jsonBody: result.body, headers: result.headers };
}

app.http("getOrderStatus", { methods: ["GET"], authLevel: "anonymous", route: "v1/orders/{orderNumber}", handler: getOrderStatus });
