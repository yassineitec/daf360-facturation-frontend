import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MetricCardComponent } from '@khalilrebhiitec/daf360';
import type { MetricCardOptions, MetricDelta } from '@khalilrebhiitec/daf360';
import type { ForecastKpis, ForecastMonth } from './forecast.model';
import { fmtAmount, monthLabelTitle } from './forecast-format';

type Tone = 'neutral' | 'in' | 'primary' | 'error' | 'warning';

interface KpiTile {
  id: string;
  labelKey: string;
  value: string;
  delta: MetricDelta | null;
  options: MetricCardOptions;
}

/** Ton -> couleur de valeur (classes de la lib). */
const VALUE_CLS: Record<Tone, string> = {
  neutral: 'text-on-surface',
  in:      'text-teal',
  primary: 'text-primary',
  error:   'text-danger',
  warning: 'text-warning',
};

/** Pastille d'icône par ton. */
const ICON_CLS: Record<Tone, { iconColor: string; iconBg: string }> = {
  neutral: { iconColor: 'text-on-surface-variant', iconBg: 'bg-surface-container' },
  in:      { iconColor: 'text-teal',               iconBg: 'bg-teal/10' },
  primary: { iconColor: 'text-primary',            iconBg: 'bg-primary/10' },
  error:   { iconColor: 'text-danger',             iconBg: 'bg-danger/10' },
  warning: { iconColor: 'text-warning',            iconBg: 'bg-warning/10' },
};

/** Jeu de cartes : un par onglet (la Vue générale garde l'essentiel, 4 cartes). */
export type KpiSet = 'overview' | 'all' | 'in' | 'out' | 'flow';

/**
 * Cartes KPI du prévisionnel, en `daf-metric-card` de la lib, une rangée par onglet comme
 * les autres pages Finance :
 * - Vue générale (set « all ») : les cartes de tous les onglets, sans doublon ;
 * - « overview » : ouverture, encaissements, décaissements, clôture (point bas en sous-texte,
 *   autonomie et couverture dans le (i)) ;
 * - Cash-In : encaissements, dépendance aux tiers, solde intercompany ;
 * - Cash-Out : décaissements, couverture, solde intercompany ;
 * - Cash Flow : flux opérationnel, non opérationnel, total, point bas.
 */
@Component({
  selector: 'app-fc-kpi-cards',
  standalone: true,
  imports: [TranslatePipe, MetricCardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <section data-guide="fc-kpis"
             [class]="cards().length === 3 ? 'grid grid-cols-2 xl:grid-cols-3 gap-2 sm:gap-4'
                                           : 'grid grid-cols-2 xl:grid-cols-4 gap-2 sm:gap-4'">
      @for (k of cards(); track k.id) {
        <daf-metric-card [label]="k.labelKey | translate" [value]="k.value" [delta]="k.delta" [options]="k.options" />
      }
    </section>
  `,
})
export class FcKpiCardsComponent {
  private readonly translate = inject(TranslateService);

  readonly kpis     = input<ForecastKpis | null>(null);
  readonly currency = input<string>('EUR');
  readonly months   = input<ForecastMonth[]>([]);
  /** Un taux de change provisoire a servi : « ≈ » devant les montants. */
  readonly approx   = input(false);
  readonly locale   = input('fr-FR');
  readonly set      = input<KpiSet>('overview');

  private amount(v: number | null | undefined, sign = false): string {
    return fmtAmount(v, this.currency(), { sign, approx: this.approx() && v != null });
  }

  private num(v: number, digits: number): string {
    return new Intl.NumberFormat(this.locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
  }

  /** Positif -> ton donné, négatif -> rouge. */
  private signTone(v: number | null | undefined, positive: Tone): Tone {
    return v != null && v < 0 ? 'error' : positive;
  }

  private tile(id: string, labelKey: string, icon: string, tone: Tone, value: string,
               sub: string | null, opts: { iconTone?: Tone; help?: string; direction?: MetricDelta['direction'] } = {}): KpiTile {
    return {
      id, labelKey, value,
      delta: sub ? { value: sub, direction: opts.direction ?? 'neutral' } : null,
      options: {
        icon, ...ICON_CLS[opts.iconTone ?? tone], valueColor: VALUE_CLS[tone],
        deltaColor: 'text-on-surface-variant',
        ...(opts.help ? { help: opts.help, helpTitle: this.translate.instant(labelKey) } : {}),
      },
    };
  }

  protected readonly cards = computed<KpiTile[]>(() => {
    this.translate.currentLang();
    const k = this.kpis();
    const months = this.months();
    const loc = this.locale();
    const t = (key: string, p?: object) => this.translate.instant(key, p);
    const first = monthLabelTitle(months[0]?.key, loc);
    const last = monthLabelTitle(months[months.length - 1]?.key, loc);
    const n = months.length;
    const lowMonth = monthLabelTitle(k?.minimumCashMonth, loc) || '—';
    const card = (id: string, icon: string, tone: Tone, value: number | null | undefined,
                  params: object = {}, o: { sign?: boolean; abs?: boolean; iconTone?: Tone; sub?: string; help?: string } = {}) =>
      this.tile(id, `TREASURY_FC.KPI.${id}`, icon, tone,
        this.amount(o.abs && value != null ? Math.abs(value) : value, o.sign),
        o.sub ?? t(`TREASURY_FC.KPI.${id}_SUB`, params), { iconTone: o.iconTone, help: o.help });

    // Indicateurs complémentaires (réutilisés selon l'onglet).
    const runway = k?.runwayMonths;
    const runwayState = runway == null ? null : runway >= 6 ? 'HEALTHY' : runway >= 3 ? 'WATCH' : 'CRITICAL';
    const pct = k?.thirdPartyDependencyPct;
    const cov = k?.coverage;
    const runwayTxt = runway == null ? '—'
      : t('TREASURY_FC.KPI.RUNWAY_VALUE', { n: this.num(runway, 1) }) + (runwayState ? ` (${t(`TREASURY_FC.BADGE.${runwayState}`)})` : '');
    const covTxt = cov == null ? '—' : `${this.num(cov, 2)}x`;
    const icNet = () => this.tile('IC_NET', 'TREASURY_FC.KPI.IC_NET', 'sync_alt', this.signTone(k?.intercompanyNet, 'in'),
      this.amount(k?.intercompanyNet, true), null);
    const coverage = () => this.tile('COVERAGE', 'TREASURY_FC.KPI.COVERAGE', 'balance', cov != null && cov < 1 ? 'error' : 'in',
      covTxt, null, { iconTone: 'primary', help: t('TREASURY_FC.KPI.COVERAGE_HINT') });
    const minimum = () => card('MINIMUM', 'warning_amber', this.signTone(k?.minimumCash, 'neutral'), k?.minimumCash,
      { month: lowMonth }, { iconTone: 'warning' });

    const tpDep = () => this.tile('TP_DEP', 'TREASURY_FC.KPI.TP_DEPENDENCY', 'pie_chart', 'neutral',
      pct == null ? '—' : `${this.num(pct, 1)}%`, null, { iconTone: 'primary' });
    const flow = () => [
      card('OPERATIVE', 'show_chart', this.signTone(k?.operativeCashFlow, 'primary'), k?.operativeCashFlow, {}, { sign: true }),
      card('NON_OPERATIVE', 'swap_vert', this.signTone(k?.nonOperativeCashFlow, 'primary'), k?.nonOperativeCashFlow, {},
        { sign: true }),
      card('TOTAL', 'analytics', this.signTone(k?.totalCashFlow, 'in'), k?.totalCashFlow, {}, { sign: true }),
      minimum(),
    ];
    const overview = () => [
      card('OPENING', 'account_balance_wallet', this.signTone(k?.openingLiquidity, 'neutral'), k?.openingLiquidity,
        { month: first }),
      card('CASH_IN', 'trending_up', 'in', k?.totalCashIn, { months: n }),
      card('CASH_OUT', 'trending_down', 'neutral', k?.totalCashOut, { months: n }, { abs: true, iconTone: 'warning' }),
      card('CLOSING', 'account_balance', this.signTone(k?.closingLiquidity, 'primary'), k?.closingLiquidity, { month: last }, {
        sub: t('TREASURY_FC.KPI.CLOSING_LOW', { amount: this.amount(k?.minimumCash), month: lowMonth }),
        help: t('TREASURY_FC.KPI.CLOSING_HELP', { month: last, runway: runwayTxt, coverage: covTxt }),
      }),
    ];

    switch (this.set()) {
      // Vue générale : les cartes de tous les onglets, sans doublon (4 + 4 + 3).
      case 'all': return [...overview(), ...flow(), tpDep(), coverage(), icNet()];
      case 'in': return [
        card('CASH_IN', 'trending_up', 'in', k?.totalCashIn, { months: n }),
        tpDep(),
        icNet(),
      ];
      case 'out': return [
        card('CASH_OUT', 'trending_down', 'neutral', k?.totalCashOut, { months: n }, { abs: true, iconTone: 'warning' }),
        coverage(),
        icNet(),
      ];
      case 'flow': return flow();
      default: return overview();
    }
  });
}
