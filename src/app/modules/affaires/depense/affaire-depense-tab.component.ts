import { ChangeDetectionStrategy, Component, Input, OnInit, computed, inject, signal } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MetricCardComponent, FilterOption, FilterResult } from '@khalilrebhiitec/daf360';
import { DepenseService } from './depense.service';
import { DepensePreview, DepenseLigne, DepenseExportCriteria } from './depense.model';
import { DepenseSummaryTableComponent } from './depense-summary-table.component';
import { DepenseCollaboratorDetailComponent } from './depense-collaborator-detail.component';
import { AffaireDetail } from '../affaire.model';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { sumInCurrency } from '../../../shared/display-sum';
import { HeaderPaysService } from '../../../core/header-pays.service';

/** Filter value for lines whose collaborator has no country (no matching DAF360 user_ref). */
const NO_PAYS = '__NONE__';

/**
 * "Dépense" tab — read-only visibility into Timesheet-logged hours for FORFAIT/LIVRABLE
 * affaires, valued at internal cost. No write path anywhere in this tab: no validate, no
 * lock, no billing line. See docs/superpowers/specs/2026-09-16-affaire-depense-tab-design.md.
 */
@Component({
  selector: 'app-affaire-depense-tab',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MetricCardComponent, DepenseSummaryTableComponent, DepenseCollaboratorDetailComponent,
    TranslatePipe,
  ],
  providers: [DisplayCurrencyPipe],
  templateUrl: './affaire-depense-tab.component.html',
})
export class AffaireDepenseTabComponent implements OnInit {
  @Input({ required: true }) affaire!: AffaireDetail;

  private readonly svc = inject(DepenseService);
  private readonly translate = inject(TranslateService);
  private readonly currency = inject(DisplayCurrencyPipe);
  // Fourni par la fiche affaire : taux mensuels (voir MonthlyCurrencyRateService).
  private readonly rates = inject(CurrencyRateService);
  private readonly display = inject(CurrencyDisplayService);

  protected readonly loading = signal(false);
  protected readonly preview = signal<DepensePreview | null>(null);
  protected readonly selectedEmail = signal<string | null>(null);

  /** Single filter control with 3 modes — see
   * docs/superpowers/specs/2026-09-17-depense-tab-enhancements-design.md section 4. 'ALL'
   * (default) shows the full life-to-date data exactly as before this feature; the other 3
   * modes narrow `filteredLignes()`, which every consumer (KPI tiles, both tables) reads
   * instead of `preview()?.lignes` directly. */
  protected readonly filterMode = signal<'ALL' | 'PERIOD' | 'MONTH' | 'YEAR'>('ALL');
  protected readonly filterRangeDates = signal<Date | Date[] | null>(null);
  protected readonly filterMonth = signal<{ year: number; month: number } | null>(null);
  protected readonly filterYear = signal<number | null>(null);
  /** Pays (collaborator's country) — independent of the Période/Mois/Année mode above, so it
   * combines with whichever is active. Values are `String(paysId)` or `NO_PAYS`. */
  protected readonly filterPays = computed<string[]>(() =>
    (this.headerPaysList() ?? '').split(',').filter(Boolean));
  /**
   * Les drapeaux de la barre, en ids FINANCE (`178,63`) — même espace que `l.paysId` (le
   * `users_ref.pays_id` du collaborateur, libellé par `pays_ref`). Le champ « Pays » du
   * panneau est retiré : un collaborateur sans pays connu n'apparaît que sans drapeau.
   */
  private readonly headerPaysList = inject(HeaderPaysService).paysList;
  /** Coût min/max — bounds on each collaborator's total cost over the lines left by the
   * filters above (Pays + Période/Mois/Année); a collaborator outside them is dropped whole,
   * so the KPI tiles follow the table. `null` = no bound. */
  protected readonly filterCostMin = signal<number | null>(null);
  protected readonly filterCostMax = signal<number | null>(null);

  /** Same `this.currency.transform(v, devise)` convention `affaire-detail.component.ts`'s
   * own `money()` helper and `AffaireWipTabComponent` already use — internal cost is still a
   * monetary figure in the affaire's own currency, formatted the same way everywhere else. */
  protected readonly kpiTiles = computed(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const lignes = this.filteredLignes();
    const totalHours = lignes.reduce((s, l) => s + l.hours, 0);
    const totalCost = lignes.reduce((s, l) => s + l.costAmount, 0);
    const collaboratorCount = new Set(lignes.map(l => l.userEmail)).size;
    // While the preview is still loading, show "—" rather than 0 — a 0 would read as
    // "this affaire has no hours" before we actually know.
    const loading = this.loading();
    return [
      { label: t('AFFAIRES.DEPENSE.KPI_HOURS'), value: loading ? '—' : totalHours.toFixed(2) + ' h',
        options: { icon: 'schedule', iconColor: 'text-primary', iconBg: 'bg-primary/10' } },
      { label: t('AFFAIRES.DEPENSE.KPI_COST'), value: loading ? '—' : this.displayedCost(lignes),
        options: { icon: 'payments', iconColor: 'text-secondary', iconBg: 'bg-secondary/10' } },
      { label: t('AFFAIRES.DEPENSE.KPI_COLLABORATORS'), value: loading ? '—' : collaboratorCount,
        options: { icon: 'groups', iconColor: 'text-tertiary', iconBg: 'bg-tertiary/10' } },
    ];
  });

  /** Coût total dans la devise d'affichage : chaque ligne convertie au taux du mois travaillé,
   *  comme le P&L, puis additionnée — plutôt que le total converti d'un seul taux. */
  private displayedCost(lignes: { costAmount: number; date: string; fxApproximate?: boolean }[]): string {
    const target = this.display.selectedCurrency();
    const sum = sumInCurrency(this.rates, target, lignes.map(l => ({
      amount: l.costAmount, currency: this.affaire.devise, at: l.date, approximate: l.fxApproximate,
    })));
    return this.currency.transform(sum.amount, target, undefined, sum.approximate);
  }

  /** ISO `YYYY-MM-DD`, local calendar date, no time component — same shape as
   * `DepenseLigne.date`, and the same conversion the WIP tab's own AV date-range picker
   * already uses (`affaire-wip-tab.component.ts`'s `toIso`). Lets `filteredLignes()` compare
   * with plain string ops — no `Date` parsing or timezone-conversion risk. */
  private toIso(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  protected readonly filterRange = computed<{ start: string; end: string } | null>(() => {
    const value = this.filterRangeDates();
    if (!Array.isArray(value) || value.length !== 2) return null;
    return { start: this.toIso(value[0]), end: this.toIso(value[1]) };
  });

  /** Derived from the actual fetched data, not a hardcoded range — a Mois/Année option is
   * never offered for a window with zero rows. */
  protected readonly availableYears = computed(() => {
    const years = new Set((this.preview()?.lignes ?? []).map(l => Number(l.date.slice(0, 4))));
    return [...years].sort((a, b) => b - a);
  });

  protected readonly availableMonths = computed(() => {
    const key = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}`;
    const seen = new Map<string, { year: number; month: number }>();
    for (const l of this.preview()?.lignes ?? []) {
      const year = Number(l.date.slice(0, 4));
      const month = Number(l.date.slice(5, 7));
      seen.set(key(year, month), { year, month });
    }
    return [...seen.values()].sort((a, b) => b.year - a.year || b.month - a.month);
  });

  /** `FilterOption[]`, not `SelectOption[]`: these feed the Mois/Année fields of the
   * `daf-filter` panel that now lives in `app-depense-summary-table`'s own toolbar
   * (passed down as `[monthOptions]`/`[yearOptions]`), not a `daf-select` here. */
  protected readonly monthFilterOptions = computed<FilterOption[]>(() => {
    this.translate.currentLang();
    return this.availableMonths().map(m => ({
      value: `${m.year}-${String(m.month).padStart(2, '0')}`,
      label: `${this.translate.instant('COST.RATE.MONTHS.M' + m.month)} ${m.year}`,
    }));
  });

  protected readonly yearFilterOptions = computed<FilterOption[]>(() =>
    this.availableYears().map(y => ({ value: String(y), label: String(y) })),
  );

  /** Single source of truth every consumer reads instead of `preview()?.lignes` directly —
   * `kpiTiles` below, and (from Task 6 onward) both child tables' `[lignes]` binding. ISO
   * string comparison is lexicographically correct for both the range and the `startsWith`
   * prefix checks — no `Date` parsing needed. */
  protected readonly filteredLignes = computed<DepenseLigne[]>(() => {
    const lignes = this.dateAndPaysLignes();
    const min = this.filterCostMin();
    const max = this.filterCostMax();
    if (min == null && max == null) return lignes;
    const totals = new Map<string, number>();
    for (const l of lignes) totals.set(l.userEmail, (totals.get(l.userEmail) ?? 0) + l.costAmount);
    return lignes.filter(l => {
      const total = totals.get(l.userEmail)!;
      return (min == null || total >= min) && (max == null || total <= max);
    });
  });

  /** Les filtres de lignes de dateAndPaysLignes() ci-dessous, sous la forme attendue par
   * l'export Excel généré côté serveur (AffaireExportController#exportDepense) : bornes de
   * dates ISO incluses (un mois / une année deviennent leur plage) et clés du filtre Pays. */
  protected readonly exportCriteria = computed<DepenseExportCriteria>(() => {
    const pays = this.filterPays();
    const pad = (n: number) => String(n).padStart(2, '0');
    switch (this.filterMode()) {
      case 'PERIOD': {
        const r = this.filterRange();
        return { dateFrom: r?.start ?? null, dateTo: r?.end ?? null, pays };
      }
      case 'MONTH': {
        const m = this.filterMonth();
        if (!m) return { dateFrom: null, dateTo: null, pays };
        const lastDay = new Date(m.year, m.month, 0).getDate();
        return { dateFrom: `${m.year}-${pad(m.month)}-01`, dateTo: `${m.year}-${pad(m.month)}-${pad(lastDay)}`, pays };
      }
      case 'YEAR': {
        const y = this.filterYear();
        return y == null ? { dateFrom: null, dateTo: null, pays } : { dateFrom: `${y}-01-01`, dateTo: `${y}-12-31`, pays };
      }
      default:
        return { dateFrom: null, dateTo: null, pays };
    }
  });

  private readonly dateAndPaysLignes = computed<DepenseLigne[]>(() => {
    const pays = this.filterPays();
    const all = (this.preview()?.lignes ?? []).filter(l =>
      pays.length === 0 || pays.includes(l.paysId == null ? NO_PAYS : String(l.paysId)));
    switch (this.filterMode()) {
      case 'PERIOD': {
        const r = this.filterRange();
        if (!r) return all;
        return all.filter(l => l.date >= r.start && l.date <= r.end);
      }
      case 'MONTH': {
        const m = this.filterMonth();
        if (!m) return all;
        const prefix = `${m.year}-${String(m.month).padStart(2, '0')}`;
        return all.filter(l => l.date.startsWith(prefix));
      }
      case 'YEAR': {
        const y = this.filterYear();
        if (y == null) return all;
        return all.filter(l => l.date.startsWith(String(y)));
      }
      default:
        return all;
    }
  });

  ngOnInit(): void {
    this.loading.set(true);
    this.svc.getDepense(this.affaire.id).subscribe(p => {
      this.preview.set(p);
      this.loading.set(false);
    });
  }

  onCollaboratorSelected(email: string): void {
    this.selectedEmail.set(email);
  }

  onBack(): void {
    this.selectedEmail.set(null);
  }

  setFilterMode(mode: 'ALL' | 'PERIOD' | 'MONTH' | 'YEAR'): void {
    this.filterMode.set(mode);
    this.filterRangeDates.set(null);
    this.filterMonth.set(null);
    this.filterYear.set(null);
    this.selectedEmail.set(null);
  }

  /** From `app-depense-summary-table`'s `(periodApply)` — its own `daf-filter` panel bubbles
   * the Période/Mois/Année part of its result up here so `filteredLignes()` (and the KPI
   * tiles that read it) stay in sync with whatever the table's panel applies. Checked in
   * this order because the three fields are mutually exclusive filters, not independent
   * ones; whichever is actually set wins. Nothing set across all three means 'ALL'.
   * Pays is applied independently, on top of whichever mode wins. */
  onFilterApply(result: FilterResult): void {
    const period = result['period'];
    const month  = result['month'];
    const year   = result['year'];
    // Pays : plus dans le panneau — ce sont les drapeaux de la barre (`filterPays`).
    // Already parsed to `number | null` by the summary table before bubbling up.
    const costMin = result['costMin'];
    const costMax = result['costMax'];
    this.filterCostMin.set(typeof costMin === 'number' ? costMin : null);
    this.filterCostMax.set(typeof costMax === 'number' ? costMax : null);

    if (Array.isArray(period) && period.length === 2) {
      this.setFilterMode('PERIOD');
      this.filterRangeDates.set(period as Date[]);
    } else if (typeof month === 'string' && month) {
      this.setFilterMode('MONTH');
      const [y, m] = month.split('-').map(Number);
      this.filterMonth.set({ year: y, month: m });
    } else if (typeof year === 'string' && year) {
      this.setFilterMode('YEAR');
      this.filterYear.set(Number(year));
    } else {
      this.setFilterMode('ALL');
    }
  }
}
