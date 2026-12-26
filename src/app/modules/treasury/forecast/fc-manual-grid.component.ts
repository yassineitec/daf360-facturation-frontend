import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal, untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ButtonComponent, SectionCardComponent } from '@khalilrebhiitec/daf360';
import { TreasuryForecastService } from './forecast.service';
import type { ForecastLine, ManualEntry, TreasuryForecast } from './forecast.model';
import { StatementNode, buildStatementTree } from './forecast-tree';
import { currencySymbol, monthLabelTitle, translateLineLabel } from './forecast-format';
import { cellKey, parseAmount, toEntries } from './forecast-manual';
import { ToastService } from '../../../core/toast.service';

const OPENING = 'OPENING_BALANCE';
const SALARIES = 'OUT_SALARIES';
const SOCIAL = 'OUT_SOCIAL';
const AID_SALARIES = 'SALARIES_LAST_ACTUAL';
const AID_SOCIAL = 'SOCIAL_FROM_PAYSLIPS';

interface GridCell {
  key: string;
  year: number;
  month: number;
  monthKey: string;
  /** Saisie enregistrée (devise de l'entité, valeur naturelle). */
  saved: number | null;
  savedComment: string | null;
  placeholder: string;
  /** Aide « Bulletins : … » (Social Contributions). */
  hint: string | null;
}

interface GridRow {
  id: string;
  kind: 'section' | 'group' | 'sub' | 'line';
  tone: StatementNode['tone'];
  label?: string;
  labelKey?: string;
  indent: string;
  collapsible: boolean;
  collapsed: boolean;
  auto: boolean;
  signed: boolean;
  lineCode?: string;
  cells: GridCell[];
  /** Bouton « Reprendre le dernier réel » (Salaries). */
  copyLastActual: boolean;
}

interface CommentEdit {
  key: string;
  lineCode: string;
  year: number;
  month: number;
  title: string;
  top: number;
  left: number;
}

const INDENT: Record<number, string> = { 0: 'pl-4', 1: 'pl-8', 2: 'pl-12', 3: 'pl-16' };

/**
 * Onglet « Saisie manuelle » : une cellule par ligne de l'Excel et par mois affiché, en
 * devise de l'entité et en valeur naturelle (positive dans le sens de la ligne ; signée pour
 * l'ouverture et les lignes non opérationnelles). Sur une ligne auto, la saisie est un
 * ajustement ajouté au montant CORE360 (affiché en placeholder).
 *
 * Présentation du classeur P&L : montants en texte (saisie en gras sur fond ambré, CORE360 en
 * grisé), clic ou Entrée = champ dans la cellule, Tab passe au mois suivant.
 *
 * Les modifications restent locales jusqu'à « Enregistrer » (lot `PUT manual-entries`) ;
 * `saved` demande alors à la page de recharger le prévisionnel.
 */
@Component({
  selector: 'app-fc-manual-grid',
  standalone: true,
  imports: [TranslatePipe, SectionCardComponent, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block relative min-w-0' },
  templateUrl: './fc-manual-grid.component.html',
  styleUrl: './fc-manual-grid.component.scss',
})
export class FcManualGridComponent {
  private readonly svc = inject(TreasuryForecastService);
  private readonly toast = inject(ToastService);
  private readonly translate = inject(TranslateService);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly destroyRef = inject(DestroyRef);

  readonly data   = input<TreasuryForecast | null>(null);
  readonly locale = input<string>('fr-FR');
  readonly paysId = input<number | null>(null);
  /** Lot enregistré : la page recharge le prévisionnel. */
  readonly saved  = output<void>();

  protected readonly OPENING = OPENING;

  /** Dernière modification par cellule (clé `LIGNE|AAAA-MM`). */
  readonly edits = signal<Map<string, ManualEntry>>(new Map());
  /** Incrémenté pour recréer les champs (Annuler, aide, rechargement) avec leur nouvelle valeur. */
  readonly gen = signal(0);
  readonly collapsed = signal<Set<string>>(new Set(['IC_IN', 'IC_OUT']));
  readonly saving = signal(false);
  readonly saveError = signal<string | null>(null);
  readonly comment = signal<CommentEdit | null>(null);
  readonly commentDraft = signal('');

  readonly entityCurrency = computed(() => this.data()?.entityCurrency ?? '');
  readonly sameCurrency = computed(() => {
    const d = this.data();
    return !!d && (d.currency ?? '').toUpperCase() === (d.entityCurrency ?? '').toUpperCase();
  });

  readonly monthHeads = computed(() => (this.data()?.months ?? []).map(m => ({
    key: m.key, label: monthLabelTitle(m.key, this.locale()),
    kind: m.kind, kindKey: `TREASURY_FC.MONTH_KIND.${m.kind}`,
  })));

  private readonly lineByCode = computed(() => new Map((this.data()?.lines ?? []).map(l => [l.code, l])));

  readonly pending = computed(() => toEntries([...this.edits().values()], e => this.savedOf(e.lineCode, e.year, e.month)));
  readonly dirtyKeys = computed(() => new Set(this.pending().map(e => cellKey(e.lineCode, e.year, e.month))));

  readonly rows = computed<GridRow[]>(() => {
    this.translate.currentLang();
    const d = this.data();
    if (!d) return [];
    const collapsed = this.collapsed();
    const out: GridRow[] = [];
    const opening = this.lineByCode().get(OPENING);
    if (opening) out.push(this.lineRow(opening, 'neutral', 0, 'TREASURY_FC.MANUAL.OPENING_ROW'));

    const tree = buildStatementTree(d.lines, d.months.length, { showEmpty: true });
    const walk = (node: StatementNode, depth: number) => {
      if (node.level === 3) {
        const l = this.lineByCode().get(node.lineCode ?? node.id);
        if (l) out.push(this.lineRow(l, node.tone, depth));
        return;
      }
      const kids = node.children ?? [];
      const promoted = kids.length === 1 && kids[0].level === 2 ? (kids[0].children ?? []) : kids;
      // Seuls les groupes intercompany (une ligne par entité, nombreuses) se replient.
      // Sections (Cash-In, Cash-Out, non opérationnel) et groupes intercompany se replient.
      const collapsible = node.level === 0 || (node.level === 1 && promoted.length > 0 && promoted.every(k => k.level === 3)
        && (node.id === 'IC_IN' || node.id === 'IC_OUT'));
      const isCollapsed = collapsible && collapsed.has(node.id);
      out.push({
        id: node.id, kind: node.level === 0 ? 'section' : node.level === 1 ? 'group' : 'sub', tone: node.tone,
        label: node.label, labelKey: node.labelKey, indent: INDENT[Math.min(depth, 3)],
        collapsible, collapsed: isCollapsed, auto: false, signed: false, cells: [], copyLastActual: false,
      });
      if (!isCollapsed) promoted.forEach(k => walk(k, depth + 1));
    };
    tree.forEach(s => walk(s, 0));
    return out;
  });

  /** Nouveau prévisionnel (rechargement, horizon, devise…) : les modifications locales tombent. */
  private readonly resetOnData = effect(() => {
    this.data();
    untracked(() => {
      this.edits.set(new Map());
      this.cancelEdit();
      this.comment.set(null);
      this.saveError.set(null);
      this.gen.update(g => g + 1);
    });
  });

  // ─── Lecture des cellules ─────────────────────────────────────────────────
  /** État d'affichage : modifié (non enregistré), saisi, montant CORE360 seul, vide. */
  cellState(c: GridCell): 'pending' | 'saved' | 'auto' | 'empty' {
    if (this.dirtyKeys().has(c.key)) return 'pending';
    if (this.currentAmount(c) != null) return 'saved';
    return c.placeholder ? 'auto' : 'empty';
  }

  /** Texte de la cellule : la saisie, sinon le montant CORE360 en grisé, sinon rien. */
  cellText(c: GridCell): string {
    const v = this.currentAmount(c);
    return v != null ? new Intl.NumberFormat(this.locale(), { maximumFractionDigits: 3 }).format(v) : c.placeholder;
  }

  // ─── Saisie dans la cellule (comme le classeur P&L) ───────────────────────
  readonly editing = signal<string | null>(null);
  readonly editText = signal('');
  readonly editInvalid = signal(false);
  private editTarget: { r: GridRow; c: GridCell } | null = null;

  startEdit(r: GridRow, c: GridCell): void {
    if (this.editing() === c.key) return;
    if (this.editing()) this.commitEdit();
    const v = this.currentAmount(c);
    this.editTarget = { r, c };
    this.editText.set(v == null ? '' : String(v).replace('.', this.decimalSep()));
    this.editInvalid.set(false);
    this.editing.set(c.key);
    setTimeout(() => {
      const el = (this.host.nativeElement as HTMLElement).querySelector<HTMLInputElement>('input.stmt__input');
      el?.focus();
      el?.select();
    });
  }

  onEditInput(raw: string): void {
    this.editText.set(raw);
    this.editInvalid.set(raw.trim() !== '' && parseAmount(raw) == null);
  }

  /** Entrée valide, Échap annule, Tab valide et passe à la cellule suivante (Maj+Tab : précédente). */
  onEditKeydown(ev: KeyboardEvent, r: GridRow, c: GridCell): void {
    if (ev.key === 'Enter') { ev.preventDefault(); this.commitEdit(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); this.cancelEdit(); }
    else if (ev.key === 'Tab') {
      ev.preventDefault();
      const next = this.neighbour(c, ev.shiftKey ? -1 : 1);
      this.commitEdit();
      if (next) this.startEdit(next.r, next.c);
    }
  }

  commitEdit(): void {
    const t = this.editTarget;
    if (!t || !this.editing()) return;
    const raw = this.editText();
    const amount = parseAmount(raw);
    if (raw.trim() !== '' && amount == null) { this.cancelEdit(); return; }
    this.editing.set(null);
    this.editTarget = null;
    if (amount !== this.currentAmount(t.c)) this.onInput(t.r, t.c, raw);
  }

  cancelEdit(): void {
    this.editing.set(null);
    this.editTarget = null;
    this.editInvalid.set(false);
  }

  private neighbour(c: GridCell, step: 1 | -1): { r: GridRow; c: GridCell } | null {
    const flat = this.rows().filter(x => x.kind === 'line').flatMap(row => row.cells.map(cell => ({ r: row, c: cell })));
    const i = flat.findIndex(x => x.c.key === c.key);
    return i < 0 ? null : flat[i + step] ?? null;
  }

  private decimalSep(): string {
    return (1.5).toLocaleString(this.locale()).charAt(1);
  }


  currentAmount(c: GridCell): number | null {
    const e = this.edits().get(c.key);
    return e ? e.amount : c.saved;
  }

  commentOf(c: GridCell): string | null {
    const e = this.edits().get(c.key);
    return e ? e.comment : c.savedComment;
  }

  // ─── Modifications ────────────────────────────────────────────────────────
  onInput(r: GridRow, c: GridCell, raw: string): void {
    if (!r.lineCode) return;
    this.setEdit({ year: c.year, month: c.month, lineCode: r.lineCode, amount: parseAmount(raw), comment: this.commentOf(c) });
  }

  copyLastActual(r: GridRow): void {
    const d = this.data();
    if (!d || !r.lineCode || !this.sameCurrency()) return;
    const aid = d.aids?.[AID_SALARIES] ?? {};
    const next = new Map(this.edits());
    for (const c of r.cells) {
      const m = d.months.find(x => x.key === c.monthKey);
      const v = aid[c.monthKey];
      if (m?.kind !== 'FORECAST' || v == null) continue;
      next.set(c.key, { year: c.year, month: c.month, lineCode: r.lineCode, amount: round3(Math.abs(v)),
                        comment: this.commentOf(c) });
    }
    this.edits.set(next);
    this.gen.update(g => g + 1);
  }

  openComment(r: GridRow, c: GridCell, ev: MouseEvent): void {
    if (!r.lineCode) return;
    const hostRect = (this.host.nativeElement as HTMLElement).getBoundingClientRect();
    const btn = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const width = 288;
    const left = Math.max(8, Math.min(btn.right - hostRect.left - width, hostRect.width - width - 8));
    this.commentDraft.set(this.commentOf(c) ?? '');
    this.comment.set({
      key: c.key, lineCode: r.lineCode, year: c.year, month: c.month,
      title: `${r.label ?? r.lineCode} — ${monthLabelTitle(c.monthKey, this.locale())}`,
      top: btn.bottom - hostRect.top + 4, left,
    });
  }

  applyComment(): void {
    const ce = this.comment();
    if (!ce) return;
    const cell = this.rows().find(r => r.lineCode === ce.lineCode)?.cells.find(x => x.key === ce.key);
    if (cell) {
      this.setEdit({ year: ce.year, month: ce.month, lineCode: ce.lineCode, amount: this.currentAmount(cell),
                     comment: this.commentDraft().slice(0, 500) });
    }
    this.closeComment();
  }

  closeComment(): void {
    this.comment.set(null);
  }

  toggle(id: string): void {
    this.collapsed.update(s => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  /** Tout réduire : sections et groupes intercompany ; tout développer : rien de replié. */
  setAll(collapse: boolean): void {
    if (!collapse) { this.collapsed.set(new Set()); return; }
    const d = this.data();
    const sections = d ? buildStatementTree(d.lines, d.months.length, { showEmpty: true }).map(n => n.id) : [];
    this.collapsed.set(new Set([...sections, 'IC_IN', 'IC_OUT']));
  }

  cancel(): void {
    this.cancelEdit();
    this.edits.set(new Map());
    this.saveError.set(null);
    this.comment.set(null);
    this.gen.update(g => g + 1);
  }

  save(): void {
    const entries = this.pending();
    if (!entries.length || this.saving()) return;
    this.saving.set(true);
    this.saveError.set(null);
    this.svc.saveManual(entries, this.paysId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.cancelEdit();
          this.toast.success(this.translate.instant('TREASURY_FC.MANUAL.SAVED', { n: entries.length }));
          this.saved.emit();
        },
        error: err => {
          this.saving.set(false);
          const msg = err?.error?.message ?? this.translate.instant('TREASURY_FC.MANUAL.SAVE_ERROR');
          this.saveError.set(msg);
          this.toast.error(msg);
        },
      });
  }

  // ─── Construction ─────────────────────────────────────────────────────────
  private setEdit(e: ManualEntry): void {
    const next = new Map(this.edits());
    next.set(cellKey(e.lineCode, e.year, e.month), e);
    this.edits.set(next);
  }

  private savedOf(lineCode: string, year: number, month: number) {
    const d = this.data();
    const l = this.lineByCode().get(lineCode);
    const i = d?.months.findIndex(m => m.year === year && m.month === month) ?? -1;
    if (!l || i < 0) return undefined;
    return { amount: l.manual[i] ?? null, comment: l.comments[i] ?? null };
  }

  private lineRow(l: ForecastLine, tone: StatementNode['tone'], depth: number, labelKey?: string): GridRow {
    const d = this.data()!;
    const same = this.sameCurrency();
    const sign = l.direction === 'OUT' ? -1 : 1;
    const nf = new Intl.NumberFormat(this.locale(), { maximumFractionDigits: 0 });
    const sym = currencySymbol(d.currency);
    const social = l.code === SOCIAL ? (d.aids?.[AID_SOCIAL] ?? {}) : null;
    const salariesAid = d.aids?.[AID_SALARIES] ?? {};
    const totalsByKey = new Map(d.totals.map(t => [t.month, t]));

    const cells: GridCell[] = d.months.map((m, i) => {
      const saved = l.manual[i] ?? null;
      let placeholder = '';
      if (same) {
        if (l.code === OPENING) {
          const o = totalsByKey.get(m.key)?.opening;
          if (saved == null && o != null) placeholder = nf.format(o);
        } else if (l.auto) {
          // Montant CORE360 seul = valeur affichée − saisie (signée), remis en valeur naturelle.
          const autoSigned = (l.values[i] ?? 0) - (saved == null ? 0 : sign * saved);
          placeholder = nf.format(sign * autoSigned + 0);  // + 0 : jamais « -0 »
        }
      }
      const aid = social?.[m.key];
      return {
        key: cellKey(l.code, m.year, m.month), year: m.year, month: m.month, monthKey: m.key,
        saved, savedComment: l.comments[i] ?? null, placeholder,
        hint: aid != null ? this.translate.instant('TREASURY_FC.MANUAL.PAYSLIP_HINT',
          { amount: `${nf.format(Math.abs(aid))}${sym ? ' ' + sym : ''}` }) : null,
      };
    });

    return {
      id: l.code, kind: 'line', tone, label: translateLineLabel(this.translate, l.code, l.label), labelKey, indent: INDENT[Math.min(depth, 3)],
      collapsible: false, collapsed: false, auto: l.auto, signed: l.direction === 'SIGNED', lineCode: l.code, cells,
      copyLastActual: l.code === SALARIES
        && d.months.some(m => m.kind === 'FORECAST' && salariesAid[m.key] != null),
    };
  }
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}
