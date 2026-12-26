import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SectionCardComponent } from '@khalilrebhiitec/daf360';
import type { ForecastKpis } from './forecast.model';
import { fmtAmount } from './forecast-format';

/** Couleurs du prévisionnel (mêmes que les courbes). */
const COLOR = {
  opening: '#8492A6', in: '#20A887', out: '#E76F73', net: '#F0A629', closing: '#315B70', negative: '#C23B3B',
};

interface BridgeRow {
  key: string;
  label: string;
  value: string;
  /** Largeur de la barre, en % du plus grand montant (valeur absolue). */
  pct: number;
  color: string;
  negative: boolean;
}

/**
 * Pont de liquidité en barres horizontales (même présentation que « Effectif par pays ») :
 * Ouverture, Cash-In, Cash-Out, Flux net, Clôture — libellé, barre sur une piste claire,
 * montant de la période. Les barres sont à l'échelle du plus grand des cinq montants ; un
 * flux net ou une clôture négatifs passent en rouge.
 */
@Component({
  selector: 'app-fc-liquidity-bridge',
  standalone: true,
  imports: [TranslatePipe, SectionCardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
  template: `
    <daf-section-card class="block h-full" [title]="'TREASURY_FC.CHART.BRIDGE_TITLE' | translate">
      <div class="fc-bridge" role="list" [attr.aria-label]="'TREASURY_FC.CHART.BRIDGE_TITLE' | translate">
        @for (r of rows(); track r.key) {
          <div class="fc-bridge-row" role="listitem">
            <span class="fc-bridge-label">{{ r.label }}</span>
            <span class="fc-bridge-track" aria-hidden="true">
              <span class="fc-bridge-fill" [style.width.%]="r.pct" [style.background]="r.color"></span>
            </span>
            <span class="fc-bridge-value" [class.fc-bridge-value--neg]="r.negative">{{ r.value }}</span>
          </div>
        }
      </div>
    </daf-section-card>
  `,
  styles: [`
    .fc-bridge { display: flex; flex-direction: column; gap: 14px; padding: 4px 24px 24px; }
    .fc-bridge-row { display: grid; grid-template-columns: 92px minmax(0, 1fr) auto; align-items: center; gap: 14px; }
    .fc-bridge-label {
      font-size: 11px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase;
      color: var(--color-on-surface-variant, #44474c); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .fc-bridge-track {
      position: relative; height: 8px; border-radius: 999px; overflow: hidden;
      background: color-mix(in srgb, #315B70 10%, #fff);
    }
    .fc-bridge-fill { position: absolute; inset: 0 auto 0 0; border-radius: 999px; transition: width .4s ease; }
    @media (prefers-reduced-motion: reduce) { .fc-bridge-fill { transition: none; } }
    .fc-bridge-value {
      min-width: 6.5rem; text-align: right; font-size: 13px; font-weight: 600;
      font-variant-numeric: tabular-nums; color: var(--color-on-surface, #191c1e); white-space: nowrap;
    }
    .fc-bridge-value--neg { color: #C23B3B; }
  `],
})
export class FcLiquidityBridgeComponent {
  private readonly translate = inject(TranslateService);

  readonly kpis     = input<ForecastKpis | null>(null);
  readonly currency = input<string>('');
  readonly locale   = input<string>('fr-FR');
  readonly approx   = input(false);

  readonly rows = computed<BridgeRow[]>(() => {
    this.translate.currentLang();
    const k = this.kpis();
    const opening = k?.openingLiquidity ?? 0;
    const cin = k?.totalCashIn ?? 0;
    const cout = Math.abs(k?.totalCashOut ?? 0);
    const net = k?.totalCashFlow ?? 0;
    const closing = k?.closingLiquidity ?? opening + net;
    const max = Math.max(1, ...[opening, cin, cout, net, closing].map(Math.abs));
    const fmt = (v: number, sign = false) =>
      fmtAmount(v, this.currency(), { locale: this.locale(), whole: true, sign, approx: this.approx() });
    const row = (key: string, labelKey: string, v: number, color: string, signed = false): BridgeRow => ({
      key, label: this.translate.instant(labelKey), value: fmt(v, signed),
      pct: Math.round((Math.abs(v) / max) * 1000) / 10,
      color: (signed || key === 'closing') && v < 0 ? COLOR.negative : color,
      negative: v < 0,
    });
    return [
      row('opening', 'TREASURY_FC.CHART.OPENING_SHORT', opening, COLOR.opening),
      row('in', 'TREASURY_FC.CHART.CASH_IN', cin, COLOR.in),
      row('out', 'TREASURY_FC.CHART.CASH_OUT', cout, COLOR.out),
      row('net', 'TREASURY_FC.CHART.NET_SHORT', net, COLOR.net, true),
      row('closing', 'TREASURY_FC.CHART.CLOSING_SHORT', closing, COLOR.closing),
    ];
  });
}
