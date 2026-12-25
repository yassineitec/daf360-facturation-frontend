import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { EntityCardComponent, EntityCardOptions, SkeletonComponent } from '@khalilrebhiitec/daf360';
import { AffaireListItem } from '../affaire.model';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { CurrencyContextService } from '../../../core/currency-context.service';
import { STATUT_ENTITY_STATUS, typeLabel } from '../affaire-display';
import { enumLabel } from '../../../shared/enum-labels';

/**
 * Card view of `/finance/affaires` — one `daf-entity-card` per affaire.
 *
 * Stateless: affaires in, `(open)` out. The page owns the fetch, the filters and the
 * pagination (UI-PLAYBOOK §8b).
 */
@Component({
  selector: 'app-affaires-cards-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EntityCardComponent, SkeletonComponent],
  providers: [DisplayCurrencyPipe],
  host: { class: 'block' },
  // Pastille « 3rd / Interco » : même dessin que sur les cartes de la page clients
  // (clients-cards-section), mais dans le flux, à gauche du nom du client.
  styles: [`
    .client-type {
      display: inline-flex;
      flex-shrink: 0;
      align-items: center;
      gap: 0.25rem;
      padding: 0.25rem 0.625rem;
      border-radius: 9999px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.02em;
      background: var(--color-surface-container);
      color: var(--color-on-surface-variant);
    }
    .client-type .material-symbols-outlined { font-size: 14px; }
    .client-type--group {
      background: color-mix(in srgb, var(--color-tertiary) 15%, transparent);
      color: var(--color-tertiary);
    }
  `],
  template: `
    <!-- Standard breakpoints, not an arbitrary min-[…] variant: these are also
         force-listed in styles.css's @source inline(), so the columns can never be
         dropped by the Tailwind scan and collapse the grid to one card per row.
         NB: never write a backtick inside this template literal (UI-PLAYBOOK §10f) —
         it ends the string and the errors surface on the class members instead. -->
    <div class="grid grid-cols-3 gap-5">

      @if (loading()) {
        @for (i of skeletonSlots(); track i) {
          <daf-skeleton variant="block" radius="xl" width="100%" height="320px" />
        }
      } @else {
        @for (card of cards(); track card.id) {
          <!-- daf-entity-card n'a pas d'emplacement pour un texte dans son pied de
               carte (seuls des boutons icône côté actions, rien côté texte) — le nom du
               client est donc superposé ici, dans notre propre template, à l'endroit où
               vivrait le slot « actions » (coin bas-gauche, symétrique de « Voir le
               détail »). Ancré au BAS de la carte plutôt qu'en haut : contrairement à la
               zone du titre, cette position ne bouge pas quand l'intitulé est long et
               passe sur plusieurs lignes. group / group-hover reproduit le même
               fondu au survol que le pied de carte de la librairie, pour que les deux
               apparaissent et disparaissent ensemble. -->
          <div class="relative group">
            <!-- Un brouillon supprimable porte l'icône Supprimer dans ce même coin : le nom
                 du client se décale alors d'un bouton (28 px + l'écart) pour ne pas la couvrir,
                 et prend la hauteur du bouton (leading-7 = 28 px) — le pied de carte centre
                 ses éléments sur cette hauteur, sans quoi le nom tombait sous la ligne. -->
            <daf-entity-card
              [options]="card.options"
              (cardClick)="open.emit(card.id)"
              (viewClick)="open.emit(card.id)"
              (actionClick)="onAction($event.id, card.id)" />
            <!-- Pastille du type de client (3rd / Interco, même dessin que la page clients)
                 puis le nom du client, sur une ligne. -->
            <div class="absolute bottom-5 flex items-center gap-2 max-w-[60%] opacity-0
                        group-hover:opacity-100 transition-opacity duration-100 pointer-events-none"
                 [class.left-5]="!card.deletable"
                 [class.left-14]="card.deletable"
                 [class.h-7]="card.deletable">
              @if (card.typeLabel) {
                <span class="client-type" [class.client-type--group]="card.group">
                  <span class="material-symbols-outlined">{{ card.group ? 'hub' : 'handshake' }}</span>
                  {{ card.typeLabel }}
                </span>
              }
              <span class="text-[12px] font-semibold text-outline truncate min-w-0">{{ card.clientName }}</span>
            </div>
          </div>
        } @empty {
          <div class="col-span-full flex flex-col items-center gap-2 rounded-xl
                      border border-dashed border-outline-variant/50 px-6 py-14
                      text-center text-on-surface-variant">
            <span class="material-symbols-outlined text-[40px] text-outline-variant">search_off</span>
            <p class="text-body-md">{{ emptyMessage() }}</p>
          </div>
        }
      }

    </div>
  `,
})
export class AffairesCardsSectionComponent {
  private readonly translate = inject(TranslateService);
  private readonly currency  = inject(DisplayCurrencyPipe);
  private readonly currencyContext = inject(CurrencyContextService);

  affaires     = input.required<AffaireListItem[]>();
  /** Libellés des pays par id — résolus par la page, la section reste sans état (§8b). */
  paysLabels   = input<Map<number, string>>(new Map());
  loading      = input(false);
  emptyMessage = input('');
  /** Placeholder count while the first page of a re-fetch is in flight. */
  skeletonCount = input(6);
  /** L'utilisateur peut-il supprimer un brouillon (`FACT_MANAGE_AFFAIRE`) ? Décidé par la page. */
  canDelete     = input(false);

  readonly open = output<number>();
  /** Suppression d'un brouillon demandée — la page confirme puis appelle l'API. */
  readonly remove = output<AffaireListItem>();

  protected onAction(actionId: string, affaireId: number): void {
    if (actionId !== 'delete') return;
    const affaire = this.affaires().find(a => a.id === affaireId);
    if (affaire) this.remove.emit(affaire);
  }

  protected readonly skeletonSlots = computed(() =>
    Array.from({ length: Math.max(1, this.skeletonCount()) }, (_, i) => i),
  );

  /** The affaire's own devise, or the logged-in user's own country default
   *  (never a hardcoded literal) when this list row doesn't carry one. */
  private deviseOf(a: AffaireListItem): string {
    return a.devise ?? this.currencyContext.defaultCurrency() ?? 'EUR';
  }

  /**
   * Libellé court de la période des indicateurs « période » : « nov. 2026 » pour un mois
   * entier, « 03/11/26 → 15/12/26 » sinon ; une borne ouverte (1900 / 9999) devient « … ».
   */
  private periodLabel(fromIso: string, toIso: string): string {
    const lang = this.translate.currentLang() || 'fr';
    const parse = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
    const from = parse(fromIso), to = parse(toIso);
    const openFrom = from.getFullYear() <= 1900, openTo = to.getFullYear() >= 9999;
    const lastDay = new Date(to.getFullYear(), to.getMonth() + 1, 0).getDate();
    if (!openFrom && !openTo && from.getDate() === 1 && to.getDate() === lastDay
        && from.getFullYear() === to.getFullYear() && from.getMonth() === to.getMonth()) {
      return from.toLocaleDateString(lang, { month: 'short', year: 'numeric' });
    }
    const fmt = (d: Date) => d.toLocaleDateString(lang, { day: '2-digit', month: '2-digit', year: '2-digit' });
    return (openFrom ? '…' : fmt(from)) + ' → ' + (openTo ? '…' : fmt(to));
  }

  /**
   * Built in a computed rather than inline in the template so the options object is
   * memoised per data change instead of per change-detection cycle, and the label
   * translation lives in one place (UI-PLAYBOOK §6). `currentLang()` is read so the
   * cards re-translate on a language switch — `translate.instant` is not reactive.
   */
  protected readonly cards = computed<{ id: number; clientName: string; group: boolean; typeLabel: string | null; deletable: boolean; options: EntityCardOptions }[]>(() => {
    this.translate.currentLang();
    const t = (key: string, params?: Record<string, unknown>) => this.translate.instant(key, params);
    const canDelete = this.canDelete();

    return this.affaires().map(a => ({
      id: a.id,
      // Affiché séparément, superposé au pied de carte — voir le template.
      clientName: a.clientName ?? '—',
      // Pastille 3rd / Interco devant le nom (rien si le type est inconnu).
      group: a.clientType === 'INTER_COMPANY',
      typeLabel: a.clientType ? t('CLIENTS.FORM.CLIENT_TYPE_' + a.clientType) : null,
      // Brouillons seulement : le serveur refuse tout autre statut (suppression logique).
      deletable: canDelete && a.statut === 'DRAFT',
      options: {
        variant: 'glass',
        clickable: true,
        actions: canDelete && a.statut === 'DRAFT'
          ? [{ id: 'delete', icon: 'delete', variant: 'danger', tooltip: t('AFFAIRES.LIST.DELETE.ACTION') }]
          : [],
        // No `image`: since lib 4.16 an omitted image renders no avatar badge at all and
        // the title takes the full card width — which is what these cards want.
        metadata: {
          title: a.intitule,
          // Le pays ET le mode de facturation rejoignent le sous-titre plutôt que les
          // indicateurs : `daf-entity-card` n'a pas d'emplacement à pastilles (seuls
          // `title`, `subtitle` et la puce de statut, déjà prise par le statut de
          // l'affaire), et la carte doit rester à QUATRE indicateurs (Budget, RAF,
          // Facturé, Wip) — les quatre sont pris, et un cinquième laisserait une cellule
          // seule dans une grille à deux colonnes. Le sous-titre est justement la ligne
          // d'identification, et le mode en fait partie au même titre que la référence.
          // Le client, lui, est affiché séparément (superposé au pied de carte) plutôt
          // que dans cette ligne — voir le template.
          //
          // Le mode n'est ajouté QUE s'il existe : `enumLabel` rend « — » sur une valeur
          // absente, et `filter(Boolean)` ne retire pas un tiret — le sous-titre d'un
          // brouillon sans mode se terminerait par « · — ».
          subtitle: [
            a.reference,
            this.paysLabels().get(a.paysId),
            a.billingMode ? enumLabel(this.translate, 'BILLING_MODE', a.billingMode) : null,
          ].filter(Boolean).join(' · '),
          status:      STATUT_ENTITY_STATUS[a.statut] ?? 'active',
          statusLabel: t(`AFFAIRES.LIST.TABLE.STATUS.${a.statut}`),
        },
        metricsColumns: 2,
        // Budget + les SIX tuiles de la fiche (/finance/affaires/{id}?tab=overview), dans
        // le même ordre et sous les mêmes libellés : Backlog, Total facturé, Total encaissé,
        // WIP restant, Budget TS, Revenue — mêmes formules que AffaireService#getKpis,
        // calculées côté serveur dans listAffaires (règles du 2026-11-23). Sept indicateurs :
        // la dernière ligne de la grille 2 colonnes n'a qu'une cellule (Revenue).
        // Le RAF RG12 (rafDisponible) reste servi pour le blocage de facturation, mais
        // n'est pas affiché ici.
        metrics: [
          { label: t('AFFAIRES.LIST.TABLE.CARD.BUDGET_LABEL'), value: this.currency.transform(a.budgetPrevisionnel, this.deviseOf(a), 'stock') },
          { label: t('AFFAIRES.DETAIL.KPI.BACKLOG'),  value: this.currency.transform(a.backlog, this.deviseOf(a), 'stock') },
          { label: t('AFFAIRES.DETAIL.KPI.INVOICED'), value: this.currency.transform(a.totalFacture, this.deviseOf(a), 'stock') },
          { label: t('AFFAIRES.DETAIL.KPI.CA'),       value: this.currency.transform(a.totalEncaisse, this.deviseOf(a), 'stock') },
          { label: t('AFFAIRES.DETAIL.KPI.WIP_RESTANT'), value: this.currency.transform(a.wipRestant, this.deviseOf(a), 'stock') },
          { label: t('AFFAIRES.WIP.KPI_TS'),          value: this.currency.transform(a.totalTs, this.deviseOf(a), 'stock') },
          { label: t('AFFAIRES.DETAIL.KPI.REVENUE'),  value: this.currency.transform(a.revenue, this.deviseOf(a), 'stock') },
          // Filtre « Période WIP » actif (option C du 2026-12-25) : trois indicateurs de plus,
          // ce que l'affaire a fait PENDANT la période. Ils remplissent la case laissée vide
          // à côté de Revenue (10 cases = grille 2 colonnes pleine). Les sept montants
          // ci-dessus restent complets, quel que soit le filtre.
          ...(a.periode ? [
            { label: t('AFFAIRES.LIST.TABLE.CARD.PERIOD_WIP',      { period: this.periodLabel(a.periode.from, a.periode.to) }),
              value: this.currency.transform(a.periode.wip, this.deviseOf(a), 'stock') },
            { label: t('AFFAIRES.LIST.TABLE.CARD.PERIOD_INVOICED', { period: this.periodLabel(a.periode.from, a.periode.to) }),
              value: this.currency.transform(a.periode.facture, this.deviseOf(a), 'stock') },
            { label: t('AFFAIRES.LIST.TABLE.CARD.PERIOD_COLLECTED', { period: this.periodLabel(a.periode.from, a.periode.to) }),
              value: this.currency.transform(a.periode.encaisse, this.deviseOf(a), 'stock') },
          ] : []),
        ],
        viewLabel: t('AFFAIRES.LIST.TABLE.SEE_DETAIL'),
      } satisfies EntityCardOptions,
    }));
  });
}
