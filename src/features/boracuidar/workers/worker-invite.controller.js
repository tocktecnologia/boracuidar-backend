import { createWorkerInvitation, completeWorkerInvitation } from "./worker-invite.service.js";

export async function createWorkerInvitationController(req, res) {
  try {
    const result = await createWorkerInvitation({ firebaseUser: req.firebaseUser, ...req.body });
    return res.status(201).json({ ok: true, data: result });
  } catch (error) {
    const status = error.statusCode ?? 500;
    if (status >= 500) console.error("[createWorkerInvitation]", error);
    return res.status(status).json({ ok: false, message: error.message ?? "Nao foi possivel enviar o convite." });
  }
}

export async function completeWorkerInvitationController(req, res) {
  try {
    const result = await completeWorkerInvitation({
      firebaseUser: req.firebaseUser,
      token: req.params.token,
      name: req.body?.name,
      whatsapp: req.body?.whatsapp,
    });
    return res.status(200).json({ ok: true, data: result });
  } catch (error) {
    const status = error.statusCode ?? 500;
    if (status >= 500) console.error("[completeWorkerInvitation]", error);
    return res.status(status).json({ ok: false, message: error.message ?? "Nao foi possivel concluir o convite." });
  }
}
