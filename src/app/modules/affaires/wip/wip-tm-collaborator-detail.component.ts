import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, DataTableComponent, FilterField, FilterResult, SearchToolbarComponent, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';
import { WipTmHourDto } from './wip.model';
import { isoWeek } from '../../../shared/iso-week';
import { searchTableRows, tableTools } from '../../../shared/table-tools';
import { filterList, filterNumber, filterText, rateLabel } from './wip-tm-detail-table.component';
/**
 * Drill-down for one collaborator out of a WIP T&M preview — the "most important
 * information" summary strip (hours, cost, average rate, days worked) plus the full
 * Date -> Discipline -> WBS -> Document breakdown that used to be crammed into the
 * top-level table for every collaborator at once.
 */
function isoDay(d: Date): string {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

@Component({
  selector: 'app-wip-tm-collaborator-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [DataTableComponent, ButtonComponent, SearchToolbarComponent, TranslatePipe, ExcelExportButtonComponent],
  host: { class: 'block' },
  templateUrl: './wip-tm-collaborator-detail.component.html',
})
export class WipTmCollaboratorDetailComponent {
  private readonly translate = inject(TranslateService);

  /** Full preview list — filtered internally to userId, so the parent never has to
   * duplicate the same aggregation/filtering logic the summary table already did. */
  hours  = input.required<WipTmHourDto[]>();
  userId = input.required<number>();
  exportLoading = input(false);
  back   = output<void>();
  /** Export Excel des heures du calcul (même classeur que la fenêtre des heures). */
  exportClick = output<void>();

  protected readonly rowsForUser = computed(() => this.hours().filter(h => h.userId === this.userId()));

  protected readonly userFullName = computed(() => this.rowsForUser()[0]?.userFullName ?? '');

  protected readonly summary = computed(() => {
    const rows = this.rowsForUser();
    const totalHours = rows.reduce((sum, h) => sum + h.hoursValidated, 0);
    const totalCost  = rows.reduce((sum, h) => sum + h.costAmount, 0);
    const totalAmount = rows.reduce((sum, h) => sum + (h.rateAmount ?? 0), 0);
    const days = new Set(rows.map(h => h.workDate)).size;
    const documents = new Set(rows.map(h => h.document).filter(Boolean)).size;
    const withRate = rows.find(h => h.rate != null);
    return {
      totalHours,
      totalCost,
      totalAmount,
      /** Taux saisi sur la ressource de l'affaire / le collaborateur du TS. */
      rate: rateLabel(this.translate, withRate?.rate, withRate?.rateType),
      days,
      documents,
    };
  });

  protected readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    // Tri local (toutes les heures du collaborateur, sans pagination), sur les valeurs
    // brutes : la date formatée jj/mm et le montant formaté se trieraient mal en texte.
    const src = (row: TableRow) => row['_source'] as WipTmHourDto;
    return [
      { key: 'workDate',   label: t('AFFAIRES.WIP.COL_DATE'),       type: 'text', sortable: true,
        sortAccessor: row => src(row).workDate },
      { key: 'week',       label: t('AFFAIRES.WIP.COL_WEEK'),       type: 'text', sortable: true,
        sortAccessor: row => src(row).workDate },
      { key: 'discipline', label: t('AFFAIRES.WIP.COL_DISCIPLINE'), type: 'text', sortable: true },
      { key: 'wbs',        label: t('AFFAIRES.WIP.COL_WBS'),        type: 'text', sortable: true },
      { key: 'document',   label: t('AFFAIRES.WIP.COL_DOCUMENT'),   type: 'text', sortable: true },
      { key: 'hours',      label: t('AFFAIRES.WIP.COL_HOURS'),      type: 'text', sortable: true,
        sortAccessor: row => src(row).hoursValidated },
      { key: 'amount',     label: t('AFFAIRES.WIP.COL_BILLED_AMOUNT'), type: 'text', sortable: true,
        sortAccessor: row => src(row).rateAmount },
      { key: 'cost',       label: t('AFFAIRES.WIP.COL_INTERNAL_COST'), type: 'text', sortable: true,
        sortAccessor: row => src(row).costAmount },
    ];
  });

  protected readonly rows = computed<TableRow[]>(() =>
    this.rowsForUser()
      .slice()
      .sort((a, b) => b.workDate.localeCompare(a.workDate))   // plus récent en tête
      .map((h, i) => ({
        id:         i,
        workDate:   this.fmtDate(h.workDate),
        week:       'S' + isoWeek(h.workDate),
        discipline: h.disciplineLabel ?? '—',
        wbs:        h.wbsName ?? h.wbsId ?? '—',
        document:   h.document ?? '—',
        hours:      h.hoursValidated.toFixed(2),
        amount:     this.fmtAmt(h.rateAmount ?? 0),
        cost:       this.fmtAmt(h.costAmount),
        _source:    h,
      })),
  );

  /** Recherche + un filtre par colonne, côté client. */
  protected readonly search  = signal('');
  protected readonly filters = signal<FilterResult>({});

  protected readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const rows = this.rows();
    // Semaine = repère de période : reste un choix unique ; les autres colonnes en multi.
    const select = (name: string, label: string, multi = true): FilterField => ({
      name, label, type: multi ? 'multiselect' : 'select',
      options: [...new Set(rows.map(r => String(r[name] ?? '—')))].sort((a, b) => a.localeCompare(b))
        .map(v => ({ value: v, label: v })),
    });
    return [
      { name: 'date', label: t('AFFAIRES.WIP.COL_DATE'), type: 'daterange' },
      select('week', t('AFFAIRES.WIP.COL_WEEK'), false),
      select('discipline', t('AFFAIRES.WIP.COL_DISCIPLINE')),
      select('wbs', t('AFFAIRES.WIP.COL_WBS')),
      select('document', t('AFFAIRES.WIP.COL_DOCUMENT')),
      { name: 'hoursMin', label: t('AFFAIRES.WIP.PICK.FILTER_HOURS_MIN'), type: 'text' },
      { name: 'hoursMax', label: t('AFFAIRES.WIP.PICK.FILTER_HOURS_MAX'), type: 'text' },
    ];
  });

  protected readonly filteredRows = computed(() => {
    const f = this.filters();
    const range = Array.isArray(f['date']) && f['date'].length === 2 && f['date'][0] instanceof Date
      ? [isoDay(f['date'][0] as Date), isoDay(f['date'][1] as Date)] : null;
    const hMin = filterNumber(f, 'hoursMin'), hMax = filterNumber(f, 'hoursMax');
    const rows = this.rows().filter(r => {
      const h = r['_source'] as WipTmHourDto;
      const week = filterText(f, 'week');
      if (week && String(r['week'] ?? '—') !== week) return false;
      for (const k of ['discipline', 'wbs', 'document']) {
        const vals = filterList(f, k);
        if (vals.length && !vals.includes(String(r[k] ?? '—'))) return false;
      }
      if (range && (h.workDate.slice(0, 10) < range[0] || h.workDate.slice(0, 10) > range[1])) return false;
      if (hMin != null && h.hoursValidated < hMin) return false;
      if (hMax != null && h.hoursValidated > hMax) return false;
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

  protected fmtDate(iso: string): string {
    return new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  protected fmtAmt(v: number): string {
    return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
  }
}
