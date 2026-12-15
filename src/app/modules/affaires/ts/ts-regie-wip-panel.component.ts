import { Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, computed, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  AccordionCardComponent, BadgeCell, ButtonComponent, CardComponent, CheckboxComponent, DafCellDirective,
  DataTableComponent, HelpPopoverComponent, LoadingComponent, SearchToolbarComponent,
  StatusBadgeComponent, StepperComponent, StepperConfig, StepperStep, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { TsProgressService } from './ts-progress.service';
import { TsProgressSummaryDto, TsRegieWipLine, TsRegieWipPreview } from './ts-progress.model';
import { RegieSelectionBody } from '../wip/regie-timesheet.model';
import { InvoiceService } from '../../invoicing/invoice.service';
import { FinancePaths } from '../../../core/finance-paths';
import { ToastService } from '../../../core/toast.service';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { periodFxAt } from '../../../shared/display-sum';
import { readBlobError, saveBlob } from '../../../shared/blob-download';
import { BILLING_LINE_STATUT_BADGE, enumLabel } from '../../../shared/enum-labels';
import { searchTableRows, tableTools } from '../../../shared/table-tools';
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';
import { EmailPreviewModalComponent } from '../wip/email-preview-modal.component';
import { WipTmDetailTableComponent } from '../wip/wip-tm-detail-table.component';
import { WipTmCollaboratorDetailComponent } from '../wip/wip-tm-collaborator-detail.component';
import { WipHoursPickerComponent } from '../wip/wip-hours-picker.component';
import { WipClientAmount, WipClientResponseCardComponent } from '../wip/wip-client-response-card.component';
import { WipPeriod, WipPeriodButtonComponent } from '../wip/wip-period-button.component';
import { DafModalComponent } from '../../../shared/daf-modal.component';

/**
 * WIP d'un TS en régie, dans l'onglet TS WIP — même écran que la carte « Régie Time &amp;
 * Materials » de l'onglet WIP de l'affaire (affaire-wip-tab) : mêmes étapes (Revue →
 * Vérification manuelle → Validation → Réponse client), même choix des heures
 * (app-wip-hours-picker), même pastille d'actions (période, export, détails, valider), même
 * carte de réponse client (app-wip-client-response-card), même historique.
 *
 * Le calcul (TsRegieWipService) : rien n'est pris automatiquement — le responsable choisit un
 * collaborateur CONFIGURÉ du TS ayant pointé sur l'affaire parente, puis coche ses entrées
 * timesheet (documents). Seules les entrées cochées sont facturées, au taux du TS (un taux
 * journalier est réparti sur 8 h) ; le serveur relit la sélection avant chaque calcul. Une
 * entrée facturée ici ne peut plus l'être sur l'affaire, et inversement.
 */
@Component({
  selector: 'app-ts-regie-wip-panel',
  standalone: true,
  imports: [
    TranslatePipe, DisplayCurrencyPipe,
    AccordionCardComponent, ButtonComponent, CardComponent, CheckboxComponent, DafCellDirective,
    DataTableComponent, HelpPopoverComponent, LoadingComponent, SearchToolbarComponent,
    StatusBadgeComponent, StepperComponent, ExcelExportButtonComponent,
    EmailPreviewModalComponent, WipTmDetailTableComponent, WipTmCollaboratorDetailComponent, DafModalComponent,
    WipHoursPickerComponent, WipClientResponseCardComponent, WipPeriodButtonComponent,
  ],
  providers: [DisplayCurrencyPipe],
  styleUrl: './affaire-ts-wip-tab.component.scss',
  template: `
    <div class="flex flex-col gap-3">
      <daf-accordion-card class="wip-accordion"
        [options]="{ title: ('AFFAIRES.WIP.REGIE_ENTRY_TITLE' | translate), subtitle: ts.referenceTs,
                     icon: 'schedule', variant: 'outlined', radius: 'lg' }"
        [(open)]="open">
        <div class="relative">
          <button type="button" #helpBtn
            class="absolute top-3 right-3 z-10 inline-flex items-center justify-center w-4 h-4 rounded-full
                   text-outline hover:text-tertiary focus:text-tertiary focus:outline-none
                   focus-visible:ring-2 focus-visible:ring-tertiary/40 transition-colors cursor-help"
            [attr.aria-label]="'AFFAIRES.WIP.HELP_ARIA' | translate"
            (mouseenter)="helpOpen.set(true)" (mouseleave)="helpOpen.set(false)"
            (focus)="helpOpen.set(true)" (blur)="helpOpen.set(false)">
            <span class="material-symbols-outlined text-[14px] leading-none" aria-hidden="true">info</span>
          </button>
          <daf-help-popover [anchor]="helpBtn" [text]="helpText()" placement="bottom" align="end" [open]="helpOpen()" />

          <daf-stepper orientation="horizontal" class="block mb-6"
            [steps]="steps()" [currentStep]="stepIndex()" [config]="stepperConfig()" />

          <div class="flex flex-col gap-8 pb-2">
            <!-- Choix des heures : collaborateur configuré du TS → ses entrées cochées. -->
            <app-wip-hours-picker
              [dateFrom]="dateFrom()" [dateTo]="dateTo()" [devise]="ts.devise"
              [loadCollaborators]="collaboratorsFn" [loadEntries]="entriesFn"
              [resetKey]="pickerReset()" [reloadKey]="pickerReload()"
              (selectionChange)="onSelection($event)" />

            @if (loadingPreview()) {
              <daf-loading class="ts-loading" [message]="'AFFAIRES.WIP.LOADING' | translate" />
            } @else if (preview(); as p) {
              @if (p.carriedForwardAmount > 0) {
                <div class="rounded-lg bg-warning/10 border border-warning/30 p-3 flex flex-col gap-1">
                  <p class="text-[12px] font-semibold text-warning">{{ 'AFFAIRES.WIP.CARRIED_FORWARD_TITLE' | translate }}</p>
                  <div class="grid grid-cols-1 gap-2 text-[12px] sm:grid-cols-3">
                    <span>{{ 'AFFAIRES.WIP.CARRIED_FORWARD_PREVIOUS' | translate }}:
                      <strong>{{ p.carriedForwardAmount | displayCurrency : ts.devise : 'stock' }}</strong></span>
                    <span>{{ 'AFFAIRES.WIP.CARRIED_FORWARD_NEW' | translate }}:
                      <strong>{{ p.totalSell | displayCurrency : ts.devise : 'stock' }}</strong></span>
                    <span>{{ 'AFFAIRES.WIP.CARRIED_FORWARD_TOTAL' | translate }}:
                      <strong>{{ (p.totalSell + p.carriedForwardAmount) | displayCurrency : ts.devise : 'stock' }}</strong></span>
                  </div>
                </div>
              }

              @if (p.overBudget) {
                <div class="flex items-start gap-2 rounded-lg bg-warning/10 border border-warning/30 p-3 text-[12px] text-on-surface">
                  <span class="material-symbols-outlined text-[18px] text-warning" aria-hidden="true">warning</span>
                  <span>{{ 'AFFAIRES.WIP.TS_REGIE.OVER_BUDGET' | translate: overBudgetParams() }}</span>
                </div>
              }
            }

            <!-- WIP calculé | vérification | pastille d'actions — même grille que l'affaire. -->
            <div class="grid items-end gap-4" style="grid-template-columns: auto 1fr auto;">
              <div style="grid-column:1" class="flex flex-col gap-1">
                <p class="text-[11px] uppercase tracking-wide text-on-surface-variant">{{ 'AFFAIRES.WIP.CALCULATED' | translate }}</p>
                <p class="text-[20px] font-black text-success">
                  {{ ((preview()?.totalSell ?? 0) + (preview()?.carriedForwardAmount ?? 0)) | displayCurrency : ts.devise : 'stock' }}
                </p>
                @if (preview(); as p) {
                  <p class="text-[12px] text-on-surface-variant">
                    {{ 'AFFAIRES.WIP.TS_REGIE.HOURS_AND_COST' | translate: { hours: hoursText(totalHours()), period: periodText(p.dateFrom, p.dateTo) } }}
                    · {{ 'AFFAIRES.WIP.COL_COST' | translate }} {{ p.totalCost | displayCurrency : ts.devise : 'stock' }}
                  </p>
                }
              </div>

              @if (stepIndex() >= 1) {
                <div style="grid-column:2" class="flex justify-center">
                  <daf-checkbox [checked]="manualVerified()"
                    [options]="{ label: ('AFFAIRES.WIP.MANUAL_VERIFY_LABEL' | translate) }"
                    (checkedChange)="manualVerified.set($event)" />
                </div>
              }

              <div style="grid-column:3" class="wip-icon-actions flex items-center gap-1
                          bg-white/90 backdrop-blur-sm p-1 rounded-lg border border-outline-variant shadow-sm">
                <app-wip-period-button [dateFrom]="dateFrom()" [dateTo]="dateTo()"
                  [minDate]="minDate()" [maxDate]="maxDate()" (periodChange)="onPeriodChange($event)" />
                <app-excel-export-button [title]="'AFFAIRES.WIP.EXPORT_EXCEL' | translate"
                  [disabled]="!preview()?.hours?.length" [loading]="exporting()" size="sm"
                  (pressed)="exportExcel()" />
                <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'visibility',
                                          title: ('AFFAIRES.WIP.DETAILS' | translate), disabled: !preview()?.hours?.length }"
                  (onClick)="showDetails.set(true)" />
                <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'check',
                                          title: ('AFFAIRES.WIP.VALIDATE' | translate), loading: validating(),
                                          disabled: !canValidate() }"
                  (onClick)="validate()" />
              </div>
            </div>

            @if (error()) {
              <p class="text-[12px] text-danger">{{ error() }}</p>
            }
          </div>
        </div>
      </daf-accordion-card>

      <!-- En attente de réponse client : la même carte que l'affaire. -->
      <app-wip-client-response-card #clientCard
        [lines]="pendingClientLines()" [devise]="ts.devise"
        [submittingLineId]="submittingLine()" [error]="clientError()"
        (confirm)="confirmClientAmount($event)" />

      <!-- Historique WIP du TS : même carte que l'historique de l'affaire. -->
      <daf-card [options]="{ variant: 'glass', radius: 'xl', padding: 'md' }" class="history-card-static">
        <div class="mb-3 flex items-center justify-between gap-2">
          <h3 class="flex items-center gap-2 text-[11px] font-black uppercase tracking-widest text-on-surface-variant">
            <span class="material-symbols-outlined text-[18px]">history</span>
            {{ 'AFFAIRES.WIP.HISTORY_TITLE' | translate }}
          </h3>
          <div class="flex items-center gap-2">
            <daf-badge [label]="lines().length + ' ' + ('AFFAIRES.WIP.HISTORY_COUNT_UNIT' | translate)"
              [options]="{ variant: 'neutral', size: 'sm' }" />
            <div class="wip-icon-actions flex items-center gap-1
                        bg-white/90 backdrop-blur-sm p-1 rounded-lg border border-outline-variant shadow-sm">
              <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'open_in_full',
                                        title: ('AFFAIRES.WIP.HISTORY_SHOW_ALL' | translate) }"
                (onClick)="showHistory.set(true)" />
            </div>
          </div>
        </div>
        @if (loadingLines()) {
          <daf-loading class="ts-loading" [message]="'AFFAIRES.WIP.LOADING' | translate" />
        } @else {
          <daf-search-toolbar [card]="false"
            [placeholder]="'COMMON.TABLE.SEARCH_PLACEHOLDER' | translate"
            [value]="historySearch()" [debounce]="200"
            (valueChange)="historySearch.set($event)"
            [table]="historyTable" />
          <daf-data-table #historyTable [columns]="columns()" [rows]="filteredRows()" [config]="tableConfig()">
            <ng-template dafCell="invoice" let-row>
              @if ($any(row['_line']).invoiceId) {
                <a class="text-[12px] font-semibold uppercase tracking-wider text-outline underline cursor-pointer whitespace-nowrap"
                  (click)="$event.stopPropagation(); openInvoice($any(row['_line']).invoiceId)">{{ row['_invoiceLabel'] }}</a>
              } @else {
                —
              }
            </ng-template>
          </daf-data-table>
        }
        @if (lineError()) {
          <p class="mt-2 text-[12px] text-danger">{{ lineError() }}</p>
        }
      </daf-card>

      <!-- Popup « Afficher tout » de l'historique — même daf modal que l'affaire. -->
      @if (showHistory()) {
        <app-daf-modal [title]="('AFFAIRES.WIP.HISTORY_TITLE' | translate) + ' — ' + ts.referenceTs" icon="history"
          [visible]="true" (closed)="showHistory.set(false)">
          <div class="daf-modal-fill">
            <daf-search-toolbar [card]="false"
              [placeholder]="'COMMON.TABLE.SEARCH_PLACEHOLDER' | translate"
              [value]="historyModalSearch()" [debounce]="200"
              (valueChange)="historyModalSearch.set($event)"
              [table]="historyModalTable" />
            <daf-data-table #historyModalTable class="daf-modal-grow"
              [columns]="columns()" [rows]="modalRows()" [config]="modalTableConfig()" />
          </div>
        </app-daf-modal>
      }

      @if (showDetails() && preview()) {
        <app-daf-modal [title]="('AFFAIRES.WIP.DETAILS' | translate) + ' — ' + ts.referenceTs" icon="visibility"
          [visible]="true" (closed)="closeDetails()">
          <div class="daf-modal-fill">
            @if (detailUserId() === null) {
              <app-wip-tm-detail-table class="daf-modal-grow" [hours]="preview()!.hours"
                (collaboratorSelected)="detailUserId.set($event)" />
            } @else {
              <app-wip-tm-collaborator-detail class="daf-modal-grow" [hours]="preview()!.hours" [userId]="detailUserId()!"
                (back)="detailUserId.set(null)" />
            }
          </div>
        </app-daf-modal>
      }

      <app-email-preview-modal #emailPreviewModal />
    </div>
  `,
})
export class TsRegieWipPanelComponent implements OnChanges {
  @Input({ required: true }) ts!: TsProgressSummaryDto;
  /** Affaire parente — pour l'export Excel des heures choisies. */
  @Input({ required: true }) affaireId!: number;
  /** Après une validation, une réponse client ou une annulation : l'onglet recharge ses tuiles. */
  @Output() readonly changed = new EventEmitter<void>();

  private readonly svc        = inject(TsProgressService);
  private readonly invoiceSvc = inject(InvoiceService);
  private readonly router     = inject(Router);
  private readonly paths      = inject(FinancePaths);
  private readonly translate  = inject(TranslateService);
  private readonly currency   = inject(DisplayCurrencyPipe);
  private readonly toast      = inject(ToastService);
  private readonly emailPreviewModal = viewChild.required<EmailPreviewModalComponent>('emailPreviewModal');
  private readonly clientCard = viewChild<WipClientResponseCardComponent>('clientCard');

  open         = signal(true);
  helpOpen     = signal(false);
  showDetails  = signal(false);
  showHistory  = signal(false);
  detailUserId = signal<number | null>(null);
  exporting    = signal(false);

  // ── Période ──────────────────────────────────────────────────────────────
  dateFrom = signal<string | null>(null);
  dateTo   = signal<string | null>(null);
  readonly minDate = computed(() => this.toDate(this.ts?.dateDebut ?? null));
  readonly maxDate = computed(() => this.toDate(this.ts?.dateFin ?? null));

  onPeriodChange(p: WipPeriod): void {
    this.dateFrom.set(p.from);
    this.dateTo.set(p.to);
    // Le sélecteur vide sa sélection (ngOnChanges) : le calcul repart de zéro entrée.
    this.selection.set([]);
    this.manualVerified.set(false);
    this.loadPreview();
  }

  // ── Choix des heures ─────────────────────────────────────────────────────
  readonly selection   = signal<number[]>([]);
  readonly pickerReset  = signal(0);
  readonly pickerReload = signal(0);
  private previewTimer: ReturnType<typeof setTimeout> | null = null;

  readonly collaboratorsFn = (from: string, to: string) => this.svc.regieCollaborators(this.ts.tsId, from, to);
  readonly entriesFn = (userId: number, from: string, to: string) =>
    this.svc.regieEntries(this.ts.tsId, userId, from, to);

  /** La sélection a changé : vérification manuelle à refaire, calcul relancé. */
  onSelection(ids: number[]): void {
    this.selection.set(ids);
    this.manualVerified.set(false);
    if (this.previewTimer) clearTimeout(this.previewTimer);
    this.previewTimer = setTimeout(() => this.loadPreview(), 300);
  }

  private body(from: string, to: string): RegieSelectionBody {
    return { dateFrom: from, dateTo: to, recordIds: this.selection() };
  }

  // ── Calcul ───────────────────────────────────────────────────────────────
  preview        = signal<TsRegieWipPreview | null>(null);
  loadingPreview = signal(false);
  manualVerified = signal(false);
  validating     = signal(false);
  error          = signal<string | null>(null);
  private previewSeq = 0;

  readonly totalHours = computed(() =>
    (this.preview()?.hours ?? []).reduce((s, h) => s + (h.hoursValidated ?? 0), 0));

  readonly hasSomethingToBill = computed(() => {
    const p = this.preview();
    return !!p && (p.hours.length > 0 || p.carriedForwardAmount > 0);
  });

  readonly canValidate = computed(() =>
    this.hasSomethingToBill() && this.manualVerified() && !this.validating() && this.ts?.statut === 'INTEGRE');

  /** Rail : 1 Revue (un calcul à relire), 2 Vérification (case cochée), 3 Validation (prête),
   *  4 Réponse client (une ligne attend le client). Lecture seule, comme l'affaire. */
  readonly stepIndex = computed(() => {
    if (this.lines().some(l => l.statut === 'EN_ATTENTE_CLIENT')) return 3;
    if (this.manualVerified() && this.hasSomethingToBill()) return 2;
    if (this.hasSomethingToBill()) return 1;
    return 0;
  });

  readonly steps = computed<StepperStep[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const idx = this.stepIndex();
    return [
      { title: t('AFFAIRES.WIP.STEP_REVIEW') },
      { title: t('AFFAIRES.WIP.STEP_VERIFY') },
      { title: t('AFFAIRES.WIP.STEP_VALIDATE') },
      { title: t('AFFAIRES.WIP.STEP_CLIENT') },
    ].map((s, i) => ({ ...s, completed: i < idx, disabled: i > idx }));
  });

  readonly stepperConfig = computed<StepperConfig>(() => {
    this.translate.currentLang();
    return { chrome: 'header-only', clickableSteps: false,
             stepperLabel: this.translate.instant('AFFAIRES.WIP.STEPPER_LABEL') };
  });

  readonly helpText = computed(() => {
    this.translate.currentLang();
    return this.translate.instant('AFFAIRES.WIP.TS_REGIE.EXPLAIN');
  });

  readonly overBudgetParams = computed(() => {
    const p = this.preview();
    if (!p) return {};
    return {
      engaged: this.currency.transform(p.engagedAmount, this.ts.devise, 'stock'),
      amount:  this.currency.transform(p.totalSell + p.carriedForwardAmount, this.ts.devise, 'stock'),
      budget:  this.currency.transform(p.montantEstime, this.ts.devise, 'stock'),
    };
  });

  // ── Lignes ───────────────────────────────────────────────────────────────
  lines         = signal<TsRegieWipLine[]>([]);
  loadingLines  = signal(false);
  lineError     = signal<string | null>(null);
  clientError   = signal<string | null>(null);
  submittingLine = signal<number | null>(null);
  historySearch      = signal('');
  historyModalSearch = signal('');
  private readonly invoiceNumbers = signal<Map<number, string | null>>(new Map());

  readonly pendingClientLines = computed(() => this.lines().filter(l => l.statut === 'EN_ATTENTE_CLIENT'));

  readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const line = (row: TableRow) => row['_line'] as TsRegieWipLine;
    return [
      { key: 'periode',  label: t('AFFAIRES.WIP.COL_PERIOD'), sortable: true, sortAccessor: r => line(r).periodDateFrom },
      { key: 'heures',   label: t('AFFAIRES.WIP.COL_HOURS'), align: 'right', sortable: true, sortAccessor: r => line(r).hours },
      { key: 'montant',  label: t('AFFAIRES.WIP.TS_REGIE.COL_AMOUNT'), align: 'right', sortable: true, sortAccessor: r => line(r).montantHt },
      { key: 'cout',     label: t('AFFAIRES.WIP.COL_COST'), align: 'right', sortable: true, sortAccessor: r => line(r).wipAmount },
      { key: 'mtClient', label: t('AFFAIRES.WIP.COL_MT_CLIENT'), align: 'right', sortable: true,
        sortAccessor: r => line(r).clientApprovedAmount },
      { key: 'statut',   label: t('AFFAIRES.WIP.COL_STATUS'), type: 'badge', sortable: true },
      { key: 'invoice',  label: t('AFFAIRES.WIP.COL_INVOICE'), type: 'custom' },
    ];
  });

  readonly rows = computed<TableRow[]>(() => {
    const numbers = this.invoiceNumbers();
    const draft = this.translate.instant('AFFAIRES.WIP.INVOICE_DRAFT');
    return this.lines().map(l => ({
      id:       l.id,
      periode:  this.periodText(l.periodDateFrom, l.periodDateTo),
      heures:   this.hoursText(l.hours),
      montant:  this.currency.transform(l.montantHt, l.devise || this.ts.devise, periodFxAt(l)),
      cout:     l.wipAmount != null ? this.currency.transform(l.wipAmount, l.devise || this.ts.devise, periodFxAt(l)) : '—',
      mtClient: l.clientApprovedAmount != null
        ? this.currency.transform(l.clientApprovedAmount, l.devise || this.ts.devise, periodFxAt(l)) : '—',
      statut:   { label: enumLabel(this.translate, 'BILLING_LINE_STATUT', l.statut),
                  options: { variant: BILLING_LINE_STATUT_BADGE[l.statut] ?? 'neutral', dot: true } } satisfies BadgeCell,
      _invoiceLabel: l.invoiceId != null ? (numbers.get(l.invoiceId) ?? draft + ' #' + l.invoiceId) : null,
      _line:    l,
    }));
  });

  readonly filteredRows = computed(() => searchTableRows(this.rows(), this.columns(), this.historySearch()));
  readonly modalRows    = computed(() => searchTableRows(this.rows(), this.columns(), this.historyModalSearch()));

  private readonly baseTableConfig = computed<TableConfig>(() => ({
    hoverable:  false,
    emptyMessage: this.translate.instant('AFFAIRES.WIP.NO_HISTORY'),
    ...tableTools(this.translate),
    actions: [
      {
        id: 'cancel', icon: 'close', variant: 'danger',
        tooltip: this.translate.instant('AFFAIRES.WIP.CANCEL'),
        onClick: (row: TableRow) => this.cancelLine(row['_line'] as TsRegieWipLine),
        hidden:  (row: TableRow) => !CANCELLABLE.has((row['_line'] as TsRegieWipLine).statut),
      },
    ],
  }));

  readonly tableConfig      = computed<TableConfig>(() => ({ ...this.baseTableConfig(), showHeader: false }));
  readonly modalTableConfig = computed<TableConfig>(() => ({ ...this.baseTableConfig(), stickyHeader: true }));

  // ── Cycle de vie ─────────────────────────────────────────────────────────

  ngOnChanges(changes: SimpleChanges): void {
    const prev = changes['ts']?.previousValue as TsProgressSummaryDto | undefined;
    if (!this.ts || (prev && prev.tsId === this.ts.tsId)) return;
    // Nouveau TS : on repart de zéro.
    this.preview.set(null);
    this.lines.set([]);
    this.selection.set([]);
    this.manualVerified.set(false);
    this.error.set(null);
    this.lineError.set(null);
    this.clientError.set(null);
    this.loadLines(true);
  }

  private loadLines(initPeriod = false): void {
    const tsId = this.ts.tsId;
    this.loadingLines.set(true);
    this.svc.regieLines(tsId).subscribe({
      next: list => {
        if (tsId !== this.ts.tsId) return;
        this.lines.set(list);
        this.loadingLines.set(false);
        this.loadInvoiceNumbers(list);
        if (initPeriod) { this.initPeriod(list); this.loadPreview(); }
      },
      error: () => {
        this.loadingLines.set(false);
        if (initPeriod) { this.initPeriod([]); this.loadPreview(); }
      },
    });
  }

  /** Période proposée : du lendemain de la dernière période facturée (sinon du début du TS)
   *  à aujourd'hui, sans sortir des dates du TS. */
  private initPeriod(list: TsRegieWipLine[]): void {
    const today = this.toIso(new Date());
    const start = this.ts.dateDebut ?? today;
    const end = this.ts.dateFin && this.ts.dateFin < today ? this.ts.dateFin : today;
    const lastTo = list.filter(l => l.statut !== 'ANNULE').map(l => l.periodDateTo).sort().pop();
    let from = start;
    if (lastTo) {
      const d = this.toDate(lastTo)!;
      d.setDate(d.getDate() + 1);
      from = this.toIso(d) > start ? this.toIso(d) : start;
    }
    if (from > end) from = end;
    this.dateFrom.set(from < start ? start : from);
    this.dateTo.set(end < start ? start : end);
  }

  private loadPreview(): void {
    const from = this.dateFrom(), to = this.dateTo();
    if (!from || !to) return;
    const tsId = this.ts.tsId;
    const seq = ++this.previewSeq;
    this.loadingPreview.set(true);
    this.error.set(null);
    this.svc.regiePreview(tsId, this.body(from, to)).subscribe({
      next: p => {
        if (tsId !== this.ts.tsId || seq !== this.previewSeq) return;
        this.preview.set(p);
        this.loadingPreview.set(false);
      },
      error: err => {
        if (seq !== this.previewSeq) return;
        this.preview.set(null);
        this.loadingPreview.set(false);
        this.error.set(this.message(err, 'AFFAIRES.WIP.TS_REGIE.ERROR'));
      },
    });
  }

  validate(): void {
    const p = this.preview();
    if (!p || !this.canValidate()) return;
    const tsId = this.ts.tsId;
    const body = this.body(p.dateFrom, p.dateTo);
    this.validating.set(true);
    this.error.set(null);
    this.svc.regiePreviewEmail(tsId, body).subscribe({
      next: email => {
        this.validating.set(false);
        this.emailPreviewModal().open(email, (subject, emailBody, done) =>
          this.svc.regieValidate(tsId, { ...body, emailSubject: subject, emailBody }).subscribe({
            next: () => {
              done();
              this.showDetails.set(false);
              this.manualVerified.set(false);
              // Les entrées validées sont verrouillées : sélection vidée, tout relu.
              this.selection.set([]);
              this.pickerReset.update(n => n + 1);
              this.loadLines(true);
              this.changed.emit();
            },
            error: err => done(this.message(err, 'AFFAIRES.WIP.TS_REGIE.ERROR')),
          }));
      },
      error: err => {
        this.validating.set(false);
        this.error.set(this.message(err, 'AFFAIRES.WIP.TS_REGIE.ERROR'));
      },
    });
  }

  /** Même classeur que l'affaire (Résumé / Détails / Heures par semaine), sur les heures choisies. */
  exportExcel(): void {
    const p = this.preview();
    if (!p?.hours.length || this.exporting()) return;
    this.exporting.set(true);
    this.svc.regieExport(this.affaireId, this.ts.tsId, this.body(p.dateFrom, p.dateTo),
      this.translate.currentLang() || 'fr').subscribe({
      next: blob => {
        this.exporting.set(false);
        saveBlob(blob, 'WIP_' + this.ts.referenceTs + '_' + p.dateFrom + '_' + p.dateTo + '.xlsx');
      },
      error: err => {
        this.exporting.set(false);
        readBlobError(err, this.translate.instant('AFFAIRES.WIP.EXPORT_ERROR')).then(msg => this.toast.error(msg));
      },
    });
  }

  /** Montant confirmé saisi dans la carte partagée « En attente de réponse client ». */
  confirmClientAmount({ lineId, amount }: WipClientAmount): void {
    if (amount < 0 || this.submittingLine() !== null) return;
    this.submittingLine.set(lineId);
    this.clientError.set(null);
    this.svc.regieClientAmount(this.ts.tsId, lineId, amount).subscribe({
      next: () => {
        this.submittingLine.set(null);
        this.clientCard()?.clear(lineId);
        this.loadLines();
        this.loadPreview();
        this.pickerReload.update(n => n + 1);
        this.changed.emit();
      },
      error: err => {
        this.submittingLine.set(null);
        this.clientError.set(this.message(err, 'AFFAIRES.WIP.CLIENT_AMOUNT_ERROR'));
      },
    });
  }

  cancelLine(line: TsRegieWipLine): void {
    if (!confirm(this.translate.instant('AFFAIRES.WIP.CANCEL_LINE_CONFIRM'))) return;
    this.lineError.set(null);
    this.svc.regieCancel(this.ts.tsId, line.id).subscribe({
      next: () => {
        this.clientCard()?.clear(line.id);
        this.loadLines();
        this.loadPreview();
        this.pickerReload.update(n => n + 1); // les heures de la ligne redeviennent disponibles
        this.changed.emit();
      },
      error: err => this.lineError.set(this.message(err, 'AFFAIRES.WIP.CANCEL_LINE_ERROR')),
    });
  }

  closeDetails(): void {
    this.showDetails.set(false);
    this.detailUserId.set(null);
  }

  openInvoice(id: number): void {
    this.router.navigate(this.paths.invoice(id));
  }

  private loadInvoiceNumbers(list: TsRegieWipLine[]): void {
    const ids = [...new Set(list.map(l => l.invoiceId).filter((id): id is number => id != null))];
    for (const id of ids) {
      this.invoiceSvc.getInvoice(id).subscribe({
        next: inv => this.invoiceNumbers.update(m => new Map(m).set(id, inv.invoiceNumber)),
        error: () => {},
      });
    }
  }

  // ── Formats ──────────────────────────────────────────────────────────────

  hoursText(h: number): string {
    return (h ?? 0).toLocaleString(this.translate.currentLang() || 'fr', { maximumFractionDigits: 2 }) + ' h';
  }

  periodText(from: string | null, to: string | null): string {
    const f = (iso: string | null) => iso
      ? this.toDate(iso)!.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
    return f(from) + ' → ' + f(to);
  }

  private message(err: { error?: { rule?: string; detail?: string; message?: string } } | null, fallbackKey: string): string {
    return err?.error?.detail ?? err?.error?.message ?? this.translate.instant(fallbackKey);
  }

  /** « 2026-03-01 » lu en calendrier local (pas minuit UTC, qui reculerait d'un jour). */
  private toDate(iso: string | null): Date | null {
    if (!iso) return null;
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  private toIso(d: Date): string {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
}

/** Une ligne pas encore facturée peut être retirée (mêmes statuts que le serveur). */
const CANCELLABLE = new Set(['EN_ATTENTE_CLIENT', 'EN_ATTENTE_DF', 'A_VERIFIER', 'RETOURNE']);
