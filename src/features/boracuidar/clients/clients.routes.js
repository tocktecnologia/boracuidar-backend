import { Router } from "express";
import { requireFirebaseAuth } from "../../../middleware/firebase-auth.js";
import {
  deleteClientAccountController,
  getClientProfileController,
  saveClientProfileController,
} from "./clients.controller.js";

const router = Router();
router.use(requireFirebaseAuth);
router.get("/me", getClientProfileController);
router.put("/me", saveClientProfileController);
router.delete("/me", deleteClientAccountController);
export default router;
