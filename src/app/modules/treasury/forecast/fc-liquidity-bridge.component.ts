import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import type { ForecastKpis } from './forecast.model';
import { fmtAmount, fmtCompact } from './forecast-format';

// viewBox 0 0 320 130 du template : barres de 46 de large, base à 110, haut à 14.
const BASE = 110, TOP = 14, W = 46;
const XS = [20, 95, 170, 245];

interface Bar {
  key: string;
  labelKey: string;
  x: number; y: number; h: number;
  fill: string;
  /** Couleur du libellé de valeur. */
  ink: string;
  value: string;
  labelY: number;
  title: string;
}

/**
 * Pont de liquidité (template Stitch, lignes 606-632) : Opening → Operative (±) →
 * Non-Op (±) → Closing en barres flottantes. Échelle commune bornée par 0 et tous les
 * paliers ; valeurs en `fmtCompact`. Badge d'en-tête = Total Cash Flow.
 */
@Component({
  selector: 'app-fc-liquidity-bridge',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
  template: `
    <div class="bg-[var(--fc-surface-lowest)] rounded-xl p-5 border border-[var(--fc-outline-variant)]/30 shadow-sm h-full">
      <div class="flex items-center justify-between gap-2 mb-3">
        <h3 class="text-[16px] leading-6 font-semibold text-[var(--fc-on-surface)]">{{ 'TREASURY_FC.CHART.BRIDGE_TITLE' | translate }}</h3>
        <span class="text-[12px] leading-4 font-bold tabular-nums"
              [class]="totalNeg() ? 'text-[var(--fc-error)]' : 'text-[var(--fc-primary)]'">{{ totalText() }}</span>
      </div>
      <svg class="w-full h-32" viewBox="0 0 320 130" role="img" [attr.aria-label]="'TREASURY_FC.CHART.BRIDGE_TITLE' | translate">
        <line x1="12" x2="308" [attr.y1]="zeroY()" [attr.y2]="zeroY()" stroke="#e5eeff" stroke-width="1" />
        @for (b of bars(); track b.key) {
          <rect [attr.x]="b.x" [attr.y]="b.y" [attr.width]="W" [attr.height]="b.h" rx="4" [style.fill]="b.fill">
            <title>{{ b.labelKey | translate }} : {{ b.title }}</title>
          </rect>
          <text [attr.x]="b.x + W / 2" [attr.y]="b.labelY" text-anchor="middle" font-weight="700"
                style="font-size:10px" [style.fill]="b.ink">{{ b.value }}</text>
          <text [attr.x]="b.x + W / 2" y="124" text-anchor="middle" fill="#64748B" style="font-size:9px">{{ b.labelKey | translate }}</text>
        }
      </svg>
    </div>
  `,
})
export class FcLiquidityBridgeComponent {
  readonly kpis     = input<ForecastKpis | null>(null);
  readonly currency = input<string>('');
  readonly locale   = input<string>('fr-FR');
  readonly approx   = input(false);

  protected readonly W = W;

  private readonly steps = computed(() => {
    const k = this.kpis();
    const opening = k?.openingLiquidity ?? 0;
    const operative = k?.operativeCashFlow ?? 0;
    const nonOp = k?.nonOperativeCashFlow ?? 0;
    const closing = k?.closingLiquidity ?? opening + operative + nonOp;
    return { opening, operative, nonOp, closing };
  });

  private readonly scale = computed(() => {
    const { opening, operative, closing } = this.steps();
    const levels = [0, opening, opening + operative, closing];
    const lo = Math.min(...levels), hi = Math.max(...levels);
    const span = hi - lo || 1;
    return (v: number) => BASE - ((v - lo) / span) * (BASE - TOP);
  });

  readonly zeroY = computed(() => this.scale()(0));

  readonly totalNeg = computed(() => (this.kpis()?.totalCashFlow ?? 0) < 0);
  readonly totalText = computed(() =>
    fmtAmount(this.kpis()?.totalCashFlow ?? null, this.currency(), { sign: true, locale: this.locale(), approx: this.approx() }));

  readonly bars = computed<Bar[]>(() => {
    const { opening, operative, nonOp, closing } = this.steps();
    const y = this.scale();
    const cur = this.currency(), loc = this.locale();
    const bar = (i: number, key: string, labelKey: string, from: number, to: number, fill: string, ink: string,
                 delta: number, signed: boolean): Bar => {
      const y1 = y(from), y2 = y(to);
      const top = Math.min(y1, y2), h = Math.max(2, Math.abs(y1 - y2));
      // Valeur au-dessus de la barre ; sous la barre si elle descend (flux négatif).
      const below = signed && delta < 0;
      const compact = fmtCompact(delta);
      return {
        key, labelKey, x: XS[i], y: top, h, fill, ink,
        value: signed && delta > 0 ? `+${compact}` : compact,
        labelY: below ? Math.min(top + h + 11, 116) : Math.max(top - 5, 9),
        title: fmtAmount(delta, cur, { sign: signed, locale: loc }),
      };
    };
    return [
      bar(0, 'opening', 'TREASURY_FC.CHART.BRIDGE_OPENING', 0, opening,
          'var(--fc-inverse-surface)', 'var(--fc-on-surface)', opening, false),
      bar(1, 'operative', 'TREASURY_FC.CHART.BRIDGE_OPERATIVE', opening, opening + operative,
          operative < 0 ? 'var(--fc-error)' : 'var(--fc-primary)', operative < 0 ? 'var(--fc-error)' : 'var(--fc-primary)',
          operative, true),
      bar(2, 'nonop', 'TREASURY_FC.CHART.BRIDGE_NONOP', opening + operative, closing,
          nonOp < 0 ? 'var(--fc-error)' : 'var(--fc-primary)', nonOp < 0 ? 'var(--fc-error)' : 'var(--fc-primary)',
          nonOp, true),
      bar(3, 'closing', 'TREASURY_FC.CHART.BRIDGE_CLOSING', 0, closing,
          closing < 0 ? 'var(--fc-error)' : 'var(--fc-primary-container)',
          closing < 0 ? 'var(--fc-error)' : 'var(--fc-on-primary-container)', closing, false),
    ];
  });
}
