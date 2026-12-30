import {
  ChangeDetectionStrategy, Component, computed, inject, input, output, signal,
} from '@angular/core';
import { Observable } from 'rxjs';
import { TranslateService } from '@ngx-translate/core';
import {
  DafCellDirective, DataTableComponent, PaginationComponent, SearchToolbarComponent,
} from '@khalilrebhiitec/daf360';
import type {
  BadgeCell, BadgeVariant, FilterField, FilterResult, SearchToolbarFilterConfig,
  SortDirection, TableAction, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';

import { enumLabel, humanise } from '../enum-labels';
import { TableSort, delegatedSort, sortTableRows, tableTools, toTableSort } from '../table-tools';
import { ExportService } from '../../core/export.service';
import { ExcelExportButtonComponent } from '../excel-export-button.component';
import { DafModalComponent } from '../daf-modal.component';
import { RowActionsMenuComponent, rowMenuColumn } from '../row-actions-menu.component';

/** Une ligne d'historique telle que la renvoient `GET …/{id}/historique` (affaire, client). */
export interface HistoryEntry {
  id:          string;
  category:    string;
  eventType:   string;
  performedAt: string;
  userId:      number | null;
  userName:    string | null;
  reference:   string | null;
  comment:     string | null;
  changes:     { field: string; before: string | null; after: string | null }[];
  /** Objet ouvrable depuis le fil (INVOICE, TS…) et son id — absent si la ligne n'en cite pas. */
  linkType?:   string | null;
  linkId?:     number | null;
}

/** Une ligne de l'export Excel : libellés déjà traduits, dans l'ordre de l'écran. */
export interface HistoryExportRow {
  id: string; date: string; category: string; event: string;
  reference: string | null; user: string; details: string;
}

/** Libellés communs : le préfixe propre à la page (`i18n`) d'abord, puis celui de l'affaire. */
const COMMON_PREFIX = 'AFFAIRES.HISTORY';

/** Les événements qui retirent ou refusent quelque chose : pastille rouge. */
const DANGER_ACTIONS = /(SUPPRESSION|ANNULE|DESACTIVEE|CANCEL|DELETE|REJECT|RETURN|REMOVE|DISPUTE|DEACTIVATE|REVOKE)/;

/** Champ de statut → domaine d'énumération (`ENUMS.<domaine>.<code>`). */
const STATUS_DOMAINS: Record<string, string> = {
  statutLigne:   'BILLING_LINE_STATUT',
  statutLot:     'BILLING_LOT_STATUT',
  statutTaux:    'WIP_TAUX_STATUT',
  statutFrais:   'EXPENSE_STATUT',
  statutFacture: 'INVOICE_STATUT',
  statutOst:     'OST_STATUT',
  statutTransaction: 'BANK_MATCH_STATUT',
};

/** Champs de date (« 2026-11-16 » ou ISO complet) affichés au format local. */
const DATE_FIELDS = new Set([
  'dateDebut', 'dateFin', 'dateDebutFacturation', 'dateFinContractuelle', 'datePremiereEcheance',
  'dueDate', 'periodFrom', 'periodTo', 'emittedAt', 'dateOperation', 'datePaiement',
  'INVOICE_DATE', 'DUE_DATE',
]);

/** Champs booléens (« true » / « false ») affichés Oui / Non. */
const BOOLEAN_FIELDS = new Set(['budget_valide', 'deleted', 'isPrimary', 'isActive']);

/** Jour local 'YYYY-MM-DD' — jamais `toISOString()`, qui décale d'un jour en UTC. */
function toIsoDay(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** Couleur (jeton de la lib) d'une pastille du fil, par variante de badge. */
const VARIANT_COLOR: Record<string, string> = {
  primary:   'var(--color-primary, #1d2b3e)',
  secondary: 'var(--color-secondary, #4648d4)',
  info:      'var(--color-info, #0284c7)',
  teal:      'var(--color-tertiary, #00c1ad)',
  success:   'var(--color-success, #00c1ad)',
  warning:   'var(--color-warning, #f59e0b)',
  danger:    'var(--color-danger, #dc2626)',
  neutral:   'var(--color-outline, #75777d)',
};

/** Événements affichés par « page » du fil. */
const FEED_PAGE = 30;

/** Initiales d'un nom (« Abdellatif SASSI » → « AS »). */
function initialsOf(name: string): string {
  const parts = name.replace(/^#/, '').trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map(p => p[0]!.toUpperCase()).join('') || '?';
}

interface ChangeView { field: string; before: string; after: string; created: boolean }

interface DetailView {
  date: string; category: string; event: string; user: string;
  reference: string | null; comment: string | null; changes: ChangeView[];
}

/**
 * Tableau d'historique d'une fiche (affaire, client…) : recherche, filtres (domaine,
 * événement, période), tri et pagination côté client sur toutes les lignes, export Excel,
 * et « Consulter » qui ouvre le détail complet d'une ligne.
 *
 * Les libellés propres à la page (catégories, événements, champs, recherche, vide) sont
 * cherchés sous `i18n` puis, à défaut, sous `AFFAIRES.HISTORY` : une page n'ajoute que ce
 * qui lui est propre.
 */
@Component({
  selector: 'app-history-table',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SearchToolbarComponent, DataTableComponent, DafCellDirective,
    PaginationComponent, ExcelExportButtonComponent, DafModalComponent, RowActionsMenuComponent,
  ],
  host: { class: 'block' },
  // Styles du mode « fil » en CSS du composant (pas de classes Tailwind neuves : le CSS
  // servi par un remote ne contient que les classes déjà vues au build).
  styles: [`
    .feed-chip {
      display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px;
      border-radius: 999px; font-size: 13px; font-weight: 600; cursor: pointer;
      background: var(--color-surface-container-lowest, #fff);
      border: 1px solid color-mix(in srgb, var(--color-outline-variant) 70%, transparent);
      color: var(--color-on-surface-variant); transition: border-color .15s, background-color .15s;
    }
    .feed-chip:hover { border-color: var(--color-tertiary, #00c1ad); }
    .feed-chip:focus-visible { outline: 2px solid color-mix(in srgb, var(--color-tertiary, #00c1ad) 50%, transparent); outline-offset: 2px; }
    .feed-chip--on {
      border-color: var(--color-tertiary, #00c1ad); color: var(--color-on-surface);
      background: color-mix(in srgb, var(--color-tertiary, #00c1ad) 10%, var(--color-surface-container-lowest, #fff));
    }
    .feed-chip__dot   { width: 8px; height: 8px; border-radius: 50%; }
    .feed-chip__count { font-size: 11px; font-weight: 700; opacity: .7; font-variant-numeric: tabular-nums; }

    .feed-day {
      position: sticky; top: 0; z-index: 1; margin: 0; padding: 10px 0 8px;
      font-size: 11px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase;
      color: var(--color-on-surface-variant); background: var(--color-surface-container-lowest, #fff);
    }
    .feed-list { list-style: none; margin: 0 0 8px; padding: 0 0 0 6px; }
    .feed-item {
      position: relative; display: grid; grid-template-columns: 12px 1fr; gap: 14px;
      padding: 0 0 18px;
    }
    /* La ligne verticale qui relie les pastilles d'un même jour. */
    .feed-item::before {
      content: ''; position: absolute; left: 5px; top: 14px; bottom: 0; width: 2px;
      background: color-mix(in srgb, var(--color-outline-variant) 60%, transparent);
    }
    .feed-item:last-child::before { display: none; }
    .feed-item__dot {
      position: relative; z-index: 1; width: 12px; height: 12px; margin-top: 5px; border-radius: 50%;
      box-shadow: 0 0 0 3px var(--color-surface-container-lowest, #fff);
    }
    .feed-item__time { font-size: 12px; font-weight: 600; color: var(--color-on-surface-variant); font-variant-numeric: tabular-nums; }
    .feed-item__tag  { flex: none; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; white-space: nowrap; }
    .feed-avatar {
      display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px;
      border-radius: 50%; font-size: 10px; font-weight: 800;
      background: var(--color-primary-container, #dde3ea); color: var(--color-primary, #1d2b3e);
    }
    .feed-ref {
      display: inline-flex; align-items: center; gap: 4px; align-self: flex-start; padding: 0; border: 0;
      background: none; cursor: pointer; font-size: 13px; font-weight: 600; color: var(--color-secondary, #4648d4);
    }
    .feed-ref:hover { text-decoration: underline; }
    .feed-ref .material-symbols-outlined { font-size: 14px; }
    .feed-more {
      align-self: flex-start; padding: 0; border: 0; background: none; cursor: pointer;
      font-size: 12px; font-weight: 600; color: var(--color-tertiary, #00c1ad);
    }
    .feed-more:hover { text-decoration: underline; }
    .feed-show-more {
      align-self: center; padding: 8px 16px; border-radius: 999px; cursor: pointer;
      font-size: 13px; font-weight: 600; color: var(--color-on-surface);
      background: var(--color-surface-container-lowest, #fff);
      border: 1px solid color-mix(in srgb, var(--color-outline-variant) 70%, transparent);
    }
    .feed-show-more:hover { border-color: var(--color-tertiary, #00c1ad); }
  `],
  template: `
    @let l = labels();
    @if (mode() === 'feed') {
    <!-- ══ Mode « fil d'activité » (panneau latéral) : un groupe par jour, une pastille de
         domaine sur la ligne verticale, l'auteur seulement quand il change, l'avant → après
         sur toute la largeur. Mêmes données, recherche, filtres et export que le tableau. -->
    <div class="flex flex-col gap-4">
      <daf-search-toolbar [card]="false"
        [placeholder]="l.search"
        [value]="search()"
        [debounce]="300"
        (valueChange)="onSearch($event)"
        [filterFields]="filterFields()"
        [filterConfig]="filterConfig()"
        (filterApply)="onFilter($event)">
        <app-excel-export-button [title]="l.export"
          [disabled]="sortedRows().length === 0"
          [loading]="exporting()"
          (pressed)="exportExcel()" />
      </daf-search-toolbar>

      <!-- Domaines en un clic (synchronisés avec le filtre « Domaine »). -->
      @if (categoryChips().length > 1) {
        <div class="flex flex-wrap gap-2" role="group" [attr.aria-label]="l.colCategory">
          <button type="button" class="feed-chip" [class.feed-chip--on]="!category().length"
                  [attr.aria-pressed]="!category().length" (click)="setCategory('')">
            {{ l.all }} <span class="feed-chip__count">{{ entries().length }}</span>
          </button>
          @for (c of categoryChips(); track c.value) {
            <button type="button" class="feed-chip" [class.feed-chip--on]="category().includes(c.value)"
                    [attr.aria-pressed]="category().includes(c.value)" (click)="setCategory(c.value)">
              <span class="feed-chip__dot" [style.background]="c.color"></span>
              {{ c.label }} <span class="feed-chip__count">{{ c.count }}</span>
            </button>
          }
        </div>
      }

      @if (error()) {
        <div class="flex items-center gap-2 rounded-xl bg-danger/10 px-4 py-3 text-body-md text-danger">
          <span class="material-symbols-outlined text-headline-md">error</span>{{ l.error }}
        </div>
      }

      @if (loading()) {
        <div class="flex flex-col gap-3" aria-busy="true">
          @for (i of [1, 2, 3, 4]; track i) {
            <div class="h-14 animate-pulse rounded-xl bg-surface-container"></div>
          }
        </div>
      } @else if (!feedGroups().length) {
        <div class="flex flex-col items-center gap-2 py-10 text-center text-on-surface-variant">
          <span class="material-symbols-outlined" style="font-size:2rem">history</span>
          <p class="text-body-md">{{ l.empty }}</p>
        </div>
      } @else {
        @for (g of feedGroups(); track g.day) {
          <section class="flex flex-col">
            <h4 class="feed-day">{{ g.label }}</h4>
            <ol class="feed-list">
              @for (it of g.items; track it.v.entry.id) {
                <li class="feed-item">
                  <span class="feed-item__dot" [style.background]="it.color" aria-hidden="true"></span>
                  <div class="flex min-w-0 flex-col gap-1">
                    <div class="flex items-start justify-between gap-3">
                      <div class="flex min-w-0 items-baseline gap-2">
                        <time class="feed-item__time" [attr.datetime]="it.v.entry.performedAt">{{ it.time }}</time>
                        <span class="text-body-md font-semibold text-on-surface">{{ it.v.event }}</span>
                      </div>
                      <div class="flex flex-none items-center gap-2">
                        <span class="feed-item__tag" [style.color]="it.color"
                              [style.background]="'color-mix(in srgb, ' + it.color + ' 12%, transparent)'">{{ it.v.category }}</span>
                        <!-- L'auteur sur CHAQUE événement : initiales, nom complet au survol. -->
                        <span class="feed-avatar" role="img" [title]="it.v.user" [attr.aria-label]="it.v.user">{{ it.initials }}</span>
                      </div>
                    </div>

                    @if (it.v.entry.reference) {
                      @if (it.v.entry.linkType && it.v.entry.linkId != null) {
                        <button type="button" class="feed-ref" [title]="l.open" (click)="openLink.emit(it.v.entry)">
                          {{ it.v.entry.reference }}
                          <span class="material-symbols-outlined" aria-hidden="true">open_in_new</span>
                        </button>
                      } @else {
                        <span class="text-body-sm text-on-surface-variant">{{ it.v.entry.reference }}</span>
                      }
                    }

                    @if (it.v.changes.length) {
                      <ul class="flex flex-col gap-0.5 text-body-sm">
                        @for (c of (isExpanded(it.v.entry.id) ? it.v.changes : it.v.changes.slice(0, 3)); track $index) {
                          <li class="text-on-surface-variant">
                            <span class="font-semibold">{{ c.field }} :</span>
                            @if (!c.created) {
                              <span class="line-through opacity-70">{{ c.before }}</span>
                              <span aria-hidden="true"> → </span>
                            }
                            <span class="font-semibold text-on-surface">{{ c.after }}</span>
                          </li>
                        }
                      </ul>
                    }

                    <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
                      @if (it.v.changes.length > 3) {
                        <button type="button" class="feed-more" (click)="toggleExpanded(it.v.entry.id)">
                          {{ isExpanded(it.v.entry.id) ? l.less : '+' + (it.v.changes.length - 3) + ' ' + l.moreChanges }}
                        </button>
                      }
                      @if (it.v.changes.length || it.v.entry.comment) {
                        <button type="button" class="feed-more" (click)="openDetailFromView(it.v)">{{ l.viewDetail }}</button>
                      }
                    </div>

                    @if (it.v.entry.comment) {
                      <p class="whitespace-pre-line text-body-sm italic text-on-surface-variant">{{ it.v.entry.comment }}</p>
                    }

                    @if (it.showUser) {
                      <div class="mt-0.5 flex items-center gap-2 text-body-sm text-on-surface-variant">
                        <span class="material-symbols-outlined" style="font-size:16px" aria-hidden="true">person</span>{{ it.v.user }}
                      </div>
                    }
                  </div>
                </li>
              }
            </ol>
          </section>
        }

        @if (feedHasMore()) {
          <button type="button" class="feed-show-more" (click)="showMore()">
            {{ l.showMore }} ({{ filtered().length - feedShown() }})
          </button>
        }
      }
    </div>
    } @else {
    <div class="flex flex-col gap-4">
      <daf-search-toolbar
        [placeholder]="l.search"
        [value]="search()"
        [debounce]="300"
        (valueChange)="onSearch($event)"
        [filterFields]="filterFields()"
        [filterConfig]="filterConfig()"
        (filterApply)="onFilter($event)"
        [table]="historyTable">
        <app-excel-export-button [title]="l.export"
          [disabled]="sortedRows().length === 0"
          [loading]="exporting()"
          (pressed)="exportExcel()" />
      </daf-search-toolbar>

      @if (error()) {
        <div class="flex items-center gap-2 rounded-xl bg-danger/10 px-4 py-3 text-body-md text-danger">
          <span class="material-symbols-outlined text-headline-md">error</span>{{ l.error }}
        </div>
      }

      <daf-data-table #historyTable [columns]="columns()" [rows]="rows()" [config]="config()"
                      (sortChange)="onSort($event)" (resetClick)="onSort(null)"
                      (rowClick)="openDetail($event)">
        <ng-template dafCell="event" let-row>
          <div class="flex flex-col gap-0.5">
            <span class="text-body-md font-semibold text-on-surface">{{ row['_event'] }}</span>
            @if (row['_reference']) {
              <span class="text-body-sm text-on-surface-variant">{{ row['_reference'] }}</span>
            }
          </div>
        </ng-template>

        <ng-template dafCell="details" let-row>
          @let changes = $any(row['_changes']);
          @if (changes.length || row['_comment']) {
            <div class="flex flex-col gap-0.5 text-body-sm">
              @for (c of changes; track $index) {
                <div class="text-on-surface-variant">
                  <span class="font-semibold">{{ c.field }} :</span>
                  @if (!c.created) {
                    <span class="line-through opacity-70">{{ c.before }}</span> →
                  }
                  <span class="font-semibold text-on-surface">{{ c.after }}</span>
                </div>
              }
              @if (row['_comment']) {
                <div class="italic text-on-surface-variant">{{ row['_comment'] }}</div>
              }
            </div>
          } @else {
            <span class="text-on-surface-variant">—</span>
          }
        </ng-template>

        <!-- Consulter — menu ⋮ en fin de ligne. -->
        <ng-template dafCell="_actions" let-row>
          <fact-row-actions [actions]="rowActions()" [row]="row" />
        </ng-template>
      </daf-data-table>

      @if (sortedRows().length > 0) {
        <daf-pagination
          [currentPage]="currentPage()"
          [totalPages]="totalPages()"
          [totalElements]="sortedRows().length"
          [pageSize]="pageSize()"
          [perPageLabel]="l.perPage"
          [summaryLabel]="l.summary"
          [firstPageLabel]="l.firstPage"
          [lastPageLabel]="l.lastPage"
          [config]="{ showFirstLast: true }"
          (pageChange)="page.set($event)"
          (pageSizeChange)="onPageSize($event)" />
      }
    </div>
    }

    <!-- « Consulter » : tout le détail d'une ligne, sans troncature. -->
    @if (selected(); as d) {
      <app-daf-modal [title]="l.detailTitle" [subtitle]="d.event"
                     icon="history" [visible]="true" width="min(820px, 90vw)" height=""
                     (closed)="selected.set(null)">
        <div class="flex flex-col gap-5 p-1">
          <dl class="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
            <div>
              <dt class="text-body-sm text-on-surface-variant">{{ l.colDate }}</dt>
              <dd class="text-body-md font-semibold text-on-surface">{{ d.date }}</dd>
            </div>
            <div>
              <dt class="text-body-sm text-on-surface-variant">{{ l.colCategory }}</dt>
              <dd class="text-body-md font-semibold text-on-surface">{{ d.category }}</dd>
            </div>
            <div>
              <dt class="text-body-sm text-on-surface-variant">{{ l.colEvent }}</dt>
              <dd class="text-body-md font-semibold text-on-surface">{{ d.event }}</dd>
            </div>
            <div>
              <dt class="text-body-sm text-on-surface-variant">{{ l.colUser }}</dt>
              <dd class="text-body-md font-semibold text-on-surface">{{ d.user }}</dd>
            </div>
            <div>
              <dt class="text-body-sm text-on-surface-variant">{{ l.colReference }}</dt>
              <dd class="text-body-md font-semibold text-on-surface">{{ d.reference || '—' }}</dd>
            </div>
            @if (d.comment) {
              <div class="sm:col-span-2">
                <dt class="text-body-sm text-on-surface-variant">{{ l.colComment }}</dt>
                <dd class="whitespace-pre-line text-body-md text-on-surface">{{ d.comment }}</dd>
              </div>
            }
          </dl>

          <div class="flex flex-col gap-2">
            <h4 class="text-title-sm font-semibold text-on-surface">{{ l.changes }}</h4>
            @if (d.changes.length) {
              <div class="overflow-x-auto rounded-xl border border-outline-variant">
                <table class="w-full text-body-md">
                  <thead class="bg-surface-container text-left text-body-sm text-on-surface-variant">
                    <tr>
                      <th class="px-3 py-2 font-semibold">{{ l.colField }}</th>
                      <th class="px-3 py-2 font-semibold">{{ l.colBefore }}</th>
                      <th class="px-3 py-2 font-semibold">{{ l.colAfter }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (c of d.changes; track $index) {
                      <tr class="border-t border-outline-variant align-top">
                        <td class="px-3 py-2 font-semibold text-on-surface">{{ c.field }}</td>
                        <td class="break-words px-3 py-2 text-on-surface-variant">
                          @if (c.created) {
                            <span class="italic">{{ l.created }}</span>
                          } @else {
                            {{ c.before }}
                          }
                        </td>
                        <td class="break-words px-3 py-2 font-semibold text-on-surface">{{ c.after }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            } @else {
              <p class="text-body-md text-on-surface-variant">{{ l.noChanges }}</p>
            }
          </div>
        </div>
      </app-daf-modal>
    }
  `,
})
export class HistoryTableComponent {
  readonly entries  = input.required<HistoryEntry[]>();
  readonly loading  = input(false);
  readonly error    = input(false);
  /** Préfixe i18n des libellés propres à la page (CATEGORIES, EVENTS, FIELDS, SEARCH…). */
  readonly i18n     = input(COMMON_PREFIX);
  readonly categoryBadges = input<Record<string, BadgeVariant>>({});
  /** Ordre des catégories dans le filtre ; celles qui n'y sont pas suivent. */
  readonly categoryOrder  = input<string[]>([]);
  /** Requête d'export (POST …/export/history.xlsx) et nom du fichier téléchargé. */
  readonly exporter       = input.required<(rows: HistoryExportRow[]) => Observable<Blob>>();
  readonly exportFileName = input.required<string>();
  /** `table` : tableau paginé (onglet pleine largeur) ; `feed` : fil d'activité par jour
   *  (panneau latéral). */
  readonly mode           = input<'table' | 'feed'>('table');
  /** Clic sur une référence ouvrable (`linkType` + `linkId`) : la page ouvre l'objet. */
  readonly openLink       = output<HistoryEntry>();

  private readonly translate = inject(TranslateService);
  private readonly exportSvc = inject(ExportService);

  readonly search = signal('');
  /** Catégories cochées — vide = toutes. */
  readonly category = signal<string[]>([]);
  /** Types d'événement précis cochés — vide = tous. */
  readonly eventType = signal<string[]>([]);
  /** Période sur `performedAt` : 1 date = un seul jour, 2 dates = plage incluse. */
  readonly periode = signal<Date[] | null>(null);

  // ── Libellés ────────────────────────────────────────────────────────────

  readonly labels = computed(() => {
    this.translate.currentLang();
    this.i18n();
    const h = (k: string) => this.label(k);
    return {
      search: h('SEARCH'), error: h('ERROR'), export: this.translate.instant('AFFAIRES.DETAIL.TOOLBAR.EXPORT'),
      perPage:   this.translate.instant('AFFAIRES.WIP.HISTORY_PER_PAGE'),
      summary:   this.translate.instant('AFFAIRES.WIP.HISTORY_SUMMARY'),
      firstPage: this.translate.instant('AFFAIRES.WIP.HISTORY_FIRST_PAGE'),
      lastPage:  this.translate.instant('AFFAIRES.WIP.HISTORY_LAST_PAGE'),
      detailTitle: h('DETAIL_TITLE'), colDate: h('COL_DATE'), colCategory: h('COL_CATEGORY'),
      colEvent: h('COL_EVENT'), colUser: h('COL_USER'), colReference: h('COL_REFERENCE'),
      colComment: h('COL_COMMENT'), changes: h('CHANGES'), colField: h('COL_FIELD'),
      colBefore: h('COL_BEFORE'), colAfter: h('COL_AFTER'), created: h('CREATED'),
      noChanges: h('NO_CHANGES'), empty: h('EMPTY'),
      all: h('ALL'), today: h('TODAY'), yesterday: h('YESTERDAY'),
      showMore: h('SHOW_MORE'), moreChanges: h('MORE_CHANGES'), less: h('LESS'),
      viewDetail: h('VIEW_DETAIL'), open: h('OPEN'),
    };
  });

  /** Libellé sous le préfixe de la page, sinon sous celui de l'affaire, sinon `null`. */
  private trHistory(key: string): string | null {
    return this.tr(`${this.i18n()}.${key}`) ?? this.tr(`${COMMON_PREFIX}.${key}`);
  }

  private label(key: string): string {
    return this.trHistory(key) ?? key;
  }

  // ── Filtres ─────────────────────────────────────────────────────────────

  /** Catégories présentes, dans l'ordre de la page. */
  private readonly categoryOptions = computed(() => {
    this.translate.currentLang();
    const order = this.categoryOrder();
    const present = new Set(this.entries().map(e => e.category));
    return order.filter(c => present.has(c))
      .concat([...present].filter(c => !order.includes(c)))
      .map(code => ({ value: code, label: this.categoryText(code) }));
  });

  /** Événements présents : chaque option correspond à au moins une ligne. */
  private readonly eventOptions = computed(() => {
    this.translate.currentLang();
    return [...new Set(this.entries().map(e => e.eventType))]
      .map(code => ({ value: code, label: this.eventText(code) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  });

  readonly filterFields = computed<FilterField[]>(() => {
    const l = this.labels();
    return [
      { name: 'category',  label: l.colCategory, type: 'multiselect',
        placeholder: this.label('ALL_CATEGORIES'), options: this.categoryOptions() },
      { name: 'eventType', label: l.colEvent, type: 'multiselect',
        placeholder: this.label('ALL_EVENTS'), searchable: true, options: this.eventOptions() },
      { name: 'periode',   label: this.label('FILTER_PERIOD'), type: 'daterange' },
    ];
  });

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.labels();
    return {
      title:        this.label('FILTERS'),
      applyLabel:   this.label('APPLY'),
      cancelLabel:  this.label('CANCEL'),
      resetLabel:   this.label('RESET'),
      triggerLabel: this.label('FILTERS'),
      initialValues: {
        category:  this.category(),
        eventType: this.eventType(),
        periode:   this.periode(),
      },
    };
  });

  onFilter(r: FilterResult): void {
    this.category.set(this.many(r['category']));
    this.eventType.set(this.many(r['eventType']));
    const periode = r['periode'];
    this.periode.set(Array.isArray(periode) && periode.length ? periode as Date[] : null);
    this.page.set(0);
    this.feedShown.set(FEED_PAGE);
  }

  onSearch(value: string): void {
    this.search.set(value);
    this.page.set(0);
    this.feedShown.set(FEED_PAGE);
  }

  /** Valeur(s) d'un multiselect de `daf-filter` (tableau, valeur seule ou vide) → liste. */
  private many(v: unknown): string[] {
    if (Array.isArray(v)) return v.map(x => String(x ?? '')).filter(Boolean);
    return v == null || v === '' ? [] : [String(v)];
  }

  // ── Tri et pagination (côté client, sur TOUTES les lignes filtrées) ──────
  // La lib ne trierait que la page affichée : le tri est fait ici (`manualSort`), avant
  // le découpage en pages.

  private readonly sort = signal<TableSort | null>(null);
  readonly page     = signal(0);
  readonly pageSize = signal(20);

  onSort(event: { key: string; dir: SortDirection } | null): void {
    this.sort.set(toTableSort(event));
    this.page.set(0);
  }

  onPageSize(size: number): void {
    this.pageSize.set(size);
    this.page.set(0);
  }

  readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.sortedRows().length / this.pageSize())));

  /** Page affichée, ramenée dans les bornes quand un filtre réduit le nombre de pages. */
  readonly currentPage = computed(() => Math.min(this.page(), this.totalPages() - 1));

  // ── Tableau ─────────────────────────────────────────────────────────────

  readonly columns = computed<TableColumn[]>(() => {
    const l = this.labels();
    const src = (row: TableRow) => row['_raw'] as HistoryEntry;
    return [
      { key: 'date',     label: l.colDate,     type: 'text', sortable: true,
        sortAccessor: row => src(row).performedAt },
      { key: 'category', label: l.colCategory, type: 'badge', sortable: true },
      { key: 'event',    label: l.colEvent,    type: 'custom', sortable: true,
        sortAccessor: row => row['_event'] as string },
      { key: 'user',     label: l.colUser,     type: 'text', sortable: true },
      { key: 'details',  label: this.label('COL_DETAILS'), type: 'custom' },
      rowMenuColumn(),
    ];
  });

  private readonly views = computed(() => {
    this.labels();
    return this.entries().map(e => ({
      entry:    e,
      category: this.categoryText(e.category),
      event:    this.eventText(e.eventType),
      user:     this.userText(e),
      // Un statut identique avant et après (modification d'une facture émise) n'apprend rien.
      changes:  e.changes
        .filter(c => !(STATUS_DOMAINS[c.field] && c.before !== null && c.before === c.after))
        .map(c => this.changeView(c)),
    }));
  });

  protected readonly filtered = computed(() => {
    const q   = this.search().trim().toLowerCase();
    const cat = this.category();
    const ev  = this.eventType();
    const periode = this.periode();
    const from = periode?.length ? toIsoDay(periode[0]) : null;
    const to   = periode?.length ? toIsoDay(periode[1] ?? periode[0]) : null;
    return this.views().filter(v => {
      if (cat.length && !cat.includes(v.entry.category)) return false;
      if (ev.length && !ev.includes(v.entry.eventType)) return false;
      if (from && to) {
        const day = toIsoDay(new Date(v.entry.performedAt));
        if (day < from || day > to) return false;
      }
      if (!q) return true;
      const haystack = [
        v.category, v.event, v.user, v.entry.reference ?? '', v.entry.comment ?? '',
        ...v.changes.flatMap(c => [c.field, c.before, c.after]),
      ].join(' ').toLowerCase();
      return haystack.includes(q);
    });
  });

  /** Toutes les lignes trouvées, triées — ce que l'export écrit, dans cet ordre. */
  readonly sortedRows = computed<TableRow[]>(() =>
    sortTableRows(this.allRows(), this.columns(), this.sort()));

  /** La page affichée. */
  readonly rows = computed<TableRow[]>(() => {
    const size = this.pageSize();
    const start = this.currentPage() * size;
    return this.sortedRows().slice(start, start + size);
  });

  private readonly allRows = computed<TableRow[]>(() => {
    const badges = this.categoryBadges();
    return this.filtered().map(v => ({
      id:   v.entry.id,
      date: this.formatDateTime(v.entry.performedAt),
      category: {
        label:   v.category,
        options: {
          variant: DANGER_ACTIONS.test(v.entry.eventType) ? 'danger' : (badges[v.entry.category] ?? 'neutral'),
          dot: true, size: 'sm',
        },
      } satisfies BadgeCell,
      user:       v.user,
      _event:     v.event,
      _reference: v.entry.reference,
      _changes:   v.changes,
      _comment:   v.entry.comment,
      _raw:       v.entry,
    }));
  });

  readonly config = computed<TableConfig>(() => {
    this.labels();   // recalculée au changement de langue
    return {
      showHeader:   false,
      hoverable:    true,
      loading:      this.loading(),
      emptyMessage: this.label('EMPTY'),
      ...tableTools(this.translate),
      ...delegatedSort(null),
    };
  });

  /** Actions de ligne, dans le menu ⋮ de la colonne `_actions` — le bouton du menu
   *  arrête la propagation, ouvrir le menu ne déclenche pas `rowClick`. */
  protected readonly rowActions = computed<TableAction[]>(() => {
    this.labels();   // recalculée au changement de langue
    return [{
      id:      'view',
      icon:    'visibility',
      tooltip: this.label('VIEW'),
      onClick: (row: TableRow) => this.openDetail(row),
    }];
  });

  // ── Fil d'activité (mode `feed`) ─────────────────────────────────────────

  /** Couleur d'une pastille : même logique que le badge du tableau (rouge si l'événement
   *  retire ou refuse quelque chose, sinon la couleur du domaine). */
  private dotColor(entry: HistoryEntry): string {
    const variant: BadgeVariant = DANGER_ACTIONS.test(entry.eventType)
      ? 'danger' : (this.categoryBadges()[entry.category] ?? 'neutral');
    return VARIANT_COLOR[variant] ?? VARIANT_COLOR['neutral'];
  }

  /** Domaines présents, avec leur nombre de lignes, pour les pastilles de filtre. */
  readonly categoryChips = computed(() => {
    const counts = new Map<string, number>();
    for (const e of this.entries()) counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
    const badges = this.categoryBadges();
    return this.categoryOptions().map(o => ({
      ...o,
      count: counts.get(o.value) ?? 0,
      color: VARIANT_COLOR[badges[o.value] ?? 'neutral'] ?? VARIANT_COLOR['neutral'],
    }));
  });

  /** « Voir le détail » d'un événement du fil : la même fenêtre que « Consulter » du tableau. */
  openDetailFromView(v: { entry: HistoryEntry; category: string; event: string; user: string; changes: ChangeView[] }): void {
    this.selected.set({
      date:      this.formatDateTime(v.entry.performedAt),
      category:  v.category,
      event:     v.event,
      user:      v.user,
      reference: v.entry.reference,
      comment:   v.entry.comment,
      changes:   v.changes,
    });
  }

  /** Pastille du fil : une seule catégorie (ou toutes avec ''). */
  setCategory(code: string): void {
    this.category.set(code ? [code] : []);
    this.feedShown.set(FEED_PAGE);
  }

  private readonly expanded = signal<ReadonlySet<string>>(new Set());
  isExpanded(id: string): boolean { return this.expanded().has(id); }
  toggleExpanded(id: string): void {
    const next = new Set(this.expanded());
    if (next.has(id)) next.delete(id); else next.add(id);
    this.expanded.set(next);
  }

  /** Nombre d'événements affichés ; « Afficher plus » en ajoute une page. */
  readonly feedShown = signal(FEED_PAGE);
  readonly feedHasMore = computed(() => this.filtered().length > this.feedShown());
  showMore(): void { this.feedShown.update(n => n + FEED_PAGE); }

  /** Événements du plus récent au plus ancien, groupés par jour local. L'auteur n'est
   *  rappelé que lorsqu'il change d'un événement à l'autre dans la journée. */
  readonly feedGroups = computed(() => {
    const l = this.labels();
    const locale = this.locale();
    const list = [...this.filtered()]
      .sort((a, b) => new Date(b.entry.performedAt).getTime() - new Date(a.entry.performedAt).getTime())
      .slice(0, this.feedShown());
    const today = toIsoDay(new Date());
    const y = new Date(); y.setDate(y.getDate() - 1);
    const yesterday = toIsoDay(y);

    const groups: { day: string; label: string; items: {
      v: (typeof list)[number]; time: string; color: string; showUser: boolean; initials: string;
    }[] }[] = [];
    for (const v of list) {
      const d = new Date(v.entry.performedAt);
      const day = toIsoDay(d);
      let g = groups[groups.length - 1];
      if (!g || g.day !== day) {
        const label = day === today ? l.today : day === yesterday ? l.yesterday
          : d.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
        g = { day, label, items: [] };
        groups.push(g);
      }
      const prev = g.items[g.items.length - 1];
      g.items.push({
        v,
        time:     d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }),
        color:    this.dotColor(v.entry),
        showUser: !prev || prev.v.user !== v.user,
        initials: initialsOf(v.user),
      });
    }
    return groups;
  });

  private locale(): string {
    const lang = String(this.translate.currentLang() ?? 'fr');
    return lang.startsWith('en') ? 'en-GB' : lang.startsWith('ar') ? 'ar' : 'fr-FR';
  }

  // ── Détail (« Consulter ») ─────────────────────────────────────────────

  readonly selected = signal<DetailView | null>(null);

  openDetail(row: TableRow): void {
    this.selected.set({
      date:      row['date'] as string,
      category:  (row['category'] as BadgeCell).label,
      event:     row['_event'] as string,
      user:      row['user'] as string,
      reference: (row['_reference'] as string | null) ?? null,
      comment:   (row['_comment'] as string | null) ?? null,
      changes:   row['_changes'] as ChangeView[],
    });
  }

  // ── Export Excel (écrit par le backend) ──────────────────────────────────

  readonly exporting = signal(false);

  /**
   * Lignes trouvées, toutes pages, dans l'ordre de l'écran. Le détail est mis à plat
   * (« Champ : avant → après ; … ») : une cellule Excel ne porte pas de mise en forme.
   */
  exportExcel(): void {
    const rows: HistoryExportRow[] = this.sortedRows().map(row => {
      const changes = row['_changes'] as ChangeView[];
      const parts = changes.map(c => c.created ? `${c.field} : ${c.after}` : `${c.field} : ${c.before} → ${c.after}`);
      const comment = row['_comment'] as string | null;
      if (comment) parts.push(comment);
      return {
        id:        String(row['id']),
        date:      row['date'] as string,
        category:  (row['category'] as BadgeCell).label,
        event:     row['_event'] as string,
        reference: (row['_reference'] as string | null) ?? null,
        user:      row['user'] as string,
        details:   parts.join(' ; '),
      };
    });
    this.exportSvc.download(this.exporter()(rows), this.exportFileName(), this.exporting);
  }

  // ── Rendu ───────────────────────────────────────────────────────────────

  /** La traduction si elle existe, sinon `null` (instant() renvoie la clé manquante). */
  private tr(key: string): string | null {
    const label = this.translate.instant(key);
    return label === key ? null : label;
  }

  private categoryText(code: string): string {
    return this.trHistory(`CATEGORIES.${code}`) ?? humanise(code);
  }

  /**
   * Libellé d'un événement. Un code a sa traduction directe ; un « ENTITÉ__ACTION » des
   * journaux de facturation se compose de l'objet et de l'action, pour qu'une nouvelle
   * combinaison reste lisible sans clé dédiée.
   */
  private eventText(code: string): string {
    const direct = this.trHistory(`EVENTS.${code}`);
    if (direct) return direct;
    const sep = code.indexOf('__');
    if (sep < 0) return humanise(code);
    const entity = code.slice(0, sep);
    const action = code.slice(sep + 2);
    const entityLabel = this.trHistory(`ENTITIES.${entity}`) ?? humanise(entity);
    const actionLabel = this.trHistory(`ACTIONS.${action}`)
      // RETURN_DF_<motif> : l'action porte le motif du retour.
      ?? (action.startsWith('RETURN_DF') ? this.trHistory('ACTIONS.RETURN_DF') : null)
      ?? humanise(action);
    return `${entityLabel} — ${actionLabel}`;
  }

  /** Auteur absent ou 0 : écrit par un traitement automatique, sans utilisateur. */
  private userText(e: HistoryEntry): string {
    if (e.userName) return e.userName;
    if (!e.userId) return this.label('SYSTEM');
    return `#${e.userId}`;
  }

  private fieldText(field: string): string {
    // Un libellé déjà rédigé par le serveur (« Chiffre d'affaires — 03/2026 ») n'est pas
    // un code : il garde ses majuscules.
    return this.trHistory(`FIELDS.${field}`) ?? (field.includes(' ') ? field : humanise(field));
  }

  private changeView(c: { field: string; before: string | null; after: string | null }): ChangeView {
    return {
      field:   this.fieldText(c.field),
      before:  this.valueText(c.field, c.before),
      after:   this.valueText(c.field, c.after),
      // Pas de valeur « avant » : une création ou une information, on n'affiche que la nouvelle.
      created: c.before === null,
    };
  }

  /** Valeur lisible : libellé d'énumération, date au format local, Oui / Non, `—` si vide. */
  private valueText(field: string, value: string | null): string {
    if (value === null || value === '' || value === 'null') return '—';
    const domain = STATUS_DOMAINS[field];
    if (domain) return enumLabel(this.translate, domain, value);
    switch (field) {
      case 'statut':
        // affaire_events : statut d'affaire, ou de TS (CREATED, VALID_TECHNIQUE, INTEGRE…).
        return this.tr(`ENUMS.AFFAIRE_STATUT.${value}`) ?? enumLabel(this.translate, 'TS_STATUT', value);
      case 'billingMode':
        return enumLabel(this.translate, 'BILLING_MODE', value);
      case 'billingPeriod':
        return enumLabel(this.translate, 'BILLING_PERIOD', value);
      case 'clientType':
        return this.tr(`CLIENTS.FORM.CLIENT_TYPE_${value}`) ?? value;
    }
    if (BOOLEAN_FIELDS.has(field)) return this.label(value === 'true' ? 'YES' : 'NO');
    if (DATE_FIELDS.has(field)) return this.formatAnyDate(value);
    return value;
  }

  private formatAnyDate(value: string): string {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const [y, m, d] = value.split('-');
      return `${d}/${m}/${y}`;
    }
    const parsed = new Date(value);
    return isNaN(parsed.getTime()) ? value : this.formatDateTime(value);
  }

  private formatDateTime(d: string | null): string {
    if (!d) return '—';
    return new Date(d).toLocaleString('fr-FR', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  }
}
