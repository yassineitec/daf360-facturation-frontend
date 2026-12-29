import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, TemplateRef, computed, effect, inject,
  input, output, signal, untracked, viewChild,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ButtonComponent, FormFieldComponent, TabsComponent } from '@khalilrebhiitec/daf360';
import type { DrawerConfig, FormFieldOptions, TabItem } from '@khalilrebhiitec/daf360';

import { GridCell, GridRow, recalc } from '../pl-template-grid/template-formula';
import {
  PlTemplateRowDto, TemplateGridDto, TemplateOverrideChange, TemplateOverrideDto, TemplateOverrideHistoryEntry,
} from '../pl-reporting.model';
import { PlReportService } from '../pl-report.service';
import { TEMPLATE_SECTIONS, TplSectionId, accountingFormat } from '../template-sections';
import { MonthCalendarComponent, MonthCalendarTaken } from '../../../shared/month-calendar.component';

type RowStyle = PlTemplateRowDto['style'];

/** An unsaved change of one cell of the report month; `value: null` = back to the system value. */
interface PendingEdit {
  value: number | null;
  comment: string | null;
}

interface CellVm {
  text: string;
  negative: boolean;
  approx: boolean;
}

/** « Personnalisé » cell of the report month. `state`: `pending` (unsaved edit), `saved` (a
 *  custom value is stored), `derived` (a calculated line moved because of custom values), `same`. */
interface CustomCellVm extends CellVm {
  editable: boolean;
  state: 'pending' | 'saved' | 'derived' | 'same';
  stale: boolean;
}

/** An earlier month's column (read-only): its custom value when one is stored, else system. */
interface MonthCellVm extends CellVm {
  month: number;
  custom: boolean;
}

interface YtdCellVm extends CellVm {
  /** « Système : … » when the custom values move the cumul, else null. */
  systemTitle: string | null;
}

type RowVm =
  | { kind: 'header'; key: string; label: string; open: boolean; count: number }
  | {
      kind: 'line' | 'total'; key: string; excelRow: number; label: string;
      indent: boolean; strong: boolean; grand: boolean; extra: string | null;
      months: MonthCellVm[]; system: CellVm; custom: CustomCellVm; ytd: YtdCellVm;
    };

interface DetailsVm {
  excelRow: number;
  label: string;
  monthLabel: string;
  system: string;
  custom: string | null;
  pending: boolean;
  override: TemplateOverrideDto | null;
  overrideDate: string;
  systemAtSave: string;
  comment: string;
  editable: boolean;
  canRevert: boolean;
}

interface HistoryState {
  row: number;
  loading: boolean;
  error: boolean;
  entries: TemplateOverrideHistoryEntry[];
}

const CLOSED_STATUSES = new Set(['CLOSED', 'SUBMITTED', 'APPROVED']);
const keyOf = (month: number, excelRow: number) => `${month}:${excelRow}`;
const ym = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}`;

/**
 * « Template » tab: the workbook's Template sheet as a financial statement (sections of column
 * B, collapsible groups of column D, subtotal bands, negatives in parentheses) with three
 * columns — the report month's SYSTEM value, its PERSONALISED value (editable on detail lines)
 * and the cumul of the year — plus, on demand, read-only columns of earlier months of the year.
 *
 * The grid DTO carries SYSTEM values only: stored custom values (every month) and the pending
 * edits (report month only) are overlaid client-side, and the calculated lines (GR1, GR2, EBITDA,
 * %, cumul) are recalculated live with the workbook's own formulas (`template-formula.ts`).
 *
 * Amounts are the workbook's, in the ENTITY's currency, without display-currency conversion:
 * what is typed is what is stored and what the custom Excel receives.
 *
 * The parent does the HTTP save (`save` output, `emitSave()`), owns the loading/error states,
 * and hosts the details drawer (`detailsTpl`, `detailsOpen`, `detailsConfig`) at the page root,
 * outside `daf-page`, as the lib requires for its fixed layers.
 */
@Component({
  selector: 'app-pl-template-statement',
  imports: [TranslatePipe, ButtonComponent, FormFieldComponent, TabsComponent, MonthCalendarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pl-template-statement.component.html',
  styleUrl: './pl-template-statement.component.scss',
  host: { class: 'block' },
})
export class PlTemplateStatementComponent {
  private readonly translate  = inject(TranslateService);
  private readonly reportSvc  = inject(PlReportService);
  private readonly router     = inject(Router);
  private readonly route      = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  readonly grid     = input.required<TemplateGridDto>();
  /** Rows of the Template view (`GET /template`): their style drives the number format. */
  readonly viewRows = input<PlTemplateRowDto[]>([]);
  /** The entity's currency (the workbook's): shown in the subtitle, never converted. */
  readonly currency = input('');
  readonly saving   = input(false);

  /** Pending changes, emitted when the parent asks to save (`emitSave()`). */
  readonly save        = output<TemplateOverrideChange[]>();
  readonly dirtyChange = output<boolean>();

  // ── State ────────────────────────────────────────────────────────────────

  /** Unsaved edits of the report month, keyed by `${month}:${excelRow}`. */
  readonly pending     = signal<ReadonlyMap<string, PendingEdit>>(new Map());
  readonly dirty       = computed(() => this.pending().size > 0);
  readonly editingRow  = signal<number | null>(null);
  readonly editText    = signal('');
  readonly editInvalid = signal(false);

  readonly section = signal<TplSectionId>('income');
  private readonly collapsed = signal<ReadonlySet<string>>(new Set());

  /** Earlier months shown as extra columns (`?months=1,3`), read-only. */
  readonly extraMonths = signal<number[]>(this.monthsFromUrl());
  readonly monthsOpen  = signal(false);

  readonly detailsRow  = signal<number | null>(null);
  readonly detailsOpen = signal(false);
  readonly history     = signal<HistoryState | null>(null);

  readonly detailsTpl = viewChild.required<TemplateRef<unknown>>('detailsTpl');
  private readonly editor = viewChild<ElementRef<HTMLInputElement>>('cellEditor');

  constructor() {
    // A new grid (first load or save response) starts clean; an open drawer refreshes its history.
    effect(() => {
      this.grid();
      untracked(() => {
        this.pending.set(new Map());
        this.editingRow.set(null);
        this.editInvalid.set(false);
        const row = this.detailsRow();
        if (row != null && this.detailsOpen()) this.loadHistory(row);
      });
    });
    effect(() => this.dirtyChange.emit(this.dirty()));
    effect(() => {
      const el = this.editor()?.nativeElement;
      if (el) { el.focus(); el.select(); }
    });
  }

  /** Unsaved edits: the browser asks before the page is left. */
  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(e: BeforeUnloadEvent): void {
    if (this.dirty()) {
      e.preventDefault();
      e.returnValue = '';
    }
  }

  // ── Derived data ─────────────────────────────────────────────────────────

  private readonly locale = computed(() => (this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR'));
  /** Locale of the months picker. */
  readonly calendarLocale = this.locale;
  readonly reportMonth = computed(() => this.grid().reportMonth);
  readonly year = computed(() => this.grid().year);

  private readonly rowByExcel = computed(() => new Map(this.grid().rows.map(r => [r.excelRow, r])));
  private readonly styleByRow = computed(() => new Map(this.viewRows().map(r => [r.excelRow, r.style])));

  readonly overrides = computed(() =>
    new Map(this.grid().overrides.map(o => [keyOf(o.month, o.excelRow), o])));

  /** PERCENT lines: the workbook holds a fraction (0.123) where the Template view sends 12.3. */
  private readonly percentFactor = computed(() => {
    const out = new Map<number, number>();
    const m = this.reportMonth();
    for (const v of this.viewRows()) {
      if (v.style !== 'PERCENT') continue;
      const g = this.rowByExcel().get(v.excelRow)?.months[m - 1]?.value;
      let f = 100;
      if (g != null && v.month != null && g !== 0) f = Math.abs(v.month / g - 1) < 0.01 ? 1 : 100;
      out.set(v.excelRow, f);
    }
    return out;
  });

  private addressOf(month: number, excelRow: number): string | null {
    return this.rowByExcel().get(excelRow)?.months[month - 1]?.address ?? null;
  }

  /** Recalc input: stored custom values of every month, overlaid with the pending edits (a
   *  pending `null` drops the stored value's address, i.e. the system value comes back). */
  private readonly edits = computed(() => {
    const edits: Record<string, number | null> = {};
    for (const o of this.grid().overrides) {
      const a = this.addressOf(o.month, o.excelRow);
      if (a) edits[a] = o.value;
    }
    for (const [k, p] of this.pending()) {
      const [m, r] = k.split(':').map(Number);
      const a = this.addressOf(m, r);
      if (!a) continue;
      if (p.value === null) delete edits[a];
      else edits[a] = p.value;
    }
    return edits;
  });

  private readonly result = computed(() => recalc(this.grid().rows, this.grid().refs, this.edits()));

  private effective(cell: GridCell): number | null {
    const r = this.result();
    if (cell.formula && r.uncomputed.has(cell.address)) return cell.value;
    return r.values.get(cell.address) ?? null;
  }

  private isApprox(cell: GridCell): boolean {
    return !!cell.formula && this.result().uncomputed.has(cell.address);
  }

  private isMonthClosed(month: number): boolean {
    const st = this.grid().months[month - 1]?.status;
    return st != null && CLOSED_STATUSES.has(st);
  }

  /** Rule 2026-12-29: the report month takes custom values once closed, or while still OPEN
   *  (provisional figures; the values are kept at the close). */
  private isReportMonthOpenForValues(): boolean {
    const st = this.grid().months[this.reportMonth() - 1]?.status;
    return this.isMonthClosed(this.reportMonth()) || st === 'OPEN';
  }

  /** The report month is still OPEN: its custom values apply to provisional figures. */
  readonly provisionalMonth = computed(() => this.grid().months[this.reportMonth() - 1]?.status === 'OPEN');

  private isEditable(cell: GridCell | undefined): boolean {
    return !!cell && this.grid().canEdit && cell.editable && !cell.formula && this.isReportMonthOpenForValues();
  }

  // ── Formatting ───────────────────────────────────────────────────────────

  private readonly money = computed(() =>
    new Intl.NumberFormat(this.locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  private readonly pct = computed(() =>
    new Intl.NumberFormat(this.locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }));

  private style(excelRow: number): RowStyle {
    return this.styleByRow().get(excelRow) ?? 'LINE';
  }

  format(excelRow: number, v: number | null | undefined): string {
    if (v == null) return '—';
    const style = this.style(excelRow);
    if (style === 'PERCENT') return `${this.pct().format(v * (this.percentFactor().get(excelRow) ?? 100))} %`;
    if (style === 'COUNT') {
      return Number.isInteger(v) ? String(v) : this.money().format(v);
    }
    return accountingFormat(this.money().format(v), v < 0);
  }

  private cellVm(excelRow: number, v: number | null, approx = false): CellVm {
    return { text: this.format(excelRow, v), negative: (v ?? 0) < 0, approx };
  }

  private monthName(m: number, style: 'short' | 'long'): string {
    const s = new Date(this.year(), m - 1, 1).toLocaleDateString(this.locale(),
      style === 'short' ? { month: 'short' } : { month: 'long', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  private rowLabel(excelRow: number, fallback: string): string {
    const key = `REPORTING.DETAIL.SECTIONS.ROW.${excelRow}`;
    const t = this.translate.instant(key);
    return t && t !== key ? t : fallback;
  }

  // ── Columns ──────────────────────────────────────────────────────────────

  /** Earlier months actually shown: inside 1..M-1, sorted. */
  readonly shownMonths = computed(() =>
    [...new Set(this.extraMonths())].filter(m => m >= 1 && m < this.reportMonth()).sort((a, b) => a - b));

  readonly columns = computed(() => {
    this.translate.currentLang();
    const m = this.reportMonth();
    return {
      months: this.shownMonths().map(x => ({ month: x, label: this.monthName(x, 'short'), closed: this.isMonthClosed(x) })),
      report: this.monthName(m, 'long'),
      ytd: this.translate.instant('REPORTING.DETAIL.TEMPLATE_EDIT.COL_YTD', { year: this.year() }),
      span: 4 + this.shownMonths().length,
    };
  });

  // ── Sections and rows ────────────────────────────────────────────────────

  readonly sectionTabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    return TEMPLATE_SECTIONS.map(s => ({
      id: s.id, icon: s.icon, label: this.translate.instant(`REPORTING.DETAIL.SECTIONS.${s.id.toUpperCase()}`),
    }));
  });

  readonly sectionLabel = computed(() => this.sectionTabs().find(t => t.id === this.section())?.label ?? '');

  toggleGroup(key: string): void {
    this.collapsed.update(set => {
      const next = new Set(set);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  private lineVm(gr: GridRow, opts: { key: string; kind: 'line' | 'total'; indent: boolean; strong: boolean;
                                      grand?: boolean; extra?: string | null }): RowVm {
    const m = this.reportMonth();
    const n = gr.excelRow;
    const cell = gr.months[m - 1];
    const k = keyOf(m, n);
    const pending = this.pending().has(k);
    const saved = this.overrides().get(k) ?? null;
    const sys = cell?.value ?? null;
    const eff = cell ? this.effective(cell) : null;
    const differs = sys == null ? eff != null : eff == null || Math.abs(eff - sys) > 0.005;
    const state: CustomCellVm['state'] =
      pending ? 'pending' : saved ? 'saved' : differs ? 'derived' : 'same';

    const ytdSys = gr.ytd?.value ?? null;
    const ytdEff = gr.ytd ? this.effective(gr.ytd) : null;
    const ytdMoved = ytdSys == null ? false : ytdEff != null && Math.abs(ytdEff - ytdSys) > 0.005;

    return {
      kind: opts.kind, key: opts.key, excelRow: n, label: this.rowLabel(n, gr.label),
      indent: opts.indent, strong: opts.strong, grand: !!opts.grand, extra: opts.extra ?? null,
      months: this.shownMonths().map(x => {
        const c = gr.months[x - 1];
        const v = c ? this.effective(c) : null;
        return { month: x, custom: this.overrides().has(keyOf(x, n)), ...this.cellVm(n, v, !!c && this.isApprox(c)) };
      }),
      system: this.cellVm(n, sys),
      custom: {
        ...this.cellVm(n, eff, !!cell && this.isApprox(cell)),
        editable: this.isEditable(cell), state,
        stale: !pending && !!saved?.stale,
      },
      ytd: {
        ...this.cellVm(n, ytdEff, !!gr.ytd && this.isApprox(gr.ytd)),
        systemTitle: ytdMoved
          ? this.translate.instant('REPORTING.DETAIL.TEMPLATE_EDIT.YTD_SYSTEM', { value: this.format(n, ytdSys) })
          : null,
      },
    };
  }

  /** The open section as statement rows (the KPI and cash sections as plain lines). */
  readonly rows = computed<RowVm[]>(() => {
    this.translate.currentLang();
    const def = TEMPLATE_SECTIONS.find(s => s.id === this.section());
    if (!def) return [];
    const byRow = this.rowByExcel();
    const collapsed = this.collapsed();
    const m = this.reportMonth();
    const present = (rows: number[]) => rows.map(n => byRow.get(n)).filter((r): r is GridRow => !!r);
    const out: RowVm[] = [];

    for (const g of def.groups) {
      const lines = present(g.rows);
      if (!lines.length) continue;
      const key = `${def.id}.${g.key}`;
      if (g.kind === 'total') {
        // EBITDA's band carries EBITDA % (row 42) as a chip, personalised value.
        const [main, pct] = lines;
        const pctCell = pct?.months[m - 1];
        out.push(this.lineVm(main, {
          key, kind: 'total', indent: false, strong: true, grand: g.key === 'EBITDA',
          extra: pct && pctCell ? this.format(pct.excelRow, this.effective(pctCell)) : null,
        }));
      } else if (g.kind === 'line') {
        for (const r of lines) out.push(this.lineVm(r, { key: `${key}.${r.excelRow}`, kind: 'line', indent: false, strong: false }));
      } else if (g.kind === 'lead') {
        const [lead, ...rest] = lines;
        out.push(this.lineVm(lead, { key: `${key}.${lead.excelRow}`, kind: 'line', indent: false, strong: true }));
        for (const r of rest) out.push(this.lineVm(r, { key: `${key}.${r.excelRow}`, kind: 'line', indent: true, strong: false }));
      } else {
        const open = !collapsed.has(key);
        out.push({ kind: 'header', key, label: this.translate.instant(`REPORTING.DETAIL.SECTIONS.GROUP.${g.key}`),
                   open, count: lines.length });
        if (open) {
          for (const r of lines) out.push(this.lineVm(r, { key: `${key}.${r.excelRow}`, kind: 'line', indent: true, strong: false }));
        }
      }
    }
    return out;
  });

  /** Editable rows of the open section, top to bottom (Enter / Tab move along them). */
  private readonly editableOrder = computed(() =>
    this.rows().flatMap(r => (r.kind !== 'header' && r.custom.editable ? [r.excelRow] : [])));

  /** Custom values stored or pending in the report month, whatever the section. */
  readonly customCount = computed(() => {
    const m = this.reportMonth();
    const keys = new Set([...this.overrides().keys()].filter(k => k.startsWith(`${m}:`)));
    for (const [k, p] of this.pending()) {
      if (p.value === null) keys.delete(k); else keys.add(k);
    }
    return keys.size;
  });

  // ── Months picker ────────────────────────────────────────────────────────

  readonly monthsMin = computed(() => ym(this.year(), 1));
  readonly monthsMax = computed(() => ym(this.year(), Math.max(1, this.reportMonth() - 1)));
  readonly monthsSelected = computed(() => this.shownMonths().map(m => ym(this.year(), m)));

  /** Months of the year without a closed period: no figures, so not pickable. */
  readonly monthsTaken = computed<Record<string, MonthCalendarTaken>>(() => {
    this.translate.currentLang();
    const out: Record<string, MonthCalendarTaken> = {};
    const title = this.translate.instant('REPORTING.DETAIL.TEMPLATE_CUSTOM.MONTH_NOT_CLOSED');
    for (let m = 1; m < this.reportMonth(); m++) {
      if (!this.isMonthClosed(m)) out[ym(this.year(), m)] = { title, dot: 'bg-outline' };
    }
    return out;
  });

  onMonthsChange(list: string[]): void {
    this.setMonths(list.map(v => Number(v.slice(5, 7))));
  }

  clearMonths(): void {
    this.setMonths([]);
  }

  private setMonths(months: number[]): void {
    const clean = [...new Set(months)].filter(m => m >= 1 && m < this.reportMonth()).sort((a, b) => a - b);
    this.extraMonths.set(clean);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { months: clean.length ? clean.join(',') : null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  private monthsFromUrl(): number[] {
    const raw = this.route.snapshot.queryParamMap.get('months') ?? '';
    return raw.split(',').map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 12);
  }

  // ── Inline editing (report month only) ───────────────────────────────────

  onCustomClick(excelRow: number): void {
    const cell = this.rowByExcel().get(excelRow)?.months[this.reportMonth() - 1];
    if (this.isEditable(cell)) this.startEdit(excelRow);
    else if (this.hasDetails(excelRow)) this.openDetails(excelRow);
  }

  startEdit(excelRow: number): void {
    const cell = this.rowByExcel().get(excelRow)?.months[this.reportMonth() - 1];
    if (!cell || !this.isEditable(cell) || this.editingRow() === excelRow) return;
    const v = this.effective(cell);
    const sep = this.locale() === 'fr-FR' ? ',' : '.';
    this.editText.set(v == null ? '' : String(Math.round(v * 100) / 100).replace('.', sep));
    this.editInvalid.set(false);
    this.editingRow.set(excelRow);
  }

  onEditInput(e: Event): void {
    this.editText.set((e.target as HTMLInputElement).value);
    this.editInvalid.set(false);
  }

  onEditKeydown(e: KeyboardEvent, excelRow: number): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      this.editingRow.set(null);
      return;
    }
    if (e.key !== 'Enter' && e.key !== 'Tab') return;
    e.preventDefault();
    e.stopPropagation();
    if (!this.commitEdit()) return;
    // Enter / Tab: the next editable line; Shift: the previous one.
    const order = this.editableOrder();
    const i = order.indexOf(excelRow);
    const next = order[i + (e.shiftKey ? -1 : 1)];
    if (i >= 0 && next != null) this.startEdit(next);
  }

  /** Parses « 1 234,56 » / « 1234.56 » / « (1 234,56) »; empty = back to system (`null`);
   *  `undefined` = invalid. */
  private parse(text: string): number | null | undefined {
    let s = text.replace(/[\s\u00A0\u202F]/g, '');
    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    s = s.replace(',', '.');
    if (s === '') return neg ? undefined : null;
    if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return undefined;
    const n = Number(s);
    return neg ? -Math.abs(n) : n;
  }

  /** Commits the open editor; false when the text is invalid (the editor stays open). */
  commitEdit(): boolean {
    const row = this.editingRow();
    if (row == null) return true;
    const value = this.parse(this.editText());
    if (value === undefined) { this.editInvalid.set(true); return false; }
    this.editingRow.set(null);
    const k = keyOf(this.reportMonth(), row);
    const current = this.pending().get(k);
    this.setPending(k, value, current ? current.comment : (this.overrides().get(k)?.comment ?? null));
    return true;
  }

  /** Records a change, dropping it when it equals the stored state (nothing to send). Typing
   *  the system value back on a cell without a stored value is no change either. */
  private setPending(k: string, value: number | null, comment: string | null): void {
    const saved = this.overrides().get(k);
    const [m, r] = k.split(':').map(Number);
    const sys = this.rowByExcel().get(r)?.months[m - 1]?.value ?? null;
    const next = new Map(this.pending());
    let same: boolean;
    if (saved) {
      same = value !== null && Math.abs(value - saved.value) < 1e-9 && (comment ?? '') === (saved.comment ?? '');
    } else {
      same = value === null || (sys !== null && Math.abs(value - sys) < 1e-9 && !comment);
    }
    if (same) next.delete(k);
    else next.set(k, { value, comment: value === null ? null : comment });
    this.pending.set(next);
  }

  // ── Details drawer ───────────────────────────────────────────────────────

  hasDetails(excelRow: number): boolean {
    const k = keyOf(this.reportMonth(), excelRow);
    return this.pending().has(k) || this.overrides().has(k);
  }

  openDetails(excelRow: number): void {
    if (!this.commitEdit()) return;
    this.detailsRow.set(excelRow);
    this.detailsOpen.set(true);
    this.loadHistory(excelRow);
  }

  private loadHistory(excelRow: number): void {
    this.history.set({ row: excelRow, loading: true, error: false, entries: [] });
    this.reportSvc.getTemplateOverrideHistory(this.grid().reportId, this.reportMonth(), excelRow)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: entries => {
          if (this.history()?.row === excelRow) this.history.set({ row: excelRow, loading: false, error: false, entries });
        },
        error: () => {
          if (this.history()?.row === excelRow) this.history.set({ row: excelRow, loading: false, error: true, entries: [] });
        },
      });
  }

  readonly detailsConfig = computed<DrawerConfig>(() => {
    this.translate.currentLang();
    return {
      title:      this.translate.instant('REPORTING.DETAIL.TEMPLATE_EDIT.DETAILS_TITLE'),
      icon:       'edit_note',
      side:       'right',
      width:      '420px',
      showToggle: false,
      closeLabel: this.translate.instant('REPORTING.DETAIL.CLOSE'),
    };
  });

  readonly details = computed<DetailsVm | null>(() => {
    this.translate.currentLang();
    const row = this.detailsRow();
    if (row == null) return null;
    const m = this.reportMonth();
    const gr = this.rowByExcel().get(row);
    const cell = gr?.months[m - 1];
    if (!gr || !cell) return null;
    const k = keyOf(m, row);
    const override = this.overrides().get(k) ?? null;
    const pending = this.pending().get(k) ?? null;
    const customValue = pending ? pending.value : (override?.value ?? null);
    const editable = this.isEditable(cell);
    return {
      excelRow: row,
      label: this.rowLabel(row, gr.label),
      monthLabel: this.monthName(m, 'long'),
      system: this.format(row, cell.value),
      custom: customValue == null ? null : this.format(row, customValue),
      pending: !!pending,
      override,
      overrideDate: this.formatDate(override?.at),
      systemAtSave: this.format(row, override?.systemValueAtSave),
      comment: (pending ? pending.comment : override?.comment) ?? '',
      editable,
      canRevert: editable && (!!override || !!pending) && !(pending && pending.value === null),
    };
  });

  readonly commentOptions = computed<FormFieldOptions>(() => {
    this.translate.currentLang();
    const d = this.details();
    return {
      label: this.translate.instant('REPORTING.DETAIL.TEMPLATE_CUSTOM.COMMENT'),
      type: 'textarea',
      rows: 3,
      maxLength: 500,
      disabled: !d || !d.editable || d.custom == null,
    };
  });

  onCommentChange(text: string | number | null): void {
    const row = this.detailsRow();
    if (row == null) return;
    const k = keyOf(this.reportMonth(), row);
    const current = this.pending().get(k);
    const value = current ? current.value : (this.overrides().get(k)?.value ?? null);
    if (value === null) return;
    const s = text == null ? '' : String(text);
    this.setPending(k, value, s.trim() === '' ? null : s);
  }

  /** « Revenir à la valeur système »: a null change for a stored value, else drop the edit. */
  revert(): void {
    const row = this.detailsRow();
    if (row == null) return;
    const k = keyOf(this.reportMonth(), row);
    const next = new Map(this.pending());
    if (this.overrides().has(k)) next.set(k, { value: null, comment: null });
    else next.delete(k);
    this.pending.set(next);
  }

  /** « Rétablir » on a history entry: the value this change replaced (UPDATED / REVERTED), while
   *  the cell can be edited. Goes into the pending changes like a typed value (then « Enregistrer »),
   *  with a comment saying where it comes from. */
  canRestoreHistory(e: TemplateOverrideHistoryEntry): boolean {
    if (!this.details()?.editable || !this.grid().canEdit) return false;
    // A first custom value (CREATED) replaced the system value: « Rétablir » brings that back.
    if (e.action === 'CREATED') return this.detailsRow() != null && this.overrides().has(keyOf(this.reportMonth(), this.detailsRow()!));
    return e.previousValue != null;
  }

  restoreHistory(e: TemplateOverrideHistoryEntry): void {
    const row = this.detailsRow();
    if (row == null) return;
    const k = keyOf(this.reportMonth(), row);
    if (e.action === 'CREATED') {
      const next = new Map(this.pending());
      next.set(k, { value: null, comment: null });
      this.pending.set(next);
      return;
    }
    if (e.previousValue == null) return;
    const comment = this.translate.instant('REPORTING.DETAIL.TEMPLATE_EDIT.RESTORED_COMMENT',
      { date: this.formatDate(e.at), author: e.author ?? '—' });
    this.setPending(k, e.previousValue, comment);
  }

  restoreLabel(e: TemplateOverrideHistoryEntry): string {
    if (e.action === 'CREATED') return this.translate.instant('REPORTING.DETAIL.TEMPLATE_EDIT.RESTORE_SYSTEM');
    return this.translate.instant('REPORTING.DETAIL.TEMPLATE_EDIT.RESTORE',
      { value: this.format(this.detailsRow() ?? 0, e.previousValue) });
  }

  historyAction(e: TemplateOverrideHistoryEntry): string {
    return this.translate.instant(`REPORTING.DETAIL.TEMPLATE_EDIT.ACTION.${e.action}`);
  }

  historyValue(e: TemplateOverrideHistoryEntry): string {
    const row = this.detailsRow() ?? 0;
    if (e.action === 'REVERTED') {
      return this.translate.instant('REPORTING.DETAIL.TEMPLATE_EDIT.HISTORY_FROM',
        { from: this.format(row, e.previousValue), to: this.format(row, e.systemValue) });
    }
    if (e.action === 'UPDATED' && e.previousValue != null && e.value != null && Math.abs(e.previousValue - e.value) > 1e-9) {
      return this.translate.instant('REPORTING.DETAIL.TEMPLATE_EDIT.HISTORY_FROM',
        { from: this.format(row, e.previousValue), to: this.format(row, e.value) });
    }
    return this.format(row, e.value);
  }

  formatDate(iso: string | null | undefined): string {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso
      : d.toLocaleString(this.locale(), { dateStyle: 'short', timeStyle: 'short' });
  }

  // ── Parent API ───────────────────────────────────────────────────────────

  /** The pending changes, in the PUT body format. */
  changes(): TemplateOverrideChange[] {
    return [...this.pending()].map(([k, p]) => {
      const [month, excelRow] = k.split(':').map(Number);
      return { month, excelRow, value: p.value, comment: p.comment };
    });
  }

  /** Emits `save` with the pending changes (the parent does the HTTP call). */
  emitSave(): void {
    if (!this.commitEdit()) return;
    if (this.dirty()) this.save.emit(this.changes());
  }

  /** Drops every unsaved edit. */
  discard(): void {
    this.pending.set(new Map());
    this.editingRow.set(null);
    this.editInvalid.set(false);
  }
}
