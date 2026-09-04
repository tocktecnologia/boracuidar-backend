/**
 * Produces the public path segment for a business.
 *
 * The alias deliberately keeps the business name readable: it is lower-case
 * and has no whitespace, as defined for the public Bora Cuidar link.
 */
export function businessAliasFromName(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/gu, "");
}

export function withBusinessAlias(data, { fallbackName = null } = {}) {
  const row = { ...data };
  const name = row.nome ?? fallbackName;
  const alias = businessAliasFromName(name);

  if (alias) row.business_alias = alias;
  return row;
}
