// Add Doctor
import { db } from "../config/db.js";
import {
    generateFileNumber,
    generatePatientCode,
    computePatientStats,
    fetchPatientByFile,
    getManagerBranchId
} from "../utils/patient.helpers.js";

//couopn fields
// couponCode: "",
// description: "",
// discountType: "",
// discountValue: "",
// maxDiscount: "",
// minimumAmount: "",
// startDate: "",
// expiryDate: "",
// totalUsageLimit: "",
// perUserLimit: "",
// usedCount: "",
// isActive: true,
// createdAt: "",
// updatedAt: "",
export const addCoupon = async (req, res) => {
    try {
        const { 
            couponCode,
            description,
            discountType,
            discountValue,
            maxDiscount,
            minimumAmount,
            startDate,
            expiryDate,
            totalUsageLimit,
            perUserLimit,
            usedCount,
            isActive
        } = req.body;

        const managerId = req.user.id;
        const branchId = await getManagerBranchId(managerId);

        if (!couponCode || !description || !discountType || !discountValue || !maxDiscount || !minimumAmount || !startDate || !expiryDate || !totalUsageLimit || !perUserLimit || !usedCount || !isActive) {
            return res.status(400).json({
                success: false,
                message: "All fields are required."
            });
        }

        if (!branchId) {
            return res.status(400).json({
                success: false,
                message: "Branch not assigned."
            });
        }

        // Check coupon already exists in the same branch
        const [exist] = await db.query(
            `SELECT id
             FROM coupons
             WHERE coupon_code = ? AND branch_id = ?`,
            [couponCode, branchId]
        );

        if (exist.length > 0) {
            return res.status(409).json({
                success: false,
                message: "Coupon already exists with this code."
            });
        }

        const [result] = await db.query(
            `INSERT INTO coupons
            (
                branch_id,
                coupon_code,
                description,
                discount_type,
                discount_value,
                max_discount,
                minimum_amount,
                start_date,
                expiry_date,
                total_usage_limit,
                per_user_limit,
                used_count,
                is_active,
                created_at,
                updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
            [
                branchId,
                couponCode,
                description,
                discountType,
                discountValue,
                maxDiscount,
                minimumAmount,
                startDate,
                expiryDate,
                totalUsageLimit,
                perUserLimit,
                usedCount,
                isActive
            ]
        );
        console.log("discountType:", discountType,couponCode);
        // Fetch newly created coupon
const [coupon] = await db.query(
    `SELECT
        id,
        branch_id,
        coupon_code,
        description,
        discount_type,
        discount_value,
        max_discount,
        minimum_amount,
        start_date,
        expiry_date,
        total_usage_limit,
        per_user_limit,
        used_count,
        is_active
     FROM coupons
     WHERE id = ?`,
    [result.insertId]
);

        return res.status(201).json({
            success: true,
            message: "Coupon added successfully.",
            data: coupon[0]
        });

    } catch (error) {
        console.error(error);

        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

// Get All Coupons url: /api/coupons
export const getCoupons = async (req, res) => {
    try {
        const managerId = req.user.id;
        const branchId = await getManagerBranchId(managerId);

        if (!branchId) {
            return res.status(400).json({
                success: false,
                message: "Branch not assigned."
            });
        }

        const [coupons] = await db.query(
            `SELECT
                id,
                branch_id,
                coupon_code,
                description,
                discount_type,
                discount_value,
                max_discount,
                minimum_amount,
                start_date,
                expiry_date,
                total_usage_limit,
                per_user_limit,
                used_count,
                is_active,
                created_at,
                updated_at
            FROM coupons
            WHERE branch_id = ?
            ORDER BY created_at DESC`,
            [branchId]
        );

        return res.status(200).json({
            success: true,
            count: coupons.length,
            data: coupons
        });

    } catch (error) {
        console.error(error);
        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};


export const getCouponById = async (req, res) => {
    try {
        const { id } = req.params;

        const managerId = req.user.id;
        const branchId = await getManagerBranchId(managerId);

        const [coupon] = await db.query(
            `SELECT
                id,
                branch_id,
                coupon_code,
                description,
                discount_type,
                discount_value,
                max_discount,
                minimum_amount,
                start_date,
                expiry_date,
                total_usage_limit,
                per_user_limit,
                used_count,
                is_active,
                created_at,
                updated_at
            FROM coupons
            WHERE id = ? AND branch_id = ?`,
            [id, branchId]
        );

        if (coupon.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Coupon not found."
            });
        }

        return res.status(200).json({
            success: true,
            data: coupon[0]
        });

    } catch (error) {
        console.error(error);
        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};


export const updateCoupon = async (req, res) => {
    try {
        const { id } = req.params;

        const {
            couponCode,
            description,
            discountType,
            discountValue,
            maxDiscount,
            minimumAmount,
            startDate,
            expiryDate,
            totalUsageLimit,
            perUserLimit,
            usedCount,
            isActive
        } = req.body;

        const managerId = req.user.id;
        const branchId = await getManagerBranchId(managerId);

        if (!couponCode || !description || !discountType || !discountValue || !maxDiscount || !minimumAmount || !startDate || !expiryDate || !totalUsageLimit || !perUserLimit || !usedCount || !isActive) {
            return res.status(400).json({
                success: false,
                message: "All fields are required."
            });
        }

        const [coupon] = await db.query(
            `SELECT id
            FROM coupons
            WHERE id = ? AND branch_id = ?`,
            [id, branchId]
        );

        if (coupon.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Coupon not found."
            });
        }

        const [exist] = await db.query(
            `SELECT id
            FROM coupons
            WHERE coupon_code = ?
            AND branch_id = ?
            AND id <> ?`,
            [couponCode, branchId, id]
        );  

        if (exist.length > 0) {
            return res.status(409).json({
                success: false,
                message: "Coupon already exists with this coupon code."
            });
        }

        await db.query(
            `UPDATE coupons
            SET
                coupon_code = ?,
                description = ?,
                discount_type = ?,
                discount_value = ?,
                max_discount = ?,
                minimum_amount = ?,
                start_date = ?,
                expiry_date = ?,
                total_usage_limit = ?,
                per_user_limit = ?,
                used_count = ?,
                is_active = ?,
                updated_at = NOW()
            WHERE id = ? AND branch_id = ?`,
            [
                couponCode,
                description,
                discountType,
                discountValue,
                maxDiscount,
                minimumAmount,
                startDate,
                expiryDate,
                totalUsageLimit,
                perUserLimit,
                usedCount,
                isActive,
                id,
                branchId
            ]
        );

        const [updatedCoupon] = await db.query(
            `SELECT
                id,
                coupon_code,
                description,
                discount_type,
                discount_value,
                max_discount,
                minimum_amount,
                start_date,
                expiry_date,
                total_usage_limit,
                per_user_limit,
                used_count,
                is_active,
                created_at,
                updated_at
            FROM coupons
            WHERE id = ?`,
            [id]
        );

        return res.status(200).json({
            success: true,
            message: "Coupon updated successfully.",
            data: updatedCoupon[0]
        });
        

    } catch (error) {
        console.error(error);
        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};


export const deleteCoupon = async (req, res) => {
    try {
        const { id } = req.params;

        const managerId = req.user.id;
        const branchId = await getManagerBranchId(managerId);

        const [coupon] = await db.query(
            `SELECT id
            FROM coupons
            WHERE id = ? AND branch_id = ?`,
            [id, branchId]
        );

        if (coupon.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Coupon not found."
            });
        }

        await db.query(
            `DELETE FROM coupons
            WHERE id = ? AND branch_id = ?`,
            [id, branchId]
        );

        return res.status(200).json({
            success: true,
            message: "Coupon deleted successfully."
        });

    } catch (error) {
        console.error(error);
        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};


export const searchCoupon = async (req, res) => {
    try {
        const { keyword = "" } = req.query;

        const managerId = req.user.id;
        const branchId = await getManagerBranchId(managerId);

        const [coupons] = await db.query(
            `SELECT
                id,
                branch_id,
                coupon_code,
                description,
                discount_type,
                discount_value,
                max_discount,
                minimum_amount,
                start_date,
                expiry_date,
                total_usage_limit,
                per_user_limit,
                used_count,
                is_active,
                created_at,
                updated_at
            FROM coupons
            WHERE branch_id = ?
            AND (
                coupon_code LIKE ?
                OR description LIKE ?
                OR coupon_code LIKE ?
            )
            ORDER BY coupon_code ASC`,
            [
                branchId,
                `%${keyword}%`,
                `%${keyword}%`,
                `%${keyword}%`
            ]
        );

        return res.status(200).json({
            success: true,
            count: coupons.length,
            data: coupons
        });

    } catch (error) {
        console.error(error);
        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};