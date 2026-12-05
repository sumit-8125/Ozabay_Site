import { Router } from "express";
import {
  adminLogin,
  adminLogout,
  getAdminSession,
  deleteAccount,
  deleteProduct,
  getSummary,
  getSupportUnreadCount,
  markRefundReviewReviewed,
  listAccounts,
  listOrders,
  listStudioBriefs,
  listProducts,
  updateAccountStatus,
  listSupportMessages,
  replyToSupportMessage,
  deleteSupportMessage,
} from "../controllers/admin.controller.js";
import { getStudioReference } from "../controllers/studio-brief.controller.js";
import { createCoupon, listCoupons, setCouponActive } from "../controllers/coupon.controller.js";
import requireAdmin from "../middleware/admin.middleware.js";
import {
  listAdminProductReviews,
  replyToAdminProductReview,
  deleteAdminProductReview,
} from "../controllers/product-review.controller.js";

const adminRouter = Router();

adminRouter.post("/login", adminLogin);
adminRouter.use(requireAdmin);
adminRouter.post("/logout", adminLogout);
adminRouter.get("/session", getAdminSession);
adminRouter.get("/summary", getSummary);
adminRouter.get("/accounts", listAccounts);
adminRouter.get("/studio-briefs", listStudioBriefs);
adminRouter.get("/studio-briefs/:id/reference", getStudioReference);
adminRouter.get("/orders", listOrders);
adminRouter.patch("/orders/:orderId/items/:productId/refund-review", markRefundReviewReviewed);
adminRouter.patch("/accounts/:accountId/status", updateAccountStatus);
adminRouter.delete("/accounts/:accountId", deleteAccount);
adminRouter.get("/products", listProducts);
adminRouter.get("/coupons", listCoupons);
adminRouter.post("/coupons", createCoupon);
adminRouter.patch("/coupons/:couponId", setCouponActive);
adminRouter.delete("/products/:productId", deleteProduct);
adminRouter.get("/support/unread-count", getSupportUnreadCount);
adminRouter.get("/support", listSupportMessages);
adminRouter.post("/support/:ticketId/replies", replyToSupportMessage);
adminRouter.delete("/support/:ticketId", deleteSupportMessage);
adminRouter.get("/reviews", listAdminProductReviews);
adminRouter.post("/reviews/:reviewId/replies", replyToAdminProductReview);
adminRouter.delete("/reviews/:reviewId", deleteAdminProductReview);

export default adminRouter;
