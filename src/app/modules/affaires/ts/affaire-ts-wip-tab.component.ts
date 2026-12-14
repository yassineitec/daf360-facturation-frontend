import {
  Component, ElementRef, EventEmitter, HostListener, Input, OnDestroy, OnInit, Output, Renderer2,
  computed, inject, signal, untracked, viewChild,
} from '@angular/core';
import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, CardComponent, CheckboxComponent, FormFieldComponent, StatusBadgeComponent,
  DataTableComponent, DafCellDirective, TableColumn, TableConfig, TableRow, BadgeCell,
  TabsComponent, TabItem, LoadingComponent, AccordionCardComponent, MultiDatePickerComponent, MetricCardComponent,
  SearchToolbarComponent, SearchToolbarFilterConfig, FilterField, FilterResult, PaginationComponent,
  HelpPopoverComponent, StepperComponent, StepperConfig, StepperStep,
  ModalService,
} from '@khalilrebhiitec/daf360';
import { TsRegieWipPanelComponent } from './ts-regie-wip-panel.component';
import { ToastService } from '../../../core/toast.service';
import { TsProgressService, TsTauxSubmitBody } from './ts-progress.service';
import { TsProgressSummaryDto, TsTauxDto } from './ts-progress.model';
import { BillingService, LineDetailDto } from '../billing/billing.service';
import { LinkedInvoiceInfo, wipInvoicedProgress } from '../wip/wip-invoiced';
import { Router } from '@angular/router';
import { InvoiceService } from '../../invoicing/invoice.service';
import { FinancePaths } from '../../../core/finance-paths';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { periodFxAt } from '../../../shared/display-sum';
import { WIP_TAUX_STATUT_BADGE } from '../../../shared/enum-labels';
import { EmailPreviewModalComponent } from '../wip/email-preview-modal.component';
import { DafModalComponent } from '../../../shared/daf-modal.component';
import { UserStore } from '../../../core/user.store';
import { ExportService } from '../../../core/export.service';
import {
  TableSort, delegatedSort, searchTableRows, sortTableRows, tableTools, toTableSort,
} from '../../../shared/table-tools';
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';

/** Valeurs à plat du panneau Filtres : texte pour un select/montant, dates pour une plage. */
type TsFilterValues = Record<string, string | Date[] | null>;

/**
 * The "TS WIP" affaire tab — a TS is treated as a sub-affaire: its montantEstime plays the
 * ceiling role Affaire.contractAmount plays for AV, and progress against it is declared
 * period by period through the exact same submit -> client-notify-by-email ->
 * client-responds (possibly partially) -> DF-validates -> invoiced loop AV already uses
 * (TsProgressBillingService mirrors ProgressBillingService method-for-method). See
 * docs/superpowers/specs/2026-10-15-ts-wip-sub-affaire-design.md.
 *
 * Two-level view: a selector lists the affaire's INTEGRE/FACTURE TS with their cumulative
 * progress; selecting one opens its own AV-style declaration panel (period, %/amount toggle,
 * manual-verify checkbox, pending-client-response, history) scoped to that TS's id.
 */
@Component({
  selector: 'app-affaire-ts-wip-tab',
  standalone: true,
  imports: [ExcelExportButtonComponent, 
    TranslatePipe, DisplayCurrencyPipe,
    ButtonComponent, CardComponent, CheckboxComponent, FormFieldComponent, StatusBadgeComponent,
    DataTableComponent, DafCellDirective, TabsComponent, LoadingComponent, AccordionCardComponent,
    MultiDatePickerComponent, SearchToolbarComponent, PaginationComponent, NgTemplateOutlet,
    MetricCardComponent, EmailPreviewModalComponent, DafModalComponent,
    HelpPopoverComponent, StepperComponent, TsRegieWipPanelComponent,
  ],
  providers: [DisplayCurrencyPipe],
  styleUrl: './affaire-ts-wip-tab.component.scss',
  template: `
    <div class="flex flex-col gap-3">
      @if (errorMsg()) {
        <div class="rounded-lg bg-danger/10 px-3 py-2 text-body-sm text-danger">{{ errorMsg() }}</div>
      }

      @if (loadingSummaries() && summaries().length === 0) {
        <daf-loading class="ts-loading" [message]="'AFFAIRES.WIP.LOADING' | translate" />
      } @else if (summaries().length === 0) {
        <p class="text-body-sm text-on-surface-variant">{{ 'AFFAIRES.WIP.TS_SELECTOR_EMPTY' | translate }}</p>
      } @else if (selectedTs(); as ts) {
        <!-- ── Panneau de déclaration pour le TS sélectionné ───────────────── -->

        <!-- Variante 'default' (fond + ombre légère) et non 'outlined' : sans la bordure
             qui dessinait un cadre noir autour du panneau du TS. -->
        <daf-card [options]="{ variant: 'default', radius: 'lg' }">
          <div class="flex flex-col gap-4 p-4">
            <!-- ── Sélecteur de TS ─────────────────────────────────────────── -->
            <!-- En tête de la carte, le titre du TS en cours : un clic dessus ouvre, AU-DESSUS
                 du titre, la liste des TS (références seules) avec une recherche par
                 référence ; choisir une ligne bascule toute la carte sur ce TS. La liste est
                 le panneau #tsSelectorPanel plus bas (voir positionSelector). Le premier TS
                 est sélectionné d'office (voir loadSummaries). Le statut reste à droite. -->
            <div class="flex flex-wrap items-center justify-between gap-2">
              <button type="button" #tsTitleTrigger
                class="flex items-center gap-1 rounded-lg text-left
                       focus:outline-none focus-visible:ring-2 focus-visible:ring-tertiary"
                [attr.aria-expanded]="selectorOpen()"
                [attr.aria-label]="'AFFAIRES.WIP.TS_SELECTOR_TITLE' | translate"
                (click)="toggleSelector()">
                <!-- Mêmes classes que le titre de daf-accordion-card de la lib (« Saisir un
                     taux d'avancement » juste dessous) : 14px, gras, text-on-surface. -->
                <h3 class="flex items-center gap-2 text-[14px] font-bold text-on-surface daf-text-wrap m-0">
                  <span class="material-symbols-outlined text-[18px]" aria-hidden="true">receipt_long</span>{{ ts.referenceTs }} — {{ ts.intitule }}</h3>
                <span class="material-symbols-outlined text-label-md text-on-surface-variant transition-transform duration-200"
                  [class.rotate-180]="selectorOpen()" aria-hidden="true">expand_more</span>
              </button>
              <div class="flex items-center gap-2">
                <!-- Mode du TS (V149) : il décide de la carte de saisie ci-dessous. -->
                @if (modeLabel(ts); as mode) {
                  <daf-badge [label]="mode"
                    [options]="{ variant: isRegie(ts) ? 'info' : 'teal', size: 'sm' }" />
                }
                <daf-badge [label]="'ENUMS.TS_STATUT.' + ts.statut | translate"
                  [options]="{ variant: ts.statut === 'FACTURE' ? 'success' : 'warning', size: 'sm' }" />
              </div>
            </div>

            @if (isRegie(ts)) {
              <!-- Régie : enveloppe du TS, montant facturé (et sa part), reste, heures en WIP. -->
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <daf-metric-card
                  [label]="'AFFAIRES.WIP.TS_REGIE.KPI_BUDGET' | translate"
                  [value]="ts.montantEstime | displayCurrency : ts.devise : (ts.fxMonth ?? undefined)"
                  [options]="{ icon: 'receipt_long', iconColor: 'text-primary', iconBg: 'bg-primary/10',
                               valueColor: 'text-primary' }" />
                <daf-metric-card
                  [label]="('AFFAIRES.WIP.TS_REGIE.KPI_BILLED' | translate) + ' (' + ts.cumulTauxValide + '%)'"
                  [value]="ts.cumulMontantValide | displayCurrency : ts.devise : 'stock'"
                  [options]="{ icon: 'pending_actions', iconColor: 'text-teal', iconBg: 'bg-teal/10',
                               valueColor: 'text-primary' }" />
                <daf-metric-card
                  [label]="'AFFAIRES.WIP.TS_COL_REMAINING' | translate"
                  [value]="ts.remainingMontant | displayCurrency : ts.devise : 'stock'"
                  [options]="{ icon: 'account_balance_wallet', iconColor: 'text-warning', iconBg: 'bg-warning/10',
                               valueColor: ts.remainingMontant < 0 ? 'text-danger' : 'text-primary' }" />
                <daf-metric-card
                  [label]="'AFFAIRES.WIP.TS_REGIE.KPI_HOURS' | translate"
                  [value]="hoursText(ts.hoursInWip)"
                  [options]="{ icon: 'schedule', iconColor: 'text-info', iconBg: 'bg-info/10',
                               valueColor: 'text-primary' }" />
              </div>
            } @else {
            <!-- Les 3 chiffres du TS sur daf-metric-card, la tuile KPI de la lib — même
                 composant et même palette icône/couleur que la rangée KPI de la fiche affaire
                 (kpiTiles de affaire-detail). Classes de couleur en littéraux complets, pour
                 le scan Tailwind. Une colonne sur mobile, trois dès 640px. -->
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <daf-metric-card
                [label]="'AFFAIRES.WIP.TS_COL_MONTANT' | translate"
                [value]="ts.montantEstime | displayCurrency : ts.devise : (ts.fxMonth ?? undefined)"
                [options]="{ icon: 'receipt_long', iconColor: 'text-primary', iconBg: 'bg-primary/10',
                             valueColor: 'text-primary' }" />
              <daf-metric-card
                [label]="'AFFAIRES.WIP.TS_COL_CUMUL_PCT' | translate"
                [value]="ts.cumulTauxValide + '%'"
                [options]="{ icon: 'pending_actions', iconColor: 'text-teal', iconBg: 'bg-teal/10',
                             valueColor: 'text-primary' }" />
              <daf-metric-card
                [label]="'AFFAIRES.WIP.TS_COL_REMAINING' | translate"
                [value]="ts.remainingMontant | displayCurrency : ts.devise : 'stock'"
                [options]="{ icon: 'account_balance_wallet', iconColor: 'text-warning', iconBg: 'bg-warning/10',
                             valueColor: 'text-primary' }" />
            </div>
            }
          </div>
        </daf-card>

        @if (isRegie(ts)) {
          <!-- TS en régie : heures du timesheet au taux du TS, comme la régie de l'affaire. -->
          <app-ts-regie-wip-panel [ts]="ts" (changed)="onRegieChanged()" />
        } @else {
        @if (ts.statut !== 'FACTURE') {
          <!-- Formulaire de déclaration, dans sa propre carte repliable — même
               daf-accordion-card / classe wip-accordion que la saisie AV de affaire-wip-tab.
               Fermé à l'arrivée, il s'ouvre quand on choisit un TS dans la liste (voir
               onTsPick). -->
          <daf-accordion-card class="wip-accordion"
            [options]="{ title: ('AFFAIRES.WIP.FORFAIT_ENTRY_TITLE' | translate), subtitle: ts.referenceTs,
                         icon: 'edit_calendar', variant: 'outlined', radius: 'lg' }"
            [(open)]="declarationOpen">
            <div class="relative flex flex-col gap-4">
              <!-- Même aide (i) et même rail d'étapes que la carte Forfait de l'affaire. -->
              <button type="button" #tsHelpBtn
                class="absolute top-0 right-0 z-10 inline-flex items-center justify-center w-4 h-4 rounded-full
                       text-outline hover:text-tertiary focus:text-tertiary focus:outline-none
                       focus-visible:ring-2 focus-visible:ring-tertiary/40 transition-colors cursor-help"
                [attr.aria-label]="'AFFAIRES.WIP.HELP_ARIA' | translate"
                (mouseenter)="helpOpen.set(true)" (mouseleave)="helpOpen.set(false)"
                (focus)="helpOpen.set(true)" (blur)="helpOpen.set(false)">
                <span class="material-symbols-outlined text-[14px] leading-none" aria-hidden="true">info</span>
              </button>
              <daf-help-popover [anchor]="tsHelpBtn" [text]="'AFFAIRES.WIP.TS_FORFAIT_EXPLAIN' | translate"
                placement="bottom" align="end" [open]="helpOpen()" />

              <daf-stepper orientation="horizontal" class="block mb-2"
                [steps]="steps()" [currentStep]="stepIndex()" [config]="stepperConfig()" />

              <div class="self-start w-fit">
                <daf-tabs variant="pill" [tabs]="modeTabs()" [active]="inputMode()" (activeChange)="onModeTabChange($event)"
                  [tabsLabel]="'AFFAIRES.WIP.TAUX_MODE_ARIA' | translate" idPrefix="ts-wip-mode" />
              </div>

              <!-- Même ligne que la saisie AV de affaire-wip-tab : le champ % / montant, puis
                   la pastille d'actions (calendrier de la période + soumettre), puis la
                   période choisie. Le spaceur invisible reprend le style du <label> de
                   daf-form-field pour aligner la pastille sur le champ, pas sur son label. -->
              <div class="flex flex-wrap gap-3 items-start">
                <div class="taux-field-compact w-full sm:w-64">
                  @if (inputMode() === 'POURCENTAGE') {
                    <daf-form-field [value]="newTauxValue()" (valueChange)="newTauxValue.set(parseNumberInput($event))"
                      [options]="{ type: 'number', label: ('AFFAIRES.WIP.TS_TAUX_LABEL' | translate), fullWidth: true,
                                   hint: lastValidatedHint() }" />
                  } @else {
                    <daf-form-field [value]="newAmountValue()" (valueChange)="newAmountValue.set(parseNumberInput($event))"
                      [options]="{ type: 'number', label: ('AFFAIRES.WIP.TS_MONTANT_LABEL' | translate), fullWidth: true,
                                   hint: lastValidatedHint() }" />
                  }
                </div>

                <div class="flex flex-col gap-1.5">
                  <span class="invisible text-[10px] font-semibold uppercase tracking-wider" aria-hidden="true">&nbsp;</span>
                  <div class="wip-icon-actions w-fit h-10 flex items-center gap-1
                              bg-white/90 backdrop-blur-sm p-1 rounded-lg border border-outline-variant shadow-sm">
                    <daf-button #tsDatePickerTrigger
                      [options]="{ variant: 'ghost', size: 'sm', iconStart: 'calendar_month', title: ('AFFAIRES.WIP.PERIOD' | translate) }"
                      (onClick)="toggleDatePicker()" />
                    <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'send',
                                              title: ('AFFAIRES.WIP.TS_SUBMIT' | translate),
                                              loading: submittingTaux(), disabled: !canSubmitTaux() || !manualVerified() || submittingTaux() }"
                      (onClick)="submitTaux()" />
                    @if (editingTauxId()) {
                      <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'close', title: ('AFFAIRES.WIP.CANCEL_EDIT' | translate) }"
                        (onClick)="cancelEdit()" />
                    }
                  </div>
                </div>

                <div class="flex flex-col gap-1.5">
                  <span class="invisible text-[10px] font-semibold uppercase tracking-wider" aria-hidden="true">&nbsp;</span>
                  <span class="h-10 flex items-center text-[10px] font-semibold uppercase tracking-wider text-outline whitespace-nowrap">
                    {{ formatPeriod(periodDateFrom(), periodDateTo()) }}
                  </span>
                </div>
              </div>

              <!-- Même habillage que « WIP calculé » de l'affaire : libellé discret, montant en gros. -->
              @if (inputMode() === 'POURCENTAGE' && wipPreview() !== null) {
                <div>
                  <p class="text-[11px] uppercase tracking-wide text-on-surface-variant">{{ 'AFFAIRES.WIP.CALCULATED' | translate }}</p>
                  <p class="text-[20px] font-black text-success">{{ wipPreview() | displayCurrency : ts.devise : 'stock' }}</p>
                </div>
              }
              @if (wipPreviewPercent() !== null) {
                <div>
                  <p class="text-[11px] uppercase tracking-wide text-on-surface-variant">{{ 'AFFAIRES.WIP.CALCULATED_PERCENT' | translate }}</p>
                  <p class="text-[20px] font-black text-success">{{ wipPreviewPercent() }}%</p>
                </div>
              }

              <daf-form-field [value]="tauxComment()" (valueChange)="tauxComment.set($any($event))"
                [options]="{ type: 'textarea', label: ('AFFAIRES.WIP.TS_COMMENT_LABEL' | translate), fullWidth: true }" />

              <daf-checkbox [checked]="manualVerified()"
                [options]="{ label: ('AFFAIRES.WIP.MANUAL_VERIFY_LABEL' | translate) }"
                (checkedChange)="manualVerified.set($event)" />

              @if (tauxError()) {
                <p class="text-body-sm text-danger">{{ tauxError() }}</p>
              }
            </div>
          </daf-accordion-card>
        }

        @if (loadingTaux()) {
          <daf-loading class="ts-loading" [message]="'AFFAIRES.WIP.LOADING' | translate" />
        } @else if (tauxHistory().length > 0) {
          <!-- Titre + Recherche/Filtres dans une même carte, comme les historiques de
               affaire-wip-tab ; [table] ajoute à droite de Filtres la réinitialisation et le
               choix des colonnes du tableau juste dessous. -->
          <!-- À droite du titre : le compteur et les actions Export Excel / Afficher tout,
               dans la même pastille révélée au survol que l'historique Livrable de
               affaire-wip-tab. -->
          <daf-card [options]="{ variant: 'glass', padding: 'none', radius: 'xl' }" class="history-card-static"
            (mouseenter)="historyCardHovered.set(true)"
            (mouseleave)="historyCardHovered.set(false)">
            <div class="ts-toolbar-title flex items-center justify-between gap-2">
              <h3 class="flex items-center gap-2 text-[11px] font-black uppercase tracking-widest text-on-surface-variant">
                <span class="material-symbols-outlined text-[18px]">history</span>
                {{ 'AFFAIRES.WIP.TS_HISTORY_TITLE' | translate }}
              </h3>
              <div class="flex items-center gap-2">
                <daf-badge [label]="tauxHistory().length + ' ' + ('AFFAIRES.WIP.HISTORY_COUNT_UNIT' | translate)"
                  [options]="{ variant: 'neutral', size: 'sm' }" />
                <div class="wip-icon-actions flex items-center gap-1 transition-opacity duration-200
                            bg-white/90 backdrop-blur-sm p-1 rounded-lg border border-outline-variant shadow-sm"
                  [class.opacity-0]="!historyCardHovered()"
                  [class.opacity-100]="historyCardHovered()"
                  [class.pointer-events-none]="!historyCardHovered()">
                  <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'open_in_full',
                                            title: ('AFFAIRES.WIP.HISTORY_SHOW_ALL' | translate) }"
                    (onClick)="openHistoryPopup()" />
                </div>
              </div>
            </div>
            <daf-search-toolbar [card]="false"
              [placeholder]="'COMMON.TABLE.SEARCH_PLACEHOLDER' | translate"
              [value]="historySearch()" [debounce]="200"
              (valueChange)="historySearch.set($event)"
              [filterFields]="historyFilterFields()"
              [filterConfig]="historyFilterConfig()"
              (filterApply)="onHistoryFilterApply($event)"
              [table]="historyTable">
              <app-excel-export-button [title]="'AFFAIRES.DETAIL.TOOLBAR.EXPORT' | translate"
                [disabled]="!filteredHistoryRows().length"
                [loading]="exporting()"
                (pressed)="exportHistoryExcel(filteredHistoryRows())" />
            </daf-search-toolbar>
            <!-- Le tableau dans la même carte que le titre et la Recherche/Filtres. -->
            <div class="ts-history-body flex flex-col gap-2">
              <daf-data-table #historyTable [columns]="historyColumns()" [rows]="filteredHistoryRows()" [config]="historyConfig()">
                <ng-template dafCell="mtClient" let-row>
                  <ng-container [ngTemplateOutlet]="mtClientCell" [ngTemplateOutletContext]="{ $implicit: row, editable: true }" />
                </ng-template>
                <ng-template dafCell="factureProgress" let-row>
                  <ng-container [ngTemplateOutlet]="factureProgressCell" [ngTemplateOutletContext]="{ $implicit: row }" />
                </ng-template>
                <ng-template dafCell="invoices" let-row>
                  <ng-container [ngTemplateOutlet]="invoicesCell" [ngTemplateOutletContext]="{ $implicit: row }" />
                </ng-template>
              </daf-data-table>
              @if (clientAmountError()) {
                <p class="text-[12px] text-danger">{{ clientAmountError() }}</p>
              }
            </div>
          </daf-card>
        } @else {
          <p class="text-body-sm text-on-surface-variant">{{ 'AFFAIRES.WIP.TS_HISTORY_EMPTY' | translate }}</p>
        }
        }
      }

      <!-- Cellules partagées par le tableau Historique ET la popup "Afficher tout" (un
           dafCell appartient à UN daf-data-table, d'où le relais par ngTemplateOutlet). -->
      <ng-template #factureProgressCell let-row>
        @if (row['_remainderPending'] === null) {
          —
        } @else {
          <div class="flex flex-col gap-1">
            <span class="text-[12px] whitespace-nowrap">
              {{ pct(row['_montantFacture'], row['_raw'].montantIncremental) }}
            </span>
            @if (row['_isComplete']) {
              <daf-badge [label]="'AFFAIRES.WIP.FACTURE_COMPLETE' | translate"
                [options]="{ variant: 'success', size: 'sm', dot: true }" />
            } @else if (row['_montantFacture'] < 0.01) {
              <daf-badge [label]="'AFFAIRES.WIP.FILTER_INVOICING_NONE' | translate"
                [options]="{ variant: 'neutral', size: 'sm', dot: true }" />
            } @else {
              <daf-badge [label]="'AFFAIRES.WIP.FACTURE_PARTIAL' | translate:{ amount: pct(row['_remainderPending'], row['_raw'].montantIncremental) }"
                [options]="{ variant: 'warning', size: 'sm', dot: true }" />
            }
          </div>
        }
      </ng-template>

      <!-- « Facture » — même cellule que dafCell="invoices" de l'historique AV de
           affaire-wip-tab : un lien par facture liée (ligne d'origine + reprises de
           reliquat) ; clic → fiche facture. -->
      <ng-template #invoicesCell let-row>
        @if (!$any(row['_invoices']).length) {
          —
        } @else {
          <div class="flex flex-col items-start gap-1">
            @for (inv of $any(row['_invoices']); track inv.id) {
              <a class="text-[12px] font-semibold uppercase tracking-wider text-outline underline cursor-pointer whitespace-nowrap"
                (click)="$event.stopPropagation(); openInvoice(inv.id)">{{ inv.label }}</a>
            }
          </div>
        }
      </ng-template>

      <!-- « Mt client » — même cellule que dafCell="mtClient" de l'historique AV de
           affaire-wip-tab : un petit champ tant que la ligne attend le client (seulement si
           editable, pas dans la popup en lecture seule), sinon le montant confirmé, sinon —. -->
      <ng-template #mtClientCell let-row let-editable="editable">
        @if (editable && $any(row['_line'])?.statut === 'EN_ATTENTE_CLIENT') {
          <!-- daf-form-field de la lib (même champ que le taux / montant du formulaire) :
               aligné à droite comme un montant de colonne, sans devise ; le montant
               déclaré en placeholder (champ vide = on l'accepte, voir confirmClientAmount) ;
               message d'erreur de la lib si le montant saisi dépasse les bornes. -->
          <div class="mt-client-field w-32">
            <daf-form-field
              [value]="getClientAmountInput($any(row['_line']).id)"
              (valueChange)="setClientAmountInput($any(row['_line']).id, parseNumberInput($event))"
              [options]="{ type: 'number', align: 'end', fullWidth: true,
                           placeholder: $any(row['_line']).montantHt + '' }" />
          </div>
        } @else if ($any(row['_line'])?.clientApprovedAmount != null) {
          {{ $any(row['_line']).clientApprovedAmount | displayCurrency : historyDevise() : wipPeriodAt($any(row['_line'])) }}
        } @else {
          —
        }
      </ng-template>

      <!-- Popup "Afficher tout" de l'historique — même daf modal que la popup Historique de
           affaire-wip-tab (app-daf-modal), mêmes recherche/filtres que le tableau de l'onglet, plus tri sur tout le jeu
           filtré, pagination et export. Lecture seule : sans la colonne Actions, la
           modification se fait depuis le formulaire de l'onglet. -->
      @if (showHistoryPopup()) {
        <app-daf-modal [title]="('AFFAIRES.WIP.TS_HISTORY_TITLE' | translate) + (selectedTs() ? ' ' + selectedTs()!.referenceTs : '')" icon="history" [visible]="true" (closed)="showHistoryPopup.set(false)">
          <div class="daf-modal-fill">
              <div class="flex items-center gap-2 bg-white rounded-xl p-2">
                <daf-search-toolbar class="flex-1" [card]="false"
                  [placeholder]="'COMMON.TABLE.SEARCH_PLACEHOLDER' | translate"
                  [value]="historySearch()" [debounce]="200"
                  (valueChange)="onHistoryPopupSearch($event)"
                  [filterFields]="historyFilterFields()"
                  [filterConfig]="historyFilterConfig()"
                  (filterApply)="onHistoryFilterApply($event)"
                  [table]="historyPopupTable" />
                <app-excel-export-button [title]="'AFFAIRES.WIP.EXPORT_EXCEL' | translate"
                  [disabled]="!filteredHistoryRows().length"
                  [loading]="exporting()"
                  size="sm"
                  (pressed)="exportHistoryExcel(sortedHistoryRows())" />
              </div>
              <daf-data-table #historyPopupTable [columns]="historyPopupColumns()" [rows]="paginatedHistoryRows()" [config]="historyPopupConfig()"
                (sortChange)="onHistoryPopupSort($event)" (resetClick)="onHistoryPopupSort(null)">
                <ng-template dafCell="mtClient" let-row>
                  <ng-container [ngTemplateOutlet]="mtClientCell" [ngTemplateOutletContext]="{ $implicit: row, editable: false }" />
                </ng-template>
                <ng-template dafCell="factureProgress" let-row>
                  <ng-container [ngTemplateOutlet]="factureProgressCell" [ngTemplateOutletContext]="{ $implicit: row }" />
                </ng-template>
                <ng-template dafCell="invoices" let-row>
                  <ng-container [ngTemplateOutlet]="invoicesCell" [ngTemplateOutletContext]="{ $implicit: row }" />
                </ng-template>
              </daf-data-table>
              <daf-pagination class="wip-pagination"
                [currentPage]="historyPage()"
                [totalPages]="historyTotalPages()"
                [totalElements]="filteredHistoryRows().length"
                [pageSize]="historyPageSize()"
                [perPageLabel]="'AFFAIRES.WIP.HISTORY_PER_PAGE' | translate"
                [summaryLabel]="'AFFAIRES.WIP.HISTORY_SUMMARY' | translate"
                [firstPageLabel]="'AFFAIRES.WIP.HISTORY_FIRST_PAGE' | translate"
                [lastPageLabel]="'AFFAIRES.WIP.HISTORY_LAST_PAGE' | translate"
                [config]="{ showFirstLast: true }"
                (pageChange)="historyPage.set($event)"
                (pageSizeChange)="onHistoryPageSizeChange($event)" />
            </div>
        </app-daf-modal>
      }

      <!-- Panneau du calendrier de la période — même principe que avDatePickerPanel de
           affaire-wip-tab : toujours présent dans le DOM (hors des @if, sinon il pourrait
           être détruit pendant qu'il est sous <body>), déplacé vers <body> et positionné
           en fixed au-dessus de l'icône à l'ouverture (voir positionPortal()). -->
      <div #tsDatePickerPanel
        [style.display]="showDatePicker() ? 'block' : 'none'"
        [style.visibility]="datePickerVisible() ? 'visible' : 'hidden'"
        class="wip-date-picker-panel shadow-xl rounded-lg">
        <daf-multi-date-picker #tsPicker
          [value]="dateRange()"
          (valueChange)="onDateRangeChange($event)"
          [config]="{ selectionMode: 'range', inline: true, fullWidth: false }" />
        <button type="button" class="wip-date-picker-confirm-btn" (click)="closeDatePicker()">
          {{ 'AFFAIRES.WIP.APPLY' | translate }}
        </button>
      </div>

      <!-- Liste des TS ouverte depuis le titre de la carte — même principe que
           #tsDatePickerPanel : toujours présente dans le DOM, déplacée vers <body> et
           positionnée en fixed AU-DESSUS du titre à l'ouverture (voir positionSelector) ;
           daf-card est en overflow-hidden et couperait un panneau resté dans la carte.
           Habillage repris à l'identique du panneau de daf-select (lib) : cadre, champ de
           recherche, options en text-on-surface, option choisie en teal avec coche. -->
      <div #tsSelectorPanel
        [style.display]="selectorOpen() ? 'block' : 'none'"
        [style.visibility]="selectorVisible() ? 'visible' : 'hidden'"
        class="w-72 max-w-[90vw] overflow-hidden rounded-lg border border-outline-variant
               bg-surface-container-lowest shadow-xl">
        <div class="p-1.5 border-b border-outline-variant">
          <input type="text"
            [value]="selectorSearch()" (input)="onSelectorSearch($any($event.target).value)"
            [placeholder]="'AFFAIRES.WIP.TS_COL_REFERENCE' | translate"
            class="w-full px-2.5 py-1.5 text-body-md leading-5 rounded-md
                   bg-surface-container-low border border-outline-variant
                   focus:outline-none focus:border-tertiary
                   placeholder:text-on-surface-variant/50" />
        </div>
        <!-- Choix pour l'export : une case par TS, distincte du clic sur le nom (qui, lui,
             affiche le TS dans la carte). « Tout sélectionner » porte sur la liste FILTRÉE. -->
        @if (filteredSummaries().length) {
          <div class="flex items-center gap-1.5 px-2.5 py-1.5 border-b border-outline-variant text-body-sm text-on-surface-variant">
            <daf-checkbox
              [checked]="allFilteredChecked()"
              [indeterminate]="someFilteredChecked()"
              [options]="{ label: ('AFFAIRES.WIP.TS_SELECT_ALL' | translate) }"
              (checkedChange)="toggleAllFiltered($event)" />
          </div>
        }
        <ul class="m-0 max-h-52 list-none overflow-y-auto p-0 py-1">
          @for (s of filteredSummaries(); track s.tsId) {
            <li class="flex items-center gap-1.5 px-2.5 py-1.5 text-body-md leading-5
                       cursor-pointer transition-colors duration-150"
              [class]="s.tsId === selectedTsId() ? 'bg-tertiary/10 text-teal font-medium' : 'text-on-surface hover:bg-tertiary/10'"
              role="option" [attr.aria-selected]="s.tsId === selectedTsId()"
              (click)="onTsPick(s)">
              <!-- stopPropagation : cocher ne doit pas afficher le TS ni fermer la liste. -->
              <span class="shrink-0" (click)="$event.stopPropagation()">
                <daf-checkbox
                  [checked]="exportTsIds().has(s.tsId)"
                  [ariaLabel]="'AFFAIRES.WIP.TS_EXPORT_CHECK_ARIA' | translate: { ref: s.referenceTs }"
                  (checkedChange)="toggleExportTs(s.tsId, $event)" />
              </span>
              <span class="flex-1 min-w-0 truncate">{{ s.referenceTs }}</span>
              @if (modeLabel(s); as mode) {
                <daf-badge [label]="mode" [options]="{ variant: isRegie(s) ? 'info' : 'teal', size: 'sm' }" />
              }
              @if (s.tsId === selectedTsId()) {
                <span class="material-symbols-outlined text-teal text-label-sm shrink-0" aria-hidden="true">check</span>
              }
            </li>
          } @empty {
            <li class="px-2.5 py-1.5 text-body-sm leading-5 text-on-surface-variant text-center">
              {{ 'AFFAIRES.WIP.TS_SELECTOR_EMPTY' | translate }}
            </li>
          }
        </ul>
        @if (summaries().length) {
          <div class="p-1.5 border-t border-outline-variant">
            <daf-button
              [options]="{ variant: 'primary', size: 'sm', fullWidth: true, iconStart: 'download',
                           label: ('AFFAIRES.WIP.TS_EXPORT_SELECTED' | translate: { count: exportTsCount() }),
                           disabled: exportTsCount() === 0, loading: exporting() }"
              (onClick)="exportCheckedTs()" />
          </div>
        }
      </div>

      <app-email-preview-modal #emailPreviewModal />
    </div>
  `,
})
export class AffaireTsWipTabComponent implements OnInit, OnDestroy {
  @Input({ required: true }) affaire!: { id: number; devise: string; reference?: string | null };
  @Output() readonly dataChanged = new EventEmitter<void>();

  private readonly svc        = inject(TsProgressService);
  private readonly billingSvc = inject(BillingService);
  private readonly invoiceSvc = inject(InvoiceService);
  private readonly router     = inject(Router);
  private readonly paths      = inject(FinancePaths);
  private readonly translate  = inject(TranslateService);
  private readonly currency   = inject(DisplayCurrencyPipe);
  private readonly renderer   = inject(Renderer2);
  private readonly document   = inject(DOCUMENT);
  private readonly exportSvc  = inject(ExportService);
  private readonly modals     = inject(ModalService);
  private readonly toast      = inject(ToastService);
  private readonly userStore  = inject(UserStore);
  /** Export Excel en cours — état de chargement des deux boutons d'export. */
  readonly exporting = signal(false);

  /** Mois de conversion d'une ligne rattachée à une période (taux moyen de ce mois, comme le P&L). */
  protected readonly wipPeriodAt = periodFxAt;

  private readonly emailPreviewModal = viewChild.required<EmailPreviewModalComponent>('emailPreviewModal');

  errorMsg = signal<string | null>(null);

  // ── Sélecteur ──────────────────────────────────────────────────────────
  loadingSummaries = signal(false);
  summaries        = signal<TsProgressSummaryDto[]>([]);
  selectedTsId     = signal<number | null>(null);
  readonly selectedTs = computed<TsProgressSummaryDto | null>(() =>
    this.summaries().find(s => s.tsId === this.selectedTsId()) ?? null);

  /** Liste des TS ouverte au-dessus du titre de la carte — fermée à l'arrivée (le titre
   * montre déjà le TS sélectionné d'office), refermée dès qu'un TS est choisi. */
  selectorOpen   = signal(false);
  /** Recherche de la liste, sur la référence du TS. */
  selectorSearch = signal('');
  private selectorPositioned = signal(false);
  readonly selectorVisible = computed(() => this.selectorOpen() && this.selectorPositioned());

  private readonly selectorPanelRef   = viewChild<ElementRef<HTMLElement>>('tsSelectorPanel');
  private readonly selectorTriggerRef = viewChild<ElementRef<HTMLElement>>('tsTitleTrigger');

  readonly filteredSummaries = computed(() => {
    const q = this.selectorSearch().trim().toLowerCase();
    return q ? this.summaries().filter(s => s.referenceTs.toLowerCase().includes(q)) : this.summaries();
  });

  // ── Export de plusieurs TS (cases de la liste) ──────────────────────────────
  //
  // Indépendant du TS affiché : on coche ce qu'on veut exporter, on clique le nom pour
  // afficher. Les cases restent cochées d'une ouverture de la liste à l'autre.

  /** tsId cochés pour l'export. */
  readonly exportTsIds = signal<ReadonlySet<number>>(new Set());

  /** TS cochés, dans l'ordre de la liste — un id qui n'y est plus (rechargement) est ignoré. */
  private readonly checkedSummaries = computed(() =>
    this.summaries().filter(s => this.exportTsIds().has(s.tsId)));

  readonly exportTsCount = computed(() => this.checkedSummaries().length);

  readonly allFilteredChecked = computed(() => {
    const list = this.filteredSummaries();
    return list.length > 0 && list.every(s => this.exportTsIds().has(s.tsId));
  });

  readonly someFilteredChecked = computed(() =>
    !this.allFilteredChecked() && this.filteredSummaries().some(s => this.exportTsIds().has(s.tsId)));

  toggleExportTs(tsId: number, checked: boolean): void {
    const next = new Set(this.exportTsIds());
    if (checked) next.add(tsId); else next.delete(tsId);
    this.exportTsIds.set(next);
  }

  /** Coche / décoche les TS VISIBLES (après recherche), sans toucher aux autres. */
  toggleAllFiltered(checked: boolean): void {
    const next = new Set(this.exportTsIds());
    for (const s of this.filteredSummaries()) {
      if (checked) next.add(s.tsId); else next.delete(s.tsId);
    }
    this.exportTsIds.set(next);
  }

  /** Export backend (WipExportController « ts-selection ») : synthèse + historique des TS cochés. */
  exportCheckedTs(): void {
    const ids = this.checkedSummaries().map(s => s.tsId);
    if (!ids.length) return;
    const ref = (this.affaire.reference ?? String(this.affaire.id)).replace(/[^A-Za-z0-9-]+/g, '_');
    this.exportSvc.download(this.exportSvc.tsSelection(this.affaire.id, ids), `TS_WIP_${ref}.xlsx`, this.exporting);
  }

  toggleSelector(): void {
    if (this.selectorOpen()) {
      this.closeSelector();
      return;
    }
    this.selectorSearch.set('');
    this.selectorOpen.set(true);
    // Après un rendu : le panneau doit être affiché pour que sa hauteur soit mesurable. Les
    // écouteurs sont posés là aussi, pour que le clic qui ouvre ne referme pas aussitôt.
    requestAnimationFrame(() => {
      if (!this.selectorOpen()) return;
      this.positionSelector();
      this.document.addEventListener('scroll', this.repositionSelector, true);
      window.addEventListener('resize', this.repositionSelector);
      this.document.addEventListener('click', this.onSelectorOutsideClick, true);
    });
  }

  closeSelector(): void {
    this.selectorOpen.set(false);
    this.selectorPositioned.set(false);
    this.selectorSearch.set('');
    this.document.removeEventListener('scroll', this.repositionSelector, true);
    window.removeEventListener('resize', this.repositionSelector);
    this.document.removeEventListener('click', this.onSelectorOutsideClick, true);
  }

  /** La recherche raccourcit la liste : on repositionne pour que le bas du panneau reste
   * collé au-dessus du titre. */
  onSelectorSearch(value: string): void {
    this.selectorSearch.set(value);
    requestAnimationFrame(() => this.positionSelector());
  }

  private readonly repositionSelector = (): void => this.positionSelector();

  /** Un clic hors du panneau et du titre referme la liste. */
  private readonly onSelectorOutsideClick = (event: MouseEvent): void => {
    const target = event.target as Node | null;
    const panel = this.selectorPanelRef()?.nativeElement;
    const trigger = this.selectorTriggerRef()?.nativeElement;
    if (!target || panel?.contains(target) || trigger?.contains(target)) return;
    this.closeSelector();
  };

  /** Même mécanique que positionPortal() du calendrier : panneau déplacé sous <body>, en
   * fixed, toujours AU-DESSUS du titre et calé sur son bord gauche, borné à 8px des bords. */
  private positionSelector(): void {
    const panel = this.selectorPanelRef()?.nativeElement;
    const trigger = this.selectorTriggerRef()?.nativeElement;
    if (!panel || !trigger || !this.selectorOpen()) return;
    if (panel.parentElement !== this.document.body) {
      this.renderer.appendChild(this.document.body, panel);
    }
    // `fixed` + hors écran AVANT de mesurer, pour ne jamais lire une position en flux normal.
    this.renderer.setStyle(panel, 'position', 'fixed');
    this.renderer.setStyle(panel, 'top', '-9999px');
    this.renderer.setStyle(panel, 'left', '-9999px');
    this.renderer.setStyle(panel, 'z-index', '9999');

    const triggerRect = trigger.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const gap = 8;
    const left = Math.max(8, Math.min(triggerRect.left, window.innerWidth - panelRect.width - 8));
    const top = Math.max(8, triggerRect.top - gap - panelRect.height);
    this.renderer.setStyle(panel, 'top', `${top}px`);
    this.renderer.setStyle(panel, 'left', `${left}px`);
    this.selectorPositioned.set(true);
  }

  /** Accordéon de la saisie % / montant — fermé à l'arrivée, ouvert au choix d'un TS. */
  declarationOpen = signal(false);

  /** Choix dans la liste : bascule sur ce TS (rien à faire si c'est déjà le TS en cours),
   * referme la liste et ouvre la saisie. */
  onTsPick(ts: TsProgressSummaryDto): void {
    if (ts.tsId !== this.selectedTsId()) this.selectTs(ts);
    this.closeSelector();
    this.declarationOpen.set(true);
  }

  /** Passe à un autre TS : on referme ce qui appartenait au précédent (calendrier, popup)
   * et on vide son historique avant de charger celui du nouveau. */
  selectTs(ts: TsProgressSummaryDto): void {
    if (this.showDatePicker()) this.closeDatePicker();
    this.showHistoryPopup.set(false);
    this.tauxHistory.set([]);
    this.deletedHistory.set([]);
    this.lineHistory.set([]);
    this.clientAmountInputs.set(new Map());
    this.clientAmountError.set(null);
    this.selectedTsId.set(ts.tsId);
    this.resetForm();
    this.loadTauxHistory();
    this.loadLineHistory();
  }

  // ── Formulaire de déclaration ────────────────────────────────────────────
  private readonly now = new Date();
  periodDateFrom = signal(this.toIso(new Date(this.now.getFullYear(), this.now.getMonth(), 1)));
  periodDateTo   = signal(this.toIso(new Date(this.now.getFullYear(), this.now.getMonth() + 1, 0)));
  inputMode      = signal<'POURCENTAGE' | 'MONTANT'>('POURCENTAGE');
  newTauxValue   = signal<number | null>(null);
  newAmountValue = signal<number | null>(null);
  tauxComment    = signal('');
  manualVerified = signal(false);
  submittingTaux = signal(false);
  tauxError      = signal<string | null>(null);
  editingTauxId  = signal<number | null>(null);

  readonly modeTabs = computed<TabItem[]>(() => [
    { id: 'POURCENTAGE', label: this.translate.instant('AFFAIRES.WIP.TAUX_MODE_PERCENT') },
    { id: 'MONTANT',     label: this.translate.instant('AFFAIRES.WIP.TAUX_MODE_AMOUNT') },
  ]);

  // ── Calendrier de la période — repris de celui de la saisie AV de affaire-wip-tab
  // (showAvDatePicker/avDateRange/positionPortal...) : une seule plage choisie dans un
  // daf-multi-date-picker inline, ouvert au-dessus de l'icône calendrier. ──
  showDatePicker = signal(false);
  private datePickerPositioned = signal(false);
  readonly datePickerVisible = computed(() => this.showDatePicker() && this.datePickerPositioned());

  private readonly datePickerPanelRef = viewChild<ElementRef<HTMLElement>>('tsDatePickerPanel');
  private readonly datePickerTriggerRef = viewChild('tsDatePickerTrigger', { read: ElementRef });
  private readonly pickerRef = viewChild<MultiDatePickerComponent>('tsPicker');

  /** Vrai quand la sélection a été vidée ("Effacer", le "x" d'une date, ou le 1er clic d'une
   * nouvelle plage — les trois font émettre `null` à la lib) : le calendrier s'affiche vide,
   * mais periodDateFrom/periodDateTo gardent la dernière période valide. */
  private pickerCleared = signal(false);

  /** Référence mise en cache : `[value]` est relu à chaque détection de changements, et un
   * nouveau tableau à chaque fois ré-imposerait l'ancienne plage à la lib (annulant
   * "Effacer" et la date de début en attente d'une nouvelle plage). */
  private rangeCache: { from: string; to: string; range: Date[] } | null = null;

  dateRange(): Date[] | null {
    if (this.pickerCleared()) return null;
    const from = this.periodDateFrom();
    const to = this.periodDateTo();
    const c = this.rangeCache;
    if (!c || c.from !== from || c.to !== to) {
      this.rangeCache = { from, to, range: [new Date(from + 'T00:00:00'), new Date(to + 'T00:00:00')] };
    }
    return this.rangeCache!.range;
  }

  onDateRangeChange(value: Date | Date[] | null): void {
    // `null` = sélection vidée : on vide le calendrier et on le laisse ouvert.
    if (value === null) {
      this.pickerCleared.set(true);
      return;
    }
    if (!Array.isArray(value) || value.length !== 2) return;
    this.periodDateFrom.set(this.toIso(value[0]));
    this.periodDateTo.set(this.toIso(value[1]));
    this.pickerCleared.set(false);
    // Ne se referme pas tout seul : seul "Confirmer" (ou Échap) referme, comme en AV.
  }

  toggleDatePicker(): void {
    if (this.showDatePicker()) {
      this.closeDatePicker();
      return;
    }
    this.showDatePicker.set(true);
    // Après un rendu : le panneau doit être affiché pour que sa hauteur soit mesurable.
    requestAnimationFrame(() => this.positionPortal());
  }

  closeDatePicker(): void {
    this.showDatePicker.set(false);
    this.datePickerPositioned.set(false);
    // Fermé sans plage complète : on abandonne la date de début en attente.
    const picker = this.pickerRef();
    if (picker?.pendingRangeStart()) picker.reset();
    this.pickerCleared.set(false);
  }

  /** Même positionnement que positionPortal() de affaire-wip-tab : panneau déplacé sous
   * <body>, en fixed, toujours au-dessus de l'icône et calé sur son bord droit, borné à 8px
   * des bords de la fenêtre — jamais coupé par la carte. */
  private positionPortal(): void {
    const panel = this.datePickerPanelRef()?.nativeElement;
    const trigger = this.datePickerTriggerRef()?.nativeElement as HTMLElement | undefined;
    if (!panel || !trigger) return;
    if (panel.parentElement !== this.document.body) {
      this.renderer.appendChild(this.document.body, panel);
    }
    // `fixed` + hors écran AVANT de mesurer, pour ne jamais lire une position en flux normal.
    this.renderer.setStyle(panel, 'position', 'fixed');
    this.renderer.setStyle(panel, 'top', '-9999px');
    this.renderer.setStyle(panel, 'left', '-9999px');
    this.renderer.setStyle(panel, 'z-index', '9999');

    const triggerRect = trigger.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const gap = 8;
    let left = triggerRect.right - panelRect.width;
    left = Math.max(8, Math.min(left, window.innerWidth - panelRect.width - 8));
    const top = Math.max(8, triggerRect.top - gap - panelRect.height);
    this.renderer.setStyle(panel, 'top', `${top}px`);
    this.renderer.setStyle(panel, 'left', `${left}px`);
    this.datePickerPositioned.set(true);
  }

  /** En mode plage, le "x" d'une date de daf-multi-date-picker vide TOUTE la sélection. On
   * intercepte le clic en phase de capture : l'AUTRE date devient le début d'une nouvelle
   * plage en attente — même astuce que keepOtherDateOnChipRemove() de affaire-wip-tab. */
  private readonly onChipRemoveCapture = (event: MouseEvent): void => {
    const panel = this.datePickerPanelRef()?.nativeElement;
    const picker = this.pickerRef();
    const chipButtons = 'span.rounded-full > button';
    const btn = (event.target as HTMLElement | null)?.closest?.(chipButtons);
    const range = picker?.value();
    if (!panel || !picker || !btn || !panel.contains(btn) || !Array.isArray(range) || range.length !== 2) return;
    const idx = Array.from(panel.querySelectorAll(chipButtons)).indexOf(btn);
    if (idx !== 0 && idx !== 1) return;
    event.stopPropagation();
    picker.value.set(null); // → onDateRangeChange(null) : calendrier vidé, reste ouvert
    picker.pendingRangeStart.set(range[1 - idx]);
  };

  @HostListener('document:keydown.escape')
  onEscapeForDatePicker(): void {
    if (this.showDatePicker()) this.closeDatePicker();
    if (this.selectorOpen()) this.closeSelector();
  }

  /** Horodatage de suppression : « 09/12/2026 15:20 ». */
  private formatDateTime(d: string): string {
    return new Date(d).toLocaleString('fr-FR',
      { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  /** Même affichage que formatWipPeriod() de affaire-wip-tab : « Octobre 2026 » pour un mois
   * calendaire complet, sinon « 2026-10-05 → 2026-10-20 ». */
  formatPeriod(dateFrom: string, dateTo: string): string {
    const from = new Date(dateFrom + 'T00:00:00');
    const to = new Date(dateTo + 'T00:00:00');
    const lastDayOfFromMonth = new Date(from.getFullYear(), from.getMonth() + 1, 0).getDate();
    const isFullMonth = from.getDate() === 1
      && from.getFullYear() === to.getFullYear()
      && from.getMonth() === to.getMonth()
      && to.getDate() === lastDayOfFromMonth;
    if (!isFullMonth) return `${dateFrom} → ${dateTo}`;
    const locale = this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
    const label = from.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
    return label.charAt(0).toLocaleUpperCase() + label.slice(1);
  }

  onModeTabChange(id: string): void {
    if (id === 'POURCENTAGE' || id === 'MONTANT') this.inputMode.set(id);
  }

  parseNumberInput(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const n = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }

  /** Déclaration validée en cours de modification : hors cumul pour les contrôles (2026-12-11). */
  private readonly editedValidatedTaux = computed<TsTauxDto | null>(() => {
    const id = this.editingTauxId();
    const t = id ? this.tauxHistory().find(x => x.id === id) : undefined;
    return t && t.statut === 'VALIDE' ? t : null;
  });

  private readonly baseCumul = computed(() => {
    const ts = this.selectedTs();
    if (!ts) return 0;
    return Number((ts.cumulTauxValide - (this.editedValidatedTaux()?.tauxSaisi ?? 0)).toFixed(6));
  });

  private readonly baseRemaining = computed(() => {
    const ts = this.selectedTs();
    if (!ts) return 0;
    return Number((ts.remainingMontant + (this.editedValidatedTaux()?.montantIncremental ?? 0)).toFixed(3));
  });

  readonly effectiveTauxPercent = computed<number | null>(() => {
    const ts = this.selectedTs();
    if (!ts) return null;
    if (this.inputMode() === 'POURCENTAGE') return this.newTauxValue();
    const amount = this.newAmountValue();
    if (amount === null || !ts.montantEstime) return null;
    if (amount === this.baseRemaining()) return Number((100 - this.baseCumul()).toFixed(6));
    return Number(((amount / ts.montantEstime) * 100).toFixed(6));
  });

  readonly canSubmitTaux = computed(() => {
    const ts = this.selectedTs();
    if (!ts) return false;
    if (this.inputMode() === 'MONTANT') {
      const amount = this.newAmountValue();
      return amount !== null && amount > 0 && amount <= this.baseRemaining();
    }
    const taux = this.effectiveTauxPercent();
    if (taux === null || taux <= 0) return false;
    return Number((this.baseCumul() + taux).toFixed(6)) <= 100;
  });

  readonly wipPreview = computed<number | null>(() => {
    const ts = this.selectedTs();
    const taux = this.effectiveTauxPercent();
    if (!ts || taux === null) return null;
    if (Number((this.baseCumul() + taux).toFixed(6)) === 100 && this.baseRemaining() > 0) {
      return this.baseRemaining();
    }
    return Number(((taux * ts.montantEstime) / 100).toFixed(3));
  });

  /** Équivalent en % d'un montant saisi (mode Montant) — « Pourcentage calculé », comme la
   *  saisie AV de l'affaire. */
  readonly wipPreviewPercent = computed<number | null>(() =>
    this.inputMode() === 'MONTANT' ? this.effectiveTauxPercent() : null);

  // ── Alignement sur la carte Forfait de l'affaire : rail d'étapes, aide (i), indices ──

  /** Une ligne du TS attend la réponse du client. */
  readonly awaitingClient = computed(() => this.lineHistory().some(l => l.statut === 'EN_ATTENTE_CLIENT'));

  /** Rail en lecture seule, mêmes 4 étapes et même logique que avStepIndex de l'affaire. */
  readonly stepIndex = computed<number>(() => {
    if (this.awaitingClient()) return 3;
    if (this.manualVerified()) return 2;
    if (this.effectiveTauxPercent() !== null && this.canSubmitTaux()) return 1;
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

  helpOpen = signal(false);

  /** Indices sous le champ : le cumul validé en % ou en montant, comme l'AV de l'affaire. */
  readonly lastValidatedHint = computed(() => {
    const ts = this.selectedTs();
    if (!ts) return '';
    const label = this.translate.instant('AFFAIRES.WIP.LAST_VALIDATED');
    return this.inputMode() === 'POURCENTAGE'
      ? label + ' : ' + ts.cumulTauxValide + '%'
      : label + ' : ' + this.currency.transform(ts.cumulMontantValide, ts.devise, 'stock');
  });

  // ── Mode du TS ──────────────────────────────────────────────────────────

  /** Un TS en régie se facture sur ses heures (app-ts-regie-wip-panel) ; un TS au forfait ou
   *  créé avant la configuration « sous-affaire » garde la déclaration % / montant. */
  isRegie(ts: TsProgressSummaryDto | null): boolean {
    return ts?.billingMode === 'REGIE';
  }

  modeLabel(ts: TsProgressSummaryDto): string | null {
    return ts.billingMode ? this.translate.instant('AFFAIRES.wizard.shell.mode.' + ts.billingMode) : null;
  }

  hoursText(h: number | null | undefined): string {
    return (h ?? 0).toLocaleString(this.translate.currentLang() || 'fr', { maximumFractionDigits: 2 }) + ' h';
  }

  /** Une ligne du TS en régie a changé : tuiles et liste à jour, fiche prévenue. */
  onRegieChanged(): void {
    this.loadSummaries();
    this.dataChanged.emit();
  }

  private resetForm(): void {
    if (this.showDatePicker()) this.closeDatePicker();
    this.periodDateFrom.set(this.toIso(new Date(this.now.getFullYear(), this.now.getMonth(), 1)));
    this.periodDateTo.set(this.toIso(new Date(this.now.getFullYear(), this.now.getMonth() + 1, 0)));
    this.inputMode.set('POURCENTAGE');
    this.newTauxValue.set(null);
    this.newAmountValue.set(null);
    this.tauxComment.set('');
    this.manualVerified.set(false);
    this.editingTauxId.set(null);
    this.tauxError.set(null);
  }

  private buildSubmitBody(): TsTauxSubmitBody {
    return {
      periodDateFrom: this.periodDateFrom(),
      periodDateTo: this.periodDateTo(),
      tauxSaisi: this.inputMode() === 'POURCENTAGE' ? (this.newTauxValue() ?? 0) : 0,
      commentaire: this.tauxComment() || null,
      montantSaisi: this.inputMode() === 'MONTANT' ? this.newAmountValue() : null,
    };
  }

  submitTaux(): void {
    const tsId = this.selectedTsId();
    if (!tsId || !this.canSubmitTaux() || this.submittingTaux()) return;
    this.submittingTaux.set(true);
    this.tauxError.set(null);
    const body = this.buildSubmitBody();
    this.svc.previewTauxEmail(tsId, body).subscribe({
      next: preview => {
        this.submittingTaux.set(false);
        this.emailPreviewModal().open(preview, (subject, mailBody, done) =>
          this.doSubmitTaux(tsId, { ...body, emailSubject: subject, emailBody: mailBody }, done));
      },
      error: err => {
        this.submittingTaux.set(false);
        this.tauxError.set(err?.error?.detail ?? this.translate.instant('AFFAIRES.WIP.TS_SUBMIT_ERROR'));
      },
    });
  }

  private doSubmitTaux(tsId: number, body: TsTauxSubmitBody, done: (errorMessage?: string) => void): void {
    const editingId = this.editingTauxId();
    const obs = editingId ? this.svc.updateTaux(editingId, body) : this.svc.submitTaux(tsId, body);
    obs.subscribe({
      next: () => {
        done();
        this.resetForm();
        this.loadTauxHistory();
        this.loadLineHistory();
        this.loadSummaries();
        this.dataChanged.emit();
      },
      error: err => done(err?.error?.detail ?? this.translate.instant('AFFAIRES.WIP.TS_SUBMIT_ERROR')),
    });
  }

  editTaux(taux: TsTauxDto): void {
    this.editingTauxId.set(taux.id);
    this.periodDateFrom.set(taux.periodDateFrom);
    this.periodDateTo.set(taux.periodDateTo);
    this.inputMode.set('POURCENTAGE');
    this.newTauxValue.set(taux.tauxSaisi);
    this.tauxComment.set(taux.commentaire ?? '');
    this.manualVerified.set(false);
    this.declarationOpen.set(true);
  }

  cancelEdit(): void {
    this.resetForm();
  }

  /** Suppression logique, après confirmation dans une modale de la lib (plus de confirm()). */
  deleteTaux(taux: TsTauxDto): void {
    const t = (k: string) => this.translate.instant(k, {
      periode: this.formatPeriod(taux.periodDateFrom, taux.periodDateTo),
    });
    this.modals.open({
      title: t('AFFAIRES.WIP.TS_DELETE_TITLE'),
      icon:  'delete',
      size:  'sm',
      body:  t(taux.statut === 'VALIDE' ? 'AFFAIRES.WIP.TS_DELETE_CONFIRM_VALIDE' : 'AFFAIRES.WIP.TS_DELETE_CONFIRM'),
      buttons: [
        { label: t('AFFAIRES.WIP.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: t('AFFAIRES.WIP.DELETE'), variant: 'primary', icon: 'delete',
          action: r => {
            r.close();
            this.svc.deleteTaux(taux.id).subscribe({
              next: () => { this.toast.success(t('AFFAIRES.WIP.TS_DELETE_SUCCESS')); this.reloadAfterChange(); },
              error: err => this.toast.error(err?.error?.message ?? err?.error?.detail
                ?? this.translate.instant('AFFAIRES.WIP.TS_SUBMIT_ERROR')),
            });
          },
        },
      ],
    });
  }

  /** Restauration : une déclaration en attente retrouve une ligne « en attente client ». */
  restoreTaux(taux: TsTauxDto): void {
    const t = (k: string) => this.translate.instant(k, {
      periode: this.formatPeriod(taux.periodDateFrom, taux.periodDateTo),
    });
    this.modals.open({
      title: t('AFFAIRES.WIP.TS_RESTORE_TITLE'),
      icon:  'restore_from_trash',
      size:  'sm',
      body:  t('AFFAIRES.WIP.TS_RESTORE_BODY'),
      buttons: [
        { label: t('AFFAIRES.WIP.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: t('AFFAIRES.WIP.RESTORE'), variant: 'primary', icon: 'restore_from_trash',
          action: r => {
            r.close();
            this.svc.restoreTaux(taux.id).subscribe({
              next: () => { this.toast.success(t('AFFAIRES.WIP.TS_RESTORE_SUCCESS')); this.reloadAfterChange(); },
              error: err => this.toast.error(err?.error?.message ?? err?.error?.detail
                ?? this.translate.instant('AFFAIRES.WIP.TS_RESTORE_ERROR')),
            });
          },
        },
      ],
    });
  }

  private reloadAfterChange(): void {
    this.loadTauxHistory();
    this.loadLineHistory();
    this.loadSummaries();
    this.dataChanged.emit();
  }

  // ── Historique des déclarations ──────────────────────────────────────────
  loadingTaux = signal(false);
  tauxHistory = signal<TsTauxDto[]>([]);

  private loadTauxHistory(): void {
    const tsId = this.selectedTsId();
    if (!tsId) return;
    this.loadingTaux.set(true);
    this.svc.getTauxHistory(tsId).subscribe({
      next:  list => { this.tauxHistory.set(list); this.loadingTaux.set(false); },
      error: () => this.loadingTaux.set(false),
    });
    this.loadDeletedTaux();
  }

  /** Déclarations supprimées — demandées au serveur seulement si elles sont affichées. */
  readonly showDeleted    = signal(false);
  readonly deletedHistory = signal<TsTauxDto[]>([]);

  private loadDeletedTaux(): void {
    const tsId = this.selectedTsId();
    if (!tsId || !this.showDeleted()) { this.deletedHistory.set([]); return; }
    this.svc.getDeletedTauxHistory(tsId).subscribe({
      next:  list => this.deletedHistory.set(list),
      error: () => this.deletedHistory.set([]),
    });
  }

  readonly historyColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    // Mêmes colonnes, libellés et ordre que tauxHistoryColumns de affaire-wip-tab
    // (historique AV). Tri local sur les valeurs brutes (l'historique arrive entier, sans
    // pagination) : la cellule affiche du texte formaté, qui ne se trie ni chronologiquement
    // ni numériquement. Le cumul reste celui de la ligne, il ne change pas avec le tri.
    const raw = (row: TableRow) => row['_raw'] as TsTauxDto;
    return [
      { key: 'periode',  label: t('AFFAIRES.WIP.COL_PERIOD'), sortable: true,
        sortAccessor: row => raw(row).periodDateFrom },
      { key: 'taux',     label: t('AFFAIRES.WIP.COL_TAUX'), sortable: true,
        sortAccessor: row => raw(row).tauxSaisi },
      { key: 'cumul',    label: t('AFFAIRES.WIP.COL_CUMUL'), sortable: true,
        sortAccessor: row => row['_cumul'] as number },
      { key: 'montant',  label: t('AFFAIRES.WIP.COL_INCREMENT'), sortable: true,
        sortAccessor: row => raw(row).montantIncremental },
      // Même colonne que « MT Client » de l'historique AV : saisie inline en attente client.
      { key: 'mtClient', label: t('AFFAIRES.WIP.COL_MT_CLIENT'), type: 'custom', sortable: true,
        sortAccessor: row => (row['_line'] as (LineDetailDto & { clientApprovedAmount?: number | null }) | null)
          ?.clientApprovedAmount ?? null },
      { key: 'factureProgress', label: t('AFFAIRES.WIP.COL_FACTURE_PROGRESS'), type: 'custom', sortable: true,
        sortAccessor: row => this.ratio(row['_montantFacture'] as number | null, raw(row).montantIncremental) },
      { key: 'statut',   label: t('AFFAIRES.WIP.COL_STATUS'), type: 'badge', sortable: true },
      { key: 'invoices', label: t('AFFAIRES.WIP.COL_INVOICE'), type: 'custom', sortable: true,
        sortAccessor: row => (row['_invoices'] as { label: string }[])[0]?.label ?? null },
      // Colonne « Supprimée le » : seulement quand les déclarations supprimées sont affichées.
      ...(this.showDeleted() ? [{
        key: 'deletedAt', label: t('AFFAIRES.WIP.COL_DELETED_AT'), sortable: true,
        sortAccessor: (row: TableRow) => raw(row).deletedAt ?? null,
      } satisfies TableColumn] : []),
    ];
  });

  readonly historyRows = computed<TableRow[]>(() => {
    const devise = this.selectedTs()?.devise ?? this.affaire.devise;
    const lines = this.lineHistory();
    const invoiceNumbers = this.invoiceNumbers();
    const invoiceInfo = this.invoiceInfo();
    const draftLabel = this.translate.instant('AFFAIRES.WIP.INVOICE_DRAFT');
    let runningCumul = 0;
    // Les supprimées (liste vide tant que la case n'est pas cochée) s'intercalent par
    // période, mais n'entrent pas dans le cumul. Tri stable : l'ordre serveur est gardé.
    const all = [...this.tauxHistory(), ...this.deletedHistory()]
      .sort((a, b) => a.periodDateFrom.localeCompare(b.periodDateFrom));
    return all.map(t => {
      // Arrondi à 6 décimales à chaque étape, comme tauxHistoryRows de affaire-wip-tab :
      // l'addition flottante dérive (33.846 + 11.109 → 44.955000000000005).
      if (!t.deleted) runningCumul = Number((runningCumul + t.tauxSaisi).toFixed(6));
      // Une déclaration supprimée pointe encore vers sa ligne ANNULE : on ne l'affiche pas.
      const billingLine = !t.deleted && t.billingLineId != null
        ? lines.find(l => l.id === t.billingLineId) ?? null : null;
      return {
        id:       t.id,
        periode:  this.formatPeriod(t.periodDateFrom, t.periodDateTo),
        taux:     t.tauxSaisi + '%',
        cumul:    t.deleted ? '—' : runningCumul + '%',
        _cumul:   t.deleted ? null : runningCumul,
        deletedAt: t.deletedAt ? this.formatDateTime(t.deletedAt) : '—',
        // Montant d'une période : taux moyen du mois de la période (celui de sa ligne de
        // facturation si elle existe), comme le P&L — pas le taux du mois en cours.
        montant:  this.currency.transform(t.montantIncremental, devise, periodFxAt(billingLine ?? t)),
        // Pastille de la lib avec point coloré, comme le statut de l'historique AV — son
        // libellé est lu par la recherche et le tri.
        // Une déclaration supprimée affiche « Supprimée » à la place de son statut.
        statut:   t.deleted
          ? { label: this.translate.instant('AFFAIRES.WIP.DELETED_BADGE'),
              options: { variant: 'neutral', dot: true } } satisfies BadgeCell
          : { label: this.translate.instant('ENUMS.WIP_TAUX_STATUT.' + t.statut),
              options: { variant: this.tauxBadgeVariant(t.statut), dot: true } } satisfies BadgeCell,
        _raw:     t,
        _line:    billingLine,
        ...this.factureProgress(t, t.deleted ? [] : lines, invoiceInfo),
        // Colonne « Facture » (cellule #invoicesCell) : un lien par facture de la chaîne.
        _invoices: (t.deleted ? [] : this.chainInvoiceIds(t, lines)).map(id => ({
          id, label: invoiceNumbers.get(id) ?? `${draftLabel} #${id}`,
        })),
      } satisfies TableRow;
    });
  });

  readonly historyConfig = computed<TableConfig>(() => ({
    // false comme tauxHistoryConfig de affaire-wip-tab : masque la barre de titre de la
    // carte du tableau (vide ici, le titre est déjà dans la carte Recherche/Filtres).
    showHeader: false,
    hoverable:  false,
    emptyMessage: this.translate.instant('AFFAIRES.WIP.NO_HISTORY'),
    ...tableTools(this.translate),
    // Les 3 mêmes boutons de ligne, dans le même ordre, que tauxHistoryConfig de
    // affaire-wip-tab (historique AV) : Modifier, Supprimer (rouge, `danger`), Valider le
    // montant client. La lib n'a pas d'état de chargement par ligne : `disabled` pendant
    // l'envoi de la réponse client en tient lieu, comme en AV.
    actions: [
      {
        id:      'edit',
        icon:    'edit',
        tooltip: this.translate.instant('AFFAIRES.WIP.EDIT'),
        onClick: (row: TableRow) => this.requestEditTaux(row['_raw'] as TsTauxDto),
        hidden:  (row: TableRow) => !this.isTauxEditable(row),
      },
      {
        id:      'delete',
        icon:    'delete',
        tooltip: this.translate.instant('AFFAIRES.WIP.DELETE'),
        variant: 'danger',
        onClick: (row: TableRow) => this.deleteTaux(row['_raw'] as TsTauxDto),
        // Tout statut est supprimable ; une déclaration validée demande FACT_DELETE_ENGAGED.
        hidden:  (row: TableRow) => {
          const t = row['_raw'] as TsTauxDto;
          return !!t.deleted || (t.statut === 'VALIDE' && !this.userStore.hasPermission('FACT_DELETE_ENGAGED'));
        },
      },
      {
        id:      'validateClient',
        icon:    'check_circle',
        tooltip: this.translate.instant('AFFAIRES.WIP.VALIDATE_CLIENT_AMOUNT'),
        onClick: (row: TableRow) => this.confirmClientAmount(row['_line'] as LineDetailDto, row['_raw'] as TsTauxDto),
        hidden:   (row: TableRow) => !this.isAwaitingClient(row),
        disabled: (row: TableRow) => !this.isClientAmountValid(row['_line'] as LineDetailDto)
          || this.submittingClientTauxId() === (row['_raw'] as TsTauxDto).id,
      },
      {
        // Seulement sur une déclaration supprimée (filtre « Afficher les supprimées »).
        id:      'restore',
        icon:    'restore_from_trash',
        tooltip: this.translate.instant('AFFAIRES.WIP.RESTORE'),
        onClick: (row: TableRow) => this.restoreTaux(row['_raw'] as TsTauxDto),
        hidden:  (row: TableRow) => !(row['_raw'] as TsTauxDto).deleted
          || !this.userStore.hasPermission('FACT_RESTORE_DELETED'),
      },
    ],
  }));

  /** La ligne liée attend encore la réponse du client. */
  private isAwaitingClient(row: TableRow): boolean {
    return (row['_line'] as LineDetailDto | null)?.statut === 'EN_ATTENTE_CLIENT';
  }

  /** Modifiable / supprimable tant que la DF n'a pas statué — même règle qu'en AV.
   * Une déclaration supprimée ne se modifie pas : on la restaure d'abord. */
  private isTauxEditable(row: TableRow): boolean {
    const t = row['_raw'] as TsTauxDto;
    return !t.deleted && (t.statut === 'EN_ATTENTE' || t.statut === 'REFUSE'
      || (t.statut === 'VALIDE' && this.userStore.hasPermission('FACT_EDIT_ENGAGED')));
  }

  /** Une déclaration validée se modifie aussi (2026-12-11) : confirmation d'abord. */
  requestEditTaux(taux: TsTauxDto): void {
    if (taux.statut !== 'VALIDE') { this.editTaux(taux); return; }
    const tr = (k: string) => this.translate.instant(k);
    this.modals.open({
      title: tr('AFFAIRES.WIP.EDIT_VALIDE_TITLE'),
      icon:  'edit',
      size:  'sm',
      body:  tr('AFFAIRES.WIP.TS_EDIT_VALIDE_BODY'),
      buttons: [
        { label: tr('AFFAIRES.DETAIL.MODAL.CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: tr('AFFAIRES.WIP.EDIT'), variant: 'primary', icon: 'edit',
          action: r => { r.close(); this.editTaux(taux); } },
      ],
    });
  }

  // ── Recherche + Filtres de l'historique — mêmes champs et même mécanique que
  // tauxHistoryFilterFields de affaire-wip-tab (historique AV). ──
  readonly historySearch  = signal('');
  readonly historyFilters = signal<TsFilterValues>({});

  readonly historyFilterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [{
      name:    'statut',
      label:   t('AFFAIRES.WIP.TS_COL_STATUT'),
      type:    'select',
      // Limité aux statuts réellement présents dans l'historique.
      options: [...new Set(this.tauxHistory().map(x => x.statut))].sort()
        .map(value => ({ value, label: t('ENUMS.WIP_TAUX_STATUT.' + value) })),
    }, {
      name:  'period',
      label: t('AFFAIRES.WIP.COL_PERIOD'),
      type:  'daterange',
    }, {
      name: 'amountMin', label: t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_MIN'), type: 'text',
      placeholder: t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_PH'),
    }, {
      name: 'amountMax', label: t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_MAX'), type: 'text',
      placeholder: t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_PH'),
    }, {
      name:    'invoicing',
      label:   t('AFFAIRES.WIP.FILTER_INVOICING'),
      type:    'select',
      options: (['NONE', 'PARTIAL', 'FULL'] as const)
        .map(value => ({ value, label: t('AFFAIRES.WIP.FILTER_INVOICING_' + value) })),
    }, {
      name:    'clientAmount',
      label:   t('AFFAIRES.WIP.FILTER_CLIENT_AMOUNT'),
      type:    'select',
      options: (['PENDING', 'ENTERED'] as const)
        .map(value => ({ value, label: t('AFFAIRES.WIP.FILTER_CLIENT_AMOUNT_' + value) })),
    }, {
      name:  'showDeleted',
      label: t('AFFAIRES.WIP.FILTER_SHOW_DELETED'),
      type:  'checkbox',
    }];
  });

  readonly historyFilterConfig = computed<SearchToolbarFilterConfig>(() => ({
    initialValues: {
      ...this.filterSeed(this.historyFilters(), ['statut', 'invoicing', 'clientAmount']),
      // Case à cocher : un booléen, hors de historyFilters (qui ne garde que du texte).
      showDeleted: this.showDeleted(),
    } as FilterResult,
  }));

  onHistoryFilterApply(result: FilterResult): void {
    const { showDeleted, ...rest } = result;
    this.historyFilters.set(this.normalizeFilters(rest as FilterResult, ['period']));
    if ((showDeleted === true) !== this.showDeleted()) {
      this.showDeleted.set(showDeleted === true);
      this.loadDeletedTaux();
    }
  }

  readonly filteredHistoryRows = computed(() => {
    const f      = this.historyFilters();
    const statut = this.filterText(f, 'statut');
    const range  = this.dayRange(f['period']);
    const min    = this.parseAmount(this.filterText(f, 'amountMin'));
    const max    = this.parseAmount(this.filterText(f, 'amountMax'));
    const billed = this.filterText(f, 'invoicing');
    const client = this.filterText(f, 'clientAmount');
    const rows = this.historyRows().filter(row => {
      const t    = row['_raw'] as TsTauxDto;
      const line = row['_line'] as (LineDetailDto & { clientApprovedAmount?: number | null }) | null;
      if (statut && t.statut !== statut) return false;
      // Chevauchement : la période de la déclaration croise la plage choisie.
      if (range && !(t.periodDateFrom.slice(0, 10) <= range[1] && t.periodDateTo.slice(0, 10) >= range[0])) return false;
      if (min != null && t.montantIncremental < min) return false;
      if (max != null && t.montantIncremental > max) return false;
      if (billed && this.historyInvoicing(row) !== billed) return false;
      if (client === 'PENDING' && line?.statut !== 'EN_ATTENTE_CLIENT') return false;
      if (client === 'ENTERED' && line?.clientApprovedAmount == null) return false;
      return true;
    });
    return searchTableRows(rows, this.historyColumns(), this.historySearch());
  });

  /** Devise des montants de l'historique (cellules partagées tableau / popup). */
  historyDevise(): string {
    return this.selectedTs()?.devise ?? this.affaire.devise;
  }

  // ── Historique : actions de la carte + popup "Afficher tout" — même mécanique que la
  // popup Historique de affaire-wip-tab / de l'ancien onglet TS. ──
  /** Révèle la pastille Export / Afficher tout au survol de la carte. */
  historyCardHovered = signal(false);
  showHistoryPopup   = signal(false);

  /** Pagination de la popup — `currentPage` de daf-pagination est 0-indexé. */
  historyPage     = signal(0);
  historyPageSize = signal(20);

  /** Tri de la popup : elle pagine côté client, le tri porte donc sur tout le jeu filtré
   * AVANT la découpe (sortTableRows) et la config passe `manualSort` pour que la lib ne
   * retrie pas la seule page affichée. */
  readonly historyPopupSort = signal<TableSort | null>(null);

  /** La popup est en lecture seule : pas de colonne Actions. */
  readonly historyPopupColumns = computed(() => this.historyColumns());

  /** La popup est en lecture seule : mêmes outils que le tableau de l'onglet, sans ses
   * boutons de ligne. */
  readonly historyPopupConfig = computed<TableConfig>(() => ({
    ...this.historyConfig(),
    actions: [],
    ...delegatedSort(untracked(this.historyPopupSort)),
  }));

  readonly sortedHistoryRows = computed(() =>
    sortTableRows(this.filteredHistoryRows(), this.historyPopupColumns(), this.historyPopupSort()));

  readonly historyTotalPages = computed(() =>
    Math.max(1, Math.ceil(this.filteredHistoryRows().length / this.historyPageSize())));

  readonly paginatedHistoryRows = computed(() => {
    const size = this.historyPageSize();
    const page = Math.min(this.historyPage(), this.historyTotalPages() - 1);
    return this.sortedHistoryRows().slice(page * size, page * size + size);
  });

  openHistoryPopup(): void {
    this.historyPage.set(0);
    this.showHistoryPopup.set(true);
  }

  /** Recherche, tri et taille de page repassent à la page 0 — sinon une page 3 resterait
   * affichée après une recherche qui ne renvoie qu'une page de résultats. */
  onHistoryPopupSearch(value: string): void {
    this.historySearch.set(value);
    this.historyPage.set(0);
  }

  onHistoryPopupSort(event: Parameters<typeof toTableSort>[0]): void {
    this.historyPopupSort.set(toTableSort(event));
    this.historyPage.set(0);
  }

  onHistoryPageSizeChange(size: number): void {
    this.historyPageSize.set(size);
    this.historyPage.set(0);
  }

  /** Export généré par le backend (WipExportController) — reçoit les lignes déjà filtrées
   * (carte) ou filtrées + triées (popup) : on envoie leurs ids, dans cet ordre, et le serveur
   * relit ces déclarations en base. */
  exportHistoryExcel(rows: TableRow[]): void {
    const tsId = this.selectedTsId();
    if (!rows.length || !tsId) return;
    const ref = this.selectedTs()?.referenceTs ?? this.affaire.reference ?? String(this.affaire.id);
    this.exportSvc.download(
      this.exportSvc.tsHistory(this.affaire.id, tsId, rows.map(r => (r['_raw'] as TsTauxDto).id)),
      `Historique_${ref}.xlsx`, this.exporting);
  }

  /** Avancement de la facturation d'une déclaration — mêmes valeurs que la colonne
   *  « Facturé » (`_isComplete` / `_montantFacture`, voir historyRows). */
  private historyInvoicing(row: TableRow): 'NONE' | 'PARTIAL' | 'FULL' {
    if (row['_isComplete']) return 'FULL';
    const done = row['_montantFacture'] as number | null;
    return done != null && done >= 0.01 ? 'PARTIAL' : 'NONE';
  }

  /** Résultat du panneau Filtres → valeurs à plat (voir `TsFilterValues`). */
  private normalizeFilters(result: FilterResult, dateKeys: string[] = []): TsFilterValues {
    const out: TsFilterValues = {};
    for (const key of Object.keys(result)) {
      const v = result[key];
      if (dateKeys.includes(key)) {
        out[key] = Array.isArray(v) && v.length ? v as Date[] : null;
      } else {
        out[key] = Array.isArray(v) ? ((v[0] as string) ?? '') : (typeof v === 'string' ? v : '');
      }
    }
    return out;
  }

  /** Valeurs à plat → `initialValues` du panneau (un select y attend `string[]`). */
  private filterSeed(values: TsFilterValues, selectKeys: string[]): FilterResult {
    const seed: Record<string, string | string[] | Date[] | null> = {};
    for (const [key, v] of Object.entries(values)) {
      seed[key] = selectKeys.includes(key) ? (typeof v === 'string' && v ? [v] : []) : v;
    }
    return seed as FilterResult;
  }

  private filterText(values: TsFilterValues, key: string): string {
    const v = values[key];
    return typeof v === 'string' ? v : '';
  }

  /** Plage du panneau (1 ou 2 dates) → bornes en jours 'yyyy-MM-dd', ou null si vide. */
  private dayRange(v: unknown): [string, string] | null {
    if (!Array.isArray(v) || !v.length) return null;
    return [this.toIso(v[0] as Date), this.toIso((v[1] ?? v[0]) as Date)];
  }

  /** Borne de montant saisie en texte ('1 500,50' accepté) → nombre, ou null si vide/invalide. */
  private parseAmount(raw: string): number | null {
    const s = raw.replace(/\s/g, '').replace(',', '.');
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  tauxBadgeVariant(statut: string) {
    return WIP_TAUX_STATUT_BADGE[statut] ?? 'neutral';
  }

  /** Fields read by the history table's "Facturé" cell (factureProgress column): how much of
   * this declaration's montantIncremental has actually been confirmed/billed so far. */
  private factureProgress(taux: TsTauxDto, lines: LineDetailDto[], invoices: ReadonlyMap<number, LinkedInvoiceInfo>) {
    const originLine = taux.billingLineId != null ? lines.find(l => l.id === taux.billingLineId) ?? null : null;
    // Depuis le 2026-11-23 : seules les factures soumises comptent (un brouillon créé par la
    // validation DF reste « Non facturé »), pour le montant saisi dans la facture.
    const p = wipInvoicedProgress(taux.montantIncremental, originLine, lines, invoices);
    return {
      _remainderPending: p.remainderPending,
      _montantFacture:   p.montantFacture,
      _isComplete:       p.isComplete,
    };
  }

  // ── Réponse client en attente ─────────────────────────────────────────────
  lineHistory = signal<LineDetailDto[]>([]);

  private loadLineHistory(): void {
    const tsId = this.selectedTsId();
    if (!tsId || !this.affaire?.id) return;
    this.billingSvc.getBillingLinesDetailed(this.affaire.id).subscribe({
      next:  lines => {
        const tsLines = lines.filter(l => l.billingMode === 'TS' && l.tsId === tsId);
        this.lineHistory.set(tsLines);
        this.loadInvoiceNumbers(tsLines);
      },
      error: () => this.lineHistory.set([]),
    });
  }

  /** N° des factures liées aux lignes (id → numéro), pour la colonne « Facture » — même
   *  mécanisme que avInvoiceNumbers de affaire-wip-tab : chargées une à une par id (une
   *  facture multi-affaires a un affaire_id vide), un brouillon n'a pas encore de numéro
   *  (repli « Brouillon #id »). */
  invoiceNumbers = signal<Map<number, string | null>>(new Map());
  /** Statut + totaux HT des lignes de ces mêmes factures — colonne « Facturé » (voir
   *  wipInvoicedProgress) : un brouillon ne compte pas comme facturé. */
  invoiceInfo = signal<Map<number, LinkedInvoiceInfo>>(new Map());

  private loadInvoiceNumbers(lines: LineDetailDto[]): void {
    const ids = [...new Set(lines.map(l => l.invoiceId).filter((id): id is number => id != null))];
    for (const id of ids) {
      // Rechargée à chaque fois (plus de saut si déjà connue) : le statut change quand la
      // facture est complétée puis soumise, la colonne « Facturé » doit le suivre.
      this.invoiceSvc.getInvoice(id).subscribe({
        next:  inv => {
          this.invoiceNumbers.update(m => new Map(m).set(id, inv.invoiceNumber));
          this.invoiceInfo.update(m => new Map(m).set(id, {
            status: inv.statut, lineTotals: (inv.lines ?? []).map(l => l.lineTotal),
          }));
        },
        error: () => {},
      });
    }
  }

  /** Part facturée (0–1) d'un montant, null si pas de base de calcul. */
  private ratio(part: number | null, total: number): number | null {
    return part == null || !total ? null : part / total;
  }

  /** Colonne « Facturé » : une part du montant incrémental affichée en pourcentage
   *  (« 80 % »), arrondie à 2 décimales, au format de la langue courante — même rendu
   *  que pct() de affaire-wip-tab. */
  pct(part: number | null, total: number): string {
    const r = this.ratio(part, total);
    if (r == null) return '—';
    const v = Math.round(r * 10000) / 100;
    return v.toLocaleString(this.translate.currentLang() || 'fr', { maximumFractionDigits: 2 }) + ' %';
  }

  /** Ouvre la fiche d'une facture liée à une ligne de l'historique. */
  openInvoice(id: number): void {
    this.router.navigate(this.paths.invoice(id));
  }

  /** Factures touchant une déclaration : celle de sa ligne d'origine puis celles des lignes
   *  qui ont repris son reliquat (même chaîne que wipInvoicedProgress), sans doublon. */
  private chainInvoiceIds(taux: TsTauxDto, lines: LineDetailDto[]): number[] {
    const ids: number[] = [];
    let cur: LineDetailDto | undefined = taux.billingLineId != null
      ? lines.find(l => l.id === taux.billingLineId) : undefined;
    for (let i = 0; cur && i < 50; i++) {
      if (cur.invoiceId != null && !ids.includes(cur.invoiceId)) ids.push(cur.invoiceId);
      const prevId: number = cur.id;
      cur = lines.find(l => l.carriedForwardFromLineId === prevId);
    }
    return ids;
  }

  clientAmountInputs    = signal<Map<number, number | null>>(new Map());
  submittingClientTauxId = signal<number | null>(null);
  clientAmountError     = signal<string | null>(null);

  getClientAmountInput(lineId: number): number | null {
    return this.clientAmountInputs().get(lineId) ?? null;
  }

  setClientAmountInput(lineId: number, value: number | null): void {
    const map = new Map(this.clientAmountInputs());
    map.set(lineId, value);
    this.clientAmountInputs.set(map);
  }

  /** ✔ actif sauf pour un montant négatif — un champ vide est valide (voir
   * confirmClientAmount). Pas de plafond : le client peut confirmer plus que le calculé. */
  isClientAmountValid(line: LineDetailDto): boolean {
    const input = this.getClientAmountInput(line.id);
    return input === null || input >= 0;
  }

  /** Champ vide = le client accepte tout le montant déclaré — même repli que
   * confirmAvClientAmount() de affaire-wip-tab. */
  confirmClientAmount(line: LineDetailDto, taux: TsTauxDto): void {
    const amount = this.getClientAmountInput(line.id) ?? line.montantHt;
    const tsId = this.selectedTsId();
    if (amount < 0 || !tsId || this.submittingClientTauxId() !== null) return;
    this.submittingClientTauxId.set(taux.id);
    this.clientAmountError.set(null);
    this.svc.enterClientAmount(tsId, taux.id, amount).subscribe({
      next: () => {
        this.submittingClientTauxId.set(null);
        this.setClientAmountInput(line.id, null);
        this.loadLineHistory();
        this.loadTauxHistory();
        this.dataChanged.emit();
      },
      error: err => {
        this.submittingClientTauxId.set(null);
        this.clientAmountError.set(err?.error?.detail ?? this.translate.instant('AFFAIRES.WIP.CLIENT_AMOUNT_ERROR'));
      },
    });
  }

  // ── Chargement initial ────────────────────────────────────────────────────
  ngOnInit(): void {
    this.loadSummaries();
    this.document.addEventListener('click', this.onChipRemoveCapture, true);
  }

  ngOnDestroy(): void {
    // Le panneau du calendrier a pu être déplacé sous <body> : Angular ne le nettoiera pas
    // tout seul puisqu'il n'est plus là où le template l'a créé.
    this.document.removeEventListener('click', this.onChipRemoveCapture, true);
    this.datePickerPanelRef()?.nativeElement.remove();
    // Idem pour la liste des TS, et ses écouteurs s'il était ouvert.
    this.closeSelector();
    this.selectorPanelRef()?.nativeElement.remove();
  }

  private loadSummaries(): void {
    if (!this.affaire?.id) return;
    this.loadingSummaries.set(true);
    this.svc.getSummaryForAffaire(this.affaire.id).subscribe({
      next: list => {
        this.summaries.set(list);
        this.loadingSummaries.set(false);
        // Premier chargement (ou TS courant disparu de la liste) : on ouvre d'office le
        // premier TS, il n'y a plus d'écran « liste » où en choisir un. Un rechargement
        // après une action garde le TS en cours.
        const current = this.selectedTsId();
        if (list.length && (current === null || !list.some(s => s.tsId === current))) {
          this.selectTs(list[0]);
        }
      },
      error: () => this.loadingSummaries.set(false),
    });
  }

  private toIso(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
}
