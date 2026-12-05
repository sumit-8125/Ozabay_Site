import { getOrderItemTrackingStatus } from "./orderTracking.js";
import { canRequestItemRefund } from "./refundEligibility.js";

export const customerOrderFilters = [
  "All orders", "In preparation", "On the way", "Delivered", "Cancelled",
  "Awaiting payment", "Payment failed", "Refund available", "Refund history",
];

export const customerOrderSorts = ["Newest first", "Oldest first", "Highest total", "Lowest total"];

export function sortCustomerOrders(orders, sort) {
  const byTotal = sort === "Highest total" || sort === "Lowest total";
  const direction = sort === "Oldest first" || sort === "Lowest total" ? 1 : -1;
  const value = (order) => byTotal ? order.total : Date.parse(order.createdAt);
  return [...orders].sort((first, second) => {
    const a = value(first);
    const b = value(second);
    if (!Number.isFinite(a)) return Number.isFinite(b) ? 1 : 0;
    if (!Number.isFinite(b)) return -1;
    return (a - b) * direction;
  });
}

function matchesItemFilter(order, item, filter, now) {
  const status = getOrderItemTrackingStatus(order, item);
  switch (filter) {
    case "In preparation":
      return status === "Received" || status === "Crafting";
    case "On the way":
      return status === "Shipped" || status === "Out for delivery";
    case "Refund available":
      return status === "Delivered" && canRequestItemRefund(item, now);
    case "Refund history":
      return ["requested", "approved", "rejected"].includes(item.returnRequest?.status);
    default:
      return status === filter;
  }
}

export function filterCustomerOrders(orders, query, filter, now = Date.now()) {
  const term = query.trim().toLowerCase();
  const matches = (value) => String(value ?? "").toLowerCase().includes(term);
  return orders.filter((order) => {
    const orderMatches = matches(`#${order.id}`) || matches(`#${String(order.id).slice(-8)}`);
    if (filter === "All orders" && orderMatches) return true;

    return (order.items || []).some((item) => {
      const matchesSearch = orderMatches || matches(item.name)
        || matches(item.tracking?.trackingNumber && `#${item.tracking.trackingNumber}`);
      return matchesSearch && (filter === "All orders" || matchesItemFilter(order, item, filter, now));
    });
  });
}
