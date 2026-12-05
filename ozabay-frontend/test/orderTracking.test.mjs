import assert from "node:assert/strict";
import test from "node:test";
import { getOrderItemTrackingStatus, getOrderTrackingStageIndex } from "../src/utils/orderTracking.js";

test("item fulfillment status takes precedence over order aggregate status", () => {
  assert.equal(getOrderItemTrackingStatus({ status: "Received" }, { fulfillmentStatus: "Crafting" }), "Crafting");
  assert.equal(getOrderTrackingStageIndex("Crafting"), 1);
});

test("payment and cancellation states do not show a fulfillment timeline", () => {
  for (const status of ["Awaiting payment", "Payment failed", "Cancelled"]) {
    assert.equal(getOrderItemTrackingStatus({ status }, { fulfillmentStatus: "Crafting" }), status);
    assert.equal(getOrderTrackingStageIndex(status), -1);
  }
});

test("items without individual status use order status", () => {
  assert.equal(getOrderItemTrackingStatus({ status: "Shipped" }, {}), "Shipped");
  assert.equal(getOrderTrackingStageIndex("Shipped"), 2);
});
