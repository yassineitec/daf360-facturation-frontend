import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SectionCardComponent } from '@khalilrebhiitec/daf360';
import type { ForecastMonth, ForecastTotals } from './forecast.model';
import { fmtAmount, monthLabel, monthLabelTitle } from './forecast-format';

/** `all` : encaissements, décaissements, clôture (+ ouverture, flux net) · `in` / `out` : tiers / intercompany + total. */
export type ComboMode = 'all' | 'in' | 'out';

type SeriesId = 'OPENING' | 'IN' | 'OUT' | 'NET' | 'CLOSING' | 'TP' | 'IC' | 'TOTAL';

interface Series {
  id: SeriesId;
  labelKey: string;
  color: string;
  values: number[];
  /** Montant signé (+ / −) : flux net. */
  signed?: boolean;
  /** Masquée au départ (l'utilisateur l'ajoute par son bouton). */
  off?: boolean;
}

/** Couleurs du prévisionnel (charte validée), mêmes que le pont de liquidité. */
const C = {
  in: '#20A887', inDark: '#157A62',
  out: '#E76F73', outDark: '#B8474B',
  closing: '#315B70', net: '#F0A629', opening: '#8492A6',
  negative: '#C23B3B',
};

const n0 = (v: number | null | undefined) => v ?? 0;

/**
 * Flux du mois choisi (‹ mois › de la barre de période) en barres horizontales, même
 * présentation que le pont de liquidité (« Effectif par pays ») : une barre fine par série
 * avec son montant, à l'échelle du plus grand montant du mois. Les boutons en tête affichent ou
 * masquent chaque série ; le (i) de la carte explique le calcul ; le mois en cours est marqué.
 */
@Component({
  selector: 'app-fc-combo-chart',
  standalone: true,
  imports: [TranslatePipe, SectionCardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
  template: `
    <daf-section-card class="block h-full" [options]="{ hoverable: false }"
                      [title]="titleKey() | translate"
                      [hint]="monthTitle()"
                      [help]="helpKey() | translate"
                      [helpTitle]="'AFFAIRES.DETAIL.OVERVIEW.HELP_TITLE_CALC' | translate">
      <div class="fc-months">
        <!-- Boutons de séries = légende. -->
        <div class="fc-legend" role="group">
          @for (b of buttons(); track b.id) {
            <button type="button" class="fc-legend-btn" [class.fc-legend-btn--off]="!b.active"
                    [attr.aria-pressed]="b.active" (click)="toggle(b.id)">
              <span class="fc-legend-dot" [style.background]="b.color"></span>
              {{ b.label }}
            </button>
          }
        </div>

        @for (m of rows(); track m.key) {
          <div class="fc-month" [class.fc-month--current]="m.current" role="group" [attr.aria-label]="m.title">
            <div class="fc-month-label">
              <span class="fc-month-name">{{ m.mon }}</span>
              <span class="fc-month-year">{{ m.year }}</span>
              @if (m.current) {
                <span class="fc-month-tag">{{ 'TREASURY_FC.MONTH_KIND.CURRENT' | translate }}</span>
              }
            </div>
            <div class="fc-month-bars">
              @for (b of m.bars; track b.id) {
                <div class="fc-bar" [attr.title]="b.label + ' : ' + b.value">
                  <span class="fc-bar-track" aria-hidden="true">
                    <span class="fc-bar-fill" [style.width.%]="b.pct" [style.background]="b.color"></span>
                  </span>
                  <span class="fc-bar-value" [class.fc-bar-value--neg]="b.negative">
                    <span class="sr-only">{{ b.label }} : </span>{{ b.value }}
                  </span>
                </div>
              }
            </div>
          </div>
        } @empty {
          <p class="fc-empty">—</p>
        }
      </div>
    </daf-section-card>
  `,
  styles: [`
    /* Carte fixe au survol (pas de soulèvement ni de zoom de 2 %). */
    :host ::ng-deep daf-section-card daf-card > div { transform: none !important; translate: none !important; scale: none !important; }
    .fc-months { display: flex; flex-direction: column; padding: 4px 24px 24px; }
    .fc-legend { display: flex; flex-wrap: wrap; gap: .5rem; margin-bottom: 12px; }
    .fc-legend-btn {
      display: inline-flex; align-items: center; gap: .5rem; padding: 5px 12px; border-radius: 999px;
      border: 1px solid var(--color-outline-variant, #c5c6cd); background: #fff; cursor: pointer;
      font-size: 12px; font-weight: 600; color: var(--color-on-surface, #191c1e); transition: opacity .15s, background .15s;
    }
    .fc-legend-btn:hover { background: var(--color-surface-container-low, #f2f4f6); }
    .fc-legend-btn:focus-visible { outline: 2px solid var(--color-primary, #1d2b3e); outline-offset: 2px; }
    .fc-legend-btn--off { opacity: .45; }
    .fc-legend-btn--off .fc-legend-dot { background: transparent !important; box-shadow: inset 0 0 0 2px var(--color-outline, #74777d); }
    .fc-legend-dot { width: 10px; height: 10px; border-radius: 999px; }

    .fc-month {
      display: grid; grid-template-columns: 92px minmax(0, 1fr); align-items: center; gap: 14px;
      padding: 10px 0; border-top: 1px solid color-mix(in srgb, var(--color-outline-variant, #c5c6cd) 45%, transparent);
    }
    .fc-month--current { background: color-mix(in srgb, #F0A629 7%, transparent); margin: 0 -24px; padding: 10px 24px; }
    .fc-month-label { display: flex; flex-direction: column; line-height: 1.2; }
    .fc-month-name { font-size: 11px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase;
                     color: var(--color-on-surface-variant, #44474c); }
    .fc-month--current .fc-month-name { color: #B07A12; }
    .fc-month-year { font-size: 11px; color: var(--color-outline, #74777d); }
    .fc-month-tag { margin-top: 2px; font-size: 10px; font-weight: 700; color: #B07A12; }

    .fc-month-bars { display: flex; flex-direction: column; gap: 6px; }
    .fc-bar { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 14px; }
    .fc-bar-track { position: relative; height: 8px; border-radius: 999px; overflow: hidden;
                    background: color-mix(in srgb, #315B70 10%, #fff); }
    .fc-bar-fill { position: absolute; inset: 0 auto 0 0; border-radius: 999px; transition: width .4s ease; }
    @media (prefers-reduced-motion: reduce) { .fc-bar-fill { transition: none; } }
    .fc-bar-value { min-width: 7.5rem; text-align: right; font-size: 13px; font-weight: 600; white-space: nowrap;
                    font-variant-numeric: tabular-nums; color: var(--color-on-surface, #191c1e); }
    .fc-bar-value--neg { color: #C23B3B; }
    .fc-empty { margin: 0; padding: 24px 0; text-align: center; color: var(--color-outline, #74777d); }
  `],
})
export class FcComboChartComponent {
  private readonly translate = inject(TranslateService);

  readonly months   = input<ForecastMonth[]>([]);
  readonly totals   = input<ForecastTotals[]>([]);
  readonly currency = input<string>('');
  readonly locale   = input<string>('fr-FR');
  readonly mode     = input<ComboMode>('all');
  /** Mois affiché (`AAAA-MM`, le mois choisi par ‹ mois › de la barre de période) ; null = premier mois. */
  readonly month    = input<string | null>(null);

  /** Index du mois affiché dans `months`. */
  private readonly monthIndex = computed(() => {
    const i = this.months().findIndex(m => m.key === this.month());
    return i >= 0 ? i : 0;
  });

  /** Séries masquées ; au changement de mode, on revient aux séries par défaut. */
  private readonly hidden = signal<Set<SeriesId>>(new Set());
  private readonly resetOnMode = effect(() => {
    this.mode();
    untracked(() => this.hidden.set(new Set(this.allSeries().filter(s => s.off).map(s => s.id))));
  });

  readonly titleKey = computed(() => `TREASURY_FC.CHART.COMBO_${this.mode().toUpperCase()}_TITLE`);
  readonly helpKey  = computed(() => `TREASURY_FC.CHART.HELP_${this.mode().toUpperCase()}`);

  readonly monthTitle = computed(() => monthLabelTitle(this.months()[this.monthIndex()]?.key, this.locale()));

  readonly range = computed(() => {
    const ms = this.months();
    return { from: monthLabelTitle(ms[0]?.key, this.locale()), to: monthLabelTitle(ms[ms.length - 1]?.key, this.locale()) };
  });

  /** Totaux réalignés sur `months` (une valeur par mois affiché). */
  private readonly totalsByMonth = computed(() => {
    const byKey = new Map(this.totals().map(t => [t.month, t]));
    return this.months().map(m => byKey.get(m.key) ?? null);
  });

  private readonly allSeries = computed<Series[]>(() => {
    const r = this.totalsByMonth();
    const cin = r.map(t => n0(t?.cashInTp) + n0(t?.cashInIc));
    const cout = r.map(t => Math.abs(n0(t?.cashOutTp) + n0(t?.cashOutIc)));
    switch (this.mode()) {
      case 'in': return [
        { id: 'TP', labelKey: 'TREASURY_FC.CHART.THIRD_PARTIES', color: C.in, values: r.map(t => n0(t?.cashInTp)) },
        { id: 'IC', labelKey: 'TREASURY_FC.CHART.INTERCOMPANY', color: C.inDark, values: r.map(t => n0(t?.cashInIc)) },
        { id: 'TOTAL', labelKey: 'TREASURY_FC.CHART.TOTAL_CASH_IN', color: C.closing, values: cin },
      ];
      case 'out': return [
        { id: 'TP', labelKey: 'TREASURY_FC.CHART.THIRD_PARTIES', color: C.out, values: r.map(t => Math.abs(n0(t?.cashOutTp))) },
        { id: 'IC', labelKey: 'TREASURY_FC.CHART.INTERCOMPANY', color: C.outDark, values: r.map(t => Math.abs(n0(t?.cashOutIc))) },
        { id: 'TOTAL', labelKey: 'TREASURY_FC.CHART.TOTAL_CASH_OUT', color: C.closing, values: cout },
      ];
      default: return [
        { id: 'OPENING', labelKey: 'TREASURY_FC.CHART.OPENING', color: C.opening, values: r.map(t => n0(t?.opening)), off: true },
        { id: 'IN', labelKey: 'TREASURY_FC.CHART.CASH_IN', color: C.in, values: cin },
        { id: 'OUT', labelKey: 'TREASURY_FC.CHART.CASH_OUT', color: C.out, values: cout },
        { id: 'NET', labelKey: 'TREASURY_FC.CHART.NET', color: C.net, values: r.map(t => n0(t?.total)), signed: true, off: true },
        { id: 'CLOSING', labelKey: 'TREASURY_FC.CHART.CLOSING', color: C.closing, values: r.map(t => n0(t?.closing)) },
      ];
    }
  });

  private readonly series = computed(() => this.allSeries().filter(s => !this.hidden().has(s.id)));

  readonly buttons = computed(() => {
    this.translate.currentLang();
    const h = this.hidden();
    return this.allSeries().map(s => ({ id: s.id, label: this.translate.instant(s.labelKey), color: s.color, active: !h.has(s.id) }));
  });

  /** Affiche / masque une série ; la dernière ne se masque pas. */
  toggle(id: SeriesId): void {
    this.hidden.update(s => {
      const next = new Set(s);
      if (next.has(id)) { next.delete(id); return next; }
      if (this.allSeries().filter(x => !next.has(x.id) && x.id !== id).length === 0) return s;
      next.add(id);
      return next;
    });
  }

  /** Le mois choisi seulement, une barre par série affichée, à l'échelle du plus grand montant du mois. */
  readonly rows = computed(() => {
    this.translate.currentLang();
    const sel = this.series();
    const loc = this.locale();
    const idx = this.monthIndex();
    const m0 = this.months()[idx];
    if (!m0) return [];
    const max = Math.max(1, ...sel.map(s => Math.abs(s.values[idx] ?? 0)));
    return [m0].map(m => {
      const i = idx;
      const [mon, year] = monthLabel(m.key, loc).split(' ');
      return {
        key: m.key, mon, year: year ?? '', current: m.kind === 'CURRENT', title: monthLabelTitle(m.key, loc),
        bars: sel.map(s => {
          const v = s.values[i] ?? 0;
          const negative = v < 0 && (s.signed || s.id === 'CLOSING');
          return {
            id: s.id, label: this.translate.instant(s.labelKey),
            value: fmtAmount(v, this.currency(), { locale: loc, whole: true, sign: !!s.signed }),
            pct: Math.round((Math.abs(v) / max) * 1000) / 10,
            color: negative ? C.negative : s.color,
            negative,
          };
        }),
      };
    });
  });
}
