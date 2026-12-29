import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ButtonComponent } from '@khalilrebhiitec/daf360';

/** The period the P&L page adds up: months `from`..`to` of `year` (1-based, inclusive). */
export interface PlMonthRange { year: number; from: number; to: number }

type Preset = 'TO_DATE' | 'LAST_MONTH' | 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'YEAR';

/**
 * Period picker of the P&L page header (calendar « C », 2026-12-29): a button showing the range
 * in words (« Janvier → Juin 2026 », « Avril → Juin 2026 », « Juin 2026 »), opening a panel with
 * shortcuts and a 4 × 3 month grid.
 *
 * - a month of the grid: January → that month (year to date);
 * - « Cumul à date »: January → the latest month with figures (`latest`);
 * - « Mois dernier »: last calendar month alone;
 * - T1 … T4: that quarter alone; « Année complète »: January → December.
 * Months after `max` (the current month) are not pickable. Closes on a pick, outside click, Escape.
 */
@Component({
  selector: 'app-pl-month-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, TranslatePipe],
  host: { class: 'relative inline-block' },
  template: `
    <daf-button
      [options]="{ variant: 'secondary', label: buttonLabel(), iconStart: 'calendar_month',
                   iconEnd: 'expand_more', title: ('REPORTING.PERIOD_PICKER.TITLE' | translate), active: open() }"
      (onClick)="toggle()" />

    @if (open()) {
      <div role="dialog" [attr.aria-label]="'REPORTING.PERIOD_PICKER.TITLE' | translate"
           class="absolute right-0 z-9999 mt-1 w-96 max-w-[92vw] p-4 flex flex-col gap-3
                  bg-surface-container-lowest rounded-xl border border-outline-variant shadow-xl">

        <!-- Shortcuts -->
        <div class="flex flex-wrap gap-1.5">
          @for (p of presets; track p) {
            <daf-button
              [options]="{ variant: 'toggle', size: 'sm', pill: true, active: activePreset() === p,
                           disabled: !presetEnabled(p),
                           label: ('REPORTING.PERIOD_PICKER.PRESET.' + p | translate) }"
              (onClick)="pickPreset(p)" />
          }
        </div>

        <!-- Year -->
        <div class="flex items-center justify-between">
          <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'chevron_left',
                                   title: ('REPORTING.PERIOD_PICKER.PREV_YEAR' | translate) }"
                      (onClick)="viewYear.set(viewYear() - 1)" />
          <span class="text-title-md font-bold text-on-surface">{{ viewYear() }}</span>
          <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'chevron_right',
                                   disabled: viewYear() >= maxYear(),
                                   title: ('REPORTING.PERIOD_PICKER.NEXT_YEAR' | translate) }"
                      (onClick)="viewYear.set(viewYear() + 1)" />
        </div>

        <!-- Months: January → the clicked month -->
        <div class="grid grid-cols-4 gap-1.5">
          @for (c of cells(); track c.month) {
            <button type="button" class="pmp-cell"
                    [class.pmp-cell--in]="c.inRange && !c.end"
                    [class.pmp-cell--end]="c.end"
                    [class.pmp-cell--current]="c.current"
                    [disabled]="c.disabled"
                    [attr.aria-pressed]="c.end"
                    [attr.title]="c.title"
                    (click)="pickMonth(c.month)">{{ c.label }}</button>
          }
        </div>

        <p class="text-body-sm text-on-surface-variant">{{ 'REPORTING.PERIOD_PICKER.HINT' | translate }}</p>
      </div>
    }
  `,
  styles: [`
    .pmp-cell {
      height: 2.5rem; border-radius: .625rem; font-size: .8125rem; font-weight: 600;
      color: var(--color-on-surface); background: var(--color-surface-container-low);
      border: 1px solid transparent; transition: background-color .15s, color .15s;
    }
    .pmp-cell:hover:not(:disabled) { background: var(--color-surface-container-high); }
    .pmp-cell:disabled { opacity: .4; cursor: default; }
    .pmp-cell--current { text-decoration: underline; text-underline-offset: 3px; }
    .pmp-cell--in, .pmp-cell--in:hover:not(:disabled) {
      background: color-mix(in srgb, var(--color-tertiary) 15%, transparent); color: var(--color-tertiary);
    }
    .pmp-cell--end, .pmp-cell--end:hover:not(:disabled) {
      background: var(--color-tertiary); color: #fff; font-weight: 700;
    }
  `],
})
export class PlMonthPickerComponent {
  private readonly el = inject(ElementRef<HTMLElement>);
  private readonly translate = inject(TranslateService);

  readonly range  = input.required<PlMonthRange>();
  /** Last pickable month, `YYYY-MM` (the current month). */
  readonly max    = input.required<string>();
  /** Latest month with figures, `YYYY-MM` — target of « Cumul à date »; null = none. */
  readonly latest = input<string | null>(null);

  readonly rangeChange = output<PlMonthRange>();

  protected readonly presets: Preset[] = ['TO_DATE', 'LAST_MONTH', 'Q1', 'Q2', 'Q3', 'Q4', 'YEAR'];
  protected readonly open = signal(false);
  protected readonly viewYear = signal(new Date().getFullYear());

  constructor() {
    // The grid opens on the range's year.
    effect(() => {
      const y = this.range().year;
      untracked(() => this.viewYear.set(y));
    });
  }

  protected readonly maxYear  = computed(() => Number(this.max().slice(0, 4)));
  private readonly maxMonth = computed(() => Number(this.max().slice(5, 7)));
  private readonly locale   = computed(() => (this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR'));

  private monthName(m: number, year: number, style: 'long' | 'short'): string {
    const s = new Date(year, m - 1, 1).toLocaleDateString(this.locale(), { month: style }).replace('.', '');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  /** « Juin 2026 », « Janvier → Juin 2026 », « Avril → Juin 2026 ». */
  protected readonly buttonLabel = computed(() => {
    const { year, from, to } = this.range();
    const end = `${this.monthName(to, year, 'long')} ${year}`;
    return from === to ? end : `${this.monthName(from, year, 'long')} → ${end}`;
  });

  private afterMax(year: number, month: number): boolean {
    return year > this.maxYear() || (year === this.maxYear() && month > this.maxMonth());
  }

  protected readonly cells = computed(() => {
    const y = this.viewYear();
    const { year, from, to } = this.range();
    const now = new Date();
    return Array.from({ length: 12 }, (_, i) => {
      const m = i + 1;
      const same = y === year;
      return {
        month: m,
        label: this.monthName(m, y, 'short'),
        title: this.translate.instant('REPORTING.PERIOD_PICKER.MONTH_TITLE', { month: this.monthName(m, y, 'long'), year: y }),
        inRange: same && m >= from && m <= to,
        end: same && m === to,
        current: y === now.getFullYear() && m === now.getMonth() + 1,
        disabled: this.afterMax(y, m),
      };
    });
  });

  /** The range a shortcut gives, for the year shown in the panel. */
  private presetRange(p: Preset): PlMonthRange | null {
    const y = this.viewYear();
    switch (p) {
      case 'TO_DATE': {
        const l = this.latest();
        return l ? { year: Number(l.slice(0, 4)), from: 1, to: Number(l.slice(5, 7)) } : null;
      }
      case 'LAST_MONTH': {
        const d = new Date();
        d.setDate(1);
        d.setMonth(d.getMonth() - 1);
        return { year: d.getFullYear(), from: d.getMonth() + 1, to: d.getMonth() + 1 };
      }
      case 'YEAR': return { year: y, from: 1, to: 12 };
      default: {
        const q = Number(p.slice(1));
        return { year: y, from: q * 3 - 2, to: q * 3 };
      }
    }
  }

  protected presetEnabled(p: Preset): boolean {
    const r = this.presetRange(p);
    return !!r && !this.afterMax(r.year, r.from);
  }

  protected readonly activePreset = computed<Preset | null>(() => {
    const cur = this.range();
    for (const p of this.presets) {
      if (p === 'TO_DATE') continue;   // the same range as a month click: never shown as a shortcut
      const r = this.presetRange(p);
      if (r && r.year === cur.year && r.from === cur.from && r.to === cur.to) return p;
    }
    return null;
  });

  protected pickPreset(p: Preset): void {
    const r = this.presetRange(p);
    if (!r) return;
    // A range past the current month stops at it (e.g. « Année complète » in December's year).
    if (r.year === this.maxYear() && r.to > this.maxMonth()) r.to = Math.max(r.from, this.maxMonth());
    this.emit(r);
  }

  protected pickMonth(m: number): void {
    this.emit({ year: this.viewYear(), from: 1, to: m });
  }

  private emit(r: PlMonthRange): void {
    this.open.set(false);
    const cur = this.range();
    if (r.year !== cur.year || r.from !== cur.from || r.to !== cur.to) this.rangeChange.emit(r);
  }

  protected toggle(): void {
    if (!this.open()) this.viewYear.set(this.range().year);
    this.open.update(o => !o);
  }

  @HostListener('document:click', ['$event'])
  protected onDocumentClick(event: MouseEvent): void {
    if (!this.open()) return;
    const target = event.target as Node | null;
    if (target && this.el.nativeElement.contains(target)) return;
    this.open.set(false);
  }

  @HostListener('document:keydown.escape')
  protected onEscape(): void {
    this.open.set(false);
  }
}
