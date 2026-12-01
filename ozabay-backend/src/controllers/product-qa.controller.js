import ProductQA from "../models/product-qa.model.js";
import VendorProduct from "../models/vendor-product.model.js";
import User from "../models/user.model.js";
import mongoose from "mongoose";

const normalizeProductId = (rawId) => String(rawId || "").replace(/^vendor-/, "");

/**
 * GET /api/products/:productId/qa
 * Public — anyone can read Q&A
 */
export const getProductQA = async (req, res) => {
  try {
    const productId = normalizeProductId(req.params.productId);
    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({ message: "Invalid product ID." });
    }

    const qaList = await ProductQA.find({ productId, isPublic: true })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    return res.status(200).json({ qa: qaList });
  } catch (error) {
    return res.status(500).json({ message: "Unable to load Q&A." });
  }
};

/**
 * POST /api/products/:productId/qa
 * requireAuth + requireUser — customers post questions
 */
export const askQuestion = async (req, res) => {
  try {
    const productId = normalizeProductId(req.params.productId);
    const { question } = req.body;

    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({ message: "Invalid product ID." });
    }
    if (!question || typeof question !== "string" || !question.trim()) {
      return res.status(400).json({ message: "Please enter a question." });
    }
    if (question.trim().length > 1000) {
      return res.status(400).json({ message: "Question must be under 1000 characters." });
    }

    const user = await User.findById(req.authUserId).select("name");
    if (!user) {
      return res.status(404).json({ message: "User not found." });
    }

    const qa = await ProductQA.create({
      productId,
      question: question.trim(),
      questionBy: req.authUserId,
      questionByName: user.name || "Customer",
    });

    return res.status(201).json({ qa });
  } catch (error) {
    return res.status(500).json({ message: "Unable to submit question." });
  }
};

/**
 * PATCH /api/products/:productId/qa/:qaId
 * requireAuth + requireVendor — vendor who owns the product answers
 */
export const answerQuestion = async (req, res) => {
  try {
    const productId = normalizeProductId(req.params.productId);
    const { qaId } = req.params;
    const { answer } = req.body;

    if (!mongoose.Types.ObjectId.isValid(productId) || !mongoose.Types.ObjectId.isValid(qaId)) {
      return res.status(400).json({ message: "Invalid ID." });
    }
    if (!answer || typeof answer !== "string" || !answer.trim()) {
      return res.status(400).json({ message: "Please enter an answer." });
    }
    if (answer.trim().length > 2000) {
      return res.status(400).json({ message: "Answer must be under 2000 characters." });
    }

    // Verify vendor owns the product
    const product = await VendorProduct.findOne({
      _id: productId,
      vendor: req.authUserId,
    }).lean();
    if (!product) {
      return res.status(403).json({ message: "You can only answer questions for your own products." });
    }

    const qa = await ProductQA.findOneAndUpdate(
      { _id: qaId, productId },
      {
        answer: answer.trim(),
        answerBy: req.authUserId,
        answerAt: new Date(),
      },
      { new: true },
    );

    if (!qa) {
      return res.status(404).json({ message: "Question not found." });
    }

    return res.status(200).json({ qa });
  } catch (error) {
    return res.status(500).json({ message: "Unable to submit answer." });
  }
};

/**
 * GET /api/vendor/qa
 * requireAuth + requireVendor — list all questions for the vendor's products
 */
export const listVendorProductQA = async (req, res) => {
  try {
    const vendorProducts = await VendorProduct.find({ vendor: req.authUserId })
      .select("_id name")
      .lean();
    if (vendorProducts.length === 0) {
      return res.status(200).json({ qa: [] });
    }
    const productIds = vendorProducts.map((p) => p._id);
    const productNameMap = new Map(vendorProducts.map((p) => [p._id.toString(), p.name]));

    const qaList = await ProductQA.find({ productId: { $in: productIds } })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    const enriched = qaList.map((item) => ({
      ...item,
      productName: productNameMap.get(item.productId.toString()) || "Product",
    }));

    return res.status(200).json({ qa: enriched });
  } catch (error) {
    return res.status(500).json({ message: "Unable to load product Q&A." });
  }
};
