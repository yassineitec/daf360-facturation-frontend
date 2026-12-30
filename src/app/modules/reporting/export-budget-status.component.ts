import { Component, computed, inject, input } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { BudgetReferenceDto } from './pl-reporting.model';

/** No budget entered for the year (absent, empty or all zero): the Excel exports leave it empty (rule 2026-12-30). */
export function isBudgetMissing(budget: BudgetReferenceDto | null): boolean {
  return !budget || !budget.rows.some(r => Number(r.amount) !== 0);
}

/**
 * The reference budget an Excel export will carry, in the export windows of the P&L pages: its
 * approval status and who gave it, or that it is missing (a warning: the export still works).
 * `budget` undefined = could not be read: nothing is shown.
 */
@Component({
  selector: 'app-export-budget-status',
  standalone: true,
  imports: [TranslatePipe],
  template: `
    @if (view(); as v) {
      <div class="flex items-start gap-2 rounded-xl px-4 py-3 text-body-sm" [class]="v.box">
        <span class="material-symbols-outlined text-[18px]" aria-hidden="true">{{ v.icon }}</span>
        <div class="flex-1">
          <p class="font-semibold">{{ v.title | translate: { year: year() } }}</p>
          @if (v.detail) { <p>{{ v.detail }}</p> }
        </div>
      </div>
    }
  `,
})
export class ExportBudgetStatusComponent {
  private readonly translate = inject(TranslateService);

  readonly budget = input<BudgetReferenceDto | null | undefined>(undefined);
  readonly year = input.required<number>();

  readonly view = computed(() => {
    const lang = this.translate.currentLang();
    const b = this.budget();
    const K = 'REPORTING.EXPORT_BUDGET.';
    if (b === undefined) return null;
    if (b === null || isBudgetMissing(b)) {
      return { box: 'bg-warning/10 text-on-surface', icon: 'warning', title: K + 'MISSING',
               detail: this.translate.instant(K + 'MISSING_DETAIL') as string };
    }
    if (b.status === 'APPROVED') {
      const date = b.groupApprovedAt ? new Date(b.groupApprovedAt).toLocaleDateString(lang === 'en' ? 'en-GB' : 'fr-FR') : '—';
      return { box: 'bg-secondary/10 text-secondary', icon: 'verified', title: K + 'APPROVED',
               detail: this.translate.instant(K + 'APPROVED_DETAIL', { name: b.groupApprovedByName ?? '—', date }) as string };
    }
    return { box: 'bg-tertiary/10 text-tertiary', icon: 'pending', title: K + 'NOT_APPROVED',
             detail: this.translate.instant(K + 'STATUS.' + b.status) as string };
  });
}
