import {
  ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, output, signal, untracked, viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ButtonComponent } from '@khalilrebhiitec/daf360';

import { GridCell, GridRow, recalc } from './template-formula';
import { TemplateGridDto, TemplateOverrideChange, TemplateOverrideDto } from '../pl-reporting.model';

/** An unsaved change of one value cell; `value: null` = back to the system value. */
interface PendingEdit {
  value: number | null;
  comment: string | null;
}

/** What the details panel shows for the selected cell. */
interface SelectedCellInfo {
  key: string;
  label: string;
  monthLabel: string;
  systemValue: number | null;
  customValue: number | null;
  override: TemplateOverrideDto | null;
  pending: PendingEdit | null;
  comment: string;
  editable: boolean;
}

const CLOSED_STATUSES = new Set(['CLOSED', 'SUBMITTED', 'APPROVED']);

const keyOf = (month: number, excelRow: number) => `${month}:${excelRow}`;

/**
 * « Excel personnalisé » -- the Template sheet as an Excel-like grid: every month up to the
 * report month + YTD. Value cells of closed months can be overridden; formula cells recalc live
 * (`recalc()` of `template-formula.ts`). The grid DTO carries SYSTEM values only: saved
 * overrides are applied here as edits, overlaid with the pending (unsaved) ones.
 *
 * Numbers are shown as raw workbook figures (fr-FR grouping, 2 decimals, same locale as
 * `DisplayCurrencyPipe`) WITHOUT display-currency conversion: what is typed is what is stored
 * and what the custom Excel receives.
 */
@Component({
  selector: 'app-pl-template-grid',
  imports: [NgTemplateOutlet, TranslatePipe, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-4' },
  styles: [`
    .grid-wrap   { overflow-x: auto; }
    table        { border-collapse: collapse; }
    th, td       { white-space: nowrap; }
    .sticky-col  { position: sticky; left: 0; z-index: 1; }
    .cell        { min-width: 110px; }
    .cell-editable { cursor: text; }
    .cell-editable:hover { outline: 1px dashed var(--color-primary, #3b82f6); outline-offset: -2px; }
    .cell-selected { outline: 2px solid var(--color-primary, #3b82f6) !important; outline-offset: -2px; }
    .cell-override { background: #FFF2CC; }
    .cell-pending  { background: #DBEAFE; }
    .month-open    { opacity: .55; }
    .cell-input  {
      width: 100%; min-width: 90px; text-align: right; font: inherit;
      border: 1px solid var(--color-primary, #3b82f6); border-radius: 4px; padding: 0 4px;
      background: #fff; color: #111;
    }
    .cell-input.invalid { border-color: #dc2626; }
    .mark { font-size: 10px; margin-right: 2px; }
  `],
  template: `
    <div class="grid-wrap rounded-xl border border-outline/10">
      <table class="w-full text-body-sm">
        <thead>
          <tr class="border-b border-outline/10 bg-surface-variant/40">
            <th class="sticky-col min-w-[260px] bg-surface-container px-3 py-2 text-left font-medium text-on-surface-variant">
              {{ 'REPORTING.DETAIL.TEMPLATE.LINE' | translate }}
            </th>
            @for (m of monthHeaders(); track m.month) {
              <th class="cell px-2 py-2 text-right font-medium"
                  [class.text-on-surface-variant]="m.closed"
                  [class.month-open]="!m.closed"
                  [attr.title]="m.closed ? null : ('REPORTING.DETAIL.TEMPLATE_CUSTOM.MONTH_NOT_CLOSED' | translate)">
                {{ m.label }}
                @if (!m.closed) { <span class="material-symbols-outlined align-middle text-[14px]">lock</span> }
              </th>
            }
            <th class="cell px-2 py-2 text-right font-medium text-on-surface-variant">
              {{ 'REPORTING.DETAIL.TEMPLATE.YTD' | translate }}
            </th>
          </tr>
        </thead>
        <tbody>
          @for (row of grid().rows; track row.excelRow) {
            <tr class="border-b border-outline/5 last:border-b-0">
              <td class="sticky-col bg-surface px-3 py-1.5 text-on-surface" [class.font-bold]="row.bold">{{ row.label }}</td>
              @for (cell of row.months; track cell.address; let i = $index) {
                @let k = key(i + 1, row.excelRow);
                <td class="cell px-2 py-1 text-right tabular-nums"
                    [class.font-bold]="row.bold"
                    [class.cell-editable]="isEditable(cell, i)"
                    [class.cell-pending]="pending().has(k)"
                    [class.cell-override]="!pending().has(k) && overrides().has(k)"
                    [class.cell-selected]="selectedKey() === k"
                    [attr.tabindex]="isEditable(cell, i) ? 0 : null"
                    (click)="onCellClick(row, cell, i)"
                    (keydown.enter)="startEdit(row, cell, i)">
                  @if (editingKey() === k) {
                    <input #cellEditor type="text" inputmode="decimal" class="cell-input"
                           [class.invalid]="editInvalid()"
                           [value]="editText()"
                           (input)="onEditInput($event)"
                           (keydown)="onEditKeydown($event, row, i)"
                           (blur)="commitEdit()"
                           (click)="$event.stopPropagation()" />
                  } @else {
                    @if (overrides().get(k)?.stale && !pending().has(k)) {
                      <span class="mark" [title]="'REPORTING.DETAIL.TEMPLATE_CUSTOM.STALE' | translate">⚠</span>
                    }
                    <ng-container [ngTemplateOutlet]="valueTpl" [ngTemplateOutletContext]="{ $implicit: cell }" />
                  }
                </td>
              }
              <td class="cell px-2 py-1 text-right tabular-nums" [class.font-bold]="row.bold">
                @if (row.ytd; as ytd) {
                  <ng-container [ngTemplateOutlet]="valueTpl" [ngTemplateOutletContext]="{ $implicit: ytd }" />
                } @else { — }
              </td>
            </tr>
          }
        </tbody>
      </table>
    </div>

    <ng-template #valueTpl let-cell>
      @let v = displayValue(cell);
      @if (isApprox(cell)) {
        <span class="mark text-on-surface-variant" [title]="'REPORTING.DETAIL.TEMPLATE_CUSTOM.APPROX' | translate">≈</span>
      }
      <span [class.text-danger]="(v ?? 0) < 0">{{ format(v) }}</span>
    </ng-template>

    <!-- Détails de la cellule personnalisée / modifiée sélectionnée -->
    @if (selectedInfo(); as s) {
      <div class="flex flex-col gap-3 rounded-xl border border-outline/10 bg-surface-variant/40 px-4 py-3 text-body-sm">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="font-semibold text-on-surface">{{ s.label }} · {{ s.monthLabel }}</p>
          <button type="button" class="text-on-surface-variant hover:text-on-surface"
                  [attr.aria-label]="'REPORTING.DETAIL.CANCEL' | translate"
                  (click)="selectedKey.set(null)">
            <span class="material-symbols-outlined text-base">close</span>
          </button>
        </div>
        <div class="grid grid-cols-2 gap-x-6 gap-y-1 md:grid-cols-4">
          <span class="text-on-surface-variant">{{ 'REPORTING.DETAIL.TEMPLATE_CUSTOM.SYSTEM_VALUE' | translate }}</span>
          <span class="tabular-nums">{{ format(s.systemValue) }}</span>
          <span class="text-on-surface-variant">{{ 'REPORTING.DETAIL.TEMPLATE_CUSTOM.CUSTOM_VALUE' | translate }}</span>
          <span class="tabular-nums">
            {{ s.customValue == null ? ('REPORTING.DETAIL.TEMPLATE_CUSTOM.BACK_TO_SYSTEM' | translate) : format(s.customValue) }}
            @if (s.pending) { <em class="text-on-surface-variant">({{ 'REPORTING.DETAIL.TEMPLATE_CUSTOM.UNSAVED' | translate }})</em> }
          </span>
          @if (s.override) {
            <span class="text-on-surface-variant">{{ 'REPORTING.DETAIL.TEMPLATE_CUSTOM.AUTHOR' | translate }}</span>
            <span>{{ s.override.author ?? '—' }}</span>
            <span class="text-on-surface-variant">{{ 'REPORTING.DETAIL.TEMPLATE_CUSTOM.DATE' | translate }}</span>
            <span>{{ formatDate(s.override.at) }}</span>
          }
        </div>
        @if (s.override; as o) {
          @if (o.stale) {
            <p class="text-warning">⚠ {{ 'REPORTING.DETAIL.TEMPLATE_CUSTOM.STALE' | translate }}
              ({{ 'REPORTING.DETAIL.TEMPLATE_CUSTOM.SYSTEM_AT_SAVE' | translate }} : {{ format(o.systemValueAtSave) }})</p>
          }
        }
        <label class="flex flex-col gap-1">
          <span class="text-on-surface-variant">{{ 'REPORTING.DETAIL.TEMPLATE_CUSTOM.COMMENT' | translate }}</span>
          <textarea rows="2" class="rounded-lg border border-outline/30 bg-surface px-2 py-1 text-on-surface"
                    [disabled]="!s.editable || s.customValue == null"
                    [value]="s.comment"
                    (input)="onCommentInput(s.key, $event)"></textarea>
        </label>
        @if (s.editable && (s.override || s.pending)) {
          <div class="flex justify-end">
            <daf-button
              [options]="{ variant: 'secondary', iconStart: 'undo', label: ('REPORTING.DETAIL.TEMPLATE_CUSTOM.REVERT' | translate) }"
              (onClick)="revert(s.key)" />
          </div>
        }
      </div>
    }
  `,
})
export class PlTemplateGridComponent {
  private readonly translate = inject(TranslateService);

  readonly grid    = input.required<TemplateGridDto>();
  readonly canEdit = input(false);

  /** Pending changes, emitted when the parent asks to save (`emitSave()`). */
  readonly save        = output<TemplateOverrideChange[]>();
  readonly dirtyChange = output<boolean>();

  /** Unsaved edits keyed by `${month}:${excelRow}`. */
  readonly pending     = signal<ReadonlyMap<string, PendingEdit>>(new Map());
  readonly dirty       = computed(() => this.pending().size > 0);
  readonly selectedKey = signal<string | null>(null);
  readonly editingKey  = signal<string | null>(null);
  readonly editText    = signal('');
  readonly editInvalid = signal(false);

  private readonly editor = viewChild<ElementRef<HTMLInputElement>>('cellEditor');

  constructor() {
    // A new grid (first load or save response) starts clean.
    effect(() => {
      this.grid();
      untracked(() => this.discard());
    });
    effect(() => this.dirtyChange.emit(this.dirty()));
    effect(() => {
      const el = this.editor()?.nativeElement;
      if (el) { el.focus(); el.select(); }
    });
  }

  // ── Derived state ────────────────────────────────────────────────────────

  private readonly rowByExcel = computed(() => new Map(this.grid().rows.map(r => [r.excelRow, r])));

  readonly overrides = computed(() =>
    new Map(this.grid().overrides.map(o => [keyOf(o.month, o.excelRow), o])));

  private addressOf(month: number, excelRow: number): string | null {
    return this.rowByExcel().get(excelRow)?.months[month - 1]?.address ?? null;
  }

  /** Recalc input: saved overrides overlaid with pending edits (a pending `null` drops the
   *  override's address, i.e. the system value comes back). */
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

  readonly result = computed(() => recalc(this.grid().rows, this.grid().refs, this.edits()));

  private readonly locale = computed(() => (this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR'));

  readonly monthHeaders = computed(() => {
    const locale = this.locale();
    const g = this.grid();
    return Array.from({ length: g.reportMonth }, (_, i) => {
      const label = new Date(g.year, i, 1).toLocaleDateString(locale, { month: 'short' });
      return { month: i + 1, label: label.charAt(0).toUpperCase() + label.slice(1), closed: this.isMonthClosed(i) };
    });
  });

  readonly selectedInfo = computed<SelectedCellInfo | null>(() => {
    const k = this.selectedKey();
    if (!k) return null;
    const override = this.overrides().get(k) ?? null;
    const pending = this.pending().get(k) ?? null;
    if (!override && !pending) return null;
    const [m, r] = k.split(':').map(Number);
    const row = this.rowByExcel().get(r);
    const cell = row?.months[m - 1];
    if (!row || !cell) return null;
    return {
      key: k,
      label: row.label,
      monthLabel: this.monthHeaders()[m - 1]?.label ?? String(m),
      systemValue: cell.value,
      customValue: pending ? pending.value : override!.value,
      override,
      pending,
      comment: (pending ? pending.comment : override?.comment) ?? '',
      editable: this.isEditable(cell, m - 1),
    };
  });

  // ── Template helpers ─────────────────────────────────────────────────────

  key(month: number, excelRow: number): string { return keyOf(month, excelRow); }

  private isMonthClosed(i: number): boolean {
    const st = this.grid().months[i]?.status;
    return st != null && CLOSED_STATUSES.has(st);
  }

  isEditable(cell: GridCell, monthIndex: number): boolean {
    return this.canEdit() && cell.editable && !cell.formula && this.isMonthClosed(monthIndex);
  }

  displayValue(cell: GridCell): number | null {
    if (cell.formula && this.result().uncomputed.has(cell.address)) return cell.value;
    return this.result().values.get(cell.address) ?? null;
  }

  isApprox(cell: GridCell): boolean {
    return !!cell.formula && this.result().uncomputed.has(cell.address);
  }

  private readonly numberFormat = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  format(v: number | null | undefined): string {
    return v == null ? '—' : this.numberFormat.format(v);
  }

  formatDate(iso: string | null | undefined): string {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso
      : d.toLocaleString(this.locale(), { dateStyle: 'short', timeStyle: 'short' });
  }

  // ── Inline editing ───────────────────────────────────────────────────────

  onCellClick(row: GridRow, cell: GridCell, monthIndex: number): void {
    const k = keyOf(monthIndex + 1, row.excelRow);
    this.selectedKey.set(k);
    if (this.isEditable(cell, monthIndex)) this.startEdit(row, cell, monthIndex);
  }

  startEdit(row: GridRow, cell: GridCell, monthIndex: number): void {
    if (!this.isEditable(cell, monthIndex)) return;
    const k = keyOf(monthIndex + 1, row.excelRow);
    if (this.editingKey() === k) return;
    const v = this.result().values.get(cell.address) ?? null;
    const sep = this.locale() === 'fr-FR' ? ',' : '.';
    this.editText.set(v == null ? '' : String(Math.round(v * 100) / 100).replace('.', sep));
    this.editInvalid.set(false);
    this.selectedKey.set(k);
    this.editingKey.set(k);
  }

  onEditInput(e: Event): void {
    this.editText.set((e.target as HTMLInputElement).value);
    this.editInvalid.set(false);
  }

  onEditKeydown(e: KeyboardEvent, row: GridRow, monthIndex: number): void {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      this.commitEdit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      this.editingKey.set(null);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      if (!this.commitEdit()) return;
      // Move to the next / previous editable cell of the same row.
      const step = e.shiftKey ? -1 : 1;
      for (let i = monthIndex + step; i >= 0 && i < row.months.length; i += step) {
        if (this.isEditable(row.months[i], i)) { this.startEdit(row, row.months[i], i); return; }
      }
    }
  }

  /** Parses « 1 234,56 » / « 1234.56 »; empty = back to system (`null`); `undefined` = invalid. */
  private parse(text: string): number | null | undefined {
    const s = text.replace(/[\s\u00A0\u202F]/g, '').replace(',', '.');
    if (s === '') return null;
    if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return undefined;
    return Number(s);
  }

  /** Commits the open editor; returns false when the text is invalid (editor stays open). */
  commitEdit(): boolean {
    const k = this.editingKey();
    if (!k) return true;
    const value = this.parse(this.editText());
    if (value === undefined) { this.editInvalid.set(true); return false; }
    this.editingKey.set(null);
    const override = this.overrides().get(k);
    const current = this.pending().get(k);
    this.setPending(k, value, current ? current.comment : (override?.comment ?? null));
    return true;
  }

  /** Records a change, dropping it when it equals the saved state (nothing to send). */
  private setPending(k: string, value: number | null, comment: string | null): void {
    const override = this.overrides().get(k);
    const next = new Map(this.pending());
    const same = override
      ? value !== null && Math.abs(value - override.value) < 1e-9 && (comment ?? '') === (override.comment ?? '')
      : value === null;
    if (same) next.delete(k);
    else next.set(k, { value, comment: value === null ? null : comment });
    this.pending.set(next);
  }

  onCommentInput(k: string, e: Event): void {
    const text = (e.target as HTMLTextAreaElement).value;
    const current = this.pending().get(k);
    const override = this.overrides().get(k);
    const value = current ? current.value : (override?.value ?? null);
    if (value === null) return;
    this.setPending(k, value, text.trim() === '' ? null : text);
  }

  /** « Revenir à la valeur système »: a null change for a saved override, else drop the edit. */
  revert(k: string): void {
    if (this.overrides().has(k)) {
      const next = new Map(this.pending());
      next.set(k, { value: null, comment: null });
      this.pending.set(next);
    } else {
      const next = new Map(this.pending());
      next.delete(k);
      this.pending.set(next);
    }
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
    this.editingKey.set(null);
    this.editInvalid.set(false);
    this.selectedKey.set(null);
  }
}
