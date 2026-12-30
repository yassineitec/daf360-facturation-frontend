import { Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, computed, inject, signal, untracked, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  AccordionCardComponent, ActionMenuComponent, ActionMenuItem, BadgeCell, ButtonComponent,
  CheckboxComponent, DafCellDirective, DataTableComponent, FilterField, FilterResult, FormFieldComponent,
  HelpPopoverComponent, MultiDatePickerComponent, StepperComponent, StepperConfig, StepperStep, TableColumn, TableConfig, TableRow,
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
import {
  TableSort, delegatedSort, newestFirst, searchTableRows, sortTableRows, tableTools, toTableSort,
} from '../../../shared/table-tools';
import { WipService } from '../wip/wip.service';
import { WipHistoryModalComponent } from '../wip/wip-history-modal.component';
import { MT_CLIENT_COL_WIDTH, WIP_MENU_COL_WIDTH, WipHistoryCardComponent } from '../wip/wip-history-card.component';
import { EmailPreviewModalComponent } from '../wip/email-preview-modal.component';
import { WipTmDetailTableComponent } from '../wip/wip-tm-detail-table.component';
import { WipTmCollaboratorDetailComponent } from '../wip/wip-tm-collaborator-detail.component';
import { WipHoursTotals } from '../wip/wip-hours-picker.component';
import { WipHoursPickerModalComponent } from '../wip/wip-hours-picker-modal.component';
import { DafModalComponent } from '../../../shared/daf-modal.component';

/**
 * WIP d'un TS en régie, dans l'onglet TS WIP — même écran que la carte « Régie Time &amp;
 * Materials » de l'onglet WIP de l'affaire (affaire-wip-tab) : mêmes étapes (Revue →
 * Vérification manuelle → Validation → Réponse client), même choix des heures
 * (app-wip-hours-picker), même pastille d'actions (période, export, détails, valider), même
 * historique : le montant confirmé par le client se saisit dans la colonne « Mt client » et se
 * valide par le menu d'actions (⋮) de la ligne, comme dans tous les WIP.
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
    AccordionCardComponent, ActionMenuComponent, ButtonComponent, CheckboxComponent, DafCellDirective,
    DataTableComponent, FormFieldComponent, HelpPopoverComponent,
    StepperComponent,
    EmailPreviewModalComponent, WipTmDetailTableComponent, WipTmCollaboratorDetailComponent, DafModalComponent,
    WipHoursPickerModalComponent, MultiDatePickerComponent, WipHistoryModalComponent, WipHistoryCardComponent,
  ],
  providers: [DisplayCurrencyPipe],
  styleUrl: './affaire-ts-wip-tab.component.scss',
  template: `
    <div class="flex flex-col gap-3">
      <daf-accordion-card class="wip-accordion"
        [options]="{ title: ('AFFAIRES.WIP.FORFAIT_ENTRY_TITLE' | translate), subtitle: ts.referenceTs,
                     icon: 'edit_calendar', variant: 'outlined', radius: 'lg' }"
        [(open)]="open">
        <div class="relative">

          <daf-stepper orientation="horizontal" class="wip-stepper-compact block mb-4"
            [steps]="steps()" [currentStep]="stepIndex()" [config]="stepperConfig()" />

          <!-- Même formulaire que la Régie de l'affaire : Période (1er champ, bornée aux dates
               du TS) · Heures à facturer (ouvre la fenêtre de sélection) · tuiles Heures /
               WIP calculé, puis vérification manuelle et « Valider le WIP ». -->
          <div class="wip-entry-form flex flex-col gap-4">
            <div class="wip-entry-grid wip-entry-grid--regie">
              <daf-multi-date-picker
                [value]="periodRange()"
                (valueChange)="onPeriodRange($event)"
                [config]="{ label: ('AFFAIRES.WIP.DECLARATION_PERIOD' | translate), required: true,
                            selectionMode: 'range', fullWidth: true }" />

              <div class="wip-hours-field" role="button" tabindex="0"
                [attr.aria-label]="'AFFAIRES.WIP.PICK.MODAL_TITLE' | translate"
                (click)="hoursOpen.set(true)" (keydown.enter)="hoursOpen.set(true)" (keydown.space)="$event.preventDefault(); hoursOpen.set(true)">
                <daf-form-field
                  [value]="hoursFieldText()"
                  [options]="{ label: ('AFFAIRES.WIP.PICK.FIELD_LABEL' | translate), required: true, readonly: true,
                               placeholder: ('AFFAIRES.WIP.PICK.FIELD_PH' | translate), suffixIcon: 'edit_note', fullWidth: true,
                               hint: selectionCleared() ? ('AFFAIRES.WIP.PICK.PERIOD_CLEARED' | translate) : '' }" />
              </div>

              <div class="flex flex-col gap-1.5">
                <span class="text-[10px] font-semibold uppercase tracking-wider text-outline">{{ 'AFFAIRES.WIP.PICK.TILE_HOURS' | translate }}</span>
                <div class="wip-cumul-tile wip-cumul-tile--neutral">
                  <span class="material-symbols-outlined text-[18px] text-on-surface-variant" aria-hidden="true">schedule</span>
                  <span class="text-[14px] font-bold text-on-surface whitespace-nowrap">{{ hoursText(totals()?.hours ?? 0) }}</span>
                </div>
              </div>

              <div class="flex flex-col gap-1.5">
                <span class="text-[10px] font-semibold uppercase tracking-wider text-outline">{{ 'AFFAIRES.WIP.CALCULATED' | translate }}</span>
                <div class="wip-cumul-tile">
                  <span class="material-symbols-outlined text-[18px] text-success" aria-hidden="true">check_circle</span>
                  <span class="text-[14px] font-bold text-on-surface whitespace-nowrap">
                    @if (loadingPreview()) {
                      …
                    } @else {
                      {{ ((preview()?.totalSell ?? 0) + (preview()?.carriedForwardAmount ?? 0)) | displayCurrency : ts.devise : 'stock' }}
                    }
                  </span>
                </div>
              </div>
            </div>

            @if (!loadingPreview() && preview(); as p) {
              @if (p.carriedForwardAmount > 0) {
                <p class="flex items-center gap-2 text-[12px] text-warning m-0">
                  <span class="material-symbols-outlined text-[18px]" aria-hidden="true">info</span>
                  {{ 'AFFAIRES.WIP.PICK.CARRIED_FORWARD' | translate: {
                       previous: (p.carriedForwardAmount | displayCurrency : ts.devise : 'stock'),
                       total: ((p.totalSell + p.carriedForwardAmount) | displayCurrency : ts.devise : 'stock') } }}
                </p>
              }
              @if (p.overBudget) {
                <p class="flex items-start gap-2 text-[12px] text-warning m-0">
                  <span class="material-symbols-outlined text-[18px]" aria-hidden="true">warning</span>
                  <span>{{ 'AFFAIRES.WIP.TS_REGIE.OVER_BUDGET' | translate: overBudgetParams() }}</span>
                </p>
              }
            }

            <div class="flex flex-wrap items-center justify-between gap-3">
              <!-- Même bas que la saisie Forfait ; l'export Excel est dans la fenêtre des heures. -->
              <daf-checkbox [checked]="manualVerified()"
                [options]="{ label: ('AFFAIRES.WIP.MANUAL_VERIFY_LABEL' | translate) }"
                (checkedChange)="manualVerified.set($event)" />
              <!-- Même bouton que « Soumettre l'avancement » du Forfait ; Détails et Aide dans le
                   menu (⋮) juste à côté, comme les actions des lignes de tableau. -->
              <div class="flex items-center gap-1">
                <daf-button [options]="{ variant: 'primary', size: 'sm', iconStart: 'send', iconEnd: 'chevron_right',
                                          label: ('AFFAIRES.WIP.SUBMIT_PROGRESS' | translate), loading: validating(),
                                          disabled: !canValidate() || loadingPreview() }"
                  (onClick)="validate()" />
                <div #menuAnchor class="inline-flex" (mouseleave)="helpOpen.set(false)">
                  <daf-action-menu [items]="cardMenu()"
                    [config]="{ label: ('AFFAIRES.WIP.ACTIONS' | translate) }"
                    (itemClick)="onCardMenu($event)" />
                </div>
                <daf-help-popover [anchor]="menuAnchor" [text]="helpText()" placement="top" align="end" [open]="helpOpen()" />
              </div>
            </div>

            @if (error()) {
              <p class="text-[12px] text-danger m-0">{{ error() }}</p>
            }
          </div>

          <app-wip-hours-picker-modal
            [open]="hoursOpen()" [subtitle]="ts.referenceTs + (dateFrom() && dateTo() ? ' · ' + periodText(dateFrom()!, dateTo()!) : '')"
            [dateFrom]="dateFrom()" [dateTo]="dateTo()" [devise]="ts.devise"
            [loadCollaborators]="collaboratorsFn" [loadEntries]="entriesFn"
            [resetKey]="pickerReset()" [reloadKey]="pickerReload()"
            [exportLoading]="exporting()" (exportClick)="exportExcel($event)"
            (applied)="onApplied($event)" (closed)="hoursOpen.set(false)" />
        </div>
      </daf-accordion-card>

      <!-- Historique WIP du TS : même carte Historique que tous les WIP (wip-history-card). -->
      <app-wip-history-card [title]="'AFFAIRES.WIP.HISTORY_TITLE' | translate"
        [loading]="loadingLines()"
        [rows]="filteredRows()" [columns]="columns()"
        [search]="historySearch()" (searchChange)="historySearch.set($event)"
        [filterFields]="modalFilterFields()" [filterConfig]="{ initialValues: historyFilters() }"
        (filterApply)="onHistoryFilterApply($event)" (filterReset)="onHistoryFilterApply({})"
        [exportDisabled]="!filteredRows().length" [exportLoading]="exportingHistory()"
        (export)="exportHistoryExcel(filteredRows())"
        (showAllClick)="showHistory.set(true)">
        <ng-template #body let-rows let-ctx="ctx">
          <daf-data-table [columns]="columns()" [rows]="rows"
            [config]="{ ...tableConfig(), ...ctx.sortConfig }" (sortChange)="ctx.onSort($event)">
            <!-- « Mt client » : champ tant que la ligne attend le client (vide = le montant
                 calculé est accepté), sinon le montant confirmé. Validé par le menu d'actions. -->
            <ng-template dafCell="mtClient" let-row>
              @if ($any(row['_line']).statut === 'EN_ATTENTE_CLIENT') {
                <div class="mt-client-field w-full min-w-0">
                  <daf-form-field
                    [value]="clientInput($any(row['_line']).id)"
                    (valueChange)="setClientInput($any(row['_line']).id, $event)"
                    [options]="{ type: 'number', align: 'end', fullWidth: true,
                                 placeholder: $any(row['_line']).montantHt + '' }" />
                </div>
              } @else {
                {{ row['mtClient'] }}
              }
            </ng-template>
            <ng-template dafCell="actions" let-row>
              @if (rowMenu(row).length) {
                <div class="flex justify-end">
                  <daf-action-menu [items]="rowMenu(row)"
                    [config]="{ label: ('AFFAIRES.WIP.ACTIONS' | translate) }"
                    (itemClick)="onRowMenu(row, $event)" />
                </div>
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
        </ng-template>
        <div footer class="flex flex-col gap-1">
          @if (lineError()) {
            <p class="text-[12px] text-danger m-0">{{ lineError() }}</p>
          }
          @if (clientError()) {
            <p class="text-[12px] text-danger m-0">{{ clientError() }}</p>
          }
        </div>
      </app-wip-history-card>

      <!-- Popup « Afficher tout » de l'historique — même daf modal que l'affaire. -->
      @if (showHistory()) {
        <!-- Popup partagée par tous les historiques WIP (app-wip-history-modal) : recherche,
             filtres, export, tableau, pagination — comme l'historique de l'affaire. -->
        <app-wip-history-modal [title]="('AFFAIRES.WIP.HISTORY_TITLE' | translate) + ' — ' + ts.referenceTs"
          [search]="historyModalSearch()" (searchChange)="onModalSearch($event)"
          [filterFields]="modalFilterFields()" [filterConfig]="{ initialValues: modalFilters() }"
          (filterApply)="onModalFilterApply($event)" (filterReset)="onModalFilterApply({})"
          [table]="historyModalTable"
          [exportDisabled]="!modalFilteredRows().length" [exportLoading]="exportingHistory()"
          (export)="exportHistoryExcel()"
          [currentPage]="modalPage()" [totalPages]="modalTotalPages()"
          [totalElements]="modalFilteredRows().length" [pageSize]="modalPageSize()"
          (pageChange)="modalPage.set($event)" (pageSizeChange)="onModalPageSizeChange($event)"
          (closed)="showHistory.set(false)">
          <daf-data-table #historyModalTable
            [columns]="modalColumns()" [rows]="modalPageRows()" [config]="modalTableConfig()"
            (sortChange)="onModalSort($event)" (resetClick)="onModalSort(null)" />
        </app-wip-history-modal>
      }

      @if (showDetails() && preview()) {
        <app-daf-modal [title]="('AFFAIRES.WIP.DETAILS' | translate) + ' — ' + ts.referenceTs" icon="visibility"
          [visible]="true" (closed)="closeDetails()">
          <div class="daf-modal-fill">
            @if (detailUserId() === null) {
              <app-wip-tm-detail-table class="daf-modal-grow" [hours]="preview()!.hours"
                [exportLoading]="exporting()" (exportClick)="exportExcel()"
                (collaboratorSelected)="detailUserId.set($event)" />
            } @else {
              <app-wip-tm-collaborator-detail class="daf-modal-grow" [hours]="preview()!.hours" [userId]="detailUserId()!"
                [exportLoading]="exporting()" (exportClick)="exportExcel()"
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
  private readonly wipSvc     = inject(WipService);
  private readonly invoiceSvc = inject(InvoiceService);
  private readonly router     = inject(Router);
  private readonly paths      = inject(FinancePaths);
  private readonly translate  = inject(TranslateService);
  private readonly currency   = inject(DisplayCurrencyPipe);
  private readonly toast      = inject(ToastService);
  private readonly emailPreviewModal = viewChild.required<EmailPreviewModalComponent>('emailPreviewModal');

  open         = signal(true);
  helpOpen     = signal(false);
  showDetails  = signal(false);
  showHistory  = signal(false);
  detailUserId = signal<number | null>(null);
  exporting    = signal(false);

  // ── Période ──────────────────────────────────────────────────────────────
  dateFrom = signal<string | null>(null);
  dateTo   = signal<string | null>(null);
  // Calendrier libre : toute date de tout mois est sélectionnable (aucune borne aux dates du TS).

  /** Valeur du sélecteur de période — même référence tant que la période ne change pas. */
  readonly periodRange = computed<Date[] | null>(() => {
    const from = this.toDate(this.dateFrom()), to = this.toDate(this.dateTo());
    return from && to ? [from, to] : null;
  });

  /** Période confirmée dans le sélecteur (`null` = vidée : on garde la période en cours). */
  onPeriodRange(value: Date | Date[] | null): void {
    if (!Array.isArray(value) || value.length !== 2) return;
    const from = this.toIso(value[0]), to = this.toIso(value[1]);
    if (from === this.dateFrom() && to === this.dateTo()) return;
    // Des heures étaient choisies : elles sortent de la période, on le dit sous le champ.
    this.selectionCleared.set(this.selection().length > 0);
    this.dateFrom.set(from);
    this.dateTo.set(to);
    // Le sélecteur vide sa sélection (ngOnChanges) : le calcul repart de zéro entrée.
    this.selection.set([]);
    this.manualVerified.set(false);
    this.loadPreview();
  }

  /** Menu (⋮) à côté de « Soumettre l'avancement » : Détails du calcul, Aide. */
  readonly cardMenu = computed<ActionMenuItem[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { id: 'details', icon: 'visibility', label: t('AFFAIRES.WIP.DETAILS'), disabled: !this.preview()?.hours?.length },
      { id: 'help',    icon: 'help',       label: t('AFFAIRES.WIP.MENU_HELP') },
    ];
  });

  onCardMenu(item: ActionMenuItem): void {
    if (item.id === 'details') this.showDetails.set(true);
    if (item.id === 'help') this.helpOpen.update(v => !v);
  }

  // ── Choix des heures (fenêtre app-wip-hours-picker-modal) ────────────────
  hoursOpen        = signal(false);
  /** Totaux de la sélection appliquée — résumé du champ et tuile Heures. */
  totals           = signal<WipHoursTotals | null>(null);
  selectionCleared = signal(false);

  readonly hoursFieldText = computed(() => {
    this.translate.currentLang();
    const t = this.totals();
    if (!t?.ids.length) return '';
    return this.translate.instant('AFFAIRES.WIP.PICK.FIELD_VALUE', {
      collaborators: t.collaborators, documents: t.documents, hours: this.hoursText(t.hours),
    });
  });

  /** « Appliquer la sélection » (ou vidage reçu fenêtre fermée) : calcul relancé si besoin. */
  onApplied(totals: WipHoursTotals): void {
    this.totals.set(totals);
    if (totals.ids.length) this.selectionCleared.set(false);
    const current = this.selection();
    const same = current.length === totals.ids.length && current.every((id, i) => id === totals.ids[i]);
    if (!same) this.onSelection(totals.ids);
  }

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

  private readonly clientInputs = signal<Map<number, number | null>>(new Map());

  /** Colonnes de la popup « Afficher tout » : lecture seule (montant client en texte, pas de menu). */
  readonly modalColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const line = (row: TableRow) => row['_line'] as TsRegieWipLine;
    return [
      { key: 'periode',  label: t('AFFAIRES.WIP.COL_PERIOD'), sortable: true, sortAccessor: r => line(r).periodDateFrom },
      { key: 'heures',   label: t('AFFAIRES.WIP.COL_HOURS'), align: 'right', sortable: true, sortAccessor: r => line(r).hours },
      { key: 'montant',  label: t('AFFAIRES.WIP.TS_REGIE.COL_AMOUNT'), align: 'right', sortable: true, sortAccessor: r => line(r).montantHt },
      { key: 'cout',     label: t('AFFAIRES.WIP.COL_COST'), align: 'right', sortable: true, sortAccessor: r => line(r).wipAmount },
      { key: 'mtClient', label: t('AFFAIRES.WIP.COL_MT_CLIENT'), align: 'right', sortable: true, width: MT_CLIENT_COL_WIDTH,
        sortAccessor: r => line(r).clientApprovedAmount },
      { key: 'statut',   label: t('AFFAIRES.WIP.COL_STATUS'), type: 'badge', sortable: true },
      { key: 'invoice',  label: t('AFFAIRES.WIP.COL_INVOICE'), sortable: true },
    ];
  });

  /** Colonnes de la carte : « Mt client » saisissable et menu d'actions en dernière colonne. */
  readonly columns = computed<TableColumn[]>(() => [
    ...this.modalColumns().map(c =>
      c.key === 'mtClient' || c.key === 'invoice' ? { ...c, type: 'custom' as const } : c),
    { key: 'actions', label: '', type: 'custom' as const, width: WIP_MENU_COL_WIDTH },
  ]);

  // ── Réponse du client, dans le tableau ───────────────────────────────────

  clientInput(lineId: number): number | null {
    return this.clientInputs().get(lineId) ?? null;
  }

  setClientInput(lineId: number, raw: unknown): void {
    const s = raw == null ? '' : String(raw).replace(/\s/g, '').replace(',', '.');
    const n = s === '' ? null : Number(s);
    this.clientInputs.update(m => new Map(m).set(lineId, n != null && Number.isFinite(n) ? n : null));
  }

  /** Champ vide = le client accepte tout le montant calculé. Pas de plafond ; seul un négatif bloque. */
  isClientAmountValid(line: TsRegieWipLine): boolean {
    const v = this.clientInput(line.id);
    return v === null || v >= 0;
  }

  /** Menu d'actions d'une ligne : seules les actions possibles pour son statut. */
  rowMenu(row: TableRow): ActionMenuItem[] {
    const line = row['_line'] as TsRegieWipLine;
    const items: ActionMenuItem[] = [];
    if (line.statut === 'EN_ATTENTE_CLIENT') {
      items.push({ id: 'validateClient', icon: 'check_circle',
                   label: this.translate.instant('AFFAIRES.WIP.VALIDATE_CLIENT_AMOUNT'),
                   disabled: !this.isClientAmountValid(line) || this.submittingLine() !== null });
    }
    if (CANCELLABLE.has(line.statut)) {
      items.push({ id: 'cancel', icon: 'close', variant: 'danger', label: this.translate.instant('AFFAIRES.WIP.CANCEL') });
    }
    return items;
  }

  onRowMenu(row: TableRow, item: ActionMenuItem): void {
    const line = row['_line'] as TsRegieWipLine;
    if (item.id === 'validateClient') this.confirmClientAmount(line);
    if (item.id === 'cancel') this.cancelLine(line);
  }

  readonly rows = computed<TableRow[]>(() => {
    const numbers = this.invoiceNumbers();
    const draft = this.translate.instant('AFFAIRES.WIP.INVOICE_DRAFT');
    return newestFirst(this.lines(), l => l.periodDateFrom, l => l.id).map(l => ({
      id:       l.id,
      periode:  this.periodText(l.periodDateFrom, l.periodDateTo),
      heures:   this.hoursText(l.hours),
      montant:  this.currency.transform(l.montantHt, l.devise || this.ts.devise, periodFxAt(l)),
      cout:     l.wipAmount != null ? this.currency.transform(l.wipAmount, l.devise || this.ts.devise, periodFxAt(l)) : '—',
      mtClient: l.clientApprovedAmount != null
        ? this.currency.transform(l.clientApprovedAmount, l.devise || this.ts.devise, periodFxAt(l)) : '—',
      statut:   { label: enumLabel(this.translate, 'BILLING_LINE_STATUT', l.statut),
                  options: { variant: BILLING_LINE_STATUT_BADGE[l.statut] ?? 'neutral', dot: true } } satisfies BadgeCell,
      invoice:  l.invoiceId != null ? (numbers.get(l.invoiceId) ?? draft + ' #' + l.invoiceId) : '—',
      _invoiceLabel: l.invoiceId != null ? (numbers.get(l.invoiceId) ?? draft + ' #' + l.invoiceId) : null,
      _line:    l,
    }));
  });

  /** Filtres de la carte Historique de l'onglet — mêmes champs que la popup. */
  readonly historyFilters = signal<FilterResult>({});

  readonly filteredRows = computed(() => {
    const f = this.historyFilters();
    return searchTableRows(this.rows().filter(row => this.matchesFilters(f, row)), this.columns(), this.historySearch());
  });

  onHistoryFilterApply(result: FilterResult): void {
    this.historyFilters.set(result);
  }

  private readonly baseTableConfig = computed<TableConfig>(() => ({
    hoverable:  false,
    emptyMessage: this.translate.instant('AFFAIRES.WIP.NO_HISTORY'),
    ...tableTools(this.translate),
  }));

  readonly tableConfig = computed<TableConfig>(() => ({ ...this.baseTableConfig(), showHeader: false }));

  // ── Popup « Afficher tout » : recherche, filtres, tri, pagination, export — même
  // mécanique que les popups d'historique de l'affaire (app-wip-history-modal). ─────────
  readonly modalFilters  = signal<FilterResult>({});
  readonly modalPage     = signal(0);
  readonly modalPageSize = signal(20);
  readonly modalSort     = signal<TableSort | null>(null);
  readonly exportingHistory = signal(false);

  readonly modalFilterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [{
      name: 'statut', label: t('AFFAIRES.WIP.COL_STATUS'), type: 'multiselect',
      // Limité aux statuts réellement présents dans l'historique.
      options: [...new Set(this.lines().map(l => l.statut))].sort()
        .map(value => ({ value, label: enumLabel(this.translate, 'BILLING_LINE_STATUT', value) })),
    }, {
      name: 'period', label: t('AFFAIRES.WIP.COL_PERIOD'), type: 'daterange',
    }, {
      name: 'amountMin', label: t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_MIN'), type: 'text',
      placeholder: t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_PH'),
    }, {
      name: 'amountMax', label: t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_MAX'), type: 'text',
      placeholder: t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_PH'),
    }];
  });

  /** Lignes de la popup après filtres et recherche, triées (le tri porte sur tout le jeu,
   *  avant la découpe en pages — la config passe donc manualSort via delegatedSort). */
  readonly modalFilteredRows = computed(() => {
    const f = this.modalFilters();
    const rows = this.rows().filter(row => this.matchesFilters(f, row));
    return sortTableRows(searchTableRows(rows, this.modalColumns(), this.historyModalSearch()),
      this.modalColumns(), this.modalSort());
  });

  /** Filtres Statut / Période / Montant min-max — partagés par la carte et la popup. */
  private matchesFilters(f: FilterResult, row: TableRow): boolean {
    const statuts = this.filterList(f['statut']);
    const range = Array.isArray(f['period']) && f['period'].length === 2 ? f['period'] as Date[] : null;
    const from = range ? this.toIso(range[0]) : null, to = range ? this.toIso(range[1]) : null;
    const min = this.parseAmount(this.filterText(f['amountMin'])), max = this.parseAmount(this.filterText(f['amountMax']));
    const l = row['_line'] as TsRegieWipLine;
    if (statuts.length && !statuts.includes(l.statut)) return false;
    // Chevauchement : la période de la ligne croise la plage choisie.
    if (from && to && !(l.periodDateFrom.slice(0, 10) <= to && l.periodDateTo.slice(0, 10) >= from)) return false;
    if (min != null && l.montantHt < min) return false;
    if (max != null && l.montantHt > max) return false;
    return true;
  }

  readonly modalTotalPages = computed(() =>
    Math.max(1, Math.ceil(this.modalFilteredRows().length / this.modalPageSize())));

  readonly modalPageRows = computed(() => {
    const start = this.modalPage() * this.modalPageSize();
    return this.modalFilteredRows().slice(start, start + this.modalPageSize());
  });

  readonly modalTableConfig = computed<TableConfig>(() => ({
    ...this.baseTableConfig(),
    stickyHeader: true,
    ...delegatedSort(untracked(this.modalSort)),
  }));

  onModalSearch(value: string): void {
    this.historyModalSearch.set(value);
    this.modalPage.set(0);
  }

  onModalFilterApply(result: FilterResult): void {
    this.modalFilters.set(result);
    this.modalPage.set(0);
  }

  onModalSort(event: Parameters<typeof toTableSort>[0]): void {
    this.modalSort.set(toTableSort(event));
    this.modalPage.set(0);
  }

  onModalPageSizeChange(size: number): void {
    this.modalPageSize.set(size);
    this.modalPage.set(0);
  }

  /** Même classeur que l'historique de l'affaire, restreint aux lignes affichées (carte ou popup). */
  exportHistoryExcel(rows: TableRow[] = this.modalFilteredRows()): void {
    const ids = rows.map(r => (r['_line'] as TsRegieWipLine).id);
    if (!ids.length || this.exportingHistory()) return;
    this.exportingHistory.set(true);
    this.wipSvc.exportTmHistory(this.affaireId, ids, this.translate.currentLang() || 'fr').subscribe({
      next: blob => {
        this.exportingHistory.set(false);
        saveBlob(blob, 'Historique_WIP_' + this.ts.referenceTs + '.xlsx');
      },
      error: err => {
        this.exportingHistory.set(false);
        readBlobError(err, this.translate.instant('AFFAIRES.WIP.EXPORT_ERROR')).then(msg => this.toast.error(msg));
      },
    });
  }

  /** Valeurs d'un multiselect (`string[]`) ; tolère un scalaire (ancien select). */
  private filterList(v: unknown): string[] {
    if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string' && x !== '');
    return typeof v === 'string' && v.trim() ? [v.trim()] : [];
  }

  /** Valeur texte d'un champ de filtre (un select peut renvoyer une liste d'une valeur). */
  private filterText(v: unknown): string {
    if (Array.isArray(v)) return v.length ? String(v[0]) : '';
    return v == null ? '' : String(v).trim();
  }

  private parseAmount(s: string): number | null {
    if (!s) return null;
    const n = Number(s.replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }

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
  /** `ids` : entrées cochées dans la fenêtre « Choisir les heures » (sélection en cours). */
  exportExcel(ids: number[] = this.selection()): void {
    const from = this.dateFrom(), to = this.dateTo();
    if (!ids.length || !from || !to || this.exporting()) return;
    this.exporting.set(true);
    this.svc.regieExport(this.affaireId, this.ts.tsId, { dateFrom: from, dateTo: to, recordIds: ids },
      this.translate.currentLang() || 'fr').subscribe({
      next: blob => {
        this.exporting.set(false);
        saveBlob(blob, 'WIP_' + this.ts.referenceTs + '_' + from + '_' + to + '.xlsx');
      },
      error: err => {
        this.exporting.set(false);
        readBlobError(err, this.translate.instant('AFFAIRES.WIP.EXPORT_ERROR')).then(msg => this.toast.error(msg));
      },
    });
  }

  /** Montant confirmé saisi dans la colonne « Mt client » — vide = le montant calculé. */
  confirmClientAmount(line: TsRegieWipLine): void {
    const lineId = line.id;
    const amount = this.clientInput(lineId) ?? line.montantHt;
    if (amount < 0 || this.submittingLine() !== null) return;
    this.submittingLine.set(lineId);
    this.clientError.set(null);
    this.svc.regieClientAmount(this.ts.tsId, lineId, amount).subscribe({
      next: () => {
        this.submittingLine.set(null);
        this.clientInputs.update(m => { const n = new Map(m); n.delete(lineId); return n; });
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
        this.clientInputs.update(m => { const n = new Map(m); n.delete(line.id); return n; });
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
