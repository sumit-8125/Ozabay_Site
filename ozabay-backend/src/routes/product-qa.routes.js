import { Router } from "express";
import {
  getProductQA,
  askQuestion,
  answerQuestion,
} from "../controllers/product-qa.controller.js";
import requireAuth from "../middleware/auth.middleware.js";
import { requireUser, requireVendor } from "../middleware/vendor.middleware.js";

const productQARouter = Router({ mergeParams: true });

// GET /api/products/:productId/qa — public
productQARouter.get("/", getProductQA);

// POST /api/products/:productId/qa — authenticated customers only
productQARouter.post("/", requireAuth, requireUser, askQuestion);

// PATCH /api/products/:productId/qa/:qaId — authenticated vendors only
productQARouter.patch("/:qaId", requireAuth, requireVendor, answerQuestion);

export default productQARouter;
