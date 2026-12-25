import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import type { ForecastKpis, ForecastMonth } from './forecast.model';
import { fmtAmount, monthLabelTitle } from './forecast-format';

type Tone = 'neutral' | 'in' | 'primary' | 'error';

interface KpiCard {
  id: string;
  titleKey: string;
  subKey: string;
  subParams: Record<string, string | number>;
  icon: string;
  /** Classes de la pastille d'icône. */
  iconCls: string;
  value: string;
  tone: Tone;
  highlight?: boolean;
}

interface StripItem {
  id: string;
  titleKey: string;
  value: string;
  tone: Tone;
  /** Badge texte (clé i18n) à droite, sinon icône. */
  badgeKey?: string;
  badgeCls?: string;
  icon?: string;
  iconCls?: string;
  hintKey?: string;
  /** Valeur traduite (unité) plutôt que `value` brut. */
  valueKey?: string;
  valueParams?: Record<string, string>;
}

const TONE_CLS: Record<Tone, string> = {
  neutral: 'text-[var(--fc-on-surface)]',
  in:      'text-[var(--fc-secondary)]',
  primary: 'text-[var(--fc-primary)]',
  error:   'text-[var(--fc-error)]',
};

/**
 * Cartes KPI du prévisionnel (template Stitch, lignes 321-465) : 8 cartes sur 2 rangées
 * de 4 puis une bande de 5 indicateurs complémentaires.
 *
 * Les variables `--fc-*` viennent du `:host` de la page (`cash-flow-forecast.component.scss`).
 */
@Component({
  selector: 'app-fc-kpi-cards',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-3' },
  template: `
    <section class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3" data-guide="fc-kpis">
      @for (c of cards(); track c.id) {
        <div class="glass-card lifted-card rounded-xl p-4 border flex flex-col justify-between"
             [class]="c.highlight ? 'border-[var(--fc-primary)]/30 bg-[var(--fc-surface-lowest)]' : 'border-[var(--fc-outline-variant)]/30'">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[10px] leading-3 tracking-[0.1em] font-extrabold uppercase"
                  [class]="c.highlight ? 'text-[var(--fc-primary)]' : 'text-[var(--fc-on-surface-variant)]'">
              {{ c.titleKey | translate }}
            </span>
            <span class="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center" [class]="c.iconCls">
              <span class="material-symbols-outlined text-[18px]">{{ c.icon }}</span>
            </span>
          </div>
          <div class="mt-3">
            <div class="text-[24px] leading-8 font-black tabular-nums" [class]="toneCls[c.tone]">{{ c.value }}</div>
            <div class="text-[12px] leading-4 text-[var(--fc-on-surface-variant)] mt-1">
              {{ c.subKey | translate: c.subParams }}
            </div>
          </div>
        </div>
      }
    </section>

    <section class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
      @for (s of strip(); track s.id; let last = $last) {
        <div class="bg-[var(--fc-surface-lowest)] rounded-xl px-4 py-3 border border-[var(--fc-outline-variant)]/30 shadow-sm
                    flex items-center justify-between gap-2"
             [class]="last ? 'col-span-2 sm:col-span-1' : ''"
             [attr.title]="s.hintKey ? (s.hintKey | translate) : null">
          <div class="min-w-0">
            <div class="text-[11px] leading-[14px] tracking-[0.05em] font-bold text-[var(--fc-on-surface-variant)]">
              {{ s.titleKey | translate }}
            </div>
            <div class="text-[18px] leading-6 font-bold tabular-nums mt-0.5" [class]="toneCls[s.tone]">
              {{ s.valueKey ? (s.valueKey | translate: s.valueParams) : s.value }}
            </div>
          </div>
          @if (s.badgeKey) {
            <span class="px-2 py-0.5 rounded-full text-[11px] leading-[14px] tracking-[0.05em] font-bold whitespace-nowrap"
                  [class]="s.badgeCls">{{ s.badgeKey | translate }}</span>
          } @else if (s.icon) {
            <span class="material-symbols-outlined text-[20px] shrink-0" [class]="s.iconCls">{{ s.icon }}</span>
          }
        </div>
      }
    </section>
  `,
  styles: [`
    .glass-card {
      background: rgba(255, 255, 255, 0.92);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      box-shadow: 0 1px 3px rgba(11, 28, 48, 0.04), 0 4px 12px rgba(11, 28, 48, 0.03), inset 0 1px 0 rgba(255, 255, 255, 0.8);
    }
    .lifted-card { transition: transform 0.15s ease, box-shadow 0.15s ease; }
    .lifted-card:hover {
      transform: translateY(-2px);
      box-shadow: 0 6px 20px rgba(11, 28, 48, 0.07), 0 2px 6px rgba(11, 28, 48, 0.04);
    }
    .tabular-nums { font-variant-numeric: tabular-nums; }
  `],
})
export class FcKpiCardsComponent {
  readonly kpis     = input<ForecastKpis | null>(null);
  readonly currency = input<string>('EUR');
  readonly months   = input<ForecastMonth[]>([]);
  /** Un taux de change provisoire a servi : « ≈ » devant les montants. */
  readonly approx   = input(false);
  readonly locale   = input('fr-FR');

  protected readonly toneCls = TONE_CLS;

  private amount(v: number | null | undefined, sign = false): string {
    return fmtAmount(v, this.currency(), { sign, approx: this.approx() && v != null });
  }

  private num(v: number, digits: number): string {
    return new Intl.NumberFormat(this.locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
  }

  /** Positif → ton donné, négatif → rouge. */
  private signTone(v: number | null | undefined, positive: Tone): Tone {
    return v != null && v < 0 ? 'error' : positive;
  }

  protected readonly cards = computed<KpiCard[]>(() => {
    const k = this.kpis();
    const months = this.months();
    const first = monthLabelTitle(months[0]?.key, this.locale());
    const last = monthLabelTitle(months[months.length - 1]?.key, this.locale());
    const n = months.length;
    const card = (id: string, icon: string, iconCls: string, value: number | null | undefined, tone: Tone,
                  subParams: Record<string, string | number> = {}, opts: { sign?: boolean; abs?: boolean; highlight?: boolean } = {}): KpiCard => ({
      id, icon, iconCls, tone, subParams, highlight: opts.highlight,
      titleKey: `TREASURY_FC.KPI.${id}`, subKey: `TREASURY_FC.KPI.${id}_SUB`,
      value: this.amount(opts.abs && value != null ? Math.abs(value) : value, opts.sign),
    });
    return [
      card('OPENING', 'account_balance_wallet', 'bg-[var(--fc-surface-container)] text-[var(--fc-inverse-surface)]',
        k?.openingLiquidity, this.signTone(k?.openingLiquidity, 'neutral'), { month: first }),
      card('CASH_IN', 'trending_up', 'bg-[var(--fc-secondary-container)]/50 text-[var(--fc-secondary)]',
        k?.totalCashIn, 'in', { months: n }),
      card('CASH_OUT', 'trending_down', 'bg-[var(--fc-warning-soft)] text-[var(--fc-warning)]',
        k?.totalCashOut, 'neutral', { months: n }, { abs: true }),
      card('OPERATIVE', 'show_chart', 'bg-[var(--fc-primary-container)]/50 text-[var(--fc-primary)]',
        k?.operativeCashFlow, this.signTone(k?.operativeCashFlow, 'primary'), {}, { sign: true }),
      card('NON_OPERATIVE', 'swap_vert', 'bg-[var(--fc-error-container)]/50 text-[var(--fc-error)]',
        k?.nonOperativeCashFlow, this.signTone(k?.nonOperativeCashFlow, 'primary'), {}, { sign: true }),
      card('TOTAL', 'analytics', 'bg-[var(--fc-secondary-container)]/50 text-[var(--fc-secondary)]',
        k?.totalCashFlow, this.signTone(k?.totalCashFlow, 'in'), {}, { sign: true }),
      card('CLOSING', 'savings', 'bg-[var(--fc-primary)] text-[var(--fc-on-primary)]',
        k?.closingLiquidity, this.signTone(k?.closingLiquidity, 'primary'), { month: last }, { highlight: true }),
      card('MINIMUM', 'warning_amber', 'bg-[var(--fc-warning-soft)] text-[var(--fc-warning)]',
        k?.minimumCash, this.signTone(k?.minimumCash, 'neutral'),
        { month: monthLabelTitle(k?.minimumCashMonth, this.locale()) || '—' }),
    ];
  });

  protected readonly strip = computed<StripItem[]>(() => {
    const k = this.kpis();
    const runway = k?.runwayMonths;
    const runwayBadge = runway == null ? undefined
      : runway >= 6 ? { key: 'HEALTHY', cls: 'bg-[var(--fc-secondary-container)]/60 text-[var(--fc-on-secondary-container)]' }
      : runway >= 3 ? { key: 'WATCH', cls: 'bg-[var(--fc-warning-soft)] text-[var(--fc-warning)]' }
      : { key: 'CRITICAL', cls: 'bg-[var(--fc-error-container)] text-[var(--fc-error)]' };
    const pct = k?.thirdPartyDependencyPct;
    const cov = k?.coverage;
    return [
      { id: 'RUNWAY', titleKey: 'TREASURY_FC.KPI.RUNWAY', tone: runwayBadge?.key === 'CRITICAL' ? 'error' : 'neutral',
        value: '—', valueKey: runway == null ? undefined : 'TREASURY_FC.KPI.RUNWAY_VALUE',
        valueParams: runway == null ? undefined : { n: this.num(runway, 1) },
        badgeKey: runwayBadge ? `TREASURY_FC.BADGE.${runwayBadge.key}` : undefined, badgeCls: runwayBadge?.cls,
        icon: runwayBadge ? undefined : 'hourglass_empty', iconCls: 'text-[var(--fc-on-surface-variant)]' },
      { id: 'IC_NET', titleKey: 'TREASURY_FC.KPI.IC_NET', value: this.amount(k?.intercompanyNet, true),
        tone: this.signTone(k?.intercompanyNet, 'in'), icon: 'sync_alt', iconCls: 'text-[var(--fc-on-surface-variant)]' },
      { id: 'TP_DEP', titleKey: 'TREASURY_FC.KPI.TP_DEPENDENCY', value: pct == null ? '—' : `${this.num(pct, 1)}%`,
        tone: 'neutral', icon: 'pie_chart', iconCls: 'text-[var(--fc-primary)]' },
      { id: 'COVERAGE', titleKey: 'TREASURY_FC.KPI.COVERAGE', value: cov == null ? '—' : `${this.num(cov, 2)}x`,
        tone: cov != null && cov < 1 ? 'error' : 'in', icon: 'balance', iconCls: 'text-[var(--fc-primary)]',
        hintKey: 'TREASURY_FC.KPI.COVERAGE_HINT' },
      { id: 'ACCURACY', titleKey: 'TREASURY_FC.KPI.ACCURACY', value: '—', tone: 'neutral',
        icon: 'verified', iconCls: 'text-[var(--fc-outline)]', hintKey: 'TREASURY_FC.ACCURACY_SOON' },
    ];
  });
}
