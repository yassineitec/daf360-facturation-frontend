import type { CurrencyRateService, FxAt } from '../core/currency-rate.service';

/** Un montant à additionner pour l'affichage : sa devise, sa date, et s'il est déjà provisoire. */
export interface DatedAmount {
  amount: number;
  currency: string;
  /** Date du montant (taux moyen de son mois) ; absent = mois en cours. */
  at?: FxAt;
  /** Déjà converti par le serveur avec un taux provisoire. */
  approximate?: boolean;
}

/**
 * Somme de montants datés dans la devise d'affichage {@code target}, chacun converti au taux de son
 * propre mois avant d'être additionné — comme le P&L, plutôt qu'un total converti d'un seul taux.
 * {@code approximate} est vrai si un montant était déjà provisoire ou a demandé un taux provisoire.
 * Formater ensuite avec `displayCurrency` en passant {@code target} comme devise source (aucune
 * nouvelle conversion) et {@code approximate} comme drapeau.
 */
export function sumInCurrency(rates: Pick<CurrencyRateService, 'convert' | 'needsFallbackRate'>,
                              target: string, items: Iterable<DatedAmount>): { amount: number; approximate: boolean } {
  let amount = 0;
  let approximate = false;
  const to = target.toUpperCase();
  for (const it of items) {
    amount += rates.convert(it.amount, it.currency, target, it.at);
    approximate ||= !!it.approximate || (it.currency.toUpperCase() !== to
      && (rates.needsFallbackRate(it.currency, it.at) || rates.needsFallbackRate(target, it.at)));
  }
  return { amount, approximate };
}

/**
 * Mois de conversion (« YYYY-MM ») d'un montant rattaché à une période de WIP, de TS ou de
 * facturation : le mois de la période (periodYear/periodMonth, celui où le P&L le range), sinon le
 * mois de fin de la période, sinon de son début ; absent = mois en cours.
 */
export function periodFxAt(p: {
  periodYear?: number | null; periodMonth?: number | null;
  periodDateFrom?: string | null; periodDateTo?: string | null;
} | null | undefined): FxAt {
  if (!p) return undefined;
  if (p.periodYear && p.periodMonth) return `${p.periodYear}-${String(p.periodMonth).padStart(2, '0')}`;
  return (p.periodDateTo ?? p.periodDateFrom ?? undefined)?.slice(0, 7);
}
