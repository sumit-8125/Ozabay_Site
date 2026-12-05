import { money } from "./formatCurrency.js";
import { getOrderItemTrackingStatus } from "./orderTracking.js";

export function toCustomerOrder(order) {
  return {
    id: order._id,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    items: order.items.map((item) => ({
      name: item.name,
      productId: item.productId,
      qty: item.quantity,
      priceValue: item.unitPrice,
      fulfillmentStatus: item.fulfillmentStatus,
      deliveredAt: item.deliveredAt,
      refundsEnabled: item.refundsEnabled === true,
      cashOnDelivery: item.cashOnDelivery,
      tracking: item.tracking,
      statusHistory: item.statusHistory,
      cancellationRequest: item.cancellationRequest,
      returnRequest: item.returnRequest,
    })),
    total: order.total,
    couponCode: order.couponCode,
    discountAmount: order.discountAmount,
    customer: order.customer,
    status: order.orderStatus,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    paymentDetails: order.paymentDetails,
    cancelledAt: order.cancelledAt,
  };
}

export function formatOrderSummary(order) {
  const lines = ["OzaBay order summary", `Order #${order.id}`];
  const placedAt = Date.parse(order.createdAt);
  if (Number.isFinite(placedAt)) {
    lines.push(`Placed on ${new Date(placedAt).toLocaleDateString("en-IN", { dateStyle: "long" })}`);
  }
  lines.push(`Order status: ${order.status}`);
  if (order.paymentMethod) lines.push(`Payment method: ${order.paymentMethod}`);
  if (order.paymentStatus) lines.push(`Payment status: ${order.paymentStatus}`);
  lines.push("", "Items");
  for (const item of order.items) {
    const status = getOrderItemTrackingStatus(order, item);
    lines.push(`${item.name} (${status})`, `  ${item.qty} × ${money(item.priceValue)} = ${money(item.qty * item.priceValue)}`);
  }
  lines.push("");
  if (order.discountAmount > 0) {
    const label = order.couponCode ? `Discount (${order.couponCode})` : "Discount";
    lines.push(`${label}: −${money(order.discountAmount)}`);
  }
  lines.push(`Order total: ${money(order.total)}`);
  return lines.join("\n") + "\n";
}
