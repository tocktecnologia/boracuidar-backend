import { admin, db } from "../../../config/firebase.js";
import { createClientsService } from "./clients.service.js";

const service = createClientsService({ db, auth: admin.auth() });

function handle(label, fallbackMessage, run) {
  return async (req, res) => {
    try {
      const data = await run(req);
      return res.status(200).json({ ok: true, data });
    } catch (error) {
      const status = error.statusCode ?? 500;
      if (status >= 500) console.error(`[${label}]`, error);
      return res.status(status).json({
        ok: false,
        message: status >= 500 ? fallbackMessage : error.message,
      });
    }
  };
}

export const getClientProfileController = handle(
  "getClientProfile",
  "Nao foi possivel carregar o perfil.",
  (req) => service.getProfile({ firebaseUser: req.firebaseUser }),
);

export const saveClientProfileController = handle(
  "saveClientProfile",
  "Nao foi possivel salvar o perfil.",
  (req) => service.saveProfile({ firebaseUser: req.firebaseUser, displayName: req.body?.displayName }),
);

export const deleteClientAccountController = handle(
  "deleteClientAccount",
  "Nao foi possivel excluir a conta.",
  (req) => service.deleteAccount({ firebaseUser: req.firebaseUser }),
);
