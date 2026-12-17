import crypto from "crypto";
import Razorpay from "razorpay";
import { db } from "../config/db.js";

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET,
});

const calculateDiscount = (coupon, fee) => {
  let discount = 0;

  if (coupon.discount_type === "PERCENTAGE") {
    discount = (fee * Number(coupon.discount_value)) / 100;
  } else {
    discount = Number(coupon.discount_value);
  }

  if (coupon.max_discount !== null && coupon.max_discount !== undefined) {
    discount = Math.min(discount, Number(coupon.max_discount));
  }

  return Number(Math.min(discount, fee).toFixed(2));
};

const safeCompareHex = (first, second) => {
  if (!first || !second || !/^[0-9a-f]+$/i.test(first) || !/^[0-9a-f]+$/i.test(second)) {
    return false;
  }

  const a = Buffer.from(first, "hex");
  const b = Buffer.from(second, "hex");

  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

export const createOrderWithCoupon = async (req, res) => {
  const connection = await db.getConnection();

  try {
    const { appointmentId, coupon_code } = req.body;

    await connection.beginTransaction();

    const [appointments] = await connection.execute(
      `SELECT * FROM appointments
             WHERE id = ? FOR UPDATE`,
      [appointmentId],
    );
    console.log("Appointments fetched:", appointments);
    if (!appointments.length) {
      throw new Error("Appointment not found");
    }

    const appointment = appointments[0];
    console.log("Appointment details:", appointment);
    const bookingAmount = Number(appointment.appointment_fee);
    console.log("Booking amount:", bookingAmount);

    let coupon = null;
    let discountAmount = 0;
    let couponId = null;

    if (coupon_code) {
      const [coupons] = await connection.execute(
        `SELECT * FROM coupons
                 WHERE coupon_code = ?
                 AND is_active = 1
                 FOR UPDATE`,
        [coupon_code.trim().toUpperCase()],
      );
      console.log("Coupons fetched:", coupons);
      if (!coupons.length) {
        throw new Error("Invalid coupon");
      }

      coupon = coupons[0];

      const now = new Date();

      if (now < new Date(coupon.start_date) || now > new Date(coupon.expiry_date)) {
        throw new Error("Coupon expired or not yet active");
      }

      if (bookingAmount < Number(coupon.minimum_amount)) {
        throw new Error("Minimum booking amount not satisfied");
      }

      if (
        coupon.total_usage_limit !== null &&
        Number(coupon.used_count) >= Number(coupon.total_usage_limit)
      ) {
        throw new Error("Coupon usage limit reached");
      }

      const [usage] = await connection.execute(
        `SELECT COUNT(*) AS total
                 FROM coupon_redemptions
                 WHERE coupon_id = ?
                 AND patient_id = ?
                 AND status IN ('PENDING','USED')`,
        [coupon.id, appointment.patient_id],
      );
      console.log("Coupon usage fetched:", usage);
      if (Number(usage[0].total) >= Number(coupon.per_user_limit)) {
        throw new Error("Coupon usage limit reached for this patient");
      }

      if (coupon.discount_type === "PERCENTAGE") {
        discountAmount = (bookingAmount * Number(coupon.discount_value)) / 100;

        if (coupon.max_discount !== null) {
          discountAmount = Math.min(discountAmount, Number(coupon.max_discount));
        }
      } else {
        discountAmount = Number(coupon.discount_value);
      }
      console.log("Calculated discount amount:", discountAmount);
      discountAmount = Number(Math.min(bookingAmount, discountAmount).toFixed(2));
      console.log("Final discount amount after min check:", discountAmount);

      couponId = coupon.id;
    }

    const payableAmount = Number((bookingAmount - discountAmount).toFixed(2));

    if (payableAmount <= 0) {
      throw new Error("Invalid payment amount");
    }

    // Create Razorpay order using SERVER calculated amount
    const order = await razorpay.orders.create({
      amount: Math.round(payableAmount * 100),
      currency: "INR",
      receipt: `appointment_${appointmentId}`,
    });

    // Save appointment payment details
    await connection.execute(
      `UPDATE appointments SET
                coupon_id = ?,
                coupon_code = ?,
                discount_amount = ?,
                payable_amount = ?
             WHERE id = ?`,
      [couponId, coupon?.coupon_code || null, discountAmount, payableAmount, appointmentId],
    );

    // Save appointment payment details
    await connection.execute(
      `UPDATE appointment_payments SET
                razorpay_order_id = ?,
                payment_status = 'PENDING'
             WHERE id = ?`,
      [order.id, appointmentId],
    );

    if (coupon) {
      // A new order replaces an earlier pending redemption
      await connection.execute(
        `UPDATE coupon_redemptions
                 SET status = 'CANCELLED'
                 WHERE appointment_id = ?
                 AND status = 'PENDING'`,
        [appointmentId],
      );

      await connection.execute(
        `INSERT INTO coupon_redemptions
                (coupon_id, appointment_id, patient_id,
                 booking_amount, discount_amount, status)
                VALUES (?, ?, ?, ?, ?, 'PENDING')`,
        [couponId, appointmentId, appointment.patient_id, bookingAmount, discountAmount],
      );
    }

    await connection.commit();

    return res.json({
      success: true,
      data: {
        razorpayKeyId: process.env.RAZORPAY_KEY_ID,
        razorpayOrderId: order.id,
        paymentAmount: payableAmount,
        bookingAmount,
        discountAmount,
        couponCode: coupon?.coupon_code || null,
      },
    });
  } catch (error) {
    await connection.rollback();

    return res.status(400).json({
      success: false,
      message: error.message,
    });
  } finally {
    connection.release();
  }
};

export const createPaymentOrder = async (req, res) => {
  let connection;
  let transactionStarted = false;

  try {
    const { appointmentId, coupon_code } = req.body;

    if (!appointmentId) {
      return res.status(400).json({
        success: false,
        message: "Appointment ID is required.",
      });
    }

    console.log("coupon_code at payment controller:", coupon_code);
    connection = await db.getConnection();

    await connection.beginTransaction();
    transactionStarted = true;

    const [appointments] = await connection.query(
      `SELECT id, whatsapp_number, appointment_fee
       FROM appointments
       WHERE id = ?
       LIMIT 1
       FOR UPDATE`,
      [appointmentId],
    );

    if (!appointments.length) {
      await connection.rollback();
      transactionStarted = false;

      return res.status(404).json({
        success: false,
        message: "Appointment not found.",
      });
    }
    console.log("Appointments fetched:", appointments);
    const appointment = appointments[0];
    console.log("Appointment details:", appointment);
    const fee = Number(appointment.appointment_fee);
    console.log("Appointment fee:", fee);
    if (!Number.isFinite(fee) || fee <= 0) {
      await connection.rollback();
      transactionStarted = false;

      return res.status(400).json({
        success: false,
        message: "Invalid appointment fee.",
      });
    }

    const [existingPayments] = await connection.query(
      `SELECT id, payment_status
       FROM appointment_payments
       WHERE appointment_id = ?
       LIMIT 1
       FOR UPDATE`,
      [appointmentId],
    );

    if (existingPayments.length && existingPayments[0].payment_status === "CAPTURED") {
      await connection.rollback();
      transactionStarted = false;

      return res.status(400).json({
        success: false,
        message: "Appointment payment is already completed.",
      });
    }

    let couponId = null;
    let couponCode = null;
    let discount = 0;

    if (coupon_code && String(coupon_code).trim()) {
      couponCode = String(coupon_code).trim().toUpperCase();

      const [coupons] = await connection.query(
        `SELECT *
         FROM coupons
         WHERE UPPER(coupon_code) = ?
         AND is_active = 1
         AND start_date <= NOW()
         AND expiry_date >= NOW()
         LIMIT 1
         FOR UPDATE`,
        [couponCode],
      );

      if (!coupons.length) {
        await connection.rollback();
        transactionStarted = false;

        return res.status(400).json({
          success: false,
          message: "Invalid or expired coupon.",
        });
      }

      const coupon = coupons[0];
      couponId = coupon.id;

      if (fee < Number(coupon.minimum_amount || 0)) {
        await connection.rollback();
        transactionStarted = false;

        return res.status(400).json({
          success: false,
          message: "Minimum booking amount is not met.",
        });
      }

      // Count previously completed uses by this mobile number.
      const [userUsage] = await connection.query(
        `SELECT COUNT(*) AS total
         FROM coupon_redemptions
         WHERE coupon_id = ?
         AND whatsapp_number = ?
         AND status = 'USED'`,
        [couponId, appointment.whatsapp_number],
      );

      if (
        coupon.per_user_limit !== null &&
        Number(userUsage[0].total) >= Number(coupon.per_user_limit)
      ) {
        await connection.rollback();
        transactionStarted = false;

        return res.status(400).json({
          success: false,
          message: "You have already used this coupon.",
        });
      }

      if (
        coupon.total_usage_limit !== null &&
        Number(coupon.used_count) >= Number(coupon.total_usage_limit)
      ) {
        await connection.rollback();
        transactionStarted = false;

        return res.status(400).json({
          success: false,
          message: "Coupon usage limit has been reached.",
        });
      }

      discount = calculateDiscount(coupon, fee);
    }

    const payableAmount = Number((fee - discount).toFixed(2));

    if (payableAmount <= 0) {
      await connection.rollback();
      transactionStarted = false;

      return res.status(400).json({
        success: false,
        message: "Payable amount must be greater than zero.",
      });
    }

    // Razorpay amount is always calculated on the server.
    const order = await razorpay.orders.create({
      amount: Math.round(payableAmount * 100),
      currency: "INR",
      receipt: `appointment_${appointmentId}_${Date.now()}`,
      notes: {
        appointmentId: String(appointmentId),
        couponCode: couponCode || "",
      },
    });

    await connection.query(
      `UPDATE appointments
       SET coupon_id = ?,
           coupon_code = ?,
           discount_amount = ?,
           payable_amount = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [couponId, couponCode, discount, payableAmount, appointmentId],
    );

    if (existingPayments.length) {
      await connection.query(
        `UPDATE appointment_payments
         SET razorpay_order_id = ?,
             razorpay_payment_id = NULL,
             razorpay_signature = NULL,
             amount = ?,
             currency = 'INR',
             payment_status = 'PENDING',
             payment_method = NULL,
             failure_reason = NULL,
             updated_at = CURRENT_TIMESTAMP
         WHERE appointment_id = ?`,
        [order.id, payableAmount, appointmentId],
      );
    } else {
      await connection.query(
        `INSERT INTO appointment_payments
         (appointment_id, razorpay_order_id, amount,
          currency, payment_status)
         VALUES (?, ?, ?, 'INR', 'PENDING')`,
        [appointmentId, order.id, payableAmount],
      );
    }

    // Cancel any older pending coupon reservation for this appointment.
    await connection.query(
      `UPDATE coupon_redemptions
       SET status = 'CANCELLED',
           updated_at = CURRENT_TIMESTAMP
       WHERE appointment_id = ?
       AND status = 'PENDING'`,
      [appointmentId],
    );

    if (couponId) {
      await connection.query(
        `INSERT INTO coupon_redemptions
         (coupon_id, appointment_id, whatsapp_number,
          booking_amount, discount_amount, status)
         VALUES (?, ?, ?, ?, ?, 'PENDING')
         ON DUPLICATE KEY UPDATE
           whatsapp_number = VALUES(whatsapp_number),
           booking_amount = VALUES(booking_amount),
           discount_amount = VALUES(discount_amount),
           status = 'PENDING',
           updated_at = CURRENT_TIMESTAMP`,
        [couponId, appointmentId, appointment.whatsapp_number, fee, discount],
      );
    }

    await connection.commit();
    transactionStarted = false;

    // return res.status(201).json({
    //   success: true,
    //   message: "Payment order created.",
    //   data: {
    //     appointmentId,
    //     orderId: order.id,
    //     keyId: process.env.RAZORPAY_KEY_ID,
    //     amount: payableAmount,
    //     currency: "INR",
    //     appointmentFee: fee,
    //     couponCode,
    //     discountAmount: discount,
    //     payableAmount,
    //   },
    // });
    return res.status(201).json({
      success: true,
      message: "Payment order created.",
      data: {
        appointmentId,

        razorpayKeyId: process.env.RAZORPAY_KEY_ID,
        razorpayOrderId: order.id,

        paymentAmount: payableAmount,
        razorpayAmount: order.amount,

        currency: "INR",

        bookingAmount: fee,
        appointmentFee: fee,

        couponCode,
        coupon_code: couponCode,

        discountAmount: discount,
        payableAmount: payableAmount,
      },
    });
  } catch (error) {
    if (connection && transactionStarted) {
      await connection.rollback();
    }

    console.error("CREATE PAYMENT ORDER ERROR:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to create payment order.",
    });
  } finally {
    if (connection) connection.release();
  }
};

//VERIFY RAZORPAY PAYMENT
// export const verifyPayment = async (req, res) => {
//   let connection;
//   let transactionStarted = false;

//   try {
//     const {
//       appointmentId,
//       razorpay_order_id,
//       razorpay_payment_id,
//       razorpay_signature
//     } = req.body;

//     if (!appointmentId || !razorpay_order_id ||
//         !razorpay_payment_id || !razorpay_signature) {
//       return res.status(400).json({
//         success: false,
//         message: "Payment verification data is incomplete."
//       });
//     }

//     const generatedSignature = crypto
//       .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
//       .update(`${razorpay_order_id}|${razorpay_payment_id}`)
//       .digest("hex");

//     if (!safeCompareHex(generatedSignature, razorpay_signature)) {
//       await db.query(
//         `UPDATE appointment_payments
//          SET payment_status = 'FAILED',
//              failure_reason = 'Invalid payment signature',
//              updated_at = CURRENT_TIMESTAMP
//          WHERE appointment_id = ?
//          AND razorpay_order_id = ?`,
//         [appointmentId, razorpay_order_id]
//       );

//       return res.status(400).json({
//         success: false,
//         message: "Payment verification failed."
//       });
//     }

//     // Confirm payment details directly with Razorpay.
//     const payment = await razorpay.payments.fetch(razorpay_payment_id);

//     if (payment.order_id !== razorpay_order_id ||
//         payment.currency !== "INR" ||
//         payment.status !== "captured") {
//       return res.status(400).json({
//         success: false,
//         message: "Payment is not captured or does not match the order."
//       });
//     }

//     connection = await db.getConnection();
//     await connection.beginTransaction();
//     transactionStarted = true;

//     const [payments] = await connection.query(
//       `SELECT *
//        FROM appointment_payments
//        WHERE appointment_id = ?
//        AND razorpay_order_id = ?
//        LIMIT 1
//        FOR UPDATE`,
//       [appointmentId, razorpay_order_id]
//     );

//     if (!payments.length) {
//       await connection.rollback();
//       transactionStarted = false;

//       return res.status(404).json({
//         success: false,
//         message: "Payment record not found."
//       });
//     }

//     const [appointments] = await connection.query(
//       `SELECT id, payable_amount
//        FROM appointments
//        WHERE id = ?
//        LIMIT 1
//        FOR UPDATE`,
//       [appointmentId]
//     );

//     if (!appointments.length) {
//       await connection.rollback();
//       transactionStarted = false;

//       return res.status(404).json({
//         success: false,
//         message: "Appointment not found."
//       });
//     }

//     const expectedAmount = Math.round(
//       Number(appointments[0].payable_amount) * 100
//     );

//     if (Number(payment.amount) !== expectedAmount ||
//         Number(payments[0].amount) !== Number(appointments[0].payable_amount)) {
//       await connection.rollback();
//       transactionStarted = false;

//       return res.status(400).json({
//         success: false,
//         message: "Payment amount does not match appointment amount."
//       });
//     }

//     // Update only if it has not already been captured.
//     if (payments[0].payment_status !== "CAPTURED") {
//       await connection.query(
//         `UPDATE appointment_payments
//          SET razorpay_payment_id = ?,
//              razorpay_signature = ?,
//              payment_status = 'CAPTURED',
//              payment_method = ?,
//              failure_reason = NULL,
//              updated_at = CURRENT_TIMESTAMP
//          WHERE id = ?`,
//         [
//           razorpay_payment_id,
//           razorpay_signature,
//           payment.method || null,
//           payments[0].id
//         ]
//       );

//       // Mark coupon as used only after successful payment.
//       const [redemptions] = await connection.query(
//         `SELECT id, coupon_id
//          FROM coupon_redemptions
//          WHERE appointment_id = ?
//          AND status = 'PENDING'
//          LIMIT 1
//          FOR UPDATE`,
//         [appointmentId]
//       );

//       if (redemptions.length) {
//         await connection.query(
//           `UPDATE coupon_redemptions
//            SET status = 'USED',
//                updated_at = CURRENT_TIMESTAMP
//            WHERE id = ?`,
//           [redemptions[0].id]
//         );

//         await connection.query(
//           `UPDATE coupons
//            SET used_count = used_count + 1,
//                updated_at = CURRENT_TIMESTAMP
//            WHERE id = ?`,
//           [redemptions[0].coupon_id]
//         );
//       }
//     }

//     await connection.commit();
//     transactionStarted = false;

//     return res.json({
//       success: true,
//       message: "Payment verified successfully.",
//       data: {
//         appointmentId,
//         paymentId: razorpay_payment_id,
//         orderId: razorpay_order_id,
//         paymentStatus: "CAPTURED"
//       }
//     });

//   } catch (error) {
//     if (connection && transactionStarted) {
//       await connection.rollback();
//     }

//     console.error("VERIFY PAYMENT ERROR:", error);

//     return res.status(500).json({
//       success: false,
//       message: "Unable to verify payment."
//     });
//   } finally {
//     if (connection) connection.release();
//   }
// };

// VERIFY RAZORPAY PAYMENT AND REDEEM COUPON

export const verifyPayment = async (req, res) => {
  const connection = await db.getConnection();

  try {
    const { appointmentId, razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

    const generatedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest("hex");

    if (
      generatedSignature.length !== razorpay_signature.length ||
      !crypto.timingSafeEqual(Buffer.from(generatedSignature), Buffer.from(razorpay_signature))
    ) {
      throw new Error("Invalid payment signature");
    }

    // Also verify payment status with Razorpay
    const payment = await razorpay.payments.fetch(razorpay_payment_id);

    if (payment.order_id !== razorpay_order_id || payment.status !== "captured") {
      throw new Error("Payment is not captured");
    }

    await connection.beginTransaction();

    const [appointments] = await connection.execute(
      `SELECT * FROM appointments
             WHERE id = ? FOR UPDATE`,
      [appointmentId],
    );

    if (!appointments.length) {
      throw new Error("Appointment not found");
    }

    const appointment = appointments[0];

    if (appointment.razorpay_order_id !== razorpay_order_id) {
      throw new Error(
        "Your Order does not match appointment appointment.razorpay_order_id" +
          appointment.razorpay_order_id +
          ";razorpay_order_id" +
          razorpay_order_id,
      );
    }

    if (appointment.payment_status === "PAID") {
      await connection.commit();

      return res.json({
        success: true,
        message: "Payment already verified",
      });
    }

    await connection.execute(
      `UPDATE appointments SET
                razorpay_payment_id = ?,
                payment_status = 'PAID'
             WHERE id = ?`,
      [razorpay_payment_id, appointmentId],
    );

    await connection.execute(
      `UPDATE coupon_redemptions
             SET status = 'USED'
             WHERE appointment_id = ?
             AND status = 'PENDING'`,
      [appointmentId],
    );

    if (appointment.coupon_id) {
      await connection.execute(
        `UPDATE coupons
                 SET used_count = used_count + 1
                 WHERE id = ?`,
        [appointment.coupon_id],
      );
    }

    await connection.commit();

    return res.json({
      success: true,
      message: "Payment verified successfully",
    });
  } catch (error) {
    await connection.rollback();

    return res.status(400).json({
      success: false,
      message: error.message,
    });
  } finally {
    connection.release();
  }
};

// export const verifyPaymentAfterAppointment = async (req, res) => {
//   const connection = await db.getConnection();

//   try {
//     const { appointmentId, razorpay_order_id, razorpay_payment_id } = req.body;
//     if (!appointmentId || !razorpay_order_id) {
//       throw new Error("appointmentId and razorpay_order_id are required");
//     }

//     const generatedSignature = crypto
//       .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
//       .update(`${razorpay_order_id}|${razorpay_payment_id}`)
//       .digest("hex");

//     if (
//       generatedSignature.length !== razorpay_signature.length ||
//       !crypto.timingSafeEqual(Buffer.from(generatedSignature), Buffer.from(razorpay_signature))
//     ) {
//       throw new Error("Invalid payment signature");
//     }

//     // Also verify payment status with Razorpay
//     const payment = await razorpay.payments.fetch(razorpay_payment_id);

//     if (payment.order_id !== razorpay_order_id || payment.status !== "captured") {
//       throw new Error("Payment is not captured");
//     }

//     await connection.beginTransaction();

//     const [appointments] = await connection.execute(
//       `SELECT * FROM appointments
//              WHERE id = ? FOR UPDATE`,
//       [appointmentId],
//     );

//     if (!appointments.length) {
//       throw new Error("Appointment not found");
//     }

//     const appointment = appointments[0];

//     if (appointment.razorpay_order_id !== razorpay_order_id) {
//       throw new Error("Order does not match appointment");
//     }

//     if (appointment.payment_status === "PAID") {
//       await connection.commit();

//       return res.json({
//         success: true,
//         message: "Payment already verified",
//       });
//     }

//     await connection.execute(
//       `UPDATE appointments SET
//                 razorpay_payment_id = ?,
//                 payment_status = 'PAID'
//              WHERE id = ?`,
//       [razorpay_payment_id, appointmentId],
//     );

//     await connection.execute(
//       `UPDATE coupon_redemptions
//              SET status = 'USED'
//              WHERE appointment_id = ?
//              AND status = 'PENDING'`,
//       [appointmentId],
//     );

//     if (appointment.coupon_id) {
//       await connection.execute(
//         `UPDATE coupons
//                  SET used_count = used_count + 1
//                  WHERE id = ?`,
//         [appointment.coupon_id],
//       );
//     }

//     await connection.commit();

//     return res.json({
//       success: true,
//       message: "Payment verified successfully",
//     });
//   } catch (error) {
//     await connection.rollback();

//     return res.status(400).json({
//       success: false,
//       message: error.message,
//     });
//   } finally {
//     connection.release();
//   }
// };

export const verifyPaymentAfterAppointment = async (req, res) => {
  const connection = await db.getConnection();

  try {
    const { appointmentId, razorpay_order_id } = req.body;

    if (!appointmentId || !razorpay_order_id) {
      throw new Error("appointmentId and razorpay_order_id are required");
    }

    // Fetch all payment attempts associated with this order_id
    const paymentsResponse = await razorpay.orders.fetchPayments(razorpay_order_id);
    const payments = paymentsResponse.items || [];

    // Look for a captured payment
    const capturedPayment = payments.find((p) => p.status === "captured");

    if (!capturedPayment) {
      // Optional: inspect latest status (e.g., 'failed', 'authorized', 'created')
      const latestStatus = payments[0]?.status || "unpaid";
      return res.status(400).json({
        success: false,
        status: latestStatus,
        message: `Payment not captured yet (current status: ${latestStatus})`,
      });
    }

    // capturedPayment.id gives you the razorpay_payment_id (e.g., "pay_...")
    const razorpay_payment_id = capturedPayment.id;

    // --- Proceed with your DB transaction ---
    await connection.beginTransaction();

    const [appointments] = await connection.execute(
      `SELECT * FROM appointment_payments WHERE appointment_id = ? FOR UPDATE`,
      [appointmentId],
    );
    //console.log("appointment_payments:", appointments);
    //console.log("appointment_payments.length:", appointments.length);
    // if (!appointments.length) {
    //   throw new Error("Appointment not found");
    // }
    console.log("aaaaaaaaaaaaa");
    const appointment = appointments[0];
    console.log("appointment:", appointment);

    if (appointment.razorpay_order_id !== razorpay_order_id) {
      //throw new Error("Order does not match appointment");
      throw new Error(
        "Your Order does not match appointment appointment.razorpay_order_id" +
          appointment.razorpay_order_id +
          ";razorpay_order_id" +
          razorpay_order_id,
      );
    }
    /*Your Order does not match appointment 
appointment.razorpay_order_idundefined;
razorpay_order_idorder_UD0dEzGuTi2HKW*/
    if (appointment.payment_status === "CAPTURED") {
      await connection.commit();
      //return res.json({ success: true, message: "Payment already verified" });
      return res.json({
        success: true,
        status: "CAPTURED",
        paymentId: appointment.razorpay_payment_id,
        message: "Payment already verified",
      });
    }

    await connection.execute(
      `UPDATE appointment_payments SET
        razorpay_payment_id = ?,
        payment_status = 'CAPTURED'
       WHERE appointment_id = ?`,
      [razorpay_payment_id, appointmentId],
    );

    await connection.commit();

    return res.json({
      success: true,
      paymentId: razorpay_payment_id,
      message: "Payment verified successfully",
    });
  } catch (error) {
    await connection.rollback();
    return res.status(400).json({
      success: false,
      message: error.message,
    });
  } finally {
    connection.release();
  }
};

/*
GET PAYMENT STATUS
*/
export const getPaymentStatus = async (req, res) => {
  try {
    const { appointmentId } = req.params;

    const [payments] = await db.query(
      `SELECT id, appointment_id, razorpay_order_id,
              razorpay_payment_id, amount, currency,
              payment_status, payment_method, failure_reason,
              created_at, updated_at
       FROM appointment_payments
       WHERE appointment_id = ?
       ORDER BY id DESC
       LIMIT 1`,
      [appointmentId],
    );

    if (!payments.length) {
      return res.status(404).json({
        success: false,
        message: "Payment record not found.",
      });
    }

    return res.json({
      success: true,
      data: payments[0],
    });
  } catch (error) {
    console.error("GET PAYMENT STATUS ERROR:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to get payment status.",
    });
  }
};

/*
RAZORPAY WEBHOOK
*/
export const razorpayWebhook = async (req, res) => {
  let connection;

  try {
    const webhookSignature = req.headers["x-razorpay-signature"];

    if (!webhookSignature || !req.rawBody) {
      return res.status(400).json({
        success: false,
        message: "Webhook signature or raw body missing.",
      });
    }

    const expectedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET)
      .update(req.rawBody)
      .digest("hex");

    if (!safeCompareHex(expectedSignature, webhookSignature)) {
      return res.status(400).json({
        success: false,
        message: "Invalid webhook signature.",
      });
    }

    const event = req.body.event;
    const payment = req.body?.payload?.payment?.entity;

    if (!payment || !payment.order_id) {
      return res.json({ success: true });
    }

    if (event === "payment.captured") {
      connection = await db.getConnection();
      await connection.beginTransaction();

      const [rows] = await connection.query(
        `SELECT ap.id, ap.appointment_id, ap.amount,
                ap.payment_status, a.payable_amount
         FROM appointment_payments ap
         INNER JOIN appointments a ON a.id = ap.appointment_id
         WHERE ap.razorpay_order_id = ?
         LIMIT 1
         FOR UPDATE`,
        [payment.order_id],
      );

      if (
        rows.length &&
        payment.currency === "INR" &&
        Number(payment.amount) === Math.round(Number(rows[0].payable_amount) * 100) &&
        Number(rows[0].amount) === Number(rows[0].payable_amount)
      ) {
        if (rows[0].payment_status !== "CAPTURED") {
          await connection.query(
            `UPDATE appointment_payments
             SET razorpay_payment_id = ?,
                 payment_status = 'CAPTURED',
                 payment_method = ?,
                 failure_reason = NULL,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [payment.id, payment.method || null, rows[0].id],
          );

          const [redemptions] = await connection.query(
            `SELECT id, coupon_id
             FROM coupon_redemptions
             WHERE appointment_id = ?
             AND status = 'PENDING'
             LIMIT 1
             FOR UPDATE`,
            [rows[0].appointment_id],
          );

          if (redemptions.length) {
            await connection.query(
              `UPDATE coupon_redemptions
               SET status = 'USED',
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`,
              [redemptions[0].id],
            );

            await connection.query(
              `UPDATE coupons
               SET used_count = used_count + 1,
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`,
              [redemptions[0].coupon_id],
            );
          }
        }
      }

      await connection.commit();
      connection.release();
      connection = null;
    } else if (event === "payment.failed") {
      await db.query(
        `UPDATE appointment_payments
         SET razorpay_payment_id = ?,
             payment_status = 'FAILED',
             payment_method = ?,
             failure_reason = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE razorpay_order_id = ?
         AND payment_status <> 'CAPTURED'`,
        [
          payment.id,
          payment.method || null,
          payment.error_description || "Payment failed",
          payment.order_id,
        ],
      );
    }

    return res.json({ success: true });
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error("WEBHOOK ROLLBACK ERROR:", rollbackError);
      }
      connection.release();
    }

    console.error("RAZORPAY WEBHOOK ERROR:", error);

    return res.status(500).json({
      success: false,
    });
  }
};
