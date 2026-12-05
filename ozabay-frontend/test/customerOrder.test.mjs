import assert from "node:assert/strict";
import test from "node:test";
import { formatOrderSummary, toCustomerOrder } from "../src/utils/customerOrder.js";
import { filterCustomerOrders, sortCustomerOrders } from "../src/utils/customerOrderFilters.js";

test("order totals and payment states survive conversion into a downloadable summary", () => {
  const order = toCustomerOrder({
    _id: "order-1", orderStatus: "Awaiting payment", paymentMethod: "Razorpay", paymentStatus: "pending",
    items: [{ productId: "bowl", name: "Blue bowl", quantity: 2, unitPrice: 150.5, fulfillmentStatus: "Received" }],
    discountAmount: 20, couponCode: "CRAFT20", total: 281,
  });
  const summary = formatOrderSummary(order);
  assert.match(summary, /Blue bowl \(Awaiting payment\)\n  2 × ₹150\.5 = ₹301/);
  assert.match(summary, /Discount \(CRAFT20\): −₹20\nOrder total: ₹281/);
  assert.match(summary, /Payment status: pending/);
  assert.doesNotMatch(summary, /Invalid Date|undefined/);
});

test("search accepts short order references and filters matching items", () => {
  const order = {
    id: "1234567890abcdef1234abcd", status: "Shipped",
    items: [
      { name: "Cup", fulfillmentStatus: "Shipped", tracking: { trackingNumber: "IN-123" } },
      { name: "Bowl", fulfillmentStatus: "Crafting" },
    ],
  };
  assert.deepEqual(filterCustomerOrders([order], " #1234ABCD ", "On the way"), [order]);
  assert.deepEqual(filterCustomerOrders([order], "in-123", "On the way"), [order]);
  assert.deepEqual(filterCustomerOrders([order], "Bowl", "On the way"), []);
  for (const status of ["Awaiting payment", "Payment failed", "Cancelled"]) {
    const stopped = { ...order, status };
    assert.deepEqual(filterCustomerOrders([stopped], "Cup", status), [stopped]);
    assert.deepEqual(filterCustomerOrders([stopped], "", "On the way"), []);
  }
});

test("sorting is stable, preserves the source list, and keeps unknown values last", () => {
  const recent = { createdAt: "2026-05-02", total: 0 };
  const earlier = { createdAt: "2026-05-01", total: 100 };
  const unknown = { createdAt: "unknown" };
  const orders = Object.freeze([unknown, earlier, recent]);
  assert.deepEqual(sortCustomerOrders(orders, "Newest first"), [recent, earlier, unknown]);
  assert.deepEqual(sortCustomerOrders(orders, "Oldest first"), [earlier, recent, unknown]);
  assert.deepEqual(sortCustomerOrders(orders, "Highest total"), [earlier, recent, unknown]);
  assert.deepEqual(sortCustomerOrders(orders, "Lowest total"), [recent, earlier, unknown]);
  const tied = { ...recent, id: "second" };
  assert.deepEqual(sortCustomerOrders([recent, tied], "Lowest total"), [recent, tied]);
});
