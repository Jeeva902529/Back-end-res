const express = require("express");
const router = express.Router();
const Order = require("../models/Order");
const ArchivedOrder = require("../models/ArchivedOrder");
const FoodItem = require("../models/FoodItem");
const { protect } = require("../middleware/authMiddleware");

// 📌 GET orders (optionally filtered by ?tableNumber=)
router.get("/my-orders", async (req, res) => {
  try {
    const filter = req.query.tableNumber ? { tableNumber: req.query.tableNumber } : {};
    const orders = await Order.find(filter).sort({ createdAt: -1 });
    res.json(orders);
  } catch (error) {
    res.status(500).json({ message: "Error fetching orders" });
  }
});

// 📌 PLACE a new order (protected, with atomic stock decrement when foodId is provided)
router.post("/place-order", protect, async (req, res) => {
  const { foodId, foodName, basePrice, addOns, specialInstructions, totalPrice, tableNumber, quantity = 1 } = req.body;

  if (!foodName || basePrice == null || totalPrice == null || !tableNumber) {
    return res.status(400).json({ message: "All fields (foodName, basePrice, totalPrice, tableNumber) are required" });
  }

  const orderQty = Math.max(1, parseInt(quantity, 10) || 1);

  try {
    let computedBasePrice = Number(basePrice);

    if (foodId) {
      const updatedFood = await FoodItem.findOneAndUpdate(
        { _id: foodId, quantity: { $gte: orderQty } },
        { $inc: { quantity: -orderQty } },
        { new: true }
      );
      if (!updatedFood) {
        return res.status(400).json({ message: "Item is out of stock or insufficient quantity" });
      }
      computedBasePrice = updatedFood.price * orderQty;
    }

    const safeAddOns = Array.isArray(addOns) ? addOns : [];
    const addOnsTotal = safeAddOns.reduce(
      (sum, addon) => sum + (Number(addon.price) || 0) * (Number(addon.quantity) || 0),
      0
    );
    const computedTotalPrice = foodId
      ? computedBasePrice + addOnsTotal * orderQty
      : Number(totalPrice);

    const newOrder = new Order({
      foodName,
      basePrice: computedBasePrice,
      addOns: safeAddOns,
      specialInstructions,
      totalPrice: computedTotalPrice,
      tableNumber,
    });

    await newOrder.save();
    res.status(201).json({ message: "Order placed successfully!", order: newOrder });
  } catch (error) {
    res.status(500).json({ message: "Error placing order", error: error.message });
  }
});

// 📌 DELETE an order
router.delete("/cancel-order/:id", protect, async (req, res) => {
  try {
    await Order.findByIdAndDelete(req.params.id);
    res.json({ message: "Order cancelled successfully" });
  } catch (error) {
    res.status(500).json({ message: "Error cancelling order" });
  }
});

// 📌 MARK orders as paid (archive & delete)
router.post("/mark-paid/:tableNumber", async (req, res) => {
  const { tableNumber } = req.params;

  try {
    const orders = await Order.find({ tableNumber: parseInt(tableNumber) });

    if (orders.length === 0) {
      return res.status(404).json({ message: "No orders found for this table" });
    }

    const archivedOrders = orders.map((order) => {
      const archived = { ...order.toObject(), paidAt: new Date() };
      delete archived._id;
      return archived;
    });

    await ArchivedOrder.insertMany(archivedOrders);
    await Order.deleteMany({ tableNumber: parseInt(tableNumber) });

    res.status(200).json({ message: `Orders for Table ${tableNumber} archived and cleared.` });
  } catch (error) {
    console.error("Error archiving orders:", error);
    res.status(500).json({ message: "Server error archiving orders." });
  }
});

module.exports = router;
