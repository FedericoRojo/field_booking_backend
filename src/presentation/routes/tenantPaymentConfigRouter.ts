import { Router } from "express";
import { getPublicConfig } from "../controllers/tenantPaymentConfigController";

const router = Router();

// Public endpoint (no requireAuth needed)
router.get("/public", getPublicConfig);

export default router;
