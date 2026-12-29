import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, input, output, signal } from '@angular/core';
import { ButtonComponent } from '@khalilrebhiitec/daf360';
import { MonthCalendarComponent } from '../../shared/month-calendar.component';

/**
 * Month picker of the P&L page header (template 2026-12-29: replaces the « Annuel /
 * Trimestriel / Mensuel » switch) — a button showing the chosen month, opening a 12-month
 * grid below it, no days.
 *
 * The grid is the app's `app-month-calendar` (single mode): the lib's `daf-multi-date-picker`
 * only selects days. Same dropdown pattern as `PlActionsMenuComponent` next to it (anchored
 * `right-0`, closes on outside click / Escape / pick).
 */
@Component({
  selector: 'app-pl-month-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, MonthCalendarComponent],
  host: { class: 'relative inline-block' },
  template: `
    <daf-button
      [options]="{ variant: 'secondary', label: buttonLabel(), iconStart: 'calendar_month',
                   iconEnd: 'expand_more', title: title(), active: open() }"
      (onClick)="open.set(!open())" />

    @if (open()) {
      <div role="dialog" [attr.aria-label]="title()"
           class="absolute right-0 z-9999 mt-1 w-88 max-w-[90vw] p-3
                  bg-surface-container-lowest rounded-xl border border-outline-variant shadow-xl">
        <app-month-calendar
          mode="single"
          [years]="1"
          [selected]="value() ? [value()!] : []"
          [max]="max()"
          [locale]="locale()"
          (selectedChange)="pick($event[0])" />
      </div>
    }
  `,
})
export class PlMonthPickerComponent {
  private readonly el = inject(ElementRef<HTMLElement>);

  /** Chosen month, `YYYY-MM`; null = nothing chosen yet. */
  readonly value  = input<string | null>(null);
  /** Tooltip / accessible name of the button. */
  readonly title  = input('');
  /** Shown when `value` is null. */
  readonly placeholder = input('');
  readonly locale = input('fr-FR');
  /** Last pickable month (`YYYY-MM`). */
  readonly max    = input<string | null>(null);

  readonly valueChange = output<string>();

  protected readonly open = signal(false);

  protected readonly buttonLabel = computed(() => {
    const v = this.value();
    if (!v) return this.placeholder();
    const [y, m] = v.split('-').map(Number);
    const s = new Date(y, m - 1, 1).toLocaleDateString(this.locale(), { month: 'long', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  });

  protected pick(v: string | undefined): void {
    this.open.set(false);
    if (v) this.valueChange.emit(v);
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
