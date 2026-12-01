import { Router } from "express";
import { validateCoupon } from "../controllers/coupon.controller.js";
import requireAuth from "../middleware/auth.middleware.js";

const couponRouter = Router();

// POST /api/coupons/validate — validate a coupon code against an order total
couponRouter.post("/validate", requireAuth, validateCoupon);

export default couponRouter;
