import express, { Router } from "express";
import {
  createProduct,
  deleteProduct,
  listProducts,
  updateProduct,
} from "../controllers/vendor-product.controller.js";
import requireAuth from "../middleware/auth.middleware.js";
import requireVendor from "../middleware/vendor.middleware.js";
import { handleVendorProductUpload } from "../middleware/vendor-product-upload.js";
import {
  cancelMediaUpload,
  completeMediaUpload,
  createMediaUpload,
  uploadMediaChunk,
} from "../controllers/vendor-product-media.controller.js";
import { mediaChunkSize } from "../services/vendor-product-media.service.js";
import User from "../models/user.model.js";
import {
  collectVendorCashOnDelivery,
  listVendorOrders,
  reviewVendorItemCancellation,
  reviewVendorReturnRequest,
  updateVendorOrderItemStatus,
  updateVendorOrderStatus,
} from "../controllers/order.controller.js";
import {
  listVendorProductReviews,
  replyToVendorProductReview,
} from "../controllers/product-review.controller.js";
import { getVendorAnalytics } from "../controllers/vendor-analytics.controller.js";
import { answerQuestion, listVendorProductQA } from "../controllers/product-qa.controller.js";
import {
  createSupportMessage,
  getSupportUnreadCount,
  listSupportMessages,
  replyToSupportMessage,
} from "../controllers/support.controller.js";

const vendorRouter = Router();

vendorRouter.use(requireAuth, requireVendor);
vendorRouter.get("/products", listProducts);
vendorRouter.get("/analytics", getVendorAnalytics);
vendorRouter.get("/orders", listVendorOrders);
vendorRouter.get("/reviews", listVendorProductReviews);
vendorRouter.post("/reviews/:reviewId/replies", replyToVendorProductReview);
vendorRouter.get("/qa", listVendorProductQA);
vendorRouter.patch("/products/:productId/qa/:qaId", answerQuestion);
vendorRouter.get("/support", listSupportMessages);
vendorRouter.get("/support/unread-count", getSupportUnreadCount);
vendorRouter.post("/support", createSupportMessage);
vendorRouter.post("/support/:ticketId/replies", replyToSupportMessage);
vendorRouter.patch("/orders/:orderId/status", updateVendorOrderStatus);
vendorRouter.patch(
  "/orders/:orderId/items/:productId/status",
  updateVendorOrderItemStatus,
);
vendorRouter.patch(
  "/orders/:orderId/items/:productId/cash-on-delivery",
  collectVendorCashOnDelivery,
);
vendorRouter.patch(
  "/orders/:orderId/items/:productId/return",
  reviewVendorReturnRequest,
);
vendorRouter.patch(
  "/orders/:orderId/items/:productId/cancel-request",
  reviewVendorItemCancellation,
);
vendorRouter.post("/products/media-uploads", createMediaUpload);
vendorRouter.put(
  "/products/media-uploads/:uploadId/chunks/:chunkIndex",
  express.raw({
    type: "application/octet-stream",
    limit: mediaChunkSize,
  }),
  uploadMediaChunk,
);
vendorRouter.post("/products/media-uploads/:uploadId/complete", completeMediaUpload);
vendorRouter.delete("/products/media-uploads/:uploadId", cancelMediaUpload);
vendorRouter.post("/products", handleVendorProductUpload, createProduct);
vendorRouter.patch("/products/:productId", handleVendorProductUpload, updateProduct);
vendorRouter.delete("/products/:productId", deleteProduct);

// Vendor Shop Locations management
vendorRouter.get("/locations", async (req, res, next) => {
  try {
    const user = await User.findById(req.authUserId).select("shopLocations");
    return res.status(200).json({ locations: user?.shopLocations || [] });
  } catch (error) {
    return next(error);
  }
});

vendorRouter.post("/locations", async (req, res, next) => {
  try {
    const { name, type, categories, address, city, state, pincode, phone, timing, mapLink, isPrimary } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ message: "Shop location name is required" });
    }
    const user = await User.findById(req.authUserId);
    if (!user) return res.status(404).json({ message: "Vendor not found" });

    if (isPrimary) {
      user.shopLocations.forEach((loc) => { loc.isPrimary = false; });
    }

    const newLocation = {
      name: name.trim(),
      type: type?.trim() || "Studio / Workshop",
      categories: Array.isArray(categories)
        ? categories.map((c) => String(c).trim()).filter(Boolean)
        : (categories ? String(categories).split(",").map((c) => c.trim()).filter(Boolean) : []),
      address: address?.trim() || "",
      city: city?.trim() || "",
      state: state?.trim() || "",
      pincode: pincode?.trim() || "",
      phone: phone?.trim() || "",
      timing: timing?.trim() || "",
      mapLink: mapLink?.trim() || "",
      isPrimary: Boolean(isPrimary) || user.shopLocations.length === 0,
    };

    user.shopLocations.push(newLocation);
    await user.save();
    return res.status(201).json({
      message: "Shop location added successfully",
      location: user.shopLocations[user.shopLocations.length - 1],
      locations: user.shopLocations,
    });
  } catch (error) {
    return next(error);
  }
});

vendorRouter.patch("/locations/:locationId", async (req, res, next) => {
  try {
    const user = await User.findById(req.authUserId);
    if (!user) return res.status(404).json({ message: "Vendor not found" });

    const location = user.shopLocations.id(req.params.locationId);
    if (!location) {
      return res.status(404).json({ message: "Shop location not found" });
    }

    const { name, type, categories, address, city, state, pincode, phone, timing, mapLink, isPrimary } = req.body;

    if (name !== undefined) location.name = name.trim();
    if (type !== undefined) location.type = type.trim();
    if (categories !== undefined) {
      location.categories = Array.isArray(categories)
        ? categories.map((c) => String(c).trim()).filter(Boolean)
        : String(categories).split(",").map((c) => c.trim()).filter(Boolean);
    }
    if (address !== undefined) location.address = address.trim();
    if (city !== undefined) location.city = city.trim();
    if (state !== undefined) location.state = state.trim();
    if (pincode !== undefined) location.pincode = pincode.trim();
    if (phone !== undefined) location.phone = phone.trim();
    if (timing !== undefined) location.timing = timing.trim();
    if (mapLink !== undefined) location.mapLink = mapLink.trim();

    if (isPrimary) {
      user.shopLocations.forEach((loc) => {
        if (loc._id.toString() !== location._id.toString()) loc.isPrimary = false;
      });
      location.isPrimary = true;
    } else if (isPrimary === false) {
      location.isPrimary = false;
    }

    await user.save();
    return res.status(200).json({
      message: "Shop location updated successfully",
      location,
      locations: user.shopLocations,
    });
  } catch (error) {
    return next(error);
  }
});

vendorRouter.delete("/locations/:locationId", async (req, res, next) => {
  try {
    const user = await User.findById(req.authUserId);
    if (!user) return res.status(404).json({ message: "Vendor not found" });

    const location = user.shopLocations.id(req.params.locationId);
    if (!location) {
      return res.status(404).json({ message: "Shop location not found" });
    }

    user.shopLocations.pull(req.params.locationId);
    await user.save();
    return res.status(200).json({
      message: "Shop location deleted successfully",
      locations: user.shopLocations,
    });
  } catch (error) {
    return next(error);
  }
});
vendorRouter.use((error, req, res, next) => {
  console.error("Vendor product request failed:", error);
  if (error.status === 413 || error.type === "entity.too.large") {
    return res.status(413).json({ message: "Each media upload chunk must be 3 MB or smaller" });
  }
  if (error.name === "ValidationError" || error.name === "CastError") {
    return res.status(400).json({ message: "Invalid product data" });
  }
  return res.status(500).json({ message: "Unable to process this vendor product request" });
});

export default vendorRouter;
