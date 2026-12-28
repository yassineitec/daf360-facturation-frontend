import { Component, DestroyRef, TemplateRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Subscription, forkJoin } from 'rxjs';
import { ButtonComponent, ModalService, StatusBadgeComponent } from '@khalilrebhiitec/daf360';
import { PlCatalogueAdminService } from '../pl-catalogue-admin.service';
import {
  PlAmountBasis, PlCostCategoryDto, PlCostLineDto, RevenueLineDto, RevenueMappingDto, RevenueMappingVersionDto,
  RevenueSourceDto, RevenueTargetCode,
} from '../pl-catalogue.model';
import { CategoryLinkChange, PlCategoryLinkBoardComponent } from './pl-category-link-board.component';

/** « Revenus → lignes P&L » (spec 2026-12-23): 14 revenue sources (Tiers / Interco) → revenue rows. */
@Component({
  selector: 'app-pl-revenue-mapping-tab',
  imports: [TranslatePipe, ButtonComponent, StatusBadgeComponent, PlCategoryLinkBoardComponent],
  host: { class: 'flex flex-col gap-4' },
  template: `
    @if (error()) {
      <div class="flex items-center gap-2 rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger">
        <span class="material-symbols-outlined text-[18px]">error</span>{{ error() }}
      </div>
    }
    @if (success()) {
      <div class="flex items-center gap-2 rounded-xl bg-success/10 px-4 py-3 text-sm text-success">
        <span class="material-symbols-outlined text-[18px]">check_circle</span>{{ success() }}
      </div>
    }
    <div class="flex items-center gap-3 flex-wrap">
      @if (mapping(); as m) {
        <daf-badge [label]="('REPORTING.PL_CATALOGUE.CONFIG_STATUS.' + m.configStatus) | translate"
                   [options]="{ variant: badgeVariant(m.configStatus) }" />
      }
      <label class="flex items-center gap-2 text-sm text-neutral-600">
        {{ 'REPORTING.PL_CATALOGUE.AMOUNT_BASIS' | translate }}
        <select class="rounded-lg border border-neutral-300 bg-white px-2 py-1 text-sm"
                [value]="basis()" (change)="onBasisChange($any($event.target).value)">
          <option value="HT">{{ 'REPORTING.PL_CATALOGUE.AMOUNT_BASIS_HT' | translate }}</option>
          <option value="TTC">{{ 'REPORTING.PL_CATALOGUE.AMOUNT_BASIS_TTC' | translate }}</option>
        </select>
      </label>
      <span class="text-sm tabular-nums" [class.text-success]="coverage().ok" [class.text-danger]="!coverage().ok">
        {{ 'REPORTING.PL_CATALOGUE.REVENUE.COVERAGE' | translate: { linked: coverage().linked, total: coverage().total } }}
      </span>
      <span class="flex-1"></span>
      <daf-button [options]="{ variant: 'secondary', iconStart: 'history', label: ('REPORTING.PL_CATALOGUE.HISTORY.BUTTON' | translate) }"
                  (onClick)="openHistory()" />
    </div>

    <p class="text-sm text-neutral-500 max-w-[75ch]">{{ 'REPORTING.PL_CATALOGUE.REVENUE.HELP' | translate }}</p>
    @if (basis() === 'TTC') {
      <p class="text-xs text-neutral-500 max-w-[75ch]">{{ 'REPORTING.PL_CATALOGUE.AMOUNT_BASIS_REVENUE_NOTE' | translate }}</p>
    }

    @if (loading()) {
      <div class="text-sm text-neutral-500">{{ 'REPORTING.PL_CATALOGUE.LINKS.LOADING' | translate }}</div>
    } @else {
      <app-pl-category-link-board
        [categories]="boardSources()"
        [costLines]="boardLines()"
        [links]="links()"
        [groupOf]="groupOf()"
        [badges]="badges()"
        [lineNotes]="lineNotes()"
        leftTitleKey="REPORTING.PL_CATALOGUE.REVENUE.COL_SOURCES"
        rightTitleKey="REPORTING.PL_CATALOGUE.REVENUE.COL_LINES"
        (linkChange)="onLinkChange($event)" />
    }

    <div class="flex items-center gap-3">
      <daf-button [options]="{ variant: 'primary', iconStart: 'save', label: ('REPORTING.PL_CATALOGUE.SAVE_DRAFT' | translate),
                               loading: saving(), disabled: loading() || !coverage().ok || !canSave() }"
                  (onClick)="saveDraft()" />
      @if (dirty()) {
        <daf-button [options]="{ variant: 'ghost', iconStart: 'undo', label: ('REPORTING.PL_CATALOGUE.LINKS.RESET' | translate) }"
                    (onClick)="reset()" />
      }
      @if (mapping()?.configStatus === 'DRAFT' && !dirty()) {
        @if (canApprove()) {
          <daf-button [options]="{ variant: 'secondary', iconStart: 'check_circle', label: ('REPORTING.PL_CATALOGUE.ACTIVATE' | translate), loading: activating() }"
                      (onClick)="activate()" />
        } @else {
          <span class="text-sm text-neutral-500">{{ 'REPORTING.PL_CATALOGUE.APPROVE_PERMISSION_MISSING' | translate }}</span>
        }
      }
    </div>

    <ng-template #historyTpl>
      <div class="flex flex-col gap-2 max-h-[60vh] overflow-y-auto">
        @if (history() === null) {
          <div class="text-sm text-neutral-500">{{ 'REPORTING.PL_CATALOGUE.HISTORY.LOADING' | translate }}</div>
        }
        @for (v of history() ?? []; track v.version) {
          <div class="rounded-lg border border-neutral-200 p-3 text-sm">
            <div class="flex items-center justify-between gap-3">
              <span class="font-semibold">v{{ v.version }} · {{ v.amountBasis ?? 'HT' }}</span>
              <daf-badge [label]="('REPORTING.PL_CATALOGUE.CONFIG_STATUS.' + v.configStatus) | translate"
                         [options]="{ variant: badgeVariant(v.configStatus) }" />
            </div>
            <div class="text-xs text-neutral-400 mt-1">
              {{ 'REPORTING.PL_CATALOGUE.HISTORY.CREATED_BY' | translate }} {{ v.createdBy ?? '—' }} · {{ v.createdAt ?? '—' }}
              @if (v.approvedBy) {
                <br>{{ 'REPORTING.PL_CATALOGUE.HISTORY.APPROVED_BY' | translate }} {{ v.approvedBy }} · {{ v.approvedAt }}
              }
            </div>
          </div>
        } @empty {
          @if (history() !== null) {
            <div class="text-sm text-neutral-500">{{ 'REPORTING.PL_CATALOGUE.HISTORY.EMPTY' | translate }}</div>
          }
        }
      </div>
    </ng-template>
  `,
})
export class PlRevenueMappingTabComponent {
  /** `null` = global default. */
  readonly paysId = input<number | null>(null);
  readonly canApprove = input(false);

  private readonly svc = inject(PlCatalogueAdminService);
  private readonly translate = inject(TranslateService);
  private readonly modals = inject(ModalService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly historyTpl = viewChild.required<TemplateRef<unknown>>('historyTpl');

  readonly sources = signal<RevenueSourceDto[]>([]);
  readonly lines = signal<RevenueLineDto[]>([]);
  readonly mapping = signal<RevenueMappingDto | null>(null);
  readonly links = signal<Record<string, number>>({});
  /** Base des montants du brouillon (HT par défaut), initialisée depuis la version chargée. */
  readonly basis = signal<PlAmountBasis>('HT');
  readonly history = signal<RevenueMappingVersionDto[] | null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly activating = signal(false);
  readonly error = signal<string | null>(null);
  readonly success = signal<string | null>(null);

  /** The board works with numeric line ids: target i ↔ id i + 1, in the server's order. */
  private idOf(code: RevenueTargetCode): number { return this.lines().findIndex(l => l.code === code) + 1; }
  private loadSub?: Subscription;
  private codeOf(id: number): RevenueTargetCode { return this.lines()[id - 1].code; }

  private readonly fr = computed(() => (this.translate.currentLang() ?? 'fr').startsWith('fr'));

  readonly boardSources = computed<PlCostCategoryDto[]>(() =>
    this.sources().map(s => ({ code: s.code, labelFr: this.fr() ? s.labelFr : s.labelEn, labelEn: s.labelEn })));

  readonly boardLines = computed<PlCostLineDto[]>(() =>
    this.lines().map((l, i) => ({
      id: i + 1, code: l.code === 'EXCLUDED' ? 'OUT_OF_PL' : l.code, excelRow: l.excelRow,
      label: this.fr() ? l.labelFr : l.labelEn,
    })));

  readonly groupOf = computed<Record<string, string>>(() => {
    this.fr();
    const tp = this.translate.instant('REPORTING.PL_CATALOGUE.REVENUE.GROUP_TP');
    const ic = this.translate.instant('REPORTING.PL_CATALOGUE.REVENUE.GROUP_IC');
    return Object.fromEntries(this.sources().map(s => [s.code, s.side === 'TP' ? tp : ic]));
  });

  readonly badges = computed<Record<string, string>>(() => {
    this.fr();
    const b = this.translate.instant('REPORTING.PL_CATALOGUE.REVENUE.NEGATIVE_BADGE');
    return Object.fromEntries(this.sources().filter(s => s.negative).map(s => [s.code, b]));
  });

  readonly lineNotes = computed<Record<number, string>>(() => {
    this.fr();
    const note = this.translate.instant('REPORTING.PL_CATALOGUE.REVENUE.NEGATES_NOTE');
    return Object.fromEntries(this.lines().map((l, i) => [i + 1, l.negates ? note : '']).filter(([, n]) => n));
  });

  readonly coverage = computed(() => {
    const links = this.links();
    const linked = this.sources().filter(s => !!links[s.code]).length;
    return { ok: linked === this.sources().length && linked > 0, linked, total: this.sources().length };
  });

  readonly dirty = computed(() => {
    const m = this.mapping();
    if (!m) return false;
    const loaded = this.linksFrom(m);
    const now = this.links();
    return this.basis() !== (m.amountBasis ?? 'HT') || this.sources().some(s => loaded[s.code] !== now[s.code]);
  });

  /** Saving is allowed when dirty, or for a country still inheriting the defaults (to own an identical config). */
  readonly canSave = computed(() =>
    this.dirty() || (this.mapping()?.configStatus === 'DEFAULT' && this.paysId() != null));

  constructor() {
    effect(() => {
      const paysId = this.paysId();
      untracked(() => this.load(paysId));
    });
  }

  private linksFrom(m: RevenueMappingDto): Record<string, number> {
    return Object.fromEntries(
      m.entries.map(e => [e.sourceCode, this.idOf(e.targetLine)] as [string, number]).filter(([, id]) => id > 0));
  }

  load(paysId: number | null): void {
    this.loadSub?.unsubscribe();
    const requested = paysId;
    this.loading.set(true);
    this.error.set(null);
    this.success.set(null);
    this.loadSub = forkJoin({
      sources: this.svc.listRevenueSources(),
      lines: this.svc.listRevenueLines(),
      mapping: this.svc.getRevenueMapping(paysId),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ sources, lines, mapping }) => {
        if (this.stale(requested)) return;
        this.sources.set(sources);
        this.lines.set(lines);
        this.mapping.set(mapping);
        this.links.set(this.linksFrom(mapping));
        this.basis.set(mapping.amountBasis ?? 'HT');
        this.loading.set(false);
      },
      error: err => {
        if (this.stale(requested)) return;
        this.error.set(this.errorMessage(err, 'REPORTING.PL_CATALOGUE.LOAD_ERROR'));
        this.loading.set(false);
      },
    });
  }

  private stale(requested: number | null): boolean { return requested !== this.paysId(); }

  onLinkChange(change: CategoryLinkChange): void {
    this.success.set(null);
    this.links.update(cur => {
      const next = { ...cur };
      if (change.lineId == null) delete next[change.categoryCode];
      else next[change.categoryCode] = change.lineId;
      return next;
    });
  }

  onBasisChange(value: string): void {
    this.success.set(null);
    this.basis.set(value === 'TTC' ? 'TTC' : 'HT');
  }

  reset(): void {
    const m = this.mapping();
    if (m) { this.links.set(this.linksFrom(m)); this.basis.set(m.amountBasis ?? 'HT'); }
    this.error.set(null);
  }

  saveDraft(): void {
    const links = this.links();
    const entries = this.sources().map(s => ({ sourceCode: s.code, targetLine: this.codeOf(links[s.code]) }));
    const requested = this.paysId();
    this.saving.set(true);
    this.error.set(null);
    this.svc.saveRevenueMapping(requested, entries, this.basis()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: m => {
        if (this.stale(requested)) { this.saving.set(false); return; }
        this.mapping.set(m);
        this.links.set(this.linksFrom(m));
        this.basis.set(m.amountBasis ?? 'HT');
        this.saving.set(false);
        this.success.set(this.translate.instant('REPORTING.PL_CATALOGUE.SAVE_SUCCESS'));
      },
      error: err => {
        if (this.stale(requested)) { this.saving.set(false); return; }
        this.error.set(this.errorMessage(err, 'REPORTING.PL_CATALOGUE.SAVE_ERROR'));
        this.saving.set(false);
      },
    });
  }

  activate(): void {
    const m = this.mapping();
    if (!m?.version) return;
    const requested = this.paysId();
    this.activating.set(true);
    this.error.set(null);
    this.svc.activateRevenueMapping(requested, m.version).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: updated => {
        if (this.stale(requested)) { this.activating.set(false); return; }
        this.mapping.set(updated);
        this.links.set(this.linksFrom(updated));
        this.basis.set(updated.amountBasis ?? 'HT');
        this.activating.set(false);
        this.success.set(this.translate.instant('REPORTING.PL_CATALOGUE.ACTIVATE_SUCCESS'));
      },
      error: err => {
        if (this.stale(requested)) { this.activating.set(false); return; }
        this.error.set(this.errorMessage(err, 'REPORTING.PL_CATALOGUE.ACTIVATE_ERROR'));
        this.activating.set(false);
      },
    });
  }

  openHistory(): void {
    const requested = this.paysId();
    this.history.set(null);
    this.svc.getRevenueMappingHistory(requested).pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: v => { if (!this.stale(requested)) this.history.set(v); },
        error: () => { if (!this.stale(requested)) this.history.set([]); },
      });
    this.modals.open({
      title: this.translate.instant('REPORTING.PL_CATALOGUE.HISTORY.TITLE'),
      size: 'lg',
      body: this.historyTpl(),
      buttons: [{ label: this.translate.instant('REPORTING.DETAIL.CLOSE'), variant: 'secondary', action: r => r.close() }],
    });
  }

  badgeVariant(status: string): 'success' | 'neutral' | 'warning' {
    if (status === 'ACTIVE') return 'success';
    if (status === 'DRAFT') return 'warning';
    return 'neutral';
  }

  private errorMessage(err: unknown, fallbackKey: string): string {
    const body = (err as { error?: { detail?: string; rule?: string } } | undefined)?.error;
    if (body?.rule === 'RG_PL_CATALOGUE_SELF_APPROVAL') {
      return this.translate.instant('REPORTING.PL_CATALOGUE.SELF_APPROVAL_ERROR');
    }
    return body?.detail ?? this.translate.instant(fallbackKey);
  }
}
