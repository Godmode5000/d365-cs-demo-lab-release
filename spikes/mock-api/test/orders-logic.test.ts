// Contract tests for the mock order API logic. No Azure, no credentials, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lookupOrder, CORRELATION_HEADER } from "../src/orders-logic.js";

const cid = "test-correlation";

test("DELAY-1001 returns the deterministic delayed order and echoes the correlation id", () => {
  const r = lookupOrder({ orderNumber: "DELAY-1001", correlationId: cid });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, {
    orderNumber: "DELAY-1001", status: "delayed", promisedDate: "2026-11-28", revisedDate: "2026-12-05",
    message: "Your order DELAY-1001 is delayed because of a carrier backlog. The revised delivery date is 5 December 2026.",
    customerKey: "contact:elena-fischer",
  });
  assert.equal(r.headers[CORRELATION_HEADER], cid);
});

test("responses are deterministic across calls", () => {
  assert.deepEqual(lookupOrder({ orderNumber: "DELAY-1001", correlationId: cid }), lookupOrder({ orderNumber: "DELAY-1001", correlationId: cid }));
});

test("order numbers are case-insensitive", () => {
  assert.equal(lookupOrder({ orderNumber: "delay-1001", correlationId: cid }).status, 200);
});

test("unknown order returns 404", () => {
  const r = lookupOrder({ orderNumber: "NONE-9999", correlationId: cid });
  assert.equal(r.status, 404);
  assert.deepEqual(r.body, { error: "order-not-found", orderNumber: "NONE-9999" });
});

test("invalid order number returns 400", () => {
  for (const n of ["not_valid!", "", "A-1", "TOOLONGPREFIX-1001", "DELAY-1234567"]) {
    assert.equal(lookupOrder({ orderNumber: n, correlationId: cid }).status, 400, n);
  }
});

test("missing or oversized correlation id returns 400 without echo", () => {
  for (const c of [undefined, null, "", "x".repeat(129)]) {
    const r = lookupOrder({ orderNumber: "DELAY-1001", correlationId: c });
    assert.equal(r.status, 400);
    assert.equal(r.headers[CORRELATION_HEADER], undefined);
  }
});

test("forced outage returns documented 503 before order lookup", () => {
  const r = lookupOrder({ orderNumber: "DELAY-1001", correlationId: cid, forceUnavailable: true });
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { error: "dependency-unavailable" });
});
