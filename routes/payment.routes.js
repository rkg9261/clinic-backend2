import express from "express";

import {
  createPaymentOrder,
  createOrderWithCoupon,
  verifyPayment,
  verifyPaymentAfterAppointment,
  getPaymentStatus,
  razorpayWebhook,
} from "../controllers/payment.controller.js";

const router = express.Router();

router.post("/create-order", createPaymentOrder);

router.post("/create-order-with-coupon", createOrderWithCoupon);

router.post("/verify", verifyPayment);

router.post("/verify-after-appointment", verifyPaymentAfterAppointment);

router.get("/status/:appointmentId", getPaymentStatus);

router.post("/webhook", razorpayWebhook);
export { razorpayWebhook };

export default router;
