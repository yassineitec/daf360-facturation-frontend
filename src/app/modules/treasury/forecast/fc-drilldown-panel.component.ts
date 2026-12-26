import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { DafModalComponent } from '../../../shared/daf-modal.component';
import { TreasuryForecastService } from './forecast.service';
import type { DrilldownItem } from './forecast.model';
import { fmtAmount, monthLabelTitle } from './forecast-format';

/** Cellule cliquée dans le tableau mensuel. */
export interface DrillRequest {
  lineCode: string;
  label: string;
  monthKey: string;
  year: number;
  month: number;
  /** Valeur affichée dans la cellule (auto + ajustement). */
  cellValue: number;
}

const KNOWN_SOURCES = ['PAYMENT', 'INVOICE', 'WIP', 'COST', 'COST_PAYMENT', 'PAYSLIP'];

const SOURCE_CLS: Record<string, string> = {
  PAYMENT:      'bg-[var(--fc-secondary-container)]/60 text-[var(--fc-on-secondary-container)]',
  INVOICE:      'bg-[var(--fc-surface-container)] text-[var(--fc-inverse-surface)]',
  WIP:          'bg-[var(--fc-primary-container)]/50 text-[var(--fc-on-primary-container)]',
  COST:         'bg-[var(--fc-warning-soft)] text-warning',
  COST_PAYMENT: 'bg-[var(--fc-warning-soft)] text-warning',
  PAYSLIP:      'bg-[var(--fc-surface-container-high)] text-[var(--fc-inverse-surface)]',
};

/**
 * Détail d'une cellule auto du tableau mensuel : les éléments CORE360 qui la composent
 * (`GET /api/fact/treasury/forecast/drilldown`), dans la daf modal de la lib.
 *
 * La modale est rendue sous `<body>` : les jetons `--fc-*` de la page n'y arrivent pas par
 * la cascade, ils sont redéclarés sur `.fc-dd` (styles du composant, qui s'appliquent au
 * contenu projeté puisqu'il appartient à ce gabarit).
 */
@Component({
  selector: 'app-fc-drilldown-panel',
  standalone: true,
  imports: [TranslatePipe, DafModalComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (request(); as r) {
      <app-daf-modal [title]="r.label + ' — ' + monthTitle()" icon="manage_search" [visible]="true"
                     [subtitle]="'TREASURY_FC.DRILL.SUBTITLE' | translate: { n: items().length }"
                     width="min(1000px, 92vw)" height="" (closed)="closed.emit()">
        <div class="fc-dd flex flex-col gap-3 text-[13px] leading-5 text-[var(--fc-on-surface)]">
          @if (loading()) {
            <div class="flex items-center gap-2 py-10 justify-center text-[var(--fc-on-surface-variant)]">
              <span class="material-symbols-outlined animate-spin text-[20px] text-[var(--fc-primary)]">progress_activity</span>
              {{ 'TREASURY_FC.LOADING' | translate }}
            </div>
          } @else if (error()) {
            <div class="rounded-lg px-3 py-2 bg-[var(--fc-error-container)]/60 text-[var(--fc-error)]">{{ error() }}</div>
          } @else if (!items().length) {
            <div class="py-10 text-center text-[var(--fc-on-surface-variant)]">{{ 'TREASURY_FC.DRILL.EMPTY' | translate }}</div>
          } @else {
            <div class="overflow-x-auto rounded-lg border border-[var(--fc-outline-variant)]/40">
              <table class="w-full min-w-[720px] text-left border-collapse tabular-nums">
                <thead>
                  <tr class="bg-[var(--fc-surface-low)] text-[11px] leading-[14px] uppercase tracking-[0.05em] font-bold text-[var(--fc-on-surface-variant)]">
                    <th class="py-2.5 px-3">{{ 'TREASURY_FC.DRILL.SOURCE_COL' | translate }}</th>
                    <th class="py-2.5 px-3">{{ 'TREASURY_FC.DRILL.REFERENCE' | translate }}</th>
                    <th class="py-2.5 px-3">{{ 'TREASURY_FC.DRILL.LABEL' | translate }}</th>
                    <th class="py-2.5 px-3">{{ 'TREASURY_FC.DRILL.TIERS' | translate }}</th>
                    <th class="py-2.5 px-3">{{ 'TREASURY_FC.DRILL.DATE' | translate }}</th>
                    <th class="py-2.5 px-3 text-right">{{ 'TREASURY_FC.DRILL.AMOUNT' | translate }}</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-[var(--fc-outline-variant)]/20">
                  @for (it of rows(); track $index) {
                    <tr class="hover:bg-[var(--fc-surface-low)]/50">
                      <td class="py-2 px-3">
                        <span class="inline-flex px-2 py-0.5 rounded-full text-[11px] leading-[14px] font-bold whitespace-nowrap"
                              [class]="it.sourceCls">{{ it.sourceKey ? (it.sourceKey | translate) : it.source }}</span>
                      </td>
                      <td class="py-2 px-3 font-semibold whitespace-nowrap">{{ it.reference || '—' }}</td>
                      <td class="py-2 px-3">{{ it.label || '—' }}</td>
                      <td class="py-2 px-3">{{ it.tiers || '—' }}</td>
                      <td class="py-2 px-3 whitespace-nowrap">{{ it.dateText }}</td>
                      <td class="py-2 px-3 text-right font-semibold whitespace-nowrap"
                          [style.color]="(it.amount ?? 0) < 0 ? 'var(--fc-error)' : null">{{ it.amountText }}</td>
                    </tr>
                  }
                </tbody>
                <tfoot>
                  <tr class="bg-[var(--fc-surface-container)]/60 font-bold">
                    <td class="py-2.5 px-3" colspan="5">{{ 'TREASURY_FC.DRILL.TOTAL' | translate }}</td>
                    <td class="py-2.5 px-3 text-right whitespace-nowrap">{{ totalText() }}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            @if (adjustmentText(); as adj) {
              <p class="text-[12px] leading-4 text-[var(--fc-on-surface-variant)] flex items-center gap-1.5">
                <span class="material-symbols-outlined text-[16px]">edit_note</span>
                {{ 'TREASURY_FC.DRILL.ADJUSTMENT' | translate: { amount: adj } }}
              </p>
            }
          }
        </div>
      </app-daf-modal>
    }
  `,
  styles: [`
    .fc-dd {
      --fc-primary: var(--color-primary);
      --fc-primary-container: var(--color-primary-container);
      --fc-on-primary-container: var(--color-on-primary-container);
      --fc-secondary-container: var(--color-teal-light);
      --fc-on-secondary-container: var(--color-teal);
      --fc-on-surface: var(--color-on-surface);
      --fc-on-surface-variant: var(--color-on-surface-variant);
      --fc-outline-variant: var(--color-outline-variant);
      --fc-surface-low: var(--color-surface-container-low);
      --fc-surface-container: var(--color-surface-container);
      --fc-surface-container-high: var(--color-surface-container-high);
      --fc-inverse-surface: var(--color-on-surface);
      --fc-error: var(--color-danger);
      --fc-error-container: var(--color-error-container);
      --fc-warning-soft: color-mix(in srgb, var(--color-warning) 10%, transparent);
    }
  `],
})
export class FcDrilldownPanelComponent {
  private readonly svc = inject(TreasuryForecastService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  readonly request  = input<DrillRequest | null>(null);
  readonly currency = input<string>('');
  readonly paysId   = input<number | null>(null);
  readonly locale   = input<string>('fr-FR');
  readonly closed   = output<void>();

  readonly items   = signal<DrilldownItem[]>([]);
  readonly loading = signal(false);
  readonly error   = signal<string | null>(null);
  private seq = 0;

  readonly monthTitle = computed(() => monthLabelTitle(this.request()?.monthKey, this.locale()));

  readonly rows = computed(() => {
    const cur = this.currency(), loc = this.locale();
    return this.items().map(it => {
      const src = (it.source ?? '').toUpperCase();
      return {
        ...it,
        sourceKey: KNOWN_SOURCES.includes(src) ? `TREASURY_FC.DRILL.SOURCE.${src}` : null,
        sourceCls: SOURCE_CLS[src] ?? 'bg-[var(--fc-surface-container)] text-[var(--fc-on-surface-variant)]',
        dateText: fmtDate(it.date, loc),
        amountText: fmtAmount(it.amount, cur, { locale: loc }),
      };
    });
  });

  private readonly total = computed(() => this.items().reduce((a, it) => a + (it.amount ?? 0), 0));
  readonly totalText = computed(() => fmtAmount(this.total(), this.currency(), { locale: this.locale() }));

  /** Écart cellule − éléments sources = ajustement manuel saisi sur la ligne. */
  readonly adjustmentText = computed(() => {
    const r = this.request();
    if (!r || this.loading()) return null;
    const diff = r.cellValue - this.total();
    return Math.abs(diff) >= 0.5 ? fmtAmount(diff, this.currency(), { sign: true, locale: this.locale() }) : null;
  });

  private readonly load = effect(() => {
    const r = this.request();
    const cur = this.currency();
    const pays = this.paysId();
    untracked(() => {
      const seq = ++this.seq;
      this.items.set([]);
      this.error.set(null);
      if (!r) { this.loading.set(false); return; }
      this.loading.set(true);
      this.svc.drilldown(r.lineCode, r.year, r.month, cur, pays)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: list => {
            if (seq !== this.seq) return;
            this.items.set(list ?? []);
            this.loading.set(false);
          },
          error: err => {
            if (seq !== this.seq) return;
            this.error.set(err?.error?.message ?? this.translate.instant('TREASURY_FC.DRILL.ERROR'));
            this.loading.set(false);
          },
        });
    });
  });
}

function fmtDate(iso: string | null, locale: string): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' });
}
