import admin from "firebase-admin";
import { businessAliasFromName } from "../features/boracuidar/business-alias.js";

const projectId = "agenda-tock";
const app = admin.initializeApp({
  credential: admin.credential.applicationDefault(),
  projectId,
}, "backfill-business-aliases");
const db = admin.firestore(app);
const apply = process.argv.includes("--apply");
const snapshot = await db.collection("business").get();
const claimedAliases = new Map();
const updates = [];
const skipped = [];

function uniqueAlias(baseAlias, businessId) {
  const normalizedId = String(businessId).trim().toLowerCase();
  if (!claimedAliases.has(baseAlias)) return baseAlias;

  let candidate = `${baseAlias}-${normalizedId}`;
  let attempt = 2;
  while (claimedAliases.has(candidate)) {
    candidate = `${baseAlias}-${normalizedId}-${attempt}`;
    attempt += 1;
  }
  return candidate;
}

for (const document of snapshot.docs) {
  const business = document.data() ?? {};
  const currentAlias = String(business.business_alias ?? "").trim();
  if (currentAlias) {
    claimedAliases.set(currentAlias, document.id);
  }
}

for (const document of snapshot.docs) {
  const business = document.data() ?? {};
  if (String(business.business_alias ?? "").trim()) continue;

  const alias = businessAliasFromName(business.nome ?? business.entity_name);
  if (!alias) {
    skipped.push({ id: document.id, reason: "sem nome" });
    continue;
  }
  const resolvedAlias = uniqueAlias(alias, document.id);
  claimedAliases.set(resolvedAlias, document.id);
  updates.push({
    ref: document.ref,
    alias: resolvedAlias,
    adjustedForCollision: resolvedAlias !== alias,
  });
}

console.log(`Negocios sem alias que podem ser atualizados: ${updates.length}`);
for (const item of updates.filter((item) => item.adjustedForCollision)) {
  console.log(`Alias ajustado para evitar duplicidade: ${item.alias}`);
}
for (const item of skipped) console.log(`Ignorado ${item.id}: ${item.reason}`);

if (!apply) {
  console.log("Execucao de simulacao. Rode novamente com --apply para gravar.");
  process.exit(0);
}

for (let index = 0; index < updates.length; index += 450) {
  const batch = db.batch();
  for (const { ref, alias } of updates.slice(index, index + 450)) {
    batch.update(ref, { business_alias: alias, updated_at: new Date() });
  }
  await batch.commit();
}

console.log(`Aliases criados: ${updates.length}`);
await app.delete();
