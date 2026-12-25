import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { arcLength, donutArc, fmtAmount } from './forecast-format';

export interface DonutPart {
  labelKey: string;
  value: number;
  /** Couleur CSS (variable `--fc-*` ou hex). */
  color: string;
}

const R = 46;

/**
 * Répartition Third Parties / Intercompany d'un flux (template Stitch, lignes 544-605) :
 * anneau SVG (r = 46, trait 16) + légende avec pourcentage et montant. Le centre affiche
 * la part la plus grande. Total nul → anneau gris et « — ».
 */
@Component({
  selector: 'app-fc-split-donut',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
  template: `
    <div class="bg-[var(--fc-surface-lowest)] rounded-xl p-5 border border-[var(--fc-outline-variant)]/30 shadow-sm h-full">
      <div class="flex items-center justify-between gap-2 mb-4">
        <h3 class="text-[16px] leading-6 font-semibold text-[var(--fc-on-surface)]">{{ titleKey() | translate }}</h3>
        <span class="text-[12px] leading-4 font-bold tabular-nums" [class]="totalCls()">{{ totalText() }}</span>
      </div>
      <div class="flex items-center gap-6">
        <svg class="w-28 h-28 shrink-0" viewBox="0 0 120 120" role="img" [attr.aria-label]="titleKey() | translate">
          <circle cx="60" cy="60" fill="none" [attr.r]="R" stroke="#e5eeff" stroke-width="16" />
          @for (s of segments(); track s.labelKey) {
            <circle cx="60" cy="60" fill="none" [attr.r]="R" stroke-width="16" transform="rotate(-90 60 60)"
                    [style.stroke]="s.color" [attr.stroke-dasharray]="s.dash" [attr.stroke-dashoffset]="s.offset">
              <title>{{ s.labelKey | translate }} : {{ s.pctText }}</title>
            </circle>
          }
          <text x="60" y="64" text-anchor="middle" fill="#0b1c30" font-weight="700" style="font-size:14px">{{ centerText() }}</text>
        </svg>
        <div class="space-y-3 w-full min-w-0">
          @for (s of segments(); track s.labelKey) {
            <div>
              <div class="flex justify-between gap-2 text-[12px] leading-4">
                <span class="flex items-center gap-1.5 font-medium text-[var(--fc-on-surface)] min-w-0">
                  <span class="w-2.5 h-2.5 rounded-full shrink-0" [style.background]="s.color"></span>
                  <span class="truncate">{{ s.labelKey | translate }}</span>
                </span>
                <span class="font-bold tabular-nums">{{ s.pctText }}</span>
              </div>
              <div class="text-[12px] leading-4 text-[var(--fc-on-surface-variant)] tabular-nums">{{ s.amountText }}</div>
            </div>
          }
        </div>
      </div>
    </div>
  `,
})
export class FcSplitDonutComponent {
  readonly titleKey = input.required<string>();
  readonly parts    = input<DonutPart[]>([]);
  readonly currency = input<string>('');
  readonly locale   = input<string>('fr-FR');
  readonly approx   = input(false);
  /** Classe de couleur du total en tête de carte. */
  readonly totalCls = input('text-[var(--fc-secondary)]');

  protected readonly R = R;

  readonly total = computed(() => this.parts().reduce((a, p) => a + Math.max(0, p.value), 0));

  readonly totalText = computed(() =>
    fmtAmount(this.total(), this.currency(), { locale: this.locale(), approx: this.approx() }));

  readonly segments = computed(() => {
    const total = this.total();
    let offset = 0;
    return this.parts().map(p => {
      const pct = total > 0 ? (Math.max(0, p.value) / total) * 100 : 0;
      const seg = {
        labelKey: p.labelKey, color: p.color,
        dash: donutArc(pct, R), offset: -offset,
        pctText: total > 0 ? `${pct.toFixed(1)}%` : '—',
        amountText: fmtAmount(p.value, this.currency(), { locale: this.locale(), approx: this.approx() }),
      };
      offset += arcLength(pct, R);
      return seg;
    });
  });

  readonly centerText = computed(() => {
    const total = this.total();
    if (total <= 0) return '—';
    const max = Math.max(...this.parts().map(p => Math.max(0, p.value)));
    return `${((max / total) * 100).toFixed(1)}%`;
  });
}
