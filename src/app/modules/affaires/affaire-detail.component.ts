import { Component, OnInit, TemplateRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { Router, ActivatedRoute, RouterLink } from '@angular/router';
import { DecimalPipe } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  BarChartComponent, ButtonComponent, ButtonOptions,
  DafCellDirective, DataTableComponent, MetricCardComponent,
  DrawerComponent, FilterChipsComponent, FilterComponent, FormFieldComponent, FormFieldOptions,
  AvatarComponent, HelpPopoverComponent, ModalService,
  PageComponent, PageHeaderComponent, ProgressBarComponent, ProgressBarOptions,
  PaginationComponent, RadioGroupComponent, SearchToolbarComponent, SectionCardComponent, SkeletonComponent,
  StatusBadgeComponent, TabsComponent,
  countActiveFilters, tabParam,
} from '@khalilrebhiitec/daf360';
import type {
  AvatarData, BadgeCell, BadgeOptions, BarChartBar, BarChartLegendItem, BarChartOptions,
  BreadcrumbItem,
  DrawerConfig,
  MetricCardOptions, MetricDelta,
  FilterField, FilterOption, FilterResult, PageHeaderBadge, RadioOption,
  SearchToolbarFilterConfig, TabItem, TableAction, TableColumn, TableConfig, TableRow,
  
} from '@khalilrebhiitec/daf360';
import { AffaireService } from './affaire.service';
import { AffaireWizardService } from './affaire-wizard.service';
import { CurrencyContextService } from '../../core/currency-context.service';
import {
  AffaireDetail, RafDetailsDto, AffaireKpisDto, TsDto, TsHistoryEntry, TsRegieConsumption,
  AffaireInvoiceItem, AffairePaymentItem, PaysRefDto, paysLabel,
  AffaireChartBucket, AffaireChartsDto, AffaireChartsQuery, ChartGranularity, ChartWipAmounts, ChartWipStatus,
  AFFAIRE_STATUTS, STATUT_LABELS, rasFactor,
} from './affaire.model';
import { distinctResponsables } from './affaire-display';
import { UserStore } from '../../core/user.store';
import { ToastService } from '../../core/toast.service';
import { InvoiceTypeLabels } from '../../core/invoice-type-labels.service';
import { ExportService } from '../../core/export.service';
import { PermissionDirective } from '../../shared/permission.directive';
import { TsRowMenuComponent, TsRowMenuItem } from './ts/ts-row-menu.component';
import { AffaireTsWipTabComponent } from './ts/affaire-ts-wip-tab.component';
import { AffaireWipTabComponent } from './wip/affaire-wip-tab.component';
import { AffaireRessourcesTabComponent } from './ressources/affaire-ressources-tab.component';
import { AffaireDepenseTabComponent } from './depense/affaire-depense-tab.component';
import { DepenseService } from './depense/depense.service';
import { DepenseExterneLigne, DepenseLigne } from './depense/depense.model';
import { AffaireOstComponent } from './ost/affaire-ost.component';
import { ChartYearsDirective } from './chart-years.directive';
import { ChartLine, ChartValueLabel, ChartValuesDirective } from './chart-values.directive';
import { ExpenseFormComponent } from './billing/modes/expense-form.component';
import { PaymentModalComponent } from '../invoicing/payment-modal.component';
import { isCountedPayment, receiptStatusBadge } from '../payments/recouvrement-receipts/receipt.logic';
import type { InvoiceListItem } from '../invoicing/invoice.model';
import { ExpenseHistoryComponent } from './billing/modes/expense-history.component';
import { AffaireHistoryTabComponent } from './history/affaire-history-tab.component';
import { RowActionsMenuComponent, rowMenuColumn } from '../../shared/row-actions-menu.component';
import { DisplayCurrencyPipe } from '../../shared/display-currency.pipe';
import { CurrencyRateService, FxAt } from '../../core/currency-rate.service';
import { MonthlyCurrencyRateService } from '../../core/monthly-currency-rate.service';
import { TableSort, delegatedSort, newestFirst, searchTableRows, sortTableRows, tableTools, toTableSort } from '../../shared/table-tools';
import { STATUT_BADGE_VARIANT } from './affaire-display';
import {
  INVOICE_STATUT_BADGE, TS_STATUT_BADGE, enumLabel,
} from '../../shared/enum-labels';
import { EmployeeAvatar, EmployeeAvatarService } from '../../core/employee-avatar.service';
import { ClientContactService } from '../clients/contacts/client-contact.service';
import { AffaireContactDto }    from '../clients/contacts/client-contact.model';
import { PageGuideComponent } from '../../shared/guide/page-guide.component';
import type { GuideStep } from '../../shared/guide/page-guide.types';
import { ExcelExportButtonComponent } from '../../shared/excel-export-button.component';
/** A read-only label/value pair. `label` is always a translation key. */
interface DetailField { label: string; value: string; }
/** Fil d'Ariane cliquable sans lien : la page gère le clic (onBreadcrumb). */
interface NavCrumb extends BreadcrumbItem { nav?: 'overview' | 'tab'; }

/**
 * Un responsable de l'affaire tel que la fiche l'affiche : UNE ENTRÉE PAR PERSONNE,
 * ses activités et disciplines regroupées, son budget alloué cumulé.
 *
 * `affaire_responsables` porte une ligne par couple (personne, activité) depuis V26 :
 * lister les lignes brutes ferait apparaître deux fois la même personne dès qu'elle
 * porte deux activités.
 */
/**
 * Une ligne du bloc « Contrat » du panneau de gauche : deux colonnes, libellé à gauche
 * et valeur à droite. `ok` n'est renseigné que sur la ligne « Budget validé », la seule
 * qui se lit comme un état (point + Oui/Non) plutôt que comme une valeur.
 */
interface ContratRow { label: string; value: string; ok?: boolean; }

interface ResponsableEntry {
  userId:    number;
  fullName:  string;
  /** Rôle · activités · disciplines, dédoublonnés et joints — vide si rien n'est renseigné. */
  detail:    string;
  /** Somme des allocations de la personne, déjà formatée — vide si aucune n'est renseignée. */
  budget:    string;
}

/** One `daf-metric-card` of the right column's KPI row. `label` is a translation key. */
interface KpiTile {
  label:   string;
  value:   string;
  delta:   MetricDelta | null;
  options: MetricCardOptions;
  /** Pastille sous le libellé plutôt que sous le montant (Backlog : « 40 % » sous « BACKLOG »). */
  deltaUnderLabel?: boolean;
  /** Petite ligne posée À CÔTÉ du montant (même ligne) au lieu de dessous. */
  deltaInline?: boolean;
}

interface RowDetail {
  titleKey: string;
  ref:      string;
  fields:   DetailField[];
  /** Optional footer button — hands the row over to its own module. */
  openAction?: { labelKey: string; run: () => void };
}

interface ActivityRow {
  id:       string;
  icon:     string;
  titleKey: string;
  params:   Record<string, string>;
  sub:      string;
  ts:       number;
}



/** Statuts de facture qui ne génèrent plus d'échéance à suivre. */
const SETTLED_INVOICE_STATUTS = new Set(['PAID', 'CANCELLED', 'CREDIT_NOTED']);

/** Statuts où la facture accepte encore une modification (cf. son propre écran). */
const EDITABLE_INVOICE_STATUTS = new Set(['DRAFT', 'RETURNED']);

/** Jour calendaire local → 'yyyy-MM-dd' — jamais toISOString() (UTC, décale d'un jour). */
function toIsoDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// ── Graphiques facturation / WIP / paiements ───────────────────────────────

/** Période des graphiques sans filtre : l'année civile en cours (demande du 2026-10-27). */
const DEFAULT_CHART_PERIOD = 'YTD';

/** Affaire commencée avant cette année : ouverte en entier par défaut si elle tient en N mois. */
const DEFAULT_ALL_MAX_MONTHS = 24;

/** Les diapositives du carrousel, dans l'ordre du chemin de l'argent : déclaré, facturé, encaissé. */
const CHART_SLIDES = ['WIP', 'INVOICED', 'PAYMENTS', 'EXPENSE'] as const;
type ChartSlideId = typeof CHART_SLIDES[number];
/** Ce qui s'affiche : une diapositive seule, ou plusieurs combinées (Ctrl + clic). */
type ChartViewId = ChartSlideId | 'COMPARE';

/** Ordre des barres d'un graphique combiné : le chemin de l'argent — déclaré, facturé, encaissé. */
const COMBINE_ORDER: readonly ChartSlideId[] = ['WIP', 'INVOICED', 'PAYMENTS', 'EXPENSE'];
/**
 * Couleurs du chemin de l'argent (2026-12-15), les mêmes dans les trois graphiques : WIP en
 * bleu (`pending`), facturé en orange (`warning`), encaissé en vert (`success`) ; parts TS en
 * bleu foncé (`refused`) et orange foncé (`tertiary`). Teintes redéfinies dans `.chart-plot`.
 */
const COMBINE_VARIANT: Record<ChartSlideId, NonNullable<BarChartOptions['variant']>> = {
  WIP: 'pending', INVOICED: 'warning', PAYMENTS: 'success',
  // Dépense (2026-12-22) : coût interne des heures Timesheet (onglet Dépense interne), en rouge.
  EXPENSE: 'danger',
};

function isSlide(v: string | null | undefined): v is ChartSlideId {
  return (CHART_SLIDES as readonly string[]).includes(v ?? '');
}

/** `cc` de l'URL → sélection : une ou plusieurs diapositives, sans doublon, dans l'ordre de COMBINE_ORDER. */
function asSelection(v: string | null): ChartSlideId[] {
  const picked = (v ?? '').split(',').filter(isSlide);
  if (!picked.length) return [CHART_SLIDES[0]];
  return COMBINE_ORDER.filter(id => picked.includes(id));
}

/** Sélecteurs de diapositive — voir `chartSlideButtons`. Classes entières, pour le scan Tailwind. */
const SLIDE_BTN_BASE =
  'inline-flex items-center justify-center gap-2 px-5 py-[9px] text-sm font-bold tracking-wide rounded-lg ' +
  'border transition-all duration-200 select-none cursor-pointer ' +
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-tertiary focus-visible:ring-offset-1';
const SLIDE_BTN_ACTIVE = 'bg-tertiary-container border-tertiary text-on-tertiary-container hover:bg-tertiary/20';
const SLIDE_BTN_IDLE   =
  'bg-surface-container-lowest border-outline-variant text-on-surface hover:border-tertiary hover:bg-surface-container';

/** Une diapositive prête à rendre — voir `chartSlides`. */
interface ChartSlideView {
  id:         ChartViewId;
  title:      string;
  /** La ligne sous le titre : moyenne et objectif, quand ils ont du sens pour la série. */
  stats:      { label: string; value: string }[];
  note:       string | null;
  bars:       ChartBar[];
  options:    BarChartOptions;
  /** Largeur d'une colonne (barre + libellé), d'après le texte le plus long — voir chartColWidth. */
  colWidth:   string;
  /** Largeur maximale d'une colonne : plus grande quand il y a peu de périodes. */
  colMax:     string;
  /** Écart entre les barres : large avec peu de périodes, réduit quand il y en a beaucoup. */
  colGap:     string;
  /** Combiné : montants dessinés par la page (ChartValuesDirective), couleur de leur barre ; null ailleurs. */
  valueLabels: ChartValueLabel[][] | null;
  /** Courbe par-dessus les barres (Dépense : résultat facturé / dépense en %) ; null ailleurs. */
  line: ChartLine | null;
}

/** Couleur du texte des montants du combiné : la teinte de chaque barre, un peu plus soutenue
 *  pour rester lisible sur le blanc (barres : #8CC0EB, #F5A962, #6CC3AB). */
const VALUE_TEXT_COLOR: Record<string, string> = { pending: '#3B82C4', refused: '#2F5FA8', warning: '#D97A1E', tertiary: '#A85A12', success: '#2E9C7E', danger: '#D46A6A', secondary: '#B54848' };

/** 'yyyy-MM' → premier / dernier jour du mois, en dates locales (le daterange du panneau). */
function monthStart(ym: string): Date {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1);
}

function monthEnd(ym: string): Date {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m, 0);
}

/** Ordre d'empilement, du bas vers le haut : le facturé porte la barre, le refusé la coiffe. */
const WIP_STATUS_ORDER: readonly ChartWipStatus[] = ['INVOICED', 'PENDING', 'REJECTED'];

/** Une barre qui garde la clé de sa période, pour retrouver la période au clic. */
type ChartBar = BarChartBar & { key: string };

function wipAmount(w: ChartWipAmounts, s: ChartWipStatus): number {
  return s === 'INVOICED' ? w.invoiced : s === 'PENDING' ? w.pending : w.rejected;
}

function toYearMonth(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** 'yyyy-MM…' → mois absolu (année × 12 + mois - 1), lu dans le texte : pas de décalage UTC. */
function monthIndex(iso: string): number {
  return Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;
}

/** 'yyyy-MM-dd' → minuit LOCAL ce jour-là (`new Date(iso)` serait minuit UTC). */
function localDay(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

function asGranularity(v: string | null): ChartGranularity {
  return v === 'QUARTER' || v === 'YEAR' ? v : 'MONTH';
}

/** `cs=INVOICED,PENDING` → statuts connus, dans l'ordre d'empilement ; rien de valide = tous. */
function asStatuses(v: string | null): ChartWipStatus[] {
  const picked = WIP_STATUS_ORDER.filter(s => (v ?? '').split(',').includes(s));
  return picked.length ? picked : [...WIP_STATUS_ORDER];
}

/** Un jour ('yyyy-MM-dd…' ou date-heure ISO) dans la plage du filtre `daterange` (1 date =
 *  un seul jour). Sans plage : tout passe ; plage mais pas de date : exclu. */
function inDayRange(value: string | null | undefined, range: Date[] | null): boolean {
  if (!range || !range.length) return true;
  if (!value) return false;
  // Une date seule ('2026-09-01') est déjà un jour local ; une date-heure est ramenée au
  // jour local du lecteur.
  const day  = value.length <= 10 ? value : toIsoDay(new Date(value));
  const from = toIsoDay(range[0]);
  const to   = toIsoDay(range[1] ?? range[0]);
  return day >= from && day <= to;
}

/** Borne de montant saisie en texte ('1 500,50' accepté) → nombre, ou null si vide/invalide. */
function parseAmount(raw: string): number | null {
  const s = raw.replace(/\s/g, '').replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Montant dans [min, max] ; une borne nulle est ignorée, un montant absent est exclu dès
 *  qu'une borne est posée. */
function inAmountRange(amount: number | null | undefined, min: number | null, max: number | null): boolean {
  if (min == null && max == null) return true;
  if (amount == null) return false;
  return (min == null || amount >= min) && (max == null || amount <= max);
}

const PRIORITY_BADGE: Record<string, 'danger' | 'warning' | 'neutral'> = {
  high: 'danger', medium: 'warning', standard: 'neutral',
};

/** Tri de la colonne priorité des échéances : de la moins à la plus urgente. */
const PRIORITY_RANK: Record<string, number> = { standard: 0, medium: 1, high: 2 };

/**
 * Pop-ups de la fiche redimensionnables et agrandissables, comme dans le module RH
 * (options de la modale de la bibliothèque, à partir de la 5.10.0).
 */
const MODAL_RESIZE = {
  minWidth:    '360px',
  minHeight:   '260px',
  resizable:   true,
  maximizable: true,
};

// ── Guide de la page ─────────────────────────────────────────────────────────

const guideStep = (key: string, icon: string, target?: string, tab?: string, selector?: string): GuideStep =>
  ({ icon, target, tab, selector, titleKey: `GUIDE.AFFAIRE_DETAIL.${key}_TITLE`, textKey: `GUIDE.AFFAIRE_DETAIL.${key}_TEXT` });

/**
 * Une étape par onglet, construite à partir de `tabs()` : un onglet absent pour ce mode de
 * facturation (WIP, Ressources, Dépense) n'a pas d'étape. Chaque étape ouvre son onglet
 * (`tabChange` → `activeTab`) et surligne le panneau.
 */
const GUIDE_TAB_STEPS: Record<string, { key: string; icon: string; target: string }> = {
  overview:   { key: 'OVERVIEW',   icon: 'bar_chart',      target: 'affaire-charts' },
  ts:         { key: 'TS',         icon: 'add_task',       target: 'affaire-panel' },
  'ts-wip':   { key: 'TS_WIP',     icon: 'trending_up',    target: 'affaire-panel' },
  wip:        { key: 'WIP',        icon: 'pending_actions', target: 'affaire-panel' },
  ressources: { key: 'RESSOURCES', icon: 'group',          target: 'affaire-panel' },
  depense:    { key: 'DEPENSE',    icon: 'schedule',       target: 'affaire-panel' },
  'sous-traitance': { key: 'SOUS_TRAITANCE', icon: 'handshake', target: 'affaire-panel' },
  factures:   { key: 'INVOICES',   icon: 'receipt_long',   target: 'affaire-panel' },
  paiements:  { key: 'PAYMENTS',   icon: 'payments',       target: 'affaire-panel' },
  frais:      { key: 'EXPENSES',   icon: 'receipt',        target: 'affaire-panel' },
};

@Component({
  selector: 'app-affaire-detail',
  imports: [ExcelExportButtonComponent, 
    TranslatePipe, DisplayCurrencyPipe, DecimalPipe, PermissionDirective, RouterLink, DafCellDirective, RowActionsMenuComponent,
    PageComponent, PageHeaderComponent, SectionCardComponent, TabsComponent, ButtonComponent,
    ProgressBarComponent, StatusBadgeComponent, SearchToolbarComponent, DataTableComponent, MetricCardComponent,
    DrawerComponent, RadioGroupComponent, FormFieldComponent,
    BarChartComponent, AvatarComponent, FilterComponent, FilterChipsComponent, SkeletonComponent,
    HelpPopoverComponent, PageGuideComponent,
    PaginationComponent, TsRowMenuComponent, AffaireTsWipTabComponent, AffaireWipTabComponent, AffaireRessourcesTabComponent, AffaireDepenseTabComponent, AffaireOstComponent, ChartYearsDirective, ChartValuesDirective,
    // La fiche utilise les deux morceaux séparément : le formulaire dans la modale
    // « Frais remboursables », l'historique dans l'onglet « Frais ».
    ExpenseFormComponent, ExpenseHistoryComponent, PaymentModalComponent,
    // Onglet « Historique » : les événements de l'affaire (affaire_events).
    AffaireHistoryTabComponent,
  ],
  // Injected to format amounts inside computeds (table rows, CSV, bar labels), so it
  // has to be provided — the pipe is only ambient in a template.
  // La devise choisie en haut de la fiche se convertit avec les taux mensuels (Administration →
  // Taux mensuels), comme le P&L et les montants calculés côté serveur — pas avec l'API publique
  // du navigateur : chaque montant daté au taux de son mois, les soldes au taux de fin de mois.
  // Fourni ici, le remplacement vaut pour la fiche et ses onglets seulement.
  providers: [DisplayCurrencyPipe, { provide: CurrencyRateService, useClass: MonthlyCurrencyRateService }],
  templateUrl: './affaire-detail.component.html',
  // ═══════════════════════════════════════════════════════════════════════════
  // Pourquoi des styles de composant, alors que la page est en styles inline
  //
  // La page évitait les classes parce que le `styles.css` d'un remote ne contient que les
  // classes que Tailwind a déjà vues à la compilation : une classe neuve n'existe pas dans
  // le CSS servi tant que le remote n'est pas reconstruit, et la mise en page retombe en
  // une colonne. Mais les styles d'un COMPOSANT ne passent pas par ce scan — ils sont
  // compilés dans le composant lui-même, donc ils voyagent avec lui.
  //
  // C'est ce qui débloque les MEDIA QUERIES, impossibles dans un attribut `style` : sans
  // elles, la seule mise en page possible était `flex-wrap` avec une base en pixels, et
  // c'est précisément ce qui cassait sur un écran de portable — quatre tuiles de base
  // 200 px dans 700 px de colonne se replient 3 + 1, laissant une tuile orpheline sur sa
  // propre ligne. Les rangées sont donc des GRILLES `auto-fit`/`minmax` (ce que les
  // commentaires du template décrivaient déjà sans que ce soit implémenté) : les colonnes
  // en `1fr` sont égales par construction et le nombre par ligne s'adapte tout seul.
  // ═══════════════════════════════════════════════════════════════════════════
  styles: [`
    /* ── Les deux colonnes ─────────────────────────────────────────────────── */
    .detail-split {
      display:     flex;
      flex-wrap:   wrap;
      gap:         2rem;
      align-items: flex-start;
    }

    /* Colonne gauche : ~30 % au-delà du portable, mais bornée en dur — au-delà de 420 px
       la carte d'informations n'a plus rien à faire de la largeur, autant la donner au
       graphique. */
    .detail-aside {
      flex:      0 1 30%;
      min-width: 320px;
      max-width: 420px;
    }

    .detail-main {
      flex:           1 1 480px;
      min-width:      0;
      display:        flex;
      flex-direction: column;
      gap:            1.5rem;
    }

    /* ── Rangées de cartes : des grilles, pas du flex-wrap ─────────────────── */
    .kpi-row {
      display: grid;
      gap:     1.5rem;
      align-items: stretch;
    }

    /* 170 px : les quatre indicateurs tiennent sur une ligne dès ~740 px de colonne, donc
       sur un portable de 1366 px. En dessous, la grille passe à trois puis deux colonnes
       ÉGALES — jamais une orpheline pleine largeur. */
    .kpi-row    { grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); }

    /* Les hôtes de carte : display:flex pour que la carte remplisse sa cellule, et
       min-width:0 pour qu'un contenu large (un montant, un libellé) ne pousse pas la
       colonne au-delà de son 1fr — c'est ce qui fait déborder une grille. */
    .kpi-cell {
      display:        flex;
      flex-direction: column;
      min-width:      0;
    }
    .kpi-cell    { min-height: 118px; }

    /* daf-metric-card rend toujours la pastille SOUS le montant, sans option. Pour la placer
       sous le libellé, on la sort du flux et on la pose juste sous la ligne du libellé
       (padding 1rem de la tuile + une ligne de libellé), dans l'espace laissé libre à côté
       de l'icône. ::ng-deep car ce bloc vit dans le gabarit du composant de la lib. */
    :host ::ng-deep .kpi-cell--delta-label > div { position: relative; }
    :host ::ng-deep .kpi-cell--delta-label > div > div:nth-child(2) > p + p {
      position: absolute;
      top:      calc(1rem + 1.1rem);
      left:     1rem;
      margin:   0;
      /* La lib pose text-[10px] sur la pastille : deux crans au-dessus. */
      font-size: 12px;
    }

    /* Petite ligne À CÔTÉ du montant (le « / TS » de WIP restant) : le bloc montant +
       petite ligne passe en ligne, aligné sur la ligne de base des chiffres. */
    :host ::ng-deep .kpi-cell--delta-inline > div > div:nth-child(2) {
      display:     flex;
      flex-wrap:   wrap;
      align-items: baseline;
      column-gap:  0.375rem;
    }
    :host ::ng-deep .kpi-cell--delta-inline > div > div:nth-child(2) > p + p {
      margin: 0;
      font-size: 12px;
    }

    /* ── Carrousel des graphiques ──────────────────────────────────────────── */
    /* En-tête en trois colonnes : titre + plage à gauche, puces au centre, Filtres + (i)
       à droite. 1fr | auto | 1fr garde les puces au centre EXACT de la carte, quelle que
       soit la longueur du titre. Sur mobile, les trois s'empilent. */
    .carousel-head {
      display:               grid;
      grid-template-columns: 1fr auto 1fr;
      gap:                   0.75rem 1rem;
      align-items:           center;
    }
    .carousel-title { min-width: 0; }

    /* Carte « Facturé / Dépense » du graphique Dépense (2026-12-22) : vert quand le facturé
       couvre la dépense, rouge sinon, gris sans dépense. */
    .expense-kpi {
      display: flex; flex-direction: column; gap: 0.125rem;
      padding: 0.5rem 0.875rem; border-radius: 0.75rem;
      border: 1px solid var(--color-outline-variant, #E2E8F0);
      background: var(--color-surface-container-lowest, #fff);
      min-width: 9.5rem;
    }
    .expense-kpi__label { font-size: 0.6875rem; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase;
                          color: var(--color-on-surface-variant, #64748B); }
    .expense-kpi__value { align-self: flex-end; font-size: 1.25rem; font-weight: 800; line-height: 1.2;
                          color: var(--color-on-surface, #1E293B); }
    .expense-kpi--good { border-color: #9FD9C4; background: #ECF8F3; }
    .expense-kpi--good .expense-kpi__value { color: #1F8A66; }
    .expense-kpi--bad  { border-color: #F4AAAA; background: #FDF0F0; }
    .expense-kpi--bad  .expense-kpi__value { color: #C23B3B; }
    .carousel-nav, .carousel-actions {
      display:     flex;
      flex-wrap:   wrap;
      gap:         0.5rem;
      align-items: center;
    }
    .carousel-actions { justify-content: flex-end; }

    /* Le (i) du graphique : même rendu que celui de daf-section-card, mais à côté de
       Filtres, pour que les puces restent la première ligne de la carte. */
    .chart-help-btn {
      display:         inline-flex;
      align-items:     center;
      justify-content: center;
      width:           20px;
      height:          20px;
      border:          0;
      border-radius:   9999px;
      background:      transparent;
      color:           var(--color-outline, #74777d);
      cursor:          help;
    }
    .chart-help-btn:hover, .chart-help-btn:focus-visible {
      color:   var(--color-tertiary, #00a389);
      outline: none;
    }
    .chart-help-btn .material-symbols-outlined { font-size: 20px; line-height: 1; }

    /* Une seule diapositive rendue ; elle entre en glissant depuis le côté d'où l'on vient.
       overflow-x:clip et non hidden : seul l'axe horizontal est coupé (le glissement), la
       pastille de la plus haute barre peut toujours déborder vers le haut. */
    .carousel-viewport {
      overflow-x:   clip;
      touch-action: pan-y;
    }
    .carousel-slide {
      display:        flex;
      flex-direction: column;
      gap:            1rem;
      animation:      chart-slide-in 300ms cubic-bezier(0.16, 1, 0.3, 1);
    }
    .carousel-slide--back { animation-name: chart-slide-in-back; }
    @keyframes chart-slide-in {
      from { opacity: 0; transform: translateX(32px); }
      to   { opacity: 1; transform: none; }
    }
    @keyframes chart-slide-in-back {
      from { opacity: 0; transform: translateX(-32px); }
      to   { opacity: 1; transform: none; }
    }
    @media (prefers-reduced-motion: reduce) {
      .carousel-slide { animation: none; }
    }


    /* Rechargement après un changement de filtre : on garde les barres précédentes,
       atténuées, plutôt que de les remplacer par un squelette qui ferait sauter la carte. */
    /* Place de l'axe de droite (%) de la courbe Résultat. */
    .chart-plot--line { padding-right: 2.75rem; }
    .chart-plot--loading {
      opacity:    0.5;
      transition: opacity 150ms ease;
    }

    /* ── Le tracé du graphique ─────────────────────────────────────────────── */
    /* Toute la largeur de la carte, quel que soit le nombre de barres (demande du
       2026-10-27 : l'ancien plafond par nombre de barres laissait la carte à moitié vide). */
    /* padding-top : la pastille de la plus haute barre s'affiche au-dessus d'elle ; sans
       cette marge elle était coupée par le bord de la carte. */
    /* 3rem au-dessus : place pour 3 montants empilés au-dessus de la plus haute barre (ChartValuesDirective). */
    .chart-plot { width: 100%; padding-top: 3rem; }
    /* Couleurs des graphiques (demande du 2026-12-15) : WIP bleu, facturation orange, paiement
       vert, en teintes pleines pastel (celles de la lib : vert #6CC3AB, orange #F5A962) et un bleu du
       même ton ; les parts TS dans une teinte plus soutenue. La lib peint ses barres et sa légende avec ces variables
       (bg-chart-pending = var(--color-chart-pending)…) : on ne les redéfinit qu'ici, le reste de
       l'application garde les siennes. Variantes choisies pour que le montant s'écrive en foncé
       (INSIDE_TEXT de la lib : text-on-surface), lisible sur ces teintes claires.
         pending  → WIP (#8CC0EB)          refused → TS WIP (#4A86D4)
         warning  → Facturé WIP (#F5A962)  tertiary → Facturé TS WIP (#E08A3C)
         success  → Encaissé (#6CC3AB) */
    .chart-plot {
      --color-chart-pending: #8CC0EB;
      --color-chart-refused: #4A86D4;
      --color-warning:       #F5A962;
      --color-tertiary:      #E08A3C;
      --color-chart-success: #6CC3AB;
      /* Dépense (coût interne, 2026-12-22) : rouge pastel, montant écrit en foncé. */
      --color-danger:        #F4AAAA;
      /* Dépense externe (factures sous-traitants) : rouge plus soutenu, comme les parts TS. */
      --color-secondary:     #E07B7B;
    }
    /* Largeur de colonne plafonnée (demande du 2026-12-15) : avec peu de périodes, chaque
       barre prenait toute la largeur et devenait énorme. Chaque colonne (barre + son libellé
       d'axe) vaut au plus sa taille d'une vue sur 12 mois, et les colonnes restent serrées
       avec l'écart d'origine de la lib (gap-2) ; avec beaucoup de périodes elles rétrécissent
       comme avant. Avec peu de périodes, elles s'élargissent jusqu'à --chart-col-max
       (chartColMax). La lib n'a pas d'option de largeur, d'où ::ng-deep. */
    /* Montants des barres groupées (graphique combiné) écrits à l'horizontale (demande du
       2026-12-15) : la lib les écrit de bas en haut ([writing-mode:vertical-rl] rotate-180). Sans la
       rotation, l'écart se met sous le texte (au-dessus de la barre) ou au-dessus (dans la barre). */
    .chart-plot ::ng-deep span[class*="vertical-rl"] {
      writing-mode: horizontal-tb; rotate: none; padding: 0 0 0.25rem;
    }
    .chart-plot ::ng-deep span[class*="vertical-rl"][class*="translate-y-full"] { padding: 0.25rem 0 0; }
    /* Écart entre les barres et entre leurs libellés d'axe, réglé par --chart-gap (chartColGap). */
    .chart-plot ::ng-deep div[role="img"],
    .chart-plot ::ng-deep div[role="img"] + div[aria-hidden="true"] { column-gap: var(--chart-gap, 0.5rem); }
    .chart-plot ::ng-deep .group\\/bar.flex-1,
    .chart-plot ::ng-deep div[role="img"] + div[aria-hidden="true"] > span {
      flex: 1 1 var(--chart-col-w, 5rem); max-width: var(--chart-col-max, var(--chart-col-w, 5rem));
    }
    /* Libellé de l'axe sur deux lignes : le mois, puis l'année (voir bucketShortLabel). */
    .chart-plot ::ng-deep div[role="img"] + div[aria-hidden="true"] > span { white-space: pre-line; line-height: 1.3; }

    /* Tableau sous le graphique (.chart-table) : pas de hauteur max ni de défilement propre : la pagination borne déjà le tableau, et
       un second défilement doublait celui de daf-data-table. */

    /* ── Portable et en dessous ────────────────────────────────────────────── */
    /* 1400 px : la fenêtre d'un portable moins la barre latérale de 256 px et les marges
       du shell, c'est ~1050 px de contenu. On resserre la gouttière et la colonne gauche
       pour rendre cette largeur au graphique et aux tableaux. */
    @media (max-width: 1400px) {
      .detail-split { gap: 1.5rem; }
      .detail-aside { min-width: 300px; max-width: 360px; }
    }

    /* En dessous de ~1150 px il n'y a plus de place pour deux colonnes : la carte
       d'informations passe pleine largeur au-dessus du reste, et son sticky n'a plus de
       sens (elle serait collée en haut devant le contenu qu'on lit). */
    @media (max-width: 1150px) {
      .detail-aside {
        flex:      1 1 100%;
        max-width: none;
        min-width: 0;
      }
      .detail-aside > div { position: static !important; }
    }

    @media (max-width: 640px) {
      .kpi-row, .bottom-row { gap: 1rem; }
      .carousel-head    { grid-template-columns: 1fr; }
      .carousel-actions { justify-content: flex-start; }
    }

    /* ══ PANNEAU DE DÉTAILS (colonne gauche) ════════════════════════════════
       Toutes les couleurs viennent des jetons de la lib, avec un repli en dur
       pour le cas où la feuille de la lib n'est pas encore chargée.

       Pourquoi des styles de COMPOSANT et pas des classes utilitaires : cette
       maquette demande des tailles que l'échelle de la lib ne porte pas (9 px
       pour les micro-libellés, 10,5 px pour les rôles, 12,5 px pour les
       valeurs) et un interlettrage précis. Les écrire en classes Tailwind
       arbitraires («text-[12.5px]«, «tracking-[.14em]«) les ferait dépendre du
       scan de l'app consommatrice — l'encadré en tête du gabarit explique
       pourquoi c'est un piège dans un remote. Les styles de composant, eux,
       sont compilés avec le composant et voyagent avec lui.
       ═════════════════════════════════════════════════════════════════════ */

    .dp {
      display:        flex;
      flex-direction: column;
      gap:            12px;
    }

    /* La SURFACE (fond, bordure, rayon, survol) vient de « daf-section-card », comme
       partout ailleurs sur la page — ce conteneur ne fait que la colonne de blocs et
       leurs séparateurs. La refaire en dur ici donnait deux cartes qui ne réagissaient
       pas au survol comme leurs voisines. */
    .dp-card {
      display:        flex;
      flex-direction: column;
    }

    .dp-block {
      display:        flex;
      flex-direction: column;
      gap:            8px;
      padding:        14px 16px;
    }

    .dp-block__head {
      display:         flex;
      align-items:     center;
      justify-content: space-between;
      gap:             8px;
    }

    /* LE style de libellé du panneau — il n'y en a pas d'autre. Toute autre taille
       ou graisse pour un libellé de section rouvrirait la hiérarchie floue que
       cette refonte supprime. */
    .dp-label {
      margin:         0;
      font-size:      9px;
      font-weight:    700;
      letter-spacing: .14em;
      text-transform: uppercase;
      color:          var(--color-on-surface-variant, #44474c);
    }

    .dp-count {
      font-size:   10.5px;
      font-weight: 700;
      color:       var(--color-on-surface-variant, #44474c);
    }

    /* 1 px = séparateur interne (Client → Contrat) ; 2 px = séparateur de section
       majeure (Contrat → Managers → Contacts). C'est le trait qui porte le
       groupement, pas le blanc : dans 300 px de large, doubler les marges pour
       séparer coûte un écran de haut. */
    .dp-rule {
      height:     1px;
      background: var(--color-outline-variant, #c5c6cd);
      opacity:    .55;
    }
    .dp-rule--major { height: 2px; opacity: .4; }

    /* ── Bloc Client ──────────────────────────────────────────────────────── */
    .dp-client {
      display:         flex;
      align-items:     baseline;
      justify-content: space-between;
      gap:             8px;
      min-width:       0;
    }
    .dp-client__name {
      flex:          1 1 auto;
      min-width:     0;
      font-size:     16px;
      font-weight:   600;
      color:         var(--color-on-surface, #191c1e);
      /* Un nom long passe à la ligne au lieu d'être coupé par « … ». */
      white-space:   normal;
      overflow-wrap: anywhere;
    }
    .dp-client__meta {
      flex-shrink: 0;
      font-size:   11px;
      color:       var(--color-on-surface-variant, #44474c);
    }

    /* « CLIENT » + pastille du type de client, sur une ligne. */
    .dp-client__label-row {
      display:     flex;
      align-items: center;
      gap:         .5rem;
    }
    .dp-client-type {
      display:        inline-flex;
      align-items:    center;
      gap:            .2rem;
      padding:        .125rem .5rem;
      border-radius:  9999px;
      font-size:      10px;
      font-weight:    700;
      letter-spacing: .02em;
      background:     var(--color-surface-container, #eceef0);
      color:          var(--color-on-surface-variant, #44474c);
    }
    .dp-client-type .material-symbols-outlined { font-size: 12px; }
    .dp-client-type--group {
      background: color-mix(in srgb, var(--color-tertiary, #00c1ad) 15%, transparent);
      color:      var(--color-tertiary, #00c1ad);
    }

    /* Méta (entité · devise), sur la même ligne de base que le nom du client. */
    .dp-client__actions {
      flex-shrink: 0;
      display:     inline-flex;
      align-items: center;
      gap:         4px;
    }

    /* «nowrap« : la période est une unité de lecture, la couper autour de la flèche
       donnerait « 01 sept. 2026 → » sur une ligne et la fin sur la suivante. */
    .dp-period {
      margin:      0;
      font-size:   11px;
      color:       var(--color-on-surface-variant, #44474c);
      white-space: nowrap;
    }

    /* ── Bloc Contrat : deux colonnes, une paire par ligne ────────────────── */
    .dp-rows { margin: 0; }

    .dp-row {
      display:         flex;
      align-items:     baseline;
      justify-content: space-between;
      gap:             12px;
      padding:         6px 0;
      border-bottom:   1px solid var(--color-outline-variant, #c5c6cd);
    }
    /* Le filet de la dernière ligne doublerait le séparateur de section juste en
       dessous. */
    .dp-row--last { border-bottom: 0; padding-bottom: 0; }
    .dp-row--no-divider { border-bottom: 0; padding-bottom: 0; }

    .dp-row__key {
      margin:    0;
      font-size: 12px;
      color:     var(--color-on-surface-variant, #44474c);
    }
    .dp-row__val {
      margin:      0;
      font-size:   12.5px;
      font-weight: 600;
      color:       var(--color-on-surface, #191c1e);
      text-align:  right;
    }

    /* État « Budget validé » : point + texte. Le texte reste la source, le point
       n'est qu'un renfort — d'où «aria-hidden« sur le point dans le gabarit. */
    .dp-flag {
      display:     inline-flex;
      align-items: center;
      gap:         6px;
      font-weight: 600;
      color:       var(--color-on-surface-variant, #44474c);
    }
    .dp-flag__dot {
      width:         6px;
      height:        6px;
      border-radius: 50%;
      background:    var(--color-outline, #75777d);
      flex-shrink:   0;
    }
    .dp-flag--ok            { color: var(--color-tertiary, #00c1ad); }
    .dp-flag--ok .dp-flag__dot { background: var(--color-tertiary, #00c1ad); }

    /* ── Managers et contacts ─────────────────────────────────────────────── */
    .dp-people {
      list-style: none;
      margin:     0;
      padding:    0;
      display:        flex;
      flex-direction: column;
      gap:            10px;
    }

    .dp-person {
      display:     flex;
      align-items: flex-start;
      gap:         8px;
      min-width:   0;
    }


    .dp-person__body { min-width: 0; flex: 1 1 auto; }

    .dp-person__top {
      display:         flex;
      align-items:     baseline;
      justify-content: space-between;
      gap:             8px;
      min-width:       0;
    }
    .dp-person__name {
      min-width:     0;
      font-size:     12.5px;
      font-weight:   600;
      color:         var(--color-on-surface, #191c1e);
      white-space:   nowrap;
      overflow:      hidden;
      text-overflow: ellipsis;
    }
    /* Deux lignes au plus : « Responsable Génie Civil · Études · Structure » ne
       tient pas sur une, et le tronquer à une ligne n'en laisserait que le rôle. */
    .dp-person__role {
      display:            -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow:           hidden;
      font-size:          10.5px;
      line-height:        1.35;
      color:              var(--color-on-surface-variant, #44474c);
    }

    .dp-contact { min-width: 0; }
    .dp-contact__top {
      display:     flex;
      align-items: center;
      gap:         6px;
      min-width:   0;
    }
    .dp-contact__name {
      min-width:     0;
      font-size:     12.5px;
      font-weight:   600;
      color:         var(--color-on-surface, #191c1e);
      white-space:   nowrap;
      overflow:      hidden;
      text-overflow: ellipsis;
    }
    .dp-contact__mail {
      display:       block;
      font-size:     11px;
      color:         var(--color-on-surface-variant, #44474c);
      white-space:   nowrap;
      overflow:      hidden;
      text-overflow: ellipsis;
    }

    /* Angles droits, contrairement aux pastilles arrondies du reste de la page :
       ce n'est pas un badge de statut mais une étiquette accolée au nom. */
    .dp-tag {
      flex-shrink:     0;
      padding:         1px 4px;
      font-size:       8.5px;
      font-weight:     700;
      letter-spacing:  .1em;
      text-transform:  uppercase;
      color:           var(--color-on-tertiary-container, #00786b);
      background:      var(--color-tertiary-container, #d7f7f2);
    }

    .dp-notes {
      margin:      0;
      font-size:   11.5px;
      line-height: 1.5;
      white-space: pre-wrap;
      color:       var(--color-on-surface-variant, #44474c);
    }

    /* Sous le point de repli de la colonne, les deux cartes passent pleine largeur
       dans le MÊME ordre — « Actions rapides » reste après « Détails ». Rien à
       faire : «.dp« est déjà une colonne et «.detail-aside« s'étire (cf. la media
       query à 1150 px ci-dessus). Seule la gouttière se resserre. */
    @media (max-width: 640px) {
      .dp { gap: 10px; }
      .dp-block { padding: 12px 14px; }
    }
  `],
})
export class AffaireDetailComponent implements OnInit {
  // Bound from route param via withComponentInputBinding()
  id = input<string>();

  private readonly svc       = inject(AffaireService);
  private readonly depenseSvc = inject(DepenseService);
  private readonly wizardSvc = inject(AffaireWizardService);
  private readonly store     = inject(UserStore);
  private readonly router    = inject(Router);
  private readonly route     = inject(ActivatedRoute);
  private readonly currencyContext = inject(CurrencyContextService);
  private readonly translate = inject(TranslateService);
  private readonly exportSvc = inject(ExportService);
  /** Export Excel en cours (TS, factures ou paiements) — grise les boutons d'export. */
  readonly exporting = signal(false);
  private readonly currency  = inject(DisplayCurrencyPipe);
  private readonly modals    = inject(ModalService);
  private readonly toast     = inject(ToastService);
  private readonly avatarSvc = inject(EmployeeAvatarService);
  private readonly contactSvc = inject(ClientContactService);
  private readonly typeLabels = inject(InvoiceTypeLabels);

  private readonly rowDetailTpl   = viewChild.required<TemplateRef<unknown>>('rowDetailTpl');
  private readonly statutTpl      = viewChild.required<TemplateRef<unknown>>('statutTpl');
  private readonly tsValidationTpl = viewChild.required<TemplateRef<unknown>>('tsValidationTpl');
  private readonly expensesTpl    = viewChild.required<TemplateRef<unknown>>('expensesTpl');
  private readonly tsDeleteTpl    = viewChild.required<TemplateRef<unknown>>('tsDeleteTpl');
  private readonly tsHistoryTpl   = viewChild.required<TemplateRef<unknown>>('tsHistoryTpl');
  private readonly tsViewTpl      = viewChild.required<TemplateRef<unknown>>('tsViewTpl');
  /** Onglet Sous-traitance (présent seulement quand il est actif) : son lot ouvert va au fil d'Ariane. */
  private readonly ostTab         = viewChild(AffaireOstComponent);
  /** Le formulaire de frais remboursable : la modale délègue Confirmer / Annuler à ses méthodes. */
  private readonly expenseForm    = viewChild<ExpenseFormComponent>('expenseForm');
  private readonly paymentModal   = viewChild<PaymentModalComponent>('paymentModal');
  private tsFormModalRef: { close: () => void } | null = null;

  affaire  = signal<AffaireDetail | null>(null);
  /** Libellés INVOICE_TYPE (/finance/admin) du pays de l'affaire — onglet Factures. */
  private readonly loadInvoiceTypes = effect(() => this.typeLabels.ensure([this.affaire()?.paysId]));
  raf      = signal<RafDetailsDto | null>(null);
  kpis     = signal<AffaireKpisDto | null>(null);
  tsList   = signal<TsDto[]>([]);
  /** TS supprimés logiquement — chargés seulement quand « Afficher les TS supprimés » est coché. */
  tsDeletedList = signal<TsDto[]>([]);
  invoices = signal<AffaireInvoiceItem[]>([]);
  /** Brouillons supprimés (V129) — chargés seulement quand « Afficher les brouillons
   * supprimés » est coché ; archive en lecture seule, sans restauration. */
  invoiceDeletedList  = signal<AffaireInvoiceItem[]>([]);
  invoiceShowDeleted  = signal(false);
  // Paiements supprimés (V131) — affichés avec la case « Afficher les paiements supprimés ».
  paymentDeletedList  = signal<AffairePaymentItem[]>([]);
  paymentShowDeleted  = signal(false);
  payments = signal<AffairePaymentItem[]>([]);
  /** Contacts client rattachés à cette affaire — voir loadContacts. */
  contacts = signal<AffaireContactDto[]>([]);
  /** Photos RH de l'équipe, par user id. Vide = initiales, ce qui est un état normal. */
  avatars  = signal<Map<number, EmployeeAvatar>>(new Map());

  /** Whole-page skeleton on the very first load only (§5) — a re-fetch keeps the page. */
  firstLoad   = signal(true);
  error       = signal<string | null>(null);
  actionError = signal<string | null>(null);
  /** Error surfaced *inside* an open modal, where the page banner isn't visible. */
  modalError  = signal<string | null>(null);

  /** Adossé au paramètre d'URL — voir tabParam : survit au rechargement et au précédent. */
  activeTab          = tabParam(computed(() => this.tabs().map(t => t.id)), 'overview');
  activityDrawerOpen = signal(false);
  /** Panneau « Activité » (journal affaire_events, ex-onglet « Historique »). */
  activityLogOpen    = signal(false);
  budgetLoading      = signal(false);
  // La création / modification d'un TS n'est plus une modale : c'est une page
  // (affaires/:id/ts/new, affaires/:id/ts/:tsId/edit) — voir goToNewTs / goToEditTs.

  // Statut modal
  targetStatut = signal('');
  motif        = signal('');

  // TS validation modal
  private tsValidationTarget = signal<{ ts: TsDto; step: 'technique' | 'commerciale' } | null>(null);
  tsNotes = signal('');

  // Annulation d'un TS (statut ANNULE, avec motif) — la suppression logique (is_deleted)
  // passe par confirmTsDelete, sans motif.
  private tsDeleteTarget = signal<TsDto | null>(null);
  tsDeleteMotif = signal('');

  // Fenêtre « Consulter » d'un TS : onglets Détails / Historique
  readonly tsHistory        = signal<TsHistoryEntry[]>([]);
  readonly tsHistoryLoading = signal(false);

  // Row detail modal
  private modalRowState = signal<RowDetail | null>(null);
  readonly modalRow = this.modalRowState.asReadonly();

  // Filtres de tableaux
  tsSearch      = signal('');
  tsStatut      = signal<string[]>([]);
  /** Jour ou plage [début, fin] de création du TS (`createdAt`), ou null. */
  tsCreatedRange = signal<Date[] | null>(null);
  /** Montant estimé minimum, saisi en texte ('' = pas de borne). */
  tsAmountMin   = signal('');
  /** Montant estimé maximum, saisi en texte ('' = pas de borne). */
  tsAmountMax   = signal('');
  /** Ajoute au tableau les TS supprimés (badge « Supprimé », colonne « Supprimé le »). */
  tsShowDeleted = signal(false);
  invoiceSearch = signal('');
  invoiceStatut = signal<string[]>([]);
  /** Types de facture (`invoiceType`), [] = tous. */
  invoiceType   = signal<string[]>([]);
  /** Jour ou plage [début, fin] d'émission (`dateEmission`), ou null. */
  invoiceEmittedRange = signal<Date[] | null>(null);
  /** Échéance dépassée et facture non soldée (hors SETTLED_INVOICE_STATUTS). */
  invoiceOverdueOnly = signal(false);
  paymentSearch = signal('');
  paymentMethod = signal<string[]>([]);
  /** Jour ou plage [début, fin] de règlement (`paymentDate`), ou null. */
  paymentDateRange = signal<Date[] | null>(null);
  /** Montant réglé minimum, saisi en texte ('' = pas de borne). */
  paymentAmountMin = signal('');
  /** Montant réglé maximum, saisi en texte ('' = pas de borne). */
  paymentAmountMax = signal('');

  get numId(): number { return Number(this.id()); }

  // ═══ En-tête ══════════════════════════════════════════════════════════════

  /**
   * La devise de l'affaire, ou à défaut celle par défaut du pays (`pays_ref.devise` —
   * EUR pour la Tunisie, USD pour l'Égypte, etc.), jamais une constante codée en dur :
   * un pays sans devise explicite sur l'affaire ne doit pas retomber sur celle d'un autre.
   */
  readonly affaireDevise = computed(() => {
    const explicit = this.affaire()?.devise;
    if (explicit) return explicit;
    const p = this.paysList().find(p => p.id === this.affaire()?.paysId);
    return p?.devise || this.currencyContext.defaultCurrency() || 'EUR';
  });

  /**
   * Le libellé lisible d'un code technique (`ENUMS.<domaine>.<code>`).
   *
   * La page affichait ses énumérations brutes — `EN_ATTENTE_RF`, `CREDIT_NOTED`,
   * `BANK_TRANSFER` — ou passait par des tables locales aux couleurs en dur. Tout
   * converge maintenant vers `shared/enum-labels`, donc un statut se lit pareil dans un
   * tableau, une pastille et un export.
   */
  private enumText(domain: string, code: string | null | undefined): string {
    return enumLabel(this.translate, domain, code);
  }

  /** Type de facture : libellé de la liste paramétrée dans /finance/admin. */
  private invoiceTypeText(code: string | null | undefined): string {
    return this.typeLabels.label(code, this.affaire()?.paysId);
  }

  /** Clé du type de facture d'une ligne : le code configurable (invoice_type_id) ; à défaut,
   * un avoir garde son marqueur CREDIT_NOTE pour rester reconnaissable. */
  private invoiceTypeKey(inv: AffaireInvoiceItem): string | null {
    return inv.invoiceTypeCode || (inv.invoiceType === 'CREDIT_NOTE' ? inv.invoiceType : null);
  }

  /** Libellé affiché dans la colonne « Type de facture ». */
  private invoiceTypeDisplay(inv: AffaireInvoiceItem): string {
    const key = this.invoiceTypeKey(inv);
    return key ? this.invoiceTypeText(key) : '—';
  }

  /**
   * Le pays de l'affaire. La fiche ne reçoit qu'un `paysId` ; le référentiel est chargé
   * une fois et mémorisé pour la session par le service, donc l'afficher ici ne coûte
   * aucun appel supplémentaire quand on vient de la liste.
   */
  private readonly paysList = signal<PaysRefDto[]>([]);
  readonly paysLabel = computed(() => {
    const p = this.paysList().find(p => p.id === this.affaire()?.paysId);
    return p ? paysLabel(p, this.translate.currentLang()) : '—';
  });

  readonly headerSubtitle = computed(() => {
    const a = this.affaire();
    if (!a) return '';
    return [a.reference, a.clientName].filter(Boolean).join(' · ');
  });

  readonly headerBadges = computed<PageHeaderBadge[]>(() => {
    const a = this.affaire();
    if (!a) return [];
    this.translate.currentLang();

    const badges: PageHeaderBadge[] = [{
      label:   this.translate.instant(STATUT_LABELS[a.statut] ?? a.statut),
      variant: STATUT_BADGE_VARIANT[a.statut] ?? 'neutral',
      dot:     true,
    }];

    const health = this.healthState();
    badges.push({ label: this.translate.instant(health.labelKey), variant: health.variant });

    if (!a.budgetValide) {
      badges.push({
        label:   this.translate.instant('AFFAIRES.DETAIL.BUDGET_NOT_VALIDATED'),
        variant: 'warning',
      });
    }

    if (a.origin === 'DOC360') {
      badges.push({ label: this.translate.instant('AFFAIRES.DETAIL.ORIGIN.DOC360'), variant: 'teal' });
    } else if (a.origin === 'INTERCO') {
      badges.push({ label: this.translate.instant('AFFAIRES.DETAIL.ORIGIN.INTERCO'), variant: 'secondary' });
    }

    // Pas de pastille d'alerte RAF ici : depuis la 4.18.0 le rappel est porté par
    // `DrawerConfig.signal`, donc par l'onglet qui ouvre le panneau où vit l'alerte.
    // Le doubler sur le titre ferait deux marqueurs pour une seule condition.
    return badges;
  });

  /**
   * Le fil « Affaires » est un vrai lien, et rien n'écoute `(breadcrumbNavigate)`.
   *
   * C'est ce qui clochait : la lib rend un `<a routerLink>` **et** émet
   * `breadcrumbNavigate` au clic. Avec les deux branchés, le lien allait bien sur la
   * liste puis le handler renavigait — et il pointait `['../..']`, soit `/finance`. La
   * seconde navigation gagnait, donc le fil ramenait à l'accueil du module.
   *
   * `['..']` relatif plutôt que `/finance/affaires` absolu : la route de détail est
   * `affaires/:id`, donc `..` EST la liste, et ça reste juste quand l'app est servie
   * seule sur son port (les routes sont alors à la racine, pas sous `/finance`) —
   * c'est aussi la convention du reste de la page (`['../../invoicing']`, etc.).
   * Le dernier fil n'est jamais un lien côté lib, il n'y a rien à traiter pour lui.
   */
  readonly breadcrumbs = computed<NavCrumb[]>(() => {
    this.translate.currentLang();
    // Fil d'Ariane qui suit les onglets (demande du 2026-12-15) : Affaires › référence ›
    // onglet choisi › lot de sous-traitance ouvert. Les fils intermédiaires ramènent à la
    // vue d'ensemble, à l'onglet, sans lien : c'est onBreadcrumb qui agit.
    const ref = this.affaire()?.reference ?? '';
    const tab = this.activeTab();
    const current: NavCrumb[] = [{ label: ref }];
    if (tab !== 'overview') {
      current[0].nav = 'overview';
      const tabLabel = this.tabs().find(t => t.id === tab)?.label ?? tab;
      const ost = tab === 'sous-traitance' ? this.ostTab()?.selected() : null;
      current.push(ost ? { label: tabLabel, nav: 'tab' } : { label: tabLabel });
      if (ost) current.push({ label: ost.ordre.referenceOst });
    }

    // Arrivée depuis une facture (`goToAffaire` / sous-titre de la fiche facture) : le fil
    // part de cette facture, et y ramène sur l'onglet qu'on avait quitté.
    const from = this.fromParams();
    const fromInvoice = from.get('fromInvoice');
    if (fromInvoice) {
      return [
        { label: this.translate.instant('INVOICING.DETAIL.BACK'), link: ['../../invoicing'] },
        {
          label: from.get('fromInvoiceNo') ?? this.translate.instant('INVOICING.DETAIL.DRAFT_TITLE'),
          link: ['../../invoicing', fromInvoice],
          queryParams: from.get('fromTab') ? { tab: from.get('fromTab') } : undefined,
        },
        ...current,
      ];
    }

    return [
      { label: this.translate.instant('AFFAIRES.DETAIL.BACK_TO_LIST'), link: ['..'] },
      ...current,
    ];
  });

  /** Clic sur un fil intermédiaire sans lien : vue d'ensemble, ou retour à la liste de l'onglet. */
  onBreadcrumb(crumb: NavCrumb): void {
    if (crumb.nav === 'overview') this.activeTab.set('overview');
    else if (crumb.nav === 'tab') this.ostTab()?.selected.set(null);
  }

  private readonly fromParams = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });

  // ═══ Centre d'actions ═════════════════════════════════════════════════════
  //
  // Trois niveaux de hiérarchie, trois traitements visuels — et non cinq boutons de
  // même poids comme avant, où « Statut » criait aussi fort que « Nouvelle facture » :
  //
  //   1. Émettre une facture      → appel à l'action pleine largeur, teinté marque
  //   2. Saisir temps / frais     → deux tuiles `daf-card` identiques, surface claire
  //   3. Modifier / Statut        → rangée de pied discrète, sous un filet
  //
  // Le libellé de l'étape 1 reste « Nouvelle facture » : c'est le vocabulaire du module
  // Facturation, le renommer ici désaccorderait la fiche et l'écran d'arrivée.

  /** Libellé de l'action de modification — un brouillon se « complète », il ne se corrige pas. */
  readonly editLabel = computed(() => {
    this.translate.currentLang();
    return this.translate.instant(this.affaire()?.statut === 'DRAFT'
      ? 'AFFAIRES.DETAIL.SIDEBAR.COMPLETE_DRAFT_BTN'
      : 'AFFAIRES.DETAIL.ACTIONS.EDIT_LONG');
  });


  /**
   * L'action principale : `variant: 'primary'` (la teinte marque), `size: 'lg'` et
   * `fullWidth`. La flèche de fin porte l'affordance « ça mène ailleurs » — cliquer
   * quitte la fiche pour l'écran Facturation ; la lib l'anime déjà au survol.
   */
  readonly newInvoiceOptions = computed<ButtonOptions>(() => {
    this.translate.currentLang();
    return {
      variant:   'primary',
      size:      'lg',
      fullWidth: true,
      iconStart: 'receipt',
      iconEnd:   'arrow_forward',
      label:     this.translate.instant('AFFAIRES.DETAIL.SIDEBAR.NEW_INVOICE'),
    };
  });

  /**
   * Les deux actions opérationnelles : mêmes options à l'icône et au libellé près, donc
   * même hauteur et même poids visuel. `size: 'sm'` contre le `lg` de l'action principale,
   * et `variant: 'secondary'` contre `primary` : l'écart de hiérarchie tient aux deux
   * échelons de la lib, sans style maison.
   *
   * `fullWidth` : la largeur vient de la cellule de grille, sinon deux libellés de
   * longueurs différentes donnent deux boutons de largeurs différentes sur la même ligne.
   */
  /**
   * Le bouton disait « Saisir du temps » avec une icône d'horloge, mais il ouvre la page
   * « Nouveau TS » et il est gardé par `FACT_CREATE_TS` : il crée un TRAVAIL
   * SUPPLÉMENTAIRE, pas une saisie de temps. Le libellé et l'icône disaient donc une
   * fonctionnalité qui n'existe pas sur cette fiche. Il reprend maintenant le libellé
   * déjà employé partout ailleurs pour la même action (`ACTIONS.NEW_TS`).
   */
  readonly tsButtonOptions = computed<ButtonOptions>(() => {
    this.translate.currentLang();
    return {
      variant:   'secondary',
      size:      'sm',
      fullWidth: true,
      iconStart: 'post_add',
      label:     this.translate.instant('AFFAIRES.DETAIL.ACTIONS.NEW_TS'),
    };
  });

  /**
   * « Ajouter des frais ». Sans garde de permission : le panneau ouvert applique déjà les
   * siennes, et RMB n'étant plus un mode de facturation, l'action doit être proposée sur
   * toute affaire — pas seulement sur celles qui portaient ce mode.
   */
  readonly expenseButtonOptions = computed<ButtonOptions>(() => {
    this.translate.currentLang();
    return {
      variant:   'secondary',
      size:      'sm',
      fullWidth: true,
      iconStart: 'receipt_long',
      label:     this.translate.instant('AFFAIRES.DETAIL.ACTIONS.EXPENSES_TITLE'),
    };
  });

  readonly validateBudgetOptions = computed<ButtonOptions>(() => ({
    variant:   'primary',
    size:      'sm',
    fullWidth: true,
    iconStart: 'verified',
    label:     this.translate.instant('AFFAIRES.DETAIL.ACTIONS.VALIDATE_BUDGET'),
    loading:   this.budgetLoading(),
  }));

  /**
   * La pastille de statut de la rangée de pied. Même variante et même point coloré que la
   * pastille de l'en-tête de page : c'est le même statut, il ne peut pas se présenter de
   * deux façons sur la même page.
   */
  readonly statusChipOptions = computed<BadgeOptions>(() => ({
    variant: STATUT_BADGE_VARIANT[this.affaire()?.statut ?? ''] ?? 'neutral',
    size:    'sm',
    dot:     true,
  }));

  readonly statusChipLabel = computed(() => {
    this.translate.currentLang();
    const s = this.affaire()?.statut ?? '';
    return this.translate.instant(STATUT_LABELS[s] ?? s);
  });

  /** Aucune transition possible = rien à ouvrir : la rangée montre le statut sans être cliquable. */
  readonly canChangeStatus = computed(() => this.availableTransitions().length > 0);


  // ═══ Colonne identité ═════════════════════════════════════════════════════

  /**
   * La ligne discrète en regard du nom du client : entité propriétaire et devise.
   *
   * Ces deux données étaient deux cases de la grille 2 × N, au même poids visuel que le
   * budget ou le mode de facturation. Ce sont des données de CONTEXTE — on ne vient pas
   * les lire, on veut juste les avoir sous les yeux — d'où leur place en méta du client
   * plutôt qu'en ligne à part entière.
   */
  readonly clientMeta = computed(() =>
    `${this.entiteMere()} · ${this.affaireDevise()}`);

  /**
   * La période en UNE ligne compacte, mois abrégés : « 01 sept. 2026 → 28 févr. 2029 ».
   *
   * `formatDate` (mois en entier) donnait « 01 septembre 2026 — 28 février 2029 », qui
   * ne tient pas dans 300 px et se repliait sur deux lignes en cassant autour du tiret.
   */
  readonly periodLine = computed(() => {
    const a = this.affaire();
    if (!a) return '';
    return `${this.formatDateShort(a.dateDebut)} → ${this.formatDateShort(a.dateFin)}`;
  });

  /**
   * TOUS les responsables de l'affaire, une entrée par personne — le bloc « Managers »
   * de la carte d'informations.
   *
   * La fiche n'affichait que `responsableFullName`, la colonne de compatibilité qui ne
   * désigne que le responsable principal : une affaire à quatre responsables se lisait
   * comme une affaire à un seul, alors que `affaire_responsables` les porte tous.
   */
  readonly responsables = computed<ResponsableEntry[]>(() => {
    const a = this.affaire();
    if (!a) return [];

    const rows = a.responsables ?? [];
    // Affaire créée hors assistant (ou avant V18) : aucune ligne de jointure, mais un
    // responsable principal quand même — `distinctResponsables` gère ce repli.
    if (!rows.length) {
      return distinctResponsables(a).map(r => ({
        userId: r.userId, fullName: r.fullName, detail: '', budget: '',
      }));
    }

    const devise = this.affaireDevise();
    const byUser = new Map<number, { entry: ResponsableEntry; parts: Set<string>; total: number | null }>();

    for (const r of rows) {
      let acc = byUser.get(r.userId);
      if (!acc) {
        acc = {
          entry: { userId: r.userId, fullName: r.fullName, detail: '', budget: '' },
          parts: new Set<string>(),
          total: null,
        };
        byUser.set(r.userId, acc);
      }
      for (const part of [r.role, r.activiteLabel, r.disciplineLabel]) {
        if (part) acc.parts.add(part);
      }
      if (r.budgetAllocation != null) acc.total = (acc.total ?? 0) + r.budgetAllocation;
    }

    return [...byUser.values()].map(({ entry, parts, total }) => ({
      ...entry,
      detail: [...parts].join(' · '),
      budget: total != null ? this.currency.transform(total, devise, 'stock') : '',
    }));
  });

  /**
   * L'entité PROPRIÉTAIRE réelle de l'affaire, résolue depuis `arxEntities` — remplace
   * l'ancien `ARX ${pays}` qui n'était qu'une concaténation de texte, sans aucune donnée
   * réelle derrière : n'importe quel pays d'affaire produisait un libellé plausible.
   *
   * Repli sur `paysList` (liste COMPLÈTE, non filtrée ARX) via `this.paysLabel()` quand
   * l'entité n'est pas dans `arxEntities` : même leçon que le correctif du sélecteur du
   * wizard (tâche précédente) — une affaire créée avant le filtrage ARX, ou dont le pays a
   * depuis été retiré du groupe, porte un `paysId` historique hors de ce sous-ensemble, et
   * doit quand même afficher son vrai libellé plutôt qu'un tiret.
   */
  readonly entiteMere = computed(() => {
    const a = this.affaire();
    if (!a) return '—';
    const lang = this.translate.currentLang();
    const entity = this.arxEntities().find(p => p.id === a.paysId);
    return entity ? paysLabel(entity, lang) : this.paysLabel();
  });

  /** Entités ARX réelles (`/ref/pays/arx-entities`) — résout le libellé de l'entité
   *  propriétaire (`entiteMere`). La bascule d'entité se fait désormais dans
   *  l'assistant d'édition (/affaires/:id/edit), réservée à FACT_SUPER_ADMIN. */
  readonly arxEntities = signal<PaysRefDto[]>([]);

  /**
   * Somme des `budget_allocation` de tous les responsables, ou `null` si aucun n'en porte.
   * Le serveur valide déjà que la somme ne dépasse pas `budget_previsionnel` ; l'afficher
   * rend visible la part encore non répartie.
   */
  readonly budgetAllocated = computed<number | null>(() => {
    const rows = this.affaire()?.responsables ?? [];
    const total = rows.reduce((s, r) => s + (r.budgetAllocation ?? 0), 0);
    return rows.some(r => r.budgetAllocation != null) ? total : null;
  });

  /**
   * Le bloc « Contrat » : des lignes clé/valeur sur DEUX colonnes, une par ligne.
   *
   * Ce qui a disparu : la grille `flex-wrap` à deux cases par ligne. Elle appariait des
   * données sans rapport — « Entité mère » avec « Devise », « Budget prévisionnel » avec
   * « Mode de facturation » — donc deux libellés et deux valeurs sur la même ligne, sans
   * qu'aucune colonne ne s'aligne d'une ligne à l'autre. Rien ne se balayait du regard.
   * Ici les libellés sont tous à gauche, les valeurs toutes à droite : une colonne de
   * questions, une colonne de réponses.
   *
   * L'ordre des trois premières lignes est fixe (budget, mode, validation) ;
   * les suivantes ne sont là que si elles portent une valeur — voir chaque garde.
   */
  readonly contratRows = computed<ContratRow[]>(() => {
    const a = this.affaire();
    if (!a) return [];

    const rows: ContratRow[] = [
      // La date de début n'était visible que dans la période accolée au contact référent :
      // sans référent, la carte n'en montrait aucune. Elle ouvre le bloc Contrat, toujours.
      { label: 'AFFAIRES.DETAIL.INFO.START_DATE', value: this.formatDateShort(a.dateDebut) },
      // Le budget prévisionnel n'était nulle part sur la fiche : la ligne « Budget validé »
      // disait s'il était approuvé sans jamais dire de combien, et les quatre tuiles du haut
      // montrent CA, RAF, marge et WIP — pas le budget dont elles se déduisent.
      { label: 'AFFAIRES.DETAIL.INFO.BUDGET', value: this.money(a.budgetPrevisionnel, undefined, 'stock') },
    ];

    // Retenue à la source (V164) : volontairement absente de la fiche (décision du
    // 2026-12-16) — ni « RAS oui/non », ni budget majoré. Seules les factures la portent.

    // Pas de « type d'engagement » : `typeAffaire` n'est jamais renseigné par l'assistant
    // (il retombe systématiquement sur FORFAIT côté service), la ligne affichait donc
    // toujours la même valeur juste à côté du mode de facturation, qui est la vraie
    // information contractuelle.
    rows.push({ label: 'AFFAIRES.DETAIL.INFO.BILLING_MODE', value: this.enumText('BILLING_MODE', a.billingMode) });

    // `ok` renseigné = ligne d'ÉTAT : le gabarit y met un point coloré devant le
    // Oui/Non. Le texte reste, le point ne fait que le doubler — un état porté par la
    // seule couleur ne se lit pas en niveaux de gris ni au lecteur d'écran.
    rows.push({
      label: 'AFFAIRES.DETAIL.INFO.BUDGET_VALIDATED',
      value: this.translate.instant(a.budgetValide
        ? 'AFFAIRES.DETAIL.INFO.YES' : 'AFFAIRES.DETAIL.INFO.NO'),
      ok:    !!a.budgetValide,
    });

    // La somme allouée aux responsables, seulement si elle est renseignée ET qu'elle ne
    // couvre pas déjà exactement le budget : sinon la ligne répète le budget ci-dessus.
    const allocated = this.budgetAllocated();
    if (allocated != null && allocated !== (a.budgetPrevisionnel ?? 0)) {
      rows.push({ label: 'AFFAIRES.DETAIL.INFO.BUDGET_ALLOCATED', value: this.money(allocated, undefined, 'stock') });
    }
    if (a.doc360Ref) rows.push({ label: 'AFFAIRES.DETAIL.INFO.DOC360', value: a.doc360Ref });
    // La référence ERP est montrée MÊME vide, contrairement aux autres lignes optionnelles :
    // c'est la clé de rapprochement avec l'ERP, et son absence est justement ce qu'on vient
    // vérifier sur la fiche. Une ligne escamotée ne distingue pas « pas de référence » de
    // « je ne sais pas où elle s'affiche ».
    rows.push({ label: 'AFFAIRES.DETAIL.INFO.ERP_REF', value: a.erpReference || '—' });
    return rows;
  });

  /**
   * Les 5 indicateurs financiers du haut de la colonne droite, sur `daf-metric-card` :
   * **Backlog, WIP, Total facturé, Total encaissé, TS**, dans cet ordre — de l'engagement
   * restant jusqu'à l'argent réellement reçu, la rangée se lit de gauche à droite comme
   * le cycle de vie du budget.
   *
   * Toutes les classes de couleur sont des **littéraux complets** (§3) : assemblées à
   * l'exécution elles ne survivraient pas au scan Tailwind de l'app consommatrice.
   *
   * La part du budget encore au backlog passe par `delta` — `daf-metric-card` n'a pas de
   * slot pastille, et `delta` est exactement ça : une valeur secondaire à côté du chiffre.
   * `direction: 'neutral'` parce que c'est une part, pas une variation.
   *
   * **`help` sur chacune** (lib 4.20.0) : une phrase, révélée au survol de la tuile —
   * sans icône ni bouton, la tuile est identique tant qu'on ne la survole pas. Une
   * INFOBULLE, pas de la documentation : elle dit ce que le chiffre représente, pas
   * comment il est calculé. Les règles de calcul complètes, leurs cas limites et leurs
   * pièges restent dans le bloc « D'où viennent les chiffres de la page » ci-dessous, à
   * destination de qui lit le code — les y laisser évite d'imposer un pavé à qui survole
   * simplement une carte.
   *
   * `helpPlacement` reste au défaut (`bottom`) : la rangée est en haut de la colonne, un
   * panneau au-dessus sortirait de l'écran.
   *
   * ⚠️ Le survol est une annotation, pas un contrôle : rien d'actionnable ni
   * d'indispensable ne va dedans, un écran tactile ne le lira pas.
   */
  readonly kpiTiles = computed<KpiTile[]>(() => {
    // `help` est résolu ICI et non par le pipe du template : sans cette lecture, changer
    // de langue laisserait les popovers dans l'ancienne. `label` reste une clé, il passe
    // par `| translate` dans le template.
    this.translate.currentLang();
    const k = this.kpis();
    const t = (key: string) => this.translate.instant(key);
    return [
      {
        label: 'AFFAIRES.DETAIL.KPI.BACKLOG',
        deltaUnderLabel: true,
        value: this.money(k?.backlog, undefined, 'stock', k?.fxApproximate),
        // Même pastille que le RAF portait : la part encore disponible du budget. Le
        // dénominateur reste `budgetTotal()` (prévisionnel seul), donc la pastille et la
        // valeur mesurent bien la même enveloppe.
        delta: this.budgetTotal() > 0 && k
          ? { value: `${Math.round((k.backlog / this.budgetTotal()) * 100)}%`, direction: 'neutral' as const }
          : null,
        options: { icon: 'inventory_2', iconColor: 'text-teal', iconBg: 'bg-teal/10',
                   valueColor: 'text-primary',
                   help: t('AFFAIRES.DETAIL.KPI.BACKLOG_HELP') },
      },
      {
        label: 'AFFAIRES.DETAIL.KPI.INVOICED',
        deltaUnderLabel: true,
        value: this.money(k?.totalFacture, undefined, 'stock', k?.fxApproximate),
        // Le taux de facturation (ex-barre « Facturé » de la carte Avancement) : factures
        // émises / (budget prévisionnel + TS) — le même `billingPct` que la pastille de risque.
        delta: this.budgetTotal() > 0
          ? { value: `${Math.round(this.billingPct())}%`, direction: 'neutral' as const }
          : null,
        options: { icon: 'receipt_long', iconColor: 'text-primary', iconBg: 'bg-primary/10',
                   help: t('AFFAIRES.DETAIL.KPI.INVOICED_HELP') },
      },
      {
        label: 'AFFAIRES.DETAIL.KPI.CA',
        // `totalEncaisse` (factures au statut Encaissé) et NON `ca` (somme des règlements
        // reçus) : règle de gestion « Encaissé = somme des montants facturés dont le statut
        // est Encaissé ». `ca` reste servi par l'API et continue d'alimenter la marge et la
        // jauge « Santé du projet » plus bas — les deux divergent sur une facture
        // partiellement réglée, d'où deux champs distincts plutôt qu'une redéfinition.
        value: this.money(k?.totalEncaisse, undefined, 'stock', k?.fxApproximate),
        // Même base que Backlog et Facturé : la part du budget prévisionnel, ici sur le
        // montant de la tuile (factures au statut Encaissé), pas sur les règlements reçus.
        deltaUnderLabel: true,
        delta: this.budgetTotal() > 0 && k
          // totalEncaisse arrive déjà hors RAS du serveur (option A du 2026-12-16).
          ? { value: `${Math.round((k.totalEncaisse / this.budgetTotal()) * 100)}%`, direction: 'neutral' as const }
          : null,
        options: { icon: 'account_balance_wallet', iconColor: 'text-secondary', iconBg: 'bg-secondary/10',
                   valueColor: 'text-secondary',
                   help: t('AFFAIRES.DETAIL.KPI.CA_HELP') },
      },
      {
        // WIP restant = WIP non facturé (règle du 2026-11-23) — remplace le WIP déclaré.
        label: 'AFFAIRES.DETAIL.KPI.WIP_RESTANT',
        deltaInline: true,
        value: this.money(k?.wipRestant, undefined, 'stock', k?.fxApproximate),
        // « / TS » = part de l'onglet TS WIP, en petit et en gris à côté du montant.
        delta: { value: `/ TS ${this.money(k?.wipRestantTs, undefined, 'stock', k?.fxApproximate)}`, direction: 'neutral' as const },
        options: { icon: 'pending_actions', iconColor: 'text-warning', iconBg: 'bg-warning/10',
                   deltaColor: 'text-outline',
                   help: t('AFFAIRES.DETAIL.KPI.WIP_RESTANT_HELP') },
      },
      {
        label: 'AFFAIRES.WIP.KPI_TS',
        value: this.money(k?.totalTs, undefined, 'stock', k?.fxApproximate),
        delta: null,
        options: { icon: 'schedule', iconColor: 'text-secondary', iconBg: 'bg-secondary/10',
                   help: t('AFFAIRES.WIP.KPI_TS_HELP') },
      },
      {
        // Revenue = WIP non facturé et non validé + facturé (règle du 2026-11-23) — calculé
        // par le backend (AffaireService#getKpis), le front ne fait que l'afficher.
        label: 'AFFAIRES.DETAIL.KPI.REVENUE',
        value: this.money(k?.revenue, undefined, 'stock', k?.fxApproximate),
        delta: null,
        options: { icon: 'trending_up', iconColor: 'text-primary', iconBg: 'bg-primary/10',
                   help: t('AFFAIRES.DETAIL.KPI.REVENUE_HELP') },
      },
    ];
  });

  readonly traceFields = computed<DetailField[]>(() => {
    const a = this.affaire();
    if (!a) return [];
    const fields: DetailField[] = [
      { label: 'AFFAIRES.DETAIL.SIDEBAR.CREATED_AT', value: this.formatDate(a.createdAt) },
    ];
    if (a.updatedAt) {
      fields.push({ label: 'AFFAIRES.DETAIL.SIDEBAR.LAST_MODIFIED', value: this.formatDate(a.updatedAt) });
    }
    fields.push({ label: 'AFFAIRES.DETAIL.SIDEBAR.RAF_THRESHOLD', value: `${a.rafAlerteSeuilPct}%` });
    return fields;
  });

  /**
   * Les personnes rattachées à l'affaire — TOUS les responsables, pas seulement le
   * principal. La pile n'en montrait qu'un parce qu'elle lisait `responsableFullName` ;
   * elle lit maintenant `responsables()`, et `daf-avatar-group` gère le « +N » au-delà
   * de quatre.
   *
   * `AvatarData` directement : `daf-avatar` dérive les initiales (`deriveInitials`, la même
   * fonction que la cellule avatar de `daf-data-table`, donc une personne s'affiche pareil
   * dans un tableau et sur une carte) et retombe dessus tout seul si l'image échoue — ce
   * qui arrive souvent, `photo_url` étant renseigné sur des profils dont le fichier manque
   * du stockage. C'est ce qui a remplacé le handler `onAvatarError` local.
   */
  readonly team = computed<AvatarData[]>(() =>
    this.responsables().map(r => ({
      name:      r.fullName,
      avatarUrl: this.avatarSvc.photoUrl(this.avatars().get(r.userId)),
      // Un seul libellé de repli : « Principal » / « Responsable » distinguait deux rangs
      // qui n'existent plus.
      subtitle:  r.detail || this.translate.instant('AFFAIRES.DETAIL.INFO.MANAGER'),
    })),
  );

  /** Les user ids dont on veut la photo : toute l'équipe, résolue en un seul appel groupé. */
  private teamUserIds(a: AffaireDetail): number[] {
    const ids = distinctResponsables(a).map(r => r.userId).filter(id => id > 0);
    return ids.length ? ids : (a.responsableUserId ? [a.responsableUserId] : []);
  }

  // ═══ Indicateurs ══════════════════════════════════════════════════════════

  // ═══════════════════════════════════════════════════════════════════════════
  // D'où viennent les chiffres de la page
  //
  // Deux endpoints seulement alimentent tous les indicateurs, et AUCUN pourcentage
  // n'est calculé côté serveur — ils sont tous dérivés ici, ce qui est la raison
  // d'être de ce bloc.
  //
  //   GET /affaires/{id}/raf   → RafDetailsDto  : budgetPrevisionnel, totalFacturesEmises,
  //                                              montantTsIntegres, rafDisponible
  //   GET /affaires/{id}/kpis  → AffaireKpisDto : backlog, wip, totalFacture, ca,
  //                                              margeBrutePct
  //
  //   budgetPrevisionnel = raf.budgetPrevisionnel, sinon affaire.budgetPrevisionnel
  //                        (le RAF arrive après l'affaire : sans ce repli les tuiles
  //                        affichent 0 % pendant un instant au chargement)
  //   budgetTotal        = budgetPrevisionnel SEUL — le dénominateur de tous les taux
  //                        SAUF billingPct (voir ci-dessous, règle du 2026-11-13).
  //                        Les TS n'y entrent PAS : Backlog %, Encaissé %, RAF %
  //                        se mesurent sur l'engagement initial.
  //                        Corollaire : le serveur calcule RAF = budget + TS − facturé,
  //                        donc facturé + RAF ≠ budgetTotal dès qu'il y a des TS, et
  //                        rafAvailablePct peut dépasser 100 %.
  //   billingPct         = totalFacturesEmises / overrunEnvelope × 100, où
  //                        overrunEnvelope = budgetTotal + kpis.totalTs (tous les TS)
  //                        « taux de facturation » — TS inclus (règle du 2026-11-13)
  //                        Budget 100, TS 30, facturé 130 → 100 %.
  //   tsIntegratedPct    = montantTsIntegres / budgetTotal × 100
  //   rafAvailablePct    = rafDisponible / budgetTotal × 100         (pastille RAF)
  //   healthState        = seuils sur billingPct, comparés au **seuil propre à
  //                        l'affaire** (rafAlerteSeuilPct) : < seuil = Optimale,
  //                        ≥ seuil = Vigilance, ≥ 100 % = Critique
  //   rafAlertActive     = billingPct ≥ rafAlerteSeuilPct (même règle, pour l'encart)
  //   budgetOverrun      = totalFacturesEmises > overrunEnvelope (même enveloppe que
  //                        billingPct et le Backlog, règle du 2026-11-13 — ne lit plus
  //                        rafDisponible)
  //
  //   ⚠️ `healthState` est une échelle de RISQUE sur la facturation : consommer le budget
  //   est neutre jusqu'à 100 %, le DÉPASSER est l'accident, d'où le rouge au-delà. Elle ne
  //   s'applique pas à un taux d'encaissement, où plus haut = mieux (le bug « couleurs
  //   inversées » venait de là).
  //
  //   Il n'y a plus de « taux de consommation » : l'ancien valait
  //   (budget − RAF) / budget = (facturé − TS) / budget, donc un TS intégré le FAISAIT
  //   BAISSER sans que rien ne soit défacturé. Consommer le budget, ici, c'est la
  //   facturer — un TS l'agrandit, il n'en consomme rien.
  //
  //   Les cinq tuiles du haut sont, dans l'ordre : Backlog, Total facturé, Total encaissé,
  //   WIP, TS. Les quatre premières sont prises **telles quelles** dans les KPIs du
  //   backend, la page ne les recalcule pas (seule la pastille % du Backlog est dérivée
  //   ici) ; la cinquième vient du RAF. À savoir :
  //   Les trois premières se calculent toutes sur le MÊME « facturé », `totalFacture` :
  //     · totalFacture  = SUM(subtotal_local, HT) des factures non 'CANCELLED' (règle du
  //                       2026-11-25) — PAID et DRAFT y entrent donc.
  //     · backlog       = (budgetPrevisionnel + totalTs) − totalFacture (règle du
  //                       2026-11-13 ; totalTs = tous les TS, la tuile « Budget TS »).
  //     · wip           = WIP déclarés (onglet WIP) + WIP TS déclarés (onglet TS WIP),
  //                       règle du 2026-10-21 — ne retranche plus totalFacture.
  //     · totalEncaisse = SUM(subtotal_local, HT) des factures 'PAID' — déjà comprises dans
  //                       totalFacture depuis le 2026-11-25 (ce n'est plus un complément).
  //   Les tuiles se recoupent à l'écran : budget + Budget TS = backlog + totalFacture.
  //
  //   ⚠️ Le sens de la soustraction du WIP a été inversé le 21/09 (il valait
  //   totalFacture − WIP du 18 au 21) : une capture d'écran de cette période se lit à
  //   l'opposé de ce que la page affiche aujourd'hui.
  //
  //   ⚠️ `ca` (SUM(payments.amount_local)) n'est PLUS la tuile « Total encaissé » — celle-ci
  //   lit `totalEncaisse`, les factures au statut Encaissé. `ca` reste servi par l'API et
  //   alimente toujours la marge et la jauge « Santé du projet » ci-dessous. Les deux
  //   divergent dès qu'une facture est partiellement réglée : un acompte entre dans `ca`,
  //   mais sa facture reste PARTIALLY_PAID donc dans `totalFacture`, pas dans
  //   `totalEncaisse`.
  //
  //   margeBrutePct et rafDisponible ne sont plus sur la rangée mais restent servis par
  //   les mêmes endpoints, et le RAF alimente toujours les anneaux du bas de page.
  //     · margeBrutePct = (ca − sous-traitance) / ca × 100, donc un % du CA et non du
  //       budget, nul dès que ca vaut 0 ; les coûts internes sont un placeholder à 0
  //       (pas de timesheet), la marge est donc surévaluée tant qu'ils manquent.
  //
  //   Graphique de facturation : DEUX NIVEAUX, voir la section « Facturation » plus bas.
  // ═══════════════════════════════════════════════════════════════════════════

  /** Le budget prévisionnel — la valeur initiale saisie sur l'affaire. */
  readonly budgetPrevisionnel = computed(() =>
    this.raf()?.budgetPrevisionnel ?? this.affaire()?.budgetPrevisionnel ?? 0);

  /**
   * Le dénominateur des taux de la page : le **budget prévisionnel SEUL** — sauf le taux
   * de facturation (`billingPct`), qui divise par budget + Budget TS depuis le 2026-11-13.
   *
   * Les TS intégrés n'entrent PAS dans le budget. Un TS est un travail supplémentaire
   * vendu en plus du contrat initial ; le taux de facturation mesure ce qui est facturé
   * par rapport à l'engagement d'origine, pas par rapport à une enveloppe qui grandit à
   * chaque avenant. Budget 100, TS 20, facturé 60 → 60 %, et non 60/120 = 50 %.
   *
   * ⚠️ Conséquence assumée : `rafDisponible` (serveur) vaut budget + TS − facturé, donc
   * `facturé + RAF` dépasse le dénominateur du montant des TS. Les barres du panneau RAF
   * ne se réconcilient pas à 100 %, et `rafAvailablePct` peut passer au-dessus de 100 %
   * quand l'affaire porte des TS non encore facturés. C'est le prix de la règle : le RAF
   * raisonne sur l'enveloppe réellement facturable, les taux sur le budget initial.
   */
  readonly budgetTotal = computed(() => this.budgetPrevisionnel());

  /**
   * Retenue à la source (V164) — décision du 2026-12-16 : SEULES les factures sont majorées,
   * tout le reste de la page se calcule sur le budget déclaré à la création. Ce facteur
   * (1 + taux / 100, 1 sans RAS) ne sert qu'à ramener un montant de facture hors RAS avant
   * de le rapporter au budget (`invoicedBase`) ; la page n'affiche ni la RAS ni le budget majoré.
   */
  private readonly rasFactor = computed(() => rasFactor(this.affaire()));

  /** Montant de factures (majoré sous RAS) → part hors RAS, comparable au budget déclaré. */
  private invoicedBase(amount: number | null | undefined): number {
    return (amount ?? 0) / this.rasFactor();
  }

  /** Factures émises ramenées hors RAS — le « facturé » du bandeau « Budget dépassé »,
   *  dans la même unité que son enveloppe et que le montant du dépassement. */
  readonly invoicedHorsRas = computed(() => this.invoicedBase(this.raf()?.totalFacturesEmises));

  /**
   * Taux de facturation : ce qui est facturé sur **budget prévisionnel + TS** (règle du
   * 2026-11-13). Le facturé contient les factures de TS : les rapporter au budget seul
   * faisait passer une affaire agrandie par des TS pour un dépassement. Budget 100 000,
   * TS 30 000, facturé 130 000 → 100 %, et non 130 %.
   *
   * Même enveloppe que le bandeau « Budget dépassé » (`overrunEnvelope`), donc
   * « > 100 % » ⇔ dépassement. Les autres taux (Backlog, Encaissé, RAF) restent sur
   * `budgetTotal`.
   *
   * 0 tant que les KPIs ne sont pas chargés, comme `overrunAmount` : sans `totalTs`,
   * l'enveloppe se réduirait au budget et le taux, l'état de santé et l'alerte RAF
   * afficheraient un instant 130 % avant de retomber.
   */
  readonly billingPct = computed(() => {
    if (!this.kpis()) return 0;
    const b = this.overrunEnvelope();
    return b > 0 ? (this.invoicedBase(this.raf()?.totalFacturesEmises) / b) * 100 : 0;
  });

  readonly tsIntegratedPct = computed(() => {
    const b = this.budgetTotal();
    return b > 0 ? ((this.raf()?.montantTsIntegres ?? 0) / b) * 100 : 0;
  });

  readonly rafAvailablePct = computed(() => {
    const b = this.budgetTotal();
    return b > 0 ? ((this.raf()?.rafDisponible ?? 0) / b) * 100 : 0;
  });

  readonly rafAlertActive = computed(() => {
    const a = this.affaire();
    return !!a && this.budgetTotal() > 0 && this.billingPct() >= a.rafAlerteSeuilPct;
  });

  /**
   * Dépassement de budget : les factures émises (HT) dépassent budget + Budget TS.
   * Second niveau d'alerte, au-dessus de `rafAlertActive`, et le seul à s'afficher sur la
   * page (bandeau) plutôt que dans le drawer.
   *
   * Règle du 2026-11-13 : ne lit plus `rafDisponible`. Le RAF ne compte que les TS
   * INTEGRE, alors que le texte cite budget + TOUS les TS (la tuile « Budget TS ») : une
   * affaire avec des TS non intégrés pouvait afficher « facturé 120 pour une enveloppe de
   * 150 » ET un dépassement. Condition, montant et texte partagent désormais la même
   * enveloppe, celle du Backlog. Le RAF serveur ne change pas (blocage RG12).
   */
  readonly budgetOverrun = computed(() => this.overrunAmount() > 0);

  /** L'enveloppe du bandeau « Budget dépassé » : budget prévisionnel + la tuile
   *  « Budget TS » (`totalTs`, tous les TS) — la même que le Backlog. */
  readonly overrunEnvelope = computed(() =>
    this.budgetTotal() + (this.kpis()?.totalTs ?? 0));

  /** Le montant du dépassement, positif : factures émises (HT) − enveloppe. 0 sans
   *  dépassement, et 0 tant que les KPIs ne sont pas chargés — sans `totalTs`,
   *  l'enveloppe se réduirait au budget et le bandeau clignoterait à tort. */
  readonly overrunAmount = computed(() => {
    const raf = this.raf();
    if (!raf || !this.kpis()) return 0;
    return Math.max(0, this.invoicedBase(raf.totalFacturesEmises) - this.overrunEnvelope());
  });

  /**
   * L'état de RISQUE de l'affaire : où en est la facturation par rapport au seuil d'alerte
   * paramétré sur l'affaire. Échelle « plus haut = pire » — elle habille la facturation et
   * la pastille d'en-tête, **jamais** l'encaissement.
   */
  readonly healthState = computed<{ variant: 'success' | 'warning' | 'danger' | 'neutral'; labelKey: string }>(() => {
    const a = this.affaire();
    if (!a || this.budgetTotal() <= 0) {
      return { variant: 'neutral', labelKey: 'AFFAIRES.DETAIL.HEALTH.UNKNOWN' };
    }
    const pct = this.billingPct();
    if (pct > 100)                  return { variant: 'danger',  labelKey: 'AFFAIRES.DETAIL.HEALTH.CRITICAL' };
    if (pct >= a.rafAlerteSeuilPct) return { variant: 'warning', labelKey: 'AFFAIRES.DETAIL.HEALTH.WATCH' };
    return { variant: 'success', labelKey: 'AFFAIRES.DETAIL.HEALTH.OPTIMAL' };
  });

  // ── Barres de progression ────────────────────────────────────────────────
  readonly alertBarOptions: ProgressBarOptions = { variant: 'warning',   size: 'xs', showLabel: false, showPercent: false };


  // ── Graphiques : facturation, WIP, paiements ─────────────────────────────

  // ═══════════════════════════════════════════════════════════════════════════
  // TROIS graphiques à barres dans UN carrousel, sous UN jeu de filtres
  //
  //   Facturation : le graphique d'origine, inchangé dans ses données — TTC de toutes les
  //                 factures émises de l'affaire, à leur date d'émission. Sa ligne
  //                 pointillée reste l'objectif « budget réparti sur la durée ».
  //   WIP         : le WIP déclaré, empilé par statut (facturé / en attente / refusé).
  //   Paiements   : les règlements reçus, par date de paiement.
  //   Combiné     : Ctrl + clic sur un sélecteur ajoute (ou retire) sa série ; dès deux
  //                 séries, elles s'affichent côte à côte par période (barres groupées).
  //                 Groupées et non empilées : le WIP est HT, facturé et encaissé sont TTC
  //                 — un empilement les soustrairait l'un de l'autre. La note sous le titre
  //                 le dit quand le WIP en fait partie.
  //
  // Les trois sont servis par `GET /affaires/{id}/charts` (AffaireChartService), agrégés
  // côté serveur. WIP et paiements reprennent EXACTEMENT les définitions des tuiles : sur
  // toute l'étendue avec les TS, la somme des barres WIP = la tuile WIP, et la somme des
  // paiements = `kpis.ca`.
  //
  // Un carrousel et non trois cartes : les trois graphiques partagent la même fenêtre de
  // temps, on passe de l'un à l'autre sans perdre ses repères (même axe, mêmes filtres,
  // même place à l'écran). Le (i) de la carte suit la diapositive affichée — chaque
  // graphique a sa propre règle de calcul.
  //
  // Les filtres passent par `daf-filter` (le bouton « Filtres » et son panneau, comme les
  // tableaux de la fiche) et s'affichent en puces sous l'en-tête. Ils vivent aussi dans
  // l'URL (`cp`, `cf`, `ct`, `cg`, `cv`, `cs`, `cts`, et `cc` pour la diapositive) : une vue
  // filtrée se partage et survit au rechargement.
  //
  //   Période     : année en cours (défaut), toute l'affaire, 12 derniers mois, une année,
  //                 ou une plage de dates (qui l'emporte). Le serveur coupe la plage à
  //                 l'étendue de l'affaire — un préréglage ne connaît pas ses dates.
  //   Granularité : mois (défaut), trimestre, année.
  //   Vue         : par période (défaut), ou cumulé — le cumul part de l'origine de
  //                 l'affaire (`opening*`), pas du début de la plage, et se lit contre le budget.
  //   Statuts WIP : lesquels empiler (vide = les trois). Retirés, ils sortent aussi du total.
  //   Exclure TS  : retire le WIP des TS.
  //
  // Chaque défaut vaut « vide » dans le panneau : un graphique non filtré n'affiche aucune
  // puce, et chaque puce dit exactement ce qui s'écarte de la vue de base.
  // ═══════════════════════════════════════════════════════════════════════════

  private readonly chartQueryParams = this.route.snapshot.queryParamMap;

  readonly chartPeriod      = signal<string>(this.chartQueryParams.get('cp') ?? DEFAULT_CHART_PERIOD);
  readonly chartCustomFrom  = signal<string | null>(this.chartQueryParams.get('cf'));
  readonly chartCustomTo    = signal<string | null>(this.chartQueryParams.get('ct'));
  readonly chartGranularity = signal<ChartGranularity>(asGranularity(this.chartQueryParams.get('cg')));
  readonly chartView        = signal<'PERIOD' | 'CUMUL'>(
    this.chartQueryParams.get('cv') === 'CUMUL' ? 'CUMUL' : 'PERIOD');
  // Filtre « Statuts du WIP » retiré (2026-12-15) : l'histogramme et son tableau ne montrent plus
  // que WIP / TS WIP, tous statuts confondus. Un ancien lien avec ?cs= est ignoré.
  readonly chartStatuses    = signal<ChartWipStatus[]>([...WIP_STATUS_ORDER]);
  readonly chartIncludeTs   = signal(this.chartQueryParams.get('cts') !== '0');
  /** Les séries affichées : une seule (diapositive classique) ou plusieurs (Ctrl + clic). */
  readonly chartSelection   = signal<ChartSlideId[]>(asSelection(this.chartQueryParams.get('cc')));
  /** Le (i) du graphique, posé à la main à côté de Filtres — voir le gabarit. */
  readonly chartHelpOpen    = signal(false);

  readonly charts          = signal<AffaireChartsDto | null>(null);
  /** Lignes de l'onglet Dépense interne — la série « Dépense » (voir loadChartExpenses). */
  readonly chartExpenseLignes = signal<DepenseLigne[]>([]);
  /** Factures des sous-traitants — la part « Dépense externe » de la série Dépense. */
  readonly chartExternalExpenses = signal<DepenseExterneLigne[]>([]);
  readonly chartsLoading   = signal(false);
  readonly chartsError     = signal(false);
  /** Numéro de la dernière requête : une réponse plus ancienne arrivée après est ignorée. */
  private chartsRequestId = 0;
  /**
   * Le repli du défaut ne joue qu'au premier chargement, et seulement si l'URL n'imposait
   * pas de période : ensuite, une plage vide est un choix de l'utilisateur, à respecter.
   */
  private chartsDefaultFallbackPending = !this.chartQueryParams.has('cp');

  /** Plage `yyyy-MM` du préréglage choisi ; null = borne de l'étendue (le serveur coupe). */
  readonly chartRange = computed<{ from: string | null; to: string | null }>(() => {
    const p   = this.chartPeriod();
    const now = new Date();
    switch (p) {
      case 'ALL': return { from: null, to: null };
      case 'YTD': return { from: `${now.getFullYear()}-01`, to: `${now.getFullYear()}-12` };
      case 'L12': return { from: toYearMonth(new Date(now.getFullYear(), now.getMonth() - 11, 1)),
                           to:   toYearMonth(now) };
      case 'CUSTOM': {
        const f = this.chartCustomFrom(), t = this.chartCustomTo();
        return f && t && f > t ? { from: t, to: f } : { from: f, to: t };
      }
      default:
        return /^Y\d{4}$/.test(p) ? { from: `${p.slice(1)}-01`, to: `${p.slice(1)}-12` } : { from: null, to: null };
    }
  });

  private readonly chartsQuery = computed<AffaireChartsQuery>(() => ({
    ...this.chartRange(),
    granularity: this.chartGranularity(),
    includeTs:   this.chartIncludeTs(),
  }));

  /** Recharge à chaque changement de filtre, et quand l'affaire (ses dates) change. */
  private readonly chartsLoader = effect(() => {
    const q = this.chartsQuery();
    if (!this.affaire()) return;
    untracked(() => this.loadCharts(q));
  });

  /**
   * Filtres → URL. Seules les valeurs qui s'écartent du défaut sont écrites, et rien ne
   * part si l'URL porte déjà ces valeurs : au premier passage (filtres lus depuis l'URL)
   * aucune navigation n'est lancée, donc rien ne vient croiser celle de `tabParam`.
   */
  private readonly chartsUrlSync = effect(() => {
    const period = this.chartPeriod(), statuses = this.chartStatuses();
    const params: Record<string, string | null> = {
      cp:  period === DEFAULT_CHART_PERIOD ? null : period,
      cf:  period === 'CUSTOM' ? this.chartCustomFrom() : null,
      ct:  period === 'CUSTOM' ? this.chartCustomTo()   : null,
      cg:  this.chartGranularity() === 'MONTH' ? null : this.chartGranularity(),
      cv:  this.chartView() === 'PERIOD' ? null : this.chartView(),
      cs:  statuses.length === WIP_STATUS_ORDER.length ? null : statuses.join(','),
      cts: this.chartIncludeTs() ? null : '0',
      cc:  this.chartSelection().join(',') === CHART_SLIDES[0] ? null : this.chartSelection().join(','),
    };
    untracked(() => {
      const current = this.route.snapshot.queryParamMap;
      if (Object.entries(params).every(([k, v]) => current.get(k) === v)) return;
      this.router.navigate([], {
        relativeTo: this.route, queryParams: params, queryParamsHandling: 'merge', replaceUrl: true,
      });
    });
  });

  loadCharts(q: AffaireChartsQuery = this.chartsQuery()): void {
    const id = ++this.chartsRequestId;
    this.chartsLoading.set(true);
    this.chartsError.set(false);
    this.svc.getAffaireCharts(this.numId, q).subscribe({
      next: c => {
        if (id !== this.chartsRequestId) return;
        // Défaut « année en cours » sur une affaire close avant cette année : rien à
        // montrer. On ouvre plutôt sa dernière année — la puce « Année N » dit pourquoi.
        if (this.chartsDefaultFallbackPending) {
          this.chartsDefaultFallbackPending = false;
          const year = new Date().getFullYear();
          const lastYear = Number(c.dataTo.slice(0, 4));
          if (!c.buckets.length && lastYear < year) {
            this.chartPeriod.set(`Y${lastYear}`);
            return;
          }
          // Affaire à cheval sur l'année précédente (déc. 2025 → sept. 2026) : l'année en
          // cours en coupait les premiers mois, et le Total de l'objectif semblait ne pas
          // retomber sur le budget. Si elle tient en 24 mois, on l'ouvre en entier — au-delà,
          // trop de barres : on garde l'année en cours, la puce et le filtre restent là.
          const months = monthIndex(c.dataTo) - monthIndex(c.dataFrom) + 1;
          if (Number(c.dataFrom.slice(0, 4)) < year && months <= DEFAULT_ALL_MAX_MONTHS) {
            this.chartPeriod.set('ALL');
            return;
          }
        }
        this.charts.set(c);
        this.chartsLoading.set(false);
      },
      error: () => {
        if (id !== this.chartsRequestId) return;
        this.chartsError.set(true);
        this.chartsLoading.set(false);
      },
    });
  }

  // ── Filtres (daf-filter) ──────────────────────────────────────────────────

  readonly chartFilterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string, p?: object) => this.translate.instant('AFFAIRES.DETAIL.CHARTS.' + k, p);
    const c = this.charts();
    const years: FilterOption[] = [];
    if (c) {
      const current = new Date().getFullYear();
      for (let y = Number(c.dataTo.slice(0, 4)); y >= Number(c.dataFrom.slice(0, 4)); y--) {
        // L'année en cours est déjà le défaut (« Année en cours ») : pas de doublon.
        if (y !== current) years.push({ value: `Y${y}`, label: t('PERIOD_YEAR', { year: y }) });
      }
    }
    return [
      { name: 'period', label: t('PERIOD'), type: 'select', placeholder: t('PERIOD_YTD'),
        options: [{ value: 'ALL', label: t('PERIOD_ALL') }, { value: 'L12', label: t('PERIOD_L12') }, ...years] },
      { name: 'range', label: t('RANGE'), type: 'daterange', hint: t('RANGE_HINT') },
      { name: 'granularity', label: t('GRANULARITY'), type: 'select', placeholder: t('GRAN_MONTH'),
        options: [{ value: 'QUARTER', label: t('GRAN_QUARTER') }, { value: 'YEAR', label: t('GRAN_YEAR') }] },
      { name: 'view', label: t('VIEW'), type: 'select', placeholder: t('VIEW_PERIOD'),
        options: [{ value: 'CUMUL', label: t('VIEW_CUMUL') }] },
      { name: 'excludeTs', label: t('EXCLUDE_TS'), type: 'checkbox' },
    ];
  });

  /**
   * L'état appliqué, dans la forme du panneau. Chaque défaut y est « vide » — période
   * toute l'affaire, mois, par période, tous les statuts, TS inclus — pour que ni le
   * bouton ni les puces ne comptent un filtre que personne n'a posé.
   */
  readonly chartFilterValue = computed<FilterResult>(() => {
    const period = this.chartPeriod(), from = this.chartCustomFrom(), to = this.chartCustomTo();
    const statuses = this.chartStatuses();
    return {
      period:      period === DEFAULT_CHART_PERIOD || period === 'CUSTOM' ? null : period,
      range:       period === 'CUSTOM' && from ? [monthStart(from), monthEnd(to ?? from)] : null,
      granularity: this.chartGranularity() === 'MONTH' ? null : this.chartGranularity(),
      view:        this.chartView() === 'PERIOD' ? null : this.chartView(),
      statuses:    statuses.length === WIP_STATUS_ORDER.length ? [] : [...statuses],
      excludeTs:   !this.chartIncludeTs(),
    };
  });

  readonly chartFiltersActive = computed(() =>
    countActiveFilters(this.chartFilterFields(), this.chartFilterValue()) > 0);

  readonly chartFilterConfig = computed(() => ({
    ...this.filterConfig(),
    title: this.translate.instant('AFFAIRES.DETAIL.CHARTS.FILTERS_TITLE'),
  }));

  /** Une plage de dates l'emporte sur le préréglage : elle est la demande la plus précise. */
  onChartFilterApply(r: FilterResult): void {
    const range = this.asDateRange(r, 'range');
    if (range) {
      this.chartPeriod.set('CUSTOM');
      this.chartCustomFrom.set(toYearMonth(range[0]));
      this.chartCustomTo.set(toYearMonth(range[range.length - 1]));
    } else {
      this.chartPeriod.set(this.asFilterValue(r, 'period') || DEFAULT_CHART_PERIOD);
      this.chartCustomFrom.set(null);
      this.chartCustomTo.set(null);
    }
    this.chartGranularity.set(asGranularity(this.asFilterValue(r, 'granularity') || null));
    this.chartView.set(this.asFilterValue(r, 'view') === 'CUMUL' ? 'CUMUL' : 'PERIOD');
    const statuses = r['statuses'];
    this.chartStatuses.set(asStatuses(Array.isArray(statuses) ? (statuses as string[]).join(',') : null));
    this.chartIncludeTs.set(r['excludeTs'] !== true);
  }

  /** Le × d'une puce : ce seul filtre revient à son défaut. */
  onChartFilterRemove(name: string): void {
    switch (name) {
      case 'period':
      case 'range':
        this.chartPeriod.set(DEFAULT_CHART_PERIOD);
        this.chartCustomFrom.set(null);
        this.chartCustomTo.set(null);
        break;
      case 'granularity': this.chartGranularity.set('MONTH'); break;
      case 'view':        this.chartView.set('PERIOD'); break;
      case 'statuses':    this.chartStatuses.set([...WIP_STATUS_ORDER]); break;
      case 'excludeTs':   this.chartIncludeTs.set(true); break;
    }
  }

  resetChartFilters(): void {
    this.chartPeriod.set(DEFAULT_CHART_PERIOD);
    this.chartCustomFrom.set(null);
    this.chartCustomTo.set(null);
    this.chartGranularity.set('MONTH');
    this.chartView.set('PERIOD');
    this.chartStatuses.set([...WIP_STATUS_ORDER]);
    this.chartIncludeTs.set(true);
  }

  // ── Carrousel ─────────────────────────────────────────────────────────────

  /** Position de la première série sélectionnée dans le carrousel : le point de départ des flèches. */
  readonly chartSlideIndex = computed(() => CHART_SLIDES.indexOf(this.chartSelection()[0]));

  /** Une série seule → sa diapositive ; plusieurs → le graphique combiné. */
  readonly chartViewId = computed<ChartViewId>(() => {
    const sel = this.chartSelection();
    return sel.length > 1 ? 'COMPARE' : sel[0];
  });

  /**
   * Les sélecteurs de diapositive : le cadre de Filtres (`daf-button` md — padding, coins
   * `rounded-lg`, police) avec les couleurs des puces `daf-chip-group` qu'ils remplacent.
   * Aucune variante de `daf-button` ne porte ces couleurs, d'où un bouton natif. Le
   * `py-[9px]` compense la bordure de 1 px que Filtres n'a pas : même hauteur de 40 px.
   * Plusieurs boutons peuvent être actifs à la fois (Ctrl + clic).
   */
  readonly chartSlideButtons = computed<{ id: ChartSlideId; label: string; active: boolean; classes: string }[]>(() => {
    this.translate.currentLang();
    const sel = this.chartSelection();
    return CHART_SLIDES.map(id => ({
      id,
      label:   this.translate.instant('AFFAIRES.DETAIL.CHARTS.SLIDE_' + id),
      active:  sel.includes(id),
      classes: `${SLIDE_BTN_BASE} ${sel.includes(id) ? SLIDE_BTN_ACTIVE : SLIDE_BTN_IDLE}`,
    }));
  });

  /** Sens du dernier déplacement (1 = vers la droite, -1 = vers la gauche) : celui de l'animation. */
  readonly chartSlideDirection = signal<1 | -1>(1);

  /**
   * La seule diapositive rendue, dans un tableau d'un élément : le @for du gabarit la suit
   * par son id, donc l'élément est recréé à chaque changement et son animation d'entrée
   * rejoue — sans piste à faire glisser ni diapositives cachées à neutraliser.
   */
  readonly activeChartSlide  = computed(() => this.chartSlides().find(s => s.id === this.chartViewId())!);
  readonly activeChartSlides = computed(() => [this.activeChartSlide()]);

  /**
   * Clic simple : cette série seule. Ctrl (ou ⌘) + clic : ajoute la série au graphique
   * affiché, ou l'en retire — sans jamais vider la sélection.
   */
  onChartSlideClick(id: ChartSlideId, event: MouseEvent): void {
    const sel = this.chartSelection();
    let next: ChartSlideId[];
    if (event.ctrlKey || event.metaKey) {
      next = sel.includes(id) ? sel.filter(s => s !== id) : COMBINE_ORDER.filter(s => s === id || sel.includes(s));
      if (!next.length) return;
    } else {
      next = [id];
    }
    if (next.join(',') === sel.join(',')) return;
    this.chartSlideDirection.set(CHART_SLIDES.indexOf(next[0]) >= this.chartSlideIndex() ? 1 : -1);
    this.chartSelection.set(next);
  }

  /** Bouclé : après Paiements vient Facturation — pas de fin de course. Revient à une série seule. */
  stepChartSlide(delta: number): void {
    const n = CHART_SLIDES.length;
    this.chartSlideDirection.set(delta < 0 ? -1 : 1);
    this.chartSelection.set([CHART_SLIDES[(this.chartSlideIndex() + delta + n) % n]]);
  }

  /** Annoncé aux lecteurs d'écran à chaque changement de graphique. */
  readonly chartSlideAnnouncement = computed(() => {
    this.translate.currentLang();
    const slide = this.activeChartSlide();
    return slide.id === 'COMPARE' ? slide.title
      : this.translate.instant('AFFAIRES.DETAIL.CHARTS.SLIDE_POSITION',
          { index: this.chartSlideIndex() + 1, count: CHART_SLIDES.length, title: slide.title });
  });

  /** Flèches gauche / droite quand le focus est dans le carrousel (hors champ de saisie). */
  onChartCarouselKey(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, [role="listbox"], [role="dialog"]')) return;
    if (event.key === 'ArrowLeft')  { this.stepChartSlide(-1); event.preventDefault(); }
    if (event.key === 'ArrowRight') { this.stepChartSlide(1);  event.preventDefault(); }
  }

  /** Balayage au doigt : 50 px horizontaux, et plus horizontal que vertical (pas un défilement). */
  private chartSwipeStart: { x: number; y: number } | null = null;

  onChartPointerDown(event: PointerEvent): void {
    this.chartSwipeStart = event.pointerType === 'touch' ? { x: event.clientX, y: event.clientY } : null;
  }

  onChartPointerUp(event: PointerEvent): void {
    const start = this.chartSwipeStart;
    this.chartSwipeStart = null;
    if (!start) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) this.stepChartSlide(dx < 0 ? 1 : -1);
  }

  /** Le (i) de la carte suit la diapositive : chaque graphique a sa règle de calcul. */
  readonly chartSlideHelp = computed(() => {
    this.translate.currentLang();
    return this.translate.instant('AFFAIRES.DETAIL.CHARTS.HELP_' + this.chartViewId());
  });

  // ── Séries ────────────────────────────────────────────────────────────────

  /** Le WIP d'une période sur les seuls statuts cochés. */
  private wipOf(w: ChartWipAmounts): number {
    const s = this.chartStatuses();
    return (s.includes('PENDING')  ? w.pending  : 0)
         + (s.includes('INVOICED') ? w.invoiced : 0)
         + (s.includes('REJECTED') ? w.rejected : 0);
  }

  /**
   * Les montants affichés par période : tels quels, ou cumulés depuis l'origine de
   * l'affaire (ouverture + périodes précédentes) en vue « cumulé ». Une seule passe, qui
   * sert les trois graphiques, leurs pastilles et leurs totaux.
   */
  private readonly chartSeries = computed(() => {
    const c = this.charts();
    if (!c) return [];
    const cumul = this.chartView() === 'CUMUL';
    const zero: ChartWipAmounts = { pending: 0, invoiced: 0, rejected: 0 };
    const run = { ...c.openingWip, invoicedTtc: c.openingInvoiced, payments: c.openingPayments };
    const runTs = { ...(c.openingTsWip ?? zero) };
    let runTsInvoiced = c.openingTsInvoiced ?? 0;
    let runTsPayments = c.openingTsPayments ?? 0;
    // Dépense, deux parts rangées dans la période qui contient leur date : interne (coût des
    // lignes Timesheet, à la date du travail) et externe (lignes de facturation validées des
    // sous-traitants, payées ou non, au mois de leur période). Le cumul part de tout ce qui précède la première période affichée.
    const day = (d: string | null | undefined) => (d ?? '').slice(0, 10);
    const internes = this.chartExpenseLignes().map(l => ({ date: day(l.date), montant: l.costAmount ?? 0 }));
    const externes = this.chartExternalExpenses().map(l => ({ date: day(l.date), montant: l.montant ?? 0 }));
    const sumIn = (src: { date: string; montant: number }[], b: { start: string; end: string }) => src
      .filter(l => l.date >= day(b.start) && l.date <= day(b.end))
      .reduce((acc, l) => acc + l.montant, 0);
    const firstStart = c.buckets.length ? day(c.buckets[0].start) : '';
    const before = (src: { date: string; montant: number }[]) => src
      .filter(l => l.date && l.date < firstStart).reduce((acc, l) => acc + l.montant, 0);
    let runExpInt = before(internes);
    let runExpExt = before(externes);
    return c.buckets.map(b => {
      const ts = b.tsWip ?? zero;
      const expInt = sumIn(internes, b);
      const expExt = sumIn(externes, b);
      // Cumuls depuis l'origine (ouverture comprise), dans les deux vues : la courbe Résultat
      // est toujours cumulée (demande du 2026-12-23) — facturé cumulé ÷ dépense cumulée.
      const cumInvoiced = run.invoicedTtc + b.invoiced;
      const cumExpense  = runExpInt + runExpExt + expInt + expExt;
      if (!cumul) {
        run.invoicedTtc += b.invoiced;
        runExpInt       += expInt;
        runExpExt       += expExt;
        return { bucket: b, invoiced: b.invoiced, tsInvoiced: b.tsInvoiced ?? 0, wip: b.wip, tsWip: ts,
                 payments: b.payments, tsPayments: b.tsPayments ?? 0,
                 expense: expInt + expExt, expenseInt: expInt, expenseExt: expExt, cumInvoiced, cumExpense };
      }
      runExpInt       += expInt;
      runExpExt       += expExt;
      runTsInvoiced   += b.tsInvoiced ?? 0;
      runTsPayments   += b.tsPayments ?? 0;
      run.invoicedTtc += b.invoiced;
      run.pending     += b.wip.pending;
      run.invoiced    += b.wip.invoiced;
      run.rejected    += b.wip.rejected;
      run.payments    += b.payments;
      runTs.pending   += ts.pending;
      runTs.invoiced  += ts.invoiced;
      runTs.rejected  += ts.rejected;
      return {
        bucket:   b,
        invoiced: run.invoicedTtc,
        tsInvoiced: runTsInvoiced,
        wip:      { pending: run.pending, invoiced: run.invoiced, rejected: run.rejected },
        tsWip:    { ...runTs },
        payments: run.payments,
        tsPayments: runTsPayments,
        expense:  runExpInt + runExpExt,
        expenseInt: runExpInt,
        expenseExt: runExpExt,
        cumInvoiced,
        cumExpense,
      };
    });
  });

  /** Total d'une série : la somme de la plage, ou la valeur cumulée en fin de plage. */
  private seriesTotal(rangeTotal: number, opening: number): number {
    return this.chartView() === 'CUMUL' ? opening + rangeTotal : rangeTotal;
  }

  /** La période qui contient aujourd'hui — surlignée sur les graphiques. */
  private readonly currentBucketKey = computed(() => {
    const now = new Date();
    const g = this.chartGranularity();
    if (g === 'YEAR') return String(now.getFullYear());
    if (g === 'QUARTER') return `${now.getFullYear()}-Q${Math.floor(now.getMonth() / 3) + 1}`;
    return toYearMonth(now);
  });

  /**
   * Facturation — la série d'origine. Une seule facture dans la période : son numéro et sa
   * date en pastille, comme avant ; plusieurs : leur nombre (le détail est dans l'onglet
   * Factures, où mène le clic).
   */
  private readonly invoicedBars = computed<ChartBar[]>(() => {
    this.translate.currentLang();
    return this.chartSeries().map(({ bucket, invoiced, tsInvoiced }) => {
      // Facturé du WIP de l'affaire (orange) + facturé des TS (orange foncé), empilés.
      const affInvoiced = invoiced - tsInvoiced;
      const lines = [
        this.bucketLongLabel(bucket),
        `${this.translate.instant('AFFAIRES.DETAIL.CHARTS.INV_AFFAIRE')} : ${this.money(affInvoiced, undefined, bucket.end)}`,
        `${this.translate.instant('AFFAIRES.DETAIL.CHARTS.INV_TS')} : ${this.money(tsInvoiced, undefined, bucket.end)}`,
      ];
      // Pastille : seulement les deux parts (demande du 2026-12-15) ; total, numéro et nombre
      // de factures restent dans le tableau sous le graphique.
      return {
        // Pas de `highlight` sur le mois en cours : dès qu'une barre en porte un, la lib
        // peint toutes les AUTRES en gris — un mois à 119 k passait pour une barre vide.
        label: this.bucketShortLabel(bucket), value: invoiced, tooltipLines: lines,
        segments: [{ value: affInvoiced, variant: 'warning' as const }, { value: tsInvoiced, variant: 'tertiary' as const }],
        key: bucket.key,
      };
    });
  });

  private readonly wipBars = computed<ChartBar[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant('AFFAIRES.DETAIL.CHARTS.' + k);
    return this.chartSeries().map(({ bucket, wip, tsWip }) => {
      const value = this.wipOf(wip);
      // WIP de l'affaire (bleu) + WIP des TS (bleu foncé), empilés ; statuts cochés dans les deux.
      const tsValue  = this.wipOf(tsWip);
      const affValue = value - tsValue;
      // Pastille : seulement les deux parts du WIP (demande du 2026-12-15) — le détail par
      // statut reste dans le tableau sous le graphique.
      const lines = [this.bucketLongLabel(bucket),
        `${t('WIP_AFFAIRE')} : ${this.money(affValue, undefined, bucket.end)}`,
        `${t('WIP_TS')} : ${this.money(tsValue, undefined, bucket.end)}`];
      return {
        label:        this.bucketShortLabel(bucket),
        value,
        tooltipLines: lines,
        segments:     [{ value: affValue, variant: 'pending' as const }, { value: tsValue, variant: 'refused' as const }],
        // Pas de `highlight` (la lib peindrait les autres barres en gris), comme la facturation.
        key:          bucket.key,
      };
    });
  });

  private readonly paymentBars = computed<ChartBar[]>(() => {
    this.translate.currentLang();
    return this.chartSeries().map(({ bucket, payments }) => {
      // Une seule barre verte (demande du 2026-12-15) ; pastille : le mois et l'encaissé.
      const lines = [
        this.bucketLongLabel(bucket),
        `${this.translate.instant('AFFAIRES.DETAIL.CHARTS.COLLECTED')} : ${this.money(payments, undefined, bucket.end)}`,
      ];
      return { label: this.bucketShortLabel(bucket), value: payments, tooltipLines: lines, key: bucket.key };
    });
  });

  /**
   * Dépense (2026-12-22) : une barre rouge empilée par nature de dépense. Pour le moment une
   * seule part, la Dépense interne (coût des heures Timesheet, onglet Dépense interne) ; une
   * autre dépense viendra s'empiler dessus comme un segment de plus.
   */
  private readonly expenseBars = computed<ChartBar[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant('AFFAIRES.DETAIL.CHARTS.' + k);
    return this.chartSeries().map(({ bucket, expense, expenseInt, expenseExt, cumInvoiced, cumExpense }) => {
      const lines = [
        this.bucketLongLabel(bucket),
        `${t('EXP_INTERNAL')} : ${this.money(expenseInt, undefined, bucket.end)}`,
        `${t('EXP_EXTERNAL')} : ${this.money(expenseExt, undefined, bucket.end)}`,
      ];
      const pct = this.resultPct(cumInvoiced, cumExpense);
      if (pct != null) lines.push(`${t('EXP_RESULT_LINE')} : ${this.resultPctText(pct)}`);
      return {
        label: this.bucketShortLabel(bucket), value: expense, tooltipLines: lines,
        segments: [{ value: expenseInt, variant: 'danger' as const }, { value: expenseExt, variant: 'secondary' as const }],
        key: bucket.key,
      };
    });
  });

  /**
   * Carte du graphique Dépense (2026-12-22) : total facturé ÷ total dépense (interne + externe)
   * sur la plage affichée — sommes des périodes, ou valeurs de fin de plage en vue cumulée,
   * comme les barres. ≥ 1 : le facturé couvre la dépense (vert) ; < 1 : la dépense le dépasse
   * (rouge) ; sans dépense, pas de ratio (gris).
   */
  readonly chartExpenseKpi = computed<{ value: string; detail: string; tone: 'good' | 'bad' | 'none' }>(() => {
    this.translate.currentLang();
    const t = (k: string, p?: object) => this.translate.instant('AFFAIRES.DETAIL.CHARTS.' + k, p);
    const series = this.chartSeries();
    const cumul = this.chartView() === 'CUMUL';
    const total = (f: (x: typeof series[number]) => number) => cumul
      ? (series.length ? f(series.at(-1)!) : 0)
      : series.reduce((acc, x) => acc + f(x), 0);
    const invoiced = total(x => x.invoiced);
    const expense  = total(x => x.expense);
    const detail = `${t('EXP_KPI_INVOICED')} : ${this.money(invoiced)} · ${t('EXP_KPI_EXPENSE')} : ${this.money(expense)}`;
    if (expense <= 0) return { value: '—', detail, tone: 'none' };
    const ratio = invoiced / expense;
    // Ratio affiché en pourcentage : 1,12 → 112 %.
    const value = ratio.toLocaleString(this.translate.currentLang() || 'fr',
      { style: 'percent', minimumFractionDigits: 0, maximumFractionDigits: 0 });
    return { value, detail, tone: ratio >= 1 ? 'good' : 'bad' };
  });

  /** Résultat d'une période : facturé / dépense en % ; null sans dépense (pas de point). */
  private resultPct(invoiced: number, expense: number): number | null {
    return expense > 0 ? invoiced / expense * 100 : null;
  }

  private resultPctText(pct: number): string {
    return (pct / 100).toLocaleString(this.translate.currentLang() || 'fr',
      { style: 'percent', minimumFractionDigits: 0, maximumFractionDigits: 0 });
  }

  /**
   * Courbe « Résultat » du graphique Dépense (demande du 2026-12-23) : toujours CUMULÉE —
   * facturé cumulé ÷ dépense cumulée depuis l'origine de l'affaire, à la fin de chaque période,
   * en %. Point vert à 100 % et plus, rouge en dessous ; repère pointillé à 100 %.
   */
  private readonly resultLine = computed<ChartLine>(() => {
    this.translate.currentLang();
    const points = this.chartSeries().map(x => this.resultPct(x.cumInvoiced, x.cumExpense));
    return {
      points,
      labels: points.map(p => p == null ? '' : this.resultPctText(p)),
      pointColors: points.map(p => p != null && p >= 100 ? '#1F8A66' : '#C23B3B'),
      color: '#2C5F6E',
      reference: 100,
      // La courbe cumulée part de 0 % au bord gauche (demande du 2026-12-23), puis monte au premier mois.
      origin: 0,
      format: v => this.resultPctText(v),
    };
  });

  /** Légende d'une série dans le graphique combiné : l'unité y est dite, HT ou TTC. */
  private combineLabel(id: ChartSlideId): string {
    const key = id === 'WIP' ? 'WIP_HT' : id === 'INVOICED' ? 'INVOICED' : id === 'EXPENSE' ? 'EXPENSE' : 'COLLECTED_TTC';
    return this.translate.instant('AFFAIRES.DETAIL.CHARTS.' + key);
  }

  /**
   * Combiné — les séries sélectionnées (Ctrl + clic) côte à côte, dans l'ordre du chemin
   * de l'argent : WIP (HT), facturé, encaissé (TTC). Le WIP suit les statuts cochés, comme
   * sa diapositive. Le seul taux affiché rapporte l'encaissé au facturé, tous deux TTC, et
   * seulement quand les deux sont sélectionnés : un taux contre le WIP mélangerait HT et TTC.
   */
  private readonly compareBars = computed<ChartBar[]>(() => {
    this.translate.currentLang();
    const sel = this.chartSelection();
    if (sel.length < 2) return [];
    const current = this.currentBucketKey();
    const withRate = sel.includes('INVOICED') && sel.includes('PAYMENTS');
    return this.chartSeries().map(({ bucket, invoiced, wip, payments, expense, cumInvoiced, cumExpense }) => {
      const values: Record<ChartSlideId, number> = { WIP: this.wipOf(wip), INVOICED: invoiced, PAYMENTS: payments, EXPENSE: expense };
      const lines = [this.bucketLongLabel(bucket)];
      for (const id of sel) {
        let line = `${this.combineLabel(id)} : ${this.money(values[id], undefined, bucket.end)}`;
        if (id === 'PAYMENTS' && withRate && invoiced > 0) {
          line += ` · ${this.translate.instant('AFFAIRES.DETAIL.CHARTS.CMP_COLLECTED_RATE',
            { pct: Math.round(payments / invoiced * 100) })}`;
        }
        lines.push(line);
      }
      if (sel.includes('EXPENSE')) {
        const pct = this.resultPct(cumInvoiced, cumExpense);
        if (pct != null) lines.push(`${this.translate.instant('AFFAIRES.DETAIL.CHARTS.EXP_RESULT_LINE')} : ${this.resultPctText(pct)}`);
      }
      return {
        label:        this.bucketShortLabel(bucket),
        value:        Math.max(...sel.map(id => values[id])),
        tooltipLines: lines,
        highlight:    bucket.key === current,
        group:        sel.map(id => ({ value: values[id], variant: COMBINE_VARIANT[id] })),
        key:          bucket.key,
      };
    });
  });

  /** « WIP et facturé », « WIP, facturé et encaissé » — le sujet du titre combiné. */
  private combineSeriesName(sel: ChartSlideId[]): string {
    const t = (k: string) => this.translate.instant('AFFAIRES.DETAIL.CHARTS.' + k);
    const names = sel.map(id => t('CMP_NAME_' + id));
    const joined = names.length > 1
      ? `${names.slice(0, -1).join(', ')} ${t('CMP_AND')} ${names.at(-1)}`
      : names[0] ?? '';
    return joined.charAt(0).toUpperCase() + joined.slice(1);
  }

  // ── Lignes de référence ───────────────────────────────────────────────────

  /** Vue cumulée : le budget, plus les TS intégrés s'ils sont comptés. */
  private readonly chartBudgetTarget = computed(() => {
    const ts = this.chartIncludeTs() ? (this.raf()?.montantTsIntegres ?? 0) : 0;
    return this.budgetTotal() + ts;
  });

  private readonly chartBudgetLabel = computed(() => {
    this.translate.currentLang();
    const key = this.chartIncludeTs() && (this.raf()?.montantTsIntegres ?? 0) > 0
      ? 'AFFAIRES.DETAIL.CHARTS.TARGET_BUDGET_TS' : 'AFFAIRES.DETAIL.CHARTS.TARGET_BUDGET';
    return this.translate.instant(key);
  });

  /**
   * Durée de l'affaire en mois absolus (année × 12 + mois), bornes incluses : ses dates de
   * début et de fin, ou à défaut l'étendue servie par le serveur. null = rien à répartir.
   */
  private readonly objectiveSpan = computed<{ first: number; last: number; months: number } | null>(() => {
    const a = this.affaire(), c = this.charts();
    const debut = a?.dateDebut || c?.dataFrom || null;
    const fin   = a?.dateFin   || c?.dataTo   || null;
    if (!debut || !fin) return null;
    const d = monthIndex(debut), f = monthIndex(fin);
    const first = Math.min(d, f), last = Math.max(d, f);
    return { first, last, months: last - first + 1 };
  });

  /**
   * L'objectif du graphique Facturation d'origine, en vue par période : le budget déclaré
   * réparti linéairement sur la durée de l'affaire, rapporté à une période PLEINE (mois,
   * trimestre, année) — c'est la ligne pointillée. Ce n'est pas un objectif saisi.
   */
  private readonly invoicedPeriodTarget = computed(() => {
    const span = this.objectiveSpan();
    const b = this.budgetTotal();
    if (!span || b <= 0) return 0;
    const perBucket = this.chartGranularity() === 'YEAR' ? 12 : this.chartGranularity() === 'QUARTER' ? 3 : 1;
    return (b / span.months) * perBucket;
  });

  /**
   * Objectif d'UNE période du tableau : la part du budget déclaré qui tombe dans ses mois
   * compris dans la durée de l'affaire. Un mois hors de l'affaire vaut 0, un trimestre à
   * cheval n'en compte que les mois couverts : la somme des périodes ne dépasse jamais le
   * budget déclaré, et lui est égale quand la plage couvre toute l'affaire.
   * (Avant : l'objectif plein était recopié sur chaque ligne affichée, et la durée bornée à
   * 60 mois — un tableau plus large que l'affaire dépassait donc le budget.)
   */
  private bucketObjective(bucket: { start: string; end: string }): number {
    const span = this.objectiveSpan();
    const b = this.budgetTotal();
    if (!span || b <= 0) return 0;
    const covered = Math.min(span.last, monthIndex(bucket.end)) - Math.max(span.first, monthIndex(bucket.start)) + 1;
    return covered > 0 ? b * covered / span.months : 0;
  }

  private chartOptions(ariaTitle: string, total: number, variant: NonNullable<BarChartOptions['variant']>,
                       legend: BarChartLegendItem[], target: number, targetLabel: string): BarChartOptions {
    const withLine = target > 0;
    return {
      orientation:  'vertical',
      height:       '240px',
      variant,
      clickable:    true,
      yAxis:        { ticks: 4, format: v => this.compactAmount(v) },
      // Montant écrit dans chaque barre, sans survol. Le texte est le `dataLabel` posé par
      // withDataLabels() ; une barre trop basse ou groupée le reçoit au-dessus (repli de la lib).
      // Montants écrits par ChartValuesDirective au-dessus des barres (demande du 2026-12-16).
      showValues:    false,
      valuePosition: 'inside',
      target:       withLine ? target : undefined,
      targetLabel:  withLine ? `${targetLabel} : ${this.money(target)}` : undefined,
      legend:       withLine ? [...legend, { label: targetLabel, variant: 'neutral', line: true }] : legend,
      emptyMessage: this.translate.instant('AFFAIRES.DETAIL.CHARTS.EMPTY_RANGE'),
      ariaLabel:    `${ariaTitle} — ${this.chartRangeLabel()} — ${this.money(total)}`,
    };
  }

  /**
   * Étiquette de chaque barre : le montant complet avec sa devise (« 190 000 € ») ; l'axe,
   * lui, reste compact (« 190 k »). Rien sur une barre à zéro. Graphique combiné
   * (2 ou 3 séries côte à côte) : chaque série écrit son propre montant dans sa colonne
   * (`dataLabel` d'entrée de groupe, lib ≥ 5.15, texte vertical) — la `value` de la barre
   * n'est que la plus haute, l'écrire seule induirait en erreur. Chaîne vide = pas d'étiquette.
   */
  private withDataLabels(bars: ChartBar[]): ChartBar[] {
    // Montant complet avec sa devise (« 8 000 € », demande du 2026-12-15) plutôt que « 8 k » :
    // même conversion que la pastille (taux du mois de fin de la période), décimales nulles
    // retirées pour tenir dans la barre (« 8 000,00 € » → « 8 000 € »).
    const ends = new Map((this.charts()?.buckets ?? []).map(bk => [bk.key, bk.end]));
    const label = (v: number, key: string) => v > 0
      ? this.money(v, undefined, ends.get(key)).replace(/,0+(?=\D*$)/, '')
      : '';
    return bars.map(b => (b.group?.length ?? 0) > 1
      ? { ...b, dataLabel: '', group: b.group!.map(g => ({ ...g, dataLabel: label(g.value, b.key) })) }
      : { ...b, dataLabel: label(b.value, b.key) });
  }

  // ── Les trois diapositives ────────────────────────────────────────────────

  /**
   * Tout ce qu'une diapositive affiche, prêt à rendre : le gabarit n'a qu'une boucle, et
   * les trois graphiques ne peuvent pas diverger de forme (en-tête, total, axe, légende).
   */
  readonly chartSlides = computed<ChartSlideView[]>(() =>
    this.buildChartSlides().map(s => ({ ...s, colWidth: this.chartColWidth(s.bars), colMax: this.chartColMax(s.bars), colGap: this.chartColGap(s.bars),
      valueLabels: s.id === 'COMPARE'
        ? s.bars.map(b => (b.group ?? []).map(g => ({ text: g.dataLabel ?? '', color: VALUE_TEXT_COLOR[g.variant] ?? 'inherit', value: g.value })))
        : this.singleValueLabels(s.bars, s.options.variant),
      // Courbe « Résultat » aussi dans le graphique combiné dès que Dépense est cochée (2026-12-24).
      line: s.id === 'EXPENSE' || (s.id === 'COMPARE' && this.chartSelection().includes('EXPENSE'))
        ? this.resultLine() : null })));

  /**
   * Vues WIP / Facturation / Paiements : un montant par segment non nul (WIP et TS WIP,
   * Facturé WIP et Facturé TS WIP), sinon le montant de la barre, dans la couleur du segment,
   * écrits en entier au-dessus de la barre par ChartValuesDirective (demande du 2026-12-16).
   */
  private singleValueLabels(bars: ChartBar[], slideVariant?: string): ChartValueLabel[][] {
    const ends = new Map((this.charts()?.buckets ?? []).map(bk => [bk.key, bk.end]));
    const fmt = (v: number, key: string) => this.money(v, undefined, ends.get(key)).replace(/,0+(?=\D*$)/, '');
    return bars.map(b => {
      const segs = (b.segments ?? []).filter(sg => sg.value > 0);
      if (segs.length) return segs.map(sg => ({ text: fmt(sg.value, b.key), color: VALUE_TEXT_COLOR[sg.variant ?? ''] ?? 'inherit', value: sg.value }));
      return b.value > 0 ? [{ text: fmt(b.value, b.key), color: VALUE_TEXT_COLOR[slideVariant ?? ''] ?? 'inherit', value: b.value }] : [];
    });
  }

  /**
   * Largeur des colonnes adaptée au contenu (demande du 2026-12-15) : assez large pour le
   * montant le plus long écrit dans une barre (« 1 250 000 € ») et pour le libellé du mois,
   * jamais moins de 5rem. Graphique combiné : une colonne étroite par série (textes verticaux).
   * Appliquée par la variable CSS --chart-col-w (voir .chart-plot dans les styles).
   */
  private chartColWidth(bars: ChartBar[]): string {
    const series = Math.max(1, ...bars.map(b => b.group?.length ?? 1));
    // Barres groupées : montants à l'horizontale, chaque série prend la largeur de son plus long montant.
    if (series > 1) {
      const longestItem = Math.max(0, ...bars.flatMap(b => (b.group ?? []).map(g => (g.dataLabel ?? '').length)));
      return `max(${Math.max(5, series * 2.25)}rem, calc(${series} * (${longestItem}ch + 0.5rem)))`;
    }
    const longest = Math.max(0, ...bars.map(b => Math.max((b.dataLabel ?? '').length,
      ...b.label.split('\n').map(l => l.length))));
    return `max(5rem, calc(${longest}ch + 1.5rem))`;
  }

  /**
   * Peu de périodes → barres plus larges (demande du 2026-12-15) : les colonnes s'étirent
   * pour occuper la place libre, jusqu'à ce plafond ; à partir de 9 périodes elles gardent
   * leur largeur de contenu (chartColWidth).
   */
  private chartColMax(bars: ChartBar[]): string {
    const n = bars.length;
    const cap = n <= 2 ? 16 : n <= 4 ? 12 : n <= 6 ? 9 : n <= 8 ? 7 : 0;
    return cap ? `max(var(--chart-col-w, 5rem), ${cap}rem)` : 'var(--chart-col-w, 5rem)';
  }

  /** Écart entre les barres (demande du 2026-12-15) : 3rem pour 1-2 périodes, puis de moins en
   *  moins jusqu'à l'écart d'origine de la lib (0,5rem) à partir de 13 périodes. */
  private chartColGap(bars: ChartBar[]): string {
    const n = bars.length;
    return n <= 2 ? '3rem' : n <= 4 ? '2rem' : n <= 6 ? '1.5rem' : n <= 8 ? '1rem' : n <= 12 ? '0.75rem' : '0.5rem';
  }

  private buildChartSlides(): Omit<ChartSlideView, 'colWidth' | 'colMax' | 'colGap' | 'valueLabels' | 'line'>[] {
    this.translate.currentLang();
    const c = this.charts();
    const t = (k: string, p?: object) => this.translate.instant('AFFAIRES.DETAIL.CHARTS.' + k, p);
    const cumul = this.chartView() === 'CUMUL';
    const suffix = '_' + this.chartGranularity() + (cumul ? '_CUMUL' : '');

    const invoicedTotal = this.seriesTotal(c?.totalInvoiced ?? 0, c?.openingInvoiced ?? 0);
    const wipTotal = c ? (cumul
      ? (this.chartSeries().length ? this.wipOf(this.chartSeries().at(-1)!.wip) : this.wipOf(c.openingWip))
      : this.wipOf(c.totalWip)) : 0;
    const paymentsTotal = this.seriesTotal(c?.totalPayments ?? 0, c?.openingPayments ?? 0);
    const expenseSeries = this.chartSeries().map(x => x.expense);
    const expenseTotal  = cumul ? (expenseSeries.at(-1) ?? 0) : expenseSeries.reduce((a, v) => a + v, 0);

    const invoicedTarget = cumul ? this.chartBudgetTarget() : this.invoicedPeriodTarget();
    const invoicedTargetLabel = cumul ? this.chartBudgetLabel()
      : t('TARGET_' + this.chartGranularity());
    const budget = cumul ? this.chartBudgetTarget() : 0;

    const invoicedTitle = t('INV_TITLE' + suffix);
    const wipTitle      = t('WIP_TITLE' + suffix);
    const payTitle      = t('PAY_TITLE' + suffix);
    const expTitle      = t('EXP_TITLE' + suffix);
    const sel           = this.chartSelection();
    const cmpTitle      = t('CMP_TITLE' + suffix, { series: this.combineSeriesName(sel) });
    const totals: Record<ChartSlideId, number> = { WIP: wipTotal, INVOICED: invoicedTotal, PAYMENTS: paymentsTotal, EXPENSE: expenseTotal };
    // Le total du libellé accessible : le facturé s'il est affiché, sinon l'encaissé, sinon le WIP.
    const cmpAriaTotal  = totals[sel.includes('INVOICED') ? 'INVOICED' : sel.includes('PAYMENTS') ? 'PAYMENTS' : 'WIP'];

    // Ligne sous le titre : seulement ce que les indicateurs du haut ne disent pas. Le total
    // et le nombre de factures y sont déjà ; restent la moyenne par période (vue par
    // période seulement : en cumul, la dernière barre EST le total) et l'objectif, comparé
    // au cumul des objectifs de la plage en vue par période, au budget en vue cumulée.
    const stats =(total: number, objective: number, objectiveLabel: string) => {
      const s: ChartSlideView['stats'] = [];
      // « Moyenne / période » puis « Objectif atteint » / « Budget consommé » retirés (demandes du
      // 2026-12-15). Pour remettre l'objectif :
      // if (objective > 0) s.push({ label: objectiveLabel, value: `${Math.round(total / objective * 100)} %` });
      void total; void objective; void objectiveLabel;
      return s;
    };
    const invoicedObjective = cumul ? this.chartBudgetTarget()
      : (c?.buckets ?? []).reduce((acc, b) => acc + this.bucketObjective(b), 0);
    const objectiveLabel = t(cumul ? 'STAT_BUDGET' : 'STAT_TARGET');

    return [
      {
        id: 'INVOICED', title: invoicedTitle,
        stats: stats(invoicedTotal, invoicedObjective, objectiveLabel),
        note: null,
        bars: this.withDataLabels(this.invoicedBars()),
        options: this.chartOptions(invoicedTitle, invoicedTotal, 'warning',
          [{ label: t('INV_AFFAIRE'), variant: 'warning' }, { label: t('INV_TS'), variant: 'tertiary' }],
          invoicedTarget, invoicedTargetLabel),
      },
      {
        id: 'WIP', title: wipTitle,
        stats: stats(wipTotal, 0, ''),
        note: this.chartWipModeOnlyTs() ? t('WIP_TS_ONLY') : null,
        bars: this.withDataLabels(this.wipBars()),
        options: this.chartOptions(wipTitle, wipTotal, 'pending',
          this.chartIncludeTs()
            ? [{ label: t('WIP_AFFAIRE'), variant: 'pending' }, { label: t('WIP_TS'), variant: 'refused' }]
            : [{ label: t('WIP_AFFAIRE'), variant: 'pending' }],
          budget, this.chartBudgetLabel()),
      },
      {
        id: 'PAYMENTS', title: payTitle,
        stats: stats(paymentsTotal, cumul ? budget : 0, objectiveLabel),
        note: null,
        bars: this.withDataLabels(this.paymentBars()),
        options: this.chartOptions(payTitle, paymentsTotal, 'success',
          [{ label: t(cumul ? 'COLLECTED_CUMUL' : 'COLLECTED'), variant: 'success' }],
          budget, this.chartBudgetLabel()),
      },
      {
        id: 'EXPENSE', title: expTitle,
        stats: [],
        note: null,
        bars: this.withDataLabels(this.expenseBars()),
        // Pas de ligne de budget : le coût interne ne se compare pas au budget de vente.
        options: this.chartOptions(expTitle, expenseTotal, 'danger',
          [{ label: t('EXP_INTERNAL'), variant: 'danger' }, { label: t('EXP_EXTERNAL'), variant: 'secondary' },
           { label: t('EXP_RESULT_LINE'), variant: 'neutral', line: true }], 0, ''),
      },
      {
        id: 'COMPARE', title: cmpTitle,
        // « Encaissé / facturé » retiré (demande du 2026-12-15). Pour le remettre :
        // sel.includes('INVOICED') && sel.includes('PAYMENTS') && invoicedTotal > 0
        //   ? [{ label: t('CMP_STAT_COLLECTED'), value: `${Math.round(paymentsTotal / invoicedTotal * 100)} %` }] : []
        stats: [],
        // Note « WIP en HT ; facturé et encaissé en TTC » retirée (demande du 2026-12-15) ;
        // pour la remettre : sel.includes('WIP') && sel.length > 1 ? t('CMP_UNITS_NOTE') : null
        note: null,
        bars: this.withDataLabels(this.compareBars()),
        // Montants écrits par ChartValuesDirective (couleur de la barre, empilés s'ils se chevauchent).
        options: { ...this.chartOptions(cmpTitle, cmpAriaTotal, 'tertiary',
          [...sel.map(id => ({ label: this.combineLabel(id), variant: COMBINE_VARIANT[id] })),
           ...(sel.includes('EXPENSE') ? [{ label: t('EXP_RESULT_LINE'), variant: 'neutral' as const, line: true }] : [])],
          budget, this.chartBudgetLabel()), showValues: false },
      },
    ];
  }

  // ── Tableau sous le graphique ─────────────────────────────────────────────

  /**
   * L'histogramme affiché, en tableau — rien de plus, rien de moins :
   *  - une ligne par barre (même période, même ordre), + Total en vue par période — en vue
   *    cumulée la dernière ligne EST le total ;
   *  - une colonne par série affichée, dans l'ordre du graphique (WIP → facturé → encaissé) ;
   *    le WIP s'y lit statut par statut quand plusieurs sont cochés, comme ses segments
   *    empilés, + son total ;
   *  - ce que dit la pastille au survol : nombre de factures / de paiements de la période,
   *    taux encaissé / facturé quand les deux séries sont combinées ;
   *  - la ligne pointillée : objectif de la période (ou budget en cumulé) et % atteint pour
   *    la facturation seule ; budget seul pour les autres graphiques cumulés.
   * Tri et recherche comme les autres tableaux (voir chartTableRows) ; le Total est rendu à
   * part (`total`) pour rester en bas quel que soit le tri. Chaque cellule garde sa valeur
   * brute sous `_<clé>` : on trie des nombres, pas du texte formaté.
   */
  readonly chartTable = computed<{ columns: TableColumn[]; rows: TableRow[]; total: TableRow | null;
                                    target: number | null; targetLabel: string;
                                    targets: Record<string, number> | null }>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant('AFFAIRES.DETAIL.CHARTS.' + k);
    const view     = this.chartViewId();
    const cumul    = this.chartView() === 'CUMUL';
    const series   = this.chartSeries();
    const sel: ChartSlideId[] = view === 'COMPARE' ? this.chartSelection() : [view];
    const combined = sel.length > 1;
    const statuses = WIP_STATUS_ORDER.filter(s => this.chartStatuses().includes(s));
    const withRate = combined && sel.includes('INVOICED') && sel.includes('PAYMENTS');
    const raw      = (key: string) => (row: TableRow) => row['_' + key] as number | null;
    const amount   = (key: string, label: string): TableColumn =>
      ({ key, label, align: 'right', sortable: true, sortAccessor: raw(key) });
    const count    = (key: string, label: string): TableColumn =>
      ({ key, label, align: 'center', sortable: true, sortAccessor: raw(key) });
    const pct      = (part: number, whole: number) => whole > 0 ? `${Math.round(part / whole * 100)} %` : '—';
    const ratio    = (part: number, whole: number) => whole > 0 ? part / whole : null;
    const countLabel = (k: string) => t(cumul ? k + '_PERIOD' : k);

    // La ligne pointillée du graphique affiché (voir chartSlides) : 0 = pas de ligne.
    const target = view === 'INVOICED'
      ? (cumul ? this.chartBudgetTarget() : this.invoicedPeriodTarget())
      : (cumul ? this.chartBudgetTarget() : 0);
    const targetLabel = cumul ? this.chartBudgetLabel() : t('TARGET_' + this.chartGranularity());
    const withReached = view === 'INVOICED' && target > 0;

    // Période : triée dans l'ordre chronologique (index de la barre), pas alphabétique.
    const columns: TableColumn[] = [{ key: 'period', label: t('TABLE_PERIOD'), sortable: true, sortAccessor: raw('period') }];
    // Tableau = colonnes des trois tableaux simples (demandes du 2026-12-15) : pour chaque série
    // affichée, ses deux parts — WIP / TS WIP, Facturé WIP / Facturé TS WIP, Encaissé WIP /
    // Encaissé TS WIP. Graphique combiné compris : il juxtapose les colonnes des séries choisies.
    // Plus de détail par statut, de total par série, de nombre de factures / paiements, de taux
    // encaissé / facturé ni d'objectif.
    const PARTS: Record<ChartSlideId, [string, string, string, string]> = {
      WIP:      ['wipAff', 'WIP_AFFAIRE', 'wipTs', 'WIP_TS'],
      INVOICED: ['invAff', 'INV_AFFAIRE', 'invTs', 'INV_TS'],
      PAYMENTS: ['payAff', 'PAY_AFFAIRE', 'payTs', 'PAY_TS'],
    } as Record<ChartSlideId, [string, string, string, string]>;
    // « Exclure les TS » ne retire que le WIP des TS (le serveur ignore ses lignes) : la colonne
    // TS WIP, toujours à 0, disparaît ; les factures et paiements des TS restent comptés.
    for (const id of sel) {
      // Dépense : une colonne par nature de dépense — pour le moment la Dépense interne seule.
      if (id === 'EXPENSE') {
        columns.push(amount('expInt', t('EXP_INTERNAL')), amount('expExt', t('EXP_EXTERNAL')));
        continue;
      }
      const p = PARTS[id];
      if (!p) continue;
      columns.push(amount(p[0], t(p[1])));
      if (id !== 'WIP' || this.chartIncludeTs()) columns.push(amount(p[2], t(p[3])));
    }
    void statuses; void withRate; void withReached; void count; void countLabel;

    // `at` : fin de la période de la ligne — chaque mois converti à son propre taux, comme le P&L ;
    // absent (ligne Total) = mois en cours.
    const rowOf = (id: string, index: number, period: string, invoiced: number, wip: ChartWipAmounts,
                   payments: number, invoiceCount: number, paymentCount: number, rowTarget: number,
                   tsWip: ChartWipAmounts, tsInvoiced: number, tsPayments: number, expenseInt: number,
                   expenseExt: number, at?: string): TableRow => {
      const wipTotal = this.wipOf(wip);
      const wipTs    = this.wipOf(tsWip);
      const row: TableRow = {
        id, period,
        wip:      this.money(wipTotal, undefined, at),
        invoiced: this.money(invoiced, undefined, at), invoiceCount,
        payments: this.money(payments, undefined, at), paymentCount,
        rate:     pct(payments, invoiced),
        target:   this.money(rowTarget, undefined, at),
        reached:  pct(invoiced, rowTarget),
        _period: index, _wip: wipTotal, _invoiced: invoiced, _invoiceCount: invoiceCount,
        _payments: payments, _paymentCount: paymentCount, _rate: ratio(payments, invoiced),
        _target: rowTarget, _reached: ratio(invoiced, rowTarget),
        wipAff: this.money(wipTotal - wipTs, undefined, at), _wipAff: wipTotal - wipTs,
        wipTs:  this.money(wipTs, undefined, at),            _wipTs:  wipTs,
        invAff: this.money(invoiced - tsInvoiced, undefined, at), _invAff: invoiced - tsInvoiced,
        invTs:  this.money(tsInvoiced, undefined, at),            _invTs:  tsInvoiced,
        payAff: this.money(payments - tsPayments, undefined, at), _payAff: payments - tsPayments,
        payTs:  this.money(tsPayments, undefined, at),            _payTs:  tsPayments,
        expInt: this.money(expenseInt, undefined, at),            _expInt: expenseInt,
        expExt: this.money(expenseExt, undefined, at),            _expExt: expenseExt,
      };
      statuses.forEach(st => {
        row['wip_' + st]  = this.money(wipAmount(wip, st), undefined, at);
        row['_wip_' + st] = wipAmount(wip, st);
      });
      return row;
    };

    // Facturation par période : chaque ligne porte SA part du budget (0 hors de l'affaire),
    // pas l'objectif plein de la ligne pointillée — voir bucketObjective.
    const perBucket = view === 'INVOICED' && !cumul && target > 0;
    const targetOf = (bucket: { start: string; end: string }) => perBucket ? this.bucketObjective(bucket) : target;
    const rows = series.map(({ bucket, invoiced, wip, payments, tsWip, tsInvoiced, tsPayments, expenseInt, expenseExt }, i) => rowOf(
      bucket.key, i, this.bucketLongLabel(bucket), invoiced, wip, payments,
      bucket.invoiceCount, bucket.paymentCount, targetOf(bucket), tsWip, tsInvoiced, tsPayments, expenseInt, expenseExt, bucket.end));
    let total: TableRow | null = null;

    if (!cumul && series.length > 1) {
      const sum = (f: (x: typeof series[number]) => number) => series.reduce((acc, x) => acc + f(x), 0);
      const wipSum: ChartWipAmounts = {
        pending:  sum(x => x.wip.pending),
        invoiced: sum(x => x.wip.invoiced),
        rejected: sum(x => x.wip.rejected),
      };
      const tsWipSum: ChartWipAmounts = {
        pending:  sum(x => x.tsWip.pending),
        invoiced: sum(x => x.tsWip.invoiced),
        rejected: sum(x => x.tsWip.rejected),
      };
      total = rowOf('__total__', series.length, t('TOTAL'), sum(x => x.invoiced), wipSum, sum(x => x.payments),
        sum(x => x.bucket.invoiceCount), sum(x => x.bucket.paymentCount), sum(x => targetOf(x.bucket)),
        tsWipSum, sum(x => x.tsInvoiced), sum(x => x.tsPayments), sum(x => x.expenseInt), sum(x => x.expenseExt));
    }
    const targets = perBucket ? Object.fromEntries(series.map(x => [x.bucket.key, targetOf(x.bucket)])) : null;
    return { columns, rows, total, target: target > 0 ? target : null, targetLabel, targets };
  });

  /** Recherche du tableau (barre d'outils au-dessus), comme les autres tableaux de la fiche. */
  readonly chartTableSearch = signal('');

  /**
   * Tri choisi, attaché au jeu de colonnes où il a été fait : le tableau est recréé quand ses
   * colonnes changent (chartTableKey), sa flèche de tri repart à zéro, le tri aussi.
   */
  private readonly chartTableSortState = signal<{ table: string; sort: TableSort | null } | null>(null);
  private readonly chartTableSort = computed(() => {
    const s = this.chartTableSortState();
    return s && s.table === this.chartTableKey() ? s.sort : null;
  });

  onChartTableSort(event: Parameters<typeof toTableSort>[0]): void {
    this.chartTableSortState.set({ table: this.chartTableKey(), sort: toTableSort(event) });
    this.chartTablePage.set(0);
  }

  onChartTableSearch(value: string): void {
    this.chartTableSearch.set(value);
    this.chartTablePage.set(0);
  }

  // ── Pagination (comme l'historique TS WIP) — côté client, après recherche et tri ──
  readonly chartTablePage     = signal(0);
  readonly chartTablePageSize = signal(20);

  onChartTablePageSize(size: number): void {
    this.chartTablePageSize.set(size);
    this.chartTablePage.set(0);
  }

  /** Périodes trouvées et triées, toutes pages confondues — ce que l'export écrit. */
  private readonly chartTableDataRows = computed<TableRow[]>(() => {
    const { columns, rows } = this.chartTable();
    return sortTableRows(searchTableRows(rows, columns, this.chartTableSearch()), columns, this.chartTableSort());
  });

  /** Le Total est affiché en vue par période, hors recherche (il additionne toutes les périodes). */
  private readonly chartTableShowsTotal = computed(() =>
    !!this.chartTable().total && !this.chartTableSearch().trim());

  readonly chartTableTotalCount = computed(() => this.chartTableDataRows().length);

  readonly chartTableTotalPages = computed(() =>
    Math.max(1, Math.ceil(this.chartTableTotalCount() / this.chartTablePageSize())));

  /**
   * Lignes rendues : recherche, puis tri fait ici (`manualSort`, comme l'historique TS WIP)
   * pour que le Total reste en bas — la lib le trierait avec les autres. Sans tri, l'ordre
   * chronologique des barres. Le Total disparaît pendant une recherche : il additionne
   * toutes les périodes, pas seulement celles trouvées.
   */
  readonly chartTableRows = computed<TableRow[]>(() => {
    const size = this.chartTablePageSize();
    const page = Math.min(this.chartTablePage(), this.chartTableTotalPages() - 1);
    const slice = this.chartTableDataRows().slice(page * size, page * size + size);
    // Total en bas de CHAQUE page : il porte sur toute la plage, pas sur la page.
    const total = this.chartTable().total;
    return total && this.chartTableShowsTotal() ? [...slice, total] : slice;
  });

  /**
   * Excel généré par le backend : il recalcule les montants des mêmes données que le
   * graphique, avec les colonnes du tableau affiché, les lignes trouvées dans l'ordre de
   * l'écran (toutes les pages) et le Total s'il est affiché.
   */
  exportChartTable(): void {
    const view = this.chartViewId();
    const t = this.chartTable();
    const ref = this.affaire()?.reference ?? this.numId;
    this.exportSvc.download(this.exportSvc.affaireChartTable(this.numId, {
      ...this.chartsQuery(),
      statuses:    this.chartStatuses(),
      view,
      selection:   view === 'COMPARE' ? this.chartSelection() : [],
      cumul:       this.chartView() === 'CUMUL',
      target:      t.target,
      targetLabel: t.target ? t.targetLabel : null,
      targets:     t.targets,
      keys:       this.chartTableDataRows().map(r => String(r['id'])),
      withTotal:   this.chartTableShowsTotal(),
    }), `Tableau_graphique_${ref}.xlsx`, this.exporting);
  }

  /** Signature des colonnes du tableau : quand elle change, le gabarit recrée le tableau. */
  readonly chartTableKey = computed(() => this.chartTable().columns.map(c => c.key).join('|'));

  /** Mêmes outils que les autres tableaux de la fiche (tableTools) : tri, colonnes et lignes
   *  redimensionnables, choix des colonnes, Réinitialiser. Tri délégué : voir chartTableRows. */
  readonly chartTableConfig = computed<TableConfig>(() => ({
    showHeader:   false,
    hoverable:    true,
    emptyMessage: this.translate.instant(this.chartTableSearch().trim()
      ? 'AFFAIRES.DETAIL.TOOLBAR.NO_MATCH' : 'AFFAIRES.DETAIL.CHARTS.EMPTY_RANGE'),
    ...tableTools(this.translate),
    ...delegatedSort(null),
  }));

  /** « janv. 2025 – oct. 2026 » : la plage réellement servie, après coupe par le serveur. */
  readonly chartRangeLabel = computed(() => {
    this.translate.currentLang();
    const c = this.charts();
    if (!c || !c.buckets.length) return '';
    return `${this.monthYearLabel(c.from.slice(0, 7))} – ${this.monthYearLabel(c.to.slice(0, 7))}`;
  });

  /** Seuls FORFAIT, REGIE et LIVRABLE déclarent du WIP ; ailleurs seul celui des TS compte. */
  readonly chartWipModeOnlyTs = computed(() => {
    const mode = this.affaire()?.billingMode;
    return mode !== 'FORFAIT' && mode !== 'REGIE' && mode !== 'LIVRABLE';
  });

  // ── Clic sur une barre ────────────────────────────────────────────────────

  /**
   * Chaque barre mène là où vivent ses lignes : Facturation → Factures filtrées sur la
   * période ; WIP → l'onglet où ce WIP se déclare ; Paiements → Paiements filtrés ;
   * Combiné → Factures si le facturé en fait partie (le pivot des trois), sinon Paiements,
   * sinon WIP.
   */
  onChartBarClick(view: ChartViewId, bar: BarChartBar): void {
    const sel = this.chartSelection();
    const slide: ChartSlideId = view !== 'COMPARE' ? view
      : sel.includes('INVOICED') ? 'INVOICED' : sel.includes('PAYMENTS') ? 'PAYMENTS'
      : sel.includes('WIP') ? 'WIP' : 'EXPENSE';
    // Dépense : l'onglet Dépense interne, quand l'affaire l'a (Forfaitaire / Livrable).
    if (slide === 'EXPENSE') {
      const mode = this.affaire()?.billingMode;
      if (mode === 'FORFAIT' || mode === 'LIVRABLE') this.activeTab.set('depense');
      return;
    }
    if (slide === 'WIP') {
      this.activeTab.set(this.chartWipModeOnlyTs() ? 'ts-wip' : 'wip');
      return;
    }
    const bucket = this.charts()?.buckets.find(b => b.key === (bar as ChartBar).key);
    if (!bucket) return;
    const range = [localDay(bucket.start), localDay(bucket.end)];
    if (slide === 'INVOICED') {
      this.invoiceEmittedRange.set(range);
      this.activeTab.set('factures');
    } else {
      this.paymentDateRange.set(range);
      this.activeTab.set('paiements');
    }
  }

  // ── Libellés ──────────────────────────────────────────────────────────────

  private wipStatusLabel(s: ChartWipStatus): string {
    return this.translate.instant('AFFAIRES.DETAIL.CHARTS.STATUS_' + s);
  }

  /** Légende d'axe : « MARS », « MARS 26 » si la plage couvre plusieurs années, « T1 26 », « 2026 ». */
  private bucketShortLabel(b: AffaireChartBucket): string {
    const [y, rest] = b.key.split('-');
    const yy = y.slice(2);
    if (!rest) return y;
    if (rest.startsWith('Q')) {
      return this.translate.instant('AFFAIRES.DETAIL.CHARTS.QUARTER_SHORT', { q: rest.slice(1), yy });
    }
    // Le mois, et l'année sur la ligne du dessous (les libellés de l'axe sont en pre-line) —
    // laissée vide (espace insécable) : ChartYearsDirective y écrit l'année une fois, au centre
    // de ses mois (demande du 2026-12-16).
    const month = this.translate.instant('COMMON.MONTHS_SHORT.M' + Number(rest));
    return `${month}\n\u00a0`;
  }

  /** Année de chaque barre pour ChartYearsDirective (mois seulement : trimestres et années la portent). */
  readonly chartBarYears = computed<(string | null)[]>(() =>
    (this.charts()?.buckets ?? []).map(b => /^\d{4}-\d{2}$/.test(b.key) ? b.key.slice(0, 4) : null));


  /** En tête de pastille : « mars 2026 », « T1 2026 », « 2026 ». */
  private bucketLongLabel(b: AffaireChartBucket): string {
    const [y, rest] = b.key.split('-');
    if (!rest) return y;
    if (rest.startsWith('Q')) {
      return this.translate.instant('AFFAIRES.DETAIL.CHARTS.QUARTER_LONG', { q: rest.slice(1), year: y });
    }
    return this.monthYearLabel(b.key);
  }

  private monthYearLabel(ym: string): string {
    const [y, m] = ym.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString(this.chartLocale(), { month: 'short', year: 'numeric' });
  }

  /** Graduation de l'axe : « 12 k », « 1,2 M » — le montant exact est dans la pastille. */
  private compactAmount(v: number): string {
    return new Intl.NumberFormat(this.chartLocale(), { notation: 'compact', maximumFractionDigits: 1 }).format(v);
  }

  private chartLocale(): string {
    const lang = this.translate.currentLang() || 'fr';
    return lang.startsWith('en') ? 'en-GB' : lang.startsWith('ar') ? 'ar' : 'fr-FR';
  }

  // ═══ Onglets ══════════════════════════════════════════════════════════════

  readonly tabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    // L'onglet « Facturation » (les écrans par mode AV / JAL / TM / CP / RMB) est
    // supprimé — pas masqué. Il n'est plus conditionné à `billingMode`, il n'existe plus.
    const tabs: TabItem[] = [
      { id: 'overview', label: t('AFFAIRES.DETAIL.TABS.OVERVIEW') },
      { id: 'ts',       label: t('AFFAIRES.DETAIL.TABS.BUDGET_TS'), count: this.tsList().length },
      // TS WIP (submit -> client confirms -> DF validates) is unconditional, like Budget
      // TS above — a TS can exist on any affaire regardless of billingMode.
      { id: 'ts-wip',   label: t('AFFAIRES.DETAIL.TABS.TS_WIP') },
    ];
    // WIP n'a de sens que pour Forfaitaire, Régie et Livrable — les autres modes n'ont
    // pas de notion de travail en cours (ou de livrables à facturer) à valider avant
    // facturation.
    const wipMode = this.affaire()?.billingMode;
    if (wipMode === 'FORFAIT' || wipMode === 'REGIE' || wipMode === 'LIVRABLE') {
      tabs.push({ id: 'wip', label: t('AFFAIRES.DETAIL.TABS.WIP') });
    }
    // Ressources (taux TM par collaborateur) n'a de sens qu'en mode TM — AV/CP n'ont pas
    // de notion de ressource facturée à un taux individuel.
    if (wipMode === 'REGIE') {
      tabs.push({ id: 'ressources', label: t('AFFAIRES.DETAIL.TABS.RESSOURCES') });
    }
    // Dépense : visibilité en lecture seule des heures Timesheet + coût interne estimé,
    // pour les affaires Forfaitaire/Livrable — Régie a déjà cette information (et plus)
    // dans l'onglet Ressources ci-dessus. Timesheet n'a aucune notion de mode de
    // facturation : les heures peuvent être saisies quel que soit le mode de l'affaire.
    if (wipMode === 'FORFAIT' || wipMode === 'LIVRABLE') {
      tabs.push({ id: 'depense', label: t('AFFAIRES.DETAIL.TABS.DEPENSE') });
    }
    // Sous-traitance : les sous-traitances de l'affaire, quel que soit le mode de facturation.
    tabs.push({ id: 'sous-traitance', label: t('AFFAIRES.DETAIL.TABS.SOUS_TRAITANCE') });
    tabs.push(
      { id: 'factures',  label: t('AFFAIRES.DETAIL.TABS.INVOICES'), count: this.invoices().length },
      { id: 'paiements', label: t('AFFAIRES.DETAIL.TABS.PAYMENTS'), count: this.payments().length },
      // Frais remboursables : présent sur TOUTE affaire, quel que soit le mode de
      // facturation — les frais ne sont plus un mode mais une opération de la fiche.
      { id: 'frais',     label: t('AFFAIRES.EXPENSES.TAB') },
      // L'ancien onglet « Historique » est devenu « Activité » : un panneau latéral ouvert
      // depuis la carte « Actions rapides » (activityLogOpen).
    );
    return tabs;
  });

  /** Guide de la fiche : en-tête, panneau, indicateurs, puis un passage par onglet visible. */
  readonly guideSteps = computed<GuideStep[]>(() => [
    guideStep('INTRO',   'work'),
    guideStep('HEADER',  'badge',         'affaire-header'),
    guideStep('DETAILS', 'info',          'affaire-details'),
    guideStep('ACTIONS', 'bolt',          'affaire-actions'),
    guideStep('KPIS',    'monitoring',    'affaire-kpis'),
    guideStep('TABS',    'tab',           'affaire-tabs'),
    ...this.tabs().flatMap(t => {
      const s = GUIDE_TAB_STEPS[t.id];
      return s ? [guideStep(s.key, s.icon, s.target, t.id)] : [];
    }),
    guideStep('DRAWER',  'event_note', undefined, undefined, 'daf-drawer button[aria-controls]'),
    guideStep('END',     'help'),
  ]);

  /** Onglet ouvert avant le guide : on y revient à sa fermeture. */
  private tabBeforeGuide: string | null = null;

  onGuideTab(tab: string): void {
    this.tabBeforeGuide ??= this.activeTab();
    this.activeTab.set(tab);
  }

  onGuideClosed(): void {
    if (this.tabBeforeGuide) this.activeTab.set(this.tabBeforeGuide);
    this.tabBeforeGuide = null;
  }

  // ═══ Barres d'outils (recherche + filtre + export) ════════════════════════

  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return {
      title:       t('AFFAIRES.DETAIL.TOOLBAR.FILTERS'),
      applyLabel:  t('AFFAIRES.DETAIL.TOOLBAR.APPLY'),
      cancelLabel: t('AFFAIRES.DETAIL.MODAL.CANCEL'),
      resetLabel:  t('AFFAIRES.DETAIL.TOOLBAR.RESET'),
      triggerLabel: t('AFFAIRES.DETAIL.TOOLBAR.FILTERS'),
    };
  });

  readonly tsFilterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [{
      name:    'statut',
      label:   t('AFFAIRES.DETAIL.INVOICES.STATUS'),
      type:    'multiselect',
      options: [...new Set(this.tsList().map(ts => ts.statut))].sort()
        .map(value => ({ value, label: this.enumText('TS_STATUT', value) })),
    }, {
      name:  'createdRange',
      label: t('AFFAIRES.DETAIL.TOOLBAR.CREATED_PERIOD'),
      type:  'daterange',
    }, {
      name:        'amountMin',
      label:       t('AFFAIRES.DETAIL.TOOLBAR.AMOUNT_MIN'),
      type:        'text',
      placeholder: t('AFFAIRES.DETAIL.TOOLBAR.AMOUNT_PH'),
    }, {
      name:        'amountMax',
      label:       t('AFFAIRES.DETAIL.TOOLBAR.AMOUNT_MAX'),
      type:        'text',
      placeholder: t('AFFAIRES.DETAIL.TOOLBAR.AMOUNT_PH'),
    }, {
      name:  'showDeleted',
      label: t('AFFAIRES.DETAIL.TS.SHOW_DELETED'),
      type:  'checkbox',
    }];
  });

  readonly invoiceFilterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [{
      name:    'statut',
      label:   t('AFFAIRES.DETAIL.INVOICES.STATUS'),
      type:    'multiselect',
      options: [...new Set(this.invoices().map(i => i.statut).filter((s): s is string => !!s))]
        .sort().map(value => ({ value, label: this.enumText('INVOICE_STATUT', value) })),
    }, {
      name:    'type',
      label:   t('AFFAIRES.DETAIL.INVOICES.TYPE'),
      type:    'multiselect',
      options: [...new Set(this.invoices().map(i => this.invoiceTypeKey(i)).filter((s): s is string => !!s))]
        .sort().map(value => ({ value, label: this.invoiceTypeText(value) })),
    }, {
      name:  'emittedRange',
      label: t('AFFAIRES.DETAIL.TOOLBAR.EMITTED_PERIOD'),
      type:  'daterange',
    }, {
      name:  'overdueOnly',
      label: t('AFFAIRES.DETAIL.TOOLBAR.OVERDUE_ONLY'),
      type:  'checkbox',
    }, {
      name:  'showDeleted',
      label: t('AFFAIRES.DETAIL.INVOICES.FILTER_SHOW_DELETED'),
      type:  'checkbox',
    }];
  });

  readonly paymentFilterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [{
      name:    'method',
      label:   t('AFFAIRES.DETAIL.PAYMENTS.METHOD'),
      type:    'multiselect',
      options: [...new Set(this.payments().map(p => p.paymentMethod).filter((m): m is string => !!m))]
        .sort().map(value => ({ value, label: this.enumText('PAYMENT_METHOD', value) })),
    }, {
      name:  'dateRange',
      label: t('AFFAIRES.DETAIL.TOOLBAR.PAYMENT_PERIOD'),
      type:  'daterange',
    }, {
      name:        'amountMin',
      label:       t('AFFAIRES.DETAIL.TOOLBAR.AMOUNT_MIN'),
      type:        'text',
      placeholder: t('AFFAIRES.DETAIL.TOOLBAR.AMOUNT_PH'),
    }, {
      name:        'amountMax',
      label:       t('AFFAIRES.DETAIL.TOOLBAR.AMOUNT_MAX'),
      type:        'text',
      placeholder: t('AFFAIRES.DETAIL.TOOLBAR.AMOUNT_PH'),
    }, {
      name:  'showDeleted',
      label: t('AFFAIRES.DETAIL.PAYMENTS.FILTER_SHOW_DELETED'),
      type:  'checkbox',
    }];
  });

  // Un filterConfig par panneau : `daf-filter` ne seed son état qu'à la création, et chaque
  // barre est recréée au changement d'onglet (`@if`) — sans initialValues, revenir sur un
  // onglet montrait un panneau vide alors que le filtre restait appliqué. Forme interne du
  // panneau : select → string[], checkbox → boolean, daterange → Date[] | null.
  readonly tsFilterConfig = computed<SearchToolbarFilterConfig>(() => ({
    ...this.filterConfig(),
    initialValues: {
      statut:       this.tsStatut(),
      createdRange: this.tsCreatedRange(),
      amountMin:    this.tsAmountMin(),
      amountMax:    this.tsAmountMax(),
      showDeleted:  this.tsShowDeleted(),
    },
  }));

  readonly invoiceFilterConfig = computed<SearchToolbarFilterConfig>(() => ({
    ...this.filterConfig(),
    initialValues: {
      statut:       this.invoiceStatut(),
      type:         this.invoiceType(),
      emittedRange: this.invoiceEmittedRange(),
      overdueOnly:  this.invoiceOverdueOnly(),
      showDeleted:  this.invoiceShowDeleted(),
    },
  }));

  readonly paymentFilterConfig = computed<SearchToolbarFilterConfig>(() => ({
    ...this.filterConfig(),
    initialValues: {
      method:    this.paymentMethod(),
      dateRange: this.paymentDateRange(),
      amountMin: this.paymentAmountMin(),
      amountMax: this.paymentAmountMax(),
      showDeleted: this.paymentShowDeleted(),
    },
  }));

  /** `daf-filter` renders a select as `string[]` internally and emits a scalar — normalise both.
   *  Encore utilisé par les filtres à choix unique du graphique (période, granularité, vue). */
  asFilterValue(result: FilterResult, key: string): string {
    const v = result[key];
    if (Array.isArray(v)) return (v[0] as string) ?? '';
    return typeof v === 'string' ? v : '';
  }

  /** Valeurs d'un filtre multiselect (`string[]`) ; tolère un scalaire (ancien select). */
  private many(v: unknown): string[] {
    if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string' && x !== '');
    return typeof v === 'string' && v ? [v] : [];
  }

  /** `daterange` émet Date[] (1 ou 2 dates) ; tout le reste → null. */
  private asDateRange(result: FilterResult, key: string): Date[] | null {
    const v = result[key];
    return Array.isArray(v) && v.length ? v as Date[] : null;
  }

  private asText(result: FilterResult, key: string): string {
    const v = result[key];
    return typeof v === 'string' ? v : '';
  }

  // Listes chargées en entier (pas de pagination) : filtrage client, aucune page à remettre à 0.
  onTsFilterApply(result: FilterResult): void {
    this.tsStatut.set(this.many(result['statut']));
    this.tsCreatedRange.set(this.asDateRange(result, 'createdRange'));
    this.tsAmountMin.set(this.asText(result, 'amountMin'));
    this.tsAmountMax.set(this.asText(result, 'amountMax'));
    const showDeleted = result['showDeleted'] === true;
    if (showDeleted !== this.tsShowDeleted()) {
      this.tsShowDeleted.set(showDeleted);
      this.loadDeletedTs();
    }
  }

  onTsFilterReset(): void {
    this.tsStatut.set([]);
    this.tsCreatedRange.set(null);
    this.tsAmountMin.set('');
    this.tsAmountMax.set('');
    if (this.tsShowDeleted()) {
      this.tsShowDeleted.set(false);
      this.loadDeletedTs();
    }
  }

  onInvoiceFilterApply(result: FilterResult): void {
    this.invoiceStatut.set(this.many(result['statut']));
    this.invoiceType.set(this.many(result['type']));
    this.invoiceEmittedRange.set(this.asDateRange(result, 'emittedRange'));
    this.invoiceOverdueOnly.set(result['overdueOnly'] === true);
    const showDeleted = result['showDeleted'] === true;
    if (showDeleted !== this.invoiceShowDeleted()) {
      this.invoiceShowDeleted.set(showDeleted);
      this.loadDeletedInvoices();
    }
  }

  onInvoiceFilterReset(): void {
    this.invoiceStatut.set([]);
    this.invoiceType.set([]);
    this.invoiceEmittedRange.set(null);
    this.invoiceOverdueOnly.set(false);
    if (this.invoiceShowDeleted()) {
      this.invoiceShowDeleted.set(false);
      this.loadDeletedInvoices();
    }
  }

  onPaymentFilterApply(result: FilterResult): void {
    this.paymentMethod.set(this.many(result['method']));
    this.paymentDateRange.set(this.asDateRange(result, 'dateRange'));
    this.paymentAmountMin.set(this.asText(result, 'amountMin'));
    this.paymentAmountMax.set(this.asText(result, 'amountMax'));
    const showDeleted = result['showDeleted'] === true;
    if (showDeleted !== this.paymentShowDeleted()) {
      this.paymentShowDeleted.set(showDeleted);
      this.loadDeletedPayments();
    }
  }

  onPaymentFilterReset(): void {
    this.paymentMethod.set([]);
    this.paymentDateRange.set(null);
    this.paymentAmountMin.set('');
    this.paymentAmountMax.set('');
    if (this.paymentShowDeleted()) {
      this.paymentShowDeleted.set(false);
      this.loadDeletedPayments();
    }
  }


  // ═══ Tableaux ═════════════════════════════════════════════════════════════

  readonly filteredTs = computed(() => {
    const q = this.tsSearch().trim().toLowerCase(), statut = this.tsStatut();
    const range = this.tsCreatedRange();
    const min = parseAmount(this.tsAmountMin()), max = parseAmount(this.tsAmountMax());
    // Les supprimés (liste vide tant que la case n'est pas cochée) passent par les mêmes filtres.
    return newestFirst([...this.tsList(), ...this.tsDeletedList()].filter(t =>
      (statut.length === 0 || statut.includes(t.statut)) &&
      inDayRange(t.createdAt, range) &&
      inAmountRange(t.montantEstime, min, max) &&
      (!q || `${t.referenceTs} ${t.intitule} ${this.tsResponsablesText(t)}`.toLowerCase().includes(q))),
      t => t.createdAt, t => t.id);
  });

  /** Responsables d'un TS (configuration V149), en une ligne ; « — » sans configuration. */
  private tsResponsablesText(ts: TsDto): string {
    const list = ts.config?.responsables ?? [];
    return list.length ? list.map(r => r.fullName ?? `#${r.userId}`).join(', ') : '—';
  }

  /** Jour d'une date sans heure (« 2027-01-01 ») lu en calendrier local, pas en minuit UTC :
   *  sinon un navigateur à décalage négatif l'afficherait la veille. */
  private tsDay(iso: string | null | undefined): string {
    if (!iso) return '—';
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  readonly filteredInvoices = computed(() => {
    const q = this.invoiceSearch().trim().toLowerCase(), statut = this.invoiceStatut();
    const type = this.invoiceType(), range = this.invoiceEmittedRange();
    const overdueOnly = this.invoiceOverdueOnly(), today = toIsoDay(new Date());
    // Les brouillons supprimés (liste vide tant que la case n'est pas cochée) suivent les autres.
    return newestFirst([...this.invoices(), ...this.invoiceDeletedList()].filter(i =>
      (statut.length === 0 || (!!i.statut && statut.includes(i.statut))) &&
      (type.length === 0 || type.includes(this.invoiceTypeKey(i) ?? '')) &&
      inDayRange(i.dateEmission, range) &&
      // Même règle que les échéances de la vue d'ensemble : échéance passée, pas soldée.
      (!overdueOnly || (!!i.dateEcheance && i.dateEcheance.slice(0, 10) < today
        && !(i.statut && SETTLED_INVOICE_STATUTS.has(i.statut)))) &&
      (!q || `${i.invoiceNumber ?? ''} ${this.invoiceTypeKey(i) ?? ''} ${this.invoiceTypeDisplay(i)}`.toLowerCase().includes(q))),
      // Brouillons (sans date d'émission) en tête : ce sont les plus récents.
      i => i.dateEmission ?? '9999-12-31', i => i.id);
  });

  readonly filteredPayments = computed(() => {
    const q = this.paymentSearch().trim().toLowerCase(), method = this.paymentMethod();
    const range = this.paymentDateRange();
    const min = parseAmount(this.paymentAmountMin()), max = parseAmount(this.paymentAmountMax());
    // Les paiements supprimés (liste vide tant que la case n'est pas cochée) suivent les autres.
    return newestFirst([...this.payments(), ...this.paymentDeletedList()].filter(p =>
      (method.length === 0 || (!!p.paymentMethod && method.includes(p.paymentMethod))) &&
      inDayRange(p.paymentDate, range) &&
      inAmountRange(p.amountLocal, min, max) &&
      (!q || `${p.invoiceNumber ?? ''} ${p.bankReference ?? ''}`.toLowerCase().includes(q))),
      p => p.paymentDate, p => p.id);
  });

  // Toutes les colonnes sont triables, en local : les TS, factures et paiements de
  // l'affaire arrivent entiers et ne sont pas paginés, la lib trie donc bien tout le
  // résultat. Les montants et les dates se trient sur la valeur brute (`sortAccessor`),
  // pas sur le texte formaté ; une pastille se trie sur son libellé (repli de la lib).

  readonly tsColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const src = (row: TableRow) => row['_source'] as TsDto;
    // Colonne « Supprimé le » : seulement quand les TS supprimés sont affichés. Placée
    // avant `invoice`, qui porte le menu « ⋮ » et doit rester la dernière colonne.
    const deletedCol: TableColumn[] = this.tsShowDeleted() ? [{
      key: 'deletedAt', label: t('AFFAIRES.DETAIL.TS.COL_DELETED_AT'), sortable: true,
      sortAccessor: row => src(row).deletedAt ?? null,
    }] : [];
    return [
      { key: 'reference', label: t('AFFAIRES.DETAIL.MODAL.TS_TITLE'), sortable: true },
      { key: 'intitule',  label: t('AFFAIRES.DETAIL.MODAL.TS_INTITULE'), sortable: true },
      // Un TS est une sous-affaire (V149) : son mode, sa période et ses responsables se
      // lisent ici comme sur la liste des affaires. « — » sur un TS créé avant.
      { key: 'mode',      label: t('AFFAIRES.DETAIL.TS.COL_MODE'), type: 'badge', sortable: true },
      // Clé propre au TS : `INVOICES.AMOUNT` est le montant d'une facture, or c'est ici
      // le `montant_estime` d'un travail supplémentaire, qui n'est pas encore facturé.
      { key: 'montant',   label: t('AFFAIRES.DETAIL.MODAL.TS_AMOUNT'), align: 'right', sortable: true,
        sortAccessor: row => src(row).montantEstime },
      { key: 'periode',   label: t('AFFAIRES.DETAIL.TS.COL_PERIOD'), sortable: true,
        sortAccessor: row => src(row).config?.dateDebutFacturation ?? '' },
      { key: 'responsables', label: t('AFFAIRES.DETAIL.TS.COL_RESPONSABLES') },
      // Régie seulement : heures approuvées du timesheet des collaborateurs du TS sur la
      // période du TS, et leur coût de référence. « — » au forfait.
      { key: 'heures',    label: t('AFFAIRES.DETAIL.TS.COL_HOURS'), align: 'right', sortable: true,
        sortAccessor: row => this.tsRegie().get(src(row).id)?.hours ?? -1 },
      { key: 'cout',      label: t('AFFAIRES.DETAIL.TS.COL_COST'), align: 'right', sortable: true,
        sortAccessor: row => this.tsRegie().get(src(row).id)?.cost ?? -1 },
      { key: 'statut',    label: t('AFFAIRES.DETAIL.INVOICES.STATUS'), type: 'badge', sortable: true },
      { key: 'cree',      label: t('AFFAIRES.DETAIL.TS.COL_CREATED'), sortable: true,
        sortAccessor: row => src(row).createdAt },
      { key: 'integre',   label: t('AFFAIRES.DETAIL.MODAL.TS_INTEGRATED_AT'), sortable: true,
        sortAccessor: row => src(row).integreAuBudgetAt },
      // Custom, not a plain text/link column type: the « Ouvrir la facture » link (only once
      // FACTURE, see affaire-ts-wip-tab.component.ts) plus, on the right, the « ⋮ » row menu
      // (app-ts-row-menu: validations, Modifier, Consulter, Historique, Annuler, Supprimer, Restaurer).
      ...deletedCol,
      { key: 'invoice',   label: t('AFFAIRES.DETAIL.MODAL.TS_INVOICE'), type: 'custom' },
    ];
  });

  /** Items du menu d'une ligne, selon les mêmes règles que le serveur. */
  private tsMenuItems(ts: TsDto): TsRowMenuItem[] {
    const t = (k: string) => this.translate.instant(k);
    const items: TsRowMenuItem[] = [];
    // TS supprimé : consultation et restauration seulement.
    if (ts.deleted) {
      items.push({ id: 'view',    icon: 'visibility', label: t('AFFAIRES.DETAIL.TOOLBAR.VIEW') });
      items.push({ id: 'history', icon: 'history',    label: t('AFFAIRES.DETAIL.TS.HISTORY') });
      if (this.canManageTsDeletion() && this.canRestoreDeleted()) {
        items.push({ id: 'restore', icon: 'restore_from_trash', label: t('AFFAIRES.DETAIL.TS.RESTORE') });
      }
      return items;
    }
    // L'étape de validation suivante en tête : c'est l'action la plus fréquente sur un TS.
    if (this.canValidateTechnique(ts)) {
      items.push({ id: 'validate-tech', icon: 'fact_check', label: t('AFFAIRES.DETAIL.TS.VALIDATE_TECH') });
    }
    if (this.canValidateCommerciale(ts)) {
      items.push({ id: 'validate-comm', icon: 'handshake', label: t('AFFAIRES.DETAIL.TS.VALIDATE_COMM') });
    }
    if (this.canEditTs(ts)) items.push({ id: 'edit', icon: 'edit', label: t('AFFAIRES.DETAIL.TS.EDIT') });
    items.push({ id: 'view',    icon: 'visibility', label: t('AFFAIRES.DETAIL.TOOLBAR.VIEW') });
    items.push({ id: 'history', icon: 'history',    label: t('AFFAIRES.DETAIL.TS.HISTORY') });
    // « Annuler » (statut ANNULE, reste visible) puis « Supprimer » (is_deleted, masqué).
    if (this.canCancelTs(ts)) {
      items.push({ id: 'cancel', icon: 'block', label: t('AFFAIRES.DETAIL.TS.CANCEL') });
    }
    if (this.canDeleteTs(ts)) {
      items.push({ id: 'delete', icon: 'delete', label: t('AFFAIRES.DETAIL.TS.DELETE'), danger: true });
    }
    return items;
  }

  onTsMenu(ts: TsDto, id: string): void {
    if (id === 'validate-tech') this.openTsValidation(ts, 'technique');
    if (id === 'validate-comm') this.openTsValidation(ts, 'commerciale');
    if (id === 'edit')    this.requestTsEdit(ts);
    if (id === 'cancel')  this.openTsCancel(ts);
    if (id === 'delete')  this.confirmTsDelete(ts);
    if (id === 'restore') this.confirmTsRestore(ts);
    // Deux fenêtres distinctes : « Consulter » (détails) et « Historique ».
    if (id === 'view')    this.openTsView(ts);
    if (id === 'history') this.openTsHistory(ts);
  }

  readonly tsRows = computed<TableRow[]>(() => this.filteredTs().map(ts => ({
    id:        ts.id,
    reference: ts.referenceTs,
    intitule:  ts.intitule,
    mode:      ts.config
      ? { label: this.translate.instant(`AFFAIRES.wizard.shell.mode.${ts.config.billingMode}`),
          options: { variant: ts.config.billingMode === 'REGIE' ? 'info' : 'teal' } } satisfies BadgeCell
      : '—',
    montant:   this.currency.transform(ts.montantEstime, ts.devise || this.affaireDevise(), (ts.integreAuBudgetAt ?? ts.createdAt)),
    periode:   ts.config?.dateDebutFacturation
      ? `${this.tsDay(ts.config.dateDebutFacturation)} → ${this.tsDay(ts.config.dateFinContractuelle)}`
      : '—',
    responsables: this.tsResponsablesText(ts),
    heures:    this.tsHoursText(ts),
    cout:      this.tsCostText(ts),
    // Un TS supprimé affiche « Supprimé » à la place de son statut (gardé en base).
    statut:    ts.deleted
      ? { label: this.translate.instant('AFFAIRES.DETAIL.TS.DELETED_BADGE'),
          options: { variant: 'neutral', dot: true } } satisfies BadgeCell
      : { label: this.enumText('TS_STATUT', ts.statut),
          options: { variant: TS_STATUT_BADGE[ts.statut] ?? 'neutral', dot: true } } satisfies BadgeCell,
    cree:      ts.createdByName
      ? `${this.formatDateShort(ts.createdAt)} · ${ts.createdByName}`
      : this.formatDateShort(ts.createdAt),
    integre:   this.formatDate(ts.integreAuBudgetAt),
    deletedAt: ts.deletedAt ? this.formatDateTimeShort(ts.deletedAt) : '—',
    invoiceId: ts.invoiceId,
    // Calculés ici, une fois par ligne : un appel dans le template recréerait le tableau
    // à chaque détection de changement.
    menuItems: this.tsMenuItems(ts),
    _source:   ts,
  })));

  readonly tsConfig = computed<TableConfig>(() => ({
    showHeader: false,
    hoverable:  true,
    emptyMessage: this.translate.instant(
      this.tsList().length === 0 ? 'AFFAIRES.DETAIL.OVERVIEW.NO_TS' : 'AFFAIRES.DETAIL.TOOLBAR.NO_MATCH'),
    // Pas de `actions` : validations, Modifier, Historique et Supprimer sont toutes dans le
    // menu « ⋮ » de la colonne `menu` (app-ts-row-menu).
    ...tableTools(this.translate),
  }));

  readonly invoiceColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const src = (row: TableRow) => row['_source'] as AffaireInvoiceItem;
    return [
      { key: 'numero',   label: t('AFFAIRES.DETAIL.INVOICES.NUMBER'), sortable: true },
      { key: 'type',     label: t('AFFAIRES.DETAIL.INVOICES.TYPE'), sortable: true },
      { key: 'emission', label: t('AFFAIRES.DETAIL.INVOICES.EMITTED'), sortable: true,
        sortAccessor: row => src(row).dateEmission },
      { key: 'echeance', label: t('AFFAIRES.DETAIL.INVOICES.DUE'), sortable: true,
        sortAccessor: row => src(row).dateEcheance },
      { key: 'montantHt',  label: t('AFFAIRES.DETAIL.INVOICES.AMOUNT_HT'), align: 'right', sortable: true,
        sortAccessor: row => src(row).montantHt },
      { key: 'montantTtc', label: t('AFFAIRES.DETAIL.INVOICES.AMOUNT_TTC'), align: 'right', sortable: true,
        sortAccessor: row => src(row).montantTtc },
      { key: 'statut',   label: t('AFFAIRES.DETAIL.INVOICES.STATUS'), type: 'badge', sortable: true },
      // Colonne « Supprimée le » : seulement quand les brouillons supprimés sont affichés.
      ...(this.invoiceShowDeleted() ? [{
        key: 'deletedAt', label: t('AFFAIRES.DETAIL.INVOICES.COL_DELETED_AT'), sortable: true,
        sortAccessor: (row: TableRow) => src(row).deletedAt ?? null,
      } satisfies TableColumn] : []),
      // Menu ⋮ des actions de ligne (invoiceActions).
      rowMenuColumn(),
    ];
  });

  readonly invoiceRows = computed<TableRow[]>(() => this.filteredInvoices().map(inv => ({
    id:       inv.id,
    numero:   inv.invoiceNumber ?? '—',
    type:     this.invoiceTypeDisplay(inv),
    emission: this.formatDate(inv.dateEmission),
    echeance: this.formatDate(inv.dateEcheance),
    montantHt:  this.currency.transform(inv.montantHt, inv.devise || this.affaireDevise(), inv.dateEmission),
    montantTtc: this.currency.transform(inv.montantTtc, inv.devise || this.affaireDevise(), inv.dateEmission),
    // Statut lisible ET coloré : la pastille était neutre pour tous les statuts, donc
    // « Payée » et « En litige » se présentaient exactement pareil.
    // Un brouillon supprimé affiche « Supprimée » à la place de son statut.
    statut:   inv.deleted
      ? { label: this.translate.instant('AFFAIRES.DETAIL.INVOICES.DELETED_BADGE'),
          options: { variant: 'neutral', dot: true } } satisfies BadgeCell
      : { label: this.enumText('INVOICE_STATUT', inv.statut),
          options: { variant: INVOICE_STATUT_BADGE[inv.statut ?? ''] ?? 'neutral', dot: true } } satisfies BadgeCell,
    deletedAt: inv.deletedAt ? this.formatDateTimeShort(inv.deletedAt) : '—',
    _editable: this.canEditInvoice(inv),
    _source:   inv,
  })));

  readonly invoiceConfig = computed<TableConfig>(() => ({
    showHeader: false,
    hoverable:  true,
    emptyMessage: this.translate.instant(
      this.invoices().length === 0 ? 'AFFAIRES.DETAIL.SECTIONS.NO_INVOICES' : 'AFFAIRES.DETAIL.TOOLBAR.NO_MATCH'),
    ...tableTools(this.translate),
  }));

  readonly paymentColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const src = (row: TableRow) => row['_source'] as AffairePaymentItem;
    return [
      { key: 'date',     label: t('AFFAIRES.DETAIL.PAYMENTS.DATE'), sortable: true,
        sortAccessor: row => src(row).paymentDate },
      { key: 'facture',  label: t('AFFAIRES.DETAIL.PAYMENTS.INVOICE'), sortable: true },
      { key: 'methode',  label: t('AFFAIRES.DETAIL.PAYMENTS.METHOD'), sortable: true },
      { key: 'ref',      label: t('AFFAIRES.DETAIL.PAYMENTS.REFERENCE'), sortable: true },
      { key: 'montant',  label: t('AFFAIRES.DETAIL.PAYMENTS.AMOUNT'), type: 'custom', align: 'right', sortable: true,
        sortAccessor: row => src(row).amountLocal },
      ...(this.paymentShowDeleted() ? [{
        key: 'deletedAt', label: t('AFFAIRES.DETAIL.PAYMENTS.COL_DELETED_AT'), sortable: true,
        sortAccessor: (row: TableRow) => src(row).deletedAt ?? null,
      } satisfies TableColumn] : []),
      // Menu ⋮ des actions de ligne (paymentActions).
      rowMenuColumn(),
    ];
  });

  readonly paymentRows = computed<TableRow[]>(() => this.filteredPayments().map(p => ({
    id:      p.id,
    date:    this.formatDate(p.paymentDate),
    facture: p.invoiceNumber ?? '—',
    methode: this.enumText('PAYMENT_METHOD', p.paymentMethod),
    ref:     p.bankReference ?? '—',
    montant: this.currency.transform(p.amountLocal, p.currency || this.affaireDevise(), p.paymentDate),
    // En attente de validation / rejeté (F.06 WP1F.3) : pastille, hors de tout total.
    _badge:  receiptStatusBadge(p.validationStatus),
    deletedAt: p.deletedAt
      ? this.formatDateTimeShort(p.deletedAt)
        + (p.deletedWithInvoice ? ' · ' + this.translate.instant('AFFAIRES.DETAIL.PAYMENTS.DELETED_WITH_INVOICE') : '')
      : '—',
    _source: p,
  })));

  readonly paymentConfig = computed<TableConfig>(() => ({
    showHeader: false,
    hoverable:  true,
    emptyMessage: this.translate.instant(
      this.payments().length === 0 ? 'AFFAIRES.DETAIL.SECTIONS.NO_PAYMENTS' : 'AFFAIRES.DETAIL.TOOLBAR.NO_MATCH'),
    ...tableTools(this.translate),
  }));

  // ── Actions de ligne ─────────────────────────────────────────────────────
  //
  // Regroupées dans un menu ⋮ par ligne (`fact-row-actions`, colonne `rowMenuColumn()`) :
  // les `TableAction` gardent leurs prédicats `hidden` / `disabled` par ligne, le menu
  // n'affiche que les entrées visibles, libellé = l'ancienne infobulle.
  //
  // `id` résout l'icône quand elle est standard (`view` → visibility, `edit` → stylus) ;
  // les validations TS passent une icône explicite. La cellule d'actions de la lib
  // s'occupe déjà du stopPropagation.

  readonly invoiceActions = computed<TableAction[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      {
        id: 'view', tooltip: t('AFFAIRES.DETAIL.TOOLBAR.VIEW'),
        onClick: row => this.openInvoiceView(row['_source'] as AffaireInvoiceItem),
      },
      {
        // Grisée plutôt que cachée : une facture non modifiable reste une facture, et
        // faire disparaître l'action d'une ligne sur deux se lit comme un bug.
        id: 'edit', tooltip: t('AFFAIRES.DETAIL.TOOLBAR.EDIT'),
        disabled: row => !this.canEditInvoice(row['_source'] as AffaireInvoiceItem),
        onClick:  row => this.editInvoice(row['_source'] as AffaireInvoiceItem),
      },
      {
        // Seulement sur un brouillon sans numéro : une facture émise s'annule par avoir.
        id: 'delete', icon: 'delete', variant: 'danger',
        tooltip: t('AFFAIRES.DETAIL.INVOICES.DELETE'),
        hidden:  row => !this.canDeleteInvoice(row['_source'] as AffaireInvoiceItem),
        onClick: row => this.confirmInvoiceDelete(row['_source'] as AffaireInvoiceItem),
      },
      {
        // Seulement sur un brouillon supprimé (filtre « Afficher les brouillons supprimés »).
        id: 'restore', icon: 'restore_from_trash',
        tooltip: t('AFFAIRES.DETAIL.INVOICES.RESTORE'),
        hidden:  row => !this.canRestoreInvoice(row['_source'] as AffaireInvoiceItem),
        onClick: row => this.confirmInvoiceRestore(row['_source'] as AffaireInvoiceItem),
      },
    ];
  });

  readonly paymentActions = computed<TableAction[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      {
        id: 'view', tooltip: t('AFFAIRES.DETAIL.TOOLBAR.VIEW'),
        onClick: row => this.openPaymentView(row['_source'] as AffairePaymentItem),
      },
      {
        // Modification en place (2026-12-11) : montant, date, mode, référence ; la facture
        // est recalculée.
        id: 'edit', tooltip: t('AFFAIRES.DETAIL.PAYMENTS.EDIT'),
        hidden: row => !this.canEditPayment(row['_source'] as AffairePaymentItem),
        onClick: row => this.openPaymentEdit(row['_source'] as AffairePaymentItem),
      },
      {
        id: 'delete', icon: 'delete', variant: 'danger', tooltip: t('AFFAIRES.DETAIL.PAYMENTS.DELETE'),
        hidden: row => !this.canDeletePayment(row['_source'] as AffairePaymentItem),
        onClick: row => this.confirmPaymentDelete(row['_source'] as AffairePaymentItem),
      },
      {
        id: 'restore', icon: 'restore_from_trash', tooltip: t('AFFAIRES.DETAIL.PAYMENTS.RESTORE'),
        hidden: row => !this.canRestorePayment(row['_source'] as AffairePaymentItem),
        onClick: row => this.confirmPaymentRestore(row['_source'] as AffairePaymentItem),
      },
    ];
  });

  canEditPayment(p: AffairePaymentItem): boolean {
    return !p.deleted && this.store.hasPermission('FACT_MANAGE_INVOICING') && this.store.hasPermission('FACT_EDIT_ENGAGED');
  }

  openPaymentEdit(p: AffairePaymentItem): void {
    const inv = this.invoices().find(i => i.id === p.invoiceId);
    // Le dialogue n'affiche que numéro, client, net à payer, devise et pays : on lui passe ces
    // champs, pris dans la liste des factures de l'affaire.
    const invoice = {
      id:               p.invoiceId,
      invoiceNumber:    p.invoiceNumber,
      clientNom:        inv?.clientNom ?? null,
      montantNetAPayer: inv?.montantTtc ?? null,
      devise:           p.currency ?? inv?.devise ?? this.affaireDevise(),
      paysId:           this.affaire()?.paysId,
    } as unknown as InvoiceListItem;
    this.paymentModal()?.openEdit(invoice, p, () => {
      this.toast.success(this.translate.instant('AFFAIRES.DETAIL.PAYMENTS.EDIT_SUCCESS'));
      this.loadPayments();
      this.loadDeletedPayments();
      this.loadInvoices();
      this.refreshIndicators();
    });
  }

  canDeletePayment(p: AffairePaymentItem): boolean {
    return !p.deleted && this.store.hasPermission('FACT_MANAGE_INVOICING') && this.store.hasPermission('FACT_DELETE_ENGAGED');
  }

  /** Un paiement supprimé avec sa facture ne revient qu'avec elle (onglet Factures). */
  canRestorePayment(p: AffairePaymentItem): boolean {
    return !!p.deleted && !p.deletedWithInvoice && this.store.hasPermission('FACT_MANAGE_INVOICING')
      && this.canRestoreDeleted();
  }

  confirmPaymentDelete(p: AffairePaymentItem): void {
    const t = (k: string) => this.translate.instant(k, { facture: p.invoiceNumber ?? '—' });
    this.modals.open({
      title: t('AFFAIRES.DETAIL.PAYMENTS.DELETE_TITLE'),
      icon:  'delete',
      size:  'sm',
      body:  t('AFFAIRES.DETAIL.PAYMENTS.DELETE_BODY'),
      buttons: [
        { label: t('AFFAIRES.DETAIL.MODAL.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: t('AFFAIRES.DETAIL.PAYMENTS.DELETE'), variant: 'primary', icon: 'delete',
          action: r => {
            r.close();
            this.svc.deletePayment(p.id).subscribe({
              next: () => {
                this.toast.success(t('AFFAIRES.DETAIL.PAYMENTS.DELETE_SUCCESS'));
                this.loadPayments();
                this.loadDeletedPayments();
                this.loadInvoices();
                this.refreshIndicators();
              },
              error: err => this.toast.error(err?.error?.message ?? err?.error?.detail
                ?? t('AFFAIRES.DETAIL.PAYMENTS.DELETE_ERROR')),
            });
          },
        },
      ],
    });
  }

  confirmPaymentRestore(p: AffairePaymentItem): void {
    const t = (k: string) => this.translate.instant(k, { facture: p.invoiceNumber ?? '—' });
    this.modals.open({
      title: t('AFFAIRES.DETAIL.PAYMENTS.RESTORE_TITLE'),
      icon:  'restore_from_trash',
      size:  'sm',
      body:  t('AFFAIRES.DETAIL.PAYMENTS.RESTORE_BODY'),
      buttons: [
        { label: t('AFFAIRES.DETAIL.MODAL.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: t('AFFAIRES.DETAIL.PAYMENTS.RESTORE'), variant: 'primary', icon: 'restore_from_trash',
          action: r => {
            r.close();
            this.svc.restorePayment(p.id).subscribe({
              next: () => {
                this.toast.success(t('AFFAIRES.DETAIL.PAYMENTS.RESTORE_SUCCESS'));
                this.loadPayments();
                this.loadDeletedPayments();
                this.loadInvoices();
                this.refreshIndicators();
              },
              error: err => this.toast.error(err?.error?.message ?? err?.error?.detail
                ?? t('AFFAIRES.DETAIL.PAYMENTS.RESTORE_ERROR')),
            });
          },
        },
      ],
    });
  }

  // ═══ Drawer : échéances + activité ════════════════════════════════════════

  readonly activityDrawerConfig = computed<DrawerConfig>(() => {
    this.translate.currentLang();
    return {
      title:      this.translate.instant('AFFAIRES.DETAIL.OVERVIEW.DRAWER_TITLE'),
      icon:       'insights',
      side:       'right',
      width:      '460px',
      closeLabel: this.translate.instant('AFFAIRES.DETAIL.OVERVIEW.DRAWER_BTN'),
      // L'onglet de bord de la lib remplace le bouton qu'il y avait dans pageActions
      // (~200 px de la ligne de titre). Pas de collision avec le FAB de devise du
      // shell : le tab est `fixed top-1/2` (centré verticalement), le FAB est en bas.
      showToggle: true,
      // Le marqueur d'alerte (4.18.0). Point simple, sans `count` : « il y a quelque
      // chose » se lit plus vite qu'un « 1 ». Il reste visible panneau ouvert — c'est une
      // condition active, pas du non-lu : il disparaît quand le RAF repasse sous le seuil,
      // pas quand on a regardé.
      //
      // Le libellé distingue les deux niveaux : dire « vigilance » sur une affaire qui a
      // déjà dépassé son budget sous-estime ce qui se passe. Le dépassement allume le point
      // même si le seuil de l'affaire est mal paramétré (> 100 %), sans quoi le cas le plus
      // grave serait le seul non signalé.
      signal: (this.rafAlertActive() || this.budgetOverrun())
        ? {
            tone:  'danger',
            label: this.translate.instant(this.budgetOverrun()
              ? 'AFFAIRES.DETAIL.SIDEBAR.BUDGET_OVERRUN_TITLE'
              : 'AFFAIRES.DETAIL.SIDEBAR.RAF_ALERT_TITLE'),
            pulse: true,
          }
        : undefined,
    };
  });

  /** Panneau « Activité » : ouvert depuis « Actions rapides », sans onglet de bord (le
   *  bord droit appartient déjà au panneau « Échéances & activité »). Plus large : le
   *  journal est un tableau (date, événement, par, détail). */
  readonly activityLogConfig = computed<DrawerConfig>(() => {
    this.translate.currentLang();
    return {
      title:      this.translate.instant('AFFAIRES.DETAIL.ACTIONS.ACTIVITY_TITLE'),
      icon:       'history',
      side:       'right',
      width:      '760px',
      closeLabel: this.translate.instant('AFFAIRES.DETAIL.ACTIONS.ACTIVITY'),
      showToggle: false,
    };
  });

  /** Référence cliquée dans le fil d'activité : la facture s'ouvre sur sa fiche, le TS dans
   *  sa fenêtre « Consulter » (onglet TS en dessous). */
  openActivityLink(e: { linkType?: string | null; linkId?: number | null }): void {
    if (e.linkId == null) return;
    if (e.linkType === 'INVOICE') {
      this.activityLogOpen.set(false);
      this.goToInvoice(e.linkId);
    } else if (e.linkType === 'TS') {
      const ts = this.tsList().find(t => t.id === e.linkId);
      if (!ts) return;
      this.activityLogOpen.set(false);
      this.activeTab.set('ts');
      this.openTsView(ts);
    }
  }

  /** Ouvre le panneau « Activité » (ferme l'autre panneau s'il était ouvert). */
  openActivityLog(): void {
    this.activityDrawerOpen.set(false);
    this.activityLogOpen.set(true);
  }

  readonly deadlineColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { key: 'tache',    label: t('AFFAIRES.DETAIL.OVERVIEW.TASK'), sortable: true },
      { key: 'echeance', label: t('AFFAIRES.DETAIL.INVOICES.DUE'), sortable: true,
        sortAccessor: row => row['_date'] as string },
      // Rang d'urgence, pas l'ordre alphabétique du libellé.
      { key: 'priorite', label: t('AFFAIRES.DETAIL.OVERVIEW.PRIORITY'), type: 'badge', align: 'right', sortable: true,
        sortAccessor: row => PRIORITY_RANK[row['_priority'] as string] ?? 0 },
    ];
  });

  readonly deadlineRows = computed<TableRow[]>(() => {
    const a    = this.affaire();
    const now  = Date.now();
    const t    = (k: string, p?: Record<string, string>) => this.translate.instant(k, p);
    const rows: { date: string; tache: string; priority: string }[] = [];

    for (const inv of this.invoices()) {
      if (!inv.dateEcheance) continue;
      if (inv.statut && SETTLED_INVOICE_STATUTS.has(inv.statut)) continue;
      rows.push({
        date:     inv.dateEcheance,
        tache:    t('AFFAIRES.DETAIL.OVERVIEW.DEADLINE_INVOICE', { ref: inv.invoiceNumber ?? '—' }),
        priority: this.priorityOf(inv.dateEcheance, now),
      });
    }

    if (a?.dateFin && a.statut !== 'CLOTUREE' && a.statut !== 'ARCHIVEE') {
      rows.push({
        date:     a.dateFin,
        tache:    t('AFFAIRES.DETAIL.OVERVIEW.DEADLINE_END'),
        priority: this.priorityOf(a.dateFin, now),
      });
    }

    return rows
      .sort((x, y) => new Date(x.date).getTime() - new Date(y.date).getTime())
      .slice(0, 6)
      .map((r, i) => ({
        id:       i,
        _date:    r.date,
        _priority: r.priority,
        tache:    r.tache,
        echeance: this.formatDate(r.date),
        priorite: {
          label:   t(`AFFAIRES.DETAIL.OVERVIEW.PRIORITY_${r.priority.toUpperCase()}`),
          options: { variant: PRIORITY_BADGE[r.priority], dot: true },
        } satisfies BadgeCell,
      }));
  });

  /** Recherche de la barre ajoutée au-dessus des échéances (elle porte `[table]` :
   * réinitialiser + choix des colonnes). Filtre côté client sur les 6 lignes affichées. */
  readonly deadlineSearch = signal('');
  readonly filteredDeadlineRows = computed(() =>
    searchTableRows(this.deadlineRows(), this.deadlineColumns(), this.deadlineSearch()));

  readonly deadlineConfig = computed<TableConfig>(() => ({
    showHeader:   false,
    emptyMessage: this.translate.instant('AFFAIRES.DETAIL.OVERVIEW.NO_DEADLINES'),
    ...tableTools(this.translate),
  }));

  readonly activities = computed<ActivityRow[]>(() => {
    const a    = this.affaire();
    const cur  = this.affaireDevise();
    const rows: ActivityRow[] = [];

    for (const p of this.payments()) {
      if (!p.paymentDate || !isCountedPayment(p)) continue;
      rows.push({
        id: `pay-${p.id}`, icon: 'payments',
        titleKey: 'AFFAIRES.DETAIL.OVERVIEW.ACT_PAYMENT',
        params: { ref: p.invoiceNumber ?? '—' },
        sub: `${this.money(p.amountLocal, p.currency || cur, p.paymentDate)} • ${this.formatDate(p.paymentDate)}`,
        ts: new Date(p.paymentDate).getTime(),
      });
    }

    for (const inv of this.invoices()) {
      if (!inv.dateEmission) continue;
      rows.push({
        id: `inv-${inv.id}`, icon: 'receipt_long',
        titleKey: 'AFFAIRES.DETAIL.OVERVIEW.ACT_INVOICE',
        params: { ref: inv.invoiceNumber ?? '—' },
        sub: `${this.money(inv.montantTtc, inv.devise || cur, inv.dateEmission)} • ${this.formatDate(inv.dateEmission)}`,
        ts: new Date(inv.dateEmission).getTime(),
      });
    }

    for (const ts of this.tsList()) {
      const integrated = !!ts.integreAuBudgetAt;
      const when = integrated ? ts.integreAuBudgetAt! : ts.createdAt;
      rows.push({
        id: `ts-${ts.id}`, icon: 'add_task',
        titleKey: integrated
          ? 'AFFAIRES.DETAIL.OVERVIEW.ACT_TS_INTEGRATED'
          : 'AFFAIRES.DETAIL.OVERVIEW.ACT_TS_CREATED',
        params: { ref: ts.referenceTs },
        sub: `${this.money(ts.montantEstime, ts.devise || cur, when)} • ${this.formatDate(when)}`,
        ts: new Date(when).getTime(),
      });
    }

    if (a) {
      if (a.updatedAt) {
        rows.push({
          id: 'affaire-updated', icon: 'edit_note',
          titleKey: 'AFFAIRES.DETAIL.OVERVIEW.ACT_UPDATED', params: {},
          sub: this.formatDate(a.updatedAt), ts: new Date(a.updatedAt).getTime(),
        });
      }
      rows.push({
        id: 'affaire-created', icon: 'flag',
        titleKey: 'AFFAIRES.DETAIL.OVERVIEW.ACT_CREATED', params: {},
        sub: `${this.money(a.budgetPrevisionnel, undefined, 'stock')} • ${this.formatDate(a.createdAt)}`,
        ts: new Date(a.createdAt).getTime(),
      });
    }

    return rows.sort((x, y) => y.ts - x.ts).slice(0, 8);
  });

  // ═══ Chargement ═══════════════════════════════════════════════════════════

  /**
   * Tous les statuts sauf celui en cours : la fiche autorise n'importe quel changement
   * depuis n'importe quel statut (décision du 2026-09-17). Il n'y a plus de graphe de
   * transitions — le serveur applique la même règle, et refuse seulement un statut
   * inconnu.
   */
  readonly availableTransitions = computed(() => {
    const a = this.affaire();
    return a ? AFFAIRE_STATUTS.filter(s => s !== a.statut) : [];
  });

  ngOnInit(): void {
    this.svc.getPays().subscribe(list => this.paysList.set(list));
    this.svc.getArxEntities().subscribe(list => this.arxEntities.set(list));
    this.loadAll();
  }

  loadAll(): void {
    const id = this.numId;
    if (!id) {
      this.error.set(this.translate.instant('AFFAIRES.DETAIL.INVALID_ID'));
      this.firstLoad.set(false);
      return;
    }
    this.error.set(null);

    this.svc.getAffaire(id).subscribe({
      next: a => {
        this.affaire.set(a);
        this.firstLoad.set(false);
        this.loadRaf();
        this.loadKpis();
        this.loadTs();
        this.loadInvoices();
        this.loadPayments();
        this.loadContacts();
        this.loadTeamAvatars(a);
        this.loadChartExpenses();
      },
      error: () => {
        this.error.set(this.translate.instant('AFFAIRES.DETAIL.LOAD_ERROR'));
        this.firstLoad.set(false);
      },
    });
  }

  /**
   * Les contacts CLIENT de l'affaire — le pendant externe des managers. Chargés à
   * part et non dans `getAffaire` : la fiche affaire est déjà servie par un DTO
   * chargé, et ces lignes n'intéressent que la carte d'informations.
   */
  loadContacts(): void {
    this.contactSvc.getAffaireContacts(this.numId).subscribe(list => this.contacts.set(list));
  }

  /**
   * Les lignes de l'onglet Dépense interne (heures Timesheet + coût interne, déjà dans la
   * devise de l'affaire) : la série « Dépense » de l'histogramme les regroupe par période.
   * Une erreur rend une liste vide (DepenseService) : la série reste à 0.
   */
  loadChartExpenses(): void {
    this.depenseSvc.getDepense(this.numId).subscribe(p => this.chartExpenseLignes.set(p.lignes ?? []));
    this.depenseSvc.getDepenseExterne(this.numId).subscribe(l => this.chartExternalExpenses.set(l ?? []));
  }

  /**
   * Recharge tout ce dont dépendent les cinq tuiles du haut, après une action qui vient
   * d'en changer une valeur. À appeler depuis CHAQUE écriture qui touche le WIP, les TS,
   * les factures ou les paiements — sans quoi les tuiles gardent les chiffres du
   * chargement initial jusqu'au prochain rechargement de page, ce qui est d'autant plus
   * trompeur que l'onglet WIP, lui, se met bien à jour tout seul juste en dessous.
   *
   * Les deux endpoints suffisent : Backlog / WIP / Total facturé / Total encaissé sortent
   * tous de `kpis`, et TS de `raf`. Les listes (factures, paiements, TS) sont rechargées
   * par leurs propres actions, pas ici — cette méthode ne sert que les indicateurs.
   *
   * Un seul aller-retour par endpoint, pas de debounce : ces actions sont des clics
   * humains, jamais des rafales.
   */
  refreshIndicators(): void {
    this.loadKpis();
    this.loadRaf();
    // Les graphiques découpent les mêmes totaux que les tuiles : ils bougent avec elles.
    this.loadCharts();
  }

  loadRaf():      void { this.svc.getAffaireRaf(this.numId).subscribe({ next: r => this.raf.set(r) }); }
  loadKpis():     void { this.svc.getAffaireKpis(this.numId).subscribe({ next: k => this.kpis.set(k) }); }
  loadTs():       void {
    this.loadDeletedTs();
    this.svc.getTS(this.numId).subscribe({
      next: ts => {
        this.tsList.set(ts);
        // Heures / coût des TS en régie : chargés ensuite et à part — le timesheet peut être
        // lent ou injoignable, le tableau s'affiche sans l'attendre (« … » puis la valeur).
        if (ts.some(t => t.config?.billingMode === 'REGIE' && t.statut !== 'ANNULE')) {
          this.tsRegieLoading.set(true);
          this.svc.getTsRegieConsumption(this.numId).subscribe({
            next: list => {
              this.tsRegie.set(new Map(list.map(c => [c.tsId, c])));
              this.tsRegieLoading.set(false);
            },
            error: () => { this.tsRegie.set(new Map()); this.tsRegieLoading.set(false); },
          });
        } else {
          this.tsRegie.set(new Map());
        }
      },
    });
  }

  /** Consommation des TS en régie (timesheet), par id de TS. */
  readonly tsRegie        = signal<Map<number, TsRegieConsumption>>(new Map());
  readonly tsRegieLoading = signal(false);

  /** Heures d'un TS en régie ; « — » pour un TS au forfait ou sans configuration. */
  private tsHoursText(ts: TsDto): string {
    if (ts.config?.billingMode !== 'REGIE' || ts.statut === 'ANNULE') return '—';
    const c = this.tsRegie().get(ts.id);
    if (!c) return this.tsRegieLoading() ? '…' : '—';
    return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(c.hours) + ' h';
  }

  /** Coût de ces heures (coût de référence des collaborateurs). Plusieurs devises : pas de
   *  total. Une heure sans coût de référence : valeur précédée de « ≥ », c'est un minimum. */
  private tsCostText(ts: TsDto): string {
    if (ts.config?.billingMode !== 'REGIE' || ts.statut === 'ANNULE') return '—';
    const c = this.tsRegie().get(ts.id);
    if (!c) return this.tsRegieLoading() ? '…' : '—';
    if (!c.costCurrency) {
      return c.cost > 0 ? this.translate.instant('AFFAIRES.DETAIL.TS.COST_MIXED') : this.money(0, ts.devise || this.affaireDevise());
    }
    const text = this.money(c.cost, c.costCurrency, c.periodTo);
    return c.costIncomplete ? `≥ ${text}` : text;
  }

  /** Les TS supprimés ne sont demandés au serveur que s'ils sont affichés. */
  private loadDeletedTs(): void {
    if (!this.tsShowDeleted()) { this.tsDeletedList.set([]); return; }
    this.svc.getDeletedTS(this.numId).subscribe({
      next:  ts => this.tsDeletedList.set(ts),
      error: () => this.tsDeletedList.set([]),
    });
  }
  loadInvoices(): void {
    this.svc.getAffaireInvoices(this.numId).subscribe({ next: i => this.invoices.set(i) });
    this.loadDeletedInvoices();
  }

  private loadDeletedPayments(): void {
    if (!this.paymentShowDeleted()) { this.paymentDeletedList.set([]); return; }
    this.svc.getDeletedPayments(this.numId).subscribe(list => this.paymentDeletedList.set(list));
  }

  private loadDeletedInvoices(): void {
    if (!this.invoiceShowDeleted()) { this.invoiceDeletedList.set([]); return; }
    this.svc.getDeletedInvoices(this.numId).subscribe(list => this.invoiceDeletedList.set(list));
  }
  loadPayments(): void { this.svc.getAffairePayments(this.numId).subscribe({ next: p => this.payments.set(p) }); }

  /**
   * Photos de l'équipe, via rh-service. Sans `error` handler : le service ne rejette
   * jamais (une panne RH renvoie une liste vide) et l'absence de photo se dégrade en
   * initiales, donc il n'y a rien à signaler à l'utilisateur.
   */
  loadTeamAvatars(a: AffaireDetail): void {
    const ids = this.teamUserIds(a);
    if (ids.length === 0) return;
    this.avatarSvc.resolve(ids).subscribe({
      next: rows => {
        this.avatars.set(new Map(rows.map(r => [r.userId, r])));

        // `daf-avatar` retombe sur les initiales dans trois cas indistinguables à l'écran :
        // pas de ligne pour cet utilisateur, `photo_url` nul en base, ou image en erreur.
        // En `debug` (masqué par défaut dans la console de Chrome, visible en « Verbose »)
        // pour ne pas faire de bruit tout en gardant la boucle de diagnostic fermée :
        // l'URL affichée est cliquable, et c'est elle qui dit si le fichier existe.
        for (const id of ids) {
          const row = rows.find(r => r.userId === id);
          console.debug(`[avatars] user ${id} →`,
            !row              ? 'aucune ligne RH (utilisateur inconnu ou profil supprimé)'
            : !row.profileId  ? 'pas de profil RH (initiales attendues)'
            : !row.photoUrl   ? 'profil sans photo (initiales attendues)'
            :                   this.avatarSvc.photoUrl(row));
        }
      },
    });
  }

  // ═══ Actions ══════════════════════════════════════════════════════════════

  validerBudget(): void {
    if (this.budgetLoading()) return;
    this.budgetLoading.set(true);
    this.actionError.set(null);
    this.svc.validerBudget(this.numId).subscribe({
      next: () => { this.budgetLoading.set(false); this.loadAll(); },
      error: err => {
        this.budgetLoading.set(false);
        this.actionError.set(err?.error?.message ?? this.translate.instant('AFFAIRES.DETAIL.BUDGET_ERROR'));
      },
    });
  }

  /**
   * Saisie d'un frais remboursable, dans une modale de taille moyenne : elle ne contient
   * que le formulaire, donc elle n'a pas besoin de la largeur d'un tableau.
   */
  private expensesModalRef: { close: () => void } | null = null;

  openExpenses(): void {
    this.expensesModalRef = this.modals.open({
      ...MODAL_RESIZE,
      title: this.translate.instant('AFFAIRES.DETAIL.MODAL.EXPENSES_TITLE'),
      icon:  'receipt_long',
      size:  'md',
      body:  this.expensesTpl(),
      // Annuler / Soumettre côte à côte dans le pied, comme les modales de statut et de
      // validation TS. Le formulaire n'a plus de bouton à lui.
      buttons: [
        {
          label: this.translate.instant('AFFAIRES.DETAIL.MODAL.CANCEL'),
          variant: 'secondary',
          action: r => { this.expenseForm()?.cancel(); r.close(); },
        },
        {
          label: this.translate.instant('AFFAIRES.EXPENSES.FORM.SUBMIT'),
          variant: 'primary',
          // Pas de `r.close()` ici : `submit()` est asynchrone et c'est `(submitted)` qui
          // ferme, une fois l'enregistrement confirmé. Fermer tout de suite masquerait
          // une erreur serveur et laisserait croire que le frais est enregistré.
          action: () => { this.expenseForm()?.submit(); },
        },
      ],
    });
  }

  /**
   * Après enregistrement : on ferme et on bascule sur l'onglet « Frais », où la ligne
   * qui vient d'être créée est visible. Rester dans un formulaire vidé ne dit pas si
   * l'enregistrement a abouti.
   */
  onExpenseSubmitted(): void {
    this.expensesModalRef?.close();
    this.expensesModalRef = null;
    this.activeTab.set('frais');
    // Un frais remboursable finit en ligne de facturation puis en facture : il déplace donc
    // Backlog et Total facturé, même s'il n'a rien à voir avec le WIP.
    this.refreshIndicators();
  }

  openStatutModal(): void {
    const transitions = this.availableTransitions();
    if (transitions.length === 0) return;
    this.targetStatut.set(transitions[0]);
    this.motif.set('');
    this.modalError.set(null);

    const ref = this.modals.open({
      ...MODAL_RESIZE,
      title: this.translate.instant('AFFAIRES.DETAIL.MODAL.STATUS_TITLE'),
      icon:  'swap_horiz',
      size:  'md',
      body:  this.statutTpl(),
      buttons: [
        { label: this.translate.instant('AFFAIRES.DETAIL.MODAL.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: this.translate.instant('AFFAIRES.DETAIL.MODAL.CONFIRM'),
          variant: 'primary',
          action: () => this.submitStatut(ref),
        },
      ],
    });
  }

  private submitStatut(ref: { close: () => void }): void {
    const statut = this.targetStatut();
    if (!statut) return;
    this.modalError.set(null);
    this.svc.changerStatut(this.numId, { newStatut: statut, reason: this.motif().trim() || null }).subscribe({
      next: () => { ref.close(); this.loadAll(); },
      error: err => this.modalError.set(
        err?.error?.message ?? this.translate.instant('AFFAIRES.DETAIL.STATUS_ERROR')),
    });
  }

  readonly statutRadioOptions = computed<RadioOption[]>(() => {
    this.translate.currentLang();
    return this.availableTransitions().map(s => ({
      value: s,
      label: this.translate.instant(STATUT_LABELS[s] ?? s),
    }));
  });

  readonly motifFieldOptions = computed<FormFieldOptions>(() => ({
    label:       this.translate.instant('AFFAIRES.DETAIL.MODAL.REASON'),
    type:        'textarea',
    rows:        3,
    maxLength:   500,
    fullWidth:   true,
    placeholder: this.translate.instant('AFFAIRES.DETAIL.MODAL.REASON_PLACEHOLDER'),
  }));

  // ── Validation d'un TS ───────────────────────────────────────────────────

  canValidateTechnique(ts: TsDto): boolean {
    return ts.statut === 'CREATED' && this.store.hasPermission('FACT_VALID_TECHNIQUE_TS');
  }

  canValidateCommerciale(ts: TsDto): boolean {
    return ts.statut === 'VALID_TECHNIQUE' && this.store.hasPermission('FACT_VALID_COMMERCIALE_TS');
  }

  readonly tsValidationSummary = computed(() => {
    const target = this.tsValidationTarget();
    if (!target) return '';
    return `${target.ts.referenceTs} · ${target.ts.intitule} — `
      + this.money(target.ts.montantEstime, target.ts.devise || this.affaireDevise(),
          target.ts.integreAuBudgetAt ?? target.ts.createdAt);
  });

  readonly tsNotesFieldOptions = computed<FormFieldOptions>(() => ({
    label:     this.translate.instant('AFFAIRES.DETAIL.TS.NOTES'),
    type:      'textarea',
    rows:      3,
    maxLength: 500,
    fullWidth: true,
  }));

  openTsValidation(ts: TsDto, step: 'technique' | 'commerciale'): void {
    this.tsValidationTarget.set({ ts, step });
    this.tsNotes.set('');
    this.modalError.set(null);

    const ref = this.modals.open({
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title: this.translate.instant(step === 'technique'
        ? 'AFFAIRES.DETAIL.TS.VALIDATE_TECH'
        : 'AFFAIRES.DETAIL.TS.VALIDATE_COMM'),
      icon: step === 'technique' ? 'fact_check' : 'handshake',
      size: 'md',
      body: this.tsValidationTpl(),
      buttons: [
        { label: this.translate.instant('AFFAIRES.DETAIL.MODAL.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: this.translate.instant('AFFAIRES.DETAIL.MODAL.CONFIRM'),
          variant: 'primary',
          action: () => this.submitTsValidation(ref),
        },
      ],
    });
  }

  private submitTsValidation(ref: { close: () => void }): void {
    const target = this.tsValidationTarget();
    if (!target) return;
    const notes = this.tsNotes().trim() || null;
    const call  = target.step === 'technique'
      ? this.svc.validerTechnique(target.ts.id, { notes })
      : this.svc.validerCommerciale(target.ts.id, { notes });

    this.modalError.set(null);
    call.subscribe({
      next: () => {
        ref.close();
        this.tsValidationTarget.set(null);
        this.loadTs();
        // Un TS validé peut passer INTEGRE, donc entrer dans la tuile TS : indicateurs
        // relus, pas seulement le RAF (que refreshIndicators recharge déjà).
        this.refreshIndicators();
      },
      error: err => this.modalError.set(
        err?.error?.message ?? this.translate.instant('AFFAIRES.DETAIL.TS.VALIDATE_ERROR')),
    });
  }

  // ── Modification / annulation / suppression d'un TS ─────────────────────
  //
  // Mêmes règles que le serveur (TsService). Deux notions distinctes :
  //  - « Annuler » : décision métier, statut ANNULE — le TS reste visible avec son historique ;
  //  - « Supprimer » : suppression logique (is_deleted) d'une saisie erronée — masqué,
  //    visible avec le filtre « Afficher les TS supprimés », restaurable.

  /** Tout statut depuis le 2026-12-11 : au-delà de « Créé », permission FACT_EDIT_ENGAGED
   *  (le TS repart en validation ; intégré / facturé : sa facturation est libérée). */
  canEditTs(ts: TsDto): boolean {
    return !ts.deleted && this.store.hasPermission('FACT_CREATE_TS')
      && (ts.statut === 'CREATED' || this.store.hasPermission('FACT_EDIT_ENGAGED'));
  }

  /** Annulation : tant que le TS n'est ni intégré au budget, ni facturé, ni déjà annulé. */
  canCancelTs(ts: TsDto): boolean {
    return !ts.deleted && (ts.statut === 'CREATED' || ts.statut === 'VALID_TECHNIQUE')
      && this.store.hasPermission('FACT_CREATE_TS');
  }

  /** Suppression logique, quel que soit le statut (règle du 2026-12-10) — un TS intégré ou
   *  facturé libère sa facturation (déclarations TS WIP supprimées, factures annulées). */
  canDeleteTs(ts: TsDto): boolean {
    return !ts.deleted && this.canManageTsDeletion()
      && (!this.isTsEngaged(ts) || this.store.hasPermission('FACT_DELETE_ENGAGED'));
  }

  /** Restauration de tout élément supprimé (2026-12-10) : permission dédiée. */
  canRestoreDeleted(): boolean {
    return this.store.hasPermission('FACT_RESTORE_DELETED');
  }

  /** TS engagé dans la facturation : la suppression annule des factures, la modale le dit. */
  private isTsEngaged(ts: TsDto): boolean {
    return ts.invoiceId != null || ts.statut === 'INTEGRE' || ts.statut === 'FACTURE';
  }

  canManageTsDeletion(): boolean {
    return this.store.hasPermission('FACT_CREATE_TS');
  }

  readonly tsDeleteSummary = computed(() => {
    const ts = this.tsDeleteTarget();
    return ts ? `${ts.referenceTs} · ${ts.intitule} — `
      + this.money(ts.montantEstime, ts.devise || this.affaireDevise(), (ts.integreAuBudgetAt ?? ts.createdAt)) : '';
  });

  readonly tsDeleteMotifOptions = computed<FormFieldOptions>(() => ({
    label:     this.translate.instant('AFFAIRES.DETAIL.TS.CANCEL_MOTIF'),
    type:      'textarea',
    rows:      3,
    maxLength: 500,
    fullWidth: true,
  }));

  /** Annulation (statut ANNULE), avec motif facultatif. */
  openTsCancel(ts: TsDto): void {
    this.tsDeleteTarget.set(ts);
    this.tsDeleteMotif.set('');
    this.modalError.set(null);

    const ref = this.modals.open({
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title: this.translate.instant('AFFAIRES.DETAIL.TS.CANCEL_TITLE'),
      icon:  'block',
      size:  'md',
      body:  this.tsDeleteTpl(),
      buttons: [
        { label: this.translate.instant('AFFAIRES.DETAIL.MODAL.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: this.translate.instant('AFFAIRES.DETAIL.TS.CANCEL_CONFIRM'),
          variant: 'primary',
          icon:    'block',
          action: () => this.submitTsCancel(ref),
        },
      ],
    });
  }

  private submitTsCancel(ref: { close: () => void }): void {
    const ts = this.tsDeleteTarget();
    if (!ts) return;
    this.modalError.set(null);
    this.svc.annulerTS(ts.id, this.tsDeleteMotif().trim() || null).subscribe({
      next: () => {
        ref.close();
        this.tsDeleteTarget.set(null);
        this.loadTs();
        this.refreshIndicators();
      },
      error: err => this.modalError.set(
        err?.error?.message ?? this.translate.instant('AFFAIRES.DETAIL.TS.CANCEL_ERROR')),
    });
  }

  /** Suppression logique (is_deleted = 1), après confirmation. */
  confirmTsDelete(ts: TsDto): void {
    const t = (k: string) => this.translate.instant(k, { ref: ts.referenceTs, intitule: ts.intitule });
    this.modals.open({
      title: t('AFFAIRES.DETAIL.TS.DELETE_TITLE'),
      icon:  'delete',
      size:  'sm',
      body:  t(this.isTsEngaged(ts) ? 'AFFAIRES.DETAIL.TS.DELETE_BODY_ENGAGED' : 'AFFAIRES.DETAIL.TS.DELETE_BODY'),
      buttons: [
        { label: t('AFFAIRES.DETAIL.MODAL.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label:   t('AFFAIRES.DETAIL.TS.DELETE_CONFIRM'),
          variant: 'primary',
          icon:    'delete',
          action:  r => {
            r.close();
            this.svc.deleteTS(ts.id).subscribe({
              next: () => {
                this.toast.success(t('AFFAIRES.DETAIL.TS.DELETE_SUCCESS'));
                this.loadTs();
                // Un TS engagé a pu annuler des factures : la liste des factures suit.
                this.loadInvoices();
                this.refreshIndicators();
              },
              error: err => this.toast.error(err?.error?.message ?? t('AFFAIRES.DETAIL.TS.DELETE_ERROR')),
            });
          },
        },
      ],
    });
  }

  /** Restauration : le TS revient avec son statut d'avant la suppression. */
  confirmTsRestore(ts: TsDto): void {
    const t = (k: string) => this.translate.instant(k, { ref: ts.referenceTs, intitule: ts.intitule });
    this.modals.open({
      title: t('AFFAIRES.DETAIL.TS.RESTORE_TITLE'),
      icon:  'restore_from_trash',
      size:  'sm',
      body:  t('AFFAIRES.DETAIL.TS.RESTORE_BODY'),
      buttons: [
        { label: t('AFFAIRES.DETAIL.MODAL.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label:   t('AFFAIRES.DETAIL.TS.RESTORE_CONFIRM'),
          variant: 'primary',
          icon:    'restore_from_trash',
          action:  r => {
            r.close();
            this.svc.restoreTS(ts.id).subscribe({
              next: () => {
                this.toast.success(t('AFFAIRES.DETAIL.TS.RESTORE_SUCCESS'));
                this.loadTs();
                this.refreshIndicators();
              },
              error: err => this.toast.error(err?.error?.message ?? t('AFFAIRES.DETAIL.TS.RESTORE_ERROR')),
            });
          },
        },
      ],
    });
  }

  /** Historique d'un TS, dans sa propre fenêtre (séparée de « Consulter »). */
  openTsHistory(ts: TsDto): void {
    this.tsHistory.set([]);
    this.tsHistoryLoading.set(true);
    this.modalError.set(null);
    this.svc.getTsHistory(ts.id).subscribe({
      next: list => { this.tsHistory.set(list); this.tsHistoryLoading.set(false); },
      error: () => {
        this.tsHistoryLoading.set(false);
        this.modalError.set(this.translate.instant('AFFAIRES.DETAIL.TS.HISTORY_ERROR'));
      },
    });

    this.modals.open({
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title: `${this.translate.instant('AFFAIRES.DETAIL.TS.HISTORY')} — ${ts.referenceTs}`,
      icon:  'history',
      size:  'lg',
      body:  this.tsHistoryTpl(),
    });
  }

  private static readonly TS_HISTORY_FIELDS: Record<string, string> = {
    statut:           'AFFAIRES.DETAIL.INVOICES.STATUS',
    intitule:         'AFFAIRES.DETAIL.MODAL.TS_INTITULE',
    montantEstime:    'AFFAIRES.DETAIL.MODAL.TS_AMOUNT',
    devise:           'AFFAIRES.ts.form.devise',
    perimetre:        'AFFAIRES.DETAIL.MODAL.TS_PERIMETRE',
    impactBudgetaire: 'AFFAIRES.DETAIL.MODAL.TS_IMPACT',
    description:      'AFFAIRES.ts.form.description',
    motif:            'AFFAIRES.DETAIL.TS.HISTORY_FIELD_MOTIF',
    detail:           'AFFAIRES.DETAIL.TS.HISTORY_FIELD_DETAIL',
    // Configuration « sous-affaire » (V149), résumée côté serveur (TsConfigService.summary).
    billingMode:          'AFFAIRES.DETAIL.TS.COL_MODE',
    dateDebutFacturation: 'AFFAIRES.DETAIL.TS.HISTORY_FIELD_START',
    dureeMois:            'AFFAIRES.DETAIL.TS.HISTORY_FIELD_DURATION',
    datePremiereEcheance: 'AFFAIRES.DETAIL.TS.HISTORY_FIELD_FIRST_DUE',
    repartition:          'AFFAIRES.DETAIL.TS.HISTORY_FIELD_REPARTITION',
    ressources:           'AFFAIRES.DETAIL.TS.HISTORY_FIELD_RESSOURCES',
    responsables:         'AFFAIRES.DETAIL.TS.COL_RESPONSABLES',
  };

  tsHistoryActionText(action: string): string {
    const key = `AFFAIRES.DETAIL.TS.HISTORY_ACTIONS.${action}`;
    const label = this.translate.instant(key);
    return label === key ? action : label;
  }

  tsHistoryFieldText(field: string): string {
    const key = AffaireDetailComponent.TS_HISTORY_FIELDS[field];
    return key ? this.translate.instant(key) : field;
  }

  /** Valeur lisible : libellé du statut, `—` pour une valeur absente. */
  tsHistoryValueText(field: string, value: string | null): string {
    if (value === null || value === '') return '—';
    return field === 'statut' ? this.enumText('TS_STATUT', value) : value;
  }

  // ── Consultation d'une ligne ─────────────────────────────────────────────

  private openRowModal(row: RowDetail): void {
    this.modalRowState.set(row);
    const buttons = [
      { label: this.translate.instant('AFFAIRES.DETAIL.MODAL.CLOSE'), variant: 'secondary' as const,
        action: (r: { close: () => void }) => r.close() },
    ];
    if (row.openAction) {
      buttons.push({
        label: this.translate.instant(row.openAction.labelKey),
        variant: 'primary' as unknown as 'secondary',
        action: (r: { close: () => void }) => { r.close(); row.openAction!.run(); },
      });
    }
    this.modals.open({
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title: `${this.translate.instant(row.titleKey)} — ${row.ref}`,
      icon:  'visibility',
      size:  'md',
      body:  this.rowDetailTpl(),
      buttons,
    });
  }

  /**
   * Détail d'une facture. Les champs optionnels ne sont ajoutés que s'ils portent une
   * valeur : une ligne « Motif d'avoir — » sur une facture ordinaire, ou une période
   * vide sur un acompte, allongent la fenêtre sans rien apprendre.
   */
  openInvoiceView(inv: AffaireInvoiceItem): void {
    const devise = inv.devise || this.affaireDevise();
    const fields: DetailField[] = [
      { label: 'AFFAIRES.DETAIL.INVOICES.TYPE',    value: this.invoiceTypeDisplay(inv) },
      { label: 'AFFAIRES.DETAIL.INVOICES.STATUS',  value: this.enumText('INVOICE_STATUT', inv.statut) },
      { label: 'AFFAIRES.DETAIL.INFO.CLIENT',      value: inv.clientNom ?? this.affaire()?.clientName ?? '—' },
    ];
    if (inv.billingMode) {
      fields.push({ label: 'AFFAIRES.DETAIL.INFO.BILLING_MODE', value: this.enumText('BILLING_MODE', inv.billingMode) });
    }
    if (inv.periodFrom || inv.periodTo) {
      fields.push({ label: 'AFFAIRES.DETAIL.INVOICES.PERIOD',
                    value: `${this.formatDate(inv.periodFrom)} — ${this.formatDate(inv.periodTo)}` });
    }
    if (inv.progressPct != null) {
      fields.push({ label: 'AFFAIRES.DETAIL.INVOICES.PROGRESS', value: `${inv.progressPct} %` });
    }
    fields.push(
      { label: 'AFFAIRES.DETAIL.INVOICES.AMOUNT_HT',  value: this.money(inv.montantHt ?? null, devise, inv.dateEmission) },
      { label: 'AFFAIRES.DETAIL.INVOICES.AMOUNT_TVA', value: this.money(inv.montantTva ?? null, devise, inv.dateEmission) },
      { label: 'AFFAIRES.DETAIL.INVOICES.AMOUNT',     value: this.money(inv.montantTtc, devise, inv.dateEmission) },
      { label: 'AFFAIRES.DETAIL.INVOICES.SUBMITTED',  value: this.formatDate(inv.submittedAt) },
      { label: 'AFFAIRES.DETAIL.INVOICES.EMITTED',    value: this.formatDate(inv.dateEmission) },
      { label: 'AFFAIRES.DETAIL.INVOICES.SENT',       value: this.formatDate(inv.sentAt) },
      { label: 'AFFAIRES.DETAIL.INVOICES.DUE',        value: this.formatDate(inv.dateEcheance) },
    );
    if (inv.creditNoteReason) {
      fields.push({ label: 'AFFAIRES.DETAIL.INVOICES.CREDIT_REASON', value: inv.creditNoteReason });
    }
    if (inv.disputeOpenedAt) {
      fields.push({ label: 'AFFAIRES.DETAIL.INVOICES.DISPUTE',
                    value: `${this.formatDate(inv.disputeOpenedAt)} → ${this.formatDate(inv.disputeResolvedAt)}` });
    }
    if (inv.notes) {
      fields.push({ label: 'AFFAIRES.DETAIL.INFO.NOTES', value: inv.notes });
    }

    this.openRowModal({
      titleKey: 'AFFAIRES.DETAIL.MODAL.INVOICE_TITLE',
      ref:      inv.invoiceNumber ?? `#${inv.id}`,
      fields,
      openAction: { labelKey: 'AFFAIRES.DETAIL.MODAL.OPEN_INVOICE', run: () => this.goToInvoice(inv.id) },
    });
  }

  openPaymentView(p: AffairePaymentItem): void {
    const devise = p.currency || this.affaireDevise();
    this.openRowModal({
      titleKey: 'AFFAIRES.DETAIL.MODAL.PAYMENT_TITLE',
      ref:      p.invoiceNumber ?? `#${p.id}`,
      fields: [
        { label: 'AFFAIRES.DETAIL.PAYMENTS.DATE',      value: this.formatDate(p.paymentDate) },
        { label: 'AFFAIRES.DETAIL.PAYMENTS.INVOICE',   value: p.invoiceNumber ?? '—' },
        { label: 'AFFAIRES.DETAIL.PAYMENTS.METHOD',    value: this.enumText('PAYMENT_METHOD', p.paymentMethod) },
        { label: 'AFFAIRES.DETAIL.PAYMENTS.REFERENCE', value: p.bankReference ?? '—' },
        { label: 'AFFAIRES.DETAIL.PAYMENTS.AMOUNT',    value: this.money(p.amountLocal, devise, p.paymentDate)
            + (receiptStatusBadge(p.validationStatus)
              ? ` (${this.translate.instant(receiptStatusBadge(p.validationStatus)!.labelKey)})` : '') },
        { label: 'AFFAIRES.DETAIL.SIDEBAR.CREATED_AT', value: this.formatDate(p.recordedAt) },
        { label: 'AFFAIRES.DETAIL.INFO.NOTES',         value: p.notes ?? '—' },
      ],
      openAction: { labelKey: 'AFFAIRES.DETAIL.MODAL.OPEN_PAYMENTS', run: () => this.goToPayments() },
    });
  }

  /**
   * Détail d'un TS. Les deux validations sont montrées avec leur date ET leur note :
   * c'est l'historique de la décision, et c'est ce qu'on vient vérifier. Les notes
   * n'apparaissent que lorsqu'elles existent.
   */
  openTsView(ts: TsDto): void {
    // Fenêtre propre au TS (et non `openRowModal`) : sections, photos des personnes, suivi
    // des validations ; Modifier / Supprimer au pied, selon les mêmes règles que le serveur.
    // L'historique a sa propre fenêtre.
    this.tsViewTarget.set(ts);
    this.modalError.set(null);
    this.loadTsViewAvatars(ts);

    type Btn = { label: string; variant: 'primary' | 'secondary'; icon?: string;
                 action: (r: { close: () => void }) => void };
    // Pas de bouton « Fermer » : la croix de l'en-tête suffit. Sans action possible
    // (TS validé, intégré, annulé…), la modale n'a donc pas de pied du tout.
    const buttons: Btn[] = [];
    if (ts.invoiceId) {
      const invoiceId = ts.invoiceId;
      buttons.push({
        label: this.translate.instant('AFFAIRES.DETAIL.MODAL.OPEN_INVOICE'), variant: 'secondary', icon: 'receipt_long',
        action: r => { r.close(); this.goToInvoice(invoiceId); },
      });
    }
    if (ts.deleted && this.canManageTsDeletion() && this.canRestoreDeleted()) {
      buttons.push({
        label: this.translate.instant('AFFAIRES.DETAIL.TS.RESTORE'), variant: 'primary', icon: 'restore_from_trash',
        action: r => { r.close(); this.confirmTsRestore(ts); },
      });
    }
    if (this.canDeleteTs(ts)) {
      buttons.push({
        label: this.translate.instant('AFFAIRES.DETAIL.TS.DELETE'), variant: 'secondary',
        action: r => { r.close(); this.confirmTsDelete(ts); },
      });
    }
    if (this.canCancelTs(ts)) {
      buttons.push({
        label: this.translate.instant('AFFAIRES.DETAIL.TS.CANCEL'), variant: 'secondary',
        action: r => { r.close(); this.openTsCancel(ts); },
      });
    }
    if (this.canEditTs(ts)) {
      buttons.push({
        label: this.translate.instant('AFFAIRES.DETAIL.TS.EDIT'), variant: 'primary', icon: 'edit',
        action: r => { r.close(); this.requestTsEdit(ts); },
      });
    }

    this.modals.open({
      minWidth:    '360px',
      minHeight:   '260px',
      resizable:   true,
      maximizable: true,
      title: `${this.translate.instant('AFFAIRES.DETAIL.MODAL.TS_TITLE')} — ${ts.referenceTs}`,
      icon:  'visibility',
      size:  'lg',
      body:  this.tsViewTpl(),
      buttons: buttons.length ? buttons : undefined,
    });
  }

  // ── Fenêtre « Consulter » d'un TS ───────────────────────────────────────

  private readonly tsViewTarget = signal<TsDto | null>(null);
  /** Photos RH des personnes du TS ouvert (responsables, collaborateurs, auteurs). */
  private readonly tsViewAvatars = signal<Map<number, EmployeeAvatar>>(new Map());

  /** Une seule requête pour toutes les personnes du TS ; sans réponse : initiales. */
  private loadTsViewAvatars(ts: TsDto): void {
    const ids = [
      ...(ts.config?.responsables ?? []).map(r => r.userId),
      ...(ts.config?.ressources ?? []).map(r => r.userId),
      ts.createdBy ?? 0,
    ].filter(id => !!id);
    this.tsViewAvatars.set(new Map());
    if (ids.length === 0) return;
    this.avatarSvc.resolve(ids).subscribe({
      next: rows => this.tsViewAvatars.set(new Map(rows.map(r => [r.userId, r]))),
    });
  }

  private tsPerson(userId: number | null | undefined, name: string | null | undefined, subtitle?: string): AvatarData {
    return {
      name: name || (userId ? `#${userId}` : '—'),
      avatarUrl: userId ? this.avatarSvc.photoUrl(this.tsViewAvatars().get(userId)) : null,
      subtitle,
    };
  }

  private tsHours(h: number): string {
    return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(h) + ' h';
  }

  /** Tout ce que la fenêtre affiche, calculé une fois (et recalculé quand les photos ou la
   *  consommation régie arrivent). */
  readonly tsView = computed(() => {
    const ts = this.tsViewTarget();
    if (!ts) return null;
    this.translate.currentLang();
    const t = (k: string, p?: Record<string, unknown>) => this.translate.instant(k, p);
    const devise = ts.devise || this.affaireDevise();
    const at = ts.integreAuBudgetAt ?? ts.createdAt;
    const cfg = ts.config ?? null;
    const amount = ts.montantEstime || 0;
    const pct = (v: number) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(v) + ' %';

    const general: { label: string; value: string }[] = [
      { label: 'AFFAIRES.DETAIL.MODAL.TS_PERIMETRE', value: ts.perimetre || '—' },
      { label: 'AFFAIRES.DETAIL.MODAL.TS_IMPACT',    value: ts.impactBudgetaire || '—' },
      { label: 'AFFAIRES.ts.form.devise',            value: devise },
    ];

    const planning = cfg?.dateDebutFacturation ? [
      { label: 'AFFAIRES.DETAIL.TS.HISTORY_FIELD_START',    value: this.tsDay(cfg.dateDebutFacturation) },
      { label: 'AFFAIRES.DETAIL.TS.HISTORY_FIELD_DURATION',
        value: cfg.dureeMois != null ? t('AFFAIRES.DETAIL.TS.VIEW.MONTHS', { n: cfg.dureeMois }) : '—' },
      { label: 'AFFAIRES.DETAIL.TS.VIEW.END',               value: this.tsDay(cfg.dateFinContractuelle) },
      { label: 'AFFAIRES.DETAIL.TS.HISTORY_FIELD_FIRST_DUE', value: this.tsDay(cfg.datePremiereEcheance) },
    ] : null;

    const repartitions = cfg?.billingMode === 'FORFAIT'
      ? cfg.repartitions.map(r => ({
          label: r.label ?? `#${r.repartitionTypeId}`,
          pct: pct(r.percentage),
          amount: this.money(amount * r.percentage / 100, devise, at),
          width: Math.max(0, Math.min(100, r.percentage)),
        }))
      : [];

    // Régie : taux convenu + consommation (timesheet) par collaborateur.
    const regie = cfg?.billingMode === 'REGIE' && ts.statut !== 'ANNULE' ? this.tsRegie().get(ts.id) ?? null : null;
    const regieLoading = cfg?.billingMode === 'REGIE' && !regie && this.tsRegieLoading();
    const byUser = new Map((regie?.byUser ?? []).map(u => [u.userId, u]));
    const ressources = cfg?.billingMode === 'REGIE'
      ? cfg.ressources.map(r => {
          const used = byUser.get(r.userId);
          const unit = t(r.rateType === 'HOURLY' ? 'AFFAIRES.DETAIL.TS.VIEW.PER_HOUR' : 'AFFAIRES.DETAIL.TS.VIEW.PER_DAY');
          let usedCost = '—';
          if (used) {
            usedCost = used.costCurrency
              ? (used.costIncomplete ? '≥ ' : '') + this.money(used.cost, used.costCurrency, regie!.periodTo)
              : (used.cost > 0 ? t('AFFAIRES.DETAIL.TS.COST_MIXED') : '—');
          }
          return {
            person: this.tsPerson(r.userId, r.fullName),
            rate: `${this.money(r.rateAmount, r.rateCurrency, at)} ${unit}`,
            costRate: r.costAmount != null ? `${this.money(r.costAmount, r.rateCurrency, at)} ${unit}` : null,
            hours: regie ? this.tsHours(used?.hours ?? 0) : (regieLoading ? '…' : '—'),
            usedCost: regie ? usedCost : (regieLoading ? '…' : '—'),
          };
        })
      : [];
    const regieTotal = regie ? {
      period: `${this.tsDay(regie.periodFrom)} → ${this.tsDay(regie.periodTo)}`,
      hours: this.tsHours(regie.hours),
      cost: this.tsCostText(ts),
    } : null;

    const responsables = (cfg?.responsables ?? []).map(r => ({
      person: this.tsPerson(r.userId, r.fullName, r.role ?? undefined),
      role: r.role,
      activite: r.activiteLabel,
      discipline: r.disciplineLabel,
      budget: this.money(r.budgetAllocation, devise, at),
      share: amount > 0 ? pct(r.budgetAllocation / amount * 100) : null,
      width: amount > 0 ? Math.max(0, Math.min(100, r.budgetAllocation / amount * 100)) : 0,
    }));

    // Suivi : création → validations → intégration → facture. Un TS annulé s'arrête là où
    // il en était, avec une étape « Annulé » en rouge.
    type Step = { label: string; state: 'done' | 'pending' | 'cancelled'; date: string | null;
                  by: AvatarData | null; notes: string | null };
    const steps: Step[] = [
      { label: 'AFFAIRES.DETAIL.TS.VIEW.STEP_CREATED', state: 'done', date: this.formatDate(ts.createdAt),
        by: ts.createdByName || ts.createdBy ? this.tsPerson(ts.createdBy, ts.createdByName) : null, notes: null },
      { label: 'AFFAIRES.DETAIL.TS.VIEW.STEP_TECH', state: ts.validTechniqueAt ? 'done' : 'pending',
        date: ts.validTechniqueAt ? this.formatDate(ts.validTechniqueAt) : null,
        by: ts.validTechniqueParName ? this.tsPerson(null, ts.validTechniqueParName) : null,
        notes: ts.validTechniqueNotes || null },
      { label: 'AFFAIRES.DETAIL.TS.VIEW.STEP_COMM', state: ts.validCommercialeAt ? 'done' : 'pending',
        date: ts.validCommercialeAt ? this.formatDate(ts.validCommercialeAt) : null,
        by: ts.validCommercialeParName ? this.tsPerson(null, ts.validCommercialeParName) : null,
        notes: ts.validCommercialeNotes || null },
      { label: 'AFFAIRES.DETAIL.TS.VIEW.STEP_INTEGRATED', state: ts.integreAuBudgetAt ? 'done' : 'pending',
        date: ts.integreAuBudgetAt ? this.formatDate(ts.integreAuBudgetAt) : null, by: null, notes: null },
      { label: 'AFFAIRES.DETAIL.TS.VIEW.STEP_INVOICED', state: ts.invoiceId ? 'done' : 'pending',
        date: null, by: null, notes: null },
    ];
    if (ts.statut === 'ANNULE') {
      // Les étapes jamais atteintes n'ont plus de sens : on garde ce qui a eu lieu, puis « Annulé ».
      const reached = steps.filter(s => s.state === 'done');
      reached.push({ label: 'AFFAIRES.DETAIL.TS.VIEW.STEP_CANCELLED', state: 'cancelled', date: null, by: null, notes: null });
      steps.splice(0, steps.length, ...reached);
    }

    return {
      ts,
      statut: { label: this.enumText('TS_STATUT', ts.statut),
                options: { variant: TS_STATUT_BADGE[ts.statut] ?? 'neutral', dot: true } as BadgeOptions },
      mode: cfg ? { label: t(`AFFAIRES.wizard.shell.mode.${cfg.billingMode}`),
                    options: { variant: cfg.billingMode === 'REGIE' ? 'info' : 'teal' } as BadgeOptions } : null,
      montant: this.money(ts.montantEstime, devise, at),
      general,
      description: ts.description || null,
      planning,
      repartitions,
      ressources,
      regieTotal,
      regieLoading,
      responsables,
      responsablesTotal: this.money(cfg?.responsables.reduce((s, r) => s + (r.budgetAllocation || 0), 0) ?? 0, devise, at),
      steps,
      invoiceId: ts.invoiceId,
    };
  });

  // ── Édition d'une ligne ──────────────────────────────────────────────────
  //
  // Il n'existe pas d'API de mise à jour ligne-à-ligne : une facture ne se modifie
  // que par son propre écran (et seulement tant qu'elle est modifiable), un paiement
  // se gère dans le module Paiements.

  /** Suppression logique (V129) : brouillon DRAFT sans numéro, avec le droit de gérer la
   * facturation (le serveur revérifie, FACT_MANAGE_BILLING). */
  /** Toute facture depuis le 2026-12-10 : un brouillon est archivé, une facture émise /
   *  envoyée / payée est annulée + archivée (lignes WIP « à facturer », paiements supprimés). */
  canDeleteInvoice(inv: AffaireInvoiceItem): boolean {
    return !inv.deleted && this.store.hasPermission('FACT_MANAGE_BILLING')
      && (!this.isIssuedInvoice(inv) || this.store.hasPermission('FACT_DELETE_ENGAGED'));
  }

  private isIssuedInvoice(inv: AffaireInvoiceItem): boolean {
    return inv.statut !== 'DRAFT' || !!inv.invoiceNumber;
  }

  confirmInvoiceDelete(inv: AffaireInvoiceItem): void {
    const t = (k: string) => this.translate.instant(k);
    this.modals.open({
      title: t('AFFAIRES.DETAIL.INVOICES.DELETE_TITLE'),
      icon:  'delete',
      size:  'sm',
      body:  t(this.isIssuedInvoice(inv) ? 'AFFAIRES.DETAIL.INVOICES.DELETE_BODY_ISSUED' : 'AFFAIRES.DETAIL.INVOICES.DELETE_BODY'),
      buttons: [
        { label: t('AFFAIRES.DETAIL.MODAL.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: t('AFFAIRES.DETAIL.INVOICES.DELETE'), variant: 'primary', icon: 'delete',
          action: r => {
            r.close();
            this.svc.deleteDraftInvoice(inv.id).subscribe({
              next: () => {
                this.toast.success(t('AFFAIRES.DETAIL.INVOICES.DELETE_SUCCESS'));
                this.loadInvoices();
                this.loadPayments();
                this.loadDeletedPayments();
                this.refreshIndicators();
              },
              error: err => this.toast.error(err?.error?.message ?? err?.error?.detail
                ?? t('AFFAIRES.DETAIL.INVOICES.DELETE_ERROR')),
            });
          },
        },
      ],
    });
  }

  canRestoreInvoice(inv: AffaireInvoiceItem): boolean {
    return !!inv.deleted && this.store.hasPermission('FACT_MANAGE_BILLING') && this.canRestoreDeleted();
  }

  /** Restauration : la même facture revient en brouillon, ses lignes revalidées. */
  confirmInvoiceRestore(inv: AffaireInvoiceItem): void {
    const t = (k: string) => this.translate.instant(k);
    this.modals.open({
      title: t('AFFAIRES.DETAIL.INVOICES.RESTORE_TITLE'),
      icon:  'restore_from_trash',
      size:  'sm',
      body:  t(inv.invoiceNumber ? 'AFFAIRES.DETAIL.INVOICES.RESTORE_BODY_ISSUED' : 'AFFAIRES.DETAIL.INVOICES.RESTORE_BODY'),
      buttons: [
        { label: t('AFFAIRES.DETAIL.MODAL.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: t('AFFAIRES.DETAIL.INVOICES.RESTORE'), variant: 'primary', icon: 'restore_from_trash',
          action: r => {
            r.close();
            this.svc.restoreDraftInvoice(inv.id).subscribe({
              next: () => {
                this.toast.success(t('AFFAIRES.DETAIL.INVOICES.RESTORE_SUCCESS'));
                this.loadInvoices();
                this.loadPayments();
                this.loadDeletedPayments();
                this.refreshIndicators();
              },
              error: err => this.toast.error(err?.error?.message ?? err?.error?.detail
                ?? t('AFFAIRES.DETAIL.INVOICES.RESTORE_ERROR')),
            });
          },
        },
      ],
    });
  }

  /** Brouillon / retournée : édition ; émise / envoyée : FACT_EDIT_EMITTED_INVOICE ou
   *  FACT_EDIT_ENGAGED ; payée, partiellement payée, en litige : FACT_EDIT_ENGAGED (2026-12-11).
   *  Les deux derniers cas passent par « Modifier la facture émise » de la fiche facture. */
  canEditInvoice(inv: AffaireInvoiceItem): boolean {
    if (inv.deleted) return false;
    const s = inv.statut ?? '';
    if (EDITABLE_INVOICE_STATUTS.has(s)) return true;
    if (s === 'EMITTED' || s === 'SENT') {
      return this.store.hasPermission('FACT_EDIT_EMITTED_INVOICE') || this.store.hasPermission('FACT_EDIT_ENGAGED');
    }
    return ['PARTIALLY_PAID', 'PAID', 'DISPUTED'].includes(s) && this.store.hasPermission('FACT_EDIT_ENGAGED');
  }

  editInvoice(inv: AffaireInvoiceItem): void {
    if (this.canEditInvoice(inv)) this.goToInvoice(inv.id);
  }

  // ── Navigation ───────────────────────────────────────────────────────────

  // Plus de `goBack()` : le retour à la liste est le lien du fil d'Ariane. La méthode
  // pointait `['../..']` (soit `/finance`) et écrasait ce lien.
  openEdit():     void { this.router.navigate(['edit'],   { relativeTo: this.route }); }

  /** Suppression logique d'un brouillon, après confirmation, puis retour à la liste. */
  confirmDelete(): void {
    const a = this.affaire();
    if (!a) return;
    const t = (key: string) => this.translate.instant(key, { reference: a.reference, intitule: a.intitule });
    this.modals.open({
      title: t('AFFAIRES.LIST.DELETE.TITLE'),
      icon:  'delete',
      size:  'sm',
      body:  t('AFFAIRES.LIST.DELETE.BODY'),
      buttons: [
        { label: t('AFFAIRES.LIST.DELETE.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label:   t('AFFAIRES.LIST.DELETE.CONFIRM'),
          variant: 'primary',
          icon:    'delete',
          action:  r => {
            r.close();
            this.svc.deleteAffaire(a.id).subscribe({
              next: () => {
                this.toast.success(t('AFFAIRES.LIST.DELETE.SUCCESS'));
                this.router.navigate(['..'], { relativeTo: this.route });
              },
              error: err => this.toast.error(err?.error?.message ?? t('AFFAIRES.LIST.DELETE.ERROR')),
            });
          },
        },
      ],
    });
  }

  /**
   * Un TS est une sous-affaire : il se crée et se modifie sur sa propre page, aux étapes
   * d'une affaire (mode FORFAIT / REGIE, facturation, responsables, planning, récap), et
   * non plus dans une modale. La page revient ici, sur l'onglet TS, après enregistrement.
   */
  goToNewTs(): void {
    this.router.navigate(['ts', 'new'], { relativeTo: this.route });
  }

  goToEditTs(ts: TsDto): void {
    this.router.navigate(['ts', ts.id, 'edit'], { relativeTo: this.route });
  }

  /** TS déjà validé : confirmation avant d'ouvrir la page de modification (2026-12-11). */
  requestTsEdit(ts: TsDto): void {
    if (ts.statut === 'CREATED') { this.goToEditTs(ts); return; }
    const t = (k: string) => this.translate.instant(k, { ref: ts.referenceTs ?? '' });
    this.modals.open({
      title: t('AFFAIRES.DETAIL.TS.EDIT_ENGAGED_TITLE'),
      icon:  'edit',
      size:  'sm',
      body:  t(this.isTsEngaged(ts) ? 'AFFAIRES.DETAIL.TS.EDIT_ENGAGED_BODY'
             : ts.statut === 'ANNULE' ? 'AFFAIRES.DETAIL.TS.EDIT_CANCELLED_BODY'
             : 'AFFAIRES.DETAIL.TS.EDIT_VALIDATED_BODY'),
      buttons: [
        { label: t('AFFAIRES.DETAIL.MODAL.CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: t('AFFAIRES.DETAIL.TS.EDIT'), variant: 'primary', icon: 'edit',
          action: r => { r.close(); this.goToEditTs(ts); } },
      ],
    });
  }

  /**
   * « Nouvelle facture » ouvre l'ASSISTANT de création, affaire déjà sélectionnée — et
   * non plus la liste des factures filtrée, qui obligeait à recliquer sur « Nouvelle
   * facture » puis à rechercher l'affaire qu'on venait de quitter.
   * `step-affaire` lit `?affaire=` et joue sa propre sélection (RAF, mode, TS compris).
   * `fromAffaireRef` / `fromTab` ne servent qu'au fil d'Ariane de l'assistant
   * (« Affaires › AFF-xxx › Nouvelle facture »), qui ramène sur l'onglet quitté.
   */
  goToInvoicing(): void {
    this.router.navigate(['../../invoicing', 'new'], {
      relativeTo: this.route,
      queryParams: {
        affaire:        this.numId,
        fromAffaireRef: this.affaire()?.reference ?? undefined,
        fromTab:        this.activeTab(),
      },
    });
  }

  /** `fromAffaire*` / `fromTab` ne servent qu'au fil d'Ariane de la fiche facture
   * (« Affaires › AFF-xxx › F-yyy »), qui ramène sur l'onglet quitté. */
  private goToInvoice(id: number): void {
    this.router.navigate(['../../invoicing', id], {
      relativeTo: this.route,
      queryParams: this.invoiceOriginParams(),
    });
  }

  /** Paramètres d'origine posés sur tout lien vers une fiche facture (bouton et `routerLink`). */
  invoiceOriginParams(): Record<string, unknown> {
    return {
      fromAffaire:    this.numId,
      fromAffaireRef: this.affaire()?.reference ?? undefined,
      fromTab:        this.activeTab(),
    };
  }

  goToPayments(): void {
    this.router.navigate(['../../recouvrement'], { relativeTo: this.route, queryParams: { affaire: this.numId } });
  }

  // ═══ Export Excel ═════════════════════════════════════════════════════════
  //
  // Générés par le backend (AffaireExportController) : on envoie les ids des lignes
  // filtrées (pas seulement la page affichée), le serveur relit TS / factures / paiements
  // de l'affaire et les écrit dans cet ordre. Remplace les anciens CSV faits ici.

  exportTs(): void {
    const ref = this.affaire()?.reference ?? this.numId;
    // L'export ne porte que sur les TS actifs, même si les supprimés sont affichés.
    this.exportSvc.download(this.exportSvc.affaireTs(this.numId, this.filteredTs().filter(ts => !ts.deleted).map(ts => ts.id)),
      `TS_${ref}.xlsx`, this.exporting);
  }

  exportInvoices(): void {
    const ref = this.affaire()?.reference ?? this.numId;
    this.exportSvc.download(this.exportSvc.affaireInvoices(this.numId, this.filteredInvoices().map(i => i.id)),
      `Factures_${ref}.xlsx`, this.exporting);
  }

  exportPayments(): void {
    const ref = this.affaire()?.reference ?? this.numId;
    this.exportSvc.download(this.exportSvc.affairePayments(this.numId, this.filteredPayments().map(p => p.id)),
      `Paiements_${ref}.xlsx`, this.exporting);
  }

  // ═══ Formatage ════════════════════════════════════════════════════════════

  /** Montant dans la devise d'affichage courante — même pipe que le reste du module.
   *  {@code at} : date du montant (flux, taux moyen de son mois) ou 'stock' (solde, taux de fin du
   *  mois en cours), comme le P&L ; {@code serverApprox} : déjà converti par le serveur avec un
   *  taux provisoire (« ≈ »). */
  private money(v: number | null | undefined, devise?: string, at?: FxAt, serverApprox = false): string {
    return this.currency.transform(v ?? null, devise ?? this.affaireDevise(), at, serverApprox);
  }

  formatPct(v: number | null): string {
    if (v === null || v === undefined) return '—';
    return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(v) + '%';
  }

  // `undefined` admis en plus de `null` : les champs de facture ajoutés au modèle sont
  // optionnels (`periodFrom?`, `sentAt?`…), et une date absente s'affiche « — » dans les
  // deux cas. Élargir la signature évite de semer des `?? null` sur chaque appel.
  formatDate(d: string | null | undefined): string {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });
  }

  /**
   * Jour + mois ABRÉGÉ + année : « 01 sept. 2026 ». La période du panneau de gauche en a
   * besoin sur une seule ligne dans 300 px, ce que le mois en entier ne permet pas.
   * L'année reste, elle : une affaire court sur plusieurs exercices.
   */
  private formatDateShort(d: string | null | undefined): string {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('fr-FR',
      { day: '2-digit', month: 'short', year: 'numeric' });
  }

  /** Horodatage court « 09/12/2026 14:50 » — colonne « Supprimé le » des TS. */
  private formatDateTimeShort(d: string): string {
    return new Date(d).toLocaleString('fr-FR',
      { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  private priorityOf(date: string, now: number): 'high' | 'medium' | 'standard' {
    const days = (new Date(date).getTime() - now) / 86_400_000;
    return days < 0 ? 'high' : days <= 15 ? 'medium' : 'standard';
  }
}
