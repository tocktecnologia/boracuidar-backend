import { Router } from "express";
import {
  requestEmailCodeController,
  verifyEmailCodeController,
} from "./email-auth.controller.js";

const router = Router();

router.post("/email-code/send", requestEmailCodeController);
router.post("/email-code/verify", verifyEmailCodeController);

export default router;
