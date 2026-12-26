import { ChangeDetectionStrategy, Component, computed, effect, inject, input, isDevMode, signal } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ButtonComponent, SearchToolbarComponent, SectionCardComponent } from '@khalilrebhiitec/daf360';
import type { TreasuryForecast } from './forecast.model';
import { StatementNode, buildStatementTree } from './forecast-tree';
import { monthLabelTitle, translateLineLabel } from './forecast-format';
import { DrillRequest, FcDrilldownPanelComponent } from './fc-drilldown-panel.component';
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';
import { ToastService } from '../../../core/toast.service';

/** `section` = en-tête repliable sans montants ; `band` = sous-total en bandeau ; `grand` = clôture. */
type RowKind = 'opening' | 'section' | 'group' | 'sub' | 'line' | 'band' | 'grand';

interface Cell {
  text: string;
  value: number;
  negative: boolean;
  /** Ligne de détail à zéro : « — » en grisé. */
  zero: boolean;
  clickable: boolean;
  manual: boolean;
  comment: string | null;
  title: string | null;
}

interface Row {
  id: string;
  kind: RowKind;
  label: string;
  indent: number;
  toggle: boolean;
  expanded: boolean;
  auto: boolean;
  cells: Cell[];
  total: Cell;
  lineCode?: string;
}

const ROW_CLS: Record<Exclude<RowKind, 'section'>, string> = {
  opening: 'stmt__line stmt__line--opening',
  group:   'stmt__line stmt__line--group',
  sub:     'stmt__line stmt__line--sub',
  line:    'stmt__line',
  band:    'stmt__band',
  grand:   'stmt__grand',
};

/** Libellé du sous-total de chaque section. */
const SECTION_TOTAL: Record<string, string> = {
  CASH_IN: 'TREASURY_FC.ROW.TOTAL_CASH_IN',
  CASH_OUT: 'TREASURY_FC.ROW.TOTAL_CASH_OUT',
  NONOP: 'TREASURY_FC.ROW.TOTAL_NON_OPERATIVE',
};

/**
 * Tableau mensuel « Cash Flow Statement », présenté comme le classeur P&L : Opening Liquidity
 * → CASH-IN (+ Total) → CASH-OUT (+ Total) → Operative Cash Flow → NON OPERATIVE (+ Total) →
 * Total Cash Flow → Closing Liquidity (bandeau plein). Les sections et groupes se replient ;
 * le sous-total de section reste visible replié. Montants à droite, sans devise (rappelée en
 * tête), négatifs entre parenthèses ; colonne « Total période » (« — » pour ouverture et
 * clôture, qui ne s'additionnent pas). Un montant d'une ligne automatique ouvre le détail
 * CORE360 ; `edit_note` signale une saisie manuelle. La recherche déplie tout et ne garde que
 * les lignes dont le libellé correspond.
 *
 * `only` restreint le tableau à une section (onglets Cash-In / Cash-Out).
 */
@Component({
  selector: 'app-fc-statement-table',
  standalone: true,
  imports: [TranslatePipe, SectionCardComponent, ButtonComponent, SearchToolbarComponent, FcDrilldownPanelComponent,
            ExcelExportButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
  templateUrl: './fc-statement-table.component.html',
  styleUrl: './fc-statement-table.component.scss',
})
export class FcStatementTableComponent {
  private readonly translate = inject(TranslateService);
  private readonly toast = inject(ToastService);

  readonly data           = input<TreasuryForecast | null>(null);
  readonly locale         = input<string>('fr-FR');
  /** Gardé pour compatibilité : la nature des mois est maintenant toujours affichée. */
  readonly showMonthKinds = input(false);
  readonly paysId         = input<number | null>(null);
  /** Section seule (onglets Cash-In / Cash-Out) ; null = tableau complet. */
  readonly only           = input<'CASH_IN' | 'CASH_OUT' | null>(null);

  /** Entités intercompany sans montant : toujours masquées dans le tableau (la saisie les montre). */
  readonly showEmpty = signal(false);
  readonly search    = signal('');
  /** Nœuds développés ; par défaut sections et sous-sections. */
  readonly expanded  = signal<Set<string>>(new Set(['CASH_IN', 'CASH_OUT', 'NONOP', 'IN_TP', 'IC_IN', 'OUT_TP', 'IC_OUT', 'NONOP_G']));
  readonly drill     = signal<DrillRequest | null>(null);
  /** Export Excel en cours (bouton en attente). */
  readonly exporting = signal(false);

  readonly titleKey = computed(() => {
    const o = this.only();
    return o === 'CASH_IN' ? 'TREASURY_FC.TABLE.TITLE_IN' : o === 'CASH_OUT' ? 'TREASURY_FC.TABLE.TITLE_OUT' : 'TREASURY_FC.TABLE.TITLE';
  });

  readonly monthHeads = computed(() => (this.data()?.months ?? []).map(m => ({
    key: m.key, kind: m.kind, label: monthLabelTitle(m.key, this.locale()), kindKey: `TREASURY_FC.MONTH_KIND.${m.kind}`,
  })));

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
    this.translate.currentLang();
    const q = this.search().trim().toLowerCase();
    // Recherche : tout déplié, puis filtre sur le libellé.
    return this.buildRows(q ? this.allExpandable() : this.expanded(), q);
  });

  /** Lignes du tableau pour un jeu de nœuds dépliés et une recherche (vide = toutes). */
  private buildRows(exp: Set<string>, q: string): Row[] {
    const d = this.data();
    if (!d) return [];
    const only = this.only();
    const t = this.totals();
    const out: Row[] = [];
    const section = (id: string) => {
      const sec = this.tree().find(s => s.id === id);
      if (sec) this.flattenSection(sec, exp, out);
    };
    if (only) {
      section(only);
    } else {
      out.push(this.summaryRow('opening', 'TREASURY_FC.ROW.OPENING', t.map(x => x?.opening ?? 0), false));
      section('CASH_IN');
      section('CASH_OUT');
      out.push(this.summaryRow('band', 'TREASURY_FC.ROW.OPERATIVE', t.map(x => x?.operative ?? 0), true, '__operative'));
      section('NONOP');
      out.push(this.summaryRow('band', 'TREASURY_FC.ROW.TOTAL', t.map(x => x?.total ?? 0), true, '__total'));
      out.push(this.summaryRow('grand', 'TREASURY_FC.ROW.CLOSING', t.map(x => x?.closing ?? 0), false));
    }
    return q ? out.filter(r => r.kind !== 'section' && r.label.toLowerCase().includes(q)) : out;
  }

  /**
   * Export Excel du tableau, construit dans le navigateur (librairie `xlsx`, chargée au clic) :
   * toutes les lignes, tout déplié, sans tenir compte de la recherche. Montants en nombres
   * (format « 1 234 / (1 234) »), devise et période en tête de feuille.
   */
  async exportExcel(): Promise<void> {
    const d = this.data();
    if (!d || this.exporting()) return;
    this.exporting.set(true);
    try {
      const XLSX = await import('xlsx');
      const t = (k: string, p?: object) => this.translate.instant(k, p);
      const heads = this.monthHeads();
      const rows = this.buildRows(this.allExpandable(), '');
      const period = heads.length ? `${heads[0].label} – ${heads[heads.length - 1].label}` : '';
      const aoa: (string | number | null)[][] = [
        [t(this.titleKey())],
        [`${t('TREASURY_FC.TABLE.CURRENCY_NOTE', { currency: d.currency })} · ${period}`],
        [],
        [t('TREASURY_FC.TABLE.HEADING'), ...heads.map(h => `${h.label} (${t(h.kindKey)})`), t('TREASURY_FC.TABLE.TOTAL_PERIOD')],
      ];
      for (const r of rows) {
        const label = `${'   '.repeat(r.indent)}${r.kind === 'section' ? r.label.toUpperCase() : r.label}`;
        if (r.kind === 'section') { aoa.push([label]); continue; }
        aoa.push([label, ...r.cells.map(c => c.value), r.total.title ? null : r.total.value]);
      }
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      const fmt = '#,##0;(#,##0);0';
      const range = XLSX.utils.decode_range(ws['!ref'] ?? 'A1');
      for (let R = 4; R <= range.e.r; R++) {
        for (let C = 1; C <= range.e.c; C++) {
          const cell = ws[XLSX.utils.encode_cell({ r: R, c: C })];
          if (cell && typeof cell.v === 'number') cell.z = fmt;
        }
      }
      ws['!cols'] = [{ wch: 48 }, ...heads.map(() => ({ wch: 16 })), { wch: 16 }];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, t('TREASURY_FC.TABLE.SHEET_NAME').slice(0, 31));
      const first = heads[0]?.key ?? '', last = heads[heads.length - 1]?.key ?? '';
      const part = this.only() === 'CASH_IN' ? 'CashIn' : this.only() === 'CASH_OUT' ? 'CashOut' : 'CashFlow';
      XLSX.writeFile(wb, `Tresorerie_${part}_${first}_${last}.xlsx`);
    } catch {
      this.toast.error(this.translate.instant('TREASURY_FC.TABLE.EXPORT_ERROR'));
    } finally {
      this.exporting.set(false);
    }
  }

  /** Garde-fou dev : Opening + Total Cash Flow doit donner Closing pour chaque mois. */
  private readonly devCheck = effect(() => {
    if (!isDevMode()) return;
    for (const t of this.data()?.totals ?? []) {
      const diff = (t.opening ?? 0) + (t.total ?? 0) - (t.closing ?? 0);
      if (Math.abs(diff) > 0.5) console.warn(`[treasury] ${t.month}: opening + total ≠ closing (écart ${diff})`);
    }
  });

  rowCls(r: Row): string {
    return r.kind === 'section' ? '' : ROW_CLS[r.kind];
  }

  toggle(id: string): void {
    this.expanded.update(s => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  private allExpandable(): Set<string> {
    const ids = new Set<string>();
    const walk = (n: StatementNode) => { if (n.children?.length) { ids.add(n.id); n.children.forEach(walk); } };
    this.tree().forEach(walk);
    return ids;
  }

  expandAll(): void { this.expanded.set(this.allExpandable()); }

  collapseAll(): void { this.expanded.set(new Set()); }

  openDrill(r: Row, i: number): void {
    const m = this.data()?.months[i];
    if (!m || !r.lineCode) return;
    this.drill.set({ lineCode: r.lineCode, label: r.label, monthKey: m.key, year: m.year, month: m.month,
                     cellValue: r.cells[i]?.value ?? 0 });
  }

  // ─── Construction des lignes ──────────────────────────────────────────────
  /** En-tête de section, son contenu s'il est déplié, puis son sous-total en bandeau. */
  private flattenSection(sec: StatementNode, exp: Set<string>, out: Row[]): void {
    const expanded = exp.has(sec.id);
    out.push({
      id: sec.id, kind: 'section', label: this.labelOf(sec), indent: 0, toggle: true, expanded, auto: false,
      cells: [], total: this.cell(0, false),
    });
    if (expanded) (sec.children ?? []).forEach(k => this.flatten(k, 0, exp, out));
    const totalKey = SECTION_TOTAL[sec.id];
    if (totalKey) {
      out.push({
        id: `__total_${sec.id}`, kind: 'band', label: this.translate.instant(totalKey), indent: 0,
        toggle: false, expanded: false, auto: false,
        cells: sec.values.map(v => this.cell(v, false)),
        total: this.cell(sec.values.reduce((a, v) => a + v, 0), false),
      });
    }
  }

  private flatten(node: StatementNode, depth: number, exp: Set<string>, out: Row[]): void {
    const d = this.data()!;
    const kids = node.children ?? [];
    // Sous-section à un seul groupe (Non Operative) : le groupe répète son parent, on le saute.
    const promoted = kids.length === 1 && kids[0].level === 2 ? (kids[0].children ?? []) : kids;
    const kind: RowKind = node.level === 1 ? 'group' : node.level === 2 ? 'sub' : 'line';
    const toggle = promoted.length > 0;
    const expanded = toggle && exp.has(node.id);
    const src = node.lineCode ? d.lines.find(l => l.code === node.lineCode) : undefined;
    const leaf = kind === 'line';
    out.push({
      id: node.id, kind, label: this.labelOf(node), indent: depth, toggle, expanded, auto: !!node.auto,
      cells: node.values.map((v, i) => ({
        ...this.cell(v, leaf),
        clickable: leaf && !!node.auto,
        manual: !!node.manualMask?.[i],
        comment: src?.comments[i] ?? null,
      })),
      total: this.cell(node.values.reduce((a, v) => a + v, 0), leaf),
      lineCode: node.lineCode,
    });
    if (expanded) promoted.forEach(k => this.flatten(k, depth + 1, exp, out));
  }

  /** Ouverture / clôture : la colonne Total affiche « — » (ces soldes ne s'additionnent pas). */
  private summaryRow(kind: RowKind, labelKey: string, values: number[], summed: boolean, id = `__${kind}`): Row {
    const total = summed
      ? this.cell(values.reduce((a, v) => a + v, 0), false)
      : { ...this.cell(0, false), text: '—', zero: true, title: this.translate.instant('TREASURY_FC.TABLE.NOT_SUMMED') };
    return {
      id, kind, label: this.translate.instant(labelKey), indent: 0, toggle: false, expanded: false, auto: false,
      cells: values.map(v => this.cell(v, false)), total,
    };
  }

  private cell(v: number, dashIfZero: boolean): Cell {
    const zero = dashIfZero && !v;
    return {
      value: v, text: zero ? '—' : this.fmt(v), negative: v < 0, zero,
      clickable: false, manual: false, comment: null, title: null,
    };
  }

  private labelOf(n: StatementNode): string {
    if (n.labelKey) return this.translate.instant(n.labelKey);
    return n.lineCode ? translateLineLabel(this.translate, n.lineCode, n.label) : (n.label ?? n.id);
  }

  /** Comme le classeur P&L : sans devise, négatifs entre parenthèses. */
  private fmt(v: number): string {
    const s = new Intl.NumberFormat(this.locale(), { maximumFractionDigits: 0 }).format(Math.abs(v));
    return v < 0 ? `(${s})` : s;
  }
}
