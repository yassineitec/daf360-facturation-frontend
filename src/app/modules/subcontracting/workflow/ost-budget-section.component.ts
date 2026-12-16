import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { TranslatePipe } from '@ngx-translate/core';
import { ProgressBarComponent, SectionCardComponent, SkeletonComponent } from '@khalilrebhiitec/daf360';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { StExecutionService } from '../st-execution.service';
import { fmtPct, OSTDto, StBudgetDto } from '../subcontracting.model';

/** Indicateurs budgétaires (section 7) et historique des budgets d'une sous-traitance engagée.
 *  Montants dans la devise d'affichage au taux de fin du mois en cours (des soldes, comme le budget
 *  de la liste des OST et le P&L). */
@Component({
  selector: 'app-ost-budget-section',
  imports: [DatePipe, TranslatePipe, DisplayCurrencyPipe, ProgressBarComponent, SectionCardComponent, SkeletonComponent],
  templateUrl: './ost-budget-section.component.html',
})
export class OstBudgetSectionComponent {
  readonly ordre = input.required<OSTDto>();

  private readonly exec = inject(StExecutionService);

  readonly budget = signal<StBudgetDto | null>(null);
  readonly failed = signal(false);
  readonly fmtPct = fmtPct;

  /** Part d'un montant dans le budget, en % (barres du flux). */
  pctOf(v: number | null, budget: number | null): number {
    return budget ? Math.round((Number(v) || 0) * 1000 / budget) / 10 : 0;
  }

  /** Rechargé à chaque nouvelle version du détail (situation validée, avenant approuvé…). */
  private readonly reload = effect(() => {
    const id = this.ordre().id;
    untracked(() => this.exec.budget(id).subscribe({
      next: b => { if (this.ordre().id === id) { this.budget.set(b); this.failed.set(false); } },
      error: () => this.failed.set(true),
    }));
  });
}
