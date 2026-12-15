/**
 * Pont entre les dates « AAAA-MM-JJ » des formulaires (et de l'API) et le `Date` du calendrier
 * de la lib (`daf-multi-date-picker`, mode `single`).
 *
 * `dateOf` renvoie toujours le même objet pour la même chaîne : un `new Date()` neuf à chaque
 * vérification ferait échouer la détection de changements en dev (NG0100) et rouvrirait le
 * calendrier sur la mauvaise valeur. Jour local, jamais `toISOString()` (décalage UTC d'un jour).
 */
export class IsoDateCache {
  private readonly cache = new Map<string, Date>();

  dateOf(iso: string | null | undefined): Date | null {
    if (!iso) return null;
    const key = iso.slice(0, 10);
    let d = this.cache.get(key);
    if (!d) {
      const [y, m, day] = key.split('-').map(Number);
      if (!y || !m || !day) return null;
      d = new Date(y, m - 1, day);
      this.cache.set(key, d);
    }
    return d;
  }
}

/** Valeur émise par le calendrier → « AAAA-MM-JJ » (chaîne vide si effacée). */
export function isoOf(v: Date | Date[] | null | undefined): string {
  const d = Array.isArray(v) ? v[0] : v;
  if (!d) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
