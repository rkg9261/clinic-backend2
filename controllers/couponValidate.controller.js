
import { db } from "../config/db.js";

const calculateDiscount = (coupon, fee) => {
  let discount = 0;

  if (coupon.discount_type === "PERCENTAGE") {
    discount = fee * Number(coupon.discount_value) / 100;
  } else {
    discount = Number(coupon.discount_value);
  }

  if (coupon.max_discount !== null &&
      coupon.max_discount !== undefined) {
    discount = Math.min(discount, Number(coupon.max_discount));
  }

  return Number(Math.min(discount, fee).toFixed(2));
};

export const validateCoupon = async (req, res) => {
  try {
    const { appointmentId, coupon_code } = req.body;

    if (!appointmentId || !coupon_code) {
      return res.status(400).json({
        success: false,
        message: "Appointment ID and coupon code are required."
      });
    }
  
    const [appointments] = await db.query(
      `SELECT id, whatsapp_number, appointment_fee
       FROM appointments
       WHERE id = ?
       LIMIT 1`,
      [appointmentId]
    );

    if (!appointments.length) {
      return res.status(404).json({
        success: false,
        message: "Appointment not found."
      });
    }

    const appointment = appointments[0];
    const fee = Number(appointment.appointment_fee);

    const [coupons] = await db.query(
      `SELECT *
       FROM coupons
       WHERE UPPER(coupon_code) = UPPER(?)
       AND is_active = 1
       AND start_date <= NOW()
       AND expiry_date >= NOW()
       LIMIT 1`,
      [String(coupon_code).trim()]
    );

    if (!coupons.length) {
      return res.status(400).json({
        success: false,
        message: "Invalid or expired coupon."
      });
    }

    const coupon = coupons[0];

    if (fee < Number(coupon.minimum_amount || 0)) {
      return res.status(400).json({
        success: false,
        message: `Minimum booking amount is ₹${coupon.minimum_amount}.`
      });
    }

    const [usage] = await db.query(
      `SELECT COUNT(*) AS total
       FROM coupon_redemptions
       WHERE coupon_id = ?
       AND whatsapp_number = ?
       AND status = 'USED'`,
      [coupon.id, appointment.whatsapp_number]
    );

    if (coupon.per_user_limit !== null &&
        Number(usage[0].total) >= Number(coupon.per_user_limit)) {
      return res.status(400).json({
        success: false,
        message: "You have already used this coupon."
      });
    }

    if (coupon.total_usage_limit !== null &&
        Number(coupon.used_count) >= Number(coupon.total_usage_limit)) {
      return res.status(400).json({
        success: false,
        message: "Coupon usage limit has been reached."
      });
    }

    const discount = calculateDiscount(coupon, fee);
    const payable = Number((fee - discount).toFixed(2));

    return res.json({
      success: true,
      message: "Coupon applied successfully.",
      data: {
        couponId: coupon.id,
        couponCode: coupon.coupon_code,
        appointmentFee: fee,
        discountAmount: discount,
        payableAmount: payable
      }
    });

  } catch (error) {
    console.error("VALIDATE COUPON ERROR:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to validate coupon."
    });
  }
};
