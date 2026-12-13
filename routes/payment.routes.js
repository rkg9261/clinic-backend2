import express from "express";

import {
  createPaymentOrder,
  createOrderWithCoupon,
  verifyPayment,
  getPaymentStatus,
  razorpayWebhook
} from "../controllers/payment.controller.js";

const router = express.Router();

router.post("/create-order", createPaymentOrder);

router.post("/create-order-with-coupon", createOrderWithCoupon);

router.post("/verify",verifyPayment);

router.get("/status/:appointmentId",getPaymentStatus);

router.post("/webhook", razorpayWebhook);
export { razorpayWebhook };

export default router;