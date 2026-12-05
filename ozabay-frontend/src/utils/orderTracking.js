export const ORDER_TRACKING_STAGES = [
  { status: "Received", title: "Order received", description: "Your order has been confirmed" },
  { status: "Crafting", title: "Maker crafting", description: "The artisan is handcrafting your piece" },
  { status: "Shipped", title: "Dispatched", description: "Handed over to the courier" },
  { status: "Out for delivery", title: "Out for delivery", description: "On its way to your door" },
  { status: "Delivered", title: "Delivered", description: "Delivered — enjoy your craft!" },
];

export const getOrderItemTrackingStatus = (order, item) =>
  ["Awaiting payment", "Payment failed", "Cancelled"].includes(order.status)
    ? order.status
    : item.fulfillmentStatus || order.status || "Received";

export const getOrderTrackingStageIndex = (status) =>
  ORDER_TRACKING_STAGES.findIndex((stage) => stage.status === status);
