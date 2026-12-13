import express from "express";
import cors from "cors";
import helmet from "helmet";
import path from "path";
import { connectDB } from "./config/db.js";
import authRoutes from "./routes/auth.routes.js";
import clinicRoutes from "./routes/clinic.routes.js";
import clinicOperationsRoutes from "./routes/manager.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import patientRoutes from "./routes/patient.routes.js";
import patientPortalRoutes from "./routes/patientPortal.routes.js";
import appointmentRoutes from "./routes/appointment.routes.js";
import serviceCategoryRoutes from "./routes/serviceCategory.routes.js";
import serviceSubCategoryRoutes from "./routes/serviceSubCategory.routes.js";
import serviceRoutes from "./routes/service.routes.js";
import prescriptionRoutes from "./routes/prescription.routes.js";
import prescriptionMasterRoutes from "./routes/prescriptionMaster.routes.js";
import doctorRoutes from "./routes/doctor.routes.js";

import weeklyScheduleRoutes from "./routes/weeklySchedule.routes.js";
//import weeklyScheduleRoutes from "./routes/weeklySchedule.routes.js";
import appointmentSettingsRoutes from "./routes/appointmentSettings.routes.js";
import blockedSlotRoutes from "./routes/blockedSlot.routes.js";
import appointmentLeaveRoutes from "./routes/appointmentLeave.routes.js";
import faqRoutes from "./routes/faq.routes.js";
import blogRoutes from "./routes/blog.routes.js";
//import paymentRoutes from "./routes/payment.routes.js";
import paymentRoutes, { razorpayWebhook } from "./routes/payment.routes.js";
import appointmentAvailabilityRoutes from "./routes/appointmentAvailability.routes.js";
import couponRoutes from "./routes/coupon.routes.js";


const app = express();
// --------------------------------------------------
// Security
// --------------------------------------------------

app.use(helmet());

// --------------------------------------------------
// CORS
// --------------------------------------------------
//const cors = require('cors');
// Define configuration options
const corsOptions = {
    origin: [
            'http://localhost:3000', 
            'http://localhost:5173',
            'https://thekapc.com', 
            'http://thekapc.com',
            'https://api2.thekapc.com',  // ADD THIS
            'http://api2.thekapc.com',   // ADD THIS (HTTP version)
            'https://www.thekapc.com',   // If you use www subdomain
            'http://www.thekapc.com'     // If you use www subdomain

            //   /\.thekapc\.com$/, // Allows any subdomain of thekapc.com
    ],
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'], // Added OPTIONS
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true
};

// Pass options into the middleware
app.use(cors(corsOptions));
// Remove app.options('*', cors()); - not needed with proper config
// app.use(cors({
//     origin: ["http://thekapc.com", "http://localhost:5173"],
//     credentials: true
// }));

// --------------------------------------------------
// Body Parser
// --------------------------------------------------


// Webhook must receive the raw body first.
app.post(
  "/api/payments/webhook",
  express.raw({ type: "application/json" }),
  (req, res, next) => {
    req.rawBody = req.body;

    try {
      req.body = JSON.parse(req.rawBody.toString("utf8"));
      next();
    } catch (error) {
      return res.status(400).json({
        success: false,
        message: "Invalid webhook JSON."
      });
    }
  },
  razorpayWebhook
);

app.use(
  "/api/payments/webhook",
  express.raw({
    type: "application/json"
  }),
  (req, res, next) => {
    req.rawBody = req.body;

    try {
      req.body = JSON.parse(
        req.body.toString()
      );
    } catch {
      req.body = {};
    }

    next();
  }
);

// Normal JSON APIs
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// --------------------------------------------------
// Static Files
// --------------------------------------------------
app.use("/uploads", express.static(path.join(process.cwd(), "uploads")));
app.use("/uploads/reports", express.static(path.join(process.cwd(), "uploads", "reports")));

// DB connect
//await connectDB();

// app.get("/", (req, res)=>{
//     res.send("api is running");
// })
app.get("/", (req, res) => {
    res.json({
        success: true,
        message: "Clinic API is running"
    });
});

app.use("/api/auth", authRoutes)
app.use("/api/clinics", clinicRoutes)
app.use("/api/clinicManage", clinicOperationsRoutes)
app.use("/api/admin", adminRoutes)
app.use("/api/clinic/patients", patientRoutes)
app.use("/api/patient", patientPortalRoutes)
app.use("/api/appointment", appointmentRoutes)
app.use("/api/service-categories", serviceCategoryRoutes)
app.use("/api/service-sub-categories", serviceSubCategoryRoutes)
app.use("/api/services", serviceRoutes)
app.use("/api/prescriptions", prescriptionRoutes)
app.use("/api/prescription-master", prescriptionMasterRoutes)
app.use("/api/doctor", doctorRoutes)
app.use("/api/coupon", couponRoutes);

app.use("/api/weekly-schedule", weeklyScheduleRoutes);
app.use("/api/appointment-settings", appointmentSettingsRoutes);
app.use("/api/blocked-slots", blockedSlotRoutes);
app.use("/api/appointment-leaves", appointmentLeaveRoutes);
app.use("/api/faqs", faqRoutes);
app.use("/api/blogs", blogRoutes);


app.use("/api/payments", paymentRoutes);
app.use("/api/appointment-availability", appointmentAvailabilityRoutes);



const PORT = process.env.PORT || 3000;//5000;
//app.listen(PORT, ()=>console.log("server is running on", PORT));
// app.listen(PORT, () => {
//     console.log(`Clinic API is running on port ${PORT}`);
// });


// DB connection + server startup
const startServer = async () => {
    try {
        await connectDB();

        const PORT = process.env.PORT || 3000;

        app.listen(PORT, () => {
            console.log(`Clinic API is running on port ${PORT}`);
        });
    } catch (error) {
        console.error("Failed to start server:", error);
        process.exit(1);
    }
};

startServer();