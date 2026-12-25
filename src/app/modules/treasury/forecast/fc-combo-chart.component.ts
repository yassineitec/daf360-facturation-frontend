import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import type { ForecastMonth, ForecastTotals } from './forecast.model';
import { currencySymbol, fmtAmount, fmtCompact, monthLabel, monthLabelTitle, niceScale } from './forecast-format';

/** `all` : Cash-In / Cash-Out + Closing Liquidity · `in` / `out` : Third Parties / Intercompany + total. */
export type ComboMode = 'all' | 'in' | 'out';

interface Series { labelKey: string; color: string; values: number[]; }

// Zone de tracé dans le viewBox 0 0 900 260 du template.
const X0 = 60, X1 = 870, YT = 30, YB = 220;

const n0 = (v: number | null | undefined) => v ?? 0;

/**
 * Graphique combiné du prévisionnel (template Stitch, lignes 466-541) : barres groupées par
 * mois et courbe, en SVG inline (viewBox 0 0 900 260). L'axe Y est arrondi par `niceScale`
 * et descend sous 0 si la courbe devient négative. Un `<title>` par barre / point donne la
 * valeur exacte au survol.
 */
@Component({
  selector: 'app-fc-combo-chart',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
  template: `
    <div class="bg-[var(--fc-surface-lowest)] rounded-xl p-5 border border-[var(--fc-outline-variant)]/30 shadow-sm h-full">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div class="min-w-0">
          <h2 class="text-[16px] leading-6 font-semibold text-[var(--fc-on-surface)]">{{ titleKey() | translate }}</h2>
          <p class="text-[12px] leading-4 text-[var(--fc-on-surface-variant)]">
            {{ subtitleKey() | translate: { from: range().from, to: range().to } }}
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-4 text-[12px] leading-4 text-[var(--fc-on-surface)]">
          @for (b of bars(); track b.labelKey) {
            <span class="flex items-center gap-1.5">
              <span class="w-3 h-3 rounded-sm inline-block" [style.background]="b.color"></span>{{ b.labelKey | translate }}
            </span>
          }
          <span class="flex items-center gap-1.5">
            <span class="w-3 h-0.5 inline-block" [style.background]="line().color"></span>{{ line().labelKey | translate }}
          </span>
        </div>
      </div>

      @if (!months().length) {
        <div class="h-64 flex items-center justify-center text-[13px] text-[var(--fc-on-surface-variant)]">—</div>
      } @else {
        <div class="w-full overflow-x-auto">
          <svg class="w-full h-64 min-w-[640px]" viewBox="0 0 900 260" role="img" [attr.aria-label]="titleKey() | translate">
            <!-- Grille horizontale -->
            <g stroke-width="1">
              @for (t of geo().ticks; track t.v) {
                <line [attr.x1]="X0" [attr.x2]="X1" [attr.y1]="t.y" [attr.y2]="t.y"
                      [attr.stroke]="t.v === 0 ? '#bdc9c4' : '#e5eeff'" />
              }
            </g>
            <!-- Axe Y -->
            <g fill="#64748B" text-anchor="end" style="font-size:11px">
              @for (t of geo().ticks; track t.v) {
                <text x="52" [attr.y]="t.y + 4">{{ t.label }}</text>
              }
            </g>
            <!-- Barres -->
            @for (g of geo().groups; track g.key) {
              @for (r of g.rects; track $index) {
                <rect [attr.x]="r.x" [attr.y]="r.y" [attr.width]="r.w" [attr.height]="r.h" rx="4" [style.fill]="r.color">
                  <title>{{ g.label }} · {{ r.labelKey | translate }} : {{ r.text }}</title>
                </rect>
              }
            }
            <!-- Courbe -->
            <polyline fill="none" [attr.points]="geo().points" stroke-width="3" stroke-linecap="round"
                      stroke-linejoin="round" [style.stroke]="line().color" />
            <g fill="#ffffff" stroke-width="2.5" [style.stroke]="line().color">
              @for (d of geo().dots; track d.key) {
                <circle [attr.cx]="d.x" [attr.cy]="d.y" r="5">
                  <title>{{ d.label }} · {{ line().labelKey | translate }} : {{ d.text }}</title>
                </circle>
              }
            </g>
            <!-- Axe X -->
            <g fill="#3e4945" text-anchor="middle" font-weight="700" style="font-size:11px">
              @for (g of geo().groups; track g.key) {
                @if (geo().twoLines) {
                  <text [attr.x]="g.cx" y="240">{{ g.top }}</text>
                  <text [attr.x]="g.cx" y="253" font-weight="500">{{ g.bottom }}</text>
                } @else {
                  <text [attr.x]="g.cx" y="244">{{ g.label }}</text>
                }
              }
            </g>
          </svg>
        </div>
      }
    </div>
  `,
})
export class FcComboChartComponent {
  readonly months   = input<ForecastMonth[]>([]);
  readonly totals   = input<ForecastTotals[]>([]);
  readonly currency = input<string>('');
  readonly locale   = input<string>('fr-FR');
  readonly mode     = input<ComboMode>('all');

  protected readonly X0 = X0;
  protected readonly X1 = X1;

  readonly titleKey = computed(() => `TREASURY_FC.CHART.COMBO_${this.mode().toUpperCase()}_TITLE`);
  readonly subtitleKey = computed(() => `TREASURY_FC.CHART.COMBO_${this.mode().toUpperCase()}_SUB`);

  readonly range = computed(() => {
    const ms = this.months();
    return { from: monthLabelTitle(ms[0]?.key, this.locale()), to: monthLabelTitle(ms[ms.length - 1]?.key, this.locale()) };
  });

  /** Totaux réalignés sur `months` (une valeur par mois affiché). */
  private readonly rows = computed(() => {
    const byKey = new Map(this.totals().map(t => [t.month, t]));
    return this.months().map(m => byKey.get(m.key) ?? null);
  });

  readonly bars = computed<Series[]>(() => {
    const r = this.rows();
    switch (this.mode()) {
      case 'in': return [
        { labelKey: 'TREASURY_FC.CHART.THIRD_PARTIES', color: 'var(--fc-primary-container)', values: r.map(t => n0(t?.cashInTp)) },
        { labelKey: 'TREASURY_FC.CHART.INTERCOMPANY', color: 'var(--fc-primary)', values: r.map(t => n0(t?.cashInIc)) },
      ];
      case 'out': return [
        { labelKey: 'TREASURY_FC.CHART.THIRD_PARTIES', color: 'var(--fc-inverse-surface)', values: r.map(t => Math.abs(n0(t?.cashOutTp))) },
        { labelKey: 'TREASURY_FC.CHART.INTERCOMPANY', color: '#94A3B8', values: r.map(t => Math.abs(n0(t?.cashOutIc))) },
      ];
      default: return [
        { labelKey: 'TREASURY_FC.CHART.CASH_IN', color: 'var(--fc-primary-container)',
          values: r.map(t => n0(t?.cashInTp) + n0(t?.cashInIc)) },
        { labelKey: 'TREASURY_FC.CHART.CASH_OUT', color: 'var(--fc-inverse-surface)',
          values: r.map(t => Math.abs(n0(t?.cashOutTp) + n0(t?.cashOutIc))) },
      ];
    }
  });

  readonly line = computed<Series>(() => {
    const r = this.rows();
    switch (this.mode()) {
      case 'in': return { labelKey: 'TREASURY_FC.CHART.TOTAL_CASH_IN', color: 'var(--fc-on-surface)',
                          values: r.map(t => n0(t?.cashInTp) + n0(t?.cashInIc)) };
      case 'out': return { labelKey: 'TREASURY_FC.CHART.TOTAL_CASH_OUT', color: 'var(--fc-warning)',
                           values: r.map(t => Math.abs(n0(t?.cashOutTp) + n0(t?.cashOutIc))) };
      default: return { labelKey: 'TREASURY_FC.CHART.CLOSING', color: 'var(--fc-primary)', values: r.map(t => n0(t?.closing)) };
    }
  });

  readonly geo = computed(() => {
    const ms = this.months();
    const n = Math.max(1, ms.length);
    const bars = this.bars();
    const line = this.line();
    const cur = this.currency();
    const sym = currencySymbol(cur);
    const loc = this.locale();
    const all = [...bars.flatMap(b => b.values), ...line.values];
    const s = niceScale(Math.max(0, ...all), Math.min(0, ...all));
    const y = (v: number) => YB - ((v - s.min) / (s.max - s.min)) * (YB - YT);
    const y0 = y(0);
    const slot = (X1 - X0) / n;
    const bw = Math.min(28, slot * 0.32);
    const fmt = (v: number) => fmtAmount(v, cur, { locale: loc });

    const groups = ms.map((m, i) => {
      const cx = X0 + slot * (i + 0.5);
      const label = monthLabel(m.key, loc);
      const [top, bottom] = label.split(' ');
      const rects = bars.map((b, j) => {
        const v = b.values[i] ?? 0;
        const yv = y(Math.max(0, v));
        return { x: j === 0 ? cx - bw - 2 : cx + 2, y: Math.min(yv, y0), w: bw, h: Math.abs(y0 - yv),
                 color: b.color, labelKey: b.labelKey, text: fmt(v) };
      });
      return { key: m.key, cx, label, top, bottom, rects };
    });
    const dots = ms.map((m, i) => ({
      key: m.key, x: groups[i].cx, y: y(line.values[i] ?? 0), label: groups[i].label, text: fmt(line.values[i] ?? 0),
    }));
    return {
      ticks: s.ticks.map(v => ({ v, y: y(v), label: `${fmtCompact(v)}${sym ? ' ' + sym : ''}` })),
      groups, dots,
      points: dots.map(d => `${d.x.toFixed(1)},${d.y.toFixed(1)}`).join(' '),
      twoLines: n > 6,
    };
  });
}
