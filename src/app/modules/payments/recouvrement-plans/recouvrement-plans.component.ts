import { Component, DestroyRef, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { catchError, forkJoin, of, switchMap } from 'rxjs';
import {
  ButtonComponent, DafCellDirective, DataTableComponent, PageComponent, PageHeaderComponent, SearchToolbarComponent,
} from '@khalilrebhiitec/daf360';
import type { TableColumn, TableConfig, TableRow } from '@khalilrebhiitec/daf360';

import { PaymentPlanService } from './payment-plan.service';
import type { PaymentPlanDto } from './payment-plan.model';
import {
  instalmentStatusView, mergePlans, nextDueInstalment, paidCount, planListPaysIds, planStatusCounts, planStatusView,
} from './payment-plan.logic';
import { scopedEntities } from '../recouvrement-provisions/provision.logic';
import { formatDate } from '../payments-display';
import { formatNativeAmount } from '../recouvrement-format';
import { AffaireService } from '../../affaires/affaire.service';
import { HeaderPaysService } from '../../../core/header-pays.service';
import { UserStore } from '../../../core/user.store';
import { searchTableRows, tableTools } from '../../../shared/table-tools';

/** Ouvrir la fiche de recouvrement d'une facture (route `:id`, payments.routes.ts). */
const DETAIL_PERMISSIONS = [
  'FACT_VIEW_PAYMENT', 'FACT_MANAGE_PAYMENT', 'FACT_VIEW_RECOUVREMENT_QUEUE', 'FACT_MANAGE_PAYMENT_PLAN',
  'FACT_APPROVE_CONTENTIOUS_RH', 'FACT_APPROVE_CONTENTIOUS_CD', 'FACT_APPROVE_WRITE_OFF',
];

const STATUSES = ['ACTIVE', 'BROKEN', 'COMPLETED', 'CANCELLED'] as const;

/**
 * Plans de paiement des entités — `/finance/recouvrement/plans` (F.06 phase 2, WP2F.3).
 *
 * Lecture seule : les plans se consignent et s'annulent sur la fiche de la facture (onglet « Plan
 * de paiement »). `GET /recouvrement/payment-plans?paysId=` n'accepte qu'UNE entité : l'écran
 * interroge chaque entité des drapeaux cochés (sinon les entités ARX du périmètre de la barre) et
 * fusionne ; une entité refusée (403) est simplement ignorée. Puces de statut filtrées ici.
 */
@Component({
  selector: 'app-recouvrement-plans',
  imports: [
    TranslatePipe, PageComponent, PageHeaderComponent, ButtonComponent, DataTableComponent, DafCellDirective,
    SearchToolbarComponent,
  ],
  host: { class: 'block' },
  templateUrl: './recouvrement-plans.component.html',
})
export class RecouvrementPlansComponent implements OnInit {
  private readonly svc        = inject(PaymentPlanService);
  private readonly affaireSvc = inject(AffaireService);
  private readonly header     = inject(HeaderPaysService);
  private readonly translate  = inject(TranslateService);
  private readonly userStore  = inject(UserStore);
  private readonly router     = inject(Router);
  private readonly route      = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  private loadedPaysKey: string | undefined;

  readonly firstLoad = signal(true);
  readonly loading   = signal(false);
  readonly error     = signal<string | null>(null);
  readonly plans     = signal<PaymentPlanDto[]>([]);
  readonly search    = signal('');
  /** Statut filtré ; '' = tous. */
  readonly filter    = signal('');
  readonly statuses  = STATUSES;

  readonly canOpenDetail = computed(() => {
    this.userStore.permissions();
    return DETAIL_PERMISSIONS.some(p => this.userStore.hasPermission(p));
  });

  /** Changement de drapeau : recharger. */
  private readonly followHeaderCountry = effect(() => {
    const key = this.header.paysList() ?? '';
    untracked(() => {
      if (key === this.loadedPaysKey) return;
      this.loadedPaysKey = key;
      this.load();
    });
  });

  ngOnInit(): void {
    this.loadedPaysKey = this.header.paysList() ?? '';
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.affaireSvc.getArxEntities().pipe(
      switchMap(arx => {
        const scope = scopedEntities(arx ?? [], this.header.headerPaysIds()).map(e => e.id);
        const ids = planListPaysIds(this.header.paysList() ?? null, scope);
        return forkJoin(ids.map(id => this.svc.list(id).pipe(catchError(() => of(null)))));
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(lists => {
      const ok = lists.filter((l): l is PaymentPlanDto[] => l != null);
      this.plans.set(mergePlans(ok));
      this.error.set(ok.length ? null : this.translate.instant('RECOUVREMENT.PLANS_LIST.LOAD_ERROR'));
      this.loading.set(false);
      this.firstLoad.set(false);
    });
  }

  readonly counts = computed(() => planStatusCounts(this.plans()));

  readonly chips = computed(() => {
    this.translate.currentLang();
    const counts = this.counts();
    return STATUSES.map(s => ({ code: s, label: this.translate.instant(planStatusView(s).key), count: counts[s] ?? 0 }));
  });

  toggleFilter(code: string): void {
    this.filter.set(this.filter() === code ? '' : code);
  }

  // ── Tableau ───────────────────────────────────────────────────────────────

  readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const src = (row: TableRow) => row['_source'] as PaymentPlanDto;
    return [
      { key: 'invoice',   label: t('RECOUVREMENT.PLANS_LIST.COL_INVOICE'),   type: 'custom', sortable: true,
        sortAccessor: row => row['invoice'] as string },
      { key: 'status',    label: t('RECOUVREMENT.PLAN.COL_STATUS'),          type: 'custom', sortable: true,
        sortAccessor: row => STATUSES.indexOf(String(src(row).status).toUpperCase() as typeof STATUSES[number]) },
      { key: 'next',      label: t('RECOUVREMENT.PLANS_LIST.COL_NEXT'),      type: 'custom', sortable: true,
        sortAccessor: row => (row['_nextIso'] as string) || null },
      { key: 'progress',  label: t('RECOUVREMENT.PLANS_LIST.COL_PROGRESS'),  type: 'text' },
      { key: 'total',     label: t('RECOUVREMENT.PLAN.TOTAL'),               type: 'text', align: 'right', sortable: true,
        sortAccessor: row => src(row).totalAmount },
      { key: 'allocated', label: t('RECOUVREMENT.PLAN.ALLOCATED'),           type: 'text', align: 'right', sortable: true,
        sortAccessor: row => src(row).allocatedAmount },
      { key: 'remaining', label: t('RECOUVREMENT.PLAN.REMAINING'),           type: 'text', align: 'right', sortable: true,
        sortAccessor: row => src(row).remainingAmount },
      { key: 'created',   label: t('RECOUVREMENT.PLANS_LIST.COL_CREATED'),   type: 'text', sortable: true,
        sortAccessor: row => src(row).createdAt },
    ];
  });

  readonly rows = computed<TableRow[]>(() => {
    const lang = this.translate.currentLang();
    const filter = this.filter();
    return this.plans()
      .filter(p => !filter || (p.status ?? '').toUpperCase() === filter)
      .map(p => {
        const status = planStatusView(p.status);
        const next = nextDueInstalment(p.instalments ?? []);
        const nextView = next ? instalmentStatusView(next) : null;
        return {
          id: p.id,
          _source: p,
          _invoiceId: p.invoiceId,
          invoice: p.invoiceNumber ?? `#${p.invoiceId}`,
          _statusLabel: status.key ? this.translate.instant(status.key) : (p.status ?? ''),
          _statusChip: status.chip,
          _statusIcon: status.icon,
          _next: next && (p.status ?? '').toUpperCase() === 'ACTIVE' ? formatDate(next.dueDate, lang) : '',
          _nextIso: next?.dueDate ?? '',
          _nextChip: nextView && (p.status ?? '').toUpperCase() === 'ACTIVE' && nextView.key.endsWith('MISSED') ? nextView.chip : '',
          progress: this.translate.instant('RECOUVREMENT.PLAN.PROGRESS', { paid: paidCount(p.instalments ?? []), total: (p.instalments ?? []).length }),
          total: formatNativeAmount(p.totalAmount, p.currency, lang),
          allocated: formatNativeAmount(p.allocatedAmount, p.currency, lang),
          remaining: formatNativeAmount(p.remainingAmount, p.currency, lang),
          created: [formatDate(p.createdAt, lang), p.createdByName?.trim()].filter(Boolean).join(' · '),
        };
      });
  });

  readonly filteredRows = computed(() => searchTableRows(this.rows(), this.columns()
    .filter(c => c.key === 'invoice' || c.key === 'created')
    .map((c): TableColumn => ({ ...c, sortAccessor: undefined })), this.search()));

  readonly tableConfig = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      showHeader: false,
      hoverable: false,
      loading: this.loading(),
      emptyMessage: this.translate.instant('RECOUVREMENT.PLANS_LIST.EMPTY'),
      ...tableTools(this.translate),
    };
  });

  openInvoice(invoiceId: number): void {
    this.router.navigate(['..', invoiceId], { relativeTo: this.route, queryParams: { tab: 'plan' } });
  }
}
