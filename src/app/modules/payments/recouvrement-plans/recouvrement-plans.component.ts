import { Component, DestroyRef, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { catchError, forkJoin, map, of } from 'rxjs';
import {
  ButtonComponent, DafCellDirective, DataTableComponent, PageComponent, PageHeaderComponent, SearchToolbarComponent,
  SelectComponent,
} from '@khalilrebhiitec/daf360';
import type { SelectOption, TableColumn, TableConfig, TableRow } from '@khalilrebhiitec/daf360';

import { PaymentPlanService } from './payment-plan.service';
import type { PaymentPlanDto } from './payment-plan.model';
import {
  instalmentStatusView, nextDueInstalment, paidCount, planListEntity, planListOutcome, planStatusCounts, planStatusView,
} from './payment-plan.logic';
import type { PlanListResult } from './payment-plan.logic';
import { scopedEntities } from '../recouvrement-provisions/provision.logic';
import { formatDate } from '../payments-display';
import { formatNativeAmount, serverMessage } from '../recouvrement-format';
import { AffaireService } from '../../affaires/affaire.service';
import type { PaysRefDto } from '../../affaires/affaire.model';
import { ClientService } from '../../clients/client.service';
import { HeaderPaysService } from '../../../core/header-pays.service';
import { injectFlagEntity } from '../../../core/flag-entity';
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
 * de paiement »). `GET /recouvrement/payment-plans?paysId=` n'accepte qu'UNE entité.
 *
 * Entité : UNE à la fois, comme les indicateurs, les provisions et l'import — mêmes entités proposées
 * (`scopedEntities` : les entités ARX du périmètre de l'utilisateur), même entité par défaut (drapeaux
 * de la barre, sinon celle de l'utilisateur), même sélecteur pour qui en a plusieurs. Seule l'entité
 * retenue est interrogée (`planListEntity`) ; si le serveur la refuse quand même (403), elle est
 * ignorée sans message d'erreur (`planListOutcome`) ; toute autre erreur s'affiche. Puces de statut
 * filtrées ici.
 */
@Component({
  selector: 'app-recouvrement-plans',
  imports: [
    TranslatePipe, PageComponent, PageHeaderComponent, ButtonComponent, DataTableComponent, DafCellDirective,
    SearchToolbarComponent, SelectComponent,
  ],
  host: { class: 'block' },
  templateUrl: './recouvrement-plans.component.html',
})
export class RecouvrementPlansComponent implements OnInit {
  private readonly svc        = inject(PaymentPlanService);
  private readonly affaireSvc = inject(AffaireService);
  private readonly clientSvc  = inject(ClientService);
  private readonly header     = inject(HeaderPaysService);
  private readonly translate  = inject(TranslateService);
  private readonly userStore  = inject(UserStore);
  private readonly router     = inject(Router);
  private readonly route      = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  readonly firstLoad = signal(true);
  readonly loading   = signal(false);
  readonly error     = signal<string | null>(null);
  /** L'entité affichée a été refusée par le serveur (403) : liste vide, sans message d'erreur. */
  readonly forbidden = signal(false);
  readonly plans     = signal<PaymentPlanDto[]>([]);
  readonly search    = signal('');
  /** Statut filtré ; '' = tous. */
  readonly filter    = signal('');
  readonly statuses  = STATUSES;

  readonly canOpenDetail = computed(() => {
    this.userStore.permissions();
    return DETAIL_PERMISSIONS.some(p => this.userStore.hasPermission(p));
  });

  // ── Entité ────────────────────────────────────────────────────────────────
  private readonly arx        = signal<PaysRefDto[]>([]);
  private readonly ownPaysId  = signal(0);
  /** L'entité des drapeaux (un coché → lui ; aucun → celle de l'utilisateur ; plusieurs → la sienne ou la 1re). */
  private readonly flagEntity = injectFlagEntity(this.ownPaysId);
  readonly paysId = signal<number | null>(null);
  /** Entités et entité de l'utilisateur connues (fin de `ngOnInit`). */
  private ready = false;
  /** Rang du dernier chargement : la réponse tardive d'une entité quittée est ignorée. */
  private loadSeq = 0;

  /** Entités proposées : les mêmes que les indicateurs, les provisions et l'import. */
  readonly entities = computed(() => scopedEntities(this.arx(), this.header.headerPaysIds()));
  readonly entityOptions = computed<SelectOption[]>(() => {
    const en = this.translate.currentLang() === 'en';
    return this.entities().map(p => ({ value: String(p.id), label: `${(en && p.englishLabel) || p.frenchLabel} (${p.isoCode})` }));
  });

  /** Drapeaux changés : on passe à la nouvelle entité si elle est proposée. */
  private readonly followFlags = effect(() => {
    const preferred = this.flagEntity();
    untracked(() => {
      if (!this.ready || preferred <= 0) return;
      const next = planListEntity(this.entities().map(e => e.id), [preferred]);
      if (next === preferred && next !== this.paysId()) this.selectEntity(next);
    });
  });

  /**
   * Périmètre connu après le premier choix (le sélecteur de la barre répond après les entités) :
   * l'entité est gardée si elle reste proposée, sinon la règle en reprend une qui l'est.
   */
  private readonly followScope = effect(() => {
    const ids = this.entities().map(e => e.id);
    untracked(() => {
      if (!this.ready) return;
      const current = this.paysId();
      const next = planListEntity(ids, [current, this.flagEntity(), this.ownPaysId()]);
      if (next !== current) this.selectEntity(next);
    });
  });

  ngOnInit(): void {
    forkJoin({ arx: this.affaireSvc.getArxEntities(), me: this.clientSvc.getMyPays() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ arx, me }) => {
        this.arx.set(arx ?? []);
        this.ownPaysId.set(me ?? 0);
        this.ready = true;
        this.selectEntity(planListEntity(this.entities().map(e => e.id), [this.flagEntity(), me]));
      });
  }

  onEntityChange(values: string[]): void {
    const id = Number(values[values.length - 1]);
    if (Number.isInteger(id) && id > 0 && id !== this.paysId()) this.selectEntity(id);
  }

  private selectEntity(id: number | null): void {
    this.paysId.set(id);
    this.plans.set([]);
    this.load();
  }

  load(): void {
    if (!this.ready) return;
    const paysId = this.paysId();
    const seq = ++this.loadSeq;
    this.error.set(null);
    this.forbidden.set(false);
    if (paysId == null) {
      this.loading.set(false);
      this.firstLoad.set(false);
      this.error.set(this.translate.instant('RECOUVREMENT.PLANS_LIST.NO_ENTITY'));
      return;
    }
    this.loading.set(true);
    this.svc.list(paysId).pipe(
      map((plans): PlanListResult<PaymentPlanDto> => ({ paysId, plans })),
      catchError((error: unknown) => of<PlanListResult<PaymentPlanDto>>({ paysId, error })),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(result => {
      if (seq !== this.loadSeq) return;
      const out = planListOutcome([result]);
      this.plans.set(out.plans);
      this.forbidden.set(out.forbidden.length > 0);
      this.error.set(out.errors.length
        ? serverMessage(out.errors[0], this.translate.instant('RECOUVREMENT.PLANS_LIST.LOAD_ERROR'))
        : null);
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
      // 403 : pas d'erreur, mais un vide honnête (« hors de votre périmètre », pas « aucun plan »).
      emptyMessage: this.translate.instant(this.forbidden() ? 'RECOUVREMENT.PLANS_LIST.EMPTY_FORBIDDEN' : 'RECOUVREMENT.PLANS_LIST.EMPTY'),
      ...tableTools(this.translate),
    };
  });

  openInvoice(invoiceId: number): void {
    this.router.navigate(['..', invoiceId], { relativeTo: this.route, queryParams: { tab: 'plan' } });
  }
}
