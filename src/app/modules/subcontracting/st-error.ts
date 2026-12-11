import { TranslateService } from '@ngx-translate/core';
import { StWorkflowService } from './st-workflow.service';

/** Texte d'erreur des écrans sous-traitance : 422 → libellé de la règle
 *  (`SUBCONTRACTING.WF.ERR.<rule>`) s'il existe, sinon `detail` du serveur ; 403 → accès refusé ;
 *  sinon la clé de repli. */
export function stErrorText(translate: TranslateService, e: unknown, fallbackKey = 'ERRORS.SERVER'): string {
  const { key, detail } = StWorkflowService.errorKey(e);
  const translated = key ? translate.instant(key) : null;
  if (translated && translated !== key) return translated;
  if ((e as { status?: number })?.status === 403) return translate.instant('ERRORS.FORBIDDEN');
  return detail || translate.instant(fallbackKey);
}
