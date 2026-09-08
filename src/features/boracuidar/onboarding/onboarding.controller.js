import {
  assertRootUser,
  finalizeOnboarding,
  forceCreateOnboarding,
  getEmailExistence,
  saveProgress,
  getProgress,
} from "./onboarding.service.js";

function respondError(res, error, fallbackMessage) {
  return res.status(error?.status || 500).json({
    ok: false,
    code: error?.code || "onboarding/internal",
    message: error?.message || fallbackMessage,
    ...(error?.existence ? { existence: error.existence } : {}),
  });
}

export async function finalizeOnboardingController(req, res) {
  try {
    const firebaseUser = req.firebaseUser;
    if (!firebaseUser) {
      return res.status(401).json({
        ok: false,
        message: "Usuário não autenticado",
      });
    }

    const {
      forcedBusinessId,
      entityName,
      email,
      whatsapp,
      subscription,
      businessType,
      ownerName,
    } = req.body;

    const normalizedWhatsapp = String(whatsapp ?? "").replace(/\D/g, "");
    if (normalizedWhatsapp.length < 10 || normalizedWhatsapp.length > 13) {
      return res.status(400).json({
        ok: false,
        message: "Informe um numero de WhatsApp valido.",
      });
    }
    if (!String(entityName ?? "").trim()) {
      return res.status(400).json({
        ok: false,
        message: "Informe o nome do seu negocio.",
      });
    }

    const result = await finalizeOnboarding({
      firebaseUser,
      forcedBusinessId,
      entityName,
      email,
      whatsapp: normalizedWhatsapp,
      subscription,
      businessType,
      ownerName,
    });

    return res.status(200).json({
      ok: true,
      data: result,
      message: "Cadastro finalizado com sucesso.",
    });
  } catch (error) {
    console.error("[finalizeOnboardingController] Erro:", error);
    return res.status(500).json({
      ok: false,
      message: "Erro interno ao finalizar cadastro.",
      error: error.message,
    });
  }
}

export async function checkForcedOnboardingEmailController(req, res) {
  try {
    const firebaseUser = req.firebaseUser;
    if (!firebaseUser) {
      return res.status(401).json({ ok: false, message: "Usuario nao autenticado" });
    }

    await assertRootUser(firebaseUser.uid);
    const existence = await getEmailExistence(req.body?.email);
    return res.status(200).json({ ok: true, data: existence });
  } catch (error) {
    console.error("[checkForcedOnboardingEmailController] Erro:", error);
    return respondError(res, error, "Erro ao consultar o email.");
  }
}

export async function forceCreateOnboardingController(req, res) {
  try {
    const firebaseUser = req.firebaseUser;
    if (!firebaseUser) {
      return res.status(401).json({ ok: false, message: "Usuario nao autenticado" });
    }

    const {
      email,
      password,
      entityName,
      whatsapp,
      subscription,
      businessType,
      ownerName,
    } = req.body ?? {};
    const normalizedWhatsapp = String(whatsapp ?? "").replace(/\D/g, "");
    if (normalizedWhatsapp.length < 10 || normalizedWhatsapp.length > 13) {
      return res.status(400).json({ ok: false, message: "Informe um numero de WhatsApp valido." });
    }
    if (!String(entityName ?? "").trim()) {
      return res.status(400).json({ ok: false, message: "Informe o nome do negocio." });
    }
    if (!String(ownerName ?? "").trim()) {
      return res.status(400).json({ ok: false, message: "Informe o nome do responsavel." });
    }

    const result = await forceCreateOnboarding({
      actorUid: firebaseUser.uid,
      email,
      password,
      entityName,
      whatsapp: normalizedWhatsapp,
      subscription,
      businessType,
      ownerName,
    });
    return res.status(201).json({
      ok: true,
      data: result,
      message: "Cadastro criado sem confirmacao por email.",
    });
  } catch (error) {
    console.error("[forceCreateOnboardingController] Erro:", error);
    return respondError(res, error, "Erro interno ao criar o cadastro.");
  }
}

export async function saveProgressController(req, res) {
  try {
    const firebaseUser = req.firebaseUser;
    if (!firebaseUser) {
      return res.status(401).json({ ok: false, message: "Usuário não autenticado" });
    }

    const { step, data } = req.body;
    
    if (step == null) {
      return res.status(400).json({ ok: false, message: "O passo (step) é obrigatório." });
    }

    const result = await saveProgress({ firebaseUser, step, data });

    return res.status(200).json({
      ok: true,
      message: "Progresso salvo com sucesso.",
      data: result,
    });
  } catch (error) {
    console.error("[saveProgressController] Erro:", error);
    return res.status(500).json({
      ok: false,
      message: "Erro interno ao salvar progresso.",
      error: error.message,
    });
  }
}

export async function getProgressController(req, res) {
  try {
    const firebaseUser = req.firebaseUser;
    if (!firebaseUser) {
      return res.status(401).json({ ok: false, message: "Usuário não autenticado" });
    }

    const result = await getProgress({ firebaseUser });

    return res.status(200).json({
      ok: true,
      data: result,
    });
  } catch (error) {
    console.error("[getProgressController] Erro:", error);
    return res.status(500).json({
      ok: false,
      message: "Erro interno ao recuperar progresso.",
      error: error.message,
    });
  }
}
