import crypto from "node:crypto";
import Joi from "joi";
import mongoose from "mongoose";
import {
  razorpayInstance,
  razorpayKeyId,
  razorpayKeySecret,
  razorpayWebhookSecret,
} from "./payment.controller.js";
import Order from "../models/order.model.js";
import User from "../models/user.model.js";
import VendorProduct from "../models/vendor-product.model.js";
import Coupon from "../models/coupon.model.js";
import { incrementCouponUsage } from "./coupon.controller.js";
import sendEmail from "../services/email.service.js";

const checkoutSchema = Joi.object({
  checkoutAttemptId: Joi.string().guid({ version: "uuidv4" }),
  items: Joi.array()
    .items(
      Joi.object({
        productId: Joi.string()
          .pattern(/^vendor-[a-fA-F0-9]{24}$/)
          .required(),
        quantity: Joi.number().integer().min(1).max(50).required(),
      }).required(),
    )
    .unique("productId")
    .min(1)
    .max(50)
    .required(),
  customer: Joi.object({
    name: Joi.string().trim().min(2).max(100).required(),
    email: Joi.string().trim().email().max(254).required(),
    phone: Joi.string().trim().pattern(/^[+\d][\d\s()-]{6,19}$/).required(),
    address: Joi.string().trim().min(5).max(300).required(),
    city: Joi.string().trim().min(2).max(100).required(),
    pincode: Joi.string().trim().pattern(/^\d{6}$/).required(),
  }).required(),
  paymentMethod: Joi.string()
    .valid("Cash on delivery", "Razorpay")
    .required(),
  couponCode: Joi.string().trim().max(50).allow("").optional(),
});

const verifyPaymentSchema = Joi.object({
  orderId: Joi.string().pattern(/^[a-fA-F0-9]{24}$/).required(),
  razorpay_order_id: Joi.string().required(),
  razorpay_payment_id: Joi.string().required(),
  razorpay_signature: Joi.string().pattern(/^[a-fA-F0-9]{64}$/).required(),
});

const FULFILLMENT_STATUSES = [
  "Received",
  "Crafting",
  "Shipped",
  "Out for delivery",
  "Delivered",
];

const vendorFulfillmentSchema = Joi.object({
  status: Joi.string().valid(...FULFILLMENT_STATUSES).required(),
  carrier: Joi.string().trim().max(80).allow(""),
  trackingNumber: Joi.string().trim().max(80).allow(""),
  trackingUrl: Joi.string().trim().max(500).uri({ scheme: ["http", "https"] }).allow(""),
});

const returnRequestSchema = Joi.object({
  reason: Joi.string().trim().max(500).allow("").default(""),
});

const vendorReturnDecisionSchema = Joi.object({
  status: Joi.string().valid("approved", "rejected").required(),
});

const RETURN_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const CUSTOMER_EMAIL_FULFILLMENT_STATUSES = FULFILLMENT_STATUSES;

const getEarlierFulfillmentStatuses = (status) => {
  const statusIndex = FULFILLMENT_STATUSES.indexOf(status);
  return statusIndex > 0 ? FULFILLMENT_STATUSES.slice(0, statusIndex) : [];
};

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);

const formatOrderEmailDate = (date) =>
  new Intl.DateTimeFormat("en-IN", {
    dateStyle: "long",
    timeZone: "Asia/Kolkata",
  }).format(new Date(date));

const hasPaidForOrderItem = (order, item) =>
  order.paymentStatus === "paid"
  || (
    order.paymentMethod === "Cash on delivery"
    && item?.cashOnDelivery?.status === "paid"
  );

const setManualRefundPending = (order, action, item) => {
  const itemName = item?.name || "order item";
  const itemTotal = Number(item?.lineTotal || 0).toFixed(2);
  const note = `Manual refund follow-up required for ${action} ${itemName} (INR ${itemTotal}).`;
  if (!order.paymentDetails) order.paymentDetails = {};
  const notes = String(order.paymentDetails?.refundNote || "")
    .split("\n")
    .filter(Boolean);
  if (!notes.includes(note)) notes.push(note);
  order.paymentDetails.refundStatus = "pending";
  order.paymentDetails.refundNote = notes.join("\n");
  return order.paymentDetails.refundNote;
};

const sendOrderNotification = async (
  order,
  { subject, heading, message, items, details = [], throwOnError = false },
) => {
  try {
    const paymentSummary =
      order.paymentStatus === "paid" && order.paymentMethod === "Razorpay"
        ? `Payment received: INR ${Number(order.paymentDetails?.amount ?? order.total).toFixed(2)} via ${order.paymentDetails?.method || "Razorpay"}. Transaction: ${order.razorpayPaymentId || order.paymentDetails?.transactionId || "confirmed"}.`
        : "";
    const itemLines = items.map((item) =>
      `${item.name} × ${item.quantity}${item.fulfillmentStatus ? ` — ${item.fulfillmentStatus}` : ""}${item.deliveredAt ? ` — Delivered ${formatOrderEmailDate(item.deliveredAt)}` : ""}`,
    );
    const text = [
      `Hi ${order.customer.name},`,
      "",
      message,
      "",
      ...details,
      ...(details.length ? [""] : []),
      paymentSummary,
      ...(paymentSummary ? [""] : []),
      `Order: #${String(order._id).slice(-8).toUpperCase()}`,
      `Order date: ${formatOrderEmailDate(order.createdAt)}`,
      ...itemLines,
      "",
      `Delivery address: ${[order.customer.address, order.customer.city, order.customer.pincode].filter(Boolean).join(", ")}`,
      "",
      "OzaBay",
    ].join("\n");
    const itemHtml = items.map((item) => {
      const deliveryDate = item.deliveredAt
        ? `<br><small>Delivered ${escapeHtml(formatOrderEmailDate(item.deliveredAt))}</small>`
        : "";
      const status = item.fulfillmentStatus
        ? ` — ${escapeHtml(item.fulfillmentStatus)}`
        : "";
      return `<li><strong>${escapeHtml(item.name)}</strong> × ${escapeHtml(item.quantity)}${status}${deliveryDate}</li>`;
    }).join("");
    const html = `
      <div style="font-family:Arial,sans-serif;color:#26364d;line-height:1.6">
        <h2>${escapeHtml(heading)}</h2>
        <p>Hi ${escapeHtml(order.customer.name)},</p>
        <p>${escapeHtml(message)}</p>
        ${details.map((detail) => `<p>${escapeHtml(detail)}</p>`).join("")}
        ${paymentSummary ? `<p><strong>${escapeHtml(paymentSummary)}</strong></p>` : ""}
        <p><strong>Order:</strong> #${escapeHtml(String(order._id).slice(-8).toUpperCase())}<br>
        <strong>Order date:</strong> ${escapeHtml(formatOrderEmailDate(order.createdAt))}</p>
        <ul>${itemHtml}</ul>
        <p><strong>Delivery address:</strong> ${escapeHtml(
          [order.customer.address, order.customer.city, order.customer.pincode]
            .filter(Boolean)
            .join(", "),
        )}</p>
        <p>OzaBay</p>
      </div>`;
    await sendEmail(order.customer.email, subject, text, html);
  } catch (error) {
    const mailError = error?.cause || error;
    console.error("Order email notification could not be delivered:", {
      orderId: String(order?._id || "unknown"),
      recipient: order?.customer?.email || "unknown",
      subject,
      statusCode: mailError?.statusCode,
      code: mailError?.code,
      message: mailError?.message || String(mailError),
    });
    if (throwOnError) throw error;
  }
};

const sendOrderPlacedEmail = (order) =>
  sendOrderNotification(order, {
    subject: `OzaBay order confirmed — #${String(order._id).slice(-8).toUpperCase()}`,
    heading: "Your order is confirmed",
    message: "Thanks for shopping with OzaBay. Your order has been placed. We’ll email you as the vendor updates each product’s progress; the delivery date will be included once it is marked delivered.",
    items: order.items,
  });

const sendPaymentFailedEmail = (order, payment) => {
  const orderNumber = `#${String(order._id).slice(-8).toUpperCase()}`;
  const amount = Number.isFinite(payment.amount)
    ? (payment.amount / 100).toFixed(2)
    : Number(order.total).toFixed(2);
  const paymentMethod = payment.method || "Online payment";
  const reason = payment.error_description || "The payment was declined by the payment provider.";
  const wasOrderAlreadyPaid = order.paymentStatus === "paid";
  const message = wasOrderAlreadyPaid
    ? "One payment attempt failed, but this order is already confirmed from another payment. No action is needed for this failed attempt unless your bank account was debited."
    : "This payment attempt failed and the order has not been confirmed. If your bank account was debited, contact your bank or Razorpay about the reversal before trying another payment.";
  return sendOrderNotification(order, {
    subject: `OzaBay payment attempt failed — ${orderNumber}`,
    heading: "Payment attempt failed",
    message,
    items: [],
    details: [
      `Amount: INR ${amount}`,
      `Payment method: ${paymentMethod}`,
      `Payment ID: ${payment.id}`,
      `Reason: ${reason}`,
    ],
    throwOnError: true,
  });
};

const sendFulfillmentStatusEmail = (order, items, status) => {
  if (!CUSTOMER_EMAIL_FULFILLMENT_STATUSES.includes(status)) {
    return Promise.resolve();
  }
  return sendOrderNotification(order, {
    subject: `OzaBay order update: ${status} — #${String(order._id).slice(-8).toUpperCase()}`,
    heading: `Your order is ${status.toLowerCase()}`,
    message: status === "Delivered"
      ? "Your product has been marked delivered by the vendor. The delivery date is shown below."
      : `The vendor updated your product status to ${status}.`,
    items,
  });
};

const sendOrderRequestEmail = (
  order,
  item,
  type,
  status,
  { refundPending = false } = {},
) => {
  const isReturn = type === "return";
  const label = isReturn ? "Return" : "Cancellation";
  const action = status === "requested"
    ? "received"
    : status === "approved"
      ? "approved"
      : "declined";
  const message = status === "requested"
    ? `We received your ${label.toLowerCase()} request. The vendor will review it, and we’ll email you with their decision.`
    : status === "approved"
      ? `The vendor approved your ${label.toLowerCase()} request.`
      : `The vendor declined your ${label.toLowerCase()} request. Contact OzaBay support if you need help.`;
  const request = item[isReturn ? "returnRequest" : "cancellationRequest"];
  const details = request?.reason ? [`Reason: ${request.reason}`] : [];
  if (refundPending) {
    details.push(
      "Refund status: pending. A manual refund has been flagged for follow-up; the funds have not yet been confirmed as returned.",
    );
  }

  return sendOrderNotification(order, {
    subject: `OzaBay ${label.toLowerCase()} request ${action} — #${String(order._id).slice(-8).toUpperCase()}`,
    heading: `${label} request ${action}`,
    message,
    items: [item],
    details,
  });
};

const updateCustomerDeliveryDetails = async (customerId, details) => {
  const result = await User.updateOne(
    { _id: customerId, accountType: "user" },
    {
      $set: {
        "deliveryLocation.fullName": details.name,
        "deliveryLocation.mobile": details.phone,
        "deliveryLocation.address": details.address,
        "deliveryLocation.city": details.city,
        "deliveryLocation.pincode": details.pincode,
      },
    },
  );
  if (result.matchedCount !== 1) {
    throw new Error("Customer account could not be updated.");
  }
};

const buildOrderItems = async (requestedItems) => {
  const quantities = new Map(
    requestedItems.map(({ productId, quantity }) => [
      productId.slice("vendor-".length),
      quantity,
    ]),
  );
  const productIds = [...quantities.keys()].map(
    (id) => new mongoose.Types.ObjectId(id),
  );
  const products = await VendorProduct.find({ _id: { $in: productIds } })
    .select("name price discountPercent images vendorId refundsEnabled")
    .lean();

  if (products.length !== quantities.size) {
    return null;
  }

  const items = products.map((product) => {
    const quantity = quantities.get(String(product._id));
    const unitPricePaise = Math.round(
      product.price * (1 - (product.discountPercent || 0) / 100) * 100,
    );
    return {
      productId: product._id,
      vendorId: product.vendorId,
      refundsEnabled: product.refundsEnabled === true,
      name: product.name,
      image: product.images[0] || "",
      quantity,
      unitPrice: unitPricePaise / 100,
      lineTotal: (unitPricePaise * quantity) / 100,
      fulfillmentStatus: "Received",
    };
  });

  return {
    items,
    total: items.reduce((sum, item) => sum + item.lineTotal, 0),
  };
};

const checkoutFingerprint = ({ items, customer, paymentMethod, couponCode = "" }) => {
  const lines = items.map(({ productId, quantity }) => [productId, quantity])
    .sort(([first], [second]) => first.localeCompare(second));
  const details = ["name", "email", "phone", "address", "city", "pincode"].map((key) => customer[key]);
  const base = [lines, details, paymentMethod];
  if (couponCode) base.push(couponCode.trim().toUpperCase());
  return crypto.createHash("sha256").update(JSON.stringify(base)).digest("hex");
};

const respondToCheckout = async (res, order, fingerprint, created = false) => {
  if (order.checkoutFingerprint !== fingerprint) {
    return res.status(409).json({ message: "This checkout ID already belongs to a different order." });
  }
  if (order.orderStatus === "Cancelled") {
    return res.status(409).json({ code: "checkout_cancelled", message: "This order was cancelled. Review your bag before placing a new order." });
  }
  if (order.paymentMethod !== "Razorpay" || order.paymentStatus === "paid") {
    return res.status(created ? 201 : 200).json({ order });
  }

  if (!order.razorpayOrderId) {
    const claimUntil = new Date(Date.now() + 60_000);
    const claim = await Order.findOneAndUpdate({
      _id: order._id,
      razorpayOrderId: "",
      orderStatus: "Awaiting payment",
      $or: [{ gatewayClaimUntil: null }, { gatewayClaimUntil: { $lte: new Date() } }],
    }, { $set: { gatewayClaimUntil: claimUntil } });
    if (!claim) {
      return res.status(409).json({ message: "Payment setup is already in progress. Retry this checkout in a moment." });
    }
    const receipt = `oz_${order._id}`;
    const amount = Math.round(order.total * 100);
    // If the provider accepted the previous request before a timeout, reuse its order.
    try {
      const previous = claim.gatewayClaimUntil
        ? await razorpayInstance.orders.all({ receipt })
        : null;
      const gateway = previous?.items.find((item) => item.receipt === receipt)
        || await razorpayInstance.orders.create({
          amount, currency: "INR", receipt,
          notes: { orderId: String(order._id), customerId: String(order.customerId) },
        });
      if (Number(gateway.amount) !== amount || gateway.currency !== "INR") throw new Error("Unexpected gateway amount");
      order = await Order.findOneAndUpdate(
        { _id: claim._id, gatewayClaimUntil: claimUntil, orderStatus: "Awaiting payment" },
        { $set: { razorpayOrderId: gateway.id }, $unset: { gatewayClaimUntil: 1 } },
        { returnDocument: "after" },
      );
      if (!order) return res.status(409).json({ message: "Order changed during payment setup. Check your orders." });
    } catch (error) {
      console.error("Unable to initialize Razorpay order:", { orderId: String(claim._id), status: error.statusCode });
      return res.status(503).json({ message: "Payment setup is temporarily unavailable. Retry the same checkout in one minute." });
    }
  }

  return res.status(created ? 201 : 200).json({
    order,
    razorpay: {
      keyId: razorpayKeyId, orderId: order.razorpayOrderId,
      amount: Math.round(order.total * 100), currency: "INR",
    },
  });
};

const createOrder = async (req, res, next) => {
  try {
    const { error, value } = checkoutSchema.validate(req.body, {
      abortEarly: true,
      convert: true,
    });
    if (error) {
      return res.status(400).json({ message: error.details[0].message });
    }
    if (value.paymentMethod === "Razorpay" && !razorpayInstance) {
      return res.status(503).json({ message: "Online payment is not configured." });
    }

    const fingerprint = checkoutFingerprint(value);
    const attempt = { customerId: req.authUserId, checkoutAttemptId: value.checkoutAttemptId || crypto.randomUUID() };
    const existing = await Order.findOne(attempt);
    if (existing) return await respondToCheckout(res, existing, fingerprint);

    const customer = await User.findOne({
      _id: req.authUserId,
      accountType: "user",
    }).select("_id");
    if (!customer) {
      return res.status(404).json({ message: "Customer account was not found." });
    }

    const checkout = await buildOrderItems(value.items);
    if (!checkout) {
      return res.status(400).json({
        message: "A product in your cart is no longer available.",
      });
    }

    let appliedCouponCode = "";
    let discountAmount = 0;
    let finalTotal = checkout.total;

    if (value.couponCode && value.couponCode.trim()) {
      const normalizedCode = value.couponCode.trim().toUpperCase();
      const coupon = await Coupon.findOne({ code: normalizedCode, isActive: true });
      if (!coupon) {
        return res.status(400).json({ message: "This coupon code is invalid or expired." });
      }
      if (coupon.expiresAt && coupon.expiresAt < new Date()) {
        return res.status(400).json({ message: "This coupon has expired." });
      }
      if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) {
        return res.status(400).json({ message: "This coupon has reached its usage limit." });
      }
      if (checkout.total < coupon.minOrderAmount) {
        return res.status(400).json({
          message: `This coupon requires a minimum order of ₹${coupon.minOrderAmount.toLocaleString("en-IN")}.`,
        });
      }
      discountAmount = coupon.discountType === "percent"
        ? Math.round((checkout.total * coupon.discountValue) / 100)
        : Math.min(coupon.discountValue, checkout.total);
      finalTotal = Math.max(0, checkout.total - discountAmount);
      appliedCouponCode = coupon.code;
    }

    await updateCustomerDeliveryDetails(req.authUserId, value.customer);
    const order = new Order({
      ...attempt,
      checkoutFingerprint: fingerprint,
      customer: value.customer,
      items: checkout.items,
      total: finalTotal,
      couponCode: appliedCouponCode,
      discountAmount,
      paymentMethod: value.paymentMethod,
      paymentStatus:
        value.paymentMethod === "Razorpay" ? "pending" : "unpaid",
      paymentDetails: {
        provider: value.paymentMethod,
        method: value.paymentMethod === "Cash on delivery"
          ? "Cash on delivery"
          : "",
        amount: finalTotal,
        currency: "INR",
        status: value.paymentMethod === "Razorpay" ? "pending" : "unpaid",
      },
      orderStatus:
        value.paymentMethod === "Razorpay" ? "Awaiting payment" : "Received",
    });

    try {
      await order.save();
    } catch (error) {
      if (error.code !== 11000) throw error;
      const winner = await Order.findOne(attempt);
      if (!winner) throw error;
      return await respondToCheckout(res, winner, fingerprint);
    }
    if (appliedCouponCode) {
      await incrementCouponUsage(appliedCouponCode);
    }
    if (order.paymentMethod === "Cash on delivery") await sendOrderPlacedEmail(order.toObject());
    return await respondToCheckout(res, order, fingerprint, true);
  } catch (error) {
    return next(error);
  }
};

const confirmCapturedPayment = async (order, payment) => {
  if (
    payment.order_id !== order.razorpayOrderId ||
    payment.amount !== Math.round(order.total * 100) ||
    payment.currency !== "INR" ||
    payment.status !== "captured"
  ) {
    return {
      error: "The payment has not been captured for this order.",
      status: 400,
    };
  }

  if (order.paymentStatus === "paid") {
    return order.razorpayPaymentId === payment.id
      ? { order }
      : { error: "This order has already been paid.", status: 409 };
  }

  const paidDetails = {
    provider: "Razorpay", transactionId: payment.id, method: payment.method || "Razorpay",
    amount: payment.amount / 100, currency: payment.currency, status: "paid",
    paidAt: Number.isFinite(payment.created_at) ? new Date(payment.created_at * 1000) : new Date(),
  };
  const unpaid = { _id: order._id, paymentStatus: { $ne: "paid" } };
  const paidFields = { paymentStatus: "paid", razorpayPaymentId: payment.id };
  const options = { returnDocument: "after", runValidators: true };
  const updatedOrder = await Order.findOneAndUpdate(
    { ...unpaid, orderStatus: { $ne: "Cancelled" } },
    { $set: { ...paidFields, paymentDetails: paidDetails, orderStatus: "Received" } },
    options,
  );
  if (!updatedOrder) {
    const cancelled = await Order.findOneAndUpdate(
      { ...unpaid, orderStatus: "Cancelled" },
      { $set: {
        ...paidFields,
        paymentDetails: { ...paidDetails, refundStatus: "pending", refundNote: "Payment captured after cancellation. Manual refund required." },
      } },
      options,
    );
    const latest = cancelled || await Order.findById(order._id);
    if (latest?.paymentStatus === "paid" && latest.razorpayPaymentId === payment.id) {
      return { order: latest };
    }
    return { error: "Unable to reconcile this captured payment with the order.", status: 409 };
  }

  await sendOrderPlacedEmail(updatedOrder.toObject());
  return { order: updatedOrder };
};

const verifyPayment = async (req, res, next) => {
  try {
    if (!razorpayInstance || !razorpayKeySecret) {
      return res.status(503).json({ message: "Online payment is not configured." });
    }

    const { error, value } = verifyPaymentSchema.validate(req.body, {
      abortEarly: true,
    });
    if (error) {
      return res.status(400).json({ message: error.details[0].message });
    }

    const order = await Order.findOne({
      _id: value.orderId,
      customerId: req.authUserId,
      paymentMethod: "Razorpay",
      razorpayOrderId: value.razorpay_order_id,
    });
    if (!order) {
      return res.status(404).json({ message: "Payment order was not found." });
    }
    if (order.paymentStatus === "paid") {
      if (order.orderStatus === "Cancelled") return res.status(409).json({ code: "checkout_cancelled", message: "Order cancelled. Check your orders for refund details." });
      if (order.razorpayPaymentId !== value.razorpay_payment_id) {
        return res.status(409).json({ message: "This order has already been paid." });
      }
      return res.status(200).json({ order });
    }

    const expectedSignature = crypto
      .createHmac("sha256", razorpayKeySecret)
      .update(`${value.razorpay_order_id}|${value.razorpay_payment_id}`)
      .digest();
    const receivedSignature = Buffer.from(value.razorpay_signature, "hex");
    if (
      receivedSignature.length !== expectedSignature.length ||
      !crypto.timingSafeEqual(receivedSignature, expectedSignature)
    ) {
      return res.status(400).json({ message: "Payment verification failed." });
    }

    let payment = await razorpayInstance.payments.fetch(
      value.razorpay_payment_id,
    );
    if (payment.status === "failed") {
      return res.status(402).json({
        message:
          "Razorpay reports that this payment attempt failed, so the order was not confirmed. If your bank account was debited, check for the reversal before retrying.",
      });
    }
    if (order.orderStatus === "Cancelled" && payment.status !== "captured") {
      return res.status(409).json({ code: "checkout_cancelled", message: "This order was cancelled." });
    }
    if (payment.status === "authorized") {
      payment = await razorpayInstance.payments.capture(
        payment.id,
        payment.amount,
        payment.currency,
      );
    }

    const confirmation = await confirmCapturedPayment(order, payment);
    if (confirmation.error) {
      return res.status(confirmation.status).json({
        message: confirmation.error,
      });
      return res.status(503).json({ message: "Captured payment needs reconciliation." });
    }
    if (confirmation.order.orderStatus === "Cancelled") return res.status(409).json({ code: "checkout_cancelled", message: "Order cancelled. Check your orders for refund details." });
    return res.status(200).json({ order: confirmation.order });
  } catch (error) {
    return next(error);
  }
};

const handleRazorpayWebhook = async (req, res) => {
  if (!razorpayWebhookSecret) {
    console.error("Razorpay webhook received without RAZORPAY_WEBHOOK_SECRET.");
    return res.status(503).json({ message: "Payment webhook is not configured." });
  }
  if (!Buffer.isBuffer(req.body)) {
    return res.status(400).json({ message: "Invalid webhook body." });
  }

  const signature = req.get("x-razorpay-signature") || "";
  const expectedSignature = crypto
    .createHmac("sha256", razorpayWebhookSecret)
    .update(req.body)
    .digest();
  const receivedSignature = Buffer.from(signature, "hex");
  if (
    receivedSignature.length !== expectedSignature.length ||
    !crypto.timingSafeEqual(receivedSignature, expectedSignature)
  ) {
    return res.status(400).json({ message: "Invalid webhook signature." });
  }

  let event;
  try {
    event = JSON.parse(req.body.toString("utf8"));
  } catch (error) {
    console.error("Razorpay sent an invalid webhook payload:", error);
    return res.status(400).json({ message: "Invalid webhook payload." });
  }

  if (!["payment.captured", "order.paid", "payment.failed"].includes(event.event)) {
    return res.status(200).json({ received: true });
  }

  const payment = event.payload?.payment?.entity;
  if (!payment?.id || !payment.order_id) {
    console.error("Razorpay payment webhook is missing its payment details.");
    return res.status(400).json({ message: "Payment details are missing." });
  }

  try {
    const order = await Order.findOne({
      razorpayOrderId: payment.order_id,
      paymentMethod: "Razorpay",
    });
    if (!order) {
      console.error("Razorpay captured payment has no matching OzaBay order:", {
        paymentId: payment.id,
        razorpayOrderId: payment.order_id,
      });
      return res.status(200).json({ received: true });
    }

    if (event.event === "payment.failed") {
      if (
        payment.status !== "failed" ||
        payment.amount !== Math.round(order.total * 100) ||
        payment.currency !== "INR"
      ) {
        console.error("Razorpay failed payment does not match its OzaBay order:", {
          orderId: String(order._id),
          paymentId: payment.id,
        });
        return res.status(200).json({ received: true });
      }

      if (order.razorpayFailureEmailPaymentIds?.includes(payment.id)) {
        return res.status(200).json({ received: true });
      }

      await sendPaymentFailedEmail(order, payment);
      await Order.updateOne(
        { _id: order._id },
        { $addToSet: { razorpayFailureEmailPaymentIds: payment.id } },
      );
      return res.status(200).json({ received: true });
    }

    const confirmation = await confirmCapturedPayment(order, payment);
    if (confirmation.error) {
      console.error("Razorpay captured payment could not confirm its order:", {
        orderId: String(order._id),
        paymentId: payment.id,
        message: confirmation.error,
      });
      return res.status(503).json({ message: "Captured payment needs reconciliation." });
    }
    return res.status(200).json({ received: true });
  } catch (error) {
    console.error("Unable to process Razorpay payment webhook:", error);
    return res.status(500).json({ message: "Unable to process payment webhook." });
  }
};

const cancelCustomerOrder = async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.orderId)) {
      return res.status(400).json({ message: "Invalid order identifier." });
    }

    const currentOrder = await Order.findOne({
      _id: req.params.orderId,
      customerId: req.authUserId,
    });
    if (!currentOrder) {
      return res.status(404).json({ message: "Order not found." });
    }

    if (currentOrder.orderStatus === "Delivered") {
      return res.status(409).json({
        message: "This order has already been delivered and cannot be cancelled.",
      });
    }
    if (currentOrder.orderStatus === "Cancelled") {
      return res.status(200).json({
        message: "This order has already been cancelled.",
        order: await Order.findById(currentOrder._id).lean(),
      });
    }
    if (currentOrder.items.some((item) => item.fulfillmentStatus === "Delivered")) {
      return res.status(409).json({
        message: "An item has already been delivered. Request a return for that product instead.",
      });
    }
    if (
      currentOrder.orderStatus === "Out for delivery"
      || currentOrder.items.some((item) => item.fulfillmentStatus === "Out for delivery")
    ) {
      return res.status(409).json({
        message: "An item is out for delivery. Request cancellation for that product instead.",
      });
    }

    const now = new Date();
    let paid = currentOrder.paymentStatus === "paid";
    let capturedPayment;
    if (
      !paid
      && currentOrder.paymentStatus === "pending"
      && currentOrder.paymentMethod === "Razorpay"
      && currentOrder.razorpayOrderId
    ) {
      if (!razorpayInstance) {
        return res.status(503).json({
          message: "Unable to confirm payment status. Please try cancelling again shortly.",
        });
      }
      try {
        const gatewayPayments = await razorpayInstance.orders.fetchPayments(
          currentOrder.razorpayOrderId,
        );
        capturedPayment = gatewayPayments.items?.find(
          (payment) =>
            payment.order_id === currentOrder.razorpayOrderId
            && payment.status === "captured",
        );
        paid = Boolean(capturedPayment);
      } catch (gatewayError) {
        console.error("Unable to confirm payment before cancellation:", gatewayError);
        return res.status(503).json({
          message: "Unable to confirm payment status. Please try cancelling again shortly.",
        });
      }
    }

    const cashPaidItems = currentOrder.paymentMethod === "Cash on delivery"
      ? currentOrder.items.filter((item) => item.cashOnDelivery?.status === "paid")
      : [];
    const refundPending = paid || cashPaidItems.length > 0;
    const update = {
      $set: {
        orderStatus: "Cancelled",
        cancelledAt: now,
        cancellationRequestedBy: "customer",
        "items.$[item].fulfillmentStatus": "Cancelled",
      },
    };
    if (refundPending) {
      update.$set["paymentDetails.refundStatus"] = "pending";
      update.$set["paymentDetails.refundNote"] = cashPaidItems.length
        ? cashPaidItems
          .map((item) => `Manual refund follow-up required after cancellation for ${item.name} (INR ${Number(item.lineTotal || 0).toFixed(2)}).`)
          .join("\n")
        : "Manual refund follow-up required after customer cancellation.";
      if (capturedPayment) {
        update.$set.paymentStatus = "paid";
        update.$set.razorpayPaymentId = capturedPayment.id;
        update.$set["paymentDetails.provider"] = "Razorpay";
        update.$set["paymentDetails.transactionId"] = capturedPayment.id;
        update.$set["paymentDetails.method"] = capturedPayment.method || "Razorpay";
        update.$set["paymentDetails.amount"] = capturedPayment.amount / 100;
        update.$set["paymentDetails.currency"] = capturedPayment.currency;
        update.$set["paymentDetails.status"] = "paid";
        update.$set["paymentDetails.paidAt"] = Number.isFinite(capturedPayment.created_at)
          ? new Date(capturedPayment.created_at * 1000)
          : now;
      }
    } else if (currentOrder.paymentStatus === "pending") {
      update.$set.paymentStatus = "cancelled";
      update.$set["paymentDetails.status"] = "cancelled";
    }

    const order = await Order.findOneAndUpdate(
      {
        _id: currentOrder._id,
        customerId: req.authUserId,
        paymentStatus: currentOrder.paymentStatus,
        orderStatus: { $nin: ["Delivered", "Cancelled"] },
        items: { $not: { $elemMatch: { fulfillmentStatus: "Delivered" } } },
      },
      update,
      {
        arrayFilters: [{ "item.fulfillmentStatus": { $ne: "Delivered" } }],
        returnDocument: "after",
        runValidators: true,
      },
    );

    if (!order) {
      return res.status(409).json({
        message: "This order has already been delivered or its status changed. Refresh your order history.",
      });
    }

    const orderNumber = `#${String(order._id).slice(-8).toUpperCase()}`;
    await sendOrderNotification(order.toObject(), {
      subject: `OzaBay order cancelled — ${orderNumber}`,
      heading: "Your order has been cancelled",
      message: refundPending
        ? "Your order was cancelled. A manual refund has been flagged for follow-up; the funds have not yet been confirmed as returned."
        : "Your order was cancelled successfully.",
      items: order.items,
      details: refundPending ? ["Refund status: pending."] : [],
    });

    return res.status(200).json({
      message: refundPending
        ? "Order cancelled. A refund has been flagged for admin follow-up."
        : "Order cancelled successfully.",
      order: formatCustomerOrder(order.toObject()),
    });
  } catch (error) {
    return next(error);
  }
};

const requestCustomerReturn = async (req, res, next) => {
  try {
    if (
      !mongoose.Types.ObjectId.isValid(req.params.orderId)
      || !mongoose.Types.ObjectId.isValid(req.params.productId)
    ) {
      return res.status(400).json({ message: "Invalid order or product identifier." });
    }

    const { error, value } = returnRequestSchema.validate(req.body, {
      abortEarly: true,
      convert: true,
    });
    if (error) {
      return res.status(400).json({ message: error.details[0].message });
    }

    const requestedAt = new Date();
    const windowStart = new Date(requestedAt.getTime() - RETURN_WINDOW_MS);
    const order = await Order.findOneAndUpdate(
      {
        _id: req.params.orderId,
        customerId: req.authUserId,
        items: {
          $elemMatch: {
            productId: new mongoose.Types.ObjectId(req.params.productId),
            fulfillmentStatus: "Delivered",
            deliveredAt: { $gt: windowStart, $lte: requestedAt },
            refundsEnabled: true,
            "returnRequest.status": { $in: ["none", "rejected", null] },
            "returnRequest.adminReviewRequestedAt": null,
          },
        },
      },
      {
        $set: {
          "items.$[item].returnRequest.status": "requested",
          "items.$[item].returnRequest.reason": value.reason,
          "items.$[item].returnRequest.requestedAt": requestedAt,
          "items.$[item].returnRequest.reviewedAt": null,
          "items.$[item].returnRequest.reviewedBy": null,
          "items.$[item].returnRequest.adminReviewRequestedAt": null,
          "items.$[item].returnRequest.adminReviewReviewedAt": null,
        },
      },
      {
        arrayFilters: [
          {
            "item.productId": new mongoose.Types.ObjectId(req.params.productId),
            "item.fulfillmentStatus": "Delivered",
            "item.deliveredAt": { $gt: windowStart, $lte: requestedAt },
            "item.refundsEnabled": true,
            "item.returnRequest.status": { $in: ["none", "rejected", null] },
            "item.returnRequest.adminReviewRequestedAt": null,
          },
        ],
        returnDocument: "after",
        runValidators: true,
      },
    );

    if (!order) {
      const currentOrder = await Order.findOne({
        _id: req.params.orderId,
        customerId: req.authUserId,
      }).select("items");
      if (!currentOrder) {
        return res.status(404).json({ message: "Order not found." });
      }
      const item = currentOrder.items.find(
        (entry) => String(entry.productId) === req.params.productId,
      );
      if (!item) {
        return res.status(404).json({ message: "Product was not found in this order." });
      }
      if (!item.refundsEnabled) {
        return res.status(409).json({ message: "This item was purchased without seven-day refunds." });
      }
      if (item.fulfillmentStatus !== "Delivered" || !item.deliveredAt || item.deliveredAt > requestedAt) {
        return res.status(409).json({
          message: "Refund requests are available after the vendor marks this product delivered.",
        });
      }
      if (item.deliveredAt <= windowStart) {
        return res.status(409).json({ message: "The 7-day refund window has ended." });
      }
      if (item.returnRequest?.adminReviewRequestedAt) {
        return res.status(409).json({ message: "This refund request is awaiting admin review." });
      }
      return res.status(409).json({
        message: "A refund request has already been submitted or reviewed for this product.",
      });
    }

    const item = order.items.find(
      (entry) => String(entry.productId) === req.params.productId,
    );
    await sendOrderRequestEmail(order.toObject(), item, "return", "requested");

    return res.status(200).json({
      message: "Refund request sent to the vendor for review.",
      order: formatCustomerOrder(order.toObject()),
    });
  } catch (error) {
    return next(error);
  }
};

const requestCustomerRefundAdminReview = async (req, res, next) => {
  try {
    if (
      !mongoose.Types.ObjectId.isValid(req.params.orderId)
      || !mongoose.Types.ObjectId.isValid(req.params.productId)
    ) {
      return res.status(400).json({ message: "Invalid order or product identifier." });
    }
    const productId = new mongoose.Types.ObjectId(req.params.productId);
    const requestedAt = new Date();
    const order = await Order.findOneAndUpdate(
      {
        _id: req.params.orderId,
        customerId: req.authUserId,
        items: { $elemMatch: {
          productId,
          "returnRequest.status": "rejected",
          "returnRequest.adminReviewRequestedAt": null,
          "returnRequest.adminReviewReviewedAt": null,
        } },
      },
      { $set: { "items.$[item].returnRequest.adminReviewRequestedAt": requestedAt } },
      {
        arrayFilters: [{
          "item.productId": productId,
          "item.returnRequest.status": "rejected",
          "item.returnRequest.adminReviewRequestedAt": null,
          "item.returnRequest.adminReviewReviewedAt": null,
        }],
        returnDocument: "after",
        runValidators: true,
      },
    );
    if (!order) {
      const currentOrder = await Order.findOne({
        _id: req.params.orderId,
        customerId: req.authUserId,
      }).select("items");
      if (!currentOrder) return res.status(404).json({ message: "Order not found." });
      const item = currentOrder.items.find((entry) => String(entry.productId) === req.params.productId);
      if (!item) return res.status(404).json({ message: "Product was not found in this order." });
      if (item.returnRequest?.status !== "rejected") {
        return res.status(409).json({
          message: "Admin review is available after the vendor declines a refund request.",
        });
      }
      if (item.returnRequest?.adminReviewReviewedAt) {
        return res.status(409).json({ message: "This refund request has already received admin review." });
      }
      return res.status(409).json({ message: "This refund request has already been flagged for admin review." });
    }
    return res.status(200).json({
      message: "Your refund request has been flagged for OzaBay admin review.",
      order: formatCustomerOrder(order.toObject()),
    });
  } catch (error) {
    return next(error);
  }
};

const requestCustomerItemCancellation = async (req, res, next) => {
  try {
    if (
      !mongoose.Types.ObjectId.isValid(req.params.orderId)
      || !mongoose.Types.ObjectId.isValid(req.params.productId)
    ) {
      return res.status(400).json({ message: "Invalid order or product identifier." });
    }
    const { error, value } = returnRequestSchema.validate(req.body, {
      abortEarly: true,
      convert: true,
    });
    if (error) {
      return res.status(400).json({ message: error.details[0].message });
    }

    const productId = new mongoose.Types.ObjectId(req.params.productId);
    const order = await Order.findOneAndUpdate(
      {
        _id: req.params.orderId,
        customerId: req.authUserId,
        orderStatus: { $nin: ["Awaiting payment", "Payment failed", "Cancelled"] },
        items: {
          $elemMatch: {
            productId,
            fulfillmentStatus: "Out for delivery",
            "cancellationRequest.status": { $in: ["none", "rejected", null] },
          },
        },
      },
      {
        $set: {
          "items.$[item].cancellationRequest.status": "requested",
          "items.$[item].cancellationRequest.reason": value.reason,
          "items.$[item].cancellationRequest.requestedAt": new Date(),
          "items.$[item].cancellationRequest.reviewedAt": null,
          "items.$[item].cancellationRequest.reviewedBy": null,
        },
      },
      {
        arrayFilters: [
          {
            "item.productId": productId,
            "item.fulfillmentStatus": "Out for delivery",
            "item.cancellationRequest.status": { $in: ["none", "rejected", null] },
          },
        ],
        returnDocument: "after",
        runValidators: true,
      },
    );
    if (!order) {
      return res.status(409).json({
        message: "Cancellation requests are available only for Out for delivery products without a pending request.",
      });
    }
    const item = order.items.find(
      (entry) => String(entry.productId) === String(productId),
    );
    await sendOrderRequestEmail(order.toObject(), item, "cancellation", "requested");

    return res.status(200).json({
      message: "Cancellation request sent to the vendor for review.",
      order: formatCustomerOrder(order.toObject()),
    });
  } catch (error) {
    return next(error);
  }
};

const deriveOrderStatus = (items = [], fallback = "Received") => {
  const statuses = items
    .map((item) => item.fulfillmentStatus || fallback)
    .filter((status) => status && status !== "Payment failed");
  if (!statuses.length) return fallback;
  const activeStatuses = statuses.filter((status) => status !== "Cancelled");
  if (!activeStatuses.length) return "Cancelled";
  if (activeStatuses.every((status) => status === "Delivered")) return "Delivered";
  if (activeStatuses.some((status) => status === "Out for delivery")) return "Out for delivery";
  if (activeStatuses.some((status) => status === "Shipped")) return "Shipped";
  if (activeStatuses.some((status) => status === "Crafting")) return "Crafting";
  if (activeStatuses.some((status) => status === "Received")) return "Received";
  return activeStatuses[0];
};

const formatCustomerOrder = (order) => {
  const status =
    ["Awaiting payment", "Payment failed", "Cancelled"].includes(order.orderStatus)
      ? order.orderStatus
      : deriveOrderStatus(order.items, order.orderStatus);
  return {
    ...order,
    orderStatus: status,
    items: (order.items || []).map((item) => ({
      ...item,
      fulfillmentStatus: item.fulfillmentStatus || order.orderStatus || "Received",
      statusHistory:
        item.statusHistory?.length && item.statusHistory[0].status !== "Received"
          ? [{ status: "Received", at: order.createdAt }, ...item.statusHistory]
          : item.statusHistory || [],
    })),
  };
};

const listCustomerOrders = async (req, res, next) => {
  try {
    const orders = await Order.find({ customerId: req.authUserId })
      .sort({ createdAt: -1 })
      .lean();
    res.set("Cache-Control", "no-store");
    return res.status(200).json({ orders: orders.map(formatCustomerOrder) });
  } catch (error) {
    return next(error);
  }
};

const listVendorOrders = async (req, res, next) => {
  try {
    const orders = await Order.find({
      "items.vendorId": req.authUserId,
      orderStatus: { $nin: ["Awaiting payment", "Payment failed"] },
    })
      .sort({ createdAt: -1 })
      .lean();

    const vendorOrders = orders.map((order) => {
      const items = order.items.filter(
        (item) => String(item.vendorId) === String(req.authUserId),
      );
      return {
        ...order,
        items,
        total: items.reduce((sum, item) => sum + item.lineTotal, 0),
        orderStatus: deriveOrderStatus(items, order.orderStatus),
      };
    });
    return res.status(200).json({ orders: vendorOrders });
  } catch (error) {
    return next(error);
  }
};

const updateVendorOrderStatus = async (req, res, next) => {
  try {
    const { status } = await vendorFulfillmentSchema.validateAsync(req.body, {
      abortEarly: true,
    });
    const earlierStatuses = getEarlierFulfillmentStatuses(status);
    if (!earlierStatuses.length) {
      return res.status(409).json({
        message: "Products cannot move back to or repeat their current fulfillment status.",
      });
    }
    const previousOrder = await Order.findOne({
      _id: req.params.orderId,
      "items.vendorId": req.authUserId,
      orderStatus: { $nin: ["Awaiting payment", "Payment failed", "Cancelled"] },
    }).select("items").lean();
    if (!previousOrder) {
      return res.status(404).json({ message: "Order not found." });
    }
    const hasItemsToAdvance = previousOrder.items.some(
      (item) =>
        String(item.vendorId) === String(req.authUserId)
        && earlierStatuses.includes(item.fulfillmentStatus || "Received"),
    );
    if (!hasItemsToAdvance) {
      return res.status(409).json({
        message: "No products in this order can move to that fulfillment status. Refresh and try again.",
      });
    }
    const order = await Order.findOneAndUpdate(
      {
        _id: req.params.orderId,
        "items.vendorId": req.authUserId,
        orderStatus: { $nin: ["Awaiting payment", "Payment failed", "Cancelled"] },
        items: {
          $elemMatch: {
            vendorId: req.authUserId,
            fulfillmentStatus: { $in: earlierStatuses },
          },
        },
      },
      {
        $set: { "items.$[item].fulfillmentStatus": status },
      },
      {
        arrayFilters: [
          {
            "item.vendorId": req.authUserId,
            "item.fulfillmentStatus": { $in: earlierStatuses },
          },
        ],
        returnDocument: "after",
      },
    );
    if (!order) {
      return res.status(409).json({
        message: "The order status changed before this update. Refresh and try again.",
      });
    }

    if (status === "Delivered") {
      const deliveredAt = new Date();
      await Order.updateOne(
        { _id: order._id },
        {
          $set: {
            "items.$[item].deliveredAt": deliveredAt,
          },
        },
        {
          arrayFilters: [
            {
              "item.vendorId": req.authUserId,
              "item.fulfillmentStatus": "Delivered",
              "item.deliveredAt": null,
            },
          ],
        },
      );
      for (const item of order.items) {
        if (
          String(item.vendorId) === String(req.authUserId)
          && item.fulfillmentStatus === "Delivered"
          && !item.deliveredAt
        ) {
          item.deliveredAt = deliveredAt;
        }
      }
    }

    const vendorItems = order.items.filter(
      (item) => String(item.vendorId) === String(req.authUserId),
    );
    if (!vendorItems.length) {
      return res.status(404).json({ message: "No items found for this vendor." });
    }

    const orderStatus = deriveOrderStatus(order.items, order.orderStatus);
    const statusUpdate = await Order.updateOne(
      { _id: order._id, orderStatus: { $ne: "Cancelled" } },
      { $set: { orderStatus } },
    );
    if (statusUpdate.matchedCount !== 1) {
      return res.status(409).json({
        message: "This order was cancelled while its status was being updated.",
      });
    }
    const previouslyChangedItems = new Map(
      (previousOrder?.items || []).map((item) => [
        String(item.productId),
        item.fulfillmentStatus,
      ]),
    );
    const changedItems = vendorItems.filter(
      (item) => previouslyChangedItems.get(String(item.productId)) !== status,
    );
    if (changedItems.length) {
      await sendFulfillmentStatusEmail(order.toObject(), changedItems, status);
    }
    const updated = order.toObject();
    return res.status(200).json({
      message: "Order status updated.",
      order: {
        ...updated,
        items: vendorItems,
        total: vendorItems.reduce((sum, item) => sum + item.lineTotal, 0),
        orderStatus: deriveOrderStatus(vendorItems, orderStatus),
      },
    });
  } catch (error) {
    if (error?.isJoi) {
      return res.status(400).json({ message: error.details?.[0]?.message || "Invalid status." });
    }
    return next(error);
  }
};

const updateVendorOrderItemStatus = async (req, res, next) => {
  try {
    if (
      !mongoose.Types.ObjectId.isValid(req.params.orderId)
      || !mongoose.Types.ObjectId.isValid(req.params.productId)
    ) {
      return res.status(400).json({ message: "Invalid order or product identifier." });
    }

    const { status, carrier, trackingNumber, trackingUrl } =
      await vendorFulfillmentSchema.validateAsync(req.body, { abortEarly: true });
    const earlierStatuses = getEarlierFulfillmentStatuses(status);
    if (!earlierStatuses.length) {
      return res.status(409).json({
        message: "Products cannot move back to or repeat their current fulfillment status.",
      });
    }
    const transitionedAt = new Date();
    const trackingSet = {};
    if (carrier !== undefined || trackingNumber !== undefined || trackingUrl !== undefined) {
      if (carrier !== undefined) trackingSet["items.$[item].tracking.carrier"] = carrier;
      if (trackingNumber !== undefined) trackingSet["items.$[item].tracking.trackingNumber"] = trackingNumber;
      if (trackingUrl !== undefined) trackingSet["items.$[item].tracking.trackingUrl"] = trackingUrl;
      trackingSet["items.$[item].tracking.updatedAt"] = transitionedAt;
    }
    const productId = new mongoose.Types.ObjectId(req.params.productId);
    const order = await Order.findOneAndUpdate(
      {
        _id: req.params.orderId,
        orderStatus: { $nin: ["Awaiting payment", "Payment failed", "Cancelled"] },
        items: {
          $elemMatch: {
            productId,
            vendorId: req.authUserId,
            fulfillmentStatus: { $in: earlierStatuses },
            "cancellationRequest.status": { $ne: "requested" },
          },
        },
      },
      {
        $set: {
          "items.$[item].fulfillmentStatus": status,
          ...(status === "Delivered" && { "items.$[item].deliveredAt": transitionedAt }),
          ...trackingSet,
        },
        $push: { "items.$[item].statusHistory": { status, at: transitionedAt } },
      },
      {
        arrayFilters: [
          {
            "item.productId": productId,
            "item.vendorId": req.authUserId,
            "item.fulfillmentStatus": { $in: earlierStatuses },
            "item.cancellationRequest.status": { $ne: "requested" },
          },
        ],
        returnDocument: "after",
      },
    );
    if (!order) {
      return res.status(409).json({
        message: "This product cannot move to that fulfillment status. It may already be there or farther along.",
      });
    }

    const orderStatus = deriveOrderStatus(order.items, order.orderStatus);
    const statusUpdate = await Order.updateOne(
      { _id: order._id, orderStatus: { $ne: "Cancelled" } },
      { $set: { orderStatus } },
    );
    if (statusUpdate.matchedCount !== 1) {
      return res.status(409).json({
        message: "This order was cancelled while its status was being updated.",
      });
    }

    const vendorItems = order.items.filter(
      (item) => String(item.vendorId) === String(req.authUserId),
    );
    const updatedItem = vendorItems.find(
      (item) => String(item.productId) === String(productId),
    );
    await sendFulfillmentStatusEmail(order.toObject(), [updatedItem], status);
    return res.status(200).json({
      message: `Product marked as ${status}.`,
      order: {
        ...order.toObject(),
        items: vendorItems,
        total: vendorItems.reduce((sum, item) => sum + item.lineTotal, 0),
        orderStatus: deriveOrderStatus(vendorItems, orderStatus),
      },
    });
  } catch (error) {
    if (error?.isJoi) {
      return res.status(400).json({
        message: error.details?.[0]?.message || "Invalid status.",
      });
    }
    return next(error);
  }
};

const collectVendorCashOnDelivery = async (req, res, next) => {
  try {
    if (
      !mongoose.Types.ObjectId.isValid(req.params.orderId)
      || !mongoose.Types.ObjectId.isValid(req.params.productId)
    ) {
      return res.status(400).json({ message: "Invalid order or product identifier." });
    }

    const productId = new mongoose.Types.ObjectId(req.params.productId);
    const collectedAt = new Date();
    const order = await Order.findOneAndUpdate(
      {
        _id: req.params.orderId,
        paymentMethod: "Cash on delivery",
        orderStatus: { $nin: ["Awaiting payment", "Payment failed", "Cancelled"] },
        items: {
          $elemMatch: {
            productId,
            vendorId: req.authUserId,
            fulfillmentStatus: {
              $in: ["Received", "Crafting", "Shipped", "Out for delivery", "Delivered"],
            },
            "cashOnDelivery.status": { $ne: "paid" },
          },
        },
      },
      {
        $set: {
          "items.$[item].cashOnDelivery.status": "paid",
          "items.$[item].cashOnDelivery.collectedAt": collectedAt,
          "items.$[item].cashOnDelivery.collectedBy": req.authUserId,
        },
      },
      {
        arrayFilters: [
          {
            "item.productId": productId,
            "item.vendorId": req.authUserId,
            "item.fulfillmentStatus": {
              $in: ["Received", "Crafting", "Shipped", "Out for delivery", "Delivered"],
            },
            "item.cashOnDelivery.status": { $ne: "paid" },
          },
        ],
        returnDocument: "after",
        runValidators: true,
      },
    );
    if (!order) {
      const currentOrder = await Order.findOne({
        _id: req.params.orderId,
        "items.productId": productId,
      }).select("paymentMethod items");
      if (!currentOrder) {
        return res.status(404).json({ message: "Order or product not found." });
      }
      if (currentOrder.paymentMethod !== "Cash on delivery") {
        return res.status(409).json({
          message: "This order was not placed with cash on delivery.",
        });
      }
      const item = currentOrder.items.find(
        (entry) =>
          String(entry.productId) === String(productId)
          && String(entry.vendorId) === String(req.authUserId),
      );
      if (!item) {
        return res.status(404).json({ message: "Product not found for this vendor." });
      }
      if (!["Received", "Crafting", "Shipped", "Out for delivery", "Delivered"].includes(item.fulfillmentStatus)) {
        return res.status(409).json({
          message: "Mark this product as received before recording COD collection.",
        });
      }
      return res.status(409).json({
        message: "COD payment has already been recorded for this product.",
      });
    }

    const activeItems = order.items.filter(
      (item) => item.fulfillmentStatus !== "Cancelled",
    );
    const allActiveItemsPaid =
      activeItems.length > 0
      && activeItems.every((item) => item.cashOnDelivery?.status === "paid");
    if (allActiveItemsPaid) {
      order.paymentStatus = "paid";
      order.paymentDetails.status = "paid";
      order.paymentDetails.paidAt = collectedAt;
      await order.save();
    }

    const vendorItems = order.items.filter(
      (item) => String(item.vendorId) === String(req.authUserId),
    );
    return res.status(200).json({
      message: "Cash-on-delivery payment recorded for this product.",
      order: {
        ...order.toObject(),
        items: vendorItems,
        total: vendorItems.reduce((sum, item) => sum + item.lineTotal, 0),
        orderStatus: deriveOrderStatus(vendorItems, order.orderStatus),
      },
    });
  } catch (error) {
    return next(error);
  }
};

const reviewVendorReturnRequest = async (req, res, next) => {
  try {
    if (
      !mongoose.Types.ObjectId.isValid(req.params.orderId)
      || !mongoose.Types.ObjectId.isValid(req.params.productId)
    ) {
      return res.status(400).json({ message: "Invalid order or product identifier." });
    }

    const { error, value } = vendorReturnDecisionSchema.validate(req.body, {
      abortEarly: true,
    });
    if (error) {
      return res.status(400).json({ message: error.details[0].message });
    }

    const order = await Order.findOneAndUpdate(
      {
        _id: req.params.orderId,
        "items.vendorId": req.authUserId,
        items: {
          $elemMatch: {
            productId: new mongoose.Types.ObjectId(req.params.productId),
            vendorId: req.authUserId,
            fulfillmentStatus: "Delivered",
            "returnRequest.status": "requested",
          },
        },
      },
      {
        $set: {
          "items.$[item].returnRequest.status": value.status,
          "items.$[item].returnRequest.reviewedAt": new Date(),
          "items.$[item].returnRequest.reviewedBy": req.authUserId,
        },
      },
      {
        arrayFilters: [
          {
            "item.productId": new mongoose.Types.ObjectId(req.params.productId),
            "item.vendorId": req.authUserId,
            "item.fulfillmentStatus": "Delivered",
            "item.returnRequest.status": "requested",
          },
        ],
        returnDocument: "after",
        runValidators: true,
      },
    );

    if (!order) {
      return res.status(409).json({
        message: "This product has no pending return request to review.",
      });
    }

    const item = order.items.find(
      (entry) => String(entry.productId) === req.params.productId,
    );
    const refundPending =
      value.status === "approved" && hasPaidForOrderItem(order, item);
    if (refundPending) {
      setManualRefundPending(order, "return of", item);
      await order.save();
    }
    await sendOrderRequestEmail(order.toObject(), item, "return", value.status, {
      refundPending,
    });

    const vendorItems = order.items.filter(
      (item) => String(item.vendorId) === String(req.authUserId),
    );
    return res.status(200).json({
      message: `Return request ${value.status}.`,
      order: {
        ...order.toObject(),
        items: vendorItems,
        total: vendorItems.reduce((sum, item) => sum + item.lineTotal, 0),
        orderStatus: deriveOrderStatus(vendorItems, order.orderStatus),
      },
    });
  } catch (error) {
    return next(error);
  }
};

const reviewVendorItemCancellation = async (req, res, next) => {
  try {
    if (
      !mongoose.Types.ObjectId.isValid(req.params.orderId)
      || !mongoose.Types.ObjectId.isValid(req.params.productId)
    ) {
      return res.status(400).json({ message: "Invalid order or product identifier." });
    }
    const { error, value } = vendorReturnDecisionSchema.validate(req.body, {
      abortEarly: true,
    });
    if (error) {
      return res.status(400).json({ message: error.details[0].message });
    }

    const productId = new mongoose.Types.ObjectId(req.params.productId);
    const reviewedAt = new Date();
    const order = await Order.findOneAndUpdate(
      {
        _id: req.params.orderId,
        orderStatus: { $nin: ["Awaiting payment", "Payment failed", "Cancelled"] },
        items: {
          $elemMatch: {
            productId,
            vendorId: req.authUserId,
            fulfillmentStatus: "Out for delivery",
            "cancellationRequest.status": "requested",
          },
        },
      },
      {
        $set: {
          "items.$[item].cancellationRequest.status": value.status,
          "items.$[item].cancellationRequest.reviewedAt": reviewedAt,
          "items.$[item].cancellationRequest.reviewedBy": req.authUserId,
          ...(value.status === "approved"
            ? { "items.$[item].fulfillmentStatus": "Cancelled" }
            : {}),
        },
      },
      {
        arrayFilters: [
          {
            "item.productId": productId,
            "item.vendorId": req.authUserId,
            "item.fulfillmentStatus": "Out for delivery",
            "item.cancellationRequest.status": "requested",
          },
        ],
        returnDocument: "after",
        runValidators: true,
      },
    );
    if (!order) {
      return res.status(409).json({
        message: "This product has no pending cancellation request to review.",
      });
    }

    const cancelledItem = order.items.find(
      (item) => String(item.productId) === String(productId),
    );
    const refundPending =
      value.status === "approved" && hasPaidForOrderItem(order, cancelledItem);

    const allItemsCancelled = order.items.every(
      (item) => item.fulfillmentStatus === "Cancelled",
    );
    const orderUpdate = {};
    if (allItemsCancelled) {
      orderUpdate.orderStatus = "Cancelled";
      orderUpdate.cancelledAt = reviewedAt;
      orderUpdate.cancellationRequestedBy = "customer";
    }
    if (refundPending) {
      setManualRefundPending(order, "cancellation of", cancelledItem);
      orderUpdate["paymentDetails.refundStatus"] = "pending";
      orderUpdate["paymentDetails.refundNote"] = order.paymentDetails.refundNote;
    }
    const vendorItems = order.items.filter(
      (item) => String(item.vendorId) === String(req.authUserId),
    );
    const orderStatus = deriveOrderStatus(order.items, order.orderStatus);
    if (orderStatus !== order.orderStatus) orderUpdate.orderStatus = orderStatus;
    const savedOrder = Object.keys(orderUpdate).length
      ? await Order.findOneAndUpdate(
          { _id: order._id, orderStatus: { $ne: "Cancelled" } },
          { $set: orderUpdate },
          { returnDocument: "after", runValidators: true },
        )
      : order;
    if (!savedOrder) {
      return res.status(409).json({
        message: "This order changed while the cancellation request was being reviewed.",
      });
    }
    const item = savedOrder.items.find(
      (entry) => String(entry.productId) === String(productId),
    );
    await sendOrderRequestEmail(savedOrder.toObject(), item, "cancellation", value.status, {
      refundPending:
        refundPending && savedOrder.paymentDetails?.refundStatus === "pending",
    });

    const savedVendorItems = savedOrder.items.filter(
      (item) => String(item.vendorId) === String(req.authUserId),
    );
    return res.status(200).json({
      message: `Cancellation request ${value.status}.`,
      order: {
        ...savedOrder.toObject(),
        items: savedVendorItems,
        total: savedVendorItems.reduce((sum, item) => sum + item.lineTotal, 0),
        orderStatus: deriveOrderStatus(savedVendorItems, savedOrder.orderStatus),
      },
    });
  } catch (error) {
    return next(error);
  }
};

export {
  collectVendorCashOnDelivery,
  createOrder,
  cancelCustomerOrder,
  listCustomerOrders,
  listVendorOrders,
  sendOrderRequestEmail,
  requestCustomerReturn,
  requestCustomerRefundAdminReview,
  requestCustomerItemCancellation,
  reviewVendorItemCancellation,
  reviewVendorReturnRequest,
  updateVendorOrderItemStatus,
  updateVendorOrderStatus,
  handleRazorpayWebhook,
  verifyPayment,
};
