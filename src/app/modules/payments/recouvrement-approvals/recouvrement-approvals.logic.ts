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

/** Taille de page de l'historique des décisions. */
export const HISTORY_PAGE_SIZE = 20;

/**
 * Paramètres de `GET /recouvrement/approvals/history` : seulement ceux renseignés, dates
 * `yyyy-MM-dd` (le serveur lit `ISO.DATE`), page ≥ 0 et taille 1..100.
 */
export function approvalHistoryParams(q: {
  paysId?: number | null; from?: string | null; to?: string | null; page?: number; size?: number;
}): Record<string, string> {
  const out: Record<string, string> = {
    page: String(Math.max(0, Math.floor(q.page ?? 0))),
    size: String(Math.min(100, Math.max(1, Math.floor(q.size ?? HISTORY_PAGE_SIZE)))),
  };
  if (q.paysId != null && q.paysId > 0) out['paysId'] = String(q.paysId);
  const from = isoDate(q.from);
  const to = isoDate(q.to);
  if (from) out['from'] = from;
  if (to) out['to'] = to;
  return out;
}

/** `yyyy-MM-dd` d'une saisie (date seule ou ISO complète), `null` si vide ou invalide. */
export function isoDate(v: string | null | undefined): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec((v ?? '').trim());
  return m ? m[1] : null;
}

/** Une plage de dates incohérente (début après fin) : le filtre n'est pas envoyé. */
export function historyRangeInvalid(from: string | null | undefined, to: string | null | undefined): boolean {
  const f = isoDate(from);
  const t = isoDate(to);
  return !!f && !!t && f > t;
}

/**
 * Gabarit d'une ligne de `GET /approvals/history` : contentieux, perte ou saut d'étape (type `OVERRIDE`,
 * lot backend BG-P2) — `null` quand la charge utile du type manque (ligne ignorée).
 */
export function historyKind(item: { type: string | null | undefined; contentious?: unknown; writeOff?: unknown; override?: unknown }):
  'contentious' | 'writeOff' | 'override' | null {
  switch ((item.type ?? '').toUpperCase()) {
    case 'CONTENTIOUS': return item.contentious ? 'contentious' : null;
    case 'WRITE_OFF':   return item.writeOff ? 'writeOff' : null;
    case 'OVERRIDE':    return item.override ? 'override' : null;
    default:            return null;
  }
}

/** Nombre de pages d'un total, au moins 1. */
export function pageCount(total: number, size: number): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / Math.max(1, size)));
}
