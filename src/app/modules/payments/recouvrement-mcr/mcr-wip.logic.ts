import type { McrWipComparisonDto, McrWipSource, McrWipSourceComparison } from './mcr.model';
import { formatNativeAmount } from '../recouvrement-format';
import { formatDate } from '../payments-display';
import { periodLabel } from '../recouvrement-provisions/provision.logic';

/**
 * Source du WIP du MCR (F.06 phase 3, WP3.5 — fournisseur WP3.4 / REC-08), en règles pures testées sans DOM.
 *
 * - Deux sources : `PL_INTERIM` « WIP du P&L (intérimaire) », la valeur par défaut, et `PM_TOOL` « WIP de
 *   l'outil PM ». Une valeur absente ou inconnue vaut PL_INTERIM (règle du serveur, `McrWipSource.orDefault`).
 * - L'outil PM est indisponible aujourd'hui (DAF_ODS n'a ni avancement ni historique daté) : avec PM_TOOL le MCR
 *   retombe sur le WIP du P&L et chaque calcul est marqué approché — l'écran l'annonce dès que PM_TOOL est choisi,
 *   sauf si la comparaison du serveur dit explicitement que l'outil PM est disponible.
 * - La comparaison (`GET /mcr/wip-comparison`) suit les paramètres ENREGISTRÉS ; l'historique MCR n'est jamais
 *   recalculé.
 */

export const MCR_WIP_SOURCES: readonly McrWipSource[] = ['PL_INTERIM', 'PM_TOOL'];
export const MCR_WIP_DEFAULT: McrWipSource = 'PL_INTERIM';

/** Valeur connue (casse ignorée), sinon la valeur par défaut — comme le serveur. */
export function normalizeWipSource(raw: string | null | undefined): McrWipSource {
  const s = (raw ?? '').trim().toUpperCase();
  return (MCR_WIP_SOURCES as readonly string[]).includes(s) ? s as McrWipSource : MCR_WIP_DEFAULT;
}

export interface McrWipSourceView {
  source:  McrWipSource;
  key:     string;
  hintKey: string;
  icon:    string;
}

/** Libellé FR / EN (clé i18n), explication et icône d'une source. */
export function wipSourceView(raw: string | null | undefined): McrWipSourceView {
  const source = normalizeWipSource(raw);
  return {
    source,
    key: `RECOUVREMENT.MCR.WIP.SOURCE.${source}`,
    hintKey: `RECOUVREMENT.MCR.WIP.SOURCE_HINT.${source}`,
    icon: source === 'PM_TOOL' ? 'engineering' : 'table_chart',
  };
}

/**
 * Avertissement « outil PM indisponible, repli sur le WIP du P&L (approché) » : dès que PM_TOOL est choisi
 * (dans le formulaire ou enregistré), sauf si le serveur dit l'outil PM disponible. Comparaison inconnue
 * (pas encore chargée, refusée, en erreur) → l'avertissement reste : c'est l'état documenté.
 */
export function wipFallbackWarning(selected: string | null | undefined,
                                   comparison: Pick<McrWipComparisonDto, 'pmTool'> | null | undefined): boolean {
  if (normalizeWipSource(selected) !== 'PM_TOOL') return false;
  return comparison?.pmTool?.available !== true;
}

/** Une donnée manquante dans la langue de l'écran (libellé de l'autre langue, puis code, en repli). */
export interface McrWipMissingView { code: string; label: string; }

export interface McrWipSourceRowView {
  available:      boolean;
  /** `RECOUVREMENT.MCR.WIP.STATUS.AVAILABLE` / `…UNAVAILABLE`. */
  statusKey:      string;
  wip:            string | null;
  intercompany:   string | null;
  wipAfter:       string | null;
  intercompanyAfter: string | null;
  missing:        McrWipMissingView[];
}

export interface McrWipComparisonView {
  asOf:            string;
  currency:        string;
  /** « Novembre 2026 » ; `null` : aucun mois P&L clôturé (WIP du P&L = 0). */
  referenceMonth:  string | null;
  factor:          string;
  selected:        McrWipSourceView;
  effective:       McrWipSourceView;
  fallback:        boolean;
  plInterim:       McrWipSourceRowView;
  pmTool:          McrWipSourceRowView;
}

function locale(lang: string | null | undefined): string {
  return (lang ?? '').toLowerCase().startsWith('en') ? 'en-GB' : 'fr-FR';
}

function sourceRow(s: McrWipSourceComparison | null | undefined, currency: string,
                   lang: string | null | undefined): McrWipSourceRowView {
  const en = (lang ?? '').toLowerCase().startsWith('en');
  const available = s?.available === true;
  const money = (v: number | null | undefined) => (available && v != null ? formatNativeAmount(v, currency, lang) : null);
  return {
    available,
    statusKey: available ? 'RECOUVREMENT.MCR.WIP.STATUS.AVAILABLE' : 'RECOUVREMENT.MCR.WIP.STATUS.UNAVAILABLE',
    wip: money(s?.wip),
    intercompany: money(s?.intercompanyWip),
    wipAfter: money(s?.wipAfterFactor),
    intercompanyAfter: money(s?.intercompanyWipAfterFactor),
    missing: (s?.missingData ?? [])
      .filter(m => !!m && !!(m.code ?? '').trim())
      .map(m => {
        const fr = (m.labelFr ?? '').trim();
        const enLabel = (m.labelEn ?? '').trim();
        return { code: m.code.trim(), label: (en ? enLabel || fr : fr || enLabel) || m.code.trim() };
      }),
  };
}

/**
 * La comparaison pour l'écran : sources paramétrée / utilisée, repli, WIP du P&L (brut et après facteur, mois de
 * référence), statut de l'outil PM et ses données manquantes dans la langue de l'écran. Une source indisponible
 * n'a JAMAIS de valeur affichée.
 */
export function wipComparisonView(dto: McrWipComparisonDto, lang: string | null | undefined): McrWipComparisonView {
  const currency = (dto.currency ?? '').trim().toUpperCase();
  const factor = dto.wipFactor == null || !Number.isFinite(dto.wipFactor) ? '—'
    : new Intl.NumberFormat(locale(lang), { maximumFractionDigits: 4 }).format(dto.wipFactor);
  return {
    asOf: dto.asOf ? formatDate(dto.asOf, lang) : '',
    currency,
    referenceMonth: dto.plReferenceMonth ? periodLabel(dto.plReferenceMonth, lang) : null,
    factor,
    selected: wipSourceView(dto.selectedSource),
    effective: wipSourceView(dto.effectiveSource),
    fallback: !!dto.fallback,
    plInterim: sourceRow(dto.plInterim, currency, lang),
    pmTool: sourceRow(dto.pmTool, currency, lang),
  };
}
