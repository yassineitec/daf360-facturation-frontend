import { computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslateService } from '@ngx-translate/core';
import { SelectOption } from '@khalilrebhiitec/daf360';
import { HeaderPaysService } from '../../core/header-pays.service';
import { AffaireService } from '../affaires/affaire.service';
import { PaysRefDto } from '../affaires/affaire.model';
import { flagDataUri } from '../../shared/country-flags';

/** Valeur du choix « Tout le groupe » dans les sélecteurs de pays (règle / modèle sans pays). */
export const GROUP_SCOPE = 'GROUP';

function toIds(values: readonly (string | number)[] | string | undefined | null): number[] {
  const list = typeof values === 'string' ? values.split(',') : (values ?? []);
  return [...new Set(list.map(Number).filter(id => Number.isInteger(id) && id > 0))];
}

/**
 * Le pays des écrans d'administration finance dont chaque ligne est « du groupe » ou
 * « d'un pays » (relances factures, relances fournisseurs, modèles d'e-mail WIP) — même règle
 * que l'onglet Listes :
 *
 * - **affichage** : filtre « Pays » de l'écran s'il est rempli, sinon les drapeaux cochés,
 *   sinon (« Tous les pays ») tous les pays du sélecteur de la barre. Les lignes du groupe
 *   (`paysId` null) s'appliquent partout : elles restent toujours visibles ;
 * - **création** : pré-remplie avec ce que l'on regarde — les pays du filtre ou des drapeaux,
 *   et « Tout le groupe » quand rien n'est coché. Une ligne est créée par pays coché.
 *
 * Ids FINANCE (`pays_ref.id`), traduits depuis les drapeaux par `HeaderPaysService`.
 */
export function injectAdminPaysScope() {
  const header    = inject(HeaderPaysService);
  const translate = inject(TranslateService);
  const pays = toSignal(inject(AffaireService).getPays(), { initialValue: [] as PaysRefDto[] });

  /** Filtre « Pays » de l'écran (ids en chaîne, pour `daf-select`) ; vide = règle des drapeaux. */
  const filter = signal<string[]>([]);

  const flags = computed(() => toIds(header.paysList()));

  /** Les pays affichés. Vide tant que les référentiels ne sont pas arrivés (tout est alors montré). */
  const ids = computed<number[]>(() => {
    const picked = toIds(filter());
    if (picked.length) return picked;
    if (flags().length) return flags();
    return header.headerPaysIds() ?? [];
  });

  /** Une ligne du groupe est toujours affichée ; celle d'un pays, si ce pays l'est. */
  const shows = (paysId: number | null | undefined): boolean =>
    paysId == null || !ids().length || ids().includes(paysId);

  const label = (p: PaysRefDto): string =>
    (translate.currentLang() === 'en' && p.englishLabel) || p.frenchLabel;

  /** « Tout le groupe » pour `null`, sinon le libellé du pays dans la langue affichée. */
  const name = (paysId: number | null | undefined): string => {
    if (paysId == null) return translate.instant('ADMIN.PAYS_SCOPE.GROUP');
    const p = pays().find(x => x.id === paysId);
    return p ? label(p) : `#${paysId}`;
  };

  /** Tous les pays (création possible partout), ceux du sélecteur de la barre en tête. */
  const options = computed<SelectOption[]>(() => {
    translate.currentLang();
    const inHeader = new Set(header.headerPaysIds() ?? []);
    const list = pays();
    return [...list.filter(p => inHeader.has(p.id)), ...list.filter(p => !inHeader.has(p.id))]
      .map(p => ({ value: String(p.id), label: `${label(p)} (${p.isoCode})`, imageUrl: flagDataUri(p.isoCode) }));
  });

  /** Options du formulaire : « Tout le groupe » d'abord, puis les pays. */
  const formOptions = computed<SelectOption[]>(() => [
    { value: GROUP_SCOPE, label: translate.instant('ADMIN.PAYS_SCOPE.GROUP'), icon: 'public' },
    ...options(),
  ]);

  /** Choix pré-rempli à la création : ce que l'écran regarde, « Tout le groupe » si rien n'est coché. */
  const defaultSelection = (): string[] => {
    const picked = toIds(filter());
    const chosen = picked.length ? picked : flags();
    return chosen.length ? chosen.map(String) : [GROUP_SCOPE];
  };

  /** « Tout le groupe » exclut les pays (et inversement) : le dernier choix l'emporte. */
  const normalize = (previous: readonly string[], next: readonly string[]): string[] => {
    const hasGroup = next.includes(GROUP_SCOPE);
    if (hasGroup && !previous.includes(GROUP_SCOPE)) return [GROUP_SCOPE];
    return hasGroup && next.length > 1 ? next.filter(v => v !== GROUP_SCOPE) : [...next];
  };

  /** Sélection → `paysId` à écrire (`null` = groupe). Vide = rien de choisi. */
  const toPaysIds = (selection: readonly string[]): (number | null)[] =>
    selection.includes(GROUP_SCOPE) ? [null] : toIds(selection);

  const selectionOf = (paysId: number | null | undefined): string[] =>
    [paysId == null ? GROUP_SCOPE : String(paysId)];

  return { filter, ids, shows, name, options, formOptions, defaultSelection, normalize, toPaysIds, selectionOf };
}
