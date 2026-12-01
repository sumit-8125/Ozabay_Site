import Order from "../models/order.model.js";
import mongoose from "mongoose";

/**
 * GET /api/vendor/analytics
 * requireAuth + requireVendor
 * Returns revenue, orders, top products, and monthly summary for the calling vendor.
 */
export const getVendorAnalytics = async (req, res) => {
  try {
    const vendorId = new mongoose.Types.ObjectId(req.authUserId);

    // All orders that contain at least one item from this vendor
    const orders = await Order.find({ "items.vendorId": vendorId }).lean();

    // Pull out only the items belonging to this vendor
    let totalRevenue = 0;
    let totalOrders = 0;
    const productMap = new Map(); // productId -> { name, qty, revenue }
    const monthMap = new Map();   // "YYYY-MM" -> revenue

    for (const order of orders) {
      const vendorItems = order.items.filter(
        (item) => item.vendorId.toString() === vendorId.toString(),
      );
      if (vendorItems.length === 0) continue;

      totalOrders += 1;

      for (const item of vendorItems) {
        // Skip cancelled items
        if (item.fulfillmentStatus === "Cancelled") continue;

        const revenue = item.lineTotal || item.unitPrice * item.quantity || 0;
        totalRevenue += revenue;

        // Top products tracking
        const pid = item.productId.toString();
        if (!productMap.has(pid)) {
          productMap.set(pid, { name: item.name, qty: 0, revenue: 0 });
        }
        const p = productMap.get(pid);
        p.qty += item.quantity;
        p.revenue += revenue;

        // Monthly revenue
        const d = new Date(order.createdAt);
        const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        monthMap.set(monthKey, (monthMap.get(monthKey) || 0) + revenue);
      }
    }

    const topProducts = Array.from(productMap.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);

    // Build monthly data for the last 6 months
    const monthlyRevenue = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date();
      d.setMonth(d.getMonth() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      monthlyRevenue.push({
        month: key,
        label: d.toLocaleString("en-IN", { month: "short", year: "numeric" }),
        revenue: monthMap.get(key) || 0,
      });
    }

    return res.status(200).json({
      totalRevenue,
      totalOrders,
      averageOrderValue: totalOrders > 0 ? Math.round(totalRevenue / totalOrders) : 0,
      topProducts,
      monthlyRevenue,
    });
  } catch (error) {
    console.error("Vendor analytics error:", error);
    return res.status(500).json({ message: "Unable to load analytics." });
  }
};
