import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  DataTableComponent, FilterField, FilterResult, SearchToolbarComponent, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';
import { WipTmHourDto } from './wip.model';
import { searchTableRows, tableTools } from '../../../shared/table-tools';

/** Valeur texte d'un champ de filtre (un select peut renvoyer une liste d'une valeur). */
export function filterText(f: FilterResult, key: string): string {
  const v = f[key];
  return String((Array.isArray(v) ? v[0] : v) ?? '').trim();
}

/** Valeurs d'un champ multiselect (`[]` = tous) ; tolère un scalaire (ancien select). */
export function filterList(f: FilterResult, key: string): string[] {
  const v = f[key];
  if (Array.isArray(v)) return v.map(x => String(x ?? '').trim()).filter(Boolean);
  const s = String(v ?? '').trim();
  return s ? [s] : [];
}

/** Nombre saisi dans un champ de filtre (virgule acceptée), null si vide ou invalide. */
export function filterNumber(f: FilterResult, key: string): number | null {
  const s = filterText(f, key).replace(',', '.');
  const n = Number(s);
  return s && Number.isFinite(n) ? n : null;
}

/** « 400,00 / jour » — taux saisi sur la ressource de l'affaire / le collaborateur du TS. */
export function rateLabel(translate: TranslateService, rate: number | null | undefined, rateType: string | null | undefined): string {
  if (rate == null) return '—';
  const value = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 3 }).format(rate);
  return translate.instant(rateType === 'HOURLY' ? 'AFFAIRES.WIP.RATE_PER_HOUR' : 'AFFAIRES.WIP.RATE_PER_DAY', { rate: value });
}
/**
 * WIP T&M preview, aggregated one row per collaborator — the flat Date -> Collaborateur ->
 * Discipline -> WBS -> Document list this used to render directly became unreadable on a
 * real affaire (hundreds of rows for a handful of people). Clicking a row now hands the
 * full per-collaborator breakdown to a drill-down view instead
 * (see WipTmCollaboratorDetailComponent).
 *
 * Stateless: hours in, a userId out on click — this component owns no drill-down state
 * itself, the parent tab does (see affaire-wip-tab.component.ts).
 */
@Component({
  selector: 'app-wip-tm-detail-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DataTableComponent, SearchToolbarComponent, TranslatePipe, ExcelExportButtonComponent],
  host: { class: 'block' },
  template: `
    <!-- Recherche, filtres, export Excel (Résumé / Détails / Heures par semaine), puis
         réinitialiser + choix des colonnes du tableau. -->
    <daf-search-toolbar [card]="false"
      [placeholder]="'COMMON.TABLE.SEARCH_PLACEHOLDER' | translate"
      [value]="search()" [debounce]="200"
      (valueChange)="search.set($event)"
      [filterFields]="filterFields()" [filterConfig]="{ initialValues: filters() }"
      (filterApply)="filters.set($event)" (filterReset)="filters.set({})"
      [table]="detailTable">
      <app-excel-export-button [title]="'AFFAIRES.WIP.EXPORT_EXCEL' | translate"
        [disabled]="!filteredRows().length" [loading]="exportLoading()" (pressed)="exportClick.emit(shownUserIds())" />
    </daf-search-toolbar>
    <daf-data-table #detailTable [columns]="columns()" [rows]="filteredRows()" [config]="config()"
      (rowClick)="collaboratorSelected.emit($any($event)['userId'])" />
  `,
})
export class WipTmDetailTableComponent {
  private readonly translate = inject(TranslateService);

  hours = input.required<WipTmHourDto[]>();
  exportLoading = input(false);
  collaboratorSelected = output<number>();
  /** Export Excel des heures du calcul (même classeur que la fenêtre des heures), limité aux
   *  collaborateurs affichés quand une recherche ou un filtre est actif (`null` = tous). */
  exportClick = output<number[] | null>();

  /** Collaborateurs des lignes affichées, ou `null` sans recherche ni filtre (export complet). */
  protected shownUserIds(): number[] | null {
    const rows = this.filteredRows();
    return rows.length === this.rows().length ? null : rows.map(r => r['userId'] as number);
  }

  protected readonly aggregates = computed(() => {
    const byUser = new Map<number, {
      userId: number; userFullName: string; totalHours: number; totalCost: number; totalAmount: number;
      rate: number | null; rateType: string | null; days: Set<string>;
    }>();
    for (const h of this.hours()) {
      const entry = byUser.get(h.userId) ?? {
        userId: h.userId, userFullName: h.userFullName, totalHours: 0, totalCost: 0, totalAmount: 0,
        rate: null, rateType: null, days: new Set<string>(),
      };
      entry.totalHours  += h.hoursValidated;
      entry.totalCost   += h.costAmount;
      entry.totalAmount += h.rateAmount ?? 0;
      if (entry.rate == null && h.rate != null) { entry.rate = h.rate; entry.rateType = h.rateType ?? null; }
      entry.days.add(h.workDate);
      byUser.set(h.userId, entry);
    }
    return [...byUser.values()]
      .map(e => ({ ...e, daysWorked: e.days.size }))
      .sort((a, b) => b.totalAmount - a.totalAmount);
  });

  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      // Tri local (agrégats de la période, sans pagination), sur les valeurs brutes.
      { key: 'user',       label: t('AFFAIRES.WIP.COL_COLLABORATOR'), type: 'text', clickable: true, sortable: true },
      { key: 'daysWorked', label: t('AFFAIRES.WIP.COL_DAYS'),         type: 'text', sortable: true },
      { key: 'hours',      label: t('AFFAIRES.WIP.COL_HOURS'),        type: 'text', sortable: true,
        sortAccessor: row => row['_hours'] as number },
      // Taux saisi sur la ressource de l'affaire / le collaborateur du TS, et ce qu'il facture.
      { key: 'rate',       label: t('AFFAIRES.WIP.COL_RATE'),         type: 'text', sortable: true,
        sortAccessor: row => (row['_rate'] as number | null) ?? 0 },
      { key: 'amount',     label: t('AFFAIRES.WIP.COL_BILLED_AMOUNT'), type: 'text', sortable: true,
        sortAccessor: row => row['_amount'] as number },
      { key: 'cost',       label: t('AFFAIRES.WIP.COL_INTERNAL_COST'), type: 'text', sortable: true,
        sortAccessor: row => row['_cost'] as number },
    ];
  });

  protected readonly rows = computed<TableRow[]>(() =>
    this.aggregates().map(a => ({
      id:         a.userId,
      userId:     a.userId,
      user:       a.userFullName,
      daysWorked: a.daysWorked,
      hours:      a.totalHours.toFixed(2),
      rate:       rateLabel(this.translate, a.rate, a.rateType),
      amount:     this.fmtAmt(a.totalAmount),
      cost:       this.fmtAmt(a.totalCost),
      _hours:     a.totalHours,
      _rate:      a.rate,
      _amount:    a.totalAmount,
      _cost:      a.totalCost,
    })),
  );

  /** Recherche + filtres de la barre au-dessus du tableau, côté client. */
  protected readonly search  = signal('');
  protected readonly filters = signal<FilterResult>({});

  protected readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { name: 'user', label: t('AFFAIRES.WIP.COL_COLLABORATOR'), type: 'multiselect',
        options: this.aggregates().map(a => ({ value: a.userFullName, label: a.userFullName })) },
      { name: 'hoursMin',  label: t('AFFAIRES.WIP.PICK.FILTER_HOURS_MIN'), type: 'text' },
      { name: 'hoursMax',  label: t('AFFAIRES.WIP.PICK.FILTER_HOURS_MAX'), type: 'text' },
      { name: 'amountMin', label: t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_MIN'), type: 'text' },
      { name: 'amountMax', label: t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_MAX'), type: 'text' },
    ];
  });

  protected readonly filteredRows = computed(() => {
    const f = this.filters();
    const users = filterList(f, 'user');
    const hMin = filterNumber(f, 'hoursMin'), hMax = filterNumber(f, 'hoursMax');
    const aMin = filterNumber(f, 'amountMin'), aMax = filterNumber(f, 'amountMax');
    const rows = this.rows().filter(r => {
      if (users.length && !users.includes(String(r['user']))) return false;
      const h = r['_hours'] as number, a = r['_amount'] as number;
      if (hMin != null && h < hMin) return false;
      if (hMax != null && h > hMax) return false;
      if (aMin != null && a < aMin) return false;
      if (aMax != null && a > aMax) return false;
      return true;
    });
    return searchTableRows(rows, this.columns(), this.search());
  });

  protected readonly config = computed<TableConfig>(() => ({
    showHeader: false,
    hoverable: true,
    emptyMessage: this.translate.instant('AFFAIRES.WIP.EMPTY_DETAIL'),
    ...tableTools(this.translate),
  }));

  private fmtAmt(v: number): string {
    return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
  }
}
