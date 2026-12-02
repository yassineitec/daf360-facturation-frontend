import { Component, DestroyRef, OnInit, computed, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, CheckboxComponent, DafCellDirective, DataTableComponent, FormFieldComponent,
  StatusBadgeComponent, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { PlFxRateAdminService } from '../pl-fx-rate-admin.service';
import {
  FxImportAction, FxImportPreviewDto, FxImportRowDto, PlMonthlyExchangeRateDto,
} from '../pl-fx-rate.model';

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const CODE_PATTERN = /^[A-Z]{3}$/;

function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatRate(v: number | null | undefined): string {
  return v == null ? '—' : v.toLocaleString('fr-FR', { minimumFractionDigits: 4, maximumFractionDigits: 6 });
}

/**
 * "Taux de change" tab, multi-currency part: one month's grid of every "XXX/EUR" rate (1 EUR = x
 * devise) with manual entry/correction, and the import of the finance FX workbook (preview, then
 * apply). Emits `changed` after any write so the parent's per-pair history reloads.
 * Every call is gated server-side by FACT_MANAGE_FX_RATES; the parent only shows this tab to
 * holders of that permission.
 */
@Component({
  selector: 'app-pl-fx-month-panel',
  imports: [
    TranslatePipe, ButtonComponent, CheckboxComponent, DataTableComponent, DafCellDirective,
    FormFieldComponent, StatusBadgeComponent,
  ],
  host: { class: 'flex flex-col gap-4' },
  template: `
    @if (error()) {
      <div class="flex items-center gap-2 rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger">
        <span class="material-symbols-outlined text-[18px]">error</span>
        {{ error() }}
      </div>
    }
    @if (success()) {
      <div class="flex items-center gap-2 rounded-xl bg-success/10 px-4 py-3 text-sm text-success">
        <span class="material-symbols-outlined text-[18px]">check_circle</span>
        {{ success() }}
      </div>
    }

    <!-- ── Import du fichier finance ── -->
    <div class="rounded-xl border border-neutral-200 p-4 flex flex-col gap-3">
      <div class="flex items-center justify-between gap-3 flex-wrap">
        <div class="flex flex-col gap-1">
          <h3 class="text-sm font-semibold">{{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.TITLE' | translate }}</h3>
          <p class="text-xs text-neutral-500 max-w-[70ch]">{{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.HINT' | translate }}</p>
        </div>
        <label class="inline-flex items-center gap-2 cursor-pointer rounded-lg border border-neutral-300 px-3 py-2 text-sm font-medium hover:bg-neutral-50"
               [class.opacity-50]="previewing()">
          <span class="material-symbols-outlined text-[18px]">upload_file</span>
          {{ (previewing() ? 'REPORTING.PL_CATALOGUE.FX_IMPORT.READING' : 'REPORTING.PL_CATALOGUE.FX_IMPORT.CHOOSE_FILE') | translate }}
          <input type="file" accept=".xlsx,.xls" hidden [disabled]="previewing()" (change)="onFile($event)">
        </label>
      </div>

      @if (preview(); as p) {
        <div class="flex flex-col gap-3">
          <div class="text-sm">
            <span class="font-medium">{{ p.fileName }}</span> —
            {{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.SUMMARY' | translate: {
              currencies: p.currencies.length, from: p.months[0], to: p.months[p.months.length - 1] } }}
          </div>
          <div class="flex gap-2 flex-wrap">
            <daf-badge [label]="('REPORTING.PL_CATALOGUE.FX_IMPORT.ACTION.CREATE' | translate) + ' : ' + count('CREATE')" [options]="{ variant: 'success' }" />
            <daf-badge [label]="('REPORTING.PL_CATALOGUE.FX_IMPORT.ACTION.UPDATE' | translate) + ' : ' + count('UPDATE')" [options]="{ variant: 'warning' }" />
            <daf-badge [label]="('REPORTING.PL_CATALOGUE.FX_IMPORT.ACTION.CONFIRMED_DIFFERS' | translate) + ' : ' + count('CONFIRMED_DIFFERS')" [options]="{ variant: 'danger' }" />
            <daf-badge [label]="('REPORTING.PL_CATALOGUE.FX_IMPORT.ACTION.UNCHANGED' | translate) + ' : ' + count('UNCHANGED')" [options]="{ variant: 'neutral' }" />
          </div>

          @if (p.warnings.length) {
            <div class="rounded-lg bg-warning/10 px-4 py-3 text-sm flex flex-col gap-1">
              <div class="font-medium flex items-center gap-2">
                <span class="material-symbols-outlined text-[18px]">warning</span>
                {{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.WARNINGS' | translate: { n: p.warnings.length } }}
              </div>
              <ul class="list-disc pl-6 max-h-40 overflow-y-auto">
                @for (w of p.warnings; track $index) {
                  <li><span class="font-medium">{{ w.currency }}{{ w.rateMonth ? ' ' + w.rateYear + '-' + pad(w.rateMonth) : '' }}</span> : {{ w.message }}</li>
                }
              </ul>
            </div>
          }

          @if (count('CONFIRMED_DIFFERS') > 0) {
            <daf-checkbox
              [options]="{
                label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.REPLACE_CONFIRMED' | translate: { n: count('CONFIRMED_DIFFERS') }),
                hint: ('REPORTING.PL_CATALOGUE.FX_IMPORT.REPLACE_CONFIRMED_HINT' | translate)
              }"
              [checked]="replaceConfirmed()"
              (checkedChange)="replaceConfirmed.set($event)" />
          }

          <div class="max-h-[420px] overflow-y-auto">
            <daf-data-table [columns]="previewColumns()" [rows]="previewRows()" [config]="previewConfig()">
              <ng-template dafCell="action" let-row>
                <daf-badge [label]="('REPORTING.PL_CATALOGUE.FX_IMPORT.ACTION.' + row['action']) | translate"
                           [options]="{ variant: actionVariant(row['action']) }" />
              </ng-template>
            </daf-data-table>
          </div>

          <div class="flex items-center gap-3">
            <daf-button
              [options]="{ variant: 'primary', iconStart: 'done_all', loading: applying(), disabled: rowsToApply().length === 0,
                           label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.APPLY' | translate: { n: rowsToApply().length }) }"
              (onClick)="apply()" />
            <daf-button
              [options]="{ variant: 'secondary', label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.CANCEL' | translate), disabled: applying() }"
              (onClick)="preview.set(null)" />
          </div>
        </div>
      }
    </div>

    <!-- ── Grille d'un mois ── -->
    <div class="rounded-xl border border-neutral-200 p-4 flex flex-col gap-3">
      <h3 class="text-sm font-semibold">{{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.MONTH_TITLE' | translate }}</h3>
      <div class="flex items-end gap-3 flex-wrap">
        <daf-form-field
          [options]="{ label: ('REPORTING.PL_CATALOGUE.FX.COL_MONTH' | translate), placeholder: 'YYYY-MM', required: true,
                       error: monthValid() ? undefined : ('REPORTING.PL_CATALOGUE.FX_IMPORT.MONTH_FORMAT' | translate) }"
          [value]="month()"
          (valueChange)="onMonthChange($event)" />
        <daf-button
          [options]="{ variant: 'secondary', iconStart: 'refresh', label: ('REPORTING.PL_CATALOGUE.FX.RELOAD' | translate),
                       loading: monthLoading(), disabled: !monthValid() }"
          (onClick)="loadMonth()" />
        <daf-button
          [options]="{ variant: 'secondary', iconStart: 'check_circle', loading: confirming(), disabled: monthConfirmableIds().length === 0,
                       label: ('REPORTING.PL_CATALOGUE.FX.CONFIRM_ALL' | translate: { n: monthConfirmableIds().length }) }"
          (onClick)="confirmMonth()" />
      </div>

      <daf-data-table [columns]="monthColumns()" [rows]="monthRows()" [config]="monthConfig()">
        <ng-template dafCell="status" let-row>
          <daf-badge [label]="row['status']" [options]="{ variant: statusVariant(row['status']) }" />
        </ng-template>
        <ng-template dafCell="edit" let-row>
          @if (row['status'] !== 'CONFIRMED') {
            <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'edit', title: ('REPORTING.PL_CATALOGUE.FX_IMPORT.EDIT' | translate) }"
                        (onClick)="startEdit(row)" />
          }
        </ng-template>
      </daf-data-table>

      <!-- Saisie / correction manuelle -->
      <div class="flex items-end gap-3 flex-wrap">
        <daf-form-field
          [options]="{ label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.CURRENCY' | translate), placeholder: 'MAD', required: true, maxLength: 3 }"
          [value]="editCurrency()"
          (valueChange)="editCurrency.set(upper($event))" />
        <daf-form-field
          [options]="{ label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.RATE_AVG' | translate), type: 'number', align: 'end', required: true }"
          [value]="editAvg()"
          (valueChange)="editAvg.set(str($event))" />
        <daf-form-field
          [options]="{ label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.RATE_END' | translate), type: 'number', align: 'end',
                       hint: ('REPORTING.PL_CATALOGUE.FX_IMPORT.RATE_END_HINT' | translate) }"
          [value]="editEnd()"
          (valueChange)="editEnd.set(str($event))" />
        <daf-form-field
          [options]="{ label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.COMMENT' | translate) }"
          [value]="editComment()"
          (valueChange)="editComment.set(str($event))" />
        <daf-button
          [options]="{ variant: 'primary', iconStart: 'save', loading: saving(), disabled: !canSave(),
                       label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.SAVE' | translate) }"
          (onClick)="save()" />
      </div>
    </div>
  `,
})
export class PlFxMonthPanelComponent implements OnInit {
  private readonly fxSvc = inject(PlFxRateAdminService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  /** Emitted after any write (import, manual save, confirm). */
  readonly changed = output<void>();

  readonly error = signal<string | null>(null);
  readonly success = signal<string | null>(null);

  // ── Month grid ──
  readonly month = signal(currentMonth());
  readonly monthRates = signal<PlMonthlyExchangeRateDto[]>([]);
  readonly monthLoading = signal(false);
  readonly confirming = signal(false);
  readonly monthValid = computed(() => MONTH_PATTERN.test(this.month()));

  readonly monthColumns = computed<TableColumn[]>(() => {
    const t = (k: string) => this.translate.instant(k);
    return [
      { key: 'currency', label: t('REPORTING.PL_CATALOGUE.FX_IMPORT.CURRENCY') },
      { key: 'avg', label: t('REPORTING.PL_CATALOGUE.FX_IMPORT.COL_ONE_EUR_AVG'), align: 'right' },
      { key: 'end', label: t('REPORTING.PL_CATALOGUE.FX.COL_MONTH_END'), align: 'right' },
      { key: 'status', label: t('REPORTING.PL_CATALOGUE.FX.COL_STATUS'), type: 'custom' },
      { key: 'source', label: t('REPORTING.PL_CATALOGUE.FX.COL_SOURCE') },
      { key: 'edit', label: '', type: 'custom', width: '56px' },
    ];
  });
  readonly monthRows = computed<TableRow[]>(() => this.monthRates().map(r => ({
    id: r.id,
    currency: r.currencyPair.split('/')[0],
    avg: formatRate(r.rateMonthAvg),
    end: formatRate(r.rateMonthEnd),
    rawAvg: r.rateMonthAvg,
    rawEnd: r.rateMonthEnd,
    status: r.status,
    source: r.comment ? `${r.source} — ${r.comment}` : r.source,
  })));
  readonly monthConfig = computed<TableConfig>(() => ({
    striped: true, hoverable: true, loading: this.monthLoading(),
    emptyMessage: this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.MONTH_EMPTY'),
  }));
  readonly monthConfirmableIds = computed(() =>
    this.monthRates().filter(r => r.status === 'SOURCED' || r.status === 'DERIVED' || r.status === 'SEED').map(r => r.id));

  // ── Manual entry ──
  readonly editCurrency = signal('');
  readonly editAvg = signal('');
  readonly editEnd = signal('');
  readonly editComment = signal('');
  readonly saving = signal(false);
  readonly canSave = computed(() =>
    this.monthValid() && CODE_PATTERN.test(this.editCurrency()) && this.editCurrency() !== 'EUR'
    && Number(this.editAvg()) > 0 && (this.editEnd() === '' || Number(this.editEnd()) > 0));

  // ── Import ──
  readonly preview = signal<FxImportPreviewDto | null>(null);
  readonly previewing = signal(false);
  readonly applying = signal(false);
  readonly replaceConfirmed = signal(false);

  readonly previewColumns = computed<TableColumn[]>(() => {
    const t = (k: string) => this.translate.instant(k);
    return [
      { key: 'currency', label: t('REPORTING.PL_CATALOGUE.FX_IMPORT.CURRENCY') },
      { key: 'month', label: t('REPORTING.PL_CATALOGUE.FX.COL_MONTH') },
      { key: 'file', label: t('REPORTING.PL_CATALOGUE.FX_IMPORT.COL_FILE_VALUE'), align: 'right' },
      { key: 'rate', label: t('REPORTING.PL_CATALOGUE.FX_IMPORT.COL_ONE_EUR'), align: 'right' },
      { key: 'existing', label: t('REPORTING.PL_CATALOGUE.FX_IMPORT.COL_EXISTING'), align: 'right' },
      { key: 'action', label: t('REPORTING.PL_CATALOGUE.FX_IMPORT.COL_ACTION'), type: 'custom' },
    ];
  });
  /** Unchanged rows are hidden: they are counted in the badges above. */
  readonly previewRows = computed<TableRow[]>(() => (this.preview()?.rows ?? [])
    .filter(r => r.action !== 'UNCHANGED')
    .map(r => ({
      id: `${r.currencyPair}-${r.rateYear}-${r.rateMonth}`,
      currency: r.currency,
      month: `${r.rateYear}-${this.pad(r.rateMonth)}`,
      file: formatRate(r.fileValueEurPerUnit),
      rate: formatRate(r.rate),
      existing: r.existingRate == null ? '—' : `${formatRate(r.existingRate)} (${r.existingStatus})`,
      action: r.action,
    })));
  readonly previewConfig = computed<TableConfig>(() => ({
    striped: true, hoverable: true,
    emptyMessage: this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.NOTHING_TO_DO'),
  }));
  readonly rowsToApply = computed<FxImportRowDto[]>(() => (this.preview()?.rows ?? []).filter(r =>
    r.action === 'CREATE' || r.action === 'UPDATE' || (r.action === 'CONFIRMED_DIFFERS' && this.replaceConfirmed())));

  ngOnInit(): void {
    this.loadMonth();
  }

  // ── helpers used by the template ──
  pad(n: number): string { return String(n).padStart(2, '0'); }
  str(v: string | number | null): string { return v == null ? '' : String(v); }
  upper(v: string | number | null): string { return this.str(v).trim().toUpperCase(); }
  count(action: FxImportAction): number { return (this.preview()?.rows ?? []).filter(r => r.action === action).length; }

  actionVariant(action: FxImportAction): 'success' | 'warning' | 'danger' | 'neutral' {
    switch (action) {
      case 'CREATE': return 'success';
      case 'UPDATE': return 'warning';
      case 'CONFIRMED_DIFFERS': return 'danger';
      default: return 'neutral';
    }
  }

  statusVariant(status: string): 'success' | 'neutral' | 'warning' | 'danger' {
    if (status === 'CONFIRMED') return 'success';
    if (status === 'REVIEW') return 'danger';
    if (status === 'DERIVED' || status === 'SOURCED') return 'warning';
    return 'neutral';
  }

  onMonthChange(v: string | number | null): void {
    this.month.set(this.str(v).trim());
    if (this.monthValid()) this.loadMonth();
  }

  loadMonth(): void {
    if (!this.monthValid()) return;
    const [y, m] = this.month().split('-').map(Number);
    this.monthLoading.set(true);
    this.fxSvc.listRatesForMonth(y, m).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: rates => { this.monthRates.set(rates); this.monthLoading.set(false); },
      error: err => { this.fail(err); this.monthLoading.set(false); },
    });
  }

  confirmMonth(): void {
    const ids = this.monthConfirmableIds();
    if (ids.length === 0) return;
    this.confirming.set(true);
    this.clearMessages();
    this.fxSvc.confirm(ids).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.confirming.set(false);
        this.success.set(this.translate.instant('REPORTING.PL_CATALOGUE.FX.CONFIRM_SUCCESS', { n: ids.length }));
        this.loadMonth();
        this.changed.emit();
      },
      error: err => { this.fail(err); this.confirming.set(false); },
    });
  }

  startEdit(row: TableRow): void {
    this.editCurrency.set(String(row['currency']));
    this.editAvg.set(row['rawAvg'] == null ? '' : String(row['rawAvg']));
    this.editEnd.set(row['rawEnd'] == null || row['rawEnd'] === row['rawAvg'] ? '' : String(row['rawEnd']));
    this.editComment.set('');
  }

  save(): void {
    if (!this.canSave()) return;
    const [y, m] = this.month().split('-').map(Number);
    this.saving.set(true);
    this.clearMessages();
    this.fxSvc.saveManual({
      currencyPair: `${this.editCurrency()}/EUR`, rateYear: y, rateMonth: m,
      rateMonthAvg: Number(this.editAvg()),
      rateMonthEnd: this.editEnd() === '' ? null : Number(this.editEnd()),
      comment: this.editComment() || null,
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: saved => {
        this.saving.set(false);
        this.success.set(this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.SAVE_SUCCESS', {
          pair: saved.currencyPair, month: this.month() }));
        this.editCurrency.set(''); this.editAvg.set(''); this.editEnd.set(''); this.editComment.set('');
        this.loadMonth();
        this.changed.emit();
      },
      error: err => { this.fail(err); this.saving.set(false); },
    });
  }

  onFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // allow re-selecting the same file
    if (!file) return;
    this.previewing.set(true);
    this.replaceConfirmed.set(false);
    this.preview.set(null);
    this.clearMessages();
    this.fxSvc.previewImport(file).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: p => { this.preview.set(p); this.previewing.set(false); },
      error: err => { this.fail(err); this.previewing.set(false); },
    });
  }

  apply(): void {
    const p = this.preview();
    const rows = this.rowsToApply();
    if (!p || rows.length === 0) return;
    this.applying.set(true);
    this.clearMessages();
    this.fxSvc.applyImport({
      rows: rows.map(r => ({ currencyPair: r.currencyPair, rateYear: r.rateYear, rateMonth: r.rateMonth, rate: r.rate })),
      replaceConfirmed: this.replaceConfirmed(),
      fileName: p.fileName,
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        this.applying.set(false);
        this.preview.set(null);
        this.success.set(this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.APPLY_SUCCESS', res));
        this.loadMonth();
        this.changed.emit();
      },
      error: err => { this.fail(err); this.applying.set(false); },
    });
  }

  private clearMessages(): void {
    this.error.set(null);
    this.success.set(null);
  }

  private fail(err: unknown): void {
    const body = (err as { error?: { detail?: string } } | undefined)?.error;
    this.error.set(body?.detail ?? this.translate.instant('REPORTING.PL_CATALOGUE.LOAD_ERROR'));
  }
}
