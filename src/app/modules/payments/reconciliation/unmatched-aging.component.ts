import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import type { UnmatchedSummaryDto } from '../payment.model';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { formatDate } from '../payments-display';
import { formatNativeAmount } from '../recouvrement-format';
import { unmatchedAgingView } from './unmatched-aging.logic';

/**
 * Carte « Virements non rapprochés » (F.06 phase 3, WP3.5 — exigence v2.1, lot P3-F1b) : total converti,
 * nombre de lignes, âge de la plus ancienne, puis une barre par tranche 0-7 / 8-30 / 31-60 / 61-90 / 90+
 * jours (part des lignes), avec le nombre, le total converti et, quand c'est utile, les montants par
 * devise d'origine (sans conversion). Serveur plus ancien : les 4 tranches historiques.
 */
@Component({
  selector: 'app-unmatched-aging',
  imports: [TranslatePipe, DisplayCurrencyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
@if (view(); as v) {
  <div class="aging">
    <div class="aging-total">{{ v.totalAmount | displayCurrency : v.devise : undefined : v.fxApproximate }}</div>
    <p class="aging-meta">
      {{ 'PAYMENTS.RECON.AGING.LINES' | translate: { count: v.totalCount } }}
      @if (v.oldestDays != null) {
        <span class="aging-oldest">· {{ 'PAYMENTS.RECON.AGING.OLDEST' | translate: { days: v.oldestDays } }}</span>
      }
    </p>

    <div class="aging-head" aria-hidden="true">
      <span>{{ 'PAYMENTS.RECON.AGING.COL_AGE' | translate }}</span>
      <span></span>
      <span class="num">{{ 'PAYMENTS.RECON.AGING.COL_LINES' | translate }}</span>
      <span class="num">{{ 'PAYMENTS.RECON.AGING.COL_AMOUNT' | translate }}</span>
    </div>
    <ul class="aging-rows">
      @for (r of v.rows; track r.code) {
        <li [class]="'aging-row tone-' + r.tone">
          <span class="aging-label">{{ r.labelKey | translate: r.labelParams }}</span>
          <span class="aging-track" [title]="'PAYMENTS.RECON.AGING.BAR_TITLE' | translate: { count: r.count, pct: pct(r.sharePct) }">
            <span class="aging-fill" [style.width.%]="r.barPct"></span>
          </span>
          <span class="aging-count num">{{ r.count }}</span>
          <span class="aging-amount num">{{ r.amount | displayCurrency : v.devise : undefined : v.fxApproximate }}</span>
          @if (r.showCurrencies) {
            <span class="aging-currencies">
              @for (c of r.currencies; track c.currency) {
                <span class="cur-chip" [title]="'PAYMENTS.RECON.AGING.CURRENCY_TITLE' | translate: { count: c.count, currency: c.currency }">
                  {{ native(c.amount, c.currency) }}
                </span>
              }
            </span>
          }
        </li>
      }
    </ul>

    <p class="aging-hint">
      {{ 'PAYMENTS.RECON.AGING.HINT' | translate }}
      @if (v.asOf) {
        {{ 'PAYMENTS.RECON.AGING.AS_OF' | translate: { date: day(v.asOf) } }}
      }
    </p>
  </div>
}
  `,
  styles: [`
    .aging { display: flex; flex-direction: column; gap: 0.5rem; }
    .aging-total { font-size: 1.5rem; font-weight: 700; color: #0f172a; line-height: 1.2; }
    .aging-meta { margin: 0 0 0.25rem; font-size: 0.8rem; color: #475569; }
    .aging-oldest { font-weight: 600; color: #9a3412; }
    .aging-head, .aging-row {
      display: grid; grid-template-columns: 4.75rem minmax(3rem, 1fr) 2rem auto; align-items: center; gap: 0 0.5rem;
    }
    .aging-head {
      font-size: 0.65rem; font-weight: 600; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.04em;
    }
    .aging-rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.375rem; }
    .aging-row { row-gap: 0.2rem; }
    .aging-label { font-size: 0.75rem; font-weight: 600; color: #475569; white-space: nowrap; }
    .aging-track { height: 0.5rem; border-radius: 999px; background: #f1f5f9; overflow: hidden; cursor: help; }
    .aging-fill { display: block; height: 100%; border-radius: 999px; background: #94a3b8; }
    .aging-count { font-size: 0.875rem; font-weight: 700; color: #0f172a; }
    .aging-amount { font-size: 0.75rem; font-weight: 500; color: #475569; white-space: nowrap; }
    .num { text-align: right; }
    .aging-currencies { grid-column: 2 / -1; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 0.25rem; }
    .cur-chip {
      padding: 0 0.375rem; border-radius: 4px; background: #f8fafc; border: 1px solid #e2e8f0;
      font-size: 0.68rem; color: #475569; white-space: nowrap; cursor: help;
    }
    .tone-fresh    .aging-fill { background: #94a3b8; }
    .tone-recent   .aging-fill { background: #60a5fa; }
    .tone-watch    .aging-fill { background: #f59e0b; }
    .tone-late     .aging-fill { background: #f97316; }
    .tone-critical .aging-fill { background: #ef4444; }
    .tone-critical .aging-label { color: #b91c1c; }
    .tone-neutral  .aging-fill { background: #cbd5e1; }
    .aging-hint { margin: 0.25rem 0 0; font-size: 0.7rem; color: #94a3b8; line-height: 1.4; }
  `],
})
export class UnmatchedAgingComponent {
  private readonly translate = inject(TranslateService);

  /** `GET /bank-reconciliation/unmatched` (montants convertis par le serveur dans la devise d'affichage). */
  readonly summary = input<UnmatchedSummaryDto | null>(null);

  readonly view = computed(() => unmatchedAgingView(this.summary()));

  pct(share: number): string {
    const locale = (this.translate.currentLang() ?? '').startsWith('en') ? 'en-GB' : 'fr-FR';
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(share);
  }

  native(amount: number, currency: string): string {
    return formatNativeAmount(amount, currency, this.translate.currentLang());
  }

  day(iso: string | null): string {
    return formatDate(iso, (this.translate.currentLang() ?? '').startsWith('en') ? 'en' : 'fr');
  }
}
