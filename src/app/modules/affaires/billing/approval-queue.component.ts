import { Component, DestroyRef, OnInit, inject, signal, computed, effect, untracked, viewChild, ViewChild, TemplateRef, WritableSignal } from '@angular/core';
import { CountryPickerService } from '../../../core/country-picker.service';
import { RouterLink, Router, ActivatedRoute } from '@angular/router';
import { NgTemplateOutlet } from '@angular/common';
import { FinancePaths } from '../../../core/finance-paths';
import { TranslatePipe, TranslateService }    from '@ngx-translate/core';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { MonthlyCurrencyRateService } from '../../../core/monthly-currency-rate.service';
import { forkJoin, Observable, Subscription, switchMap } from 'rxjs';
import { Store } from '@ngrx/store';
import {
  selectSelectedCountryId,
  DataTableComponent, DafCellDirective, TableColumn, TableConfig, TableAction, TableRow,
  PageComponent, PageHeaderComponent, MetricCardComponent, MetricCardOptions,
  TabsComponent, TabItem, PaginationComponent, BreadcrumbItem,
  StatusBadgeComponent, BadgeVariant,
  FormFieldComponent, CheckboxComponent,
  SearchToolbarComponent, SearchToolbarFilterConfig, FilterField, FilterResult,
  ModalService, ModalRef,
  BulkActionBarComponent, BulkAction,
  ButtonComponent,
} from '@khalilrebhiitec/daf360';
import {
  BillingService,
  PendingJalonDto, PendingBillingLineDto, PendingLivrableBatchDto,
  PendingCreditNoteDto, AuditLogEntryDto, SkippedLineDto,
} from './billing.service';
// Not a BillingLine like the three sources above — a credit note already IS an Invoice
// (submitted directly at creation), so validating/returning one goes through the
// ordinary invoicing lifecycle endpoints instead of BillingService.
import { InvoiceService } from '../../invoicing/invoice.service';
import { CREDIT_NOTE_REASONS } from '../../invoicing/invoice.model';
import { TableSort, newestFirst, searchTableRows, sortTableRows, tableTools, toTableSort } from '../../../shared/table-tools';
import { RowSelection } from './row-selection';
import { BodyPortalDirective } from '../../../shared/body-portal.directive';
import { ApprovalQueueStateService } from './approval-queue-state.service';
import { AffaireService } from '../affaire.service';
import { ToastService } from '../../../core/toast.service';
import { ClientService } from '../../clients/client.service';
import { ClientDropdownItemDto } from '../../clients/client.model';
import { ExportService } from '../../../core/export.service';
import { HeaderPaysService } from '../../../core/header-pays.service';
type ActiveTab = 'df' | 'history';
// Four tabs grouped by billing mode (FORFAIT/REGIE/LIVRABLE/TS) instead of by entity
// type — each tab stacks the sections relevant to its mode (see the .html), e.g.
// 'forfaitaire' shows both FORFAIT billing lines (AV taux included — see loadDF()) and
// FORFAIT credit notes. 'ts' is a plain billing-line lane too (since this TS WIP rework —
// a TS declaration no longer batches, see TsProgressBillingService) and likewise has no
// credit-note section — TS never produces one.
type DfSubTab  = 'forfaitaire' | 'regie' | 'livrable' | 'ts';

const LINE_STATUT_VARIANT: Record<string, BadgeVariant> = {
  EN_ATTENTE_DF: 'warning',
  VALIDE_DF:     'info',
  FACTURE:       'success',
  RETOURNE:      'secondary',
  ANNULE:        'danger',
};

/** Filtres d'une section « lignes de facturation » (FORFAIT ou RÉGIE) — un signal par champ. */
class LineFilterState {
  /** Statuts de la ligne, [] = tous. */
  readonly statut    = signal<string[]>([]);
  /** Affaires de la ligne (ids en texte), [] = toutes. */
  readonly affaire   = signal<string[]>([]);
  /** Période de la ligne ('MM/YYYY'), '' = toutes. */
  readonly periode   = signal('');
  /** Montant HT minimum, saisi en texte ('1 500,50' accepté, '' = pas de borne). */
  readonly amountMin = signal('');
  /** Montant HT maximum, saisi en texte ('' = pas de borne). */
  readonly amountMax = signal('');

  /** Relit chaque champ du panneau (multiselect → string[], select → scalaire, text → chaîne). */
  apply(result: FilterResult): void {
    this.statut.set(many(result['statut']));
    this.affaire.set(many(result['affaire']));
    this.periode.set(selectValue(result, 'periode'));
    this.amountMin.set(textValue(result, 'amountMin'));
    this.amountMax.set(textValue(result, 'amountMax'));
  }
}

/** `select` : scalaire émis à l'apply (string[] en interne) — normalise les deux formes. */
function selectValue(result: FilterResult, key: string): string {
  const v = result[key];
  if (Array.isArray(v)) return typeof v[0] === 'string' ? v[0] : '';
  return typeof v === 'string' ? v : '';
}

/** Valeurs d'un multiselect (`string[]`) ; tolère un scalaire (ancien select / état sauvegardé). */
function many(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string' && x !== '');
  return typeof v === 'string' && v ? [v] : [];
}

function textValue(result: FilterResult, key: string): string {
  const v = result[key];
  return typeof v === 'string' ? v : '';
}

/** Jour calendaire local → 'yyyy-MM-dd' — jamais toISOString() (UTC, décale d'un jour). */
function toIsoDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Jour ('yyyy-MM-dd' ou date-heure ISO) dans la plage `daterange` (1 date = un seul jour).
 *  Sans plage : tout passe ; plage mais pas de date : exclu. */
function inDayRange(value: string | null | undefined, range: Date[] | null): boolean {
  if (!range || !range.length) return true;
  if (!value) return false;
  const day  = value.length <= 10 ? value : toIsoDay(new Date(value));
  const from = toIsoDay(range[0]);
  const to   = toIsoDay(range[range.length - 1]);
  return day >= from && day <= to;
}

/** Borne de montant saisie en texte ('1 500,50' accepté) → nombre, ou null si vide/invalide. */
function parseAmount(raw: string): number | null {
  // `\s` couvre aussi les espaces insécables qu'insère le formatage fr-FR.
  const s = raw.replace(/\s/g, '').replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Montant dans [min, max] ; borne nulle ignorée, montant absent exclu dès qu'une borne est posée. */
function inAmountRange(amount: number | null | undefined, min: number | null, max: number | null): boolean {
  if (min == null && max == null) return true;
  if (amount == null) return false;
  return (min == null || amount >= min) && (max == null || amount <= max);
}

/** 'MM/YYYY' → 'YYYY-MM', pour trier les périodes chronologiquement. */
function periodeKey(p: string): string {
  const [m, y] = p.split('/');
  return `${y ?? ''}-${m ?? ''}`;
}

/** Affaires distinctes des lignes chargées (valeur = id), triées par référence. */
function affaireOptions(rows: { affaireId: number | null; affaireRef: string | null; affaireIntitule: string | null }[]) {
  const seen = new Map<number, string>();
  for (const r of rows) {
    if (r.affaireId != null && !seen.has(r.affaireId)) {
      const label = [r.affaireRef, r.affaireIntitule].filter(Boolean).join(' — ');
      seen.set(r.affaireId, label || `#${r.affaireId}`);
    }
  }
  return [...seen].map(([id, label]) => ({ value: String(id), label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

import { PageGuideComponent } from '../../../shared/guide/page-guide.component';
import type { GuideStep } from '../../../shared/guide/page-guide.types';
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';
import { RowActionsMenuComponent, rowMenuColumn } from '../../../shared/row-actions-menu.component';

/**
 * Guide de la file. `tab` = `'history'`, ou `'df:<mode>'` pour l'onglet « En attente de
 * validation » ouvert sur ce sous-onglet de mode (voir `onGuideTab`).
 */
const GUIDE_STEPS: GuideStep[] = [
  { icon: 'fact_check', titleKey: 'GUIDE.APPROVAL_QUEUE.INTRO_TITLE', textKey: 'GUIDE.APPROVAL_QUEUE.INTRO_TEXT' },
  { icon: 'monitoring', titleKey: 'GUIDE.APPROVAL_QUEUE.KPIS_TITLE', textKey: 'GUIDE.APPROVAL_QUEUE.KPIS_TEXT', target: 'approval-kpis' },
  { icon: 'category', titleKey: 'GUIDE.APPROVAL_QUEUE.SUBTABS_TITLE', textKey: 'GUIDE.APPROVAL_QUEUE.SUBTABS_TEXT', target: 'approval-subtabs', tab: 'df:forfaitaire' },
  { icon: 'percent', titleKey: 'GUIDE.APPROVAL_QUEUE.FORFAIT_TITLE', textKey: 'GUIDE.APPROVAL_QUEUE.FORFAIT_TEXT', target: 'approval-panel', tab: 'df:forfaitaire' },
  { icon: 'schedule', titleKey: 'GUIDE.APPROVAL_QUEUE.REGIE_TITLE', textKey: 'GUIDE.APPROVAL_QUEUE.REGIE_TEXT', target: 'approval-panel', tab: 'df:regie' },
  { icon: 'inventory_2', titleKey: 'GUIDE.APPROVAL_QUEUE.LIVRABLE_TITLE', textKey: 'GUIDE.APPROVAL_QUEUE.LIVRABLE_TEXT', target: 'approval-panel', tab: 'df:livrable' },
  { icon: 'add_task', titleKey: 'GUIDE.APPROVAL_QUEUE.TS_TITLE', textKey: 'GUIDE.APPROVAL_QUEUE.TS_TEXT', target: 'approval-panel', tab: 'df:ts' },
  { icon: 'done_all', titleKey: 'GUIDE.APPROVAL_QUEUE.ACTIONS_TITLE', textKey: 'GUIDE.APPROVAL_QUEUE.ACTIONS_TEXT', target: 'approval-panel', tab: 'df:forfaitaire' },
  { icon: 'undo', titleKey: 'GUIDE.APPROVAL_QUEUE.CREDIT_TITLE', textKey: 'GUIDE.APPROVAL_QUEUE.CREDIT_TEXT', target: 'approval-panel', tab: 'df:forfaitaire' },
  { icon: 'help', titleKey: 'GUIDE.APPROVAL_QUEUE.END_TITLE', textKey: 'GUIDE.APPROVAL_QUEUE.END_TEXT' },
];

/** Guide de la page « Activités » (même composant, route `billing/activities`). */
const ACTIVITIES_GUIDE_STEPS: GuideStep[] = [
  { icon: 'history', titleKey: 'GUIDE.BILLING_ACTIVITIES.INTRO_TITLE', textKey: 'GUIDE.BILLING_ACTIVITIES.INTRO_TEXT' },
  { icon: 'monitoring', titleKey: 'GUIDE.BILLING_ACTIVITIES.KPIS_TITLE', textKey: 'GUIDE.BILLING_ACTIVITIES.KPIS_TEXT', target: 'activities-kpis' },
  { icon: 'manage_search', titleKey: 'GUIDE.APPROVAL_QUEUE.HISTORY_TITLE', textKey: 'GUIDE.APPROVAL_QUEUE.HISTORY_TEXT', target: 'approval-panel' },
  { icon: 'help', titleKey: 'GUIDE.APPROVAL_QUEUE.END_TITLE', textKey: 'GUIDE.APPROVAL_QUEUE.END_TEXT' },
];

@Component({
  selector: 'app-approval-queue',
  standalone: true,
  imports: [ExcelExportButtonComponent, 
    RouterLink, TranslatePipe, DataTableComponent, DafCellDirective,
    PageComponent, PageHeaderComponent, MetricCardComponent,
    TabsComponent, StatusBadgeComponent, FormFieldComponent, PaginationComponent,
    SearchToolbarComponent, CheckboxComponent, BulkActionBarComponent, BodyPortalDirective,
    ButtonComponent, PageGuideComponent, NgTemplateOutlet, RowActionsMenuComponent,
  ],
  // Conversion du P&L : chaque montant dans la devise d'affichage au taux moyen du mois de sa date
  // de facturation (avoir : de sa soumission), voir MonthlyCurrencyRateService.
  providers: [DisplayCurrencyPipe, { provide: CurrencyRateService, useClass: MonthlyCurrencyRateService }],
  templateUrl: './approval-queue.component.html',
  styleUrl: './approval-queue.component.scss',
})
export class ApprovalQueueComponent implements OnInit {
  /** Sélecteur de pays : seulement les pays qui ont des éléments en attente de validation (liste complète rendue en quittant la page). */
  private readonly usedPaysRestriction = (() => {
    const picker = inject(CountryPickerService);
    picker.restrictWhileAlive(this, picker.usedPays('billing-approval'), inject(DestroyRef));
  })();

  private readonly svc        = inject(BillingService);
  private readonly invoiceSvc = inject(InvoiceService);
  private readonly translate  = inject(TranslateService);
  private readonly currency   = inject(DisplayCurrencyPipe);
  private readonly router     = inject(Router);
  protected readonly paths    = inject(FinancePaths);
  private readonly route      = inject(ActivatedRoute);
  private readonly modal      = inject(ModalService);
  private readonly affSvc     = inject(AffaireService);
  private readonly toast      = inject(ToastService);
  private readonly clientSvc  = inject(ClientService);

  @ViewChild('dfRetourTpl') private dfRetourTpl!: TemplateRef<unknown>;

  /**
   * Le même écran sert deux entrées du menu « Facturation » :
   * - `billing/approval` (« Validation ») : la file DF seule ;
   * - `billing/activities` (« Activités », `data.mode = 'activities'`) : l'ancien onglet
   *   Historique, devenu une page à part.
   */
  readonly activitiesMode = this.route.snapshot.data['mode'] === 'activities';

  // Mirrors first-load skeleton pattern used elsewhere (see CostApprovalQueueComponent) —
  // only the very first fetch shows the daf-page skeleton, tab switches never do.
  firstLoad     = signal(true);
  activeTab     = signal<ActiveTab>('df');
  activeDfSubTab = signal<DfSubTab>('forfaitaire');
  dfLoading     = signal(false);
  histLoading   = signal(false);

  // ── Per-section search + filter state — every stacked table (lines × mode, livrable
  // batches, credit notes × mode) owns its own text/filter, kept independent of the
  // others (switching tabs, or scrolling past another section, must not bleed one
  // table's search into another's rows). A single shared daf-search-toolbar instance
  // isn't reused across sections (see the .html): daf-filter seeds its internal state
  // from `initialValues` only once per component instance, so swapping `filterFields`
  // under a live instance wouldn't reset stale field keys from the previous section. ──
  lineForfaitSearch     = signal('');
  readonly lineForfaitFilter = new LineFilterState();
  lineRegieSearch       = signal('');
  readonly lineRegieFilter   = new LineFilterState();
  tsSearch              = signal('');
  readonly tsFilter          = new LineFilterState();
  livrableBatchSearch   = signal('');
  /** Jour ou plage [début, fin] de `billingDate` du batch, ou null. */
  livrableBatchDateRange   = signal<Date[] | null>(null);
  /** Affaire du batch (id en texte), '' = toutes. */
  livrableBatchAffaire     = signal<string[]>([]);
  /** Montant cumulé minimum, saisi en texte ('1 500,50' accepté, '' = pas de borne). */
  livrableBatchAmountMin   = signal('');
  /** Montant cumulé maximum, saisi en texte ('' = pas de borne). */
  livrableBatchAmountMax   = signal('');
  /** Ne garder que les batches regroupant plusieurs documents. */
  livrableBatchMultiDocOnly = signal(false);
  creditNoteForfaitSearch  = signal('');
  creditNoteForfaitFilter  = signal<FilterResult>({});
  creditNoteRegieSearch    = signal('');
  creditNoteRegieFilter    = signal<FilterResult>({});
  creditNoteLivrableSearch = signal('');
  creditNoteLivrableFilter = signal<FilterResult>({});
  historySearch            = signal('');
  historyFilter            = signal<FilterResult>({});

  pendingJalons = signal<PendingJalonDto[]>([]);
  pendingLines  = signal<PendingBillingLineDto[]>([]);
  pendingLivrableBatches = signal<PendingLivrableBatchDto[]>([]);
  pendingCreditNotes     = signal<PendingCreditNoteDto[]>([]);
  auditLog      = signal<AuditLogEntryDto[]>([]);

  // ── Bulk-validate multi-select — Forfaitaire/Régie/TS now share ONE RowSelection, so a
  // user can check rows across those 3 sub-tabs (e.g. two FORFAIT lines + one TS line) and
  // validate them together as a single combined invoice via doValidateSelection(), unchanged
  // below -- it already resolves affaires from the full pendingLines() signal and sends a
  // flat id list with no mode restriction. Livrable keeps its own separate RowSelection and
  // batch mechanism (doValidateLivrableSelection()), out of scope here. Credit-note tables
  // get none: a credit note is already a submitted Invoice (see the import comment above)
  // and keeps its own single-action approve+emit flow untouched. ──
  /** Shared across the Forfaitaire/Régie/TS sub-tabs (NOT Livrable, which keeps its own
   * separate batch mechanism below). Selection deliberately survives switching between
   * these 3 sub-tabs (see onDfSubTabChange(), unchanged) so a user can pick some rows,
   * switch tabs, pick more, and validate the combined total from wherever they currently
   * are. */
  readonly dfLineSelection   = new RowSelection(false);
  readonly livrableSelection = new RowSelection();  // unchanged -- own separate batch mechanism, out of scope

  /** Set whenever the current selection spans 2+ affaires -- lets the template show a
   * client-confirmation picker (pre-offering any client(s) those affaires already share,
   * plus a full search over every client) before calling validateDFBatch(). Shown even
   * when every affaire already agrees on one client, since the real invoicing client can
   * still differ from it. null the rest of the time, including the single-affaire fast
   * path, which never shows a picker at all. */
  readonly clientPickerOptions = signal<{ clientId: number; clientName: string }[] | null>(null);
  private pendingValidateIds: number[] | null = null;
  private pendingValidateSelection: RowSelection | null = null;
  /** The in-flight affaire-lookup forkJoin started by doValidateSelection(), if any --
   * cancelled whenever a newer one starts (or the picker is dismissed) so a slow, stale
   * lookup can never resolve after the fact and resurrect a picker for an abandoned
   * selection. */
  private clientLookupSub: Subscription | null = null;

  /** Full client database, fetched once per picker opening (not per keystroke) so the
   * picker can offer ANY client -- not just the ones the selected affaires happen to
   * already be tagged with (e.g. ARX Tunisia affaires actually billed to ARX France). */
  private readonly allClientsForPicker = signal<ClientDropdownItemDto[]>([]);
  readonly clientSearchValue = signal('');
  readonly clientSearchResults = computed(() => {
    const q = this.clientSearchValue().trim().toLowerCase();
    if (!q) return [];
    return this.allClientsForPicker()
      .filter(c => c.clientName.toLowerCase().includes(q))
      .slice(0, 8);
  });

  /** The one action every bulk bar offers — shared since Forfaitaire/Régie/Livrable all
   * mean the same thing by it ("validate everything currently checked"). */
  readonly bulkValidateActions = computed<BulkAction[]>(() => {
    this.translate.currentLang();
    return [{
      id: 'validate',
      label: this.translate.instant('AFFAIRES.billing.approval.bulk_validate'),
      icon: 'check_circle',
    }];
  });

  dfRetourMotif = signal('');
  dfRetourError = signal<string | null>(null);
  private dfRetourRef?: ModalRef;
  private dfRetourEntityId = 0;
  private dfRetourType: 'line' | 'livrableBatch' | 'creditNote' = 'line';

  // Une carte par mode, mêmes icônes que les onglets.
  readonly kpiForfaitOptions:  MetricCardOptions = { icon: 'percent',     iconBg: 'bg-primary/10',   iconColor: 'text-primary' };
  readonly kpiRegieOptions:    MetricCardOptions = { icon: 'schedule',    iconBg: 'bg-teal/10',      iconColor: 'text-teal' };
  readonly kpiLivrableOptions: MetricCardOptions = { icon: 'inventory_2', iconBg: 'bg-warning/10',   iconColor: 'text-warning' };
  readonly kpiTsOptions:       MetricCardOptions = { icon: 'add_task',    iconBg: 'bg-secondary/10', iconColor: 'text-secondary' };
  readonly kpiDfOptions: MetricCardOptions = { icon: 'task_alt', iconBg: 'bg-tertiary/10', iconColor: 'text-tertiary' };
  readonly kpiHistoryOptions: MetricCardOptions = { icon: 'history', iconBg: 'bg-teal/10', iconColor: 'text-teal' };

  // ── KPI de la page « Activités » ── calculés sur les entrées affichées (recherche et
  // filtres compris), comme les tuiles de la liste des affaires.
  readonly kpiActSubmitOptions:   MetricCardOptions = { icon: 'send',         iconBg: 'bg-tertiary/10', iconColor: 'text-tertiary' };
  readonly kpiActValidateOptions: MetricCardOptions = { icon: 'task_alt',     iconBg: 'bg-success/10',  iconColor: 'text-success' };
  readonly kpiActReturnOptions:   MetricCardOptions = { icon: 'undo',         iconBg: 'bg-danger/10',   iconColor: 'text-danger' };

  readonly activityStats = computed(() => {
    const today = new Date().toDateString();
    let todayCount = 0, submits = 0, validations = 0, returns = 0;
    for (const r of this.filteredHistoryRows()) {
      const a = r.action ?? '';
      if (r._createdAt && new Date(r._createdAt).toDateString() === today) todayCount++;
      if (a.startsWith('SUBMIT')) submits++;
      // CANCEL_VALIDATE_DF commence par CANCEL : il n'est pas compté comme une validation.
      else if (a.startsWith('VALIDATE') || a.startsWith('CLIENT_APPROVE')) validations++;
      else if (a.startsWith('RETURN') || a.startsWith('REJECT')) returns++;
    }
    return { total: this.filteredHistoryRows().length, today: todayCount, submits, validations, returns };
  });

  readonly dfCount = computed(() =>
    this.pendingLines().length + this.pendingLivrableBatches().length
      + this.pendingCreditNotes().length
  );

  // ── "df" sub-strip (daf-tabs, variant="pill") — now grouped by billing mode
  // (FORFAIT/REGIE/LIVRABLE) instead of by entity type: each tab stacks every section
  // that belongs to its mode (see the .html). ──
  readonly dfSubTabItems = computed<TabItem[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [
      { id: 'forfaitaire', label: t('AFFAIRES.billing.approval.tab_forfaitaire') },
      { id: 'regie',       label: t('AFFAIRES.billing.approval.tab_regie') },
      { id: 'livrable',    label: t('AFFAIRES.billing.approval.tab_livrable_batches') },
      { id: 'ts',          label: t('AFFAIRES.billing.approval.tab_ts') },
    ];
  });

  // ── Per-mode source lists — split from the flat pendingLines()/pendingCreditNotes()
  // fetched by loadDF(). Livrable batches are always mode LIVRABLE, so they don't need
  // splitting. ──
  readonly linesForfait        = computed(() => this.pendingLines().filter(l => l.mode === 'FORFAIT'));
  readonly linesRegie          = computed(() => this.pendingLines().filter(l => l.mode === 'REGIE'));
  readonly linesTs             = computed(() => this.pendingLines().filter(l => l.mode === 'TS'));
  readonly creditNotesForfait  = computed(() => this.pendingCreditNotes().filter(c => c.billingMode === 'FORFAIT'));
  readonly creditNotesRegie    = computed(() => this.pendingCreditNotes().filter(c => c.billingMode === 'REGIE'));
  readonly creditNotesLivrable = computed(() => this.pendingCreditNotes().filter(c => c.billingMode === 'LIVRABLE'));

  // Tuiles DF : lignes APRÈS la recherche et les filtres de chaque section (lignes + avoirs),
  // pour suivre ce que les tableaux affichent — sans filtre, mêmes chiffres qu'avant.
  readonly forfaitaireCount = computed(() =>
    this.filteredLineRowsForfait().length + this.filteredCreditNoteRowsForfait().length
  );
  readonly regieCount = computed(() =>
    this.filteredLineRowsRegie().length + this.filteredCreditNoteRowsRegie().length);
  readonly livrableCount = computed(() =>
    this.filteredLivrableBatchRows().length + this.filteredCreditNoteRowsLivrable().length
  );
  // TS has no credit-note section — a TS line is never returned as a credit note.
  readonly tsCount = computed(() => this.filteredLineRowsTs().length);

  // ── daf-data-table: Billing lines (DF) ───────────────────────────────────────
  readonly lineColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    return [
      { key: 'select',    label: '', type: 'custom', sortable: false },
      { key: 'affaire',   label: this.translate.instant('AFFAIRES.billing.approval.col_affaire'),    type: 'custom', sortable: true,
        sortAccessor: row => row['affaireRef'] },
      { key: 'reference', label: this.translate.instant('AFFAIRES.billing.approval.col_reference'),  type: 'custom', sortable: true },
      { key: 'periode',   label: this.translate.instant('AFFAIRES.billing.approval.col_periode'),    type: 'custom', sortable: true,
        sortAccessor: row => row['periode'] ? periodeKey(row['periode']) : null },
      { key: 'montantHt', label: this.translate.instant('AFFAIRES.billing.approval.col_montant_ht'), type: 'custom', align: 'right', sortable: true,
        sortAccessor: row => row['_raw'].montantHt },
      { key: 'mode',      label: this.translate.instant('AFFAIRES.billing.approval.col_mode'),        type: 'custom', sortable: true },
      { key: 'statut',    label: this.translate.instant('AFFAIRES.billing.approval.col_statut'),      type: 'custom', sortable: true },
      rowMenuColumn(),
    ];
  });

  private mapLineRows(lines: PendingBillingLineDto[]) {
    return lines.map(line => ({
      id:              line.id,
      affaireId:       line.affaireId,
      affaireRef:      line.affaireRef,
      affaireIntitule: line.affaireIntitule,
      reference:       line.reference,
      periode:         line.periode,
      montantHt:       this.money(line.montantHt, line.devise, line.dateBilling),
      mode:            line.mode,
      statut:          line.statut,
      _raw:            line,
    }));
  }

  readonly lineRowsForfait = computed(() => this.mapLineRows(this.linesForfait()));
  readonly lineRowsRegie   = computed(() => this.mapLineRows(this.linesRegie()));
  readonly lineRowsTs      = computed(() => this.mapLineRows(this.linesTs()));

  // Options derived from the pending rows themselves rather than hardcoded — `statut`
  // is expected to sit at EN_ATTENTE_DF for everything in this list, so guessing a
  // fixed enum here would drift from reality. No `mode` filter here: each section is
  // already scoped to one mode.
  // Affaire / période options are likewise derived from the section's own rows, so every
  // option matches at least one line.
  private statutFilterFields(lines: PendingBillingLineDto[]): FilterField[] {
    const t = (key: string) => this.translate.instant(key);
    const statuts  = [...new Set(lines.map(l => l.statut).filter(Boolean))];
    // 'MM/YYYY' (DFValidationService.getPendingDFGlobal) — trié chronologiquement.
    const periodes = [...new Set(lines.map(l => l.periode).filter((p): p is string => !!p))]
      .sort((a, b) => periodeKey(a).localeCompare(periodeKey(b)));
    return [{
      name:    'statut',
      label:   t('AFFAIRES.billing.approval.filter_statut'),
      type:    'multiselect',
      options: statuts.map(s => ({ value: s, label: this.lineStatusLabel(s) })),
    }, {
      name:       'affaire',
      label:      t('AFFAIRES.billing.approval.col_affaire'),
      type:       'multiselect',
      searchable: true,
      options:    affaireOptions(lines),
    }, {
      name:    'periode',
      label:   t('AFFAIRES.billing.approval.col_periode'),
      type:    'select',
      options: periodes.map(p => ({ value: p, label: p })),
    }, {
      name:        'amountMin',
      label:       t('AFFAIRES.billing.approval.filter_amount_ht_min'),
      type:        'text',
      placeholder: t('AFFAIRES.billing.approval.filter_amount_ph'),
    }, {
      name:        'amountMax',
      label:       t('AFFAIRES.billing.approval.filter_amount_ht_max'),
      type:        'text',
      placeholder: t('AFFAIRES.billing.approval.filter_amount_ph'),
    }];
  }

  readonly lineFilterFieldsForfait = computed<FilterField[]>(() => {
    this.translate.currentLang();
    return this.statutFilterFields(this.linesForfait());
  });
  readonly lineFilterFieldsRegie = computed<FilterField[]>(() => {
    this.translate.currentLang();
    return this.statutFilterFields(this.linesRegie());
  });
  readonly lineFilterFieldsTs = computed<FilterField[]>(() => {
    this.translate.currentLang();
    return this.statutFilterFields(this.linesTs());
  });

  // Panel-internal shape: select → string[], text → string (see daf-filter).
  private lineFilterConfigFor(filter: LineFilterState): SearchToolbarFilterConfig {
    const t = (key: string) => this.translate.instant(key);
    return {
      title:         t('AFFAIRES.billing.approval.filter_title'),
      applyLabel:    t('AFFAIRES.billing.approval.filter_apply'),
      cancelLabel:   t('AFFAIRES.billing.approval.filter_cancel'),
      resetLabel:    t('AFFAIRES.billing.approval.filter_reset'),
      align:         'right',
      initialValues: {
        statut:    filter.statut(),
        affaire:   filter.affaire(),
        periode:   filter.periode() ? [filter.periode()] : [],
        amountMin: filter.amountMin(),
        amountMax: filter.amountMax(),
      },
    };
  }

  readonly lineFilterConfigForfait = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    return this.lineFilterConfigFor(this.lineForfaitFilter);
  });
  readonly lineFilterConfigRegie = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    return this.lineFilterConfigFor(this.lineRegieFilter);
  });
  readonly lineFilterConfigTs = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    return this.lineFilterConfigFor(this.tsFilter);
  });

  onLineForfaitSearch(value: string): void {
    this.lineForfaitSearch.set(value);
    this.lineForfaitPage.set(0);
  }

  onLineForfaitFilterApply(result: FilterResult): void {
    this.lineForfaitFilter.apply(result);
    this.lineForfaitPage.set(0);
  }

  onLineRegieSearch(value: string): void {
    this.lineRegieSearch.set(value);
    this.lineRegiePage.set(0);
  }

  onLineRegieFilterApply(result: FilterResult): void {
    this.lineRegieFilter.apply(result);
    this.lineRegiePage.set(0);
  }

  onTsSearch(value: string): void {
    this.tsSearch.set(value);
    this.tsPage.set(0);
  }

  onTsFilterApply(result: FilterResult): void {
    this.tsFilter.apply(result);
    this.tsPage.set(0);
  }

  private filterLineRows(
    rows: ReturnType<typeof this.mapLineRows>,
    search: string,
    filter: LineFilterState,
  ) {
    const q       = search.trim().toLowerCase();
    const statut  = filter.statut();
    const affaire = filter.affaire();
    const periode = filter.periode();
    const min     = parseAmount(filter.amountMin());
    const max     = parseAmount(filter.amountMax());
    return rows.filter(r => {
      if (q && !`${r.affaireRef} ${r.affaireIntitule} ${r.reference}`.toLowerCase().includes(q)) return false;
      if (statut.length && !statut.includes(r._raw.statut)) return false;
      if (affaire.length && !affaire.includes(String(r._raw.affaireId))) return false;
      if (periode && r._raw.periode !== periode) return false;
      if (!inAmountRange(r._raw.montantHt, min, max)) return false;
      return true;
    });
  }

  readonly filteredLineRowsForfait = computed(() =>
    this.filterLineRows(this.lineRowsForfait(), this.lineForfaitSearch(), this.lineForfaitFilter));
  readonly filteredLineRowsRegie = computed(() =>
    this.filterLineRows(this.lineRowsRegie(), this.lineRegieSearch(), this.lineRegieFilter));
  readonly filteredLineRowsTs = computed(() =>
    this.filterLineRows(this.lineRowsTs(), this.tsSearch(), this.tsFilter));

  private pageRows<T>(rows: T[], page: number, size: number): T[] {
    const p = Math.min(page, Math.max(0, Math.ceil(rows.length / size) - 1));
    return rows.slice(p * size, p * size + size);
  }

  /**
   * Tri d'en-tête, un par sorte de tableau. Les listes sont paginées côté client : le tri
   * porte sur tout le jeu filtré AVANT la découpe en pages (`sortTableRows`), et les
   * configs passent `manualSort` pour que la lib ne retrie pas la seule page affichée.
   * Forfait et régie partagent le tri des lignes (et des avoirs) : un seul de ces
   * onglets est visible à la fois, et le tableau recréé reprend la flèche (`defaultSort`).
   */
  readonly lineSort          = signal<TableSort | null>(null);
  readonly livrableBatchSort = signal<TableSort | null>(null);
  readonly creditNoteSort    = signal<TableSort | null>(null);

  onLineSort(event: Parameters<typeof toTableSort>[0]): void {
    this.lineSort.set(toTableSort(event));
    this.lineForfaitPage.set(0);
    this.lineRegiePage.set(0);
    this.tsPage.set(0);
  }

  onLivrableBatchSort(event: Parameters<typeof toTableSort>[0]): void {
    this.livrableBatchSort.set(toTableSort(event));
    this.livrableBatchPage.set(0);
  }

  onCreditNoteSort(event: Parameters<typeof toTableSort>[0]): void {
    this.creditNoteSort.set(toTableSort(event));
    this.creditNoteForfaitPage.set(0);
    this.creditNoteRegiePage.set(0);
    this.creditNoteLivrablePage.set(0);
  }

  lineForfaitPage     = signal(0);
  lineForfaitPageSize = signal(10);
  readonly lineForfaitTotalPages = computed(() => Math.ceil(this.filteredLineRowsForfait().length / this.lineForfaitPageSize()));
  readonly pagedLineRowsForfait = computed(() =>
    this.pageRows(sortTableRows(this.filteredLineRowsForfait(), this.lineColumns(), this.lineSort()),
      this.lineForfaitPage(), this.lineForfaitPageSize()));

  lineRegiePage     = signal(0);
  lineRegiePageSize = signal(10);
  readonly lineRegieTotalPages = computed(() => Math.ceil(this.filteredLineRowsRegie().length / this.lineRegiePageSize()));
  readonly pagedLineRowsRegie = computed(() =>
    this.pageRows(sortTableRows(this.filteredLineRowsRegie(), this.lineColumns(), this.lineSort()),
      this.lineRegiePage(), this.lineRegiePageSize()));

  tsPage     = signal(0);
  tsPageSize = signal(10);
  readonly tsTotalPages = computed(() => Math.ceil(this.filteredLineRowsTs().length / this.tsPageSize()));
  readonly pagedLineRowsTs = computed(() =>
    this.pageRows(sortTableRows(this.filteredLineRowsTs(), this.lineColumns(), this.lineSort()),
      this.tsPage(), this.tsPageSize()));

  // ── daf-data-table: Livrable batches (DF) ────────────────────────────────────
  readonly livrableBatchColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    return [
      { key: 'select',      label: '', type: 'custom', sortable: false },
      { key: 'affaire',     label: this.translate.instant('AFFAIRES.billing.approval.col_affaire'), type: 'custom', sortable: true,
        sortAccessor: row => row['affaireRef'] },
      { key: 'documents',   label: this.translate.instant('AFFAIRES.billing.approval.col_documents'), type: 'custom', align: 'right', sortable: true },
      { key: 'montant',     label: this.translate.instant('AFFAIRES.billing.approval.col_montant'), type: 'custom', align: 'right', sortable: true,
        sortAccessor: row => row['_raw'].combinedMontant },
      { key: 'billingDate', label: this.translate.instant('AFFAIRES.billing.approval.col_date'), type: 'custom', sortable: true,
        sortAccessor: row => row['_raw'].billingDate },
      rowMenuColumn(),
    ];
  });

  readonly livrableBatchRows = computed(() =>
    this.pendingLivrableBatches().map(b => ({
      id:              b.batchId,
      affaireId:       b.affaireId,
      affaireRef:      b.affaireRef,
      affaireIntitule: b.affaireIntitule,
      documents:       b.documentCount,
      montant:         this.money(b.combinedMontant, b.devise, b.billingDate),
      billingDate:     this.fmtDate(b.billingDate),
      _raw:            b,
    }))
  );

  readonly livrableBatchFilterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [{
      name:  'billingDate',
      label: t('AFFAIRES.billing.approval.filter_billing_date'),
      type:  'daterange',
    }, {
      name:       'affaire',
      label:      t('AFFAIRES.billing.approval.col_affaire'),
      type:       'multiselect',
      searchable: true,
      options:    affaireOptions(this.pendingLivrableBatches()),
    }, {
      name:        'amountMin',
      label:       t('AFFAIRES.billing.approval.filter_amount_min'),
      type:        'text',
      placeholder: t('AFFAIRES.billing.approval.filter_amount_ph'),
    }, {
      name:        'amountMax',
      label:       t('AFFAIRES.billing.approval.filter_amount_max'),
      type:        'text',
      placeholder: t('AFFAIRES.billing.approval.filter_amount_ph'),
    }, {
      name:  'multiDocOnly',
      label: t('AFFAIRES.billing.approval.filter_multi_doc_only'),
      type:  'checkbox',
    }];
  });

  readonly livrableBatchFilterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return {
      title:         t('AFFAIRES.billing.approval.filter_title'),
      applyLabel:    t('AFFAIRES.billing.approval.filter_apply'),
      cancelLabel:   t('AFFAIRES.billing.approval.filter_cancel'),
      resetLabel:    t('AFFAIRES.billing.approval.filter_reset'),
      align:         'right',
      initialValues: {
        billingDate:  this.livrableBatchDateRange(),
        affaire:      this.livrableBatchAffaire(),
        amountMin:    this.livrableBatchAmountMin(),
        amountMax:    this.livrableBatchAmountMax(),
        multiDocOnly: this.livrableBatchMultiDocOnly(),
      },
    };
  });

  onLivrableBatchSearch(value: string): void {
    this.livrableBatchSearch.set(value);
    this.livrableBatchPage.set(0);
  }

  onLivrableBatchFilterApply(result: FilterResult): void {
    const range = result['billingDate'];
    this.livrableBatchDateRange.set(Array.isArray(range) && range.length ? range as Date[] : null);
    this.livrableBatchAffaire.set(many(result['affaire']));
    this.livrableBatchAmountMin.set(textValue(result, 'amountMin'));
    this.livrableBatchAmountMax.set(textValue(result, 'amountMax'));
    this.livrableBatchMultiDocOnly.set(result['multiDocOnly'] === true);
    this.livrableBatchPage.set(0);
  }

  readonly filteredLivrableBatchRows = computed(() => {
    const q       = this.livrableBatchSearch().trim().toLowerCase();
    const range   = this.livrableBatchDateRange();
    const affaire = this.livrableBatchAffaire();
    const min     = parseAmount(this.livrableBatchAmountMin());
    const max     = parseAmount(this.livrableBatchAmountMax());
    const multi   = this.livrableBatchMultiDocOnly();
    return this.livrableBatchRows().filter(r => {
      if (q && !`${r.affaireRef} ${r.affaireIntitule}`.toLowerCase().includes(q)) return false;
      if (!inDayRange(r._raw.billingDate, range)) return false;
      if (affaire.length && !affaire.includes(String(r._raw.affaireId))) return false;
      if (!inAmountRange(r._raw.combinedMontant, min, max)) return false;
      if (multi && r._raw.documentCount < 2) return false;
      return true;
    });
  });

  livrableBatchPage     = signal(0);
  livrableBatchPageSize = signal(10);
  readonly livrableBatchTotalPages = computed(() => Math.ceil(this.filteredLivrableBatchRows().length / this.livrableBatchPageSize()));
  readonly pagedLivrableBatchRows = computed(() => {
    const rows = sortTableRows(this.filteredLivrableBatchRows(), this.livrableBatchColumns(), this.livrableBatchSort());
    const size = this.livrableBatchPageSize();
    const page = Math.min(this.livrableBatchPage(), Math.max(0, Math.ceil(rows.length / size) - 1));
    return rows.slice(page * size, page * size + size);
  });

  // ── daf-data-table: Credit notes / avoirs (DF) ───────────────────────────────
  readonly creditNoteColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    return [
      { key: 'affaire',   label: this.translate.instant('AFFAIRES.billing.approval.col_affaire'),  type: 'custom', sortable: true,
        sortAccessor: row => row['affaireRef'] },
      { key: 'reference', label: this.translate.instant('AFFAIRES.billing.approval.col_reference'), type: 'custom', sortable: true },
      { key: 'montant',   label: this.translate.instant('AFFAIRES.billing.approval.col_montant'),  type: 'custom', align: 'right', sortable: true,
        sortAccessor: row => Math.abs(row['_raw'].montantTtc) },
      { key: 'motif',     label: this.translate.instant('AFFAIRES.billing.approval.col_motif'),    type: 'custom', sortable: true },
      { key: 'soumis',    label: this.translate.instant('AFFAIRES.billing.approval.col_soumis'),   type: 'custom', sortable: true,
        sortAccessor: row => row['_raw'].submittedAt },
      rowMenuColumn(),
    ];
  });

  private mapCreditNoteRows(notes: PendingCreditNoteDto[]) {
    return notes.map(cn => ({
      id:              cn.id,
      affaireId:       cn.affaireId,
      affaireRef:      cn.affaireRef,
      affaireIntitule: cn.affaireIntitule,
      reference:       cn.linkedInvoiceNumber ?? '—',
      // Toujours négatif (voir InvoiceService.createCreditNote) — Math.abs pour afficher
      // le montant crédité plutôt qu'un signe qui n'apporte rien à ce stade.
      montant:         this.money(Math.abs(cn.montantTtc), cn.devise, cn.submittedAt),
      motif:           this.creditNoteReasonLabel(cn.creditNoteReason),
      soumis:          this.fmtDate(cn.submittedAt),
      _raw:            cn,
    }));
  }

  readonly creditNoteRowsForfait  = computed(() => this.mapCreditNoteRows(this.creditNotesForfait()));
  readonly creditNoteRowsRegie    = computed(() => this.mapCreditNoteRows(this.creditNotesRegie()));
  readonly creditNoteRowsLivrable = computed(() => this.mapCreditNoteRows(this.creditNotesLivrable()));

  readonly creditNoteFilterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    return [{
      name:    'motif',
      label:   this.translate.instant('AFFAIRES.billing.approval.filter_motif'),
      type:    'multiselect',
      options: Object.entries(CREDIT_NOTE_REASONS).map(([value, key]) => ({
        value, label: this.translate.instant(key),
      })),
    }];
  });

  private creditNoteFilterConfigFor(filter: FilterResult): SearchToolbarFilterConfig {
    const t = (key: string) => this.translate.instant(key);
    return {
      title:         t('AFFAIRES.billing.approval.filter_title'),
      applyLabel:    t('AFFAIRES.billing.approval.filter_apply'),
      cancelLabel:   t('AFFAIRES.billing.approval.filter_cancel'),
      resetLabel:    t('AFFAIRES.billing.approval.filter_reset'),
      align:         'right',
      initialValues: filter,
    };
  }

  readonly creditNoteFilterConfigForfait = computed(() => this.creditNoteFilterConfigFor(this.creditNoteForfaitFilter()));
  readonly creditNoteFilterConfigRegie   = computed(() => this.creditNoteFilterConfigFor(this.creditNoteRegieFilter()));
  readonly creditNoteFilterConfigLivrable = computed(() => this.creditNoteFilterConfigFor(this.creditNoteLivrableFilter()));

  onCreditNoteForfaitSearch(value: string): void {
    this.creditNoteForfaitSearch.set(value);
    this.creditNoteForfaitPage.set(0);
  }

  onCreditNoteForfaitFilterApply(result: FilterResult): void {
    this.creditNoteForfaitFilter.set(result);
    this.creditNoteForfaitPage.set(0);
  }

  onCreditNoteRegieSearch(value: string): void {
    this.creditNoteRegieSearch.set(value);
    this.creditNoteRegiePage.set(0);
  }

  onCreditNoteRegieFilterApply(result: FilterResult): void {
    this.creditNoteRegieFilter.set(result);
    this.creditNoteRegiePage.set(0);
  }

  onCreditNoteLivrableSearch(value: string): void {
    this.creditNoteLivrableSearch.set(value);
    this.creditNoteLivrablePage.set(0);
  }

  onCreditNoteLivrableFilterApply(result: FilterResult): void {
    this.creditNoteLivrableFilter.set(result);
    this.creditNoteLivrablePage.set(0);
  }

  private filterCreditNoteRows(
    rows: ReturnType<typeof this.mapCreditNoteRows>,
    search: string,
    filter: FilterResult,
  ) {
    const motifs = many(filter['motif']);
    // Recherche sur les colonnes affichées (searchTableRows : casse et accents ignorés,
    // chaque mot doit se trouver dans une colonne) + l'intitulé d'affaire, affiché sous la
    // référence mais absent de la valeur de la colonne « affaire » (affaireRef).
    const searchCols: TableColumn[] = [
      ...this.creditNoteColumns(),
      { key: 'affaireIntitule', label: 'intitule' },
    ];
    return searchTableRows(rows, searchCols, search)
      .filter(r => motifs.length === 0 || motifs.includes(r._raw.creditNoteReason ?? ''));
  }

  readonly filteredCreditNoteRowsForfait = computed(() =>
    this.filterCreditNoteRows(this.creditNoteRowsForfait(), this.creditNoteForfaitSearch(), this.creditNoteForfaitFilter()));
  readonly filteredCreditNoteRowsRegie = computed(() =>
    this.filterCreditNoteRows(this.creditNoteRowsRegie(), this.creditNoteRegieSearch(), this.creditNoteRegieFilter()));
  readonly filteredCreditNoteRowsLivrable = computed(() =>
    this.filterCreditNoteRows(this.creditNoteRowsLivrable(), this.creditNoteLivrableSearch(), this.creditNoteLivrableFilter()));

  creditNoteForfaitPage     = signal(0);
  creditNoteForfaitPageSize = signal(10);
  readonly creditNoteForfaitTotalPages = computed(() => Math.ceil(this.filteredCreditNoteRowsForfait().length / this.creditNoteForfaitPageSize()));
  readonly pagedCreditNoteRowsForfait = computed(() =>
    this.pageRows(sortTableRows(this.filteredCreditNoteRowsForfait(), this.creditNoteColumns(), this.creditNoteSort()),
      this.creditNoteForfaitPage(), this.creditNoteForfaitPageSize()));

  creditNoteRegiePage     = signal(0);
  creditNoteRegiePageSize = signal(10);
  readonly creditNoteRegieTotalPages = computed(() => Math.ceil(this.filteredCreditNoteRowsRegie().length / this.creditNoteRegiePageSize()));
  readonly pagedCreditNoteRowsRegie = computed(() =>
    this.pageRows(sortTableRows(this.filteredCreditNoteRowsRegie(), this.creditNoteColumns(), this.creditNoteSort()),
      this.creditNoteRegiePage(), this.creditNoteRegiePageSize()));

  creditNoteLivrablePage     = signal(0);
  creditNoteLivrablePageSize = signal(10);
  readonly creditNoteLivrableTotalPages = computed(() => Math.ceil(this.filteredCreditNoteRowsLivrable().length / this.creditNoteLivrablePageSize()));
  readonly pagedCreditNoteRowsLivrable = computed(() =>
    this.pageRows(sortTableRows(this.filteredCreditNoteRowsLivrable(), this.creditNoteColumns(), this.creditNoteSort()),
      this.creditNoteLivrablePage(), this.creditNoteLivrablePageSize()));

  // ── daf-data-table: Audit history ────────────────────────────────────────────
  readonly historyColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    return [
      { key: 'createdAt',   label: this.translate.instant('AFFAIRES.billing.approval.col_date'),    type: 'custom', sortable: true,
        sortAccessor: row => row['_createdAt'] },
      { key: 'userNom',     label: this.translate.instant('AFFAIRES.billing.approval.col_user'),    type: 'custom', sortable: true },
      { key: 'action',      label: this.translate.instant('AFFAIRES.billing.approval.col_action'),  type: 'custom', sortable: true },
      { key: 'entity',      label: this.translate.instant('AFFAIRES.billing.approval.col_entity'),  type: 'custom', sortable: true },
      { key: 'commentaire', label: this.translate.instant('AFFAIRES.billing.approval.col_comment'), type: 'custom', sortable: true },
    ];
  });

  readonly historyRows = computed(() =>
    this.auditLog().map(entry => ({
      id:          entry.id,
      createdAt:   this.fmtDateTime(entry.createdAt),
      // Horodatage brut pour le tri : la date affichée est formatée jour/mois.
      _createdAt:  entry.createdAt,
      userNom:     entry.userNom,
      action:      entry.action,
      entity:      `${entry.entityType} #${entry.entityId}`,
      _entityType: entry.entityType,
      commentaire: entry.commentaire,
    }))
  );

  /** Tri de l'historique — sur tout le journal, avant la découpe en pages (voir `lineSort`). */
  readonly historySort = signal<TableSort | null>(null);

  onHistorySort(event: Parameters<typeof toTableSort>[0]): void {
    this.historySort.set(toTableSort(event));
    this.historyPage.set(0);
  }

  /** Options d'un filtre tirées du journal chargé : seules les valeurs présentes, triées. */
  private historyOptions(pick: (e: AuditLogEntryDto) => string | null | undefined) {
    const values = new Set(this.auditLog().map(pick).filter((v): v is string => !!v));
    return [...values].sort((a, b) => a.localeCompare(b)).map(value => ({ value, label: value }));
  }

  readonly historyFilterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return [{
      name:  'createdAt',
      label: t('AFFAIRES.billing.approval.col_date'),
      type:  'daterange',
    }, {
      name:       'action',
      label:      t('AFFAIRES.billing.approval.col_action'),
      type:       'multiselect',
      searchable: true,
      options:    this.historyOptions(e => e.action),
    }, {
      name:       'user',
      label:      t('AFFAIRES.billing.approval.col_user'),
      type:       'multiselect',
      searchable: true,
      options:    this.historyOptions(e => e.userNom),
    }, {
      name:    'entityType',
      label:   t('AFFAIRES.billing.approval.filter_entity_type'),
      type:    'multiselect',
      options: this.historyOptions(e => e.entityType),
    }];
  });

  readonly historyFilterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    const t = (key: string) => this.translate.instant(key);
    return {
      title:         t('AFFAIRES.billing.approval.filter_title'),
      applyLabel:    t('AFFAIRES.billing.approval.filter_apply'),
      cancelLabel:   t('AFFAIRES.billing.approval.filter_cancel'),
      resetLabel:    t('AFFAIRES.billing.approval.filter_reset'),
      align:         'right',
      initialValues: this.historyFilter(),
    };
  });

  onHistorySearch(value: string): void {
    this.historySearch.set(value);
    this.historyPage.set(0);
  }

  onHistoryFilterApply(result: FilterResult): void {
    this.historyFilter.set(result);
    this.historyPage.set(0);
  }

  /** Recherche (utilisateur, action, entité, commentaire) + filtres, avant tri et pages. */
  readonly filteredHistoryRows = computed(() => {
    const q       = this.historySearch().trim().toLowerCase();
    const filter  = this.historyFilter();
    const range   = Array.isArray(filter['createdAt']) && filter['createdAt'].length
      ? filter['createdAt'] as Date[] : null;
    const actions = Array.isArray(filter['action']) ? filter['action'] as string[] : [];
    const users   = many(filter['user']);
    const types   = Array.isArray(filter['entityType']) ? filter['entityType'] as string[] : [];
    return this.historyRows().filter(r => {
      if (q && !`${r.userNom} ${r.action} ${r.entity} ${r.commentaire ?? ''}`.toLowerCase().includes(q)) return false;
      if (!inDayRange(r._createdAt, range)) return false;
      if (actions.length && !actions.includes(r.action)) return false;
      if (users.length && !users.includes(r.userNom)) return false;
      if (types.length && !types.includes(r._entityType)) return false;
      return true;
    });
  });

  historyPage     = signal(0);
  historyPageSize = signal(10);

  // ── Export Excel ────────────────────────────────────────────────────────────

  private readonly exportSvc = inject(ExportService);
  /** Export Excel en cours — état de chargement du bouton, ignore un double clic. */
  readonly exporting = signal(false);

  /** Ids d'un tableau tels qu'affichés : ses filtres, puis son tri (toutes pages confondues). */
  private shownIds<R extends { _raw: unknown }>(rows: R[], columns: TableColumn[], sort: TableSort | null,
                                                 id: (raw: R['_raw']) => number): number[] {
    return sortTableRows(rows as unknown as TableRow[], columns, sort)
      .map(r => id((r as unknown as R)._raw));
  }

  /** Rien à exporter dans l'onglet courant : le bouton est grisé. */
  readonly exportDisabled = computed(() =>
    this.activeTab() === 'history' ? !this.filteredHistoryRows().length : !this.dfCount());

  /**
   * Export généré par le backend (BillingApprovalExportController), selon l'onglet :
   * DF → une feuille par tableau (lignes et avoirs de chaque mode, lots livrables, TS), chacun
   * avec SA recherche, SES filtres et son tri ; Historique → les entrées affichées. Les ids
   * partent dans l'ordre de l'écran, le serveur relit les lignes en base.
   */
  exportExcel(): void {
    if (this.exportDisabled()) return;
    const d = new Date();
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (this.activeTab() === 'history') {
      const ids = sortTableRows(this.filteredHistoryRows() as unknown as TableRow[], this.historyColumns(), this.historySort())
        .map(r => r['id'] as number);
      this.exportSvc.download(this.exportSvc.billingApprovalHistory(ids), `Approbation_historique_${day}.xlsx`, this.exporting);
      return;
    }
    const lineId = (raw: PendingBillingLineDto) => raw.id;
    const noteId = (raw: PendingCreditNoteDto) => raw.id;
    this.exportSvc.download(this.exportSvc.billingApprovalDf({
      forfaitLines:        this.shownIds(this.filteredLineRowsForfait(), this.lineColumns(), this.lineSort(), lineId),
      forfaitCreditNotes:  this.shownIds(this.filteredCreditNoteRowsForfait(), this.creditNoteColumns(), this.creditNoteSort(), noteId),
      regieLines:          this.shownIds(this.filteredLineRowsRegie(), this.lineColumns(), this.lineSort(), lineId),
      regieCreditNotes:    this.shownIds(this.filteredCreditNoteRowsRegie(), this.creditNoteColumns(), this.creditNoteSort(), noteId),
      livrableBatches:     this.shownIds(this.filteredLivrableBatchRows(), this.livrableBatchColumns(), this.livrableBatchSort(),
                                         (raw: PendingLivrableBatchDto) => raw.batchId),
      livrableCreditNotes: this.shownIds(this.filteredCreditNoteRowsLivrable(), this.creditNoteColumns(), this.creditNoteSort(), noteId),
      tsLines:             this.shownIds(this.filteredLineRowsTs(), this.lineColumns(), this.lineSort(), lineId),
    }), `Approbation_DF_${day}.xlsx`, this.exporting);
  }
  readonly historyTotalPages = computed(() => Math.ceil(this.filteredHistoryRows().length / this.historyPageSize()));
  readonly pagedHistoryRows = computed(() => {
    const rows = sortTableRows(this.filteredHistoryRows(), this.historyColumns(), this.historySort());
    const size = this.historyPageSize();
    const page = Math.min(this.historyPage(), Math.max(0, Math.ceil(rows.length / size) - 1));
    return rows.slice(page * size, page * size + size);
  });

  readonly tableConfig = computed<TableConfig>(() => {
    this.translate.currentLang();
    return { hoverable: true, showHeader: false, ...this.tableExtras(this.historySort) };
  });

  /** Tableau de l'historique — passé au `[table]` de sa barre : réinitialiser + choix des
   *  colonnes à droite du bouton Filtres. */
  readonly historyTable = viewChild<DataTableComponent>('historyTable');

  /** Tableau PRINCIPAL du sous-onglet DF actif (lignes forfait / régie, ou batches livrables),
   *  passé au `[table]` de la barre du bandeau. Un seul existe à la fois (blocs @if exclusifs).
   *  Les tableaux d'avoirs ont leur propre barre, voir `creditNoteTable`. */
  readonly dfMainTable = viewChild<DataTableComponent>('dfMainTable');

  /** Tableau d'avoirs du sous-onglet DF actif, passé au `[table]` de sa propre barre
   *  (au-dessus de lui) : réinitialiser + choix des colonnes à droite du bouton Filtres.
   *  Un seul existe à la fois (un par onglet, blocs @if exclusifs). */
  readonly creditNoteTable = viewChild<DataTableComponent>('creditNoteTable');

  // ── Actions de ligne — regroupées dans le menu ⋮ de la colonne `_actions`
  // (`rowMenuColumn()` + `<fact-row-actions>` projeté dans le gabarit). ──
  private validateAction(onClick: (row: TableRow) => void): TableAction {
    return {
      id: 'validate', icon: 'check_circle',
      tooltip: this.translate.instant('AFFAIRES.billing.approval.validate'),
      onClick,
    };
  }

  private returnAction(onClick: (row: TableRow) => void): TableAction {
    return {
      id: 'return', icon: 'undo',
      tooltip: this.translate.instant('AFFAIRES.billing.approval.return'),
      onClick,
    };
  }

  // Outils de tableau communs (`tableTools`, comme sur `/finance/affaires`) + tri fait par
  // la page sur tout le jeu filtré (`manualSort`), la graine `defaultSort` redonnant la
  // flèche quand un onglet recrée son tableau. Lue une seule fois (`untracked`) : la suivre
  // reconstruirait la config à chaque clic d'en-tête.
  private tableExtras(sort: () => TableSort | null): TableConfig {
    const seed = untracked(sort);
    return {
      ...tableTools(this.translate),
      manualSort: true,
      ...(seed ? { defaultSort: seed } : {}),
    };
  }

  readonly lineTableConfig = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      hoverable: true,
      showHeader: false,
      ...this.tableExtras(this.lineSort),
    };
  });

  /** Menu ⋮ des lignes de facturation (forfait / régie / TS). */
  protected readonly lineRowActions = computed<TableAction[]>(() => {
    this.translate.currentLang();
    return [
      this.validateAction(row => this.doValidateDF(row['id'])),
      this.returnAction(row => this.openDfRetourModal(row['id'])),
    ];
  });

  readonly livrableBatchTableConfig = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      hoverable: true,
      showHeader: false,
      ...this.tableExtras(this.livrableBatchSort),
    };
  });

  /** Menu ⋮ des batches livrables. */
  protected readonly livrableBatchRowActions = computed<TableAction[]>(() => {
    this.translate.currentLang();
    return [
      this.validateAction(row => this.doValidateLivrableBatch(row['id'])),
      this.returnAction(row => this.openDfRetourModal(row['id'], 'livrableBatch')),
    ];
  });

  readonly creditNoteTableConfig = computed<TableConfig>(() => {
    this.translate.currentLang();
    return {
      hoverable: true,
      showHeader: false,
      ...this.tableExtras(this.creditNoteSort),
    };
  });

  /** Menu ⋮ des avoirs. */
  protected readonly creditNoteRowActions = computed<TableAction[]>(() => {
    this.translate.currentLang();
    return [
      this.validateAction(row => this.doValidateCreditNote(row['id'])),
      this.returnAction(row => this.openDfRetourModal(row['id'], 'creditNote')),
    ];
  });

  // ── Mémoire de l'écran ───────────────────────────────────────────────────────
  private readonly queueState = inject(ApprovalQueueStateService);

  /**
   * Les signaux qui décrivent l'écran tel que l'utilisateur l'a laissé — onglets,
   * recherche, filtres, tri et pagination de chaque tableau —, par nom. Pas les
   * sélections en cours : les lignes peuvent avoir été validées entre-temps.
   */
  private readonly persisted: Record<string, WritableSignal<any>> = {
    activeTab:                  this.activeTab,
    activeDfSubTab:             this.activeDfSubTab,
    lineForfaitSearch:          this.lineForfaitSearch,
    lineForfaitStatut:          this.lineForfaitFilter.statut,
    lineForfaitAffaire:         this.lineForfaitFilter.affaire,
    lineForfaitPeriode:         this.lineForfaitFilter.periode,
    lineForfaitAmountMin:       this.lineForfaitFilter.amountMin,
    lineForfaitAmountMax:       this.lineForfaitFilter.amountMax,
    lineForfaitPage:            this.lineForfaitPage,
    lineForfaitPageSize:        this.lineForfaitPageSize,
    lineRegieSearch:            this.lineRegieSearch,
    lineRegieStatut:            this.lineRegieFilter.statut,
    lineRegieAffaire:           this.lineRegieFilter.affaire,
    lineRegiePeriode:           this.lineRegieFilter.periode,
    lineRegieAmountMin:         this.lineRegieFilter.amountMin,
    lineRegieAmountMax:         this.lineRegieFilter.amountMax,
    lineRegiePage:              this.lineRegiePage,
    lineRegiePageSize:          this.lineRegiePageSize,
    lineSort:                   this.lineSort,
    livrableBatchSearch:        this.livrableBatchSearch,
    livrableBatchDateRange:     this.livrableBatchDateRange,
    livrableBatchAffaire:       this.livrableBatchAffaire,
    livrableBatchAmountMin:     this.livrableBatchAmountMin,
    livrableBatchAmountMax:     this.livrableBatchAmountMax,
    livrableBatchMultiDocOnly:  this.livrableBatchMultiDocOnly,
    livrableBatchSort:          this.livrableBatchSort,
    livrableBatchPage:          this.livrableBatchPage,
    livrableBatchPageSize:      this.livrableBatchPageSize,
    tsSearch:                   this.tsSearch,
    tsStatut:                   this.tsFilter.statut,
    tsAffaire:                  this.tsFilter.affaire,
    tsPeriode:                  this.tsFilter.periode,
    tsAmountMin:                this.tsFilter.amountMin,
    tsAmountMax:                this.tsFilter.amountMax,
    tsPage:                     this.tsPage,
    tsPageSize:                 this.tsPageSize,
    creditNoteForfaitSearch:    this.creditNoteForfaitSearch,
    creditNoteForfaitFilter:    this.creditNoteForfaitFilter,
    creditNoteForfaitPage:      this.creditNoteForfaitPage,
    creditNoteForfaitPageSize:  this.creditNoteForfaitPageSize,
    creditNoteRegieSearch:      this.creditNoteRegieSearch,
    creditNoteRegieFilter:      this.creditNoteRegieFilter,
    creditNoteRegiePage:        this.creditNoteRegiePage,
    creditNoteRegiePageSize:    this.creditNoteRegiePageSize,
    creditNoteLivrableSearch:   this.creditNoteLivrableSearch,
    creditNoteLivrableFilter:   this.creditNoteLivrableFilter,
    creditNoteLivrablePage:     this.creditNoteLivrablePage,
    creditNoteLivrablePageSize: this.creditNoteLivrablePageSize,
    creditNoteSort:             this.creditNoteSort,
    historySearch:              this.historySearch,
    historyFilter:              this.historyFilter,
    historySort:                this.historySort,
    historyPage:                this.historyPage,
    historyPageSize:            this.historyPageSize,
  };

  /**
   * Chaque changement est mémorisé, pour que le retour depuis un détail retrouve l'écran
   * tel qu'on l'a quitté. Le premier passage a lieu après `ngOnInit`, donc après la
   * restauration : il réécrit l'état restauré, sans l'écraser par des valeurs vides.
   */
  private readonly persistState = effect(() => {
    this.queueState.save(Object.fromEntries(
      Object.entries(this.persisted).map(([key, sig]) => [key, sig()])));
  });

  /**
   * Avant le premier rendu : `daf-filter` ne lit `initialValues` qu'une fois, les
   * panneaux doivent donc naître avec les valeurs restaurées. La pagination est bornée
   * au rendu (`pageRows`), une page restaurée hors limites retombe donc sur la dernière.
   */
  private restoreState(): void {
    const s = this.queueState.restore();
    if (!s) return;
    for (const [key, sig] of Object.entries(this.persisted)) {
      if (key in s) sig.set(ApprovalQueueComponent.normalizeRestored(key, s[key]));
    }
  }

  /** Anciens états sauvegardés : statut / affaire étaient des scalaires, et les filtres
   *  avoirs / historique portaient motif / user en scalaire — tout devient string[]. */
  private static normalizeRestored(key: string, value: any): any {
    if (/^(lineForfait|lineRegie|ts)(Statut|Affaire)$/.test(key) || key === 'livrableBatchAffaire') return many(value);
    if (/^creditNote(Forfait|Regie|Livrable)Filter$/.test(key) && value && typeof value === 'object')
      return { ...value, motif: many(value['motif']) };
    if (key === 'historyFilter' && value && typeof value === 'object')
      return { ...value, user: many(value['user']) };
    return value;
  }

  // ── Pays : le drapeau de la navbar (store partagé avec le shell) ───────────
  private readonly headerPaysList = inject(HeaderPaysService).paysList;
  /**
   * Ids FINANCE de tous les drapeaux cochés (`178,63`) ; null = « Tous les pays » (le serveur
   * applique alors le périmètre du rôle). Filtre les files DF par pays de l'affaire.
   */
  readonly paysId = computed<string | null>(() => this.headerPaysList() ?? null);
  private loadedPaysId: string | null | undefined = undefined;

  /**
   * Changement de drapeau : les files DF sont rechargées pour le nouveau pays, et les
   * sélections vidées — des lignes cochées sur l'ancien pays ne sont plus à l'écran, une
   * validation groupée ne doit pas les emporter. Premier passage après `ngOnInit`.
   */
  private readonly followHeaderCountry = effect(() => {
    const paysId = this.paysId();
    untracked(() => {
      if (paysId === this.loadedPaysId) return;
      this.loadedPaysId = paysId;
      // Page « Activités » : le journal suit aussi le drapeau.
      if (this.activitiesMode) { this.loadHistory(); return; }
      this.dfLineSelection.clear();
      this.livrableSelection.clear();
      this.cancelClientPicker();
      this.loadDF();
    });
  });

  ngOnInit(): void {
    this.restoreState();
    this.loadedPaysId = this.paysId();
    // Page « Activités » : seul le journal est chargé.
    if (this.activitiesMode) {
      this.activeTab.set('history');
      this.loadHistory();
      return;
    }
    // L'historique a sa propre page : la Validation n'affiche que la file DF.
    this.activeTab.set('df');
    this.loadDF();
  }

  onTabChange(id: string): void {
    const tab = id as ActiveTab;
    this.activeTab.set(tab);
    this.setTab(tab);
    // The client picker sits above the tabs and would otherwise keep showing a now
    // out-of-context prompt after navigating away from where it was opened.
    this.cancelClientPicker();
  }

  readonly guideSteps = this.activitiesMode ? ACTIVITIES_GUIDE_STEPS : GUIDE_STEPS;

  /** Onglet et sous-onglet de l'utilisateur, rendus à la fermeture du guide. */
  private beforeGuide: { tab: ActiveTab; sub: DfSubTab } | null = null;

  onGuideTab(tab: string): void {
    this.beforeGuide ??= { tab: this.activeTab(), sub: this.activeDfSubTab() };
    const [main, sub] = tab.split(':');
    if (main !== this.activeTab()) this.onTabChange(main);
    if (sub) this.onDfSubTabChange(sub);
  }

  onGuideClosed(): void {
    const b = this.beforeGuide;
    this.beforeGuide = null;
    if (!b) return;
    if (b.tab !== this.activeTab()) this.onTabChange(b.tab);
    this.onDfSubTabChange(b.sub);
  }

  onDfSubTabChange(id: string): void {
    this.activeDfSubTab.set(id as DfSubTab);
    this.cancelClientPicker();
  }

  /** Titre › onglet actif (Forfaitaire / Régie / Livrable / TS), seulement sur la vue DF où
   *  la barre d'onglets s'affiche. Le titre (sans lien → bouton de la lib) ramène au premier. */
  readonly breadcrumbs = computed<BreadcrumbItem[]>(() => {
    if (this.activeTab() !== 'df') return [];
    const tab = this.dfSubTabItems().find(t => t.id === this.activeDfSubTab());
    const title = this.activitiesMode ? 'AFFAIRES.billing.activities.title' : 'AFFAIRES.billing.approval.title';
    return [
      { label: this.translate.instant(title) },
      ...(tab ? [{ label: tab.label }] : []),
    ];
  });

  onCrumb(crumb: BreadcrumbItem): void {
    if (!crumb.link) this.onDfSubTabChange('forfaitaire');
  }

  /**
   * Row click on either of the two tables (line, livrable) opens the detail page for
   * that item.
   *
   * No leading `..`: this component sits on the `approval` route's *empty-path* child, which
   * doesn't add a navigation hop of its own — so `this.route` already resolves at the
   * `approval` level, and `[type, id]` reaches its sibling `:type/:id` route directly. A
   * leading `..` here overshoots past `approval` to `billing`, producing `billing/line/1`
   * instead of `billing/approval/line/1` (a 404) — confirmed live 2026-08-24.
   */
  openDetail(row: { id: number }, type: 'line' | 'livrable'): void {
    this.router.navigate([type, String(row.id)], { relativeTo: this.route });
  }

  /** A credit note is a real Invoice, not a billing-module entity with its own detail
   * route here — its row opens the ordinary invoice detail page directly (absolute
   * navigation, unlike openDetail() above which stays relative under this route). */
  openCreditNoteDetail(row: { id: number }): void {
    this.router.navigate(this.paths.invoice(row.id));
  }

  setTab(tab: ActiveTab): void {
    this.activeTab.set(tab);
    if (tab === 'df')      this.loadDF();
    if (tab === 'history') this.loadHistory();
  }

  /** Feeds only the "En attente RF" KPI now — jalons have no tab of their own. */


  /** AV taux no longer have a queue of their own — a taux's BillingLine appears in
   * pendingLines below exactly like every other mode, once the client has confirmed an
   * amount (see docs/superpowers/specs/2026-09-21-av-client-confirmation-design.md). */
  /** Bumped à chaque chargement DF : une réponse lente pour l'ancien pays est ignorée. */
  private dfSeq = 0;

  private loadDF(): void {
    const seq = ++this.dfSeq;
    const paysId = this.paysId();
    this.dfLoading.set(true);
    forkJoin({
      livrableBatches: this.svc.getPendingLivrableBatches(paysId),
      lines: this.svc.getPendingDFLines(paysId),
      creditNotes: this.svc.getPendingCreditNotes(paysId),
    }).subscribe({
      next: ({ livrableBatches, lines, creditNotes }) => {
        if (seq !== this.dfSeq) return;
        // Files de validation : la demande la plus récente en tête, comme les autres tableaux.
        this.pendingLivrableBatches.set(newestFirst(livrableBatches, b => b.billingDate, b => b.batchId));
        this.pendingLines.set(newestFirst(lines, l => l.dateBilling, l => l.id));
        this.pendingCreditNotes.set(newestFirst(creditNotes, c => c.submittedAt, c => c.id));
        this.dfLoading.set(false);
        this.firstLoad.set(false);
      },
      error: () => { this.dfLoading.set(false); this.firstLoad.set(false); },
    });
  }

  /** Bumped à chaque chargement du journal : une réponse lente pour l'ancien pays est ignorée. */
  private histSeq = 0;

  private loadHistory(): void {
    const seq = ++this.histSeq;
    this.histLoading.set(true);
    this.svc.getAuditLog(undefined, this.paysId()).subscribe({
      next:  a => {
        if (seq !== this.histSeq) return;
        this.auditLog.set(a); this.histLoading.set(false); this.firstLoad.set(false);
      },
      error: () => { if (seq === this.histSeq) { this.histLoading.set(false); this.firstLoad.set(false); } },
    });
  }

  doValidateDF(lineId: number): void {
    // DF validation creates the draft invoice server-side (DFValidationService) — jump
    // straight into its edit stepper instead of staying on this list, since there's
    // nothing left to do here once the invoice exists.
    this.svc.validateDF(lineId).subscribe({
      next: line => {
        if (line.invoiceId) {
          // fromApproval: the stepper's "Annuler" then reverts this validation instead of
          // leaving the draft invoice behind (InvoiceNewComponent.cancel()).
          this.router.navigate(this.paths.invoiceEdit(line.invoiceId),
            { queryParams: { fromApproval: 1 } });
        } else {
          this.loadDF();
        }
      },
    });
  }

  doValidateLivrableBatch(batchId: number): void {
    // Same as doValidateDF() above — the batch's shared invoice is created as a DRAFT
    // (LivrableBillingService → DFValidationService.generateFromBillingLines), so the
    // edit stepper is where DF reviews it, not the read-only detail page.
    this.svc.validateLivrableBatch(batchId).subscribe({
      next: batch => {
        if (batch.invoiceId) {
          this.router.navigate(this.paths.invoiceEdit(batch.invoiceId),
            { queryParams: { fromApproval: 1 } });
        } else {
          this.loadDF();
        }
      },
    });
  }

  /** Bulk variant of doValidateDF() -- shared by the Forfaitaire, Régie and TS tabs. Builds
   * ONE invoice from everything selected, which may now span several affaires/modes/clients.
   * Resolves client ambiguity client-side BEFORE calling the backend (rather than reacting
   * to a server error), so the common single-client case never pays for an extra round trip
   * it doesn't need. */
  doValidateSelection(selection: RowSelection): void {
    const ids = [...selection.ids()];
    if (ids.length === 0) return;

    // Cancel any still-pending lookup from a previous doValidateSelection() call FIRST,
    // before either branch below -- otherwise a prior multi-affaire call's forkJoin can
    // outlive a fast-path call that follows it (e.g. selection shrunk to one row and
    // re-submitted before the first lookup resolved) and resurrect the picker afterwards
    // with that earlier, already-superseded selection's ids. See clientLookupSub's own
    // doc comment above.
    this.clientLookupSub?.unsubscribe();

    const affaireIds = [...new Set(
      this.pendingLines().filter(l => ids.includes(l.id)).map(l => l.affaireId),
    )];

    if (affaireIds.length <= 1) {
      this.runValidateSelection(ids, selection, null);
      return;
    }

    this.clientLookupSub = forkJoin(affaireIds.map(id => this.affSvc.getAffaire(id))).subscribe({
      next: affaires => {
        const distinctClients = new Map<number, string>();
        for (const a of affaires) {
          if (a.clientId != null) distinctClients.set(a.clientId, a.clientName ?? `#${a.clientId}`);
        }
        // Always show the picker once 2+ affaires are selected, even when they already
        // share one client -- that shared client is pre-offered as a one-click quick-pick,
        // but a real invoicing client (e.g. ARX France) can differ entirely from every
        // selected affaire's own "nominal" client, so the user must always be able to
        // search the full client database instead (see clientSearchResults below).
        this.pendingValidateIds = ids;
        this.pendingValidateSelection = selection;
        this.clientPickerOptions.set(
          [...distinctClients.entries()].map(([clientId, clientName]) => ({ clientId, clientName })));
        // Not tracked by clientLookupSub like the affaire forkJoin above: "all active
        // clients" doesn't depend on which affaires triggered this lookup, so even a late
        // response from an abandoned selection can never resolve to wrong data -- at worst
        // a harmless duplicate call. ClientService.getDropdown() already swallows its own
        // errors into next([]), so no error: handler is needed here either.
        this.clientSvc.getDropdown(0).subscribe(clients => this.allClientsForPicker.set(clients));
      },
      // No global error-toast interceptor in this app (see auth.interceptor.ts) -- without
      // this, a deleted affaire or a transient network error leaves the user stuck clicking
      // "Valider" with no feedback at all.
      error: () => this.toast.error(this.translate.instant('AFFAIRES.billing.approval.client_lookup_failed')),
    });
  }

  /** Called when the user picks a client from clientPickerOptions(). */
  chooseClientForValidation(clientId: number): void {
    const ids = this.pendingValidateIds;
    const selection = this.pendingValidateSelection;
    this.cancelClientPicker();
    if (ids && selection) this.runValidateSelection(ids, selection, clientId);
  }

  cancelClientPicker(): void {
    this.clientLookupSub?.unsubscribe();
    this.clientPickerOptions.set(null);
    this.pendingValidateIds = null;
    this.pendingValidateSelection = null;
    this.allClientsForPicker.set([]);
    this.clientSearchValue.set('');
  }

  private runValidateSelection(ids: number[], selection: RowSelection, clientId: number | null): void {
    this.svc.validateDFBatch(ids, clientId).subscribe({
      next: result => {
        selection.clear();
        if (result.skipped.length > 0) {
          const reasons = [...new Set(result.skipped.map(s => s.reason))].join(' ; ');
          this.toast.warning(this.translate.instant(
            'AFFAIRES.billing.approval.batch_result_some_skipped', { count: result.skipped.length, reasons }));
        }
        if (result.invoiceId) {
          this.router.navigate(this.paths.invoiceEdit(result.invoiceId),
            { queryParams: { fromApproval: 1 } });
        } else {
          this.loadDF();
        }
      },
    });
  }

  /** Bulk variant of doValidateLivrableBatch() — combines several selected batches into one
   * shared invoice. Its own method since it hits a different endpoint/response shape than
   * doValidateSelection(). */
  doValidateLivrableSelection(): void {
    const batchIds = [...this.livrableSelection.ids()];
    if (batchIds.length === 0) return;
    this.svc.validateLivrableBatchBatch(batchIds).subscribe({
      next: batches => {
        this.livrableSelection.clear();
        const invoiceId = batches[0]?.invoiceId;
        if (invoiceId) {
          this.router.navigate(this.paths.invoiceEdit(invoiceId),
            { queryParams: { fromApproval: 1 } });
        } else {
          this.loadDF();
        }
      },
    });
  }

  /**
   * A credit note is already a full Invoice (SUBMITTED at creation, see
   * InvoiceService.createCreditNote) — there's no BillingLine here for
   * DFValidationService to turn into one. "Valider" is therefore approve THEN emit,
   * chained the same way createCreditNote_linkedInvoiceSet's fixture data flows
   * server-side, so DF gets the same one-click result as every other row in this tab.
   */
  doValidateCreditNote(id: number): void {
    this.invoiceSvc.approve(id, { decision: 'APPROVE' }).pipe(
      switchMap(() => this.invoiceSvc.emit(id)),
    ).subscribe({
      next: () => this.router.navigate(this.paths.invoice(id)),
      error: () => this.loadDF(),
    });
  }

  openDfRetourModal(entityId: number, type: 'line' | 'livrableBatch' | 'creditNote' = 'line'): void {
    this.dfRetourEntityId = entityId;
    this.dfRetourType = type;
    this.dfRetourMotif.set('');
    this.dfRetourError.set(null);
    this.dfRetourRef = this.modal.open({
      title: this.translate.instant('AFFAIRES.billing.approval.modal_return_title'),
      body: this.dfRetourTpl,
      size: 'sm',
      closeOnBackdrop: false,
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      buttons: [
        { label: this.translate.instant('AFFAIRES.billing.approval.modal_cancel'),  variant: 'secondary', action: r => r.close() },
        { label: this.translate.instant('AFFAIRES.billing.approval.modal_confirm'), variant: 'primary',   action: () => this.submitDfRetour() },
      ],
    });
  }

  submitDfRetour(): void {
    const motif = this.dfRetourMotif().trim();
    if (!motif) {
      this.dfRetourError.set(this.translate.instant('AFFAIRES.billing.approval.modal_motif_required'));
      return;
    }
    // Typed Observable<unknown> rather than letting each branch's own return type stand —
    // a union of BillingLineDto/LivrableBatchDto/void observables isn't callable in this
    // TS/RxJS combination (differently-parameterized Observable overloads don't unify),
    // and every branch's follow-up is identical anyway.
    const request$: Observable<unknown> = this.dfRetourType === 'livrableBatch'
      ? this.svc.returnLivrableBatch(this.dfRetourEntityId, motif)
      : this.dfRetourType === 'creditNote'
      ? this.invoiceSvc.approve(this.dfRetourEntityId, { decision: 'RETURN', comment: motif })
      : this.svc.returnDF(this.dfRetourEntityId, motif);
    request$.subscribe({
      next: () => { this.dfRetourRef?.close(); this.loadDF(); },
    });
  }

  lineBadgeVariant(statut: string): BadgeVariant {
    return LINE_STATUT_VARIANT[statut] ?? 'neutral';
  }

  lineStatusLabel(statut: string): string {
    return this.translate.instant('AFFAIRES.billing.status.' + statut);
  }

  /** `creditNoteReason` holds one of CREDIT_NOTE_REASONS' codes (see
   * credit-note-modal.component.ts) — translate it, falling back to the raw code for
   * anything unrecognised rather than showing nothing. */
  creditNoteReasonLabel(code: string | null): string {
    if (!code) return '—';
    const key = CREDIT_NOTE_REASONS[code];
    return key ? this.translate.instant(key) : code;
  }

  // No currency is known here — these rows span multiple affaires, each potentially in a
  // different currency — so this always shows 2 decimals (the common case) rather than
  // guessing a per-row currency.
  /** Montant dans la devise d'affichage au taux de son mois ; sans devise connue (ancien
   *  serveur), le nombre brut comme avant. */
  private money(v: number | null, devise: string | null | undefined, at: string | null | undefined): string {
    if (v === null || v === undefined) return '—';
    if (!devise) return this.fmtAmt(v);
    return this.currency.transform(v, devise, at ?? undefined);
  }

  fmtAmt(v: number | null): string {
    if (v === null || v === undefined) return '—';
    return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
  }

  fmtDate(d: string | null): string {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  fmtDateTime(d: string): string {
    return new Date(d).toLocaleString('fr-FR', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  }
}
