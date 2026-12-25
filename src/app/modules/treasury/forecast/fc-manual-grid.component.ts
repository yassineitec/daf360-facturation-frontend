import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal, untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { TreasuryForecastService } from './forecast.service';
import type { ForecastLine, ForecastMonthKind, ManualEntry, TreasuryForecast } from './forecast.model';
import { StatementNode, buildStatementTree } from './forecast-tree';
import { currencySymbol, monthLabelTitle } from './forecast-format';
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

const KIND_CLS: Record<ForecastMonthKind, string> = {
  ACTUAL:   'bg-[var(--fc-surface-container)] text-[var(--fc-inverse-surface)]',
  CURRENT:  'bg-[var(--fc-warning-soft)] text-[var(--fc-warning)]',
  FORECAST: 'bg-[var(--fc-primary-container)]/50 text-[var(--fc-on-primary-container)]',
};

/**
 * Onglet « Saisie manuelle » : une cellule par ligne de l'Excel et par mois affiché, en
 * devise de l'entité et en valeur naturelle (positive dans le sens de la ligne ; signée pour
 * l'ouverture et les lignes non opérationnelles). Sur une ligne auto, la saisie est un
 * ajustement ajouté au montant CORE360 (affiché en placeholder).
 *
 * Les modifications restent locales jusqu'à « Enregistrer » (lot `PUT manual-entries`) ;
 * `saved` demande alors à la page de recharger le prévisionnel.
 */
@Component({
  selector: 'app-fc-manual-grid',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block relative min-w-0' },
  template: `
    <section class="bg-[var(--fc-surface-lowest)] rounded-xl border border-[var(--fc-outline-variant)]/30 shadow-sm overflow-hidden">
      <div class="p-5 border-b border-[var(--fc-outline-variant)]/30 flex flex-col lg:flex-row lg:items-start justify-between gap-3">
        <div class="min-w-0">
          <h2 class="text-[16px] leading-6 font-semibold text-[var(--fc-on-surface)]">{{ 'TREASURY_FC.MANUAL.TITLE' | translate }}</h2>
          <p class="text-[12px] leading-4 text-[var(--fc-on-surface-variant)] max-w-3xl">
            {{ 'TREASURY_FC.MANUAL.HINT' | translate: { currency: entityCurrency() } }}
          </p>
          @if (!sameCurrency()) {
            <p class="mt-1 text-[12px] leading-4 text-[var(--fc-warning)] flex items-center gap-1">
              <span class="material-symbols-outlined text-[16px]">currency_exchange</span>
              {{ 'TREASURY_FC.MANUAL.OTHER_CURRENCY' | translate: { entity: entityCurrency(), display: data()?.currency } }}
            </p>
          }
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <button type="button" class="fc-tbtn" (click)="setAllIc(false)">{{ 'TREASURY_FC.TABLE.EXPAND_ALL' | translate }}</button>
          <button type="button" class="fc-tbtn" (click)="setAllIc(true)">{{ 'TREASURY_FC.TABLE.COLLAPSE_ALL' | translate }}</button>
        </div>
      </div>

      <div class="overflow-x-auto">
        <table class="fc-mg w-full text-left border-collapse min-w-[1000px] tabular-nums">
          <thead>
            <tr class="border-b border-[var(--fc-outline-variant)]/40">
              <th class="fc-sticky py-3 px-4 text-[11px] leading-[14px] tracking-[0.05em] font-bold text-[var(--fc-on-surface-variant)] uppercase w-80 min-w-[18rem]">
                {{ 'TREASURY_FC.TABLE.HEADING' | translate }}
              </th>
              @for (m of monthHeads(); track m.key) {
                <th class="py-2 px-2 text-right align-bottom whitespace-nowrap min-w-[8.5rem]">
                  <span class="inline-flex mb-1 px-1.5 py-0.5 rounded-full text-[10px] leading-3 font-bold" [class]="m.cls">{{ m.kindKey | translate }}</span><br>
                  <span class="text-[11px] leading-[14px] tracking-[0.05em] font-bold text-[var(--fc-on-surface-variant)] uppercase">{{ m.label }}</span>
                </th>
              }
            </tr>
          </thead>
          <tbody class="text-[12px] leading-4">
            @for (r of rows(); track r.id + ':' + gen()) {
              @if (r.kind === 'line') {
                <tr class="r-line" [class.r-opening]="r.lineCode === OPENING">
                  <td class="fc-sticky px-4 py-1.5" [class]="r.indent">
                    <div class="flex items-center gap-2 flex-wrap">
                      <span>{{ r.labelKey ? (r.labelKey | translate) : r.label }}</span>
                      @if (r.auto) {
                        <span class="px-1.5 py-0.5 rounded-full text-[10px] leading-3 font-bold bg-[var(--fc-surface-container)] text-[var(--fc-inverse-surface)]"
                              [attr.title]="'TREASURY_FC.MANUAL.ADJUSTMENT_HINT' | translate">{{ 'TREASURY_FC.MANUAL.ADJUSTMENT' | translate }}</span>
                      }
                      @if (r.signed) {
                        <span class="material-symbols-outlined text-[14px] text-[var(--fc-outline)]"
                              [attr.title]="'TREASURY_FC.MANUAL.SIGNED_HINT' | translate">exposure</span>
                      }
                    </div>
                    @if (r.copyLastActual) {
                      <button type="button" class="mt-1 inline-flex items-center gap-1 text-[11px] leading-[14px] font-semibold text-[var(--fc-primary)] hover:underline disabled:opacity-50 disabled:no-underline disabled:cursor-not-allowed"
                              [disabled]="!sameCurrency()"
                              [attr.title]="sameCurrency() ? ('TREASURY_FC.MANUAL.COPY_LAST_ACTUAL_HINT' | translate) : ('TREASURY_FC.MANUAL.AID_OTHER_CURRENCY' | translate)"
                              (click)="copyLastActual(r)">
                        <span class="material-symbols-outlined text-[14px]">content_copy</span>
                        {{ 'TREASURY_FC.MANUAL.COPY_LAST_ACTUAL' | translate }}
                      </button>
                    }
                  </td>
                  @for (c of r.cells; track c.key) {
                    <td class="px-2 py-1 align-top" [class.fc-dirty]="dirtyKeys().has(c.key)">
                      <div class="flex items-center gap-1">
                        <input type="number" step="0.001" class="fc-input" [value]="initialValue(c)"
                               [placeholder]="c.placeholder" [attr.aria-label]="(r.label ?? '') + ' ' + c.monthKey"
                               (input)="onInput(r, c, $any($event.target).value)" />
                        <button type="button" class="fc-cmt" [class.fc-cmt-on]="!!commentOf(c)"
                                [disabled]="currentAmount(c) == null"
                                [attr.title]="commentOf(c) || ((currentAmount(c) == null ? 'TREASURY_FC.MANUAL.COMMENT_NEEDS_AMOUNT' : 'TREASURY_FC.MANUAL.COMMENT') | translate)"
                                (click)="openComment(r, c, $event)">
                          <span class="material-symbols-outlined text-[16px]">{{ commentOf(c) ? 'chat' : 'add_comment' }}</span>
                        </button>
                      </div>
                      @if (c.hint) {
                        <div class="mt-0.5 text-[10px] leading-3 text-[var(--fc-on-surface-variant)] text-right pr-6">{{ c.hint }}</div>
                      }
                    </td>
                  }
                </tr>
              } @else {
                <tr [class]="'r-' + r.kind + ' t-' + r.tone" [class.cursor-pointer]="r.collapsible"
                    (click)="r.collapsible && toggle(r.id)">
                  <td class="fc-sticky px-4" [class]="r.indent + (r.kind === 'section' ? ' py-2.5' : ' py-2')">
                    <span class="flex items-center gap-2">
                      @if (r.collapsible) {
                        <span class="material-symbols-outlined text-[18px] transition-transform"
                              [style.transform]="r.collapsed ? 'rotate(-90deg)' : null">expand_more</span>
                      }
                      {{ r.labelKey ? (r.labelKey | translate) : r.label }}
                    </span>
                  </td>
                  <td [attr.colspan]="monthHeads().length"></td>
                </tr>
              }
            }
          </tbody>
        </table>
      </div>
    </section>

    @if (comment(); as ce) {
      <div class="fixed inset-0 z-40" (click)="closeComment()"></div>
      <div class="absolute z-50 w-72 rounded-xl border border-[var(--fc-outline-variant)]/50 bg-[var(--fc-surface-lowest)] shadow-xl p-3"
           [style.top.px]="ce.top" [style.left.px]="ce.left" role="dialog">
        <div class="text-[12px] leading-4 font-semibold text-[var(--fc-on-surface)] mb-2">{{ ce.title }}</div>
        <textarea class="w-full h-24 rounded-lg border border-[var(--fc-outline-variant)] p-2 text-[12px] leading-4 resize-none
                         focus:outline-none focus:ring-2 focus:ring-[var(--fc-primary)]/30"
                  maxlength="500" [value]="commentDraft()" (input)="commentDraft.set($any($event.target).value)"
                  [attr.aria-label]="'TREASURY_FC.MANUAL.COMMENT' | translate"></textarea>
        <div class="flex items-center justify-between mt-2">
          <span class="text-[10px] text-[var(--fc-on-surface-variant)]">{{ commentDraft().length }}/500</span>
          <div class="flex gap-2">
            <button type="button" class="fc-tbtn" (click)="closeComment()">{{ 'TREASURY_FC.MANUAL.CANCEL' | translate }}</button>
            <button type="button" class="fc-pbtn" (click)="applyComment()">{{ 'TREASURY_FC.MANUAL.OK' | translate }}</button>
          </div>
        </div>
      </div>
    }

    @if (pending().length || saving() || saveError()) {
      <div class="sticky bottom-0 z-30 mt-3 rounded-xl border border-[var(--fc-outline-variant)]/40 bg-[var(--fc-surface-lowest)]/95
                  backdrop-blur shadow-lg px-4 py-3 flex flex-wrap items-center gap-3">
        <span class="material-symbols-outlined text-[20px] text-[var(--fc-primary)]">edit_note</span>
        <span class="text-[13px] font-semibold text-[var(--fc-on-surface)]">
          {{ 'TREASURY_FC.MANUAL.CHANGES' | translate: { n: pending().length } }}
        </span>
        @if (saveError()) {
          <span class="text-[12px] text-[var(--fc-error)] flex items-center gap-1">
            <span class="material-symbols-outlined text-[16px]">error</span>{{ saveError() }}
          </span>
        }
        <span class="flex-1"></span>
        <button type="button" class="fc-tbtn" [disabled]="saving()" (click)="cancel()">{{ 'TREASURY_FC.MANUAL.CANCEL' | translate }}</button>
        <button type="button" class="fc-pbtn" [disabled]="saving() || !pending().length" (click)="save()">
          @if (saving()) { <span class="material-symbols-outlined animate-spin text-[16px]">progress_activity</span> }
          {{ 'TREASURY_FC.MANUAL.SAVE' | translate }}
        </button>
      </div>
    }
  `,
  styles: [`
    .fc-tbtn {
      display: inline-flex; align-items: center; gap: .375rem;
      padding: .375rem .75rem; border-radius: .5rem;
      background: var(--fc-surface-low); color: var(--fc-on-surface);
      font-size: 12px; line-height: 16px; font-weight: 500;
    }
    .fc-tbtn:hover:not(:disabled) { background: var(--fc-surface-container); }
    .fc-pbtn {
      display: inline-flex; align-items: center; gap: .375rem;
      padding: .375rem .9rem; border-radius: .5rem;
      background: var(--fc-primary); color: var(--fc-on-primary);
      font-size: 12px; line-height: 16px; font-weight: 700;
    }
    .fc-pbtn:hover:not(:disabled) { filter: brightness(1.08); }
    .fc-tbtn:disabled, .fc-pbtn:disabled { opacity: .5; cursor: not-allowed; }

    .fc-mg tbody tr + tr td { border-top: 1px solid color-mix(in srgb, var(--fc-outline-variant) 20%, transparent); }
    .fc-sticky { position: sticky; left: 0; z-index: 10; }
    thead th { background: var(--fc-surface-low); }
    td { background: var(--fc-surface-lowest, #fff); }
    .r-line td.fc-sticky { color: var(--fc-on-surface-variant); }
    .r-opening td { background: color-mix(in srgb, var(--fc-inverse-surface) 5%, white); }
    .r-opening td.fc-sticky { color: var(--fc-on-surface); font-weight: 700; }
    .r-section td { font-weight: 700; }
    .r-section.t-in td    { background: color-mix(in srgb, var(--fc-secondary-container) 20%, white); color: var(--fc-secondary); }
    .r-section.t-out td   { background: color-mix(in srgb, var(--fc-warning-soft) 70%, white); color: #744800; }
    .r-section.t-nonop td { background: color-mix(in srgb, var(--fc-error-container) 30%, white); color: #93000a; }
    .r-group td { background: color-mix(in srgb, var(--fc-surface-low) 40%, white); font-weight: 600; color: var(--fc-on-surface); }
    .r-sub td   { font-weight: 500; color: var(--fc-on-surface); font-size: 11.5px; }
    td.fc-dirty { background: color-mix(in srgb, var(--fc-primary-container) 18%, white); }

    .fc-input {
      width: 100%; min-width: 0; height: 1.875rem;
      padding: 0 .5rem; border-radius: .5rem; text-align: right;
      border: 1px solid color-mix(in srgb, var(--fc-outline-variant) 70%, transparent);
      background: var(--fc-surface-lowest, #fff); color: var(--fc-on-surface);
      font-size: 12px; font-variant-numeric: tabular-nums;
      -moz-appearance: textfield; appearance: textfield;
    }
    .fc-input::-webkit-outer-spin-button, .fc-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
    .fc-input::placeholder { color: var(--fc-outline); font-style: italic; }
    .fc-input:focus { outline: none; border-color: var(--fc-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--fc-primary) 20%, transparent); }

    .fc-cmt { flex-shrink: 0; width: 1.25rem; display: inline-flex; justify-content: center;
              color: var(--fc-outline); opacity: 0; transition: opacity .15s; cursor: pointer; }
    td:hover .fc-cmt, td:focus-within .fc-cmt, .fc-cmt-on { opacity: 1; }
    .fc-cmt-on { color: var(--fc-warning); }
    .fc-cmt:disabled { cursor: not-allowed; opacity: 0; }
    td:hover .fc-cmt:disabled { opacity: .35; }
  `],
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
    kindKey: `TREASURY_FC.MONTH_KIND.${m.kind}`, cls: KIND_CLS[m.kind] ?? KIND_CLS.FORECAST,
  })));

  private readonly lineByCode = computed(() => new Map((this.data()?.lines ?? []).map(l => [l.code, l])));

  /** Valeurs des champs au moment de leur (re)création : la frappe ne réécrit pas le champ. */
  private readonly snapshot = computed(() => {
    this.gen();
    return untracked(() => new Map(this.edits()));
  });

  readonly pending = computed(() => toEntries([...this.edits().values()], e => this.savedOf(e.lineCode, e.year, e.month)));
  readonly dirtyKeys = computed(() => new Set(this.pending().map(e => cellKey(e.lineCode, e.year, e.month))));

  readonly rows = computed<GridRow[]>(() => {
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
      const collapsible = node.level === 1 && promoted.length > 0 && promoted.every(k => k.level === 3)
        && (node.id === 'IC_IN' || node.id === 'IC_OUT');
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
      this.comment.set(null);
      this.saveError.set(null);
      this.gen.update(g => g + 1);
    });
  });

  // ─── Lecture des cellules ─────────────────────────────────────────────────
  initialValue(c: GridCell): string {
    const e = this.snapshot().get(c.key);
    const v = e ? e.amount : c.saved;
    return v == null ? '' : String(v);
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

  setAllIc(collapse: boolean): void {
    this.collapsed.set(collapse ? new Set(['IC_IN', 'IC_OUT']) : new Set());
  }

  cancel(): void {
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
      id: l.code, kind: 'line', tone, label: l.label, labelKey, indent: INDENT[Math.min(depth, 3)],
      collapsible: false, collapsed: false, auto: l.auto, signed: l.direction === 'SIGNED', lineCode: l.code, cells,
      copyLastActual: l.code === SALARIES
        && d.months.some(m => m.kind === 'FORECAST' && salariesAid[m.key] != null),
    };
  }
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}
