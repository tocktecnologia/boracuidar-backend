import crypto from "crypto";
import { admin, db } from "../../../config/firebase.js";
import { httpError, normalizeEmail, sendMail } from "../email-auth/email-auth.service.js";

let lastId = 0;
function nextId() {
  const candidate = Date.now() * 1000 + Math.floor(Math.random() * 1000);
  lastId = Math.max(candidate, lastId + 1);
  return lastId;
}

function publicAppUrl() {
  return String(process.env.BORACUIDAR_APP_URL || "https://app.boracuidar.app").replace(/\/+$/, "");
}

export async function createWorkerInvitation({ firebaseUser, email: rawEmail, position, services }) {
  const email = normalizeEmail(rawEmail);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw httpError(400, "Informe um email valido.");
  const owner = await db.collection("users").doc(firebaseUser.uid).get();
  const ownerData = owner.data() ?? {};
  const businessId = String(ownerData.business_id ?? "").trim();
  if (!businessId || ownerData.role !== "Master") throw httpError(403, "Somente o proprietario pode convidar profissionais.");

  const workerQuery = await db.collection("trabalhadores")
    .where("business_id", "==", businessId).where("email", "==", email).limit(1).get();
  if (!workerQuery.empty && workerQuery.docs[0].data().ativo === true) {
    throw httpError(409, "Este profissional ja faz parte do negocio.");
  }

  const token = crypto.randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  await db.collection("worker_invitations").doc(token).set({
    token,
    email,
    business_id: businessId,
    position: String(position ?? "funcionario").trim() || "funcionario",
    services: Array.isArray(services) ? services : [],
    status: "pending",
    created_at: now,
    expires_at: expiresAt,
    invited_by: firebaseUser.uid,
  });
  const link = `${publicAppUrl()}/signUpWorker?invite=${encodeURIComponent(token)}`;
  try {
    await sendMail({
      to: email,
      subject: "Convite para entrar na equipe Bora Cuidar",
      text: `Voce foi convidado para atuar como profissional. Para concluir seu cadastro, acesse: ${link}`,
      html: `<p>Voce foi convidado para atuar como profissional.</p><p><a href="${link}">Concluir meu cadastro</a></p><p>Este convite expira em 7 dias.</p>`,
    });
  } catch (error) {
    await db.collection("worker_invitations").doc(token).delete();
    throw error;
  }
  return { email, invitationToken: token, expiresAt: expiresAt.toISOString() };
}

export async function completeWorkerInvitation({ firebaseUser, token, name, whatsapp }) {
  const inviteRef = db.collection("worker_invitations").doc(String(token));
  const cleanName = String(name ?? "").trim();
  const normalizedPhone = String(whatsapp ?? "").replace(/\D/g, "");
  if (!cleanName) throw httpError(400, "Informe seu nome.");
  if (normalizedPhone.length < 10 || normalizedPhone.length > 13) {
    throw httpError(400, "Informe um numero de WhatsApp valido.");
  }

  const result = await db.runTransaction(async (transaction) => {
    const inviteSnapshot = await transaction.get(inviteRef);
    const invite = inviteSnapshot.data();
    const email = normalizeEmail(firebaseUser.email);
    if (!inviteSnapshot.exists || invite?.status !== "pending" || invite?.expires_at?.toDate?.() < new Date() || invite?.email !== email) {
      throw httpError(400, "Este convite nao e valido ou expirou.");
    }
    const businessRef = db.collection("business").doc(invite.business_id);
    const businessSnapshot = await transaction.get(businessRef);
    if (!businessSnapshot.exists) throw httpError(404, "Negocio nao encontrado.");
    const workerId = nextId();
    const workerRef = db.collection("trabalhadores").doc(String(workerId));
    const now = new Date();
    transaction.set(workerRef, {
      id: workerId,
      user_uid: firebaseUser.uid,
      business_id: invite.business_id,
      nome: cleanName,
      email,
      telefone: normalizedPhone,
      position: invite.position || "funcionario",
      ativo: true,
      created_at: now,
    });
    transaction.set(db.collection("users").doc(firebaseUser.uid), {
      uid: firebaseUser.uid,
      email,
      display_name: cleanName,
      phone_number: normalizedPhone,
      phone_verified: false,
      business_id: invite.business_id,
      business_email: businessSnapshot.data()?.email ?? null,
      role: "Profissional",
      status: true,
      created_time: now,
    }, { merge: true });
    for (let day = 0; day <= 6; day += 1) {
      const scheduleId = nextId();
      transaction.set(db.collection("horarios_padrao").doc(String(scheduleId)), {
        id: scheduleId,
        business_id: invite.business_id,
        trabalhador_id: workerId,
        dia_semana: day,
        hora_inicio: "08:00:00",
        hora_fim: "19:00:00",
        intervalo_inicio: "12:00:00",
        intervalo_fim: "13:00:00",
        ativo: true,
        created_at: now,
      });
    }
    transaction.update(inviteRef, { status: "accepted", accepted_at: now, worker_id: workerId, user_uid: firebaseUser.uid });
    return { workerId, businessId: invite.business_id };
  });

  const services = await db.collection("servicos").where("business_id", "==", result.businessId).get();
  const invitation = (await inviteRef.get()).data() ?? {};
  const requestedNames = new Set((invitation.services || []).map((value) => String(value).trim().toLowerCase()));
  const batch = db.batch();
  for (const service of services.docs) {
    const data = service.data();
    if (requestedNames.size && !requestedNames.has(String(data.nome ?? "").trim().toLowerCase())) continue;
    const id = nextId();
    batch.set(db.collection("trabalhador_servico").doc(String(id)), {
      id,
      business_id: result.businessId,
      trabalhador_id: result.workerId,
      servico_id: data.id,
      ativo: true,
      created_at: new Date(),
    });
  }
  await batch.commit();
  return result;
}
