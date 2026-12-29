/**
 * Périmètre pays de la boîte d'approbation (F.06 WP1F.4).
 *
 * Le drapeau de la barre donne une liste d'ids finance (`"178"` ou `"178,63"`, `null` = tous),
 * mais `GET /recouvrement/approvals/inbox` n'accepte qu'UN `paysId` : avec un seul pays coché on
 * le transmet ; avec plusieurs, on demande tout le périmètre de l'utilisateur et on filtre ici.
 */
export function parsePaysList(scope: string | null | undefined): number[] {
  return (scope ?? '')
    .split(',')
    .map(s => Number(s.trim()))
    .filter(n => Number.isInteger(n) && n > 0);
}

/** `paysId` à transmettre à la boîte : l'id unique coché, sinon rien (périmètre serveur). */
export function inboxPaysParam(scope: string | null | undefined): number | null {
  const ids = parsePaysList(scope);
  return ids.length === 1 ? ids[0] : null;
}

/** Demandes dans les pays cochés (tous si aucun ; une demande sans pays reste visible). */
export function keepInScope<T extends { paysId: number | null }>(rows: readonly T[], scope: string | null | undefined): T[] {
  const ids = parsePaysList(scope);
  if (ids.length <= 1) return [...rows];
  const set = new Set(ids);
  return rows.filter(r => r.paysId == null || set.has(r.paysId));
}
