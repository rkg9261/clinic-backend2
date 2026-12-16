import bcrypt from "bcryptjs";
import { db } from "../config/db.js";
import {
  generateFileNumber,
  generatePatientCode,
  computePatientStats,
  fetchPatientByFile,
  getManagerBranchId,
  convertToMySQLTime,
} from "../utils/patient.helpers.js";
import { generatePatientPdfReport } from "../utils/pdfReport.service.js";
import { buildWhatsAppShareUrl, buildPatientIdShareMessage } from "../utils/whatsapp.helpers.js";
import { randomUUID } from "node:crypto";

const normalize = (v) => (v ? String(v).trim() : null);

export function createGuid({ uppercase = false, hyphens = true } = {}) {
  let id = randomUUID();
  if (!hyphens) id = id.replaceAll("-", "");
  if (uppercase) id = id.toUpperCase();
  return id;
}

export const createAppointmentByClinic = async (req, res) => {
  //#region getting parameters from body on api call
  const {
    name,
    age,
    gender,
    whatsapp_number,
    appointment_date,
    appointment_time,
    appointment_time_to,
    branch_id,
    appointment_fee,
    appointment_type,
    upi,
    cash,
    total,
  } = req.body;
  //#endregion

  // #region Basic validation
  // if (
  //   !name ||
  //   !age ||
  //   !gender ||
  //   !whatsapp_number ||
  //   !appointment_date ||
  //   !appointment_time ||
  //   !appointment_time_to ||
  //   !branch_id ||
  //   !appointment_fee ||
  //   !appointment_type ||
  //   !total
  // ) {
  //   return res.status(400).json({ error: "Missing required fields" });
  // }
  const isStandardAppointment = appointment_type !== "Standard";

  const hasMissingSchedule =
    !isStandardAppointment && (!appointment_date || !appointment_time || !appointment_time_to);

  if (
    !name ||
    !age ||
    !gender ||
    !whatsapp_number ||
    hasMissingSchedule ||
    !branch_id ||
    !appointment_fee ||
    !appointment_type ||
    !total
  ) {
    return res.status(400).json({ error: "Missing required fields" });
  }
  // return res
  //   .status(400)
  //   .json({ error: "Missing required fields" + appointment_type.toUpperCase() });
  if (total != appointment_fee) {
    return res.status(400).json({ error: "Payment Not Matched" });
  }
  //#endregion

  const appointment_time1 = convertToMySQLTime(appointment_time);
  const appointment_time_to1 = convertToMySQLTime(appointment_time_to);
  //const managerId = req.user.id;
  //const branchId = await getManagerBranchId(managerId);
  //const branchId = req.user?.id ?? null;
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const [result] = await db.query(
      `INSERT INTO appointments 
             (appointment_type, name, age, gender, whatsapp_number, appointment_date, appointment_time, appointment_time_to, clinic_id, appointment_fee) 
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        appointment_type.toUpperCase(),
        name,
        age,
        gender,
        whatsapp_number,
        appointment_date,
        appointment_time1,
        appointment_time_to1,
        branch_id,
        appointment_fee,
      ],
    );
    const appointmentId = result.insertId;
    const order_id = createGuid();
    console.log("order id:", order_id);
    // Example: insert a payment or audit/status row linked to the new appointment
    await connection.query(
      `INSERT INTO appointment_payments
      (appointment_id, razorpay_order_id, razorpay_payment_id, razorpay_signature, amount, cash, upi, payment_status, payment_method, failure_reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [appointmentId, order_id, "", "", 0, cash, upi, "CAPTURED", "clinic", ""],
    );
    await connection.commit();

    if (res)
      res.status(201).json({
        success: true,
        message: "Appointment booked successfully",
        appointmentId: result.insertId,
      });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "Failed to book appointment" });
  }
};
