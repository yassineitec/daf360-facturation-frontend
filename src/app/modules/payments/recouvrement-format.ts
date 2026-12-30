import { currencyFractionDigits } from '../../shared/currency-decimals.util';

/**
 * Mise en forme des montants et taux du recouvrement phase 2 (provisions, plans de paiement), dans
 * la devise PROPRE du montant — jamais convertie vers la devise d'affichage : ce sont des chiffres
 * comptables (provision d'une entité) ou contractuels (échéance d'un plan), lus tels quels.
 *
 * Décimales : celles de la devise (`currencyFractionDigits` — TND 3, les autres 2), la règle déjà
 * suivie par le reste de l'application et par le serveur pour comparer les totaux.
 */

function locale(lang: string | null | undefined): string {
  return (lang ?? '').toLowerCase().startsWith('en') ? 'en-GB' : 'fr-FR';
}

/** « 1 234,500 TND », « 1 234,50 € » ; `—` sans montant ; code inconnu → « 1234.50 XYZ ». */
export function formatNativeAmount(amount: number | null | undefined, currency: string | null | undefined,
                                   lang: string | null | undefined): string {
  if (amount == null || !Number.isFinite(amount)) return '—';
  const code = (currency ?? '').trim().toUpperCase();
  const digits = currencyFractionDigits(code);
  if (!code) {
    return new Intl.NumberFormat(locale(lang), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount);
  }
  try {
    return new Intl.NumberFormat(locale(lang), {
      style: 'currency', currency: code, minimumFractionDigits: digits, maximumFractionDigits: digits,
    }).format(amount);
  } catch {
    return `${amount.toFixed(digits)} ${code}`;
  }
}

/** Un taux en pourcent : « 25 % », « 12,5 % » (4 décimales au plus, comme le serveur) ; `—` sans taux. */
export function formatPercent(rate: number | null | undefined, lang: string | null | undefined): string {
  if (rate == null || !Number.isFinite(rate)) return '—';
  const n = new Intl.NumberFormat(locale(lang), { maximumFractionDigits: 4 }).format(rate);
  return locale(lang) === 'fr-FR' ? `${n} %` : `${n}%`;
}

/**
 * Message d'une erreur HTTP du service facturation : `ProblemDetail.detail` (GlobalExceptionHandler —
 * 422 règle métier, 409, 404, 403…), sinon un `message` (anciens formats), sinon `fallback`. Le
 * serveur ne renvoie jamais `message` seul : lire `detail` d'abord.
 */
export function serverMessage(err: unknown, fallback: string): string {
  const body = (err as { error?: unknown } | null)?.error;
  if (body && typeof body === 'object') {
    const b = body as { detail?: unknown; message?: unknown };
    if (typeof b.detail === 'string' && b.detail.trim()) return b.detail;
    if (typeof b.message === 'string' && b.message.trim()) return b.message;
  }
  return fallback;
}
