// Usuario comum (cliente) do app. Fica na colecao `clients`, separada de
// `users`, que e so de negocio (dono e profissional). O login do Firebase e o
// mesmo para os dois, entao um email pode ter as duas contas.

export const CLIENTS_COLLECTION = "clients";

const MAX_NAME_LENGTH = 120;

export function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function normalizeEmail(value) {
  return String(value ?? "").trim().toLowerCase();
}

function toIso(value) {
  if (value == null) return null;
  if (typeof value.toDate === "function") return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function toProfile(uid, data) {
  return {
    uid,
    email: data.email ?? null,
    displayName: data.display_name ?? "",
    createdAt: toIso(data.created_at),
    updatedAt: toIso(data.updated_at),
  };
}

function hasBusinessFields(data) {
  if (!data) return false;
  const businessId = String(data.business_id ?? "").trim();
  const role = String(data.role ?? "").trim();
  return businessId.length > 0 || role.length > 0;
}

// `db` e `auth` vem do firebase-admin. Recebidos por parametro para o service
// poder ser testado sem credencial.
export function createClientsService({ db, auth, now = () => new Date() }) {
  const clientRef = (uid) => db.collection(CLIENTS_COLLECTION).doc(uid);

  function requireUid(firebaseUser) {
    const uid = String(firebaseUser?.uid ?? "").trim();
    if (!uid) throw httpError(401, "Usuario nao autenticado.");
    return uid;
  }

  // O email ou o uid tem negocio: documento em `users` com business_id ou
  // role, ou vinculo como profissional em `trabalhadores`.
  async function hasBusinessAccess({ uid, email }) {
    const userDoc = await db.collection("users").doc(uid).get();
    if (userDoc.exists && hasBusinessFields(userDoc.data())) return true;

    if (email) {
      const byEmail = await db.collection("users").where("email", "==", email).get();
      if (byEmail.docs.some((doc) => hasBusinessFields(doc.data()))) return true;
    }

    const workerByUid = await db.collection("trabalhadores").where("user_uid", "==", uid).limit(1).get();
    if (!workerByUid.empty) return true;

    if (email) {
      const workerByEmail = await db.collection("trabalhadores").where("email", "==", email).limit(1).get();
      if (!workerByEmail.empty) return true;
    }

    return false;
  }

  async function getProfile({ firebaseUser }) {
    const uid = requireUid(firebaseUser);
    const snapshot = await clientRef(uid).get();
    if (!snapshot.exists) throw httpError(404, "Perfil de cliente nao encontrado.");
    return toProfile(uid, snapshot.data());
  }

  async function saveProfile({ firebaseUser, displayName }) {
    const uid = requireUid(firebaseUser);
    const cleanName = String(displayName ?? "").trim();
    if (!cleanName) throw httpError(400, "Informe seu nome.");
    if (cleanName.length > MAX_NAME_LENGTH) throw httpError(400, "Nome muito longo.");

    const ref = clientRef(uid);
    const existing = await ref.get();
    const timestamp = now();
    const data = {
      uid,
      email: normalizeEmail(firebaseUser.email) || null,
      display_name: cleanName,
      updated_at: timestamp,
    };
    if (!existing.exists) data.created_at = timestamp;

    await ref.set(data, { merge: true });
    const saved = await ref.get();
    return toProfile(uid, saved.data());
  }

  async function deleteAccount({ firebaseUser }) {
    const uid = requireUid(firebaseUser);
    const email = normalizeEmail(firebaseUser.email);

    if (await hasBusinessAccess({ uid, email })) {
      throw httpError(
        409,
        "Este email tambem tem um negocio no Bora Cuidar. Para excluir, use a exclusao de conta do negocio.",
      );
    }

    await clientRef(uid).delete();

    // Contas criadas antes da separacao tem um doc em `users` sem negocio.
    // Ja foi checado acima que ele nao tem negocio, entao sai junto.
    const legacyUserRef = db.collection("users").doc(uid);
    const legacyUser = await legacyUserRef.get();
    if (legacyUser.exists) await legacyUserRef.delete();

    try {
      await auth.deleteUser(uid);
    } catch (error) {
      if (error?.code !== "auth/user-not-found") throw error;
    }

    return { deleted: true };
  }

  return { getProfile, saveProfile, deleteAccount, hasBusinessAccess };
}
