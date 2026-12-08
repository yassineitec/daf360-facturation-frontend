/**
 * Libellé et couleur d'un statut de taux mensuel (`pl_monthly_exchange_rates.status`), partagés par
 * les écrans « Par mois » et « Historique d'une paire » d'Administration → Taux mensuels.
 * Le code technique (CONFIRMED, SOURCED…) reste celui du serveur ; seul l'affichage est traduit
 * (`REPORTING.PL_CATALOGUE.FX.STATUS.*`), avec une explication en info-bulle (`STATUS_HINT.*`).
 */
export type FxStatusVariant = 'success' | 'warning' | 'info' | 'neutral' | 'danger';

export interface FxStatusView {
  labelKey: string;
  hintKey: string;
  variant: FxStatusVariant;
  icon?: string;
}

const KNOWN = ['CONFIRMED', 'SOURCED', 'DERIVED', 'SEED', 'REVIEW'];

export function fxStatusView(status: string): FxStatusView {
  const s = KNOWN.includes(status) ? status : 'SEED';
  const variant: FxStatusVariant =
    s === 'CONFIRMED' ? 'success'
    : s === 'SOURCED' ? 'warning'
    : s === 'DERIVED' ? 'info'
    : s === 'REVIEW' ? 'danger'
    : 'neutral';
  return {
    labelKey: `REPORTING.PL_CATALOGUE.FX.STATUS.${s}`,
    hintKey: `REPORTING.PL_CATALOGUE.FX.STATUS_HINT.${s}`,
    variant,
    // Un taux confirmé est verrouillé (le serveur refuse toute modification) : le cadenas le dit.
    icon: s === 'CONFIRMED' ? 'lock' : undefined,
  };
}

/** « décembre 2026 » pour « 2026-12 » (langue courante), la valeur brute si le format est invalide. */
export function monthLabel(month: string, lang: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return month;
  return new Date(Number(m[1]), Number(m[2]) - 1, 1)
    .toLocaleDateString(lang === 'en' ? 'en-GB' : 'fr-FR', { month: 'long', year: 'numeric' });
}
