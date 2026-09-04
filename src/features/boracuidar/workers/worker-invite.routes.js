import { Router } from "express";
import { requireFirebaseAuth } from "../../../middleware/firebase-auth.js";
import { createWorkerInvitationController } from "./worker-invite.controller.js";
import { completeWorkerInvitationController } from "./worker-invite.controller.js";

const router = Router();
router.use(requireFirebaseAuth);
router.post("/invitations", createWorkerInvitationController);
router.post("/invitations/:token/complete", completeWorkerInvitationController);
export default router;
