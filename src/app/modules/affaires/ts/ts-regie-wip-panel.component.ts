import { Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, computed, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  AccordionCardComponent, BadgeCell, ButtonComponent, CardComponent, CheckboxComponent, DafCellDirective,
  DataTableComponent, FormFieldComponent, HelpPopoverComponent, LoadingComponent, MultiDatePickerComponent,
  StatusBadgeComponent, StepperComponent, StepperConfig, StepperStep, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { TsProgressService } from './ts-progress.service';
import { TsProgressSummaryDto, TsRegieWipLine, TsRegieWipPreview } from './ts-progress.model';
import { InvoiceService } from '../../invoicing/invoice.service';
import { FinancePaths } from '../../../core/finance-paths';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { periodFxAt } from '../../../shared/display-sum';
import { BILLING_LINE_STATUT_BADGE, enumLabel } from '../../../shared/enum-labels';
import { tableTools } from '../../../shared/table-tools';
import { EmailPreviewModalComponent } from '../wip/email-preview-modal.component';
import { WipTmDetailTableComponent } from '../wip/wip-tm-detail-table.component';
import { WipTmCollaboratorDetailComponent } from '../wip/wip-tm-collaborator-detail.component';
import { DafModalComponent } from '../../../shared/daf-modal.component';
import { WipHoursDiagnosticsComponent } from '../wip/wip-hours-diagnostics.component';

/**
 * WIP d'un TS en régie, dans l'onglet TS WIP — le pendant, pour UN TS, de la carte « Régie
 * Time &amp; Materials » de l'onglet WIP de l'affaire (affaire-wip-tab) : mêmes étapes (Revue →
 * Vérification manuelle → Validation → Réponse client), même calcul affiché, mêmes Détails
 * par collaborateur, même email au client, même saisie du montant confirmé.
 *
 * Le calcul (TsRegieWipService) : heures APPROUVÉES du timesheet sur l'affaire parente, des
 * seuls collaborateurs du TS, pendant les dates du TS, au taux du TS (un taux journalier est
 * réparti sur 8 h). Une heure facturée ici ne peut plus l'être sur l'affaire, et inversement.
 */
@Component({
  selector: 'app-ts-regie-wip-panel',
  standalone: true,
  imports: [
    TranslatePipe, DisplayCurrencyPipe,
    AccordionCardComponent, ButtonComponent, CardComponent, CheckboxComponent, DafCellDirective,
    DataTableComponent, FormFieldComponent, HelpPopoverComponent, LoadingComponent, MultiDatePickerComponent,
    StatusBadgeComponent, StepperComponent,
    EmailPreviewModalComponent, WipTmDetailTableComponent, WipTmCollaboratorDetailComponent, DafModalComponent,
    WipHoursDiagnosticsComponent,
  ],
  providers: [DisplayCurrencyPipe],
  styleUrl: './affaire-ts-wip-tab.component.scss',
  template: `
    <div class="flex flex-col gap-3">
      <daf-accordion-card class="wip-accordion"
        [options]="{ title: ('AFFAIRES.WIP.REGIE_ENTRY_TITLE' | translate), subtitle: ts.referenceTs,
                     icon: 'schedule', variant: 'outlined', radius: 'lg' }"
        [(open)]="open">
        <div class="relative flex flex-col gap-5">
          <button type="button" #helpBtn
            class="absolute top-0 right-0 z-10 inline-flex items-center justify-center w-4 h-4 rounded-full
                   text-outline hover:text-tertiary focus:text-tertiary focus:outline-none
                   focus-visible:ring-2 focus-visible:ring-tertiary/40 transition-colors cursor-help"
            [attr.aria-label]="'AFFAIRES.WIP.HELP_ARIA' | translate"
            (mouseenter)="helpOpen.set(true)" (mouseleave)="helpOpen.set(false)"
            (focus)="helpOpen.set(true)" (blur)="helpOpen.set(false)">
            <span class="material-symbols-outlined text-[14px] leading-none" aria-hidden="true">info</span>
          </button>
          <daf-help-popover [anchor]="helpBtn" [text]="helpText()" placement="bottom" align="end" [open]="helpOpen()" />

          <daf-stepper orientation="horizontal" class="block"
            [steps]="steps()" [currentStep]="stepIndex()" [config]="stepperConfig()" />

          <!-- Période : calendrier de la lib, borné aux dates du TS. -->
          <div class="w-full sm:w-80">
            <daf-multi-date-picker
              [value]="range()"
              (valueChange)="onRangeChange($event)"
              [config]="{ label: ('AFFAIRES.WIP.PERIOD' | translate), selectionMode: 'range',
                          minDate: minDate() ?? undefined, maxDate: maxDate() ?? undefined, fullWidth: true }" />
          </div>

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

            <!-- WIP calculé | vérification | actions — même grille que la carte Régie de l'affaire. -->
            <div class="grid items-end gap-4" style="grid-template-columns: auto 1fr auto;">
              <div style="grid-column:1" class="flex flex-col gap-1">
                <p class="text-[11px] uppercase tracking-wide text-on-surface-variant">{{ 'AFFAIRES.WIP.CALCULATED' | translate }}</p>
                <p class="text-[20px] font-black text-success">
                  {{ (p.totalSell + p.carriedForwardAmount) | displayCurrency : ts.devise : 'stock' }}
                </p>
                <p class="text-[12px] text-on-surface-variant">
                  {{ 'AFFAIRES.WIP.TS_REGIE.HOURS_AND_COST' | translate: { hours: hoursText(totalHours()), period: periodText(p.dateFrom, p.dateTo) } }}
                  · {{ 'AFFAIRES.WIP.COL_COST' | translate }} {{ p.totalCost | displayCurrency : ts.devise : 'stock' }}
                </p>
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
                <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'visibility',
                                          title: ('AFFAIRES.WIP.DETAILS' | translate), disabled: !p.hours.length }"
                  (onClick)="showDetails.set(true)" />
                <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'check',
                                          title: ('AFFAIRES.WIP.VALIDATE' | translate), loading: validating(),
                                          disabled: !canValidate() }"
                  (onClick)="validate()" />
              </div>
            </div>

            @if (!p.hours.length && p.carriedForwardAmount <= 0) {
              <p class="text-[12px] text-on-surface-variant">{{ 'AFFAIRES.WIP.TS_REGIE.NO_HOURS' | translate }}</p>
            }
            <!-- Pourquoi ces heures (ou aucune) : timesheet, référence, collaborateurs, déjà facturées. -->
            <app-wip-hours-diagnostics [diagnostics]="p.diagnostics" />
          }

          @if (error()) {
            <p class="text-[12px] text-danger">{{ error() }}</p>
          }
        </div>
      </daf-accordion-card>

      <!-- Lignes WIP du TS : période, heures, montant, coût, réponse client, statut, facture. -->
      <daf-card [options]="{ variant: 'glass', radius: 'xl', padding: 'md' }" class="history-card-static">
        <div class="mb-3 flex items-center justify-between gap-2">
          <h3 class="flex items-center gap-2 text-[11px] font-black uppercase tracking-widest text-on-surface-variant">
            <span class="material-symbols-outlined text-[18px]">history</span>
            {{ 'AFFAIRES.WIP.HISTORY_TITLE' | translate }}
          </h3>
          <daf-badge [label]="lines().length + ' ' + ('AFFAIRES.WIP.HISTORY_COUNT_UNIT' | translate)"
            [options]="{ variant: 'neutral', size: 'sm' }" />
        </div>
        @if (loadingLines()) {
          <daf-loading class="ts-loading" [message]="'AFFAIRES.WIP.LOADING' | translate" />
        } @else {
          <daf-data-table [columns]="columns()" [rows]="rows()" [config]="tableConfig()">
            <ng-template dafCell="mtClient" let-row>
              @if ($any(row['_line']).statut === 'EN_ATTENTE_CLIENT') {
                <div class="mt-client-field w-32">
                  <daf-form-field
                    [value]="clientInput($any(row['_line']).id)"
                    (valueChange)="setClientInput($any(row['_line']).id, $event)"
                    [options]="{ type: 'number', align: 'end', fullWidth: true,
                                 placeholder: $any(row['_line']).montantHt + '',
                                 error: isClientAmountValid($any(row['_line'])) ? '' : ('AFFAIRES.WIP.CLIENT_AMOUNT_HINT' | translate) }" />
                </div>
              } @else if ($any(row['_line']).clientApprovedAmount != null) {
                {{ $any(row['_line']).clientApprovedAmount | displayCurrency : ts.devise : periodAt($any(row['_line'])) }}
              } @else {
                —
              }
            </ng-template>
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
  /** Après une validation, une réponse client ou une annulation : l'onglet recharge ses tuiles. */
  @Output() readonly changed = new EventEmitter<void>();

  private readonly svc        = inject(TsProgressService);
  private readonly invoiceSvc = inject(InvoiceService);
  private readonly router     = inject(Router);
  private readonly paths      = inject(FinancePaths);
  private readonly translate  = inject(TranslateService);
  private readonly currency   = inject(DisplayCurrencyPipe);
  private readonly emailPreviewModal = viewChild.required<EmailPreviewModalComponent>('emailPreviewModal');

  protected readonly periodAt = periodFxAt;

  open        = signal(true);
  helpOpen    = signal(false);
  showDetails = signal(false);
  detailUserId = signal<number | null>(null);

  // ── Période ──────────────────────────────────────────────────────────────
  dateFrom = signal<string | null>(null);
  dateTo   = signal<string | null>(null);
  readonly minDate = computed(() => this.toDate(this.ts?.dateDebut ?? null));
  readonly maxDate = computed(() => this.toDate(this.ts?.dateFin ?? null));

  private rangeCache: { key: string; range: Date[] } | null = null;
  /** Même référence tant que la période ne change pas : un nouveau tableau à chaque lecture
   *  ré-imposerait la plage à la lib pendant que l'utilisateur en choisit une autre. */
  range(): Date[] | null {
    const from = this.dateFrom(), to = this.dateTo();
    if (!from || !to) return null;
    const key = from + '|' + to;
    if (this.rangeCache?.key !== key) this.rangeCache = { key, range: [this.toDate(from)!, this.toDate(to)!] };
    return this.rangeCache.range;
  }

  onRangeChange(value: Date | Date[] | null): void {
    if (!Array.isArray(value) || value.length !== 2) return;
    this.dateFrom.set(this.toIso(value[0]));
    this.dateTo.set(this.toIso(value[1]));
    this.manualVerified.set(false);
    this.loadPreview();
  }

  // ── Calcul ───────────────────────────────────────────────────────────────
  preview        = signal<TsRegieWipPreview | null>(null);
  loadingPreview = signal(false);
  manualVerified = signal(false);
  validating     = signal(false);
  error          = signal<string | null>(null);

  readonly totalHours = computed(() =>
    (this.preview()?.hours ?? []).reduce((s, h) => s + (h.hoursValidated ?? 0), 0));

  readonly hasSomethingToBill = computed(() => {
    const p = this.preview();
    return !!p && (p.hours.length > 0 || p.carriedForwardAmount > 0);
  });

  readonly canValidate = computed(() =>
    this.hasSomethingToBill() && this.manualVerified() && !this.validating() && this.ts?.statut === 'INTEGRE');

  /** Rail : 1 Revue (un calcul à relire), 2 Vérification (case cochée), 3 Validation (prête),
   *  4 Réponse client (une ligne attend le client). Lecture seule, comme le rail AV. */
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
  lines        = signal<TsRegieWipLine[]>([]);
  loadingLines = signal(false);
  lineError    = signal<string | null>(null);
  private readonly invoiceNumbers = signal<Map<number, string | null>>(new Map());
  private readonly clientInputs   = signal<Map<number, number | null>>(new Map());
  private readonly submittingLine = signal<number | null>(null);

  readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const line = (row: TableRow) => row['_line'] as TsRegieWipLine;
    return [
      { key: 'periode', label: t('AFFAIRES.WIP.COL_PERIOD'), sortable: true, sortAccessor: r => line(r).periodDateFrom },
      { key: 'heures',  label: t('AFFAIRES.WIP.COL_HOURS'), align: 'right', sortable: true, sortAccessor: r => line(r).hours },
      { key: 'montant', label: t('AFFAIRES.WIP.TS_REGIE.COL_AMOUNT'), align: 'right', sortable: true, sortAccessor: r => line(r).montantHt },
      { key: 'cout',    label: t('AFFAIRES.WIP.COL_COST'), align: 'right', sortable: true, sortAccessor: r => line(r).wipAmount },
      { key: 'mtClient', label: t('AFFAIRES.WIP.COL_MT_CLIENT'), type: 'custom' },
      { key: 'statut',  label: t('AFFAIRES.WIP.COL_STATUS'), type: 'badge', sortable: true },
      { key: 'invoice', label: t('AFFAIRES.WIP.COL_INVOICE'), type: 'custom' },
    ];
  });

  readonly rows = computed<TableRow[]>(() => {
    const numbers = this.invoiceNumbers();
    const draft = this.translate.instant('AFFAIRES.WIP.INVOICE_DRAFT');
    return this.lines().map(l => ({
      id:      l.id,
      periode: this.periodText(l.periodDateFrom, l.periodDateTo),
      heures:  this.hoursText(l.hours),
      montant: this.currency.transform(l.montantHt, l.devise || this.ts.devise, periodFxAt(l)),
      cout:    l.wipAmount != null ? this.currency.transform(l.wipAmount, l.devise || this.ts.devise, periodFxAt(l)) : '—',
      statut:  { label: enumLabel(this.translate, 'BILLING_LINE_STATUT', l.statut),
                 options: { variant: BILLING_LINE_STATUT_BADGE[l.statut] ?? 'neutral', dot: true } } satisfies BadgeCell,
      _invoiceLabel: l.invoiceId != null ? (numbers.get(l.invoiceId) ?? draft + ' #' + l.invoiceId) : null,
      _line:   l,
    }));
  });

  readonly tableConfig = computed<TableConfig>(() => ({
    showHeader: false,
    hoverable:  false,
    emptyMessage: this.translate.instant('AFFAIRES.WIP.NO_HISTORY'),
    ...tableTools(this.translate),
    actions: [
      {
        id: 'validateClient', icon: 'check_circle',
        tooltip: this.translate.instant('AFFAIRES.WIP.VALIDATE_CLIENT_AMOUNT'),
        onClick: (row: TableRow) => this.confirmClientAmount(row['_line'] as TsRegieWipLine),
        hidden:   (row: TableRow) => (row['_line'] as TsRegieWipLine).statut !== 'EN_ATTENTE_CLIENT',
        disabled: (row: TableRow) => !this.isClientAmountValid(row['_line'] as TsRegieWipLine)
          || this.submittingLine() === (row['_line'] as TsRegieWipLine).id,
      },
      {
        id: 'cancel', icon: 'close', variant: 'danger',
        tooltip: this.translate.instant('AFFAIRES.WIP.CANCEL'),
        onClick: (row: TableRow) => this.cancelLine(row['_line'] as TsRegieWipLine),
        hidden:  (row: TableRow) => !CANCELLABLE.has((row['_line'] as TsRegieWipLine).statut),
      },
    ],
  }));

  // ── Cycle de vie ─────────────────────────────────────────────────────────

  ngOnChanges(changes: SimpleChanges): void {
    const prev = changes['ts']?.previousValue as TsProgressSummaryDto | undefined;
    if (!this.ts || (prev && prev.tsId === this.ts.tsId)) return;
    // Nouveau TS : on repart de zéro.
    this.preview.set(null);
    this.lines.set([]);
    this.manualVerified.set(false);
    this.error.set(null);
    this.lineError.set(null);
    this.clientInputs.set(new Map());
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
    this.loadingPreview.set(true);
    this.error.set(null);
    this.svc.regiePreview(tsId, from, to).subscribe({
      next: p => {
        if (tsId !== this.ts.tsId) return;
        this.preview.set(p);
        this.loadingPreview.set(false);
      },
      error: err => {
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
    this.validating.set(true);
    this.error.set(null);
    this.svc.regiePreviewEmail(tsId, p.dateFrom, p.dateTo).subscribe({
      next: email => {
        this.validating.set(false);
        this.emailPreviewModal().open(email, (subject, body, done) =>
          this.svc.regieValidate(tsId, p.dateFrom, p.dateTo, subject, body).subscribe({
            next: () => {
              done();
              this.manualVerified.set(false);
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

  clientInput(lineId: number): number | null {
    return this.clientInputs().get(lineId) ?? null;
  }

  setClientInput(lineId: number, raw: unknown): void {
    const s = raw == null ? '' : String(raw).replace(/\s/g, '').replace(',', '.');
    const n = s === '' ? null : Number(s);
    this.clientInputs.update(m => new Map(m).set(lineId, n != null && Number.isFinite(n) ? n : null));
  }

  /** Champ vide = le client accepte tout le montant calculé (même repli qu'au forfait). */
  isClientAmountValid(line: TsRegieWipLine): boolean {
    const v = this.clientInput(line.id);
    return v === null || (v >= 0 && v <= line.montantHt);
  }

  confirmClientAmount(line: TsRegieWipLine): void {
    const amount = this.clientInput(line.id) ?? line.montantHt;
    if (amount < 0 || amount > line.montantHt || this.submittingLine() !== null) return;
    this.submittingLine.set(line.id);
    this.lineError.set(null);
    this.svc.regieClientAmount(this.ts.tsId, line.id, amount).subscribe({
      next: () => {
        this.submittingLine.set(null);
        this.clientInputs.update(m => { const n = new Map(m); n.delete(line.id); return n; });
        this.loadLines();
        this.loadPreview();
        this.changed.emit();
      },
      error: err => {
        this.submittingLine.set(null);
        this.lineError.set(this.message(err, 'AFFAIRES.WIP.CLIENT_AMOUNT_ERROR'));
      },
    });
  }

  cancelLine(line: TsRegieWipLine): void {
    if (!confirm(this.translate.instant('AFFAIRES.WIP.CANCEL_LINE_CONFIRM'))) return;
    this.lineError.set(null);
    this.svc.regieCancel(this.ts.tsId, line.id).subscribe({
      next: () => {
        this.loadLines();
        this.loadPreview();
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
