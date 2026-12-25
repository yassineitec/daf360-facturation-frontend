import { ChangeDetectionStrategy, Component, computed, effect, input, isDevMode, signal } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import type { ForecastMonthKind, TreasuryForecast } from './forecast.model';
import { StatementNode, buildStatementTree } from './forecast-tree';
import { fmtAmount, monthLabelTitle } from './forecast-format';
import { DrillRequest, FcDrilldownPanelComponent } from './fc-drilldown-panel.component';

type RowKind = 'opening' | 'section' | 'group' | 'sub' | 'line' | 'operative' | 'total' | 'closing';

interface Cell {
  text: string;
  /** Classe de couleur de la valeur (sous-totaux signés). */
  cls: string;
  clickable: boolean;
  manual: boolean;
  comment: string | null;
  value: number;
}

interface Row {
  id: string;
  kind: RowKind;
  tone: StatementNode['tone'];
  label?: string;
  labelKey?: string;
  /** Retrait de la 1re colonne (classe Tailwind). */
  indent: string;
  toggle: boolean;
  expanded: boolean;
  auto: boolean;
  cells: Cell[];
  totalText: string;
  totalCls: string;
  lineCode?: string;
}

const KIND_BADGE: Record<ForecastMonthKind, string> = {
  ACTUAL:   'bg-[var(--fc-surface-container)] text-[var(--fc-inverse-surface)]',
  CURRENT:  'bg-[var(--fc-warning-soft)] text-[var(--fc-warning)]',
  FORECAST: 'bg-[var(--fc-primary-container)]/50 text-[var(--fc-on-primary-container)]',
};

const INDENT: Record<number, string> = { 0: 'pl-4', 1: 'pl-9', 2: 'pl-14', 3: 'pl-20' };

const signedCls = (v: number) =>
  v < 0 ? 'text-[var(--fc-error)]' : v > 0 ? 'text-[var(--fc-secondary)]' : '';

/**
 * Tableau mensuel « Cash Flow Statement » (template Stitch, lignes 633-862).
 *
 * Opening Liquidity (totaux serveur) → CASH-IN → CASH-OUT → Operative Cash Flow →
 * NON OPERATIVE → Total Cash Flow → Closing Liquidity. Les sections viennent de
 * `buildStatementTree` (groupes du template, lignes Excel en feuilles). Les montants sont
 * signés comme dans l'Excel (décaissements négatifs). Une cellule de ligne auto ouvre le
 * détail des éléments CORE360 ; l'icône `edit_note` signale une saisie manuelle.
 *
 * `only` restreint le tableau à une section (onglets Cash-In / Cash-Out).
 */
@Component({
  selector: 'app-fc-statement-table',
  standalone: true,
  imports: [TranslatePipe, FcDrilldownPanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
  template: `
    <section class="bg-[var(--fc-surface-lowest)] rounded-xl border border-[var(--fc-outline-variant)]/30 shadow-sm overflow-hidden">
      <div class="p-5 border-b border-[var(--fc-outline-variant)]/30 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div class="min-w-0">
          <h2 class="text-[16px] leading-6 font-semibold text-[var(--fc-on-surface)]">{{ titleKey() | translate }}</h2>
          <p class="text-[12px] leading-4 text-[var(--fc-on-surface-variant)]">{{ 'TREASURY_FC.TABLE.HINT' | translate }}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" class="fc-tbtn" [class.fc-tbtn-on]="showEmpty()" [attr.aria-pressed]="showEmpty()"
                  (click)="showEmpty.set(!showEmpty())">
            <span class="material-symbols-outlined text-[16px]">{{ showEmpty() ? 'visibility' : 'visibility_off' }}</span>
            {{ 'TREASURY_FC.TABLE.SHOW_EMPTY_IC' | translate }}
          </button>
          <button type="button" class="fc-tbtn" (click)="expandAll()">{{ 'TREASURY_FC.TABLE.EXPAND_ALL' | translate }}</button>
          <button type="button" class="fc-tbtn" (click)="collapseAll()">{{ 'TREASURY_FC.TABLE.COLLAPSE_ALL' | translate }}</button>
        </div>
      </div>

      <div class="overflow-x-auto">
        <table class="fc-st w-full text-left border-collapse min-w-[1000px] tabular-nums">
          <thead>
            <tr class="border-b border-[var(--fc-outline-variant)]/40">
              <th class="fc-sticky py-3 px-4 text-[11px] leading-[14px] tracking-[0.05em] font-bold text-[var(--fc-on-surface-variant)] uppercase w-80 min-w-[18rem]">
                {{ 'TREASURY_FC.TABLE.HEADING' | translate }}
              </th>
              @for (m of monthHeads(); track m.key) {
                <th class="py-3 px-3 text-right align-bottom whitespace-nowrap">
                  @if (showMonthKinds()) {
                    <span class="inline-flex mb-1 px-1.5 py-0.5 rounded-full text-[10px] leading-3 font-bold normal-case" [class]="m.badgeCls">
                      {{ m.kindKey | translate }}
                    </span><br>
                  }
                  <span class="text-[11px] leading-[14px] tracking-[0.05em] font-bold text-[var(--fc-on-surface-variant)] uppercase">{{ m.label }}</span>
                </th>
              }
              <th class="c-total py-3 px-4 text-right text-[11px] leading-[14px] tracking-[0.05em] font-bold text-[var(--fc-on-surface)] uppercase align-bottom">
                {{ 'TREASURY_FC.TABLE.TOTAL' | translate }}
              </th>
            </tr>
          </thead>
          <tbody class="text-[12px] leading-4">
            @for (r of rows(); track r.id) {
              <tr [class]="'r-' + r.kind + ' t-' + r.tone" [class.cursor-pointer]="r.toggle" (click)="r.toggle && toggle(r.id)">
                <td class="fc-sticky px-4 whitespace-normal" [class]="r.indent + ' ' + padY(r.kind)">
                  <span class="flex items-center gap-2">
                    @if (r.toggle) {
                      <span class="material-symbols-outlined text-[18px] transition-transform shrink-0"
                            [style.transform]="r.expanded ? null : 'rotate(-90deg)'" aria-hidden="true">expand_more</span>
                    }
                    <span>{{ r.labelKey ? (r.labelKey | translate) : r.label }}</span>
                    @if (r.kind === 'line' && r.auto) {
                      <span class="material-symbols-outlined text-[14px] text-[var(--fc-outline)] shrink-0"
                            [attr.title]="'TREASURY_FC.TABLE.AUTO_HINT' | translate">bolt</span>
                    }
                  </span>
                </td>
                @for (c of r.cells; track $index; let i = $index) {
                  <td class="px-3 text-right whitespace-nowrap" [class]="padY(r.kind) + ' ' + c.cls">
                    @if (c.clickable) {
                      <button type="button" class="fc-cell-link" (click)="$event.stopPropagation(); openDrill(r, i)"
                              [attr.title]="'TREASURY_FC.TABLE.DRILL_HINT' | translate">{{ c.text }}</button>
                    } @else {
                      {{ c.text }}
                    }
                    @if (c.manual) {
                      <span class="material-symbols-outlined text-[14px] align-[-3px] ml-0.5 text-[var(--fc-warning)]"
                            [attr.title]="c.comment || ('TREASURY_FC.TABLE.MANUAL_HINT' | translate)">edit_note</span>
                    }
                  </td>
                }
                <td class="c-total px-4 text-right whitespace-nowrap font-medium" [class]="padY(r.kind) + ' ' + r.totalCls">{{ r.totalText }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </section>

    <app-fc-drilldown-panel [request]="drill()" [currency]="data()?.currency ?? ''" [paysId]="paysId()"
                            [locale]="locale()" (closed)="drill.set(null)" />
  `,
  styles: [`
    :host { --st-white: var(--fc-surface-lowest, #fff); }
    .fc-tbtn {
      display: inline-flex; align-items: center; gap: .375rem;
      padding: .375rem .75rem; border-radius: .5rem;
      background: var(--fc-surface-low); color: var(--fc-on-surface);
      font-size: 12px; line-height: 16px; font-weight: 500;
      transition: background-color .15s;
    }
    .fc-tbtn:hover { background: var(--fc-surface-container); }
    .fc-tbtn-on { background: color-mix(in srgb, var(--fc-primary-container) 50%, white); color: var(--fc-on-primary-container); }

    .fc-st tbody tr + tr td { border-top: 1px solid color-mix(in srgb, var(--fc-outline-variant) 20%, transparent); }
    /* 1re colonne collante : fonds opaques (mélangés au blanc), sinon le défilement transparaît. */
    .fc-sticky { position: sticky; left: 0; z-index: 10; }
    thead th { background: var(--fc-surface-low); }
    td { background: var(--st-white); }

    .r-opening td   { background: color-mix(in srgb, var(--fc-inverse-surface) 5%, white); font-weight: 700; color: var(--fc-on-surface); }
    .r-opening td.fc-sticky { background: color-mix(in srgb, var(--fc-surface-low) 90%, white); }

    .r-section td   { font-weight: 700; }
    .r-section.t-in td    { background: color-mix(in srgb, var(--fc-secondary-container) 20%, white); color: var(--fc-secondary); }
    .r-section.t-in:hover td { background: color-mix(in srgb, var(--fc-secondary-container) 30%, white); }
    .r-section.t-out td   { background: color-mix(in srgb, var(--fc-warning-soft) 70%, white); color: #744800; }
    .r-section.t-out:hover td { background: var(--fc-warning-soft); }
    .r-section.t-nonop td { background: color-mix(in srgb, var(--fc-error-container) 30%, white); color: #93000a; }
    .r-section.t-nonop:hover td { background: color-mix(in srgb, var(--fc-error-container) 40%, white); }

    .r-group td { background: color-mix(in srgb, var(--fc-surface-low) 40%, white); font-weight: 600; color: var(--fc-on-surface); }
    .r-sub td   { font-weight: 500; color: var(--fc-on-surface); }
    .r-sub td.fc-sticky, .r-line td.fc-sticky { color: var(--fc-on-surface-variant); }
    .r-sub:hover td, .r-line:hover td { background: color-mix(in srgb, var(--fc-surface-low) 30%, white); }
    .r-line td.fc-sticky { font-size: 11.5px; }

    .r-operative td { background: color-mix(in srgb, var(--fc-primary-container) 30%, white); font-weight: 700; color: var(--fc-on-primary-container); }
    .r-total td     { background: color-mix(in srgb, var(--fc-surface-container-high) 60%, white); font-weight: 700; color: var(--fc-on-surface); }
    .r-closing td   { background: var(--fc-primary); color: var(--fc-on-primary); font-weight: 800; }

    /* Colonne Total : voile plus soutenu par-dessus le fond de la ligne. */
    td.c-total, th.c-total { background-image: linear-gradient(rgba(33, 49, 69, .05), rgba(33, 49, 69, .05)); }
    .r-closing td.c-total { background: #005142; }

    .fc-cell-link { color: var(--fc-primary); cursor: pointer; font: inherit; }
    .fc-cell-link:hover { text-decoration: underline; }
  `],
})
export class FcStatementTableComponent {
  readonly data           = input<TreasuryForecast | null>(null);
  readonly locale         = input<string>('fr-FR');
  readonly showMonthKinds = input(false);
  readonly paysId         = input<number | null>(null);
  /** Section seule (onglets Cash-In / Cash-Out) ; null = tableau complet. */
  readonly only           = input<'CASH_IN' | 'CASH_OUT' | null>(null);

  readonly showEmpty = signal(false);
  /** Nœuds développés ; par défaut sections et sous-sections (niveaux 0-1). */
  readonly expanded  = signal<Set<string>>(new Set(['CASH_IN', 'CASH_OUT', 'NONOP', 'IN_TP', 'IC_IN', 'OUT_TP', 'IC_OUT', 'NONOP_G']));
  readonly drill     = signal<DrillRequest | null>(null);

  readonly titleKey = computed(() => {
    const o = this.only();
    return o === 'CASH_IN' ? 'TREASURY_FC.TABLE.TITLE_IN' : o === 'CASH_OUT' ? 'TREASURY_FC.TABLE.TITLE_OUT' : 'TREASURY_FC.TABLE.TITLE';
  });

  readonly monthHeads = computed(() => (this.data()?.months ?? []).map(m => ({
    key: m.key, label: monthLabelTitle(m.key, this.locale()),
    kindKey: `TREASURY_FC.MONTH_KIND.${m.kind}`, badgeCls: KIND_BADGE[m.kind] ?? KIND_BADGE.FORECAST,
  })));

  private readonly n = computed(() => this.data()?.months.length ?? 0);

  readonly tree = computed(() => {
    const d = this.data();
    return d ? buildStatementTree(d.lines, d.months.length, { showEmpty: this.showEmpty() }) : [];
  });

  /** Totaux serveur alignés sur les mois affichés. */
  private readonly totals = computed(() => {
    const d = this.data();
    if (!d) return [];
    const byKey = new Map(d.totals.map(t => [t.month, t]));
    return d.months.map(m => byKey.get(m.key) ?? null);
  });

  readonly rows = computed<Row[]>(() => {
    const d = this.data();
    if (!d) return [];
    const exp = this.expanded();
    const only = this.only();
    const t = this.totals();
    const out: Row[] = [];
    const sectionRows = (id: string) => {
      const sec = this.tree().find(s => s.id === id);
      if (sec) this.flatten(sec, 0, exp, out);
    };
    if (only) { sectionRows(only); return out; }

    out.push(this.summaryRow('opening', 'TREASURY_FC.ROW.OPENING', t.map(x => x?.opening ?? 0), 'first'));
    sectionRows('CASH_IN');
    sectionRows('CASH_OUT');
    out.push(this.summaryRow('operative', 'TREASURY_FC.ROW.OPERATIVE', t.map(x => x?.operative ?? 0), 'sum', true));
    sectionRows('NONOP');
    out.push(this.summaryRow('total', 'TREASURY_FC.ROW.TOTAL', t.map(x => x?.total ?? 0), 'sum', true));
    out.push(this.summaryRow('closing', 'TREASURY_FC.ROW.CLOSING', t.map(x => x?.closing ?? 0), 'last'));
    return out;
  });

  /** Garde-fou dev : Opening + Total Cash Flow doit donner Closing pour chaque mois. */
  private readonly devCheck = effect(() => {
    if (!isDevMode()) return;
    for (const t of this.data()?.totals ?? []) {
      const diff = (t.opening ?? 0) + (t.total ?? 0) - (t.closing ?? 0);
      if (Math.abs(diff) > 0.5) console.warn(`[treasury] ${t.month}: opening + total ≠ closing (écart ${diff})`);
    }
  });

  padY(kind: RowKind): string {
    switch (kind) {
      case 'opening': case 'operative': case 'total': return 'py-3';
      case 'closing': return 'py-3.5';
      case 'section': return 'py-2.5';
      case 'group': return 'py-2';
      default: return 'py-1.5';
    }
  }

  toggle(id: string): void {
    this.expanded.update(s => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  expandAll(): void {
    const ids = new Set<string>();
    const walk = (n: StatementNode) => { if (n.children?.length) { ids.add(n.id); n.children.forEach(walk); } };
    this.tree().forEach(walk);
    this.expanded.set(ids);
  }

  collapseAll(): void {
    this.expanded.set(new Set());
  }

  openDrill(r: Row, i: number): void {
    const m = this.data()?.months[i];
    if (!m || !r.lineCode) return;
    this.drill.set({ lineCode: r.lineCode, label: r.label ?? r.lineCode, monthKey: m.key, year: m.year, month: m.month,
                     cellValue: r.cells[i]?.value ?? 0 });
  }

  // ─── Construction des lignes ──────────────────────────────────────────────
  private flatten(node: StatementNode, depth: number, exp: Set<string>, out: Row[]): void {
    const d = this.data()!;
    const kids = node.children ?? [];
    // Sous-section à un seul groupe (Non Operative) : le groupe répète son parent, on le saute.
    const promoted = kids.length === 1 && kids[0].level === 2 ? (kids[0].children ?? []) : kids;
    const kind: RowKind = node.level === 0 ? 'section' : node.level === 1 ? 'group' : node.level === 2 ? 'sub' : 'line';
    const toggle = promoted.length > 0;
    const expanded = toggle && exp.has(node.id);
    const src = node.lineCode ? d.lines.find(l => l.code === node.lineCode) : undefined;
    const leaf = kind === 'line';
    const cells: Cell[] = node.values.map((v, i) => ({
      value: v,
      text: leaf && !v ? '—' : this.fmt(v),
      cls: leaf && !v ? 'text-[var(--fc-outline)]' : '',
      clickable: leaf && !!node.auto,
      manual: !!node.manualMask?.[i],
      comment: src?.comments[i] ?? null,
    }));
    const total = node.values.reduce((a, v) => a + v, 0);
    out.push({
      id: node.id, kind, tone: node.tone, label: node.label, labelKey: node.labelKey,
      indent: INDENT[Math.min(depth, 3)], toggle, expanded, auto: !!node.auto, cells,
      totalText: leaf && !total ? '—' : this.fmt(total), totalCls: '', lineCode: node.lineCode,
    });
    if (expanded) promoted.forEach(k => this.flatten(k, depth + 1, exp, out));
  }

  private summaryRow(kind: RowKind, labelKey: string, values: number[], agg: 'first' | 'last' | 'sum', signed = false): Row {
    const total = agg === 'first' ? (values[0] ?? 0) : agg === 'last' ? (values[values.length - 1] ?? 0)
      : values.reduce((a, v) => a + v, 0);
    return {
      id: `__${kind}`, kind, tone: 'neutral', labelKey, indent: 'pl-4', toggle: false, expanded: false, auto: false,
      cells: values.map(v => ({ value: v, text: this.fmt(v, signed), cls: signed ? signedCls(v) : '',
                                clickable: false, manual: false, comment: null })),
      totalText: this.fmt(total, signed), totalCls: signed ? signedCls(total) : '',
    };
  }

  private fmt(v: number, sign = false): string {
    const d = this.data();
    // Pas de « ≈ » cellule par cellule : le bandeau et les cartes KPI signalent déjà l'approximation.
    return fmtAmount(v, d?.currency, { sign, locale: this.locale() });
  }
}
