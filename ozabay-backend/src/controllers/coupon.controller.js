import Coupon from "../models/coupon.model.js";

/**
 * POST /api/coupons/validate
 * Body: { code, orderTotal }
 * Returns: { valid, discountAmount, finalTotal, message }
 */
export const validateCoupon = async (req, res) => {
  try {
    const { code, orderTotal } = req.body;

    if (!code || typeof code !== "string") {
      return res.status(400).json({ valid: false, message: "Please enter a coupon code." });
    }
    if (typeof orderTotal !== "number" || orderTotal <= 0) {
      return res.status(400).json({ valid: false, message: "Invalid order total." });
    }

    const coupon = await Coupon.findOne({
      code: code.trim().toUpperCase(),
      isActive: true,
    });

    if (!coupon) {
      return res.status(200).json({ valid: false, message: "This coupon code is invalid or expired." });
    }

    // Check expiry
    if (coupon.expiresAt && coupon.expiresAt < new Date()) {
      return res.status(200).json({ valid: false, message: "This coupon has expired." });
    }

    // Check max uses
    if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) {
      return res.status(200).json({ valid: false, message: "This coupon has reached its usage limit." });
    }

    // Check minimum order amount
    if (orderTotal < coupon.minOrderAmount) {
      return res.status(200).json({
        valid: false,
        message: `This coupon requires a minimum order of ₹${coupon.minOrderAmount.toLocaleString("en-IN")}.`,
      });
    }

    // Calculate discount
    let discountAmount = 0;
    if (coupon.discountType === "percent") {
      discountAmount = Math.round((orderTotal * coupon.discountValue) / 100);
    } else {
      discountAmount = Math.min(coupon.discountValue, orderTotal);
    }

    const finalTotal = Math.max(0, orderTotal - discountAmount);

    return res.status(200).json({
      valid: true,
      discountAmount,
      finalTotal,
      discountType: coupon.discountType,
      discountValue: coupon.discountValue,
      message: `Coupon applied! You save ₹${discountAmount.toLocaleString("en-IN")}.`,
    });
  } catch (error) {
    return res.status(500).json({ valid: false, message: "Unable to validate coupon." });
  }
};

/**
 * Internal: increment usedCount when an order is placed with a coupon
 */
export const incrementCouponUsage = async (code) => {
  if (!code) return;
  try {
    await Coupon.findOneAndUpdate(
      { code: code.trim().toUpperCase() },
      { $inc: { usedCount: 1 } },
    );
  } catch {
    // Non-critical — don't throw
  }
};

/**
 * Admin: GET /api/admin/coupons
 */
export const listCoupons = async (req, res) => {
  try {
    const coupons = await Coupon.find().sort({ createdAt: -1 }).limit(200).lean();
    return res.status(200).json({ coupons });
  } catch {
    return res.status(500).json({ message: "Unable to load coupons." });
  }
};

/**
 * Admin: POST /api/admin/coupons
 * Body: { code, discountType: "percent"|"flat", discountValue, minOrderAmount?, maxUses?, expiresAt? }
 */
export const createCoupon = async (req, res) => {
  try {
    const { code, discountType, discountValue, minOrderAmount = 0, maxUses = null, expiresAt = null } = req.body || {};
    if (typeof code !== "string" || !/^[A-Za-z0-9_-]{3,30}$/.test(code.trim())) {
      return res.status(400).json({ message: "Code must be 3-30 letters, numbers, - or _." });
    }
    if (!["percent", "flat"].includes(discountType)) {
      return res.status(400).json({ message: "Discount type must be percent or flat." });
    }
    const value = Number(discountValue);
    if (!Number.isFinite(value) || value <= 0 || (discountType === "percent" && value > 100)) {
      return res.status(400).json({ message: "Enter a valid discount value." });
    }
    const minAmount = Number(minOrderAmount);
    if (!Number.isFinite(minAmount) || minAmount < 0) {
      return res.status(400).json({ message: "Minimum order amount is invalid." });
    }
    const uses = maxUses === null || maxUses === "" ? null : Number(maxUses);
    if (uses !== null && (!Number.isInteger(uses) || uses < 1)) {
      return res.status(400).json({ message: "Max uses must be a whole number." });
    }
    const expiry = expiresAt ? new Date(expiresAt) : null;
    if (expiry && Number.isNaN(expiry.getTime())) {
      return res.status(400).json({ message: "Expiry date is invalid." });
    }
    const coupon = await Coupon.create({
      code: code.trim(),
      discountType,
      discountValue: value,
      minOrderAmount: minAmount,
      maxUses: uses,
      expiresAt: expiry,
    });
    return res.status(201).json({ coupon });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ message: "That coupon code already exists." });
    return res.status(500).json({ message: "Unable to create coupon." });
  }
};

/**
 * Admin: PATCH /api/admin/coupons/:couponId  { isActive }
 */
export const setCouponActive = async (req, res) => {
  try {
    if (typeof req.body?.isActive !== "boolean") {
      return res.status(400).json({ message: "isActive must be true or false." });
    }
    const coupon = await Coupon.findByIdAndUpdate(
      req.params.couponId,
      { $set: { isActive: req.body.isActive } },
      { returnDocument: "after" },
    );
    if (!coupon) return res.status(404).json({ message: "Coupon not found." });
    return res.status(200).json({ coupon });
  } catch {
    return res.status(400).json({ message: "Unable to update coupon." });
  }
};
