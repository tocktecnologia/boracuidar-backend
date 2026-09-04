import {
  requestEmailCode,
  verifyEmailCode,
} from "./email-auth.service.js";

export async function requestEmailCodeController(req, res) {
  try {
    await requestEmailCode({
      email: req.body?.email,
      invitationToken: req.body?.invitationToken,
    });
    return res.status(200).json({
      ok: true,
      message: "Se o email estiver apto para cadastro, um codigo sera enviado.",
    });
  } catch (error) {
    const status = error.statusCode ?? 500;
    if (status >= 500) console.error("[requestEmailCode]", error);
    return res.status(status).json({ ok: false, message: error.message ?? "Nao foi possivel enviar o codigo." });
  }
}

export async function verifyEmailCodeController(req, res) {
  try {
    const result = await verifyEmailCode({
      email: req.body?.email,
      code: req.body?.code,
      invitationToken: req.body?.invitationToken,
    });
    return res.status(200).json({ ok: true, data: result });
  } catch (error) {
    const status = error.statusCode ?? 500;
    if (status >= 500) console.error("[verifyEmailCode]", error);
    return res.status(status).json({ ok: false, message: error.message ?? "Codigo invalido." });
  }
}
