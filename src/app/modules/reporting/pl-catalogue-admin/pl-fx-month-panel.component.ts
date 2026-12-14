import {
  Component, DestroyRef, Injector, OnInit, TemplateRef, computed, effect, inject, input, output, signal, untracked, viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { rememberPageState } from '../../../core/page-state';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ActionMenuComponent, ActionMenuItem, BulkAction, BulkActionBarComponent, ButtonComponent, CheckboxComponent,
  DafCellDirective, DataTableComponent, FilterField, FilterResult, FormFieldComponent, MetricCardComponent, ModalRef, ModalService, PaginationComponent, PaginationConfig, SearchToolbarComponent, SearchToolbarFilterConfig,
  SectionCardComponent, SectionTitleComponent, StatusBadgeComponent, StepperComponent, StepperConfig, StepperStep, TableColumn,
  TableConfig, TableRow, ChipGroupComponent, ChipOption, MultiDatePickerComponent, MultiDatePickerConfig,
} from '@khalilrebhiitec/daf360';
import { ToastService } from '../../../core/toast.service';
import { BodyPortalDirective } from '../../../shared/body-portal.directive';
import { PlFxRateAdminService } from '../pl-fx-rate-admin.service';
import {
  FxImportAction, FxImportPreviewDto, FxImportResultDto, FxImportRowDto, PlMonthlyExchangeRateDto,
} from '../pl-fx-rate.model';
import { fxStatusView, monthLabel } from './pl-fx-status';

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const CODE_PATTERN = /^[A-Z]{3}$/;
const PAGE_SIZE_OPTIONS = [10, 20, 50, 100];

function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** « 2026-11 » décalé de `delta` mois. */
function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Mois « AAAA-MM » d'une valeur du filtre (le calendrier rend une date : on garde son mois). */
function monthOf(v: unknown): string | null {
  const d = v instanceof Date ? v : typeof v === 'string' && v ? new Date(v) : null;
  if (!d || isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Statut affiché d'une devise qui avait un taux le mois précédent mais pas ce mois-ci. */
const MISSING = 'MISSING';

function formatRate(v: number | null | undefined): string {
  return v == null ? '—' : v.toLocaleString('fr-FR', { minimumFractionDigits: 4, maximumFractionDigits: 6 });
}

/** Taux à 4 décimales, comme le tableau de l'Historique. */
function formatRate4(v: number | null | undefined): string {
  return v == null ? '—' : v.toLocaleString('fr-FR', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
}

/** Taux de la visualisation : 4 décimales, 6 sous 1 (ex. TND pour 1 EGP ≈ 0,06). */
function vizRate(v: number | null | undefined, locale: string): string {
  if (v == null) return '—';
  const d = Math.abs(v) < 1 ? 6 : 4;
  return v.toLocaleString(locale, { minimumFractionDigits: d, maximumFractionDigits: d });
}

/** Cellule de la visualisation : valeur du fichier, ou vide. */
type VizLevel = 'ok' | 'empty';
interface VizCell { month: string; rate: number | null; level: VizLevel; label: string; tip: string; }
interface VizPoint { x: number; y: number; tip: string; }
interface VizChart { width: number; height: number; labels: string[]; file: string; points: VizPoint[]; min: string; max: string; }
interface VizRow { currency: string; cells: VizCell[]; chart: VizChart; }
interface VizGrid { months: string[]; rows: VizRow[]; empty: number; }

/**
 * Administration → Taux mensuels, deux sous-onglets servis par ce composant :
 * - `section = 'month'` (« Par mois ») : les taux « XXX/EUR » d'un mois (1 EUR = x devise), dans
 *   la présentation des autres pages d'Administration : barre de recherche avec filtre (mois au calendrier, statut, devise), flèches de mois,
 *   menu par ligne et confirmation d'une sélection ; ajout et correction dans une fenêtre modale
 *   (comme les taux de secours). Les devises qui avaient un taux le mois précédent et n'en ont pas
 *   ce mois-ci apparaissent « Sans taux », avec un bouton pour l'ajouter ;
 * - `section = 'import'` : import du classeur de la finance en 4 étapes (Fichier → Visualisation → Aperçu →
 *   Appliqué) : dépôt du fichier, contrôle du fichier lu (grille, cellules suspectes, courbes),
 *   aperçu (mois à appliquer, compteurs, avertissements), puis « Appliquer ».
 * Émet `changed` après toute écriture pour que l'historique d'une paire se recharge.
 * Chaque appel est revérifié côté serveur (FACT_MANAGE_FX_RATES).
 */
@Component({
  selector: 'app-pl-fx-month-panel',
  imports: [
    ChipGroupComponent, NgTemplateOutlet,
    TranslatePipe, ButtonComponent, CheckboxComponent, DataTableComponent, DafCellDirective,
    FormFieldComponent, StatusBadgeComponent,
    SearchToolbarComponent, ActionMenuComponent, BulkActionBarComponent, BodyPortalDirective,
    MultiDatePickerComponent, SectionCardComponent, SectionTitleComponent, StepperComponent, MetricCardComponent, PaginationComponent,
  ],
  host: { class: 'flex flex-col gap-4' },
  template: `

    @if (section() === 'month') {
      <!-- ── Ligne du haut : sous-onglets (daf-tabs du parent) + mois affiché et actions du mois ── -->
      <!-- items-stretch : le bandeau prend la hauteur des daf-tabs. -->
      <div class="flex items-stretch justify-between gap-4 flex-wrap">
        @if (tabsTpl(); as t) {
          <ng-container [ngTemplateOutlet]="t" />
        }
        <div class="flex items-center justify-between gap-4 flex-wrap flex-1 bg-white rounded-xl px-3 py-1.5">
            <div class="flex items-center gap-3">
              <daf-button [options]="{ variant: 'secondary', size: 'sm', iconStart: 'chevron_left',
                                       title: ('REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.PREV' | translate) }"
                (onClick)="goToMonth(prevMonth())" />
              <div class="flex items-center gap-2.5 min-w-[180px]">
                <div class="w-8 h-8 rounded-lg flex items-center justify-center bg-tertiary/15 shrink-0">
                  <span class="material-symbols-outlined text-[18px] text-tertiary">calendar_month</span>
                </div>
                <div class="min-w-0 leading-tight">
                  <p class="text-body-md font-bold text-on-surface capitalize m-0">{{ monthText() }}</p>
                  <p class="text-body-sm text-outline m-0">{{ 'REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.UNIT' | translate }}</p>
                </div>
              </div>
              <daf-button [options]="{ variant: 'secondary', size: 'sm', iconStart: 'chevron_right', disabled: !canGoNext(),
                                       title: ('REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.NEXT' | translate) }"
                (onClick)="goToMonth(nextMonth())" />
              @if (month() !== thisMonth) {
                <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'today',
                                         label: ('REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.CURRENT' | translate) }"
                  (onClick)="goToMonth(thisMonth)" />
              }
              <!-- Recharger le mois affiché : icône seule, libellé en infobulle (comme « Historique »). -->
              <daf-button [options]="{ variant: 'secondary', size: 'sm', iconStart: 'refresh', loading: monthLoading(),
                                       title: ('REPORTING.PL_CATALOGUE.FX.RELOAD' | translate) }"
                (onClick)="loadMonth()" />
            </div>
            <div class="flex items-center gap-2 flex-wrap">
              <daf-button
                [options]="{ variant: 'secondary', size: 'sm', iconStart: 'check_circle', loading: confirming(),
                             disabled: monthConfirmableIds().length === 0,
                             label: ('REPORTING.PL_CATALOGUE.FX.CONFIRM_ALL' | translate: { n: monthConfirmableIds().length }) }"
                (onClick)="confirmIds(monthConfirmableIds())" />
              <daf-button
                [options]="{ variant: 'teal', size: 'sm', iconStart: 'add',
                             label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.ADD' | translate) }"
                (onClick)="openAdd()" />
            </div>
        </div>
      </div>

      <!-- ── Par mois : daf-section-card pleine hauteur (compteurs, tableau) ── -->
      <daf-section-card
        [title]="'REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.CARD_TITLE' | translate">
        <div class="flex flex-col mt-4 min-h-[calc(100vh-21rem)] border-t border-outline-variant/30">

          <div class="flex-1 flex flex-col gap-4 p-5">
            <!-- Compteurs du mois (daf-metric-card) : un clic filtre le tableau par statut -->
            <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
              @for (k of monthKpis(); track k.id) {
                <button type="button"
                        class="block text-left rounded-xl transition-shadow
                               focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tertiary/40"
                        [class.ring-2]="isKpiActive(k.id)"
                        [class.ring-tertiary]="isKpiActive(k.id)"
                        [attr.aria-pressed]="isKpiActive(k.id)"
                        (click)="toggleKpi(k.id)">
                  <daf-metric-card [label]="k.label | translate" [value]="'' + k.value"
                                   [options]="{ icon: k.icon, iconColor: k.color, valueColor: k.value ? k.color : 'text-on-surface' }" />
                </button>
              }
            </div>

            <daf-search-toolbar [card]="false"
              [placeholder]="'REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.SEARCH' | translate"
              [value]="search()" [debounce]="200"
              (valueChange)="search.set($event)"
              [filterFields]="filterFields()"
              [filterConfig]="filterConfig()"
              (filterApply)="onFilterApply($event)"
              (filterReset)="onFilterReset()"
              [table]="monthTable" />

            <daf-data-table #monthTable [columns]="monthColumns()" [rows]="monthPageRows()" [config]="monthConfig()"
              [(selected)]="selectedIds">
              <ng-template dafCell="currency" let-row>
                <span class="font-mono text-[11px] font-bold rounded bg-surface-container text-on-surface px-2 py-0.5">{{ row['currency'] }}</span>
              </ng-template>
              <ng-template dafCell="variation" let-row>
                <span [class.text-success]="row['variationSign'] < 0" [class.text-danger]="row['variationSign'] > 0"
                      [class.text-outline]="!row['variationSign']">{{ row['variation'] }}</span>
              </ng-template>
              <ng-template dafCell="source" let-row>
                <span [title]="row['source']">{{ row['sourceShort'] }}</span>
              </ng-template>
              <ng-template dafCell="status" let-row>
                @if (row['status'] === MISSING) {
                  <span [title]="'REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.MISSING_HINT' | translate">
                    <daf-badge [label]="'REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.MISSING' | translate"
                               [options]="{ variant: 'danger', icon: 'error' }" />
                  </span>
                } @else {
                  <span [title]="statusHint(row['status'])">
                    <daf-badge [label]="statusLabel(row['status'])"
                               [options]="{ variant: status(row['status']).variant, icon: status(row['status']).icon }" />
                  </span>
                }
              </ng-template>
              <ng-template dafCell="edit" let-row>
                @if (row['status'] === MISSING) {
                  <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'add',
                                           label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.ADD' | translate) }"
                              (onClick)="openAdd(row['currency'])" />
                } @else if (row['status'] === 'CONFIRMED') {
                  <daf-action-menu [items]="confirmedRowActions()"
                    [config]="{ label: ('REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.ACTIONS' | translate) }"
                    (itemClick)="onRowAction($event, row)" />
                } @else {
                  <daf-action-menu [items]="rowActions()"
                    [config]="{ label: ('REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.ACTIONS' | translate) }"
                    (itemClick)="onRowAction($event, row)" />
                }
              </ng-template>
            </daf-data-table>

            <daf-pagination
              [currentPage]="monthPage()"
              [totalPages]="monthTotalPages()"
              [totalElements]="visibleRows().length"
              [pageSize]="monthPageSize()"
              [pageSizeOptions]="pageSizeOptions"
              [perPageLabel]="'COMMON.PAGINATION.PER_PAGE' | translate"
              [config]="paginationConfig"
              (pageChange)="monthPage.set($event)"
              (pageSizeChange)="monthPageSize.set($event); monthPage.set(0)" />
          </div>
        </div>
      </daf-section-card>

      @if (selectedConfirmable().length > 0) {
        <daf-bulk-action-bar appBodyPortal
          [count]="selectedConfirmable().length"
          [actions]="bulkActions()"
          [countLabel]="'REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.BULK_SELECTED' | translate"
          [cancelLabel]="'REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.BULK_CANCEL' | translate"
          (actionClick)="confirmIds(selectedConfirmable())"
          (cancel)="selectedIds.set([])" />
      }
    } @else {
      <!-- ── Import du fichier finance : daf-section-card pleine hauteur (stepper, étape, actions) ── -->
      <daf-section-card
        [title]="'REPORTING.PL_CATALOGUE.FX_IMPORT.TITLE' | translate">
        <!-- min-h ici plutôt que fullHeight : le parent n'a pas de hauteur fixe, h-full n'y résoudrait rien. -->
        <div class="flex flex-col mt-4 min-h-[calc(100vh-21rem)]">
          <!-- « Remplacer le fichier » (étapes 2 et 3) : ouvre directement le choix d'un autre fichier -->
          <input #replaceInput type="file" accept=".xlsx,.xls" class="hidden" (change)="onPick($event)" />

          <!-- Stepper de la lib, rail seul, dans un bandeau -->
          <div class="px-5 pt-5 pb-4 bg-white border-y border-outline-variant/30">
            <daf-stepper orientation="horizontal" class="block"
              [steps]="importSteps()" [currentStep]="importStep()" [config]="importStepperConfig()" />
          </div>
          <!-- Séparation grise entre le bandeau et le contenu (comme Par mois / Historique) -->
          <div class="h-4 shrink-0 bg-surface-container-low border-b border-outline-variant/30"></div>

          <!-- Étape 1 : dépôt du fichier + « Comment ça marche » -->
          @if (importStep() === 0) {
            <div class="flex-1 grid gap-6 p-5 lg:grid-cols-[minmax(0,1fr)_340px]">
              <!-- Mêmes classes que la zone de daf-file-upload, étirée sur la hauteur disponible -->
              <div role="button" tabindex="0"
                   class="flex flex-col items-center justify-center gap-4 min-h-[300px] py-10 px-8 rounded-xl
                          border-2 border-dashed text-center transition-all outline-none
                          focus-visible:ring-2 focus-visible:ring-tertiary/40"
                   [class]="dropzoneClass()"
                   [attr.aria-disabled]="previewing()"
                   [attr.aria-label]="'REPORTING.PL_CATALOGUE.FX_IMPORT.CHOOSE_FILE' | translate"
                   (click)="openPicker(fileInput)"
                   (keydown.enter)="openPicker(fileInput)"
                   (keydown.space)="$event.preventDefault(); openPicker(fileInput)"
                   (dragover)="onDragOver($event)"
                   (dragleave)="dragging.set(false)"
                   (drop)="onDrop($event)">
                @if (previewing()) {
                  <div class="w-16 h-16 rounded-xl flex items-center justify-center bg-tertiary/15">
                    <span class="material-symbols-outlined text-3xl text-tertiary animate-spin">progress_activity</span>
                  </div>
                  <div class="text-center">
                    <p class="text-body-md text-on-surface m-0">{{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.READING' | translate }}</p>
                    @if (pickedName(); as name) {
                      <p class="text-body-sm text-on-surface-variant m-0 mt-1">{{ name }}</p>
                    }
                  </div>
                } @else {
                  <div class="w-16 h-16 rounded-xl flex items-center justify-center transition-all duration-300"
                       [class]="dragging() ? 'bg-tertiary/15 scale-110' : 'bg-surface-container'">
                    <span class="material-symbols-outlined text-3xl" style="font-variation-settings:'FILL' 0"
                          [class]="dragging() ? 'text-tertiary' : 'text-outline'">cloud_upload</span>
                  </div>
                  <div class="text-center">
                    <p class="text-body-md text-on-surface m-0">{{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.DROP' | translate }}</p>
                    <p class="text-body-md text-on-surface-variant m-0 mt-1">
                      {{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.OR' | translate }}
                      <span class="text-primary font-bold hover:underline">{{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.BROWSE' | translate }}</span>
                    </p>
                  </div>
                  <div class="flex flex-wrap items-center justify-center gap-2">
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-surface-container text-on-surface-variant">.xlsx</span>
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-surface-container text-on-surface-variant">.xls</span>
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-surface-container text-on-surface-variant">
                      {{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.MAX_SIZE' | translate: { n: maxSizeMb } }}
                    </span>
                  </div>
                }
              </div>
              <input #fileInput type="file" accept=".xlsx,.xls" class="hidden" (change)="onPick($event)" />

              <aside class="flex flex-col gap-4 rounded-xl bg-surface-container-low p-5">
                <daf-section-title [title]="'REPORTING.PL_CATALOGUE.FX_IMPORT.HOW_TITLE' | translate" />
                @for (r of howRules; track r.icon) {
                  <div class="flex gap-3">
                    <div class="w-9 h-9 rounded-lg flex items-center justify-center bg-surface-container-lowest shadow-sm shrink-0">
                      <span class="material-symbols-outlined text-[18px] text-tertiary">{{ r.icon }}</span>
                    </div>
                    <div class="min-w-0">
                      <p class="text-body-md font-bold text-on-surface m-0">{{ r.title | translate }}</p>
                      <p class="text-body-sm text-on-surface-variant leading-relaxed m-0 mt-0.5">{{ r.text | translate }}</p>
                    </div>
                  </div>
                }
                <div class="mt-auto flex items-start gap-2 rounded-lg bg-tertiary/10 px-3 py-2.5">
                  <span class="material-symbols-outlined text-[16px] text-on-tertiary-container">shield</span>
                  <span class="text-body-sm text-on-tertiary-container">{{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.SAFE' | translate }}</span>
                </div>
              </aside>
            </div>
          }

          <!-- Étape 4 : import appliqué -->
          @if (importStep() === 3 && lastApplied(); as res) {
            <div class="flex-1 flex flex-col items-center justify-center gap-6 p-8 text-center">
              <div class="w-20 h-20 rounded-full flex items-center justify-center bg-tertiary/15">
                <span class="material-symbols-outlined text-[44px] text-tertiary">task_alt</span>
              </div>
              <div>
                <p class="text-headline-lg text-on-surface m-0">{{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.DONE_TITLE' | translate }}</p>
                <p class="text-body-md text-on-surface-variant m-0 mt-1">{{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.DONE_TEXT' | translate }}</p>
              </div>
              <div class="grid grid-cols-2 md:grid-cols-5 gap-3 w-full max-w-4xl text-left">
                @for (k of resultKeys; track k.key) {
                  <daf-metric-card [label]="k.label | translate" [value]="'' + res[k.key]"
                                   [options]="{ icon: k.icon, iconColor: k.color, valueColor: k.color }" />
                }
              </div>
              <daf-button [options]="{ variant: 'primary', iconStart: 'upload_file',
                                       label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.ANOTHER_FILE' | translate) }"
                (onClick)="resetImport()" />
            </div>
          }

          <!-- Étape 2 : visualisation du fichier lu (grille devise × mois, cellules suspectes, courbes) -->
          @if (importStep() === 1 && preview(); as p) {
            @if (vizGrid(); as g) {
              <div class="flex-1 flex flex-col gap-4 p-5">
                <div class="flex items-center gap-3 flex-wrap rounded-xl bg-surface-container-low px-4 py-3">
                  <div class="w-10 h-10 rounded-lg flex items-center justify-center bg-tertiary/15 shrink-0">
                    <span class="material-symbols-outlined text-[22px] text-tertiary">table_view</span>
                  </div>
                  <div class="flex-1 min-w-0">
                    <p class="text-body-md font-bold text-on-surface m-0 truncate">{{ p.fileName }}</p>
                    <p class="text-body-sm text-on-surface-variant m-0">
                      {{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.SUMMARY' | translate: {
                        currencies: g.rows.length, from: g.months[0], to: g.months[g.months.length - 1] } }}
                    </p>
                  </div>
                  <daf-button
                    [options]="{ variant: 'ghost', size: 'sm', iconStart: 'upload_file',
                                 label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.CHANGE_FILE' | translate) }"
                    (onClick)="openPicker(replaceInput)" />
                </div>

                <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <daf-metric-card [label]="'REPORTING.PL_CATALOGUE.FX_IMPORT.VIZ.KPI_CURRENCIES' | translate"
                                   [value]="'' + g.rows.length" [options]="{ icon: 'payments', iconColor: 'text-on-surface' }" />
                  <daf-metric-card [label]="'REPORTING.PL_CATALOGUE.FX_IMPORT.VIZ.KPI_MONTHS' | translate"
                                   [value]="'' + g.months.length" [options]="{ icon: 'calendar_month', iconColor: 'text-on-surface' }" />
                  <daf-metric-card [label]="'REPORTING.PL_CATALOGUE.FX_IMPORT.VIZ.KPI_EMPTY' | translate"
                                   [value]="'' + g.empty" [options]="{ icon: 'check_box_outline_blank', iconColor: 'text-outline' }" />
                </div>

                <!-- Grille du fichier : une ligne par devise, une colonne par mois ; survol = détail -->
                <div class="flex flex-col gap-2">
                  @if (vizBaseOptions().length > 1) {
                    <div class="flex flex-col gap-1.5">
                      <span class="text-label-caps text-outline">{{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.VIZ.BLOCK_LABEL' | translate }}</span>
                      <daf-chip-group [options]="vizBaseOptions()" [selected]="[vizBase()]"
                                      (selectedChange)="setVizBase($event[0])" />
                    </div>
                  }
                  @if (vizBase() === 'EUR') {
                    <daf-section-title [title]="'REPORTING.PL_CATALOGUE.FX_IMPORT.VIZ.GRID_TITLE' | translate" />
                    <p class="text-body-sm text-on-surface-variant m-0">{{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.VIZ.GRID_SUB' | translate }}</p>
                  } @else {
                    <daf-section-title [title]="'REPORTING.PL_CATALOGUE.FX_IMPORT.VIZ.GRID_TITLE_BASE' | translate: { base: vizBase() }" />
                    <p class="text-body-sm text-on-surface-variant m-0">{{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.VIZ.GRID_SUB_BASE' | translate: { base: vizBase() } }}</p>
                  }
                  <div class="flex flex-wrap gap-x-5 gap-y-1 text-body-sm text-on-surface-variant">
                    <span class="flex items-center gap-1.5"><span class="w-3 h-3 rounded-sm border border-outline-variant"></span>{{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.VIZ.LEGEND_EMPTY' | translate }}</span>
                  </div>
                  <div class="overflow-x-auto max-h-[50vh] overflow-y-auto rounded-xl border border-outline-variant/40">
                    <table class="w-max min-w-full border-collapse text-body-sm">
                      <thead>
                        <tr class="bg-surface-container-low">
                          <th class="sticky left-0 top-0 z-20 bg-surface-container-low px-3 py-2 text-left font-bold text-on-surface border-b border-outline-variant/40">
                            {{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.VIZ.CURRENCY_COL' | translate }}
                          </th>
                          @for (m of g.months; track m) {
                            <th class="sticky top-0 z-10 bg-surface-container-low px-3 py-2 text-right font-bold text-on-surface-variant border-b border-outline-variant/40 whitespace-nowrap"
                                [attr.title]="monthName(m)">{{ vizMonthHeader(m) }}</th>
                          }
                        </tr>
                      </thead>
                      <tbody>
                        @for (r of g.rows; track r.currency) {
                          <tr class="border-b border-outline-variant/20 last:border-b-0">
                            <th class="sticky left-0 z-10 px-1.5 py-1 text-left bg-surface-container-lowest">
                              <button type="button"
                                      class="flex items-center gap-1 rounded-md px-1.5 py-0.5 font-bold text-primary hover:underline
                                             focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tertiary/40"
                                      [attr.title]="'REPORTING.PL_CATALOGUE.FX_IMPORT.VIZ.SHOW_CHART' | translate: { currency: r.currency }"
                                      (click)="openVizChart(r.currency)">
                                {{ r.currency }}
                                <span class="material-symbols-outlined text-[16px]">show_chart</span>
                              </button>
                            </th>
                            @for (c of r.cells; track c.month) {
                              <td class="px-3 py-1.5 text-right tabular-nums whitespace-nowrap align-top"
                                  [class]="vizCellClass(c.level)" [attr.title]="c.tip">
                                {{ c.label }}
                              </td>
                            }
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                </div>

                <!-- La courbe d'une devise s'ouvre en fenêtre (clic sur la devise dans la grille) -->
                <p class="text-body-sm text-on-surface-variant m-0 flex items-center gap-1.5">
                  <span class="material-symbols-outlined text-[18px] text-outline">show_chart</span>
                  {{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.VIZ.CLICK_HINT' | translate }}
                </p>
              </div>

              <div class="flex items-center justify-between gap-3 flex-wrap
                          border-t border-outline-variant/30 bg-surface-container-low px-5 py-4">
                <daf-button
                  [options]="{ variant: 'secondary', iconStart: 'upload_file', label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.CHANGE_FILE' | translate) }"
                  (onClick)="openPicker(replaceInput)" />
                <daf-button
                  [options]="{ variant: 'primary', iconEnd: 'arrow_forward', label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.VIZ.CONTINUE' | translate) }"
                  (onClick)="vizSeen.set(true)" />
              </div>
            }
          }

          <!-- Étape 3 : aperçu des changements -->
          @if (importStep() === 2 && preview(); as p) {
            <div class="flex-1 flex flex-col gap-4 p-5">
              <div class="flex items-center gap-3 flex-wrap rounded-xl bg-surface-container-low px-4 py-3">
                <div class="w-10 h-10 rounded-lg flex items-center justify-center bg-tertiary/15 shrink-0">
                  <span class="material-symbols-outlined text-[22px] text-tertiary">table_view</span>
                </div>
                <div class="flex-1 min-w-0">
                  <p class="text-body-md font-bold text-on-surface m-0 truncate">{{ p.fileName }}</p>
                  <p class="text-body-sm text-on-surface-variant m-0">
                    {{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.SUMMARY' | translate: {
                      currencies: p.currencies.length, from: p.months[0], to: p.months[p.months.length - 1] } }}
                  </p>
                </div>
                <daf-button
                  [options]="{ variant: 'ghost', size: 'sm', iconStart: 'upload_file', disabled: applying(),
                               label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.CHANGE_FILE' | translate) }"
                  (onClick)="openPicker(replaceInput)" />
              </div>

              <!-- Mois à appliquer : seuls les mois cochés sont affichés, comptés et appliqués. -->
              <div class="flex flex-col gap-2 rounded-xl border border-outline-variant/40 px-4 py-3">
                <div class="flex items-center justify-between gap-3 flex-wrap">
                  <span class="text-body-md text-on-surface">{{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.MONTHS_LABEL' | translate: { n: applyMonths().length, total: p.months.length } }}</span>
                  <!-- Période au jour près (calendrier de la lib) : les mois du fichier qu'elle touche sont appliqués. -->
                  <div class="w-full sm:w-80">
                    <daf-multi-date-picker [config]="periodConfig()" [value]="applyPeriod()"
                                           (valueChange)="onPeriodChange($event)" />
                  </div>
                </div>
                <span class="text-body-sm text-outline">
                  {{ (applyMonths().length ? 'REPORTING.PL_CATALOGUE.FX_IMPORT.MONTHS_HINT' : 'REPORTING.PL_CATALOGUE.FX_IMPORT.MONTHS_NONE') | translate }}
                </span>
                <!-- Mois du fichier qui ont des taux nouveaux ou différents : un clic règle la période dessus. -->
                <div class="flex items-center gap-2 flex-wrap pt-1 border-t border-outline-variant/30">
                  @if (changedMonths().length) {
                    <span class="text-body-sm font-semibold text-on-surface pt-2">{{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.CHANGED_MONTHS' | translate }}</span>
                    @for (c of changedMonths(); track c.month) {
                      <button type="button"
                              class="mt-2 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-body-sm transition-colors
                                     focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-tertiary/40"
                              [class]="applyMonths().includes(c.month)
                                ? 'bg-tertiary/15 text-teal font-semibold ring-1 ring-tertiary/40'
                                : 'bg-surface-container text-on-surface hover:bg-tertiary/10'"
                              [title]="changedTitle(c)"
                              (click)="setApplyMonths([c.month])">
                        <span class="capitalize">{{ monthName(c.month) }}</span>
                        <span class="rounded-full bg-white/70 px-1.5 text-[11px] font-bold tabular-nums">{{ c.total }}</span>
                      </button>
                    }
                    <span class="mt-2">
                      <daf-button [options]="{ variant: 'ghost', size: 'sm', iconStart: 'select_all',
                                               label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.CHANGED_ALL' | translate) }"
                                  (onClick)="selectChangedMonths()" />
                    </span>
                  } @else {
                    <span class="pt-2 inline-flex items-center gap-1.5 text-body-sm text-success">
                      <span class="material-symbols-outlined text-[18px]">check_circle</span>
                      {{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.CHANGED_NONE' | translate }}
                    </span>
                  }
                </div>
              </div>

              <!-- Compteurs par action (daf-metric-card) -->
              <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
                @for (a of actionTiles; track a.action) {
                  <daf-metric-card [label]="('REPORTING.PL_CATALOGUE.FX_IMPORT.ACTION.' + a.action) | translate"
                                   [value]="'' + count(a.action)"
                                   [options]="{ icon: a.icon, iconColor: a.color }" />
                }
              </div>

              @if (p.warnings.length) {
                <div class="rounded-xl bg-warning/10 px-4 py-3 flex flex-col gap-1">
                  <div class="text-body-md font-bold text-on-surface flex items-center gap-2">
                    <span class="material-symbols-outlined text-[18px] text-warning">warning</span>
                    {{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.WARNINGS' | translate: { n: p.warnings.length } }}
                  </div>
                  <ul class="text-body-sm text-on-surface-variant list-disc pl-6 max-h-40 overflow-y-auto">
                    @for (w of p.warnings; track $index) {
                      <li><span class="font-bold">{{ w.currency }}{{ w.rateMonth ? ' ' + w.rateYear + '-' + pad(w.rateMonth) : '' }}</span> : {{ w.message }}</li>
                    }
                  </ul>
                </div>
              }

              @if (count('CONFIRMED_DIFFERS') > 0) {
                <daf-checkbox
                  [options]="{
                    label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.REPLACE_CONFIRMED' | translate: { n: count('CONFIRMED_DIFFERS') }),
                    hint: ('REPORTING.PL_CATALOGUE.FX_IMPORT.REPLACE_CONFIRMED_HINT' | translate)
                  }"
                  [checked]="replaceConfirmed()"
                  (checkedChange)="replaceConfirmed.set($event)" />
              }
            </div>

            <!-- Barre d'actions en bas de la carte (daf-card coupe tout débordement : pas de sticky possible) -->
            <div class="flex items-center justify-between gap-3 flex-wrap
                        border-t border-outline-variant/30 bg-surface-container-low px-5 py-4">
              <span class="text-body-md text-on-surface-variant">
                {{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.FOOTER_COUNT' | translate: { n: rowsToApply().length } }}
              </span>
              <div class="flex items-center gap-2">
                <daf-button
                  [options]="{ variant: 'secondary', label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.CANCEL' | translate), disabled: applying() }"
                  (onClick)="resetImport()" />
                @if (rowsToApply().length) {
                  <daf-button
                    [options]="{ variant: 'primary', iconStart: 'done_all', loading: applying(),
                                 label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.APPLY' | translate: { n: rowsToApply().length }) }"
                    (onClick)="apply()" />
                } @else {
                  <!-- Rien à enregistrer (taux déjà à jour) : on termine quand même, sans appel au serveur. -->
                  <daf-button
                    [options]="{ variant: 'primary', iconStart: 'check', label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.FINISH' | translate) }"
                    (onClick)="finishWithoutChanges()" />
                }
              </div>
            </div>
          }
        </div>
      </daf-section-card>
    }

    <!-- Corps de la fenêtre « Courbe d'une devise » (étape Visualisation de l'import) -->
    <ng-template #vizChartTpl>
      @if (vizSelectedRow(); as r) {
          <div class="flex flex-col gap-3">
            <div class="flex items-center justify-between gap-3 flex-wrap">
              <div class="flex items-center gap-4 text-body-sm text-on-surface-variant">
                <span class="flex items-center gap-1.5 text-tertiary">
                  <svg width="22" height="6" aria-hidden="true"><line x1="0" y1="3" x2="22" y2="3" stroke="currentColor" stroke-width="2" /></svg>
                  <span class="text-on-surface-variant">{{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.VIZ.CHART_FILE' | translate }}</span>
                </span>
                <span class="tabular-nums text-outline">{{ r.chart.min }} – {{ r.chart.max }}</span>
              </div>
            </div>
            <!-- Courbe étirée sur la largeur ; points posés en HTML par-dessus pour rester ronds. -->
            <div class="relative h-64">
            <svg class="absolute inset-0 w-full h-full" [attr.viewBox]="'0 0 ' + r.chart.width + ' ' + r.chart.height"
                 preserveAspectRatio="none" role="img" [attr.aria-label]="r.currency">
              <polyline class="text-tertiary" [attr.points]="r.chart.file" fill="none" vector-effect="non-scaling-stroke"
                        stroke="currentColor" stroke-width="2" stroke-linejoin="round" />
            </svg>
              @for (pt of r.chart.points; track $index) {
                <span class="absolute rounded-full pointer-events-auto -translate-x-1/2 -translate-y-1/2 bg-current"
                      class="text-tertiary w-2 h-2"
                      [style.left.%]="(pt.x / r.chart.width) * 100" [style.top.%]="(pt.y / r.chart.height) * 100"
                      [attr.title]="pt.tip"></span>
              }
            </div>
            <div class="flex justify-between text-[11px] text-outline">
              @for (m of r.chart.labels; track $index) { <span>{{ m }}</span> }
            </div>
          </div>
      }
    </ng-template>

    <!-- Corps de la fenêtre « Ajouter / Corriger un taux » (ModalService) -->
    <ng-template #rateFormTpl>
      <div class="flex flex-col gap-3">
        @if (modalError()) {
          <div class="rounded-lg bg-error-container px-3 py-2 text-body-sm text-on-error-container">{{ modalError() }}</div>
        }
        @if (editConfirmed()) {
          <div class="flex items-start gap-2 rounded-lg bg-tertiary/10 px-3 py-2.5">
            <span class="material-symbols-outlined text-[16px] text-on-tertiary-container">lock</span>
            <span class="text-body-sm text-on-tertiary-container">{{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.CORRECT_INFO' | translate }}</span>
          </div>
        }
        @if (editMode() === 'create') {
          <daf-form-field
            [options]="{ label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.CURRENCY' | translate), placeholder: 'USD', required: true, maxLength: 3,
                         hint: ('REPORTING.PL_CATALOGUE.FX_IMPORT.CURRENCY_HINT' | translate) }"
            [value]="editCurrency()"
            (valueChange)="editCurrency.set(upper($event))" />
        } @else {
          <div class="flex items-center gap-2 text-body-md">
            <span class="text-on-surface-variant">{{ 'REPORTING.PL_CATALOGUE.FX_IMPORT.CURRENCY' | translate }}</span>
            <span class="font-mono text-[11px] font-bold rounded bg-surface-container text-on-surface px-2 py-0.5">{{ editCurrency() }}</span>
          </div>
        }
        <daf-form-field
          [options]="{ label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.RATE_AVG' | translate), type: 'number', align: 'end', required: true,
                       placeholder: '0,000000' }"
          [value]="editAvg()"
          (valueChange)="editAvg.set(str($event))" />
        <daf-form-field
          [options]="{ label: ('REPORTING.PL_CATALOGUE.FX_IMPORT.RATE_END' | translate), type: 'number', align: 'end',
                       hint: ('REPORTING.PL_CATALOGUE.FX_IMPORT.RATE_END_HINT' | translate) }"
          [value]="editEnd()"
          (valueChange)="editEnd.set(str($event))" />
        <daf-form-field
          [options]="{ label: ((editConfirmed() ? 'REPORTING.PL_CATALOGUE.FX_IMPORT.REASON' : 'REPORTING.PL_CATALOGUE.FX_IMPORT.COMMENT') | translate) }"
          [value]="editComment()"
          (valueChange)="editComment.set(str($event))" />
      </div>
    </ng-template>
  `,
})
export class PlFxMonthPanelComponent implements OnInit {
  private readonly fxSvc = inject(PlFxRateAdminService);
  private readonly translate = inject(TranslateService);
  private readonly injector = inject(Injector);
  private readonly modal = inject(ModalService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly toast = inject(ToastService);

  readonly MISSING = MISSING;
  readonly thisMonth = currentMonth();

  /** Sous-onglet servi : les taux d'un mois, ou l'import du classeur. */
  readonly section = input<'month' | 'import'>('month');
  /** Mois et recherche à l'ouverture (lien « TND/EUR · nov. 2026 » de l'onglet API Forex). */
  readonly initialMonth  = input<string | null>(null);
  readonly initialSearch = input<string>('');
  /** Sous-onglets du parent (daf-tabs), posés à gauche du bandeau du mois sur la même ligne. */
  readonly tabsTpl = input<TemplateRef<unknown> | null>(null);

  /** Emitted after any write (import, manual save, confirm). */
  readonly changed = output<void>();

  private readonly rateFormTpl = viewChild.required<TemplateRef<unknown>>('rateFormTpl');
  private readonly vizChartTpl = viewChild.required<TemplateRef<unknown>>('vizChartTpl');

  // ── Month grid ──
  readonly month = signal(currentMonth());
  readonly monthRates = signal<PlMonthlyExchangeRateDto[]>([]);
  readonly monthLoading = signal(false);
  readonly confirming = signal(false);
  readonly monthValid = computed(() => MONTH_PATTERN.test(this.month()));
  readonly monthText = computed(() => monthLabel(this.month(), this.translate.currentLang() ?? 'fr'));
  readonly prevMonth = computed(() => shiftMonth(this.month(), -1));
  readonly nextMonth = computed(() => shiftMonth(this.month(), 1));
  /** Pas au-delà du mois en cours : aucun taux ne se saisit pour un mois à venir. */
  readonly canGoNext = computed(() => this.month() < this.thisMonth);

  /** Taux du mois précédent : les devises qui y figurent et manquent ce mois-ci sont « Sans taux ». */
  readonly prevMonthRates = signal<PlMonthlyExchangeRateDto[]>([]);
  readonly missingCurrencies = computed(() => {
    const present = new Set(this.monthRates().map(r => r.currencyPair.split('/')[0]));
    return [...new Set(this.prevMonthRates().map(r => r.currencyPair.split('/')[0]))]
      .filter(c => !present.has(c)).sort();
  });

  // ── Recherche et filtre ──
  readonly search = signal('');
  readonly statusFilter = signal<string[]>([]);
  readonly currencyFilter = signal<string[]>([]);
  readonly filterFields = computed<FilterField[]>(() => {
    const t = (k: string) => this.translate.instant(k);
    const statuses = ['CONFIRMED', 'SOURCED', 'DERIVED', 'SEED', 'REVIEW'];
    const currencies = [...new Set([
      ...this.monthRates().map(r => r.currencyPair.split('/')[0]), ...this.missingCurrencies(),
    ])].sort();
    return [
      { name: 'month', label: t('REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.FILTER_MONTH'), type: 'date',
        hint: t('REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.FILTER_MONTH_HINT') },
      { name: 'status', label: t('REPORTING.PL_CATALOGUE.FX.COL_STATUS'), type: 'multiselect',
        options: [
          ...statuses.map(s => ({ value: s, label: this.statusLabel(s) })),
          { value: MISSING, label: t('REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.MISSING') },
        ] },
      { name: 'currency', label: t('REPORTING.PL_CATALOGUE.FX_IMPORT.CURRENCY'), type: 'multiselect', searchable: true,
        options: currencies.map(c => ({ value: c, label: c })) },
    ];
  });
  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    const t = (k: string) => this.translate.instant(k);
    const [y, m] = this.month().split('-').map(Number);
    return {
      title: t('REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.FILTER_TITLE'),
      applyLabel: t('REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.FILTER_APPLY'),
      cancelLabel: t('ADMIN.COMMON.CANCEL'),
      resetLabel: t('REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.FILTER_RESET'),
      align: 'right',
      locale: this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR',
      initialValues: { month: new Date(y, m - 1, 1), status: this.statusFilter(), currency: this.currencyFilter() },
    };
  });

  // ── Sélection et actions par ligne ──
  readonly selectedIds = signal<string[]>([]);
  readonly selectedConfirmable = computed(() => {
    const confirmable = new Set(this.monthConfirmableIds().map(String));
    return this.selectedIds().filter(id => confirmable.has(id)).map(Number);
  });
  readonly bulkActions = computed<BulkAction[]>(() => [
    { id: 'confirm', icon: 'check_circle', label: this.translate.instant('REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.BULK_CONFIRM') },
  ]);
  readonly rowActions = computed<ActionMenuItem[]>(() => [
    { id: 'edit', icon: 'edit', label: this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.EDIT') },
    { id: 'confirm', icon: 'check_circle', label: this.translate.instant('REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.CONFIRM_ONE') },
  ]);

  /** Taux confirmé : seule action, le corriger (il reste confirmé, l'ancien taux est noté). */
  readonly confirmedRowActions = computed<ActionMenuItem[]>(() => [
    { id: 'edit', icon: 'edit', label: this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.CORRECT') },
  ]);

  readonly monthColumns = computed<TableColumn[]>(() => {
    const t = (k: string) => this.translate.instant(k);
    return [
      { key: 'currency', label: t('REPORTING.PL_CATALOGUE.FX_IMPORT.CURRENCY'), type: 'custom' },
      { key: 'avg', label: t('REPORTING.PL_CATALOGUE.FX_IMPORT.COL_ONE_EUR_AVG'), align: 'right' },
      { key: 'end', label: t('REPORTING.PL_CATALOGUE.FX.COL_MONTH_END'), align: 'right' },
      { key: 'variation', label: t('REPORTING.PL_CATALOGUE.FX.HISTORY_VIEW.COL_VARIATION'), type: 'custom', align: 'right' },
      { key: 'status', label: t('REPORTING.PL_CATALOGUE.FX.COL_STATUS'), type: 'custom' },
      { key: 'source', label: t('REPORTING.PL_CATALOGUE.FX.COL_SOURCE'), type: 'custom' },
      { key: 'updatedAt', label: t('REPORTING.PL_CATALOGUE.FX.HISTORY_VIEW.COL_UPDATED_AT') },
      { key: 'edit', label: '', type: 'custom', width: '56px' },
    ];
  });
  /**
   * Même présentation que l'Historique : taux à 4 décimales, variation par rapport au mois précédent
   * (vert si la devise s'apprécie, rouge sinon), source courte (texte complet au survol) et date de
   * dernière mise à jour à la minute.
   */
  readonly monthRows = computed<TableRow[]>(() => {
    const lang = this.translate.currentLang() || 'fr';
    const prev = new Map(this.prevMonthRates().map(r => [r.currencyPair, r.rateMonthAvg]));
    const pct = new Intl.NumberFormat(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' });
    const stamp = (iso: string | null | undefined) => iso
      ? new Date(iso).toLocaleString(lang, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      : '—';
    return [...this.monthRates().map(r => {
      const before = prev.get(r.currencyPair);
      const change = before && r.rateMonthAvg != null ? (r.rateMonthAvg - before) / before * 100 : null;
      const rounded = change == null ? null : Math.round(change * 100) / 100;
      const full = r.comment ? `${r.source} — ${r.comment}` : r.source;
      return {
        id: String(r.id),
        currency: r.currencyPair.split('/')[0],
        avg: formatRate4(r.rateMonthAvg),
        end: formatRate4(r.rateMonthEnd),
        rawAvg: r.rateMonthAvg,
        rawEnd: r.rateMonthEnd,
        variation: rounded == null ? '—' : pct.format(rounded) + ' %',
        variationSign: rounded == null ? 0 : Math.sign(rounded),
        status: r.status,
        source: full,
        sourceShort: this.shortSource(r.source),
        updatedAt: stamp(r.updatedAt ?? r.confirmedAt ?? r.createdAt),
      };
    }), ...this.missingCurrencies().map(c => {
      const text = this.translate.instant('REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.MISSING_SOURCE', { month: monthLabel(this.prevMonth(), lang) });
      return {
        id: `missing-${c}`, currency: c, avg: '—', end: '—', rawAvg: null, rawEnd: null,
        variation: '—', variationSign: 0, status: MISSING, source: text, sourceShort: text, updatedAt: '—',
      };
    })];
  });
  /** « Frankfurter v2 », « Import Forex.xlsx », « Saisie manuelle »… : le début utile d'une source. */
  shortSource(source: string | null | undefined): string {
    const s = (source ?? '').trim();
    if (!s) return '—';
    const api = /^API Forex\s*\(([^)]+)\)/i.exec(s);
    if (api) return api[1];
    const imp = /^(Import\s+.+?)\s+le\s+\d{4}-\d{2}-\d{2}/i.exec(s);
    if (imp) return imp[1];
    if (/^saisie manuelle/i.test(s)) return this.translate.instant('REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.SRC_MANUAL');
    if (/^derived from/i.test(s)) return this.translate.instant('REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.SRC_DERIVED');
    return s.length > 40 ? s.slice(0, 40) + '…' : s;
  }
  /** Lignes après recherche (devise, source) et filtre (statut, devise). */
  readonly visibleRows = computed<TableRow[]>(() => {
    const q = this.search().trim().toLowerCase();
    const st = this.statusFilter();
    const cur = this.currencyFilter();
    return this.monthRows().filter(r =>
      (!q || String(r['currency']).toLowerCase().includes(q) || String(r['source'] ?? '').toLowerCase().includes(q))
      && (st.length === 0 || st.includes(String(r['status'])))
      && (cur.length === 0 || cur.includes(String(r['currency']))));
  });
  readonly monthConfig = computed<TableConfig>(() => ({
    striped: true, hoverable: true, loading: this.monthLoading(), selectable: true,
    emptyMessage: this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.MONTH_EMPTY'),
  }));
  /** Compteurs du mois ; chacun correspond à un filtre de statut du tableau. */
  private readonly kpiStatuses: Record<string, string[]> = {
    all: [], toConfirm: ['SOURCED', 'DERIVED', 'SEED'], confirmed: ['CONFIRMED'], missing: [MISSING],
  };
  readonly monthKpis = computed(() => {
    const rates = this.monthRates();
    return [
      { id: 'all',       label: 'REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.KPI_ALL',        icon: 'currency_exchange', color: 'text-on-surface',
        value: rates.length + this.missingCurrencies().length },
      { id: 'toConfirm', label: 'REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.KPI_TO_CONFIRM', icon: 'pending',           color: 'text-warning',
        value: this.monthConfirmableIds().length },
      { id: 'confirmed', label: 'REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.KPI_CONFIRMED',  icon: 'lock',              color: 'text-success',
        value: rates.filter(r => r.status === 'CONFIRMED').length },
      { id: 'missing',   label: 'REPORTING.PL_CATALOGUE.FX.MONTH_VIEW.KPI_MISSING',    icon: 'error',             color: 'text-danger',
        value: this.missingCurrencies().length },
    ];
  });
  isKpiActive(id: string): boolean {
    const want = this.kpiStatuses[id] ?? [];
    const st = this.statusFilter();
    return st.length === want.length && want.every(s => st.includes(s));
  }
  /** Clic sur un compteur : filtre le tableau sur ces statuts ; un second clic retire le filtre. */
  toggleKpi(id: string): void {
    this.statusFilter.set(this.isKpiActive(id) ? [] : [...(this.kpiStatuses[id] ?? [])]);
  }

  // ── Pagination du tableau du mois (côté client) ──
  readonly pageSizeOptions = PAGE_SIZE_OPTIONS;
  readonly paginationConfig: PaginationConfig = { showFirstLast: true, showPrevNext: true, maxVisible: 5 };
  readonly monthPage = signal(0);
  readonly monthPageSize = signal(PAGE_SIZE_OPTIONS[1]);
  readonly monthTotalPages = computed(() => Math.max(1, Math.ceil(this.visibleRows().length / this.monthPageSize())));
  readonly monthPageRows = computed<TableRow[]>(() => {
    const page = Math.min(this.monthPage(), this.monthTotalPages() - 1);
    const size = this.monthPageSize();
    return this.visibleRows().slice(page * size, (page + 1) * size);
  });
  /**
   * Retour à la page 1 dès que le mois, la recherche ou un filtre change — pas au premier
   * passage, qui écraserait la page restaurée par `rememberPageState`.
   */
  private monthPageKey: string | null = null;
  private readonly resetMonthPage = effect(() => {
    const key = JSON.stringify([this.month(), this.search(), this.statusFilter(), this.currencyFilter()]);
    untracked(() => {
      if (this.monthPageKey !== null && key !== this.monthPageKey) this.monthPage.set(0);
      this.monthPageKey = key;
    });
  });

  readonly monthConfirmableIds = computed(() =>
    this.monthRates().filter(r => r.status === 'SOURCED' || r.status === 'DERIVED' || r.status === 'SEED').map(r => r.id));

  // ── Ajout / correction (fenêtre modale) ──
  readonly editMode = signal<'create' | 'edit'>('create');
  readonly editCurrency = signal('');
  readonly editAvg = signal('');
  readonly editEnd = signal('');
  readonly editComment = signal('');
  /** Correction d'un taux confirmé (titre, avertissement et libellé du motif de la fenêtre). */
  readonly editConfirmed = signal(false);
  readonly saving = signal(false);
  readonly modalError = signal<string | null>(null);
  private modalRef: ModalRef | null = null;

  // ── Import ──
  readonly preview = signal<FxImportPreviewDto | null>(null);
  readonly previewing = signal(false);
  readonly applying = signal(false);
  readonly replaceConfirmed = signal(false);
  /** Mois du fichier retenus (« YYYY-MM ») : tous par défaut, à l'arrivée de l'aperçu. */
  readonly applyMonths = signal<string[]>([]);
  /** Locale du calendrier de mois (noms courts des mois). */
  readonly calendarLocale = computed(() => (this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR'));
  /** Période choisie dans le calendrier (début, fin) ; les mois du fichier qu'elle touche sont appliqués. */
  readonly applyPeriod = signal<Date[] | null>(null);
  readonly periodConfig = computed<MultiDatePickerConfig>(() => {
    const months = this.preview()?.months ?? [];
    return {
      placeholder: this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.PERIOD_PLACEHOLDER'),
      selectionMode: 'range', allowWeekends: true, allowPastDays: true, fullWidth: true,
      minDate: months.length ? this.firstDay(months[0]) : undefined,
      maxDate: months.length ? this.lastDay(months[months.length - 1]) : undefined,
      locale: this.calendarLocale(),
    };
  });
  private firstDay(ym: string): Date { const [y, m] = ym.split('-').map(Number); return new Date(y, m - 1, 1); }
  private lastDay(ym: string): Date { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0); }
  /** Mois retenus (boutons « Tous les mois », « Seulement … », arrivée de l'aperçu) : la période les couvre. */
  setApplyMonths(months: string[]): void {
    const sorted = [...months].sort();
    this.applyMonths.set(sorted);
    this.applyPeriod.set(sorted.length ? [this.firstDay(sorted[0]), this.lastDay(sorted[sorted.length - 1])] : null);
  }
  /** Période choisie : on garde les mois du fichier qui la touchent (un seul jour suffit). */
  onPeriodChange(v: Date | Date[] | null): void {
    const list = v == null ? [] : Array.isArray(v) ? v : [v];
    if (!list.length) { this.applyMonths.set([]); this.applyPeriod.set(null); return; }
    const times = list.map(d => d.getTime());
    const from = new Date(Math.min(...times)), to = new Date(Math.max(...times));
    const key = (d: Date) => `${d.getFullYear()}-${this.pad(d.getMonth() + 1)}`;
    const a = key(from), b = key(to);
    this.applyPeriod.set([from, to]);
    this.applyMonths.set((this.preview()?.months ?? []).filter(m => m >= a && m <= b));
  }
  /** Lignes du fichier dont le mois est coché. */
  private readonly selectedRows = computed<FxImportRowDto[]>(() => {
    const months = new Set(this.applyMonths());
    return (this.preview()?.rows ?? []).filter(r => months.has(`${r.rateYear}-${this.pad(r.rateMonth)}`));
  });
  /** Nom du fichier en cours de lecture (étape 1). */
  readonly pickedName = signal<string | null>(null);
  /** Un fichier est glissé au-dessus de la zone de dépôt. */
  readonly dragging = signal(false);
  readonly maxSizeMb = 10;
  /** Résultat du dernier import appliqué (étape 3). */
  readonly lastApplied = signal<FxImportResultDto | null>(null);
  /** L'étape « Visualisation » a été passée (« Continuer vers l'aperçu »). */
  readonly vizSeen = signal(false);
  /** 0 = fichier, 1 = visualisation, 2 = aperçu, 3 = appliqué. */
  readonly importStep = computed(() =>
    this.preview() ? (this.vizSeen() ? 2 : 1) : this.lastApplied() ? 3 : 0);
  readonly importSteps = computed<StepperStep[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    // « Appliqué » est terminé dès qu'on y arrive : complétion explicite pour les quatre étapes.
    const done = (i: number) => i < this.importStep() || this.importStep() === 3;
    return [
      { title: t('REPORTING.PL_CATALOGUE.FX_IMPORT.STEP_FILE'), subtitle: t('REPORTING.PL_CATALOGUE.FX_IMPORT.STEP_FILE_DESC'), completed: done(0) },
      { title: t('REPORTING.PL_CATALOGUE.FX_IMPORT.STEP_VIEW'), subtitle: t('REPORTING.PL_CATALOGUE.FX_IMPORT.STEP_VIEW_DESC'), completed: done(1) },
      { title: t('REPORTING.PL_CATALOGUE.FX_IMPORT.STEP_PREVIEW'), subtitle: t('REPORTING.PL_CATALOGUE.FX_IMPORT.STEP_PREVIEW_DESC'), completed: done(2) },
      { title: t('REPORTING.PL_CATALOGUE.FX_IMPORT.STEP_DONE'), subtitle: t('REPORTING.PL_CATALOGUE.FX_IMPORT.STEP_DONE_DESC'), completed: done(3) },
    ];
  });

  // ── Étape « Visualisation » : grille devise × mois du fichier lu, tel quel (sans comparaison) ──
  /** Grille calculée sur tous les mois du fichier (le choix des mois se fait à l'étape suivante). */
  readonly vizGrid = computed<VizGrid | null>(() => {
    const p = this.preview();
    if (!p) return null;
    this.translate.currentLang();
    const loc = this.calendarLocale();
    const t = (k: string, params?: object) => this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.VIZ.' + k, params);
    const block = this.vizBase() === 'EUR' ? null : (p.blocks ?? []).find(b => b.base === this.vizBase());
    const months = [...new Set([...p.months, ...(block?.months ?? [])])].sort();
    // Valeur du fichier par « devise|AAAA-MM » : bloc EUR (importé) ou autre bloc (vérification seulement).
    const values = new Map<string, { rate: number; tip: string }>();
    let currencies: string[];
    if (block) {
      for (const c of block.cells) {
        values.set(`${c.currency}|${c.rateYear}-${this.pad(c.rateMonth)}`, {
          rate: c.rate,
          tip: t('CELL_TIP_BASE', { currency: c.currency, base: block.base, file: vizRate(c.fileValue, loc), rate: vizRate(c.rate, loc) }),
        });
      }
      currencies = [...new Set([...block.currencies, ...block.cells.map(c => c.currency)])];
    } else {
      for (const r of p.rows) {
        values.set(`${r.currency}|${r.rateYear}-${this.pad(r.rateMonth)}`, {
          rate: r.rate,
          tip: t('CELL_TIP', { currency: r.currency, file: formatRate(r.fileValueEurPerUnit), rate: formatRate(r.rate) }),
        });
      }
      currencies = [...new Set([...p.currencies, ...p.rows.map(r => r.currency)])];
    }
    let empty = 0;
    const rows: VizRow[] = currencies.map(cur => {
      const cells: VizCell[] = months.map(month => {
        const v = values.get(`${cur}|${month}`);
        if (!v) { empty++; return { month, rate: null, level: 'empty', label: '—', tip: t('LEGEND_EMPTY') }; }
        return { month, rate: v.rate, level: 'ok', label: vizRate(v.rate, loc), tip: v.tip };
      });
      return { currency: cur, cells, chart: this.vizChart(cells) };
    });
    return { months, rows, empty };
  });

  // ── Autres blocs du fichier (EGP, USD…) : affichage seulement, jamais enregistrés ──
  /** Bloc affiché : EUR (celui qui est importé) ou un autre bloc du fichier. */
  readonly vizBase = signal('EUR');
  readonly vizBaseOptions = computed<ChipOption[]>(() => {
    const blocks = this.preview()?.blocks ?? [];
    return ['EUR', ...blocks.map(b => b.base)].map(b => ({ value: b, label: b }));
  });
  setVizBase(v: string | undefined): void {
    this.vizBase.set(v && this.vizBaseOptions().some(o => o.value === v) ? v : 'EUR');
  }

  /** Courbe SVG d'une devise : taux du fichier. */
  private vizChart(cells: VizCell[]): VizChart {
    const W = 320, H = 96, PAD = 8;
    const values = cells.map(c => c.rate).filter((v): v is number => v != null);
    const min = Math.min(...values), max = Math.max(...values);
    const span = max - min || Math.abs(max) * 0.01 || 1;
    const n = cells.length;
    const x = (i: number) => n <= 1 ? W / 2 : PAD + (i * (W - 2 * PAD)) / (n - 1);
    const y = (v: number) => H - PAD - ((v - min) / span) * (H - 2 * PAD);
    const line = (pick: (c: VizCell) => number | null) => cells
      .map((c, i) => { const v = pick(c); return v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`; })
      .filter(Boolean).join(' ');
    return {
      width: W, height: H,
      labels: cells.map(c => this.vizMonthHeader(c.month)),
      file: line(c => c.rate),
      points: cells.map((c, i) => c.rate == null ? null : { x: x(i), y: y(c.rate), tip: c.tip })
        .filter((p): p is VizPoint => p != null),
      min: values.length ? vizRate(min, this.calendarLocale()) : '—',
      max: values.length ? vizRate(max, this.calendarLocale()) : '—',
    };
  }

  /** Devise dont la courbe est affichée dans la fenêtre. */
  readonly vizCurrency = signal<string | null>(null);
  readonly vizSelectedRow = computed(() =>
    this.vizGrid()?.rows.find(r => r.currency === this.vizCurrency()) ?? null);
  /** Clic sur une devise de la grille : sa courbe dans une fenêtre (agrandissable). */
  openVizChart(currency: string): void {
    this.vizCurrency.set(currency);
    this.modal.open({
      title: this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.VIZ.CHART_TITLE',
        { currency: this.vizBase() === 'EUR' ? currency : `${currency} (1 ${this.vizBase()} = x ${currency})` }),
      subtitle: this.preview()?.fileName ?? undefined,
      icon: 'show_chart',
      body: this.vizChartTpl(),
      size: 'xl',
      resizable: true,
      maximizable: true,
      buttons: [
        { label: this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.VIZ.HIDE_CHART'), variant: 'secondary', action: r => r.close() },
      ],
    });
  }

  vizCellClass(level: VizLevel): string {
    return level === 'empty' ? 'text-outline' : 'text-on-surface';
  }
  /** En-tête court d'une colonne de mois : « 01/26 ». */
  vizMonthHeader(month: string): string {
    const [y, m] = month.split('-');
    return `${m}/${y.slice(2)}`;
  }
  readonly importStepperConfig = computed<StepperConfig>(() => ({
    chrome: 'header-only', labelDensity: 'strong',
    stepperLabel: this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.STEPS_LABEL'),
  }));
  /** Mêmes états que la zone de daf-file-upload (lib), plus « lecture en cours ». */
  dropzoneClass(): string {
    if (this.previewing()) return 'border-tertiary/40 bg-tertiary/5 cursor-wait';
    return this.dragging()
      ? 'border-tertiary bg-tertiary/5 scale-[1.01] cursor-copy'
      : 'border-outline-variant/40 bg-surface-container-lowest hover:border-tertiary hover:bg-tertiary/5 cursor-pointer';
  }
  /** « Comment ça marche » : remplace l'ancien paragraphe d'aide. */
  readonly howRules = [
    { icon: 'grid_on',        title: 'REPORTING.PL_CATALOGUE.FX_IMPORT.RULE_FORMAT_TITLE',     text: 'REPORTING.PL_CATALOGUE.FX_IMPORT.RULE_FORMAT' },
    { icon: 'swap_horiz',     title: 'REPORTING.PL_CATALOGUE.FX_IMPORT.RULE_CONVERSION_TITLE', text: 'REPORTING.PL_CATALOGUE.FX_IMPORT.RULE_CONVERSION' },
    { icon: 'calendar_month', title: 'REPORTING.PL_CATALOGUE.FX_IMPORT.RULE_RATE_TITLE',       text: 'REPORTING.PL_CATALOGUE.FX_IMPORT.RULE_RATE' },
  ];
  /** Compteurs de l'aperçu ; « Inchangé » n'est pas dans le tableau, donc pas filtrable. */
  readonly actionTiles: { action: FxImportAction; icon: string; color: string }[] = [
    { action: 'CREATE',            icon: 'add_circle',   color: 'text-success' },
    { action: 'UPDATE',            icon: 'edit',         color: 'text-warning' },
    { action: 'CONFIRMED_DIFFERS', icon: 'lock',         color: 'text-danger' },
    { action: 'UNCHANGED',         icon: 'check',        color: 'text-outline' },
  ];
  readonly resultKeys: { key: keyof FxImportResultDto; label: string; icon: string; color: string }[] = [
    { key: 'created',           label: 'REPORTING.PL_CATALOGUE.FX_IMPORT.RESULT.CREATED',   icon: 'add_circle', color: 'text-success' },
    { key: 'updated',           label: 'REPORTING.PL_CATALOGUE.FX_IMPORT.RESULT.UPDATED',   icon: 'edit',       color: 'text-warning' },
    { key: 'replacedConfirmed', label: 'REPORTING.PL_CATALOGUE.FX_IMPORT.RESULT.REPLACED',  icon: 'lock_reset', color: 'text-danger' },
    { key: 'skippedConfirmed',  label: 'REPORTING.PL_CATALOGUE.FX_IMPORT.RESULT.SKIPPED',   icon: 'lock',       color: 'text-on-surface' },
    { key: 'unchanged',         label: 'REPORTING.PL_CATALOGUE.FX_IMPORT.RESULT.UNCHANGED', icon: 'check',      color: 'text-outline' },
  ];
  readonly rowsToApply = computed<FxImportRowDto[]>(() => this.selectedRows().filter(r =>
    r.action === 'CREATE' || r.action === 'UPDATE' || (r.action === 'CONFIRMED_DIFFERS' && this.replaceConfirmed())));

  ngOnInit(): void {
    // Mois, recherche, filtres et page gardés en changeant de page Finance ; un taux cliqué
    // dans l'onglet API Forex (initialMonth / initialSearch) prime ensuite.
    if (this.section() === 'month') {
      rememberPageState('admin.fx-rates.month', {
        month: this.month, search: this.search, statusFilter: this.statusFilter,
        currencyFilter: this.currencyFilter, monthPage: this.monthPage, monthPageSize: this.monthPageSize,
      }, this.injector);
    }
    const m = this.initialMonth();
    if (m && MONTH_PATTERN.test(m)) this.month.set(m);
    if (this.initialSearch()) this.search.set(this.initialSearch());
    if (this.section() === 'month') this.loadMonth();
  }

  // ── helpers used by the template ──
  pad(n: number): string { return String(n).padStart(2, '0'); }
  str(v: string | number | null): string { return v == null ? '' : String(v); }
  upper(v: string | number | null): string { return this.str(v).trim().toUpperCase(); }
  count(action: FxImportAction): number { return this.selectedRows().filter(r => r.action === action).length; }
  /** « novembre 2026 » (langue courante). */
  monthName(month: string): string { return monthLabel(month, this.translate.currentLang() ?? 'fr'); }
  status(s: string) { return fxStatusView(s); }
  statusLabel(s: string): string { return this.translate.instant(fxStatusView(s).labelKey); }
  statusHint(s: string): string { return this.translate.instant(fxStatusView(s).hintKey); }

  goToMonth(month: string): void {
    if (!MONTH_PATTERN.test(month) || month > this.thisMonth) return;
    this.month.set(month);
    this.selectedIds.set([]);
    this.loadMonth();
  }

  onFilterApply(f: FilterResult): void {
    this.statusFilter.set(Array.isArray(f['status']) ? (f['status'] as string[]) : []);
    this.currencyFilter.set(Array.isArray(f['currency']) ? (f['currency'] as string[]) : []);
    const m = monthOf(f['month']);
    if (m && m !== this.month()) this.goToMonth(m > this.thisMonth ? this.thisMonth : m);
  }

  onFilterReset(): void {
    this.statusFilter.set([]);
    this.currencyFilter.set([]);
    if (this.month() !== this.thisMonth) this.goToMonth(this.thisMonth);
  }

  onRowAction(item: ActionMenuItem, row: TableRow): void {
    if (item.id === 'edit') this.openEdit(row);
    else if (item.id === 'confirm') this.confirmIds([Number(row['id'])]);
  }

  loadMonth(): void {
    if (!this.monthValid()) return;
    const [y, m] = this.month().split('-').map(Number);
    const [py, pm] = this.prevMonth().split('-').map(Number);
    const asked = this.month();
    this.monthLoading.set(true);
    this.fxSvc.listRatesForMonth(y, m).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: rates => { if (asked === this.month()) { this.monthRates.set(rates); this.monthLoading.set(false); } },
      error: err => { this.fail(err); this.monthLoading.set(false); },
    });
    // Mois précédent : seulement pour repérer les devises sans taux ; un échec n'empêche rien.
    this.fxSvc.listRatesForMonth(py, pm).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: rates => { if (asked === this.month()) this.prevMonthRates.set(rates); },
      error: () => { if (asked === this.month()) this.prevMonthRates.set([]); },
    });
  }

  /** Confirme les taux `ids` (tout le mois, une sélection ou une ligne). */
  confirmIds(ids: number[]): void {
    if (ids.length === 0 || this.confirming()) return;
    this.confirming.set(true);
    this.clearMessages();
    this.fxSvc.confirm(ids).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.confirming.set(false);
        this.selectedIds.set([]);
        this.toast.success(this.translate.instant('REPORTING.PL_CATALOGUE.FX.CONFIRM_SUCCESS', { n: ids.length }));
        this.loadMonth();
        this.changed.emit();
      },
      error: err => { this.fail(err); this.confirming.set(false); },
    });
  }

  /** Ajout d'un taux pour le mois affiché ; `currency` pré-remplit la devise (ligne « Sans taux »). */
  openAdd(currency?: string): void {
    this.editMode.set('create');
    this.editConfirmed.set(false);
    this.editCurrency.set(currency ?? ''); this.editAvg.set(''); this.editEnd.set(''); this.editComment.set('');
    this.openRateModal(this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.MODAL_ADD', { month: this.monthText() }));
  }

  openEdit(row: TableRow): void {
    this.editMode.set('edit');
    this.editCurrency.set(String(row['currency']));
    this.editAvg.set(row['rawAvg'] == null ? '' : String(row['rawAvg']));
    this.editEnd.set(row['rawEnd'] == null || row['rawEnd'] === row['rawAvg'] ? '' : String(row['rawEnd']));
    this.editComment.set('');
    this.editConfirmed.set(row['status'] === 'CONFIRMED');
    this.openRateModal(this.translate.instant(
      this.editConfirmed() ? 'REPORTING.PL_CATALOGUE.FX_IMPORT.MODAL_CORRECT' : 'REPORTING.PL_CATALOGUE.FX_IMPORT.MODAL_EDIT',
      { currency: this.editCurrency(), month: this.monthText() }));
  }

  private openRateModal(title: string): void {
    this.modalError.set(null);
    this.modalRef = this.modal.open({
      title,
      subtitle: this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.MODAL_SUBTITLE'),
      body: this.rateFormTpl(),
      size: 'md',
      minWidth: '360px',
      closeOnBackdrop: false,
      buttons: [
        { label: this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.SAVE'), variant: 'primary', icon: 'save', action: () => this.save() },
      ],
    });
  }

  /** Contrôles du formulaire de la fenêtre ; le serveur revalide de toute façon. */
  private validationError(): string | null {
    const t = (k: string) => this.translate.instant(k);
    if (!CODE_PATTERN.test(this.editCurrency()) || this.editCurrency() === 'EUR') return t('REPORTING.PL_CATALOGUE.FX_IMPORT.CURRENCY_INVALID');
    if (!(Number(this.editAvg()) > 0)) return t('REPORTING.PL_CATALOGUE.FX_IMPORT.RATE_INVALID');
    if (this.editEnd() !== '' && !(Number(this.editEnd()) > 0)) return t('REPORTING.PL_CATALOGUE.FX_IMPORT.END_INVALID');
    return null;
  }

  save(): void {
    if (this.saving() || !this.monthValid()) return;
    const invalid = this.validationError();
    if (invalid) { this.modalError.set(invalid); return; }
    const [y, m] = this.month().split('-').map(Number);
    this.saving.set(true);
    this.modalError.set(null);
    this.clearMessages();
    this.fxSvc.saveManual({
      currencyPair: `${this.editCurrency()}/EUR`, rateYear: y, rateMonth: m,
      rateMonthAvg: Number(this.editAvg()),
      rateMonthEnd: this.editEnd() === '' ? null : Number(this.editEnd()),
      comment: this.editComment() || null,
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: saved => {
        this.saving.set(false);
        this.modalRef?.close();
        this.modalRef = null;
        this.toast.success(this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.SAVE_SUCCESS', {
          pair: saved.currencyPair, month: this.monthText() }));
        this.loadMonth();
        this.changed.emit();
      },
      error: err => {
        // L'erreur reste dans la fenêtre (ex. taux confirmé entre-temps) : la saisie n'est pas perdue.
        const body = (err as { error?: { detail?: string } } | undefined)?.error;
        this.modalError.set(body?.detail ?? this.translate.instant('REPORTING.PL_CATALOGUE.LOAD_ERROR'));
        this.saving.set(false);
      },
    });
  }

  /** Retour à l'étape 1 (autre fichier, ou annulation de l'aperçu). */
  resetImport(): void {
    this.preview.set(null);
    this.vizSeen.set(false);
    this.vizCurrency.set(null); this.vizBase.set('EUR');
    this.setApplyMonths([]);
    this.lastApplied.set(null);
    this.pickedName.set(null);
  }

  openPicker(input: HTMLInputElement): void {
    if (!this.previewing()) input.click();
  }
  onDragOver(e: DragEvent): void {
    e.preventDefault();
    if (!this.previewing()) this.dragging.set(true);
  }
  onDrop(e: DragEvent): void {
    e.preventDefault();
    this.dragging.set(false);
    const file = e.dataTransfer?.files?.[0];
    if (file && !this.previewing()) this.readFile(file);
  }
  onPick(e: Event): void {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';   // le même fichier pourra être rechoisi
    if (file) this.readFile(file);
  }

  /** Fichier déposé ou choisi : lecture et aperçu (le serveur ne garde rien avant « Appliquer »). */
  private readFile(file: File): void {
    if (!/\.xlsx?$/i.test(file.name)) {
      this.toast.error(this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.BAD_TYPE'));
      return;
    }
    if (file.size > this.maxSizeMb * 1024 * 1024) {
      this.toast.error(this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.TOO_BIG', { n: this.maxSizeMb }));
      return;
    }
    this.pickedName.set(file.name);
    this.lastApplied.set(null);
    this.previewing.set(true);
    this.replaceConfirmed.set(false);
    this.preview.set(null);
    this.vizSeen.set(false);
    this.vizCurrency.set(null); this.vizBase.set('EUR');
    this.clearMessages();
    this.fxSvc.previewImport(file).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: p => { this.preview.set(p); this.setApplyMonths(p.months ?? []); this.previewing.set(false); },
      error: err => { this.fail(err); this.previewing.set(false); this.pickedName.set(null); },
    });
  }

  /** Mois du fichier avec au moins un taux nouveau, mis à jour ou confirmé différent (tous mois confondus). */
  readonly changedMonths = computed(() => {
    const by = new Map<string, { month: string; created: number; updated: number; confirmed: number; total: number }>();
    for (const r of this.preview()?.rows ?? []) {
      if (r.action !== 'CREATE' && r.action !== 'UPDATE' && r.action !== 'CONFIRMED_DIFFERS') continue;
      const month = `${r.rateYear}-${this.pad(r.rateMonth)}`;
      const c = by.get(month) ?? { month, created: 0, updated: 0, confirmed: 0, total: 0 };
      if (r.action === 'CREATE') c.created++; else if (r.action === 'UPDATE') c.updated++; else c.confirmed++;
      c.total++;
      by.set(month, c);
    }
    return [...by.values()].sort((a, b) => a.month.localeCompare(b.month));
  });

  changedTitle(c: { created: number; updated: number; confirmed: number }): string {
    return this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.CHANGED_TIP', c);
  }

  /** Période du premier au dernier mois qui a des changements. */
  selectChangedMonths(): void {
    const ms = this.changedMonths().map(c => c.month);
    if (!ms.length) return;
    const all = this.preview()?.months ?? [];
    this.setApplyMonths(all.filter(m => m >= ms[0] && m <= ms[ms.length - 1]));
  }

  /** Aucun taux à enregistrer dans la période : l'import se termine quand même (étape « Appliqué »). */
  finishWithoutChanges(): void {
    const rows = this.selectedRows();
    const res: FxImportResultDto = {
      created: 0, updated: 0, replacedConfirmed: 0,
      unchanged: rows.filter(r => r.action === 'UNCHANGED').length,
      skippedConfirmed: rows.filter(r => r.action === 'CONFIRMED_DIFFERS').length,
    };
    this.preview.set(null);
    this.vizSeen.set(false);
    this.vizCurrency.set(null); this.vizBase.set('EUR');
    this.setApplyMonths([]);
    this.pickedName.set(null);
    this.lastApplied.set(res);
    this.toast.success(this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.NOTHING_TO_APPLY'));
  }

  apply(): void {
    const p = this.preview();
    const rows = this.rowsToApply();
    if (!p || rows.length === 0) return;
    this.applying.set(true);
    this.clearMessages();
    this.fxSvc.applyImport({
      rows: rows.map(r => ({ currencyPair: r.currencyPair, rateYear: r.rateYear, rateMonth: r.rateMonth, rate: r.rate })),
      replaceConfirmed: this.replaceConfirmed(),
      fileName: p.fileName,
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        this.applying.set(false);
        this.preview.set(null);
        this.vizSeen.set(false);
        this.vizCurrency.set(null); this.vizBase.set('EUR');
        this.setApplyMonths([]);
        this.pickedName.set(null);
        this.lastApplied.set(res);
        this.toast.success(this.translate.instant('REPORTING.PL_CATALOGUE.FX_IMPORT.APPLY_SUCCESS', res));
        if (this.section() === 'month') this.loadMonth();
        this.changed.emit();
      },
      error: err => { this.fail(err); this.applying.set(false); },
    });
  }

  /** Les messages sont des toasts (comme les autres pages d'Administration) : rien à effacer. */
  private clearMessages(): void { /* toasts */ }

  private fail(err: unknown): void {
    const body = (err as { error?: { detail?: string } } | undefined)?.error;
    this.toast.error(body?.detail ?? this.translate.instant('REPORTING.PL_CATALOGUE.LOAD_ERROR'));
  }
}
