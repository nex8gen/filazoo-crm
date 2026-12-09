import assert from "node:assert/strict";
import test from "node:test";
import { mobileMessageStatus } from "../lib/mobile/message-summary.ts";
import { monthKeys, orderTotals } from "../lib/mobile/sales-summary.ts";

test("account sales uses date-ordered months and keeps sales currencies separate", () => {
  assert.deepEqual(monthKeys("2026-01-05", 3), ["2025-11", "2025-12", "2026-01"]);
  assert.deepEqual(orderTotals([{ currency: "USD", total_minor: 10 }, { currency: "CNY", total_minor: 100 },
    { currency: "USD", total_minor: 25 }]), [{ currency: "CNY", value: 100 }, { currency: "USD", value: 35 }]);
});

test("a resolved conversation reopens after a new message and an unsuccessful reply never clears unread", () => {
  const updatedAt = "2026-12-09T04:00:00.000Z";
  const inbound = { direction: "inbound", status: "received" } as const;
  const messages = [inbound, { direction: "outbound", status: "failed" } as const];
  assert.deepEqual(mobileMessageStatus({ updatedAt, messages }, updatedAt), { resolved: true, unread: false });
  assert.deepEqual(mobileMessageStatus({ updatedAt, messages }, "2026-12-09T03:00:00Z"), { resolved: false, unread: true });
  assert.deepEqual(mobileMessageStatus({ updatedAt, messages: [...messages, { direction: "outbound", status: "sent" }] }),
    { resolved: false, unread: false });
});
