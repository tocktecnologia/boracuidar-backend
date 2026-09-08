import { Router } from "express";
import { requireFirebaseAuth } from "../../../middleware/firebase-auth.js";
import { 
  checkForcedOnboardingEmailController,
  finalizeOnboardingController,
  forceCreateOnboardingController,
  saveProgressController,
  getProgressController
} from "./onboarding.controller.js";

const router = Router();

// Apply auth middleware to all routes in this file
router.use(requireFirebaseAuth);

router.post("/finalize", finalizeOnboardingController);
router.post("/progress", saveProgressController);
router.get("/progress", getProgressController);
router.post("/admin/check-email", checkForcedOnboardingEmailController);
router.post("/admin/force-create", forceCreateOnboardingController);

export default router;
