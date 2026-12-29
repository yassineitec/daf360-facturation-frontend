import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SectionCardComponent, SkeletonComponent } from '@khalilrebhiitec/daf360';
import { AgingDistribution } from '../payment.model';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { receivableStatusCounts, toAgingSegments } from './aging-distribution.logic';
import { RECEIVABLE_BADGE, receivableLabelKey } from '../recouvrement-approvals/recouvrement-case.logic';
import type { ReceivableStatus } from '../recouvrement-approvals/recouvrement-case.model';

/** Pastilles de statut — mêmes classes que la boîte d'approbation (variantes de la lib). */
const CHIP_CLASS: Record<string, string> = {
  teal:      'bg-teal/10 text-teal',
  success:   'bg-success/10 text-success',
  warning:   'bg-warning/10 text-warning',
  danger:    'bg-danger/10 text-danger',
  secondary: 'bg-secondary/10 text-secondary',
  neutral:   'bg-surface-container text-on-surface-variant',
};

/**
 * Ancienneté des créances par tranche de l'entité (F.06 WP1F.5), sous les tuiles du recouvrement.
 *
 * Une barre empilée (part du montant de chaque tranche, échelle à une teinte de la non échue à la
 * plus ancienne) et une carte par tranche, qui sert de légende et de vue chiffrée ; puis les
 * statuts de créance (ouverte, partiellement payée, en litige, contentieux, passée en perte).
 * Montants dans la devise d'affichage, convertis par le serveur (« ≈ » si un taux est approché).
 * Sans état : la distribution arrive en entrée.
 */
@Component({
  selector: 'app-aging-distribution-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, DisplayCurrencyPipe, SkeletonComponent, SectionCardComponent],
  providers: [DisplayCurrencyPipe],
  host: { class: 'block' },
  template: `
    <daf-section-card>
    <section class="flex flex-col gap-4 p-4 sm:p-5"
             [attr.aria-label]="'PAYMENTS.DASHBOARD.AGING.TITLE' | translate">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <h2 class="text-title-sm font-semibold text-on-surface">{{ 'PAYMENTS.DASHBOARD.AGING.TITLE' | translate }}</h2>
        @if (data(); as d) {
          <span class="text-body-sm text-on-surface-variant">
            {{ 'PAYMENTS.DASHBOARD.AGING.TOTAL' | translate:{
                 amount: (d.totalAmount | displayCurrency : d.devise : undefined : d.fxApproximate),
                 n: d.totalCount } }}
          </span>
        }
      </div>
      <!-- Ce que compte la distribution : la table des créances (net à payer), pas la lecture de la tuile (TTC). -->
      <p class="-mt-2 flex items-start gap-1 text-[12px] text-on-surface-variant">
        <span class="material-symbols-outlined text-[14px] leading-[18px]" aria-hidden="true">info</span>
        <span>{{ 'PAYMENTS.DASHBOARD.AGING.HINT' | translate }}</span>
      </p>

      @if (loading() && !data()) {
        <daf-skeleton variant="block" radius="xl" width="100%" height="96px" />
      } @else if (!data()) {
        <p class="text-body-sm text-on-surface-variant">{{ 'PAYMENTS.DASHBOARD.AGING.UNAVAILABLE' | translate }}</p>
      } @else {
        <!-- Barre empilée : 2px d'écart entre segments, survol = tranche, montant, nombre, part. -->
        @if (hasAmount()) {
          <div class="flex h-3 w-full gap-[2px] overflow-hidden rounded-full" role="img"
               [attr.aria-label]="barLabel()">
            @for (s of segments(); track s.code) {
              @if (s.pct > 0) {
                <div class="h-full first:rounded-l-full last:rounded-r-full" [class]="s.tone"
                     [style.flex-grow]="s.pct" [style.min-width.px]="4"
                     [attr.title]="s.label + ' · ' + (s.amount | displayCurrency : data()!.devise : undefined : data()!.fxApproximate)
                                   + ' · ' + s.count + ' · ' + s.pct + ' %'"></div>
              }
            }
          </div>
        }

        <!-- Une carte par tranche : légende et chiffres (vue tabulaire de la barre). -->
        <div class="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-7">
          @for (s of segments(); track s.code) {
            <div class="flex flex-col gap-1 rounded-xl bg-surface-container px-3 py-2">
              <span class="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
                <span class="inline-block h-2.5 w-2.5 shrink-0 rounded-full" [class]="s.tone"></span>
                {{ s.label }}
              </span>
              <span class="text-body-md font-extrabold text-on-surface">
                {{ s.amount | displayCurrency : data()!.devise : undefined : data()!.fxApproximate }}
              </span>
              <span class="text-[11px] text-on-surface-variant">
                {{ 'PAYMENTS.DASHBOARD.KPI.INVOICE_COUNT' | translate:{ n: s.count } }} · {{ s.pct }} %
              </span>
            </div>
          }
        </div>

        @if (statuses().length) {
          <div class="flex flex-wrap items-center gap-2 border-t border-outline-variant/30 pt-3">
            <span class="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
              {{ 'PAYMENTS.DASHBOARD.AGING.STATUSES' | translate }}
            </span>
            @for (st of statuses(); track st.status) {
              <span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold" [class]="st.chip">
                <span class="material-symbols-outlined text-[13px]">{{ st.icon }}</span>
                {{ st.labelKey | translate }} · {{ st.count }}
              </span>
            }
          </div>
        }
      }
    </section>
    </daf-section-card>
  `,
})
export class AgingDistributionSectionComponent {
  private readonly translate = inject(TranslateService);
  private readonly money     = inject(DisplayCurrencyPipe);

  readonly data    = input<AgingDistribution | null>(null);
  readonly loading = input(false);

  readonly segments = computed(() => toAgingSegments(this.data(), this.translate.currentLang()));
  readonly hasAmount = computed(() => this.segments().some(s => s.pct > 0));

  readonly statuses = computed(() => receivableStatusCounts(this.data()).map(s => {
    const badge = RECEIVABLE_BADGE[s.status as ReceivableStatus];
    return {
      ...s,
      labelKey: receivableLabelKey(s.status),
      chip: CHIP_CLASS[badge?.variant ?? 'neutral'] ?? CHIP_CLASS['neutral'],
      icon: badge?.icon ?? 'label',
    };
  }));

  /** Texte de la barre pour les lecteurs d'écran : chaque tranche et sa part. */
  readonly barLabel = computed(() => {
    const d = this.data();
    if (!d) return '';
    return this.segments()
      .map(s => `${s.label} ${this.money.transform(s.amount, d.devise, undefined, d.fxApproximate)} (${s.pct} %)`)
      .join(', ');
  });
}
