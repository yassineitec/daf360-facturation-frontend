import { TranslateService } from '@ngx-translate/core';
import { StWorkflowService } from './st-workflow.service';

/** Règles dont le `detail` du serveur porte les chiffres du refus (cumul, budget, % déjà saisis) :
 *  le libellé traduit est suivi de ce détail. RG_12 : cumul validé > budget en vigueur ;
 *  RG_07 : cumul des % d'avancement > 100 %. Les autres règles n'affichent que leur libellé. */
const RULES_WITH_FIGURES = new Set(['RG_12', 'RG_07']);

/** Texte d'erreur des écrans sous-traitance : 422 → libellé de la règle
 *  (`SUBCONTRACTING.WF.ERR.<rule>`) s'il existe, sinon `detail` du serveur ; 403 → accès refusé ;
 *  sinon la clé de repli. */
export function stErrorText(translate: TranslateService, e: unknown, fallbackKey = 'ERRORS.SERVER'): string {
  const { key, detail } = StWorkflowService.errorKey(e);
  const translated = key ? translate.instant(key) : null;
  if (translated && translated !== key) {
    const rule = (e as { error?: { rule?: string } })?.error?.rule ?? '';
    return RULES_WITH_FIGURES.has(rule) && detail ? `${translated} — ${detail}` : translated;
  }
  if ((e as { status?: number })?.status === 403) return translate.instant('ERRORS.FORBIDDEN');
  return detail || translate.instant(fallbackKey);
}
