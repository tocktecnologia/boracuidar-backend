import crypto from "crypto";
import nodemailer from "nodemailer";
import { admin, db } from "../../../config/firebase.js";

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_WAIT_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_SENDS_PER_HOUR = 5;

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function normalizeEmail(value) {
  return String(value ?? "").trim().toLowerCase();
}

function validateEmail(email) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw httpError(400, "Informe um email valido.");
  }
}

function recordId(email, invitationToken) {
  return crypto.createHash("sha256").update(`${email}|${invitationToken ?? "signup"}`).digest("hex");
}

function hmac(value) {
  const secret = process.env.EMAIL_OTP_HMAC_SECRET;
  if (!secret) throw new Error("EMAIL_OTP_HMAC_SECRET nao configurado.");
  return crypto.createHmac("sha256", secret).update(value).digest("hex");
}

function codeHash(email, scope, code) {
  return hmac(`${email}|${scope}|${code}`);
}

function newCode() {
  return crypto.randomInt(100000, 1000000).toString();
}

function smtpTransport() {
  const password = process.env.BORACUIDAR_SMTP_PASSWORD;
  if (!password) throw new Error("BORACUIDAR_SMTP_PASSWORD nao configurado.");
  return nodemailer.createTransport({
    host: process.env.BORACUIDAR_SMTP_HOST || "mail.boracuidar.app",
    port: Number(process.env.BORACUIDAR_SMTP_PORT || 465),
    secure: true,
    auth: {
      user: process.env.BORACUIDAR_SMTP_USER || "contato@boracuidar.app",
      pass: password,
    },
  });
}

async function sendMail({ to, subject, html, text }) {
  await smtpTransport().sendMail({
    from: process.env.BORACUIDAR_SMTP_FROM || "Bora Cuidar <contato@boracuidar.app>",
    to,
    subject,
    text,
    html,
  });
}

async function assertValidInvitation(email, invitationToken) {
  if (!invitationToken) return null;
  const invite = await db.collection("worker_invitations").doc(invitationToken).get();
  const data = invite.data();
  if (!invite.exists || data?.status !== "pending" || data?.email !== email || data?.expires_at?.toDate?.() < new Date()) {
    throw httpError(400, "Este convite nao e valido ou expirou.");
  }
  return data;
}

export async function requestEmailCode({ email: rawEmail, invitationToken }) {
  const email = normalizeEmail(rawEmail);
  validateEmail(email);
  await assertValidInvitation(email, invitationToken);

  const scope = invitationToken || "signup";
  const ref = db.collection("email_verifications").doc(recordId(email, invitationToken));
  const now = Date.now();
  const code = newCode();

  await db.runTransaction(async (transaction) => {
    const previous = (await transaction.get(ref)).data() ?? {};
    const lastSent = previous.last_sent_at?.toMillis?.() ?? 0;
    const hourStarted = previous.hour_started_at?.toMillis?.() ?? 0;
    const sendsInHour = hourStarted && now - hourStarted < 60 * 60 * 1000 ? Number(previous.sends_in_hour ?? 0) : 0;
    if (lastSent && now - lastSent < RESEND_WAIT_MS) {
      throw httpError(429, "Aguarde um minuto para pedir um novo codigo.");
    }
    if (sendsInHour >= MAX_SENDS_PER_HOUR) {
      throw httpError(429, "Limite de codigos por hora atingido. Tente novamente mais tarde.");
    }
    transaction.set(ref, {
      email,
      scope,
      code_hash: codeHash(email, scope, code),
      attempts: 0,
      expires_at: admin.firestore.Timestamp.fromMillis(now + CODE_TTL_MS),
      last_sent_at: admin.firestore.Timestamp.fromMillis(now),
      hour_started_at: admin.firestore.Timestamp.fromMillis(sendsInHour ? hourStarted : now),
      sends_in_hour: sendsInHour + 1,
      updated_at: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
  });

  await sendMail({
    to: email,
    subject: "Seu codigo de cadastro Bora Cuidar",
    text: `Seu codigo de confirmacao e ${code}. Ele expira em 10 minutos. Se voce nao solicitou este cadastro, ignore este email.`,
    html: `<p>Seu codigo de confirmacao Bora Cuidar e:</p><p style="font-size:30px;font-weight:700;letter-spacing:6px">${code}</p><p>Ele expira em 10 minutos. Se voce nao solicitou este cadastro, ignore este email.</p>`,
  });
}

export async function verifyEmailCode({ email: rawEmail, code: rawCode, invitationToken }) {
  const email = normalizeEmail(rawEmail);
  const code = String(rawCode ?? "").trim();
  validateEmail(email);
  if (!/^\d{6}$/.test(code)) throw httpError(400, "Informe o codigo de 6 digitos.");
  const invitation = await assertValidInvitation(email, invitationToken);
  const scope = invitationToken || "signup";
  const ref = db.collection("email_verifications").doc(recordId(email, invitationToken));
  const now = new Date();

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const data = snapshot.data();
    if (!data || data.scope !== scope || data.expires_at?.toDate?.() < now) {
      throw httpError(400, "Codigo expirado. Solicite um novo codigo.");
    }
    const attempts = Number(data.attempts ?? 0);
    if (attempts >= MAX_ATTEMPTS) throw httpError(429, "Muitas tentativas. Solicite um novo codigo.");
    if (!crypto.timingSafeEqual(Buffer.from(data.code_hash), Buffer.from(codeHash(email, scope, code)))) {
      transaction.update(ref, { attempts: attempts + 1, updated_at: admin.firestore.FieldValue.serverTimestamp() });
      throw httpError(400, "Codigo invalido.");
    }
    transaction.delete(ref);
  });

  let user;
  try {
    user = await admin.auth().getUserByEmail(email);
  } catch (error) {
    if (error.code !== "auth/user-not-found") throw error;
    user = await admin.auth().createUser({ email, emailVerified: true });
  }
  if (user.providerData.some((provider) => provider.providerId === "password")) {
    throw httpError(409, "Este email ja possui cadastro. Entre com email e senha.");
  }

  const customToken = await admin.auth().createCustomToken(user.uid);
  return {
    customToken,
    email,
    invitation: invitation ? { token: invitationToken, businessId: invitation.business_id } : null,
  };
}

export { sendMail, normalizeEmail, httpError };
