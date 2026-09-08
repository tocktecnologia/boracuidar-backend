import { admin, db } from "../../../config/firebase.js";
import { getDefaultServicesByBusinessType } from "./defaultServices.js";
import { businessAliasFromName } from "../business-alias.js";
import crypto from "crypto";

let lastGeneratedIntId = 0;

function toBool(value) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  return ["true", "1", "yes", "sim"].includes(String(value ?? "").trim().toLowerCase());
}

function normalizeEmail(value) {
  return String(value ?? "").trim().toLowerCase();
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function conflictError(existence) {
  const locations = [];
  if (existence.authExists) locations.push("Firebase Auth");
  if (existence.usersExists) locations.push("colecao users");

  const error = new Error(`Ja existe um usuario com este email em: ${locations.join(" e ")}.`);
  error.status = 409;
  error.code = "onboarding/email-already-exists";
  error.existence = existence;
  return error;
}

function generateIntId() {
  const candidate = Date.now() * 1000 + Math.floor(Math.random() * 1000);
  if (candidate <= lastGeneratedIntId) {
    lastGeneratedIntId += 1;
    return lastGeneratedIntId;
  }
  lastGeneratedIntId = candidate;
  return candidate;
}

async function reserveBusinessAlias({ baseAlias, businessId, hasExistingBusiness }) {
  if (!baseAlias) return "";

  const code = businessId.replace(/\D/g, "").slice(0, 4);
  const suffixedAlias = `${baseAlias}-${code}`;
  return db.runTransaction(async (transaction) => {
    let alias = hasExistingBusiness ? suffixedAlias : baseAlias;
    let aliasRef = db.collection("business_aliases").doc(alias);
    let claim = await transaction.get(aliasRef);

    if (claim.exists && claim.data()?.business_id !== businessId && alias !== suffixedAlias) {
      alias = suffixedAlias;
      aliasRef = db.collection("business_aliases").doc(alias);
      claim = await transaction.get(aliasRef);
    }
    if (claim.exists && claim.data()?.business_id !== businessId) {
      throw new Error("Nao foi possivel reservar o link publico deste negocio. Tente novamente.");
    }
    transaction.set(aliasRef, {
      business_id: businessId,
      alias,
      created_at: new Date(),
    }, { merge: true });
    return alias;
  });
}

export async function finalizeOnboarding({
  firebaseUser,
  forcedBusinessId,
  entityName,
  email,
  whatsapp,
  subscription,
  businessType,
  ownerName,
}) {
  const userUid = firebaseUser.uid;
  const userEmail = firebaseUser.email || email;
  const normalizedWorkerEmail = String(userEmail || email || "").trim().toLowerCase();
  const normalizedWorkerPhone = String(whatsapp || "").replace(/\D/g, "");
  const businessName = String(entityName || ownerName || "").trim();
  const baseBusinessAlias = businessAliasFromName(businessName);

  // 1. Determine Business ID
  const businessId = forcedBusinessId || crypto.randomUUID();
  const [sameName, sameAlias] = await Promise.all([
    db.collection("business").where("nome", "==", businessName).limit(2).get(),
    baseBusinessAlias
      ? db.collection("business").where("business_alias", "==", baseBusinessAlias).limit(2).get()
      : Promise.resolve({ docs: [] }),
  ]);
  const hasExistingBusiness = [...sameName.docs, ...sameAlias.docs]
    .some((business) => business.id !== businessId);
  const businessAlias = await reserveBusinessAlias({
    baseAlias: baseBusinessAlias,
    businessId,
    hasExistingBusiness,
  });

  // Create a batch
  const batch = db.batch();
  const now = new Date();

  // 1. Insert into 'business' collection
  const businessRef = db.collection("business").doc(businessId);
  const existingBusinessSnapshot = await businessRef.get();
  const existingBusinessData = existingBusinessSnapshot.exists
    ? existingBusinessSnapshot.data() ?? {}
    : {};
  const businessIsActive = existingBusinessData.ativo === false ? false : true;

  batch.set(
    businessRef,
    {
      id: businessId,
      entity_name: entityName || null,
      nome: businessName || null,
      ...(businessAlias ? { business_alias: businessAlias } : {}),
      email: email || null,
      phone_number: whatsapp || null,
      subscription: subscription || "free",
      ativo: businessIsActive,
      created_at: now,
      updated_at: now,
    },
    { merge: true }
  );

  // 2. Upsert business page permissions (page_published)
  const businessPageData = {
    entity_name: entityName || null,
    business_id: businessId,
    created_at: now,
    updated_at: now,
  };
  batch.set(
    businessRef,
    { page_published: businessPageData },
    { merge: true }
  );

  // 3. Update/Insert user document
  const userRef = db.collection("users").doc(userUid);
  batch.set(
    userRef,
    {
      uid: userUid,
      email: userEmail,
      display_name: ownerName || null,
      phone_number: whatsapp || null,
      phone_verified: false,
      business_id: businessId,
      created_time: now,
      business_type: businessType || null,
      role: "Master",
    },
    { merge: true }
  );

  // 4. Create default services
  const defaultServices = getDefaultServicesByBusinessType(
    businessType,
    businessId
  );
  
  const serviceIds = [];
  for (const service of defaultServices) {
    const serviceId = generateIntId();
    const serviceRef = db.collection("servicos").doc(String(serviceId));
    batch.set(serviceRef, {
      ...service,
      id: serviceId,
      created_at: now,
    });
    serviceIds.push(serviceId);
  }

  // 5. Create Worker Master
  const workerId = generateIntId();
  const workerRef = db.collection("trabalhadores").doc(String(workerId));
  const workerData = {
    id: workerId,
    user_uid: userUid,
    business_id: businessId,
    nome: ownerName || null,
    email: normalizedWorkerEmail || null,
    telefone: normalizedWorkerPhone || null,
    position: "Master",
    ativo: true,
    created_at: now,
  };
  batch.set(workerRef, workerData);

  // Default worker schedules
  for (let i = 0; i <= 6; i++) {
    const scheduleId = generateIntId();
    const scheduleRef = db.collection("horarios_padrao").doc(String(scheduleId));
    batch.set(scheduleRef, {
      id: scheduleId,
      business_id: businessId,
      trabalhador_id: workerId,
      dia_semana: i,
      hora_inicio: "08:00:00",
      hora_fim: "19:00:00",
      intervalo_inicio: "12:00:00",
      intervalo_fim: "13:00:00",
      ativo: true,
      created_at: now,
    });
  }

  // Link worker to services
  for (const serviceId of serviceIds) {
    const workerServiceId = generateIntId();
    const workerServiceRef = db.collection("trabalhador_servico").doc(String(workerServiceId));
    batch.set(workerServiceRef, {
      id: workerServiceId,
      trabalhador_id: workerId,
      servico_id: serviceId,
      ativo: true,
      business_id: businessId,
      created_at: now,
    });
  }

  // Commit everything transactionally
  await batch.commit();

  return { success: true, businessId, workerId };
}

export async function getEmailExistence(email) {
  const normalizedEmail = normalizeEmail(email);
  if (!isValidEmail(normalizedEmail)) {
    const error = new Error("Informe um email valido.");
    error.status = 400;
    error.code = "onboarding/invalid-email";
    throw error;
  }

  const [authResult, usersSnapshot] = await Promise.all([
    admin.auth().getUserByEmail(normalizedEmail)
      .then((user) => ({ exists: true, uid: user.uid }))
      .catch((error) => {
        if (error?.code === "auth/user-not-found") return { exists: false, uid: null };
        throw error;
      }),
    db.collection("users").where("email", "==", normalizedEmail).limit(1).get(),
  ]);

  return {
    email: normalizedEmail,
    authExists: authResult.exists,
    usersExists: !usersSnapshot.empty,
  };
}

export async function assertRootUser(uid) {
  const userSnapshot = await db.collection("users").doc(uid).get();
  if (!userSnapshot.exists || !toBool(userSnapshot.data()?.root)) {
    const error = new Error("Esta operacao e exclusiva para usuarios root.");
    error.status = 403;
    error.code = "onboarding/root-required";
    throw error;
  }
}

export async function forceCreateOnboarding({
  actorUid,
  email,
  password,
  entityName,
  whatsapp,
  subscription,
  businessType,
  ownerName,
}) {
  await assertRootUser(actorUid);

  const normalizedEmail = normalizeEmail(email);
  if (!isValidEmail(normalizedEmail)) {
    const error = new Error("Informe um email valido.");
    error.status = 400;
    error.code = "onboarding/invalid-email";
    throw error;
  }
  if (String(password ?? "").length < 6) {
    const error = new Error("A senha deve ter pelo menos 6 caracteres.");
    error.status = 400;
    error.code = "onboarding/weak-password";
    throw error;
  }

  const existence = await getEmailExistence(normalizedEmail);
  if (existence.authExists || existence.usersExists) {
    throw conflictError(existence);
  }

  let createdUser;
  try {
    // This is an intentionally administrative flow: no email-link confirmation
    // is sent and the account is immediately usable with the supplied password.
    createdUser = await admin.auth().createUser({
      email: normalizedEmail,
      password: String(password),
      displayName: String(ownerName ?? "").trim() || undefined,
      emailVerified: true,
    });

    const result = await finalizeOnboarding({
      firebaseUser: createdUser,
      entityName,
      email: normalizedEmail,
      whatsapp,
      subscription,
      businessType,
      ownerName,
    });

    return { ...result, userUid: createdUser.uid };
  } catch (error) {
    if (createdUser?.uid) {
      try {
        await admin.auth().deleteUser(createdUser.uid);
      } catch (cleanupError) {
        console.error("[forceCreateOnboarding] Falha ao remover usuario parcial:", cleanupError);
      }
    }
    throw error;
  }
}

export async function saveProgress({ firebaseUser, step, data }) {
  const userUid = firebaseUser.uid;
  const now = new Date();
  
  const userRef = db.collection("users").doc(userUid);
  await userRef.set(
    {
      onboarding_progress: {
        step,
        data,
        updated_at: now,
      }
    },
    { merge: true }
  );

  return { success: true };
}

export async function getProgress({ firebaseUser }) {
  const userUid = firebaseUser.uid;
  
  const userDoc = await db.collection("users").doc(userUid).get();
  if (!userDoc.exists) {
    return { step: 1, data: {} };
  }
  
  const userData = userDoc.data();
  if (userData.onboarding_progress) {
    return userData.onboarding_progress;
  }
  
  return { step: 1, data: {} };
}
