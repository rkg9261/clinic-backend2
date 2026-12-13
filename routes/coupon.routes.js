import  experss from "express";

import authMiddleware, { authorizeRoles } from "../middlewares/auth.middleware.js";
import { validateCoupon } from "../controllers/couponValidate.controller.js";

import {addCoupon,
    getCoupons,
    getCouponById,
    updateCoupon,
    deleteCoupon,
    searchCoupon} from "../controllers/coupon.controller.js"

const router  = experss.Router()

router.post("/validate", validateCoupon);

router.use(authMiddleware, authorizeRoles("CLINIC"));

router.post("/", addCoupon);
router.get("/",  getCoupons);
router.get("/search",  searchCoupon);
router.get("/:id",  getCouponById);
router.put("/:id",  updateCoupon);
router.delete("/:id", deleteCoupon);



export default router;