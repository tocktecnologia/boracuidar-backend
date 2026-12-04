import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { createClientsService } from "./clients.service.js";

// Firestore em memoria com o pedaco da API que o service usa.
function createFakeDb(initial = {}) {
  const store = new Map();
  for (const [collection, docs] of Object.entries(initial)) {
    store.set(collection, new Map(Object.entries(docs)));
  }
  const collectionMap = (name) => {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name);
  };

  const snapshot = (id, data) => ({ id, exists: data !== undefined, data: () => data });

  const docRef = (name, id) => ({
    async get() {
      return snapshot(id, collectionMap(name).get(id));
    },
    async set(data, options) {
      const current = collectionMap(name).get(id);
      collectionMap(name).set(id, options?.merge ? { ...current, ...data } : { ...data });
    },
    async delete() {
      collectionMap(name).delete(id);
    },
  });

  const query = (name, filters = [], max = null) => ({
    where(field, op, value) {
      assert.equal(op, "==");
      return query(name, [...filters, [field, value]], max);
    },
    limit(n) {
      return query(name, filters, n);
    },
    async get() {
      let docs = [...collectionMap(name).entries()]
        .filter(([, data]) => filters.every(([field, value]) => data[field] === value))
        .map(([id, data]) => snapshot(id, data));
      if (max != null) docs = docs.slice(0, max);
      return { empty: docs.length === 0, docs };
    },
  });

  return {
    store,
    collection: (name) => ({ doc: (id) => docRef(name, id), ...query(name) }),
  };
}

function createFakeAuth(existingUids = []) {
  const users = new Set(existingUids);
  return {
    users,
    async deleteUser(uid) {
      if (!users.has(uid)) {
        const error = new Error("not found");
        error.code = "auth/user-not-found";
        throw error;
      }
      users.delete(uid);
    },
  };
}

const client = { uid: "u1", email: "Cliente@Email.com" };
const fixedNow = new Date("2026-12-04T12:00:00Z");

describe("clients service", () => {
  let db;
  let auth;
  let service;

  beforeEach(() => {
    db = createFakeDb();
    auth = createFakeAuth(["u1"]);
    service = createClientsService({ db, auth, now: () => fixedNow });
  });

  it("GET sem perfil responde 404", async () => {
    await assert.rejects(service.getProfile({ firebaseUser: client }), { statusCode: 404 });
  });

  it("PUT cria o perfil em clients com o email do token, sem tocar em users", async () => {
    const profile = await service.saveProfile({ firebaseUser: client, displayName: "  Ana  " });
    assert.deepEqual(profile, {
      uid: "u1",
      email: "cliente@email.com",
      displayName: "Ana",
      createdAt: fixedNow.toISOString(),
      updatedAt: fixedNow.toISOString(),
    });
    assert.equal(db.store.get("users")?.size ?? 0, 0);
    assert.deepEqual(await service.getProfile({ firebaseUser: client }), profile);
  });

  it("PUT de novo mantem created_at e troca o nome", async () => {
    await service.saveProfile({ firebaseUser: client, displayName: "Ana" });
    const later = new Date("2026-12-05T12:00:00Z");
    service = createClientsService({ db, auth, now: () => later });
    const profile = await service.saveProfile({ firebaseUser: client, displayName: "Ana Maria" });
    assert.equal(profile.displayName, "Ana Maria");
    assert.equal(profile.createdAt, fixedNow.toISOString());
    assert.equal(profile.updatedAt, later.toISOString());
  });

  it("PUT sem nome responde 400", async () => {
    await assert.rejects(service.saveProfile({ firebaseUser: client, displayName: "   " }), { statusCode: 400 });
  });

  it("sem uid responde 401", async () => {
    await assert.rejects(service.getProfile({ firebaseUser: {} }), { statusCode: 401 });
  });

  it("DELETE apaga o perfil, o doc antigo em users sem negocio e o login", async () => {
    db = createFakeDb({ users: { u1: { uid: "u1", email: "cliente@email.com" } } });
    service = createClientsService({ db, auth, now: () => fixedNow });
    await service.saveProfile({ firebaseUser: client, displayName: "Ana" });

    assert.deepEqual(await service.deleteAccount({ firebaseUser: client }), { deleted: true });
    assert.equal(db.store.get("clients").size, 0);
    assert.equal(db.store.get("users").size, 0);
    assert.equal(auth.users.has("u1"), false);
  });

  it("DELETE com login ja apagado nao falha", async () => {
    auth = createFakeAuth([]);
    service = createClientsService({ db, auth, now: () => fixedNow });
    assert.deepEqual(await service.deleteAccount({ firebaseUser: client }), { deleted: true });
  });

  const businessCases = {
    "users do uid com business_id": { users: { u1: { business_id: "b1" } } },
    "users do uid com role": { users: { u1: { role: "Master" } } },
    "outro doc em users com o mesmo email e negocio": {
      users: { outro: { email: "cliente@email.com", business_id: "b1" } },
    },
    "profissional vinculado pelo uid": { trabalhadores: { 1: { user_uid: "u1", business_id: "b1" } } },
    "profissional vinculado pelo email": {
      trabalhadores: { 1: { email: "cliente@email.com", business_id: "b1" } },
    },
  };

  for (const [label, initial] of Object.entries(businessCases)) {
    it(`DELETE recusa com 409 quando tem negocio: ${label}`, async () => {
      db = createFakeDb({ ...initial, clients: { u1: { uid: "u1", display_name: "Ana" } } });
      service = createClientsService({ db, auth, now: () => fixedNow });

      await assert.rejects(service.deleteAccount({ firebaseUser: client }), { statusCode: 409 });
      assert.equal(db.store.get("clients").size, 1);
      assert.equal(auth.users.has("u1"), true);
    });
  }
});
