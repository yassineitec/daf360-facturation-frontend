import { Component, DestroyRef, OnInit, WritableSignal, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { forkJoin } from 'rxjs';
import {
  ButtonComponent, ChipGroupComponent, FormFieldComponent, MetricCardComponent, PageComponent, PageHeaderComponent,
  SectionCardComponent, SelectComponent, SkeletonComponent,
} from '@khalilrebhiitec/daf360';
import type { ChipOption, MetricCardOptions, MetricDelta, SelectOption } from '@khalilrebhiitec/daf360';

import { RecouvrementReportsService } from './recouvrement-reports.service';
import type { AccountingExportKind, RecouvrementKpiDto } from './kpi.model';
import {
  currentMonthRange, defaultKpiPeriod, exportFileName, exportParams, exportRangeError, kpiDefinition, kpiFigures,
  kpiPeriodError, kpiRateHintKey, kpiSections, previousMonthRange,
} from './kpi.logic';
import { McrCardComponent } from '../recouvrement-mcr/mcr-card.component';
import { mcrFocusFromParams } from '../recouvrement-mcr/mcr.logic';
import { AgingDistributionSectionComponent } from '../payments-dashboard/aging-distribution-section.component';
import { pickEntity, scopedEntities, PROVISION_READ_PERMISSIONS } from '../recouvrement-provisions/provision.logic';
import { RECEIPT_CHANNELS } from '../recouvrement-receipts/receipt.model';
import { serverMessage } from '../recouvrement-format';
import { formatDate } from '../payments-display';
import { AffaireService } from '../../affaires/affaire.service';
import type { PaysRefDto } from '../../affaires/affaire.model';
import { ClientService } from '../../clients/client.service';
import { HeaderPaysService } from '../../../core/header-pays.service';
import { injectFlagEntity } from '../../../core/flag-entity';
import { UserStore } from '../../../core/user.store';
import { ExportService } from '../../../core/export.service';
import { CurrencyDisplayService } from '../../../core/currency-display.service';

/**
 * Indicateurs et exports du recouvrement — `/finance/recouvrement/kpi` (F.06 phase 2, WP2F.6).
 *
 * Garde : FACT_VIEW_RECOUVREMENT_KPI ou FACT_EXPORT_ACCOUNTING ; chaque section revérifie la sienne :
 * - indicateurs (FACT_VIEW_RECOUVREMENT_KPI) : carte MCR, créances ouvertes, taux de litige et de
 *   contentieux (montant et nombre), taux de perte de la période (12 mois glissants par défaut, 36 au
 *   plus), dernière provision, ancienneté par tranche (la section du tableau de bord), définitions ;
 * - exports pour le cabinet comptable (FACT_EXPORT_ACCOUNTING) : encaissements, pertes, provisions en
 *   .xlsx, période, canal (encaissements), langue FR / EN, par l'aide de téléchargement commune.
 *
 * UNE entité à la fois : celle des drapeaux (règle `injectFlagEntity`), le sélecteur pour qui en a
 * plusieurs, ou `?paysId=` (lien d'une alerte MCR, avec `?mcr=AAAA-MM-JJ`). Montants dans la devise
 * d'affichage de la barre, convertis par le serveur.
 */
@Component({
  selector: 'app-recouvrement-kpi',
  imports: [
    TranslatePipe, PageComponent, PageHeaderComponent, ButtonComponent, SelectComponent, FormFieldComponent,
    SectionCardComponent, MetricCardComponent, ChipGroupComponent, SkeletonComponent, McrCardComponent,
    AgingDistributionSectionComponent,
  ],
  host: { class: 'block' },
  templateUrl: './recouvrement-kpi.component.html',
})
export class RecouvrementKpiComponent implements OnInit {
  private readonly svc         = inject(RecouvrementReportsService);
  private readonly affaireSvc  = inject(AffaireService);
  private readonly clientSvc   = inject(ClientService);
  private readonly header      = inject(HeaderPaysService);
  private readonly translate   = inject(TranslateService);
  private readonly userStore   = inject(UserStore);
  private readonly exportSvc   = inject(ExportService);
  private readonly displayCurrency = inject(CurrencyDisplayService);
  private readonly router      = inject(Router);
  private readonly route       = inject(ActivatedRoute);
  private readonly destroyRef  = inject(DestroyRef);

  readonly firstLoad = signal(true);
  readonly error     = signal<string | null>(null);

  readonly sections = computed(() => {
    this.userStore.permissions();
    return kpiSections(c => this.userStore.hasPermission(c));
  });

  readonly canOpenProvisions = computed(() => {
    this.userStore.permissions();
    return PROVISION_READ_PERMISSIONS.some(p => this.userStore.hasPermission(p));
  });

  // ── Entité ────────────────────────────────────────────────────────────────
  private readonly arx        = signal<PaysRefDto[]>([]);
  private readonly ownPaysId  = signal(0);
  private readonly flagEntity = injectFlagEntity(this.ownPaysId);
  readonly paysId = signal<number | null>(null);

  readonly entities = computed(() => scopedEntities(this.arx(), this.header.headerPaysIds()));
  readonly entityOptions = computed<SelectOption[]>(() => {
    const en = this.translate.currentLang() === 'en';
    return this.entities().map(p => ({ value: String(p.id), label: `${(en && p.englishLabel) || p.frenchLabel} (${p.isoCode})` }));
  });
  private readonly entityIso = computed(() => this.arx().find(p => p.id === this.paysId())?.isoCode ?? null);

  /** `?mcr=AAAA-MM-JJ&paysId=…` : lien d'une alerte MCR_DRIFT. */
  private readonly queryParams = toSignal(this.route.queryParamMap);
  readonly mcrFocusDate = computed(() => {
    const q = this.queryParams();
    return mcrFocusFromParams(q?.get('mcr'), q?.get('paysId'))?.date ?? null;
  });

  /** Lien d'une alerte MCR ouvert alors que la vue est affichée : on passe à l'entité du lien. */
  private readonly followLink = effect(() => {
    const linked = Number(this.queryParams()?.get('paysId'));
    untracked(() => {
      if (this.firstLoad() || !Number.isInteger(linked) || linked <= 0 || linked === this.paysId()) return;
      if (this.entities().some(e => e.id === linked)) this.selectEntity(linked);
    });
  });

  /** Drapeaux changés : on passe à la nouvelle entité si elle est proposée. */
  private readonly followFlags = effect(() => {
    const preferred = this.flagEntity();
    untracked(() => {
      if (this.firstLoad() || preferred <= 0) return;
      const next = pickEntity(this.entities().map(e => e.id), preferred);
      if (next != null && next !== this.paysId() && next === preferred) this.selectEntity(next);
    });
  });

  /** Devise de la barre changée : les montants sont reconvertis par le serveur. */
  private currencyAsked: string | null = null;
  private readonly followCurrency = effect(() => {
    const cur = this.displayCurrency.selectedCurrency();
    untracked(() => {
      if (this.currencyAsked === null || cur === this.currencyAsked) return;
      this.loadKpi();
    });
  });

  ngOnInit(): void {
    const q = this.route.snapshot.queryParamMap;
    const linked = Number(q.get('paysId'));
    forkJoin({ arx: this.affaireSvc.getArxEntities(), me: this.clientSvc.getMyPays() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ arx, me }) => {
        this.arx.set(arx ?? []);
        this.ownPaysId.set(me ?? 0);
        const ids = this.entities().map(e => e.id);
        const preferred = Number.isInteger(linked) && linked > 0 && ids.includes(linked) ? linked : (this.flagEntity() || me);
        const pick = pickEntity(ids, preferred);
        this.firstLoad.set(false);
        if (pick == null) {
          this.error.set(this.translate.instant('RECOUVREMENT.KPI.NO_ENTITY'));
          return;
        }
        this.paysId.set(pick);
        this.loadKpi();
      });
  }

  onEntityChange(values: string[]): void {
    const id = Number(values[values.length - 1]);
    if (Number.isInteger(id) && id > 0 && id !== this.paysId()) this.selectEntity(id);
  }

  private selectEntity(id: number): void {
    this.paysId.set(id);
    this.kpi.set(null);
    this.loadKpi();
  }

  refresh(): void {
    this.loadKpi();
  }

  // ── Indicateurs ───────────────────────────────────────────────────────────

  readonly period      = signal(defaultKpiPeriod(new Date()));
  readonly periodError = computed(() => kpiPeriodError(this.period().from, this.period().to));

  readonly kpi          = signal<RecouvrementKpiDto | null>(null);
  readonly kpiLoading   = signal(false);
  readonly kpiError     = signal<string | null>(null);
  readonly kpiForbidden = signal(false);
  private kpiSeq = 0;

  loadKpi(): void {
    const paysId = this.paysId();
    if (paysId == null || !this.sections().kpi || this.periodError()) return;
    const currency = this.displayCurrency.selectedCurrency();
    this.currencyAsked = currency;
    const { from, to } = this.period();
    const key = ++this.kpiSeq;
    this.kpiLoading.set(true);
    this.kpiError.set(null);
    this.kpiForbidden.set(false);
    this.svc.kpi({ paysId, currency, from, to }).subscribe({
      next: k => {
        if (key !== this.kpiSeq) return;
        this.kpi.set(k ?? null);
        this.kpiLoading.set(false);
      },
      error: err => {
        if (key !== this.kpiSeq) return;
        this.kpi.set(null);
        this.kpiLoading.set(false);
        if (err instanceof HttpErrorResponse && err.status === 403) this.kpiForbidden.set(true);
        else this.kpiError.set(serverMessage(err, this.translate.instant('RECOUVREMENT.KPI.LOAD_ERROR')));
      },
    });
  }

  onPeriod(which: 'from' | 'to', value: unknown): void {
    this.period.update(p => ({ ...p, [which]: typeof value === 'string' ? value : '' }));
    if (!this.periodError()) this.loadKpi();
  }

  resetPeriod(): void {
    this.period.set(defaultKpiPeriod(new Date()));
    this.loadKpi();
  }

  readonly figures = computed(() => {
    const k = this.kpi();
    return k ? kpiFigures(k, this.translate.currentLang()) : null;
  });

  /** Libellé / définition d'un indicateur (fournis par le serveur) pour l'aide de la tuile. */
  private help(code: string): Pick<MetricCardOptions, 'help' | 'helpTitle'> {
    const d = kpiDefinition(this.kpi()?.definitions, code, this.translate.currentLang());
    return d ? { helpTitle: d.label, help: d.definition } : {};
  }

  readonly tiles = computed<{ id: string; label: string; value: string; delta: MetricDelta | null; options: MetricCardOptions }[]>(() => {
    const f = this.figures();
    if (!f) return [];
    const t = (k: string, p?: Record<string, unknown>) => this.translate.instant(k, p);
    const noBase = (has: boolean) => (has ? ` · ${t('RECOUVREMENT.KPI.NO_BASE')}` : '');
    return [
      { id: 'open', label: t('RECOUVREMENT.KPI.OPEN'), value: f.open.amount,
        delta: { value: t('PAYMENTS.DASHBOARD.KPI.INVOICE_COUNT', { n: f.open.count }) },
        options: { icon: 'account_balance_wallet', iconColor: 'text-primary', iconBg: 'bg-primary/10',
                   deltaColor: 'text-on-surface-variant', ...this.help('OPEN_RECEIVABLES') } },
      { id: 'dispute', label: t('RECOUVREMENT.KPI.DISPUTE_RATE'), value: f.dispute.byAmount,
        delta: { value: t('RECOUVREMENT.KPI.RATE_DETAIL', { byCount: f.dispute.byCount, n: f.dispute.count, amount: f.dispute.amount }) + noBase(f.dispute.noBase) },
        options: { icon: 'report', iconColor: 'text-warning', iconBg: 'bg-warning/10',
                   deltaColor: 'text-on-surface-variant', ...this.help('DISPUTE_RATE') } },
      { id: 'contentious', label: t('RECOUVREMENT.KPI.CONTENTIOUS_RATE'), value: f.contentious.byAmount,
        delta: { value: t('RECOUVREMENT.KPI.RATE_DETAIL', { byCount: f.contentious.byCount, n: f.contentious.count, amount: f.contentious.amount }) + noBase(f.contentious.noBase) },
        options: { icon: 'gavel', iconColor: 'text-danger', iconBg: 'bg-danger/10',
                   deltaColor: 'text-on-surface-variant', ...this.help('CONTENTIOUS_RATE') } },
      { id: 'writeOff', label: t('RECOUVREMENT.KPI.WRITE_OFF_RATE'), value: f.writeOff.rate,
        delta: { value: t('RECOUVREMENT.KPI.WRITE_OFF_DETAIL', { amount: f.writeOff.amount, invoiced: f.writeOff.invoiced, n: f.writeOff.count, partial: f.writeOff.partialCount }) + noBase(f.writeOff.noBase) },
        options: { icon: 'money_off', iconColor: 'text-secondary', iconBg: 'bg-secondary/10',
                   deltaColor: 'text-on-surface-variant', ...this.help('WRITE_OFF_RATE') } },
      { id: 'provision', label: t('RECOUVREMENT.KPI.PROVISION'), value: f.provision?.total ?? '—',
        delta: { value: f.provision ? t('RECOUVREMENT.KPI.PROVISION_DETAIL', { coverage: f.provision.coverage, period: f.provision.period }) : t('RECOUVREMENT.KPI.PROVISION_NONE') },
        options: { icon: 'savings', iconColor: 'text-teal', iconBg: 'bg-teal/10',
                   deltaColor: 'text-on-surface-variant', ...this.help('PROVISION_TOTAL') } },
    ];
  });

  readonly writeOffPeriod = computed(() => this.figures()?.writeOff.period ?? '');

  /** « Montants en EUR · photo du 30 déc. 2026 ». */
  readonly scopeLabel = computed(() => {
    const k = this.kpi();
    if (!k) return '';
    return this.translate.instant('RECOUVREMENT.KPI.SCOPE', {
      currency: k.currency ?? '', asOf: formatDate(k.asOf, this.translate.currentLang()),
    });
  });

  readonly definitions = computed(() => {
    const lang = this.translate.currentLang();
    return (this.kpi()?.definitions ?? []).map(d => kpiDefinition([d], d.code, lang)!).filter(Boolean);
  });

  /** Raison d'un taux absent (pour la note sous les tuiles). */
  readonly anyNoBase = computed(() => {
    const k = this.kpi();
    return !!k && [k.dispute?.rateByAmount, k.contentious?.rateByAmount, k.writeOff?.rate].some(r => kpiRateHintKey(r) != null);
  });

  openProvisions(): void {
    const p = this.kpi()?.provision;
    this.router.navigate(['..', 'provisions'], {
      relativeTo: this.route,
      queryParams: { paysId: this.paysId(), ...(p?.period ? { period: p.period } : {}) },
    });
  }

  // ── Exports comptables ────────────────────────────────────────────────────

  readonly exportRange   = signal(currentMonthRange(new Date()));
  readonly exportChannel = signal('');
  readonly exportLang    = signal<'fr' | 'en'>(this.translate.currentLang() === 'en' ? 'en' : 'fr');
  readonly exportBusy: Record<AccountingExportKind, WritableSignal<boolean>> = {
    receipts:   signal(false),
    writeOffs:  signal(false),
    provisions: signal(false),
  };

  readonly exportKinds: AccountingExportKind[] = ['receipts', 'writeOffs', 'provisions'];

  readonly exportErrors = computed(() => {
    const { from, to } = this.exportRange();
    return {
      receipts:   exportRangeError('receipts', from, to),
      writeOffs:  exportRangeError('writeOffs', from, to),
      provisions: exportRangeError('provisions', from, to),
    };
  });

  /** La première erreur de période (affichée sous les champs). */
  readonly exportError = computed(() => {
    const e = this.exportErrors();
    return e.receipts ?? e.writeOffs ?? e.provisions;
  });

  readonly channelOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return [
      { value: '', label: this.translate.instant('RECOUVREMENT.KPI.EXPORTS.CHANNEL_ALL') },
      ...RECEIPT_CHANNELS.map(c => ({ value: c, label: this.translate.instant(`RECOUVREMENT.RECEIPTS.CHANNEL.${c}`) })),
    ];
  });

  readonly langOptions = computed<ChipOption[]>(() => {
    this.translate.currentLang();
    return [
      { value: 'fr', label: this.translate.instant('RECOUVREMENT.KPI.EXPORTS.LANG_FR') },
      { value: 'en', label: this.translate.instant('RECOUVREMENT.KPI.EXPORTS.LANG_EN') },
    ];
  });

  onExportRange(which: 'from' | 'to', value: unknown): void {
    this.exportRange.update(r => ({ ...r, [which]: typeof value === 'string' ? value : '' }));
  }

  exportPreviousMonth(): void { this.exportRange.set(previousMonthRange(new Date())); }
  exportCurrentMonth(): void  { this.exportRange.set(currentMonthRange(new Date())); }

  onExportChannel(values: string[]): void { this.exportChannel.set(values[values.length - 1] ?? ''); }
  onExportLang(values: string[]): void    { this.exportLang.set(values[values.length - 1] === 'en' ? 'en' : 'fr'); }

  download(kind: AccountingExportKind): void {
    const paysId = this.paysId();
    if (paysId == null || this.exportErrors()[kind]) return;
    const { from, to } = this.exportRange();
    const lang = this.exportLang();
    this.exportSvc.download(
      this.svc.exportFile(kind, exportParams(kind, { paysId, from, to, channel: this.exportChannel(), lang })),
      exportFileName(kind, lang, this.entityIso(), from, to),
      this.exportBusy[kind]);
  }
}
