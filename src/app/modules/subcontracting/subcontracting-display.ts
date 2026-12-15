import { BadgeVariant } from '@khalilrebhiitec/daf360';
import type { TranslateService } from '@ngx-translate/core';
import { OSTDto, ostBudgetPct, ostIsOver } from './subcontracting.model';
import type { DisplayCurrencyPipe } from '../../shared/display-currency.pipe';

/**
 * Budget et réalisé d'un OST dans la devise d'affichage, comme le P&L : le serveur les a convertis
 * (budget au taux de fin du mois en cours, réalisé coût par coût au taux de son mois). Sans montant
 * converti (ancien serveur), ceux de l'OST au taux du mois en cours.
 */
export function ostBudgetText(pipe: DisplayCurrencyPipe, o: OSTDto): string {
  return o.convertedCurrency
    ? pipe.transform(o.montantBudgetAffaireCcy, o.convertedCurrency, undefined, !!o.fxApproximate)
    : pipe.transform(o.montantBudget, o.devise, 'stock');
}
export function ostRealizedText(pipe: DisplayCurrencyPipe, o: OSTDto): string {
  return o.convertedCurrency
    ? pipe.transform(o.montantRealiseAffaireCcy, o.convertedCurrency, undefined, !!o.fxApproximate)
    : pipe.transform(o.montantRealise, o.devise);
}

/**
 * Single source of truth for how a sous-traitant and an ordre ST are *displayed*.
 *
 * It replaces `statColor()` in the ordres tab, which returned three raw hex triples
 * (`{ bg, color, border }`) painted through `[style]` bindings, and the duplicated
 * `.status-chip--*` rules in the tab SCSS.
 */

/** Libellé d'un circuit de validation : « Validation finale », « Avenant n°2 »,
 *  « Validation de la proposition — tour 3 » (phase NEGOCIATION). */
export function stCircuitLabel(translate: TranslateService,
                               c: { phase: string; avenantNumero?: number | null; tourNumero?: number | null }): string {
  if (c.phase === 'NEGOCIATION' && c.tourNumero) {
    return translate.instant('SUBCONTRACTING.NEGO.CIRCUIT_TITLE', { n: c.tourNumero });
  }
  const phase = translate.instant('SUBCONTRACTING.WF.PHASE.' + c.phase);
  return c.avenantNumero ? `${phase} ${translate.instant('SUBCONTRACTING.AV.NUMERO_SHORT', { n: c.avenantNumero })}` : phase;
}

/** Badge variant for an OST status. */
export const OST_BADGE_VARIANT: Record<string, BadgeVariant> = {
  BROUILLON: 'neutral',
  VALIDATION_INITIALE: 'warning',
  EN_NEGOCIATION: 'info',
  VALIDATION_FINALE: 'warning',
  CONTRAT_EN_ATTENTE: 'info',
  ACTIVE: 'success',
  SUSPENDUE: 'warning',
  REFUSEE: 'danger',
  CLOTUREE: 'neutral',
};

/**
 * `daf-entity-card`'s status slot has three looks: `'inactive'` → grey, `'pending'` →
 * warning, anything else → green (UI-PLAYBOOK §6). The precision stays in `statusLabel`.
 */
export const OST_ENTITY_STATUS: Record<string, 'active' | 'inactive' | 'pending'> = {
  BROUILLON: 'inactive',
  VALIDATION_INITIALE: 'pending',
  EN_NEGOCIATION: 'pending',
  VALIDATION_FINALE: 'pending',
  CONTRAT_EN_ATTENTE: 'pending',
  ACTIVE: 'active',
  SUSPENDUE: 'pending',
  REFUSEE: 'inactive',
  CLOTUREE: 'inactive',
};

/** i18n key for an OST status — replaces the hardcoded-French `OST_STATUT_LABELS`. */
export function ostStatutKey(statut: string): string {
  return `SUBCONTRACTING.WF.STATUT.${statut}`;
}

export const budgetPct = ostBudgetPct;
export const isOver    = ostIsOver;

/**
 * Consumption tone for an ordre's budget bar. `daf-progress-bar` gained a `tertiary`
 * variant in 4.9.0 and that is the "on track" fill everywhere now (§4).
 */
export function budgetVariant(ost: OSTDto): 'tertiary' | 'warning' | 'danger' {
  if (isOver(ost))            return 'danger';
  if (budgetPct(ost) >= 80)   return 'warning';
  return 'tertiary';
}

export function initials(name: string | null | undefined): string {
  if (!name) return '—';
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
}

export function formatDate(d: string | null): string {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** Badge d'une situation de facturation (chantier 2). */
export const SITUATION_BADGE_VARIANT: Record<string, BadgeVariant> = {
  BROUILLON: 'neutral',
  EN_VALIDATION: 'warning',
  REFUSEE: 'danger',
  VALIDEE: 'info',
  EN_ATTENTE_PAIEMENT: 'warning',
  PAYEE: 'success',
};

/** Badge d'un avenant (chantier 2). */
export const AVENANT_BADGE_VARIANT: Record<string, BadgeVariant> = {
  BROUILLON: 'neutral',
  EN_VALIDATION: 'warning',
  APPROUVE: 'success',
  REFUSE: 'danger',
};

/**
 * Période d'une sous-traitance. Du 1er au dernier jour d'un même mois → « décembre 2026 » ;
 * de mois entiers à mois entiers → « novembre 2026 → décembre 2026 » ; sinon les dates
 * (`fmtDay`, format propre à chaque écran) séparées par une flèche.
 */
export function ostPeriodText(debut: string | null | undefined, fin: string | null | undefined,
                              lang: string | null | undefined, fmtDay: (iso: string) => string): string {
  if (!debut || !fin) return `${debut ? fmtDay(debut) : '—'} → ${fin ? fmtDay(fin) : '—'}`;
  const [y1, m1, d1] = debut.slice(0, 10).split('-').map(Number);
  const [y2, m2, d2] = fin.slice(0, 10).split('-').map(Number);
  // Dernier jour du mois de fin : jour 0 du mois suivant (mois JS de 0 à 11).
  const lastDay = new Date(y2, m2, 0).getDate();
  if (d1 !== 1 || d2 !== lastDay || debut.slice(0, 7) > fin.slice(0, 7)) return `${fmtDay(debut)} → ${fmtDay(fin)}`;
  const month = new Intl.DateTimeFormat(lang || 'fr', { month: 'long', year: 'numeric' });
  const first = month.format(new Date(y1, m1 - 1, 15));
  return y1 === y2 && m1 === m2 ? first : `${first} → ${month.format(new Date(y2, m2 - 1, 15))}`;
}
