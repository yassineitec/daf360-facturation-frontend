import {
  Component, ElementRef, EventEmitter, HostListener, Input, OnDestroy, OnInit, Output,
  Renderer2, ViewChild, WritableSignal,
  effect, inject, signal, computed, untracked, viewChild,
} from '@angular/core';
import { DOCUMENT, DatePipe } from '@angular/common';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, CardComponent, HelpPopoverComponent, FormFieldComponent, MultiDatePickerComponent,
  StepperComponent, StepperStep, StepperConfig,
  DataTableComponent, DafCellDirective, TableColumn, TableConfig, TableRow, BadgeCell,
  SearchToolbarComponent, SearchToolbarFilterConfig, StatusBadgeComponent, FilterField, FilterResult,
  AccordionCardComponent, TabsComponent, TabItem, ModalService,
  ActionMenuComponent, ActionMenuItem, CheckboxComponent,
} from '@khalilrebhiitec/daf360';
import { UserStore } from '../../../core/user.store';
import { ExportService } from '../../../core/export.service';
import { Router } from '@angular/router';
import { Observable } from 'rxjs';
import { WipService, WipTauxSubmitBody } from './wip.service';
import { WipTauxDto, WipTauxStatut, WipTmPreviewDto } from './wip.model';
import { EmailPreviewModalComponent } from './email-preview-modal.component';
import { DafModalComponent } from '../../../shared/daf-modal.component';
import { BillingService, LineDetailDto } from '../billing/billing.service';
import { LinkedInvoiceInfo, wipInvoicedProgress } from './wip-invoiced';
import { InvoiceService } from '../../invoicing/invoice.service';
import { FinancePaths } from '../../../core/finance-paths';
import { LivrableService } from '../livrable.service';
import { AffaireLivrableDto, LivrableBatchDto, LivrableBatchStatut } from '../livrable.model';
import { AffaireDetail } from '../affaire.model';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { periodFxAt } from '../../../shared/display-sum';
import { readBlobError, saveBlob } from '../../../shared/blob-download';
import { ToastService } from '../../../core/toast.service';
import { TableSort, delegatedSort, newestFirst, searchTableRows, sortTableRows, tableTools, toTableSort } from '../../../shared/table-tools';
import { WipHoursTotals } from './wip-hours-picker.component';
import { WipHoursPickerModalComponent } from './wip-hours-picker-modal.component';
import { WipHistoryModalComponent } from './wip-history-modal.component';
import { MT_CLIENT_COL_WIDTH, WIP_MENU_COL_WIDTH, WipHistoryCardComponent } from './wip-history-card.component';
import { RegieSelectionBody } from './regie-timesheet.model';
import { BILLING_LINE_STATUT_BADGE, WIP_TAUX_STATUT_BADGE, LIVRABLE_STATUT_BADGE, LIVRABLE_BATCH_STATUT_BADGE, enumLabel } from '../../../shared/enum-labels';
import { WipTmDetailTableComponent } from './wip-tm-detail-table.component';
import { WipTmCollaboratorDetailComponent } from './wip-tm-collaborator-detail.component';

/** Valeurs d'un panneau Filtres, à plat : multiselect → `string[]` (`[]` = tous), select →
 *  code (`''` = tous), plage de dates → `Date[] | null`, champ texte → texte saisi. Forme
 *  gardée par les tableaux de l'onglet WIP. */
type WipFilterValues = Record<string, string | string[] | Date[] | null>;

/** Valeurs d'un multiselect (`string[]`) ; tolère un scalaire (ancien select). */
function many(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string' && x !== '');
  return typeof v === 'string' && v ? [v] : [];
}

@Component({
  selector: 'app-affaire-wip-tab',
  standalone: true,
  imports: [DatePipe,
    WipHoursPickerModalComponent, ActionMenuComponent, WipHistoryModalComponent, WipHistoryCardComponent,
    TranslatePipe, ButtonComponent, CardComponent, HelpPopoverComponent, FormFieldComponent, MultiDatePickerComponent, StepperComponent,
    DataTableComponent, DafCellDirective, DisplayCurrencyPipe, WipTmDetailTableComponent, WipTmCollaboratorDetailComponent,
    SearchToolbarComponent, StatusBadgeComponent, AccordionCardComponent, TabsComponent,
    EmailPreviewModalComponent, DafModalComponent, CheckboxComponent,
  ],
  providers: [DisplayCurrencyPipe],
  templateUrl: './affaire-wip-tab.component.html',
  styles: [`
    /* Cartes Historique (Régie + Livrable) : aucune animation au survol. La lib anime
       toute .glass-card en :hover (translateY + scale + ombre + fond) via son styles.css
       global ; on fige ici l'état de repos. Les boutons révélés au survol (mouseenter /
       mouseleave sur daf-card) continuent de marcher. */
    ::ng-deep daf-card.history-card-static > .glass-card,
    ::ng-deep daf-card.history-card-static > .glass-card:hover {
      transform: none;
      background: rgba(255, 255, 255, 0.8);
      box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05), 0 2px 4px -1px rgba(0,0,0,0.03);
      transition: none;
    }
    /* TEST : habille les daf-button à l'intérieur de .wip-icon-actions pour qu'ils
       ressemblent aux boutons d'action de profile-grid-card.component.ts (/rh/profiles) —
       neutres, petits, la couleur ne change qu'au survol — plutôt que les fonds pleins
       "ghost"/"secondary"/"teal" de la lib. On garde daf-button (loading/disabled
       marchent toujours) : seule son apparence est retouchée ici, pas son mécanisme.
       Spécificité : .wip-icon-actions button (0,1,1) l'emporte déjà sur les classes
       utilitaires Tailwind (0,1,0) de la lib, pas besoin de !important. */
    ::ng-deep .wip-icon-actions button {
      padding: 9px;
      border: none;
      background: transparent;
      color: var(--color-outline, #75777d);
      border-radius: 8px;
      box-shadow: none;
    }
    ::ng-deep .wip-icon-actions button:hover:not(:disabled) {
      color: var(--color-tertiary, #1a6b7c);
      background: var(--color-surface-container, #eceef0);
    }
    ::ng-deep .wip-icon-actions button .material-symbols-outlined {
      font-size: 22px;
    }

    /* TEST : daf-accordion-card ne retire l'outline par défaut du navigateur qu'en
       'focus-visible:outline-none' — au clic SOURIS (pas clavier), le <button> d'en-tête
       garde l'outline natif (souvent un cadre noir/sombre selon le navigateur/l'OS),
       jamais retiré puisqu'un clic souris ne déclenche pas :focus-visible. On le retire
       nous-mêmes seulement quand ce n'est PAS un focus clavier (:not(:focus-visible)),
       pour ne rien casser côté accessibilité clavier. Classe partagée par les 3 modes
       (Forfaitaire/Régie/Livrable), pas juste le taux AV. */
    ::ng-deep .wip-accordion button:focus:not(:focus-visible) {
      outline: none;
    }

    /* TEST : champ "Nouveau taux cumulé" un peu moins haut que le h-11 (44px) par défaut
       de daf-form-field — même technique de spécificité que .wip-icon-actions ci-dessus
       (.taux-field-compact input, 0,1,1, l'emporte sur les classes Tailwind h-11/py-2.5
       de la lib sans !important). */
    ::ng-deep .taux-field-compact input {
      height: 38px;
      padding-top: 6px;
      padding-bottom: 6px;
    }

    /* Label "Montant d'avancement de la période (EUR)" sur une seule ligne : le champ
       ne fait que w-1/2 de max-w-md, le label déborde à droite (au-dessus du spaceur
       invisible de la colonne des boutons) au lieu de passer à la ligne. */
    ::ng-deep .taux-field-compact label {
      white-space: nowrap;
    }

    /* Champ « MT Client » dans une cellule de l'historique AV : daf-form-field (h-11 par
       défaut) ramené à la hauteur d'une ligne de tableau — même réglage que .mt-client-field
       de affaire-ts-wip-tab. */
    ::ng-deep .mt-client-field input {
      height: 30px;
      padding-top: 2px;
      padding-bottom: 2px;
      padding-left: 8px;
      font-size: 13px;
    }

    /* TEST : daf-pagination place le résumé "1–20 sur 137" à gauche (justify-between,
       premier enfant) et les contrôles de page + sélecteur "par page" à droite (second
       enfant). On veut l'inverse : row-reverse sur son unique <div> racine inverse
       l'ordre visuel des deux (justify-between s'applique toujours, juste à l'ordre
       inversé), sans devoir recopier le template de la lib. */
    ::ng-deep .wip-pagination > div {
      flex-direction: row-reverse;
    }

    /* TEST : switch Pourcentage/Montant — daf-tabs (variant pill) recoloré en vert
       (même palette que .act-btn--green de affaire-ressources-tab.component.scss)
       au lieu du tertiary bleu/teal par défaut de la lib. Les classes Tailwind
       générées par daf-tabs (bg-tertiary-container, border-tertiary,
       text-on-tertiary-container) lisent ces variables CSS, qui héritent normalement
       à travers le DOM réel — pas besoin de ::ng-deep pour les redéfinir ici. */
    .wip-mode-tabs {
      --color-tertiary: #006b58;
      --color-tertiary-container: #d1fae5;
      --color-on-tertiary-container: #065f46;
    }

    /* Formulaire de saisie Forfait (même règles dans affaire-ts-wip-tab.component.scss) :
       sans cadre interne, une ligne Période · Avancement · Cumul validé · Commentaire,
       tous à la même hauteur (44 px = h-11 des champs de la lib). */
    /* Cadre du formulaire de saisie (Forfait et Régie), remis à la demande du 2026-12-15. */
    .wip-entry-form {
      padding: 1rem;
      border: 1px solid var(--color-outline-variant, #c5c6cd);
      border-radius: 0.75rem;
      background: var(--color-surface, #fff);
    }

    /* Rail d'étapes compact des cartes de saisie WIP : cercles 24 px, titres 10 px. La lib
       dessine des cercles w-8 h-8 (32 px) et une ligne top-3.5 h-1 centrée sur 16 px. */
    ::ng-deep .wip-stepper-compact .w-8.h-8 {
      width: 1.5rem;
      height: 1.5rem;
    }
    ::ng-deep .wip-stepper-compact .w-8.h-8 .material-symbols-outlined {
      font-size: 14px;
    }
    ::ng-deep .wip-stepper-compact .w-8.h-8 .text-xs {
      font-size: 10px;
    }
    ::ng-deep .wip-stepper-compact .top-3\\.5 {
      top: 0.625rem;
    }
    ::ng-deep .wip-stepper-compact .text-\\[11px\\] {
      font-size: 10px;
    }

    /* Version compacte (2026-12-15) : champs à 36 px, texte à 13 px. */
    ::ng-deep .wip-entry-grid button[data-trigger],
    ::ng-deep .wip-entry-grid input,
    ::ng-deep .wip-entry-grid textarea {
      height: 2.25rem;
      min-height: 2.25rem;
      font-size: 13px;
    }
    ::ng-deep .wip-entry-grid textarea {
      padding-top: 0.45rem;
      padding-bottom: 0.45rem;
    }
    ::ng-deep .wip-entry-form daf-checkbox label,
    ::ng-deep .wip-entry-form daf-checkbox span {
      font-size: 12px;
    }
    ::ng-deep .wip-entry-form .wip-mode-tabs button {
      font-size: 12px;
      padding-top: 0.3rem;
      padding-bottom: 0.3rem;
    }
    ::ng-deep .wip-entry-grid textarea {
      resize: none;
    }
    .wip-entry-grid {
      display: grid;
      gap: 1rem;
      align-items: start;
      grid-template-columns: 1fr;
    }
    @media (min-width: 768px) {
      .wip-entry-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media (min-width: 1280px) {
      .wip-entry-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto minmax(0, 1.4fr); }
    }
    .wip-cumul-tile {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      min-width: 8rem;
      height: 2.25rem;
      padding: 0 0.75rem;
      border-radius: 0.75rem;
      background: rgb(0 107 88 / 0.08);
    }

    /* Régie : Période · Heures à facturer (plus large) · Heures · WIP calculé. */
    @media (min-width: 1280px) {
      .wip-entry-grid.wip-entry-grid--regie {
        grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) auto auto;
      }
    }
    .wip-cumul-tile--neutral {
      background: var(--color-surface-container, #eceef0);
    }
    /* Champ « Heures à facturer » : lecture seule de la lib, mais tout le bloc est cliquable. */
    .wip-hours-field {
      cursor: pointer;
      border-radius: 0.5rem;
    }
    ::ng-deep .wip-hours-field input {
      cursor: pointer;
    }
    .wip-hours-field:focus-visible {
      outline: 2px solid var(--color-tertiary, #1a6b7c);
      outline-offset: 2px;
    }

    /* Champ "Nouveau %" du tableau Livrable : les flèches haut/bas natives du navigateur
       (input type="number") débordaient du petit cadre custom (input sans bordure propre,
       bordure portée par son conteneur) — on les retire de la case et on les redessine
       juste à côté (.pct-stepper-btn ci-dessous), au lieu de les supprimer purement. */
    .pct-cell-input::-webkit-outer-spin-button,
    .pct-cell-input::-webkit-inner-spin-button {
      -webkit-appearance: none;
      margin: 0;
    }
    .pct-cell-input[type='number'] {
      appearance: textfield;
      -moz-appearance: textfield;
    }
    .pct-stepper-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 16px;
      height: 11px;
      padding: 0;
      border: none;
      background: transparent;
      color: var(--color-outline, #75777d);
      cursor: pointer;
    }
    .pct-stepper-btn:hover:not(:disabled) {
      color: var(--color-tertiary, #1a6b7c);
    }
    .pct-stepper-btn:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }
    .pct-stepper-btn .material-symbols-outlined {
      font-size: 14px;
    }

    /* TEST : panneau du calendrier AV/Régie — même technique de spécificité que
       .wip-icon-actions ci-dessus (deux classes, 0,2,0, l'emporte sur la classe Tailwind
       seule de la lib sans !important).
       - Agrandi (min-width) mais moins que le premier essai (320px) : par défaut la
         grille de 7 colonnes tient sur ~236px, trop serré, 280px suffit sans être
         disproportionné.
       - "Effacer" (le seul bouton de ce footer en mode inline — la lib ne rend
         "Confirmer" qu'en dropdown + sélection multiple, jamais ici) déplacé à gauche
         (flex-start au lieu de justify-end) pour laisser la droite au bouton "Confirmer". */
    ::ng-deep .wip-date-picker-panel .bg-surface-container-lowest {
      min-width: 280px;
    }
    ::ng-deep .wip-date-picker-panel .justify-end {
      justify-content: flex-start;
    }
    /* Bouton "Confirmer" ajouté par ce composant (pas par la lib), positionné en absolu
       plutôt qu'en rangée à part pour retomber pile sur la même ligne que "Effacer" — le
       panneau (.wip-date-picker-panel) est déjà en position:fixed (posé par
       positionPortal() au runtime), ce qui suffit comme repère à cet absolu, sans avoir
       besoin d'ajouter position:relative ici. 8px/10px reprennent le padding du footer de
       la lib (pb-2/px-2.5) pour s'aligner exactement dessus.
       Mêmes classes texte-seul que le bouton "Effacer" de la lib (text-label-sm
       font-semibold uppercase tracking-wide, pas de fond) — juste une couleur différente
       (tertiary/teal) pour signaler l'action positive plutôt qu'un bouton plein noir. */
    .wip-date-picker-confirm-btn {
      position: absolute;
      right: 10px;
      bottom: 8px;
      background: transparent;
      border: none;
      padding: 0;
      font-size: 12px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.02em;
      color: var(--color-tertiary, #1a6b7c);
      cursor: pointer;
      transition: color 0.2s;
    }
    .wip-date-picker-confirm-btn:hover {
      color: var(--color-teal, #006b58);
    }
  `],
})
export class AffaireWipTabComponent implements OnInit, OnDestroy {
  @Input({ required: true }) affaire!: AffaireDetail;

  /**
   * Émis après CHAQUE écriture réussie de cet onglet, quel que soit le mode : soumission /
   * modification / suppression d'un taux AV, validation d'une période Régie, saisie du
   * montant confirmé par le client, annulation d'une ligne ou d'un batch, soumission de
   * livrables. La fiche affaire s'y abonne pour recharger ses tuiles (Backlog, WIP, Total
   * facturé…), qui dérivent toutes de ce que ces actions viennent d'écrire — sans ça elles
   * gardaient les valeurs du chargement initial de la page jusqu'au prochain F5.
   *
   * Volontairement SANS charge utile : l'onglet ne sait pas recalculer les indicateurs de
   * la fiche (ils agrègent aussi les factures et les paiements), il signale juste « quelque
   * chose a changé, va relire ». Un seul événement pour les trois modes, le parent n'ayant
   * aucune raison de les traiter différemment.
   */
  @Output() readonly dataChanged = new EventEmitter<void>();

  private readonly currency = inject(DisplayCurrencyPipe);
  private readonly svc = inject(WipService);
  private readonly billingSvc = inject(BillingService);
  private readonly invoiceSvc = inject(InvoiceService);
  private readonly paths = inject(FinancePaths);
  private readonly livrableSvc = inject(LivrableService);
  private readonly translate = inject(TranslateService);
  private readonly router = inject(Router);
  private readonly renderer = inject(Renderer2);
  private readonly document = inject(DOCUMENT);
  private readonly toast = inject(ToastService);
  private readonly modals = inject(ModalService);
  private readonly exportSvc = inject(ExportService);
  private readonly userStore = inject(UserStore);

  /** Export Excel en cours (généré par le backend) — met le bouton concerné en chargement
   * et empêche un double clic de lancer deux téléchargements. */
  readonly exporting = signal<'tm' | 'history' | 'livrables' | 'av' | null>(null);

  /** Mois de conversion d'une ligne rattachée à une période (taux moyen de ce mois, comme le P&L). */
  protected readonly wipPeriodAt = periodFxAt;

  /** Popup partagée Forfaitaire/Régie/Livrable montrant l'email de confirmation client avant
   * le vrai envoi — même intégration que PaymentModalComponent (viewChild + .open(...)),
   * montée une fois dans le template (voir email-preview-modal.component.ts). */
  private readonly emailPreviewModal = viewChild.required<EmailPreviewModalComponent>('emailPreviewModal');

  /** "Historique WIP" en plein écran (remplace la carte + le stepper) — tout
   * l'historique avec recherche + filtre Statut, plutôt qu'une popup plafonnée à
   * 900px (taille max native de ModalConfig, sans option pour aller plus loin). */
  showHistoryPage = signal(false);
  historySearch = signal('');
  historyStatut = signal<string[]>([]);
  /** Régie — jour ou plage [début, fin] chevauchant la période WIP de la ligne, ou null. */
  historyPeriodRange = signal<Date[] | null>(null);
  /** Régie — montant HT minimum, saisi en texte ('' = pas de borne). */
  historyAmountMin = signal('');
  /** Régie — montant HT maximum, saisi en texte ('' = pas de borne). */
  historyAmountMax = signal('');
  /** Livrable — disciplines du document (`disciplineLabel`), [] = toutes. */
  livrableHistoryDiscipline = signal<string[]>([]);
  /** Livrable — WBS du document (`wbsTitre`), [] = tous. */
  livrableHistoryWbs = signal<string[]>([]);
  /** Livrable — budget alloué minimum, saisi en texte ('' = pas de borne). */
  livrableHistoryBudgetMin = signal('');
  livrableHistoryBudgetMax = signal('');

  /** TEST : pagination daf-pagination de la lib sur les popups "Historique" (Régie et
   * Livrable) — partagée entre les deux comme historySearch/historyStatut ci-dessus
   * (une seule popup affichée à la fois, selon le mode). `currentPage` de daf-pagination
   * est 0-indexé. */
  historyPage = signal(0);
  historyPageSize = signal(20);

  /** Recherche/filtre/ouverture de la popup Historique repassent tous par ici pour
   * remettre `historyPage` à 0 — sinon une page 3 restait affichée après une recherche
   * qui ne renvoie qu'une page de résultats. */
  onHistorySearchChange(value: string): void {
    this.historySearch.set(value);
    this.historyPage.set(0);
  }

  /** Réinitialise tous les filtres des deux popups Historique (Régie et Livrable). */
  onHistoryStatutReset(): void {
    this.historyStatut.set([]);
    this.historyPeriodRange.set(null);
    this.historyAmountMin.set('');
    this.historyAmountMax.set('');
    this.livrableHistoryDiscipline.set([]);
    this.livrableHistoryWbs.set([]);
    this.livrableHistoryBudgetMin.set('');
    this.livrableHistoryBudgetMax.set('');
    this.historyPage.set(0);
  }

  openHistoryPage(): void {
    this.historyPage.set(0);
    this.showHistoryPage.set(true);
  }

  onHistoryPageSizeChange(size: number): void {
    this.historyPageSize.set(size);
    this.historyPage.set(0);
  }

  private readonly now = new Date();
  // AV only — defaults to the current calendar month as a starting point, same as TM's
  // tmDateFrom/tmDateTo below, but freely editable to any range (see 2026-09-01 design spec).
  periodDateFrom = this.toIso(new Date(this.now.getFullYear(), this.now.getMonth(), 1));
  periodDateTo   = this.toIso(new Date(this.now.getFullYear(), this.now.getMonth() + 1, 0));

  // ── AV ──────────────────────────────────────────────────────────────────
  tauxHistory   = signal<WipTauxDto[]>([]);
  loadingTaux   = signal(false);
  /** Every BillingLine ever created for this affaire's AV taux submissions — same generic
   * endpoint RÉGIE's own tmHistory() reads (getBillingLinesDetailed), scoped implicitly to
   * FORFAIT since an affaire only ever has one active billing mode. Needed so
   * avPendingClientLines() below can find AV lines sitting at EN_ATTENTE_CLIENT, exactly the
   * same way RÉGIE's own pendingClientLines() filters tmHistory(). */
  avLineHistory = signal<LineDetailDto[]>([]);
  newTauxValue  = signal<number | null>(null);
  // Named to match this codebase's existing string-union convention (WipTauxStatut's
  // 'EN_ATTENTE'/'VALIDE'/'REFUSE' — French business terms, not English enum names). Whichever
  // mode is active, effectiveTauxPercent() below always converts to the percentage the backend
  // actually stores, so nothing downstream needs to know which mode was used.
  avInputMode    = signal<'POURCENTAGE' | 'MONTANT'>('POURCENTAGE');
  newAmountValue = signal<number | null>(null);

  /** AV's own Revue / Vérification manuelle / Validation / Réponse client rail — visually
   * the same 4 steps as the RÉGIE card's `wipStep`/`wipManualVerified` (see that section
   * further down), but AV's real lifecycle has no manual-verification-checkbox concept and
   * no client-confirmation concept, so this checkbox is new, local-only state, never sent
   * to the backend — exactly how RÉGIE's own `wipManualVerified` already works (see its own
   * comment: "never sent to the backend, never persisted"). Step 4 is now a real
   * client-confirmation wait (see avPendingClientLines below) — the original design's step-4
   * placeholder (DAF's decision, no literal client response) was superseded by the full
   * client-confirmation feature; see
   * docs/superpowers/specs/2026-09-21-av-client-confirmation-design.md. */
  avManualVerified = signal(false);

  /** TEST : le switch Pourcentage/Montant devient un vrai `daf-tabs` (variant `pill`,
   * même composant que le bandeau d'onglets de la page /finance/affaires/:id) au lieu
   * des deux <button> faits main — coloré en vert via .wip-mode-tabs (styles du .ts)
   * plutôt que le tertiary (bleu/teal) par défaut de la lib. */
  readonly avModeTabs = computed<TabItem[]>(() => [
    { id: 'POURCENTAGE', label: this.translate.instant('AFFAIRES.WIP.TAUX_MODE_PERCENT') },
    { id: 'MONTANT',     label: this.translate.instant('AFFAIRES.WIP.TAUX_MODE_AMOUNT') },
  ]);

  onAvModeTabChange(id: string): void {
    if (id === 'POURCENTAGE' || id === 'MONTANT') this.avInputMode.set(id);
  }

  /** `daf-form-field` binds its <input> with `[(ngModel)]` and a dynamic `[type]`, so only
   * Angular's DefaultValueAccessor applies and `valueChange` emits the raw STRING ("10"), even
   * for `type: 'number'`. Left as-is, `lastValidatedTaux() + taux` became a string
   * concatenation ("010") and `.toFixed()` threw inside canSubmitTaux(), freezing the AV rail
   * on step 1 in POURCENTAGE mode. Empty / non-numeric input maps to null. */
  parseNumberInput(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    const n = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }
  tauxComment   = '';
  tauxError     = signal<string | null>(null);
  submittingTaux= signal(false);
  editingTauxId = signal<number | null>(null);
  deleteTauxError = signal<string | null>(null);

  /** Sum, not max — each VALIDE entry is now an INCREMENTAL percentage (see
   * docs/superpowers/specs/2026-09-22-av-incremental-taux-design.md), so "cumulative progress
   * so far" is the sum of every validated increment, mirroring the backend's own
   * sumValidatedTaux() change exactly. */
  readonly lastValidatedTaux = computed(() => {
    // Un taux validé en cours de modification (2026-12-11) sort du cumul, comme côté serveur.
    const vals = this.tauxHistory().filter(t => t.statut === 'VALIDE' && t.id !== this.editingTauxId());
    // Rounded to 6 decimals (taux_saisi's column scale since V86): plain floating-point
    // addition drifts (e.g. 33.846 + 11.109 renders as 44.955000000000005) since binary
    // floats can't represent most decimal fractions exactly, and this value is shown
    // directly in the form hint below.
    return Number(vals.reduce((sum, t) => sum + t.tauxSaisi, 0).toFixed(6));
  });

  /** Amount counterpart of lastValidatedTaux — the stored VALIDE increments summed, mirroring
   * the backend's sumValidatedMontant(). What's left to declare is contract − this, read as
   * an amount rather than rebuilt from a percentage. */
  readonly lastValidatedMontant = computed(() => {
    const vals = this.tauxHistory().filter(t => t.statut === 'VALIDE' && t.id !== this.editingTauxId());
    return Number(vals.reduce((sum, t) => sum + t.montantIncremental, 0).toFixed(3));
  });

  /** Parts EN_ATTENTE (réponse client ou validation DF), hors la déclaration modifiée : avec le
   * validé, le cumul « engagé » qui ne doit pas dépasser 100 % (2026-12-18), comme le serveur
   * (ProgressBillingService.engaged). */
  readonly pendingTaux = computed(() => {
    const vals = this.tauxHistory().filter(t => t.statut === 'EN_ATTENTE' && t.id !== this.editingTauxId());
    return Number(vals.reduce((sum, t) => sum + t.tauxSaisi, 0).toFixed(6));
  });

  readonly pendingMontant = computed(() => {
    const vals = this.tauxHistory().filter(t => t.statut === 'EN_ATTENTE' && t.id !== this.editingTauxId());
    return Number(vals.reduce((sum, t) => sum + t.montantIncremental, 0).toFixed(3));
  });

  readonly engagedTaux = computed(() => Number((this.lastValidatedTaux() + this.pendingTaux()).toFixed(6)));

  /** Encore déclarable : 100 % moins le validé et l'en attente. */
  readonly availableTaux = computed(() => Number(Math.max(0, 100 - this.engagedTaux()).toFixed(6)));

  readonly remainingMontant = computed(() =>
    Number(((this.affaire.contractAmount ?? 0) - this.lastValidatedMontant() - this.pendingMontant()).toFixed(3)));

  readonly editingTaux = computed<WipTauxDto | null>(() =>
    this.tauxHistory().find(t => t.id === this.editingTauxId()) ?? null);

  /** AV's own equivalent of RÉGIE's pendingClientLines() — byte-for-byte the same filter,
   * just reading avLineHistory() instead of tmHistory(). Step 4 "Réponse client" is now real
   * (not a DAF-decision placeholder): reaching it means the client hasn't replied yet to the
   * BillingLine submitTaux()/updateTaux() created — see
   * docs/superpowers/specs/2026-09-21-av-client-confirmation-design.md. */
  readonly avPendingClientLines = computed(() =>
    this.avLineHistory().filter(l => l.statut === 'EN_ATTENTE_CLIENT'));

  /** 0-based, matches `daf-stepper`'s own `[currentStep]` convention (RÉGIE converts its
   * 1-based `wipStep` with `wipStep() - 1`; this one is 0-based from the start, so no
   * conversion is needed at the template call site). Checked in the same priority order
   * RÉGIE's own `wipMaxStepReached` uses: the "furthest/most real" condition first, falling
   * through to earlier, more local-only conditions only when it doesn't apply. Purely
   * derived — no imperative `.set()` anywhere, unlike RÉGIE's clickable `wipStep`, because
   * this rail isn't clickable (nothing to navigate to, see the template task). The moment
   * avLineHistory() refreshes and the pending line is no longer EN_ATTENTE_CLIENT, this
   * recomputes on its own and falls all the way back to step 1 (avManualVerified was already
   * reset to false at submission time) — mirroring RÉGIE's own rail exactly: it resets the
   * moment the CLIENT confirms, not once DAF also approves (DAF's decision plays out entirely
   * off-rail, on the approval queue). */
  readonly avStepIndex = computed<number>(() => {
    if (this.avPendingClientLines().length > 0) return 3; // step 4
    if (this.avManualVerified()) return 2;                    // step 3
    if (this.effectiveTauxPercent() !== null && this.canSubmitTaux()) return 1; // step 2
    return 0;                                                  // step 1
  });

  /** The percentage shown and checked in both modes. In MONTANT mode it is only DERIVED from
   * the typed amount (6 decimals, taux_saisi's scale) for display — the amount itself is what
   * gets submitted (montantSaisi, see submitTaux()), and the backend re-derives this same
   * percentage from it. Converting the amount to a rounded percentage and letting the backend
   * rebuild the amount from that is what used to change the saved amount (up to 0.0005 % of
   * the contract, e.g. 1 000 000 saved as 999 975). */
  readonly effectiveTauxPercent = computed<number | null>(() => {
    if (this.avInputMode() === 'POURCENTAGE') return this.newTauxValue();
    const amount = this.newAmountValue();
    const contractAmount = this.affaire.contractAmount;
    if (amount === null || !contractAmount) return null;
    // The exact remainder closes the cumul at exactly 100 %, same as the backend.
    if (amount === this.remainingMontant()) return this.availableTaux();
    return Number(((amount / contractAmount) * 100).toFixed(6));
  });

  /** Mirrors the backend's own 2 new rules exactly (see ProgressBillingService.
   * submitTauxAvancement()/updateTaux()): the entered value must be > 0 (a fresh delta of
   * zero or less isn't meaningful), and adding it to the cumulative-so-far must not exceed
   * 100%. No more distinction between "new" and "editing" — under the old cumulative model,
   * editing allowed re-submitting the SAME cumulative value (>=) while a fresh submission
   * required strictly exceeding it (>); that distinction doesn't have an equivalent meaning
   * once each entry is its own independent increment, so both cases now use the same rule. */
  readonly canSubmitTaux = computed(() => {
    if (this.avInputMode() === 'MONTANT') {
      // Checked as an amount, like the backend: a derived percentage could round a hair
      // over 100 % for an amount that fits exactly.
      const amount = this.newAmountValue();
      return amount !== null && amount > 0 && !!this.affaire.contractAmount
        && amount <= this.remainingMontant();
    }
    const taux = this.effectiveTauxPercent();
    if (taux === null || taux <= 0) return false;
    // Validé + en attente + saisie (2026-12-18), comme le serveur.
    return Number((this.engagedTaux() + taux).toFixed(6)) <= 100;
  });

  /** POURCENTAGE-mode preview of the amount the backend will store: taux % of the contract,
   * or — when this entry brings the cumul to exactly 100 % — the contract remainder, so the
   * affaire always totals its contract amount (see ProgressBillingService.resolveIncrement). */
  readonly avWipPreview = computed<number | null>(() => {
    const taux = this.effectiveTauxPercent();
    if (taux === null || !this.affaire.contractAmount) return null;
    if (Number((this.engagedTaux() + taux).toFixed(6)) === 100 && this.remainingMontant() > 0) {
      return this.remainingMontant();
    }
    return Number(((taux * this.affaire.contractAmount) / 100).toFixed(3));
  });

  /** Inverse of avWipPreview, shown only in MONTANT mode: the equivalent percentage for
   * whatever amount the user just typed, so they can sanity-check it against
   * lastValidatedTaux() without doing the division themselves. */
  readonly avWipPreviewPercent = computed<number | null>(() => {
    if (this.avInputMode() !== 'MONTANT') return null;
    return this.effectiveTauxPercent();
  });

  /** The MONTANT-mode field's hint — the last-validated taux expressed as an amount instead
   * of a percentage. Computed in TS via the already-injected `currency` (DisplayCurrencyPipe
   * instance, used the same way elsewhere in this file, e.g. the LIVRABLE section's
   * `this.currency.transform(l.budgetAlloue, this.affaire.devise)`) rather than nesting a
   * pipe inside the template's `[options]` object-literal string concatenation — this file's
   * own convention is "format in a computed, read it plainly in the template" (see
   * avWipPreview()'s own top-level `| displayCurrency` usage), not deeply nested pipes. */
  readonly lastValidatedAmountHint = computed(() =>
    this.currency.transform(this.lastValidatedMontant(), this.affaire.devise, 'stock'));

  /** Aide sous le champ d'avancement : le WIP calculé (mode %) ou le % calculé (mode montant). */
  readonly avPreviewHint = computed(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    if (this.avInputMode() === 'POURCENTAGE') {
      const amount = this.avWipPreview();
      return amount === null ? '' : t('AFFAIRES.WIP.CALCULATED') + ' : ' + this.currency.transform(amount, this.affaire.devise, 'stock');
    }
    const pct = this.avWipPreviewPercent();
    return pct === null ? '' : t('AFFAIRES.WIP.CALCULATED_PERCENT') + ' : ' + pct + ' %';
  });

  /** Same 4 i18n keys RÉGIE's own wipStepperSteps already uses (STEP_REVIEW/STEP_VERIFY/
   * STEP_VALIDATE/STEP_CLIENT) — no new i18n keys needed, matching this file's own
   * established convention of sharing plain-word keys across billing-mode branches. */
  readonly avStepperSteps = computed<StepperStep[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const idx = this.avStepIndex();
    return [
      { title: t('AFFAIRES.WIP.STEP_REVIEW') },
      { title: t('AFFAIRES.WIP.STEP_VERIFY') },
      { title: t('AFFAIRES.WIP.STEP_VALIDATE') },
      { title: t('AFFAIRES.WIP.STEP_CLIENT') },
    ].map((s, i) => ({ ...s, completed: i < idx, disabled: i > idx }));
  });

  /** `clickableSteps: false` (RÉGIE's is `true`) — this rail is a pure read-only reflection
   * of tauxHistory()/the entry form's own state, there's no per-step content to navigate to,
   * so no (stepClick) handler is needed at the template call site either. */
  readonly avStepperConfig = computed<StepperConfig>(() => {
    this.translate.currentLang();
    return {
      chrome: 'header-only',
      clickableSteps: false,
      stepperLabel: this.translate.instant('AFFAIRES.WIP.STEPPER_LABEL'),
    };
  });

  /** TEST : carte FORFAIT alignée sur la carte Régie — même mécanismes, mêmes raisons
   * (voir les commentaires détaillés à côté des signaux `regieCardHovered`/
   * `regieHelpOpen`/`showTmDatePicker` plus bas, tous identiques ici en substance). */
  forfaitCardHovered = signal(false);
  forfaitHelpOpen = signal(false);

  /** TEST : carte de saisie AV — repli sur un panneau EXTENSIBLE en ligne (au lieu du
   * `daf-drawer` latéral essayé plus tôt, qui collidait avec le drawer "Traçabilité &
   * alertes" déjà à la racine de affaire-detail.component.html) : le bouton de la ligne
   * d'en-tête du tableau Historique bascule ce signal, qui affiche/cache la carte juste
   * entre ce bouton et le tableau. */
  forfaitDrawerOpen = signal(false);

  /** Calendrier AV — même portail maison que celui de la carte Régie
   * (`showTmDatePicker`/`positionPortal`/etc.), sur `periodDateFrom`/`periodDateTo` (de
   * simples champs, pas des signaux : `avDateRange()` est une méthode ordinaire plutôt
   * qu'un `computed()`, réévaluée à chaque cycle de détection de changements — largement
   * suffisant ici, ce composant n'est pas OnPush). */
  showAvDatePicker = signal(false);
  private avDatePickerPositioned = signal(false);
  readonly avDatePickerVisible = computed(() => this.showAvDatePicker() && this.avDatePickerPositioned());

  @ViewChild('avDatePickerPanel') private avDatePickerPanelRef?: ElementRef<HTMLElement>;
  @ViewChild('avDatePickerTrigger', { read: ElementRef })
  private avDatePickerTriggerRef?: ElementRef<HTMLElement>;

  /** Vrai quand la sélection du calendrier AV a été vidée ("Effacer", le "x" d'une date, ou
   * le 1er clic d'une nouvelle plage — les trois font émettre `null` à la lib) : le
   * calendrier s'affiche alors vide, mais periodDateFrom/periodDateTo gardent la dernière
   * période valide tant qu'une nouvelle plage complète n'a pas été choisie. */
  private avPickerCleared = signal(false);
  @ViewChild('avPicker') private avPickerRef?: MultiDatePickerComponent;

  /** Référence mise en cache : `[value]` est relu à chaque détection de changements, et un
   * nouveau tableau à chaque fois ré-imposerait l'ancienne plage à la lib (annulant
   * "Effacer" et la date de début en attente d'une nouvelle plage). */
  private avRangeCache: { from: string; to: string; range: Date[] } | null = null;

  avDateRange(): Date[] | null {
    if (this.avPickerCleared()) return null;
    const c = this.avRangeCache;
    if (!c || c.from !== this.periodDateFrom || c.to !== this.periodDateTo) {
      this.avRangeCache = {
        from: this.periodDateFrom,
        to: this.periodDateTo,
        range: [
          new Date(this.periodDateFrom + 'T00:00:00'),
          new Date(this.periodDateTo + 'T00:00:00'),
        ],
      };
    }
    return this.avRangeCache!.range;
  }

  onAvDateRangeChange(value: Date | Date[] | null): void {
    // `null` = sélection vidée ("Effacer", "x" d'une date, ou 1er clic d'une nouvelle
    // plage) : on vide le calendrier et on le laisse ouvert pour choisir une nouvelle plage.
    if (value === null) {
      this.avPickerCleared.set(true);
      return;
    }
    if (!Array.isArray(value) || value.length !== 2) return;
    this.periodDateFrom = this.toIso(value[0]);
    this.periodDateTo = this.toIso(value[1]);
    this.avPickerCleared.set(false);
    // Ne referme plus tout seul une fois les deux dates posées — seul le bouton
    // "Confirmer" (ou Échap) referme désormais, pour laisser le temps de vérifier/corriger
    // la plage avant de la valider.
  }

  toggleAvDatePicker(): void {
    if (this.showAvDatePicker()) {
      this.closeAvDatePicker();
      return;
    }
    this.showAvDatePicker.set(true);
    requestAnimationFrame(() => this.positionPortal(
      this.avDatePickerPanelRef?.nativeElement,
      this.avDatePickerTriggerRef?.nativeElement,
      this.avDatePickerPositioned));
  }

  closeAvDatePicker(): void {
    this.showAvDatePicker.set(false);
    this.avDatePickerPositioned.set(false);
    // Fermé sans plage complète : on abandonne la date de début en attente (la lib ne le
    // fait pas elle-même en mode inline) et le calendrier réaffiche la période conservée.
    if (this.avPickerRef?.pendingRangeStart()) this.avPickerRef.reset();
    this.avPickerCleared.set(false);
  }

  // ── TM ──────────────────────────────────────────────────────────────────
  // Arbitrary date range (no longer tied to a calendar month) — see
  // WipTmController/WipTmService. Defaults to the current month purely as a starting
  // point, same as AV's periodDateFrom/periodDateTo above; either date is freely editable.
  tmDateFrom = signal(this.toIso(new Date(this.now.getFullYear(), this.now.getMonth(), 1)));
  tmDateTo   = signal(this.toIso(new Date(this.now.getFullYear(), this.now.getMonth() + 1, 0)));

  /** TEST : un seul daf-multi-date-picker (selectionMode 'range') à la place des deux
   * daf-form-field Date début / Date fin — fait le pont vers les mêmes tmDateFrom/tmDateTo
   * ISO que le reste du composant utilise déjà (export Excel, aperçu, validation). */
  /** Même rôle que avPickerCleared, pour le calendrier Régie/TM. */
  private tmPickerCleared = signal(false);
  @ViewChild('tmPicker') private tmPickerRef?: MultiDatePickerComponent;

  readonly tmDateRange = computed<Date[] | null>(() => this.tmPickerCleared() ? null : [
    new Date(this.tmDateFrom() + 'T00:00:00'),
    new Date(this.tmDateTo() + 'T00:00:00'),
  ]);

  onTmDateRangeChange(value: Date | Date[] | null): void {
    // Même cas que onAvDateRangeChange : `null` vide le calendrier et le laisse ouvert ;
    // tmDateFrom/tmDateTo (et donc l'aperçu) gardent la dernière période valide.
    if (value === null) {
      this.tmPickerCleared.set(true);
      return;
    }
    if (!Array.isArray(value) || value.length !== 2) return;
    const from = this.toIso(value[0]), to = this.toIso(value[1]);
    if (from === this.tmDateFrom() && to === this.tmDateTo()) { this.tmPickerCleared.set(false); return; }
    // Des heures étaient choisies : elles sortent de la période, on le dit sous le champ.
    this.tmSelectionCleared.set(this.tmSelection().length > 0);
    this.tmDateFrom.set(from);
    this.tmDateTo.set(to);
    this.tmPickerCleared.set(false);
    // Nouvelle période : le sélecteur d'heures vide sa sélection (ngOnChanges) — le calcul
    // repart donc de zéro entrée, sans attendre son émission.
    this.tmSelection.set([]);
    this.loadTmPreview();
    // Ne referme plus tout seul une fois les deux bornes posées — seul le bouton
    // "Confirmer" (ou Échap) referme désormais, pour laisser le temps de vérifier/corriger
    // la plage avant de la valider.
  }

  /** TEST : boutons révélés au survol de la carte, même mécanisme que les cartes de
   * /rh/profiles (profile-grid-card.component.ts) — un signal par carte, mis à jour par
   * (mouseenter)/(mouseleave) sur `daf-section-card`/`daf-card`. Pas de signal pour la
   * carte Régie elle-même : sa pastille d'icônes (dont "Valider") est maintenant toujours
   * visible plutôt que révélée au survol — voir le commentaire à côté de ce bloc. */
  historyCardHovered = signal(false);

  /** TEST : même repli daf-accordion-card que la carte FORFAIT (voir forfaitDrawerOpen)
   * appliqué ici à la carte Régie Time & Materials. */
  regieDrawerOpen = signal(false);

  // ── LIVRABLE — mêmes pills d'icônes révélées au survol que Forfaitaire/Régie, un
  // signal dédié par carte (voir le commentaire ci-dessus). Pas de signal pour la carte
  // "Livrables en attente" elle-même : sa pastille (dont "Soumettre") est maintenant
  // toujours visible plutôt que révélée au survol — voir le commentaire à côté de ce
  // bloc côté HTML. ──────────────────────────
  livrableHistoryCardHovered  = signal(false);

  /** TEST : même repli daf-accordion-card que la carte FORFAIT (voir forfaitDrawerOpen)
   * appliqué ici à la carte Livrables en attente. */
  livrableDrawerOpen = signal(false);

  livrableBatchBadgeVariant(statut: LivrableBatchStatut) {
    return LIVRABLE_BATCH_STATUT_BADGE[statut] ?? 'neutral';
  }

  /** Colonnes du tableau "Livrables en attente" — `nouveauPct` (input éditable) et
   * `statut` (badge du batch en cours, s'il y en a un) sont en `type: 'custom'`, rendues
   * via les `<ng-template dafCell>` du template, même mécanisme que
   * affaire-ressources-tab.component.html. */
  readonly livrablePendingColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    // Tri local (les livrables de l'affaire arrivent entiers, sans pagination), sur les
    // valeurs brutes. Sauf « Nouveau % » : c'est un champ de saisie — trier dessus ferait
    // changer les lignes de place pendant la frappe.
    const src = (row: TableRow) => row['_raw'] as AffaireLivrableDto;
    return [
      { key: 'discipline', label: t('AFFAIRES.WIP.COL_DISCIPLINE'), sortable: true },
      { key: 'document',   label: t('AFFAIRES.WIP.COL_DOCUMENT'), sortable: true },
      { key: 'budget',     label: t('AFFAIRES.WIP.COL_BUDGET_ALLOUE'), sortable: true,
        sortAccessor: row => src(row).budgetAlloue },
      { key: 'pctActuel',  label: t('AFFAIRES.WIP.COL_PCT_ACTUEL'), sortable: true,
        sortAccessor: row => src(row).pctFacture },
      { key: 'nouveauPct', label: t('AFFAIRES.WIP.COL_NOUVEAU_PCT'), type: 'custom' },
      { key: 'montant',    label: t('AFFAIRES.WIP.COL_AMOUNT'), sortable: true,
        sortAccessor: row => this.incrementalAmount(src(row)) },
      { key: 'statut',     label: t('AFFAIRES.WIP.COL_STATUS'), type: 'custom', sortable: true,
        sortAccessor: row => this.livrableBatchStatus(row['id'] as number) ?? null },
    ];
  });

  readonly livrablePendingRows = computed<TableRow[]>(() => this.pendingLivrables().map(l => ({
    id:         l.id,
    discipline: l.disciplineLabel,
    document:   l.documentNom,
    budget:     this.currency.transform(l.budgetAlloue, this.affaire.devise, 'stock'),
    pctActuel:  `${l.pctFacture}%`,
    montant:    this.currency.transform(this.incrementalAmount(l), this.affaire.devise, 'stock'),
    _raw:       l,
  } satisfies TableRow)));

  /** Recherche de la barre ajoutée au-dessus du tableau « Livrables en attente » (elle
   * porte `[table]` : réinitialiser + choix des colonnes). Filtre côté client. */
  readonly livrablePendingSearch  = signal('');
  readonly livrablePendingFilters = signal<WipFilterValues>({});

  readonly livrablePendingFilterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const items = this.pendingLivrables();
    // « Statut » = la colonne du tableau : le lot en cours du document, ou aucun.
    const batchStatuses = [...new Set(items.map(l => this.livrableBatchStatus(l.id))
      .filter((v): v is LivrableBatchStatut => !!v))].sort();
    return [{
      name:    'statut',
      label:   t('AFFAIRES.WIP.COL_STATUS'),
      type:    'multiselect',
      options: [
        { value: 'NONE', label: t('AFFAIRES.WIP.FILTER_NO_BATCH') },
        ...batchStatuses.map(value => ({ value, label: t('AFFAIRES.WIP.BATCH_STATUS_' + value) })),
      ],
    }, {
      name: 'discipline', label: t('AFFAIRES.WIP.COL_DISCIPLINE'), type: 'multiselect', searchable: true,
      options: this.distinctOptions(items.map(l => l.disciplineLabel)),
    }, {
      name: 'wbs', label: t('AFFAIRES.WIP.COL_WBS'), type: 'multiselect', searchable: true,
      options: this.distinctOptions(items.map(l => l.wbsTitre)),
    }, ...this.budgetRangeFields(), {
      name:    'progress',
      label:   t('AFFAIRES.WIP.FILTER_PROGRESS'),
      type:    'multiselect',
      options: (['ZERO', 'IN_PROGRESS', 'ALMOST'] as const)
        .map(value => ({ value, label: t('AFFAIRES.WIP.FILTER_PROGRESS_' + value) })),
    }];
  });

  readonly livrablePendingFilterConfig = computed<SearchToolbarFilterConfig>(() => ({
    initialValues: this.filterSeed(this.livrablePendingFilters(), ['statut', 'discipline', 'wbs', 'progress']),
  }));

  onLivrablePendingFilterApply(result: FilterResult): void {
    this.livrablePendingFilters.set(this.normalizeFilters(result));
  }

  /** % déjà facturé → tranche du filtre « Avancement actuel ». */
  private progressBucket(pct: number): 'ZERO' | 'IN_PROGRESS' | 'ALMOST' {
    return pct <= 0 ? 'ZERO' : pct >= 80 ? 'ALMOST' : 'IN_PROGRESS';
  }

  readonly filteredLivrablePendingRows = computed(() => {
    const f        = this.livrablePendingFilters();
    const statut   = this.filterList(f, 'statut');
    const progress = this.filterList(f, 'progress');
    const kept = this.filterLivrables(this.pendingLivrables(), {
      discipline: this.filterList(f, 'discipline'), wbs: this.filterList(f, 'wbs'),
      budgetMin: this.parseAmount(this.filterText(f, 'budgetMin')),
      budgetMax: this.parseAmount(this.filterText(f, 'budgetMax')),
    })
      .filter(l => !statut.length || statut.includes(this.livrableBatchStatus(l.id) ?? 'NONE'))
      .filter(l => !progress.length || progress.includes(this.progressBucket(l.pctFacture)));
    const ids = new Set(kept.map(l => l.id));
    return searchTableRows(this.livrablePendingRows().filter(r => ids.has(r['id'] as number)),
      this.livrablePendingColumns(), this.livrablePendingSearch());
  });

  readonly livrablePendingConfig = computed<TableConfig>(() => ({
    showHeader:   false,
    hoverable:    true,
    loading:      this.loadingLivrables(),
    emptyMessage: this.translate.instant('AFFAIRES.WIP.LIVRABLE_EMPTY'),
    ...tableTools(this.translate),
  }));

  /** Batches `EN_ATTENTE_CLIENT` uniquement — même principe que `pendingClientLines` pour
   * Régie : un sous-ensemble d'`activeBatches()` qui a besoin du formulaire de
   * confirmation client, affiché dans un bloc séparé. */
  readonly livrableClientBatches = computed(() =>
    this.activeBatches().filter(b => b.statut === 'EN_ATTENTE_CLIENT'));

  // ── Batches en cours : un tableau (une ligne par batch), « Mt client » saisi dans la
  // cellule, actions dans le menu ⋮ — même forme que les historiques WIP. ──────────────
  readonly livrableBatchColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const batch = (row: TableRow) => row['_batch'] as LivrableBatchDto;
    return [
      { key: 'documents', label: t('AFFAIRES.WIP.DOCUMENTS'), sortable: true, sortAccessor: r => batch(r).entries.length },
      { key: 'montant',   label: t('AFFAIRES.WIP.CALCULATED'), sortable: true, sortAccessor: r => batch(r).combinedMontant },
      { key: 'statut',    label: t('AFFAIRES.WIP.COL_STATUS'), type: 'badge', sortable: true },
      { key: 'mtClient',  label: t('AFFAIRES.WIP.COL_MT_CLIENT'), type: 'custom', width: MT_CLIENT_COL_WIDTH },
      { key: 'actions',   label: '', type: 'custom', width: WIP_MENU_COL_WIDTH },
    ];
  });

  readonly livrableBatchRows = computed<TableRow[]>(() => {
    const docs = this.translate.instant('AFFAIRES.WIP.DOCUMENTS');
    return this.activeBatches().map(b => ({
      id:        b.batchId,
      documents: `${b.entries.length} ${docs}`,
      montant:   this.currency.transform(b.combinedMontant, this.affaire.devise, 'stock'),
      statut:    { label: this.translate.instant('AFFAIRES.WIP.BATCH_STATUS_' + b.statut),
                   options: { variant: this.livrableBatchBadgeVariant(b.statut), dot: true } } satisfies BadgeCell,
      _batch:    b,
    }));
  });

  readonly livrableBatchConfig = computed<TableConfig>(() => ({
    showHeader:   false,
    hoverable:    false,
    emptyMessage: this.translate.instant('AFFAIRES.WIP.NO_HISTORY'),
    ...tableTools(this.translate),
  }));

  /** Champ vide = le montant calculé du batch est accepté ; sinon entre 0 et ce montant
   *  (le plafond des livrables est conservé). */
  isLivrableClientAmountValid(batch: LivrableBatchDto): boolean {
    const v = this.getLivrableClientAmountInput(batch.batchId);
    return v === null || (v >= 0 && v <= batch.combinedMontant);
  }

  /** Menu (⋮) d'un batch : Modifier, Valider le montant client, Annuler — selon son statut. */
  livrableBatchMenu(row: TableRow): ActionMenuItem[] {
    const t = (k: string) => this.translate.instant(k);
    const b = row['_batch'] as LivrableBatchDto;
    const items: ActionMenuItem[] = [];
    if (b.statut === 'EN_ATTENTE_CLIENT' || b.statut === 'RETOURNE' || b.statut === 'A_VERIFIER') {
      items.push({ id: 'edit', icon: 'edit', label: t('AFFAIRES.WIP.EDIT') });
    }
    if (b.statut === 'EN_ATTENTE_CLIENT') {
      items.push({ id: 'validateClient', icon: 'check_circle', label: t('AFFAIRES.WIP.VALIDATE_CLIENT_AMOUNT'),
                   disabled: !this.isLivrableClientAmountValid(b) || this.submittingLivrableClientBatch() !== null });
    }
    items.push({ id: 'cancel', icon: 'close', label: t('AFFAIRES.WIP.CANCEL'), variant: 'danger' });
    return items;
  }

  onLivrableBatchMenu(row: TableRow, item: ActionMenuItem): void {
    const b = row['_batch'] as LivrableBatchDto;
    if (item.id === 'edit') this.startEditBatch(b);
    if (item.id === 'validateClient') this.confirmLivrableClientAmount(b);
    if (item.id === 'cancel') this.cancelBatch(b.batchId);
  }

  /** Historique Livrable — même habillage (carte + daf-data-table + badge de statut) que
   * l'historique WIP de la carte Régie. */
  readonly livrableHistoryColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const src = (row: TableRow) => row['_source'] as AffaireLivrableDto;
    return [
      { key: 'discipline', label: t('AFFAIRES.WIP.COL_DISCIPLINE'), sortable: true },
      { key: 'document',   label: t('AFFAIRES.WIP.COL_DOCUMENT'), sortable: true },
      { key: 'budget',     label: t('AFFAIRES.WIP.COL_BUDGET_ALLOUE'), sortable: true,
        sortAccessor: row => src(row).budgetAlloue },
      { key: 'statut',     label: t('AFFAIRES.WIP.COL_STATUS'), type: 'badge', sortable: true },
    ];
  });

  private toLivrableHistoryRow(l: AffaireLivrableDto): TableRow {
    return {
      id:         l.id,
      _source:    l,
      discipline: l.disciplineLabel,
      document:   l.documentNom,
      budget:     this.currency.transform(l.budgetAlloue, this.affaire.devise, 'stock'),
      statut:     { label: this.translate.instant('AFFAIRES.WIP.BATCH_STATUS_' + l.statut),
                    options: { variant: LIVRABLE_STATUT_BADGE[l.statut] ?? 'neutral', dot: true } } satisfies BadgeCell,
    } satisfies TableRow;
  }

  readonly livrableHistoryRows = computed<TableRow[]>(() =>
    this.livrableHistory().map(l => this.toLivrableHistoryRow(l)));

  /** Recherche de la barre ajoutée au-dessus de l'historique Livrable de la carte (pas la
   * popup « Afficher tout », qui a sa propre recherche `historySearch`). */
  readonly livrableHistoryCardSearch  = signal('');
  /** Filtres de la carte — ceux de la popup sauf « Statut » (l'historique ne liste que des
   *  livrables facturés : une seule valeur). État à part de la popup, comme pour Régie. */
  readonly livrableHistoryCardFilters = signal<WipFilterValues>({});

  readonly livrableHistoryCardFilterFields = computed<FilterField[]>(() =>
    this.livrableHistoryFilterFields().filter(field => field.name !== 'statut'));

  readonly livrableHistoryCardFilterConfig = computed<SearchToolbarFilterConfig>(() => ({
    initialValues: this.filterSeed(this.livrableHistoryCardFilters(), ['discipline', 'wbs']),
  }));

  onLivrableHistoryCardFilterApply(result: FilterResult): void {
    this.livrableHistoryCardFilters.set(this.normalizeFilters(result));
  }

  readonly searchedLivrableHistoryCardRows = computed(() => {
    const f = this.livrableHistoryCardFilters();
    const kept = this.filterLivrables(this.livrableHistory(), {
      discipline: this.filterList(f, 'discipline'), wbs: this.filterList(f, 'wbs'),
      budgetMin: this.parseAmount(this.filterText(f, 'budgetMin')),
      budgetMax: this.parseAmount(this.filterText(f, 'budgetMax')),
    });
    return searchTableRows(kept.map(l => this.toLivrableHistoryRow(l)),
      this.livrableHistoryColumns(), this.livrableHistoryCardSearch());
  });

  readonly livrableHistoryConfig = computed<TableConfig>(() => ({
    showHeader:   false,
    hoverable:    false,
    emptyMessage: this.translate.instant('AFFAIRES.WIP.NO_HISTORY'),
    ...tableTools(this.translate),
  }));

  /**
   * Tri des deux popups « Afficher tout » (historique WIP et historique Livrable). Elles
   * paginent côté client : le tri porte sur tout le jeu filtré AVANT la découpe
   * (`sortTableRows`), et leur config passe `manualSort` pour que la lib ne retrie pas la
   * seule page affichée. Une seule popup est ouverte à la fois, chacune garde son tri.
   */
  readonly historyPopupSort         = signal<TableSort | null>(null);
  readonly livrableHistoryPopupSort = signal<TableSort | null>(null);

  onHistoryPopupSort(event: Parameters<typeof toTableSort>[0]): void {
    this.historyPopupSort.set(toTableSort(event));
    this.historyPage.set(0);
  }

  onLivrableHistoryPopupSort(event: Parameters<typeof toTableSort>[0]): void {
    this.livrableHistoryPopupSort.set(toTableSort(event));
    this.historyPage.set(0);
  }

  readonly tmHistoryPopupConfig = computed<TableConfig>(() => ({
    ...this.tmHistoryConfig(),
    stickyHeader: true,
    ...delegatedSort(untracked(this.historyPopupSort)),
  }));

  readonly livrableHistoryPopupConfig = computed<TableConfig>(() => ({
    ...this.livrableHistoryConfig(),
    stickyHeader: true,
    ...delegatedSort(untracked(this.livrableHistoryPopupSort)),
  }));

  /** Popup "Afficher tout" — recherche + filtre Statut, même mécanisme
   * (historySearch/historyStatut/onHistoryFilterApply, déjà génériques) que la popup
   * Historique WIP de la carte Régie. */
  readonly livrableHistoryFilterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const distinct = (values: (string | null | undefined)[]) =>
      [...new Set(values.filter((v): v is string => !!v))].sort().map(value => ({ value, label: value }));
    return [{
      name:    'statut',
      label:   t('AFFAIRES.WIP.COL_STATUS'),
      type:    'multiselect',
      options: [...new Set(this.livrableHistory().map(l => l.statut))].sort()
        .map(value => ({ value, label: t('AFFAIRES.WIP.BATCH_STATUS_' + value) })),
    }, {
      name:       'discipline',
      label:      t('AFFAIRES.WIP.COL_DISCIPLINE'),
      type:       'multiselect',
      searchable: true,
      options:    distinct(this.livrableHistory().map(l => l.disciplineLabel)),
    }, {
      name:       'wbs',
      label:      t('AFFAIRES.WIP.COL_WBS'),
      type:       'multiselect',
      searchable: true,
      options:    distinct(this.livrableHistory().map(l => l.wbsTitre)),
    }, ...this.budgetRangeFields()];
  });

  /** Champs « Budget alloué min / max » — popup Livrable et tableaux Livrable de l'onglet. */
  private budgetRangeFields(): FilterField[] {
    const t = (k: string) => this.translate.instant(k);
    return [{
      name: 'budgetMin', label: t('AFFAIRES.WIP.HISTORY_FILTER_BUDGET_MIN'), type: 'text',
      placeholder: t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_PH'),
    }, {
      name: 'budgetMax', label: t('AFFAIRES.WIP.HISTORY_FILTER_BUDGET_MAX'), type: 'text',
      placeholder: t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_PH'),
    }];
  }

  /** Seedé à chaque réouverture de la popup (`@if showHistoryPage`) — forme interne du
   * panneau : select → string[]. Libellés du panneau : défauts de la lib, comme avant. */
  readonly livrableHistoryFilterConfig = computed<SearchToolbarFilterConfig>(() => ({
    initialValues: {
      statut:     this.historyStatut(),
      discipline: this.livrableHistoryDiscipline(),
      wbs:        this.livrableHistoryWbs(),
      budgetMin:  this.livrableHistoryBudgetMin(),
      budgetMax:  this.livrableHistoryBudgetMax(),
    },
  }));

  onLivrableHistoryFilterApply(result: FilterResult): void {
    this.historyStatut.set(many(result['statut']));
    this.livrableHistoryDiscipline.set(many(result['discipline']));
    this.livrableHistoryWbs.set(many(result['wbs']));
    this.livrableHistoryBudgetMin.set(typeof result['budgetMin'] === 'string' ? result['budgetMin'] as string : '');
    this.livrableHistoryBudgetMax.set(typeof result['budgetMax'] === 'string' ? result['budgetMax'] as string : '');
    this.historyPage.set(0);
  }

  readonly filteredLivrableHistory = computed<AffaireLivrableDto[]>(() => {
    const q      = this.historySearch().trim().toLowerCase();
    const statut = this.historyStatut();
    const discipline = this.livrableHistoryDiscipline(), wbs = this.livrableHistoryWbs();
    const budgetMin  = this.parseAmount(this.livrableHistoryBudgetMin());
    const budgetMax  = this.parseAmount(this.livrableHistoryBudgetMax());
    return this.filterLivrables(this.livrableHistory(), { statut, discipline, wbs, budgetMin, budgetMax })
      .filter(l => !q || `${l.disciplineLabel} ${l.documentNom}`.toLowerCase().includes(q));
  });

  readonly filteredLivrableHistoryRows = computed<TableRow[]>(() =>
    this.filteredLivrableHistory().map(l => this.toLivrableHistoryRow(l)));

  /** TEST : même pagination daf-pagination que la popup Régie — voir historyTotalPages/
   * paginatedHistoryRows plus bas, mêmes signaux historyPage/historyPageSize partagés. */
  readonly livrableHistoryTotalPages = computed(() =>
    Math.max(1, Math.ceil(this.filteredLivrableHistoryRows().length / this.historyPageSize())));

  readonly paginatedLivrableHistoryRows = computed<TableRow[]>(() => {
    const size = this.historyPageSize();
    const page = Math.min(this.historyPage(), this.livrableHistoryTotalPages() - 1);
    return sortTableRows(this.filteredLivrableHistoryRows(), this.livrableHistoryColumns(), this.livrableHistoryPopupSort())
      .slice(page * size, page * size + size);
  });

  /** Livrables de la carte « Historique » après sa recherche et ses filtres : ce que la carte
   *  exporte (elle exportait tout l'historique, filtres ignorés). */
  readonly livrableHistoryCardLines = computed<AffaireLivrableDto[]>(() =>
    this.searchedLivrableHistoryCardRows().map(r => r['_source'] as AffaireLivrableDto));

  /** Fichier généré par le backend (WipExportController) — appelé depuis la carte
   * (livrableHistoryCardLines) et depuis la popup (filteredLivrableHistory) : on envoie les ids
   * des lignes affichées, le serveur les relit en base. */
  exportLivrableHistoryExcel(lines: AffaireLivrableDto[]): void {
    if (!lines.length || this.exporting()) return;
    const affaireRef = this.affaire.reference ?? String(this.affaire.id);
    this.runExport('livrables',
      this.svc.exportLivrableHistory(this.affaire.id, lines.map(l => l.id), this.exportLang()),
      `Historique_Livrables_${affaireRef}.xlsx`);
  }

  /** Téléchargement commun aux exports de l'onglet ; erreur remontée en toast, lisible
   * aussi depuis les popups plein écran (une erreur sous la carte y serait invisible). */
  private runExport(kind: 'tm' | 'history' | 'livrables' | 'av', request: Observable<Blob>, filename: string): void {
    this.exporting.set(kind);
    request.subscribe({
      next: blob => {
        this.exporting.set(null);
        saveBlob(blob, filename);
      },
      error: err => {
        this.exporting.set(null);
        readBlobError(err, this.translate.instant('AFFAIRES.WIP.EXPORT_ERROR'))
          .then(msg => this.toast.error(msg));
      },
    });
  }

  private exportLang(): string {
    return this.translate.currentLang() || 'fr';
  }

  /** TEST : popover (i) de la carte Régie — bouton maison en `position:absolute`
   * (top-3 right-3, comme profile-grid-card.component.ts) au lieu de l'en-tête auto de
   * `daf-section-card`, qui poussait le stepper vers le bas. `daf-help-popover` reste le
   * vrai composant de la lib (portail vers <body> déjà géré par lui) ; seul son
   * déclencheur (`open`) est piloté ici, hover/focus comme le fait la lib elle-même. */
  regieHelpOpen = signal(false);

  /** TEST v3 : le champ de date pleine largeur devient une icône (calendrier) parmi les
   * 3 autres. `daf-multi-date-picker` reste en mode `inline` (aucun déclencheur/portail à
   * lui, juste le panneau) — SES DEUX essais précédents ont chacun raté un point :
   *   1. panneau en `position:absolute` dans la carte → coupé par l'`overflow:hidden` de
   *      `daf-card` dès qu'il dépassait ;
   *   2. déclencheur natif de la lib (mode flottant, pas inline) → son propre portail vers
   *      <body> évite bien la coupe, mais (a) son gabarit (texte + icône "x" effacer +
   *      icône calendrier) ne se laisse pas réduire proprement à une icône seule en CSS, et
   *      (b) il choisit lui-même d'ouvrir en dessous quand il y a la place, jamais "toujours
   *      au-dessus" comme demandé.
   * Solution : notre PROPRE portail, minimal, sur le panneau `inline` (un simple <div> qu'on
   * écrit nous-mêmes) — déplacé vers <body> et positionné en `fixed`, ancré au-dessus du
   * bouton (jamais en dessous), donc jamais coupé ET toujours "en haut". */
  showTmDatePicker = signal(false);
  /** Passe à `true` seulement une fois `positionDatePicker()` exécuté — le panneau reste
   * `visibility:hidden` jusque-là pour ne pas flasher un instant dans le coin de la carte
   * (position par défaut du <div>) avant d'être déplacé vers <body> et repositionné. */
  private datePickerPositioned = signal(false);
  readonly datePickerVisible = computed(() => this.showTmDatePicker() && this.datePickerPositioned());

  @ViewChild('calDatePickerPanel') private calDatePickerPanelRef?: ElementRef<HTMLElement>;
  @ViewChild('calDatePickerTrigger', { read: ElementRef })
  private calDatePickerTriggerRef?: ElementRef<HTMLElement>;

  toggleDatePicker(): void {
    if (this.showTmDatePicker()) {
      this.closeDatePicker();
      return;
    }
    this.showTmDatePicker.set(true);
    // `requestAnimationFrame`, pas `queueMicrotask` : un microtask peut encore s'exécuter
    // AVANT qu'Angular n'ait appliqué le binding `[style.display]` (les deux sont mis en
    // file d'attente séparément, l'ordre entre les deux n'est pas garanti) — mesurer à ce
    // moment-là lit un panneau encore `display:none`, donc une hauteur de 0. Résultat
    // observé : le calcul « au-dessus » se faisait à partir du mauvais point de départ,
    // et le panneau semblait s'ouvrir vers le BAS. `requestAnimationFrame` ne s'exécute
    // qu'après qu'un rendu a eu lieu, donc après que le style ait bien été appliqué —
    // même raison que `place()` de la lib, qui a besoin de la vraie hauteur rendue.
    requestAnimationFrame(() => this.positionDatePicker());
  }

  closeDatePicker(): void {
    this.showTmDatePicker.set(false);
    this.datePickerPositioned.set(false);
    // Voir closeAvDatePicker.
    if (this.tmPickerRef?.pendingRangeStart()) this.tmPickerRef.reset();
    this.tmPickerCleared.set(false);
  }

  private positionDatePicker(): void {
    this.positionPortal(
      this.calDatePickerPanelRef?.nativeElement,
      this.calDatePickerTriggerRef?.nativeElement,
      this.datePickerPositioned);
  }

  /** Partagé avec le calendrier AV (voir showAvDatePicker plus bas) — même carte, même
   * défilement, même besoin : un panneau déplacé sous <body>, ancré au-dessus de son
   * bouton, jamais coupé par la carte. Seule la mesure/le positionnement sont communs ;
   * chaque calendrier garde son propre signal `positioned`, ses propres refs et son
   * propre toggle/close (ils ne s'affichent jamais tous les deux à la fois de toute
   * façon, un seul billingMode étant actif à l'écran). */
  private positionPortal(
    panel: HTMLElement | undefined, trigger: HTMLElement | undefined,
    positioned: WritableSignal<boolean>,
  ): void {
    if (!panel || !trigger) return;
    if (panel.parentElement !== this.document.body) {
      this.renderer.appendChild(this.document.body, panel);
    }
    // `fixed` + hors écran AVANT de mesurer sa hauteur/largeur — même raison que place()
    // dans la lib ("pin size/position before reading offsetHeight"). Bug corrigé : au tout
    // premier clic, le panneau venait d'être rattaché à <body> et était encore en flux
    // normal (`position:static`, aucun style précédent à hériter) au moment de la mesure —
    // sa position dans le document tombait alors n'importe où (observé : dans la sidebar),
    // le temps d'un instant avant d'être replacé. Aux ouvertures suivantes, le style
    // `position:fixed` du clic précédent restait posé sur l'élément, ce qui masquait le
    // problème. En forçant `fixed` + hors écran dès le départ, à CHAQUE ouverture, il n'y a
    // plus jamais de flux normal à un instant T, donc plus jamais ce point de départ faux.
    this.renderer.setStyle(panel, 'position', 'fixed');
    this.renderer.setStyle(panel, 'top', '-9999px');
    this.renderer.setStyle(panel, 'left', '-9999px');
    this.renderer.setStyle(panel, 'z-index', '9999');

    const triggerRect = trigger.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const gap = 8;
    // Calé sur le bord droit du déclencheur (comme les boutons alignés à droite de la
    // carte), borné à 8px du bord de la fenêtre des deux côtés.
    let left = triggerRect.right - panelRect.width;
    left = Math.max(8, Math.min(left, window.innerWidth - panelRect.width - 8));
    // TOUJOURS au-dessus du déclencheur, jamais en dessous — contrairement à `daf-select`/
    // `daf-multi-date-picker` flottant, qui choisissent selon la place disponible.
    const top = Math.max(8, triggerRect.top - gap - panelRect.height);
    this.renderer.setStyle(panel, 'top', `${top}px`);
    this.renderer.setStyle(panel, 'left', `${left}px`);
    positioned.set(true);
  }

  // Un clic n'importe où sur la page ne referme plus les calendriers AV/Régie, et choisir
  // les deux dates ne les referme plus non plus tout seul (voir onAvDateRangeChange/
  // onTmDateRangeChange) — seuls le bouton "Confirmer" ou Échap (onEscapeForDatePicker)
  // les referment désormais.

  /** En mode plage, le "x" d'une date de daf-multi-date-picker (removeDate()) vide TOUTE la
   * sélection, et n'indique pas quelle date a été cliquée (il émet juste `null`). On
   * intercepte donc le clic en phase de capture, AVANT le bouton de la lib : on retrouve la
   * date retirée par la position de sa pastille (même ordre que la plage : début, fin), et
   * l'AUTRE date devient le début d'une nouvelle plage en attente — un seul clic suffit
   * ensuite pour choisir la nouvelle borne.
   *
   * Écouté sur `document` (et non sur chaque panneau une fois pour toutes) : les panneaux
   * vivent sous des `@if` (ex. `loadingTaux()` pour AV) et n'existent pas encore au premier
   * rendu — les refs sont donc relues à chaque clic. Dépend du gabarit interne de la lib
   * (pastilles `span.rounded-full > button`) : si elle change, le clic retombe simplement sur
   * son comportement d'origine (tout vider). */
  private readonly onChipRemoveCapture = (event: MouseEvent): void => {
    this.keepOtherDateOnChipRemove(event, this.avDatePickerPanelRef?.nativeElement, this.avPickerRef)
      || this.keepOtherDateOnChipRemove(event, this.calDatePickerPanelRef?.nativeElement, this.tmPickerRef);
  };

  private keepOtherDateOnChipRemove(
    event: MouseEvent, panel: HTMLElement | undefined, picker: MultiDatePickerComponent | undefined,
  ): boolean {
    const chipButtons = 'span.rounded-full > button';
    const btn = (event.target as HTMLElement | null)?.closest?.(chipButtons);
    const range = picker?.value();
    if (!panel || !picker || !btn || !panel.contains(btn) || !Array.isArray(range) || range.length !== 2) {
      return false;
    }
    const idx = Array.from(panel.querySelectorAll(chipButtons)).indexOf(btn);
    if (idx !== 0 && idx !== 1) return false;
    event.stopPropagation();
    picker.value.set(null); // → onAv/onTmDateRangeChange(null) : calendrier vidé, reste ouvert
    picker.pendingRangeStart.set(range[1 - idx]);
    return true;
  }

  @HostListener('document:keydown.escape')
  onEscapeForDatePicker(): void {
    if (this.showTmDatePicker()) this.closeDatePicker();
    if (this.showAvDatePicker()) this.closeAvDatePicker();
  }

  ngOnDestroy(): void {
    // Les panneaux ont pu être déplacés sous <body> : Angular ne les nettoiera pas tout
    // seul puisqu'ils ne se trouvent plus là où le template les a créés (même raison que
    // le `onCleanup` de `portalPanel()` dans la lib, pour son propre portail).
    this.document.removeEventListener('click', this.onChipRemoveCapture, true);
    this.calDatePickerPanelRef?.nativeElement.remove();
    this.avDatePickerPanelRef?.nativeElement.remove();
  }

  tmPreview     = signal<WipTmPreviewDto | null>(null);
  loadingTm     = signal(false);
  tmError       = signal<string | null>(null);
  validatingTm  = signal(false);
  showTmDetails = signal(false);
  /** Texte du popover (i) de la carte Régie Time & Materials — `daf-section-card`
   * (`[help]`) l'affiche via `daf-help-popover`, le même mécanisme que les tuiles d'aide
   * de l'onglet Vue générale, à la place de l'ancien `<div>` en position absolue déclenché
   * par un signal maison. Les deux phrases de l'ancien texte sont jointes par un espace :
   * `help` est un simple texte interpolé, sans balisage pour un saut de ligne. */
  readonly tmHelpText = computed(() => {
    this.translate.currentLang();
    return `${this.translate.instant('AFFAIRES.WIP.TM_EXPLAIN')} ${this.translate.instant('AFFAIRES.WIP.TM_EXPLAIN_2')}`;
  });
  /** Which collaborator's granular hours are currently drilled into, within the Détails
   * panel — null shows the by-collaborator summary table instead. */
  selectedCollaboratorUserId = signal<number | null>(null);
  tmHistory     = signal<LineDetailDto[]>([]);
  loadingTmHistory = signal(false);

  // ── LIVRABLE ────────────────────────────────────────────────────────────
  // Each document already carries its own cumulative % billed (pctFacture) — this map
  // holds what the user has TYPED for each one so far this session, defaulting to that
  // same current value (i.e. "no change") until edited. A document only produces a
  // submission entry if its entered value ends up higher than its stored one.
  livrables            = signal<AffaireLivrableDto[]>([]);
  loadingLivrables     = signal(false);
  enteredPct           = signal<Map<number, number>>(new Map());
  submittingLivrables  = signal(false);
  livrableError        = signal<string | null>(null);
  /** New for consistency with AV's avManualVerified/Régie's wipManualVerified — LIVRABLE had
   * no manual-verification step at all before; same meaning, same i18n key
   * (MANUAL_VERIFY_LABEL), never sent to the backend, purely local like the other two. */
  livrableManualVerified = signal(false);
  editingBatchId        = signal<number | null>(null);
  activeBatches         = signal<LivrableBatchDto[]>([]);
  loadingActiveBatches  = signal(false);
  livrableClientAmountInputs   = signal<Map<number, number | null>>(new Map());
  submittingLivrableClientBatch = signal<number | null>(null);
  livrableClientAmountError    = signal<string | null>(null);
  livrableCancelError          = signal<string | null>(null);

  readonly pendingLivrables = computed(() =>
    this.livrables().filter(l => l.statut === 'A_FACTURER' || l.statut === 'EN_COURS'));
  readonly livrableHistory  = computed(() => this.livrables().filter(l => l.statut === 'FACTURE'));

  private changedEntries(): { livrableId: number; pctSaisi: number }[] {
    const entered = this.enteredPct();
    return this.pendingLivrables()
      .map(l => ({ livrableId: l.id, pctSaisi: entered.get(l.id) ?? l.pctFacture, current: l.pctFacture }))
      .filter(e => e.pctSaisi > e.current)
      .map(({ livrableId, pctSaisi }) => ({ livrableId, pctSaisi }));
  }

  readonly hasLivrableChanges = computed(() => this.changedEntries().length > 0);

  readonly totalToInvoice = computed(() => {
    const entered = this.enteredPct();
    return this.pendingLivrables().reduce((sum, l) => {
      const pct = entered.get(l.id) ?? l.pctFacture;
      const delta = Math.max(0, pct - l.pctFacture);
      return sum + (delta / 100) * l.budgetAlloue;
    }, 0);
  });

  /** The batch (if any) a document currently belongs to — null if it has no submission in
   * flight. */
  private findLivrableBatch(livrableId: number): LivrableBatchDto | null {
    return this.activeBatches().find(b => b.entries.some(e => e.livrableId === livrableId)) ?? null;
  }

  /** Drives the per-row status badge. */
  livrableBatchStatus(livrableId: number): LivrableBatchStatut | null {
    return this.findLivrableBatch(livrableId)?.statut ?? null;
  }

  /** A document's row is locked while it belongs to a batch OTHER than the one currently
   * being edited — editing a batch must not also unlock every unrelated in-flight document's
   * input, which would let the user add an unrelated document to the edit and have the
   * backend reject the whole submission over it (RG-FAC-LIV-007, "already has a pending
   * submission"). A document with no batch at all, or one that belongs to the batch actually
   * being edited, stays editable. */
  isLivrableRowLocked(livrableId: number): boolean {
    const batch = this.findLivrableBatch(livrableId);
    return batch !== null && batch.batchId !== this.editingBatchId();
  }

  // ── TM — Review / manual verification / validate / client-response stepper ──────
  // A thin progress rail over the SAME preview content below (chrome: 'header-only' —
  // the library's rail-only mode, same pattern as the affaire wizard) rather than a
  // content-switching wizard: step 1 (review) is just the preview already on screen,
  // step 2 gates Valider behind an explicit manual-verification acknowledgment, step 3
  // is the existing Valider action, step 4 is the client's reply — reaching it means at
  // least one billing line for this affaire is sitting at EN_ATTENTE_CLIENT, waiting for
  // its "montant validé par le client" to be entered (see pendingClientLines below).
  // See the WIP client-approval functional spec, 2026-08-27.
  wipStep           = signal(1);
  wipManualVerified = signal(false);

  /** Derived, not tracked imperatively — the frontier is always exactly what the real
   * data says it is (a preview to review, a manual check ticked, a line still awaiting
   * the client), so it can never drift out of sync with what's actually on screen. */
  readonly wipMaxStepReached = computed(() => {
    if (this.pendingClientLines().length > 0) return 4;
    if (this.wipManualVerified()) return 3;
    const p = this.tmPreview();
    if (p && (p.hours.length > 0 || p.carriedForwardAmount > 0)) return 2;
    return 1;
  });

  readonly wipStepperSteps = computed<StepperStep[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { title: t('AFFAIRES.WIP.STEP_REVIEW') },
      { title: t('AFFAIRES.WIP.STEP_VERIFY') },
      { title: t('AFFAIRES.WIP.STEP_VALIDATE') },
      { title: t('AFFAIRES.WIP.STEP_CLIENT') },
    ].map((s, i) => ({
      ...s,
      completed: i + 1 < this.wipMaxStepReached(),
      disabled:  i + 1 > this.wipMaxStepReached(),
    }));
  });

  readonly wipStepperConfig = computed<StepperConfig>(() => {
    this.translate.currentLang();
    return {
      chrome: 'header-only',
      // En lecture seule, comme le rail Forfait : il suit l'état réel de la saisie.
      clickableSteps: false,
      stepperLabel: this.translate.instant('AFFAIRES.WIP.STEPPER_LABEL'),
    };
  });

  onWipStepClick(index: number): void {
    const target = index + 1;
    if (target !== this.wipStep() && target <= this.wipMaxStepReached()) {
      this.wipStep.set(target);
    }
  }

  onManualVerifiedChange(checked: boolean): void {
    this.wipManualVerified.set(checked);
    if (checked) this.wipStep.set(3);
  }

  private resetWipStepper(): void {
    this.wipStep.set(1);
    this.wipManualVerified.set(false);
  }

  // ── TM — client-approval workflow (lines sitting at EN_ATTENTE_CLIENT) ───────────
  readonly pendingClientLines = computed(() => this.tmHistory().filter(l => l.statut === 'EN_ATTENTE_CLIENT'));
  /** Montants saisis dans la colonne « Mt client » de l'historique régie, par ligne. */
  private readonly tmClientInputs = signal<Map<number, number | null>>(new Map());

  getClientAmountInput(lineId: number): number | null {
    return this.tmClientInputs().get(lineId) ?? null;
  }

  setClientAmountInput(lineId: number, value: number | null): void {
    this.tmClientInputs.update(m => new Map(m).set(lineId, value));
  }

  private clearClientAmountInput(lineId: number): void {
    this.tmClientInputs.update(m => { const next = new Map(m); next.delete(lineId); return next; });
  }

  // ── TM — choix des heures (2026-12-14) ─────────────────────────────────────────
  // Rien n'est pris automatiquement : app-wip-hours-picker émet les ids des entrées
  // timesheet cochées, le calcul (previewTm) et la validation n'utilisent que celles-ci.
  tmSelection    = signal<number[]>([]);
  /** Incrémenté après une validation : le sélecteur vide sa sélection et relit tout. */
  tmPickerReset  = signal(0);
  /** Incrémenté après une annulation / réponse client : disponibilités relues. */
  tmPickerReload = signal(0);
  private tmPreviewTimer: ReturnType<typeof setTimeout> | null = null;

  readonly tmCollaboratorsFn = (from: string, to: string) => this.svc.tmCollaborators(this.affaire.id, from, to);
  readonly tmEntriesFn = (userId: number, from: string, to: string) =>
    this.svc.tmEntries(this.affaire.id, userId, from, to);

  /** Menu (⋮) à côté de « Soumettre l'avancement » : Détails du calcul, Aide. */
  readonly regieMenu = computed<ActionMenuItem[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { id: 'details', icon: 'visibility', label: t('AFFAIRES.WIP.DETAILS'), disabled: !this.tmPreview()?.hours?.length },
      { id: 'help',    icon: 'help',       label: t('AFFAIRES.WIP.MENU_HELP') },
    ];
  });

  onRegieMenu(item: ActionMenuItem): void {
    if (item.id === 'details') this.toggleTmDetails();
    if (item.id === 'help') this.regieHelpOpen.update(v => !v);
  }

  /** Fenêtre « Choisir les heures » ouverte. */
  tmHoursOpen = signal(false);
  /** Totaux de la sélection appliquée — résumé du champ et tuile Heures. */
  tmTotals = signal<WipHoursTotals | null>(null);
  /** Vrai quand un changement de période a vidé une sélection : message sous le champ. */
  tmSelectionCleared = signal(false);

  readonly tmHoursFieldText = computed(() => {
    this.translate.currentLang();
    const t = this.tmTotals();
    if (!t?.ids.length) return '';
    return this.translate.instant('AFFAIRES.WIP.PICK.FIELD_VALUE', {
      collaborators: t.collaborators, documents: t.documents, hours: this.hoursLabel(t.hours),
    });
  });

  readonly tmHoursTileText = computed(() => this.hoursLabel(this.tmTotals()?.hours ?? 0));

  private hoursLabel(h: number): string {
    return h.toLocaleString(this.translate.currentLang() || 'fr', { maximumFractionDigits: 2 }) + ' h';
  }

  /** « Appliquer la sélection » (ou vidage reçu fenêtre fermée) : calcul relancé si les
   *  entrées ont changé. */
  onTmApplied(totals: WipHoursTotals): void {
    this.tmTotals.set(totals);
    if (totals.ids.length) this.tmSelectionCleared.set(false);
    const current = this.tmSelection();
    const same = current.length === totals.ids.length && current.every((id, i) => id === totals.ids[i]);
    if (!same) this.onTmSelection(totals.ids);
  }

  /** La sélection a changé : calcul relancé (la vérification manuelle est à refaire). */
  onTmSelection(ids: number[]): void {
    this.tmSelection.set(ids);
    if (this.tmPreviewTimer) clearTimeout(this.tmPreviewTimer);
    this.tmPreviewTimer = setTimeout(() => this.loadTmPreview(), 300);
  }

  private tmBody(dateFrom: string, dateTo: string): RegieSelectionBody {
    return { dateFrom, dateTo, recordIds: this.tmSelection() };
  }
  submittingClientLine = signal<number | null>(null);
  clientAmountError    = signal<string | null>(null);

  /** Statuses a WIP T&M billing line can still be cancelled from — mirrors the backend's
   * WipTmController guard (blocked once FACTURE or already ANNULE). */
  private readonly cancellableTmStatuses = new Set([
    'EN_ATTENTE_CLIENT', 'EN_ATTENTE_DF', 'A_VERIFIER', 'RETOURNE',
  ]);
  cancelLineError = signal<string | null>(null);

  /** Montant confirmé saisi dans la colonne « Mt client » — vide = le montant calculé est
   *  accepté (même repli qu'en AV). Pas de plafond ; seul un montant négatif est refusé. */
  confirmClientAmount(line: LineDetailDto): void {
    const lineId = line.id;
    const amount = this.getClientAmountInput(lineId) ?? line.montantHt;
    if (amount < 0 || this.submittingClientLine() !== null) return;
    this.submittingClientLine.set(lineId);
    this.clientAmountError.set(null);
    this.svc.enterClientAmount(this.affaire.id, lineId, amount).subscribe({
      next: () => {
        this.submittingClientLine.set(null);
        this.clearClientAmountInput(lineId);
        this.loadTmHistory();
        this.tmPickerReload.update(n => n + 1);
        this.dataChanged.emit();
      },
      error: err => {
        this.submittingClientLine.set(null);
        this.clientAmountError.set(err?.error?.detail ?? this.translate.instant('AFFAIRES.WIP.CLIENT_AMOUNT_ERROR'));
      },
    });
  }

  ngOnInit(): void {
    if (this.affaire.billingMode === 'FORFAIT') { this.loadTauxHistory(); this.loadAvLineHistory(); }
    if (this.affaire.billingMode === 'REGIE') { this.loadTmPreview(); this.loadTmHistory(); }
    if (this.affaire.billingMode === 'LIVRABLE') { this.loadLivrables(); this.loadActiveBatches(); this.loadInvoicedBatches(); }
    // Voir onChipRemoveCapture — capture (true) pour passer avant le bouton "x" de la lib.
    this.document.addEventListener('click', this.onChipRemoveCapture, true);
  }

  // ── AV actions ────────────────────────────────────────────────────────────

  loadTauxHistory(): void {
    this.loadingTaux.set(true);
    this.svc.getTauxHistory(this.affaire.id).subscribe({
      next:  h => { this.tauxHistory.set(h); this.loadingTaux.set(false); },
      error: () => this.loadingTaux.set(false),
    });
    this.loadDeletedTaux();
  }

  /** Taux supprimés (suppression logique V127) — demandés au serveur seulement s'ils sont affichés. */
  readonly showDeletedTaux    = signal(false);
  readonly deletedTauxHistory = signal<WipTauxDto[]>([]);

  private loadDeletedTaux(): void {
    if (!this.showDeletedTaux()) { this.deletedTauxHistory.set([]); return; }
    this.svc.getDeletedTauxHistory(this.affaire.id).subscribe({
      next:  list => this.deletedTauxHistory.set(list),
      error: () => this.deletedTauxHistory.set([]),
    });
  }

  /** Horodatage de suppression : « 09/12/2026 15:20 ». */
  private formatDateTime(d: string): string {
    return new Date(d).toLocaleString('fr-FR',
      { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  /** Every billing line for this affaire — same generic endpoint RÉGIE's own loadTmHistory()
   * reads, needed so avPendingClientLines() can find the line submitTauxAvancement()/
   * updateTaux() creates. Unlike loadTmHistory(), no stepper-reset call is needed here:
   * avStepIndex is a pure computed, it falls back on its own the moment avLineHistory()
   * no longer contains an EN_ATTENTE_CLIENT line. */
  loadAvLineHistory(): void {
    this.billingSvc.getBillingLinesDetailed(this.affaire.id).subscribe({
      next:  lines => { this.avLineHistory.set(lines); this.loadAvInvoices(lines); },
      error: () => {},
    });
  }

  /** N° des factures liées aux lignes (id → numéro), pour la colonne « Facture » de
   *  l'historique AV. Les lignes de facturation ne portent que `invoiceId` ; un brouillon
   *  n'a pas encore de numéro (null → libellé de repli « Brouillon #id »). Chargées une à
   *  une par id plutôt que par la liste filtrée sur l'affaire : une facture qui regroupe
   *  plusieurs affaires a un affaire_id vide et n'y figurerait pas. */
  avInvoiceNumbers = signal<Map<number, string | null>>(new Map());
  /** Statut + totaux HT des lignes de ces mêmes factures — colonne « Facturé » (voir
   *  wipInvoicedProgress) : un brouillon ne compte pas comme facturé. */
  avInvoiceInfo = signal<Map<number, LinkedInvoiceInfo>>(new Map());

  private loadAvInvoices(lines: LineDetailDto[]): void {
    const ids = [...new Set(lines.map(l => l.invoiceId).filter((id): id is number => id != null))];
    for (const id of ids) {
      this.invoiceSvc.getInvoice(id).subscribe({
        next:  inv => {
          this.avInvoiceNumbers.update(m => new Map(m).set(id, inv.invoiceNumber));
          this.avInvoiceInfo.update(m => new Map(m).set(id, {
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
   *  (« 80 % »), arrondie à 2 décimales, au format de la langue courante. */
  pct(part: number | null, total: number): string {
    const r = this.ratio(part, total);
    if (r == null) return '—';
    const v = Math.round(r * 10000) / 100;
    return v.toLocaleString(this.translate.currentLang() || 'fr', { maximumFractionDigits: 2 }) + ' %';
  }

  /** Ouvre la fiche d'une facture liée à une ligne de l'historique AV. */
  openInvoice(id: number): void {
    this.router.navigate(this.paths.invoice(id));
  }

  /** Factures touchant une période WIP : celle de la ligne d'origine puis celles des lignes
   *  qui ont repris son reliquat (même chaîne que wipInvoicedProgress), sans doublon. */
  private chainInvoiceIds(line: LineDetailDto, lines: LineDetailDto[]): number[] {
    const ids: number[] = [];
    let cur: LineDetailDto | undefined = line;
    for (let i = 0; cur && i < 50; i++) {
      if (cur.invoiceId != null && !ids.includes(cur.invoiceId)) ids.push(cur.invoiceId);
      const prevId: number = cur.id;
      cur = lines.find(l => l.carriedForwardFromLineId === prevId);
    }
    return ids;
  }

  // ── AV — client-approval workflow (mirrors RÉGIE's own pendingClientLines/
  // confirmClientAmount below, field-for-field, just scoped to AV's own line) ─────────
  avClientAmountInputs   = signal<Map<number, number | null>>(new Map());
  submittingAvClientLine = signal<number | null>(null);
  avClientAmountError    = signal<string | null>(null);

  getAvClientAmountInput(lineId: number): number | null {
    return this.avClientAmountInputs().get(lineId) ?? null;
  }

  setAvClientAmountInput(lineId: number, value: number | null): void {
    const map = new Map(this.avClientAmountInputs());
    map.set(lineId, value);
    this.avClientAmountInputs.set(map);
  }

  /** Erreur du champ « MT Client » : champ vide valide (= montant calculé, voir
   * confirmAvClientAmount), sinon entre 0 et le montant calculé — même borne que le
   * `disabled` de l'action validateClient. */
  isAvClientAmountValid(line: LineDetailDto): boolean {
    const input = this.getAvClientAmountInput(line.id);
    return input === null || (input >= 0 && input <= line.montantHt);
  }

  confirmAvClientAmount(line: LineDetailDto): void {
    // Empty input falls back to the calculated amount — clicking "validate" with nothing
    // typed means the client accepted the WIP-calculated figure as-is (see
    // docs/superpowers/specs/2026-09-22-av-inline-client-amount-design.md §4).
    const amount = this.getAvClientAmountInput(line.id) ?? line.montantHt;
    if (amount < 0 || amount > line.montantHt || this.submittingAvClientLine() !== null) return;
    this.submittingAvClientLine.set(line.id);
    this.avClientAmountError.set(null);
    this.svc.enterAvClientAmount(this.affaire.id, line.tauxAvancementId!, amount).subscribe({
      next: () => {
        this.submittingAvClientLine.set(null);
        this.setAvClientAmountInput(line.id, null);
        this.loadAvLineHistory();
        this.dataChanged.emit();
      },
      error: err => {
        this.submittingAvClientLine.set(null);
        this.avClientAmountError.set(err?.error?.detail ?? this.translate.instant('AFFAIRES.WIP.CLIENT_AMOUNT_ERROR'));
      },
    });
  }

  private preEditDateFrom = this.periodDateFrom;
  private preEditDateTo = this.periodDateTo;

  startEditTaux(t: WipTauxDto): void {
    // Le formulaire d'édition vit dans l'accordéon FORFAIT_ENTRY_TITLE — sans l'ouvrir ici,
    // un clic sur "Modifier" depuis le tableau d'historique (en dehors de l'accordéon)
    // préremplit le formulaire mais l'utilisateur ne le voit jamais s'il était fermé.
    this.forfaitDrawerOpen.set(true);
    this.preEditDateFrom = this.periodDateFrom;
    this.preEditDateTo = this.periodDateTo;
    this.editingTauxId.set(t.id);
    this.periodDateFrom = t.periodDateFrom;
    this.periodDateTo = t.periodDateTo;
    // Reopens in whichever mode reproduces the stored pair exactly: if taux % of the contract
    // gives back the stored amount it was a percentage entry; otherwise (an amount entry, or
    // a 100 % closing entry billed at the contract remainder) re-submitting the percentage
    // would shift the amount, so the stored amount is prefilled instead. The user can still
    // switch mode mid-edit.
    const fromPercent = Number(((t.tauxSaisi * (this.affaire.contractAmount ?? 0)) / 100).toFixed(3));
    const isAmountEntry = !!this.affaire.contractAmount && fromPercent !== t.montantIncremental;
    this.avInputMode.set(isAmountEntry ? 'MONTANT' : 'POURCENTAGE');
    this.newTauxValue.set(isAmountEntry ? null : t.tauxSaisi);
    this.newAmountValue.set(isAmountEntry ? t.montantIncremental : null);
    this.tauxComment = t.commentaire ?? '';
    this.tauxError.set(null);
    // Re-editing a value the user already reviewed once shouldn't force them to re-tick the
    // acknowledgment — but re-editing a REFUSED taux is effectively a fresh submission (a
    // new value going back to DAF), so it resets like any other fresh start.
    this.avManualVerified.set(false);
  }

  cancelEditTaux(): void {
    this.editingTauxId.set(null);
    this.avInputMode.set('POURCENTAGE');
    this.newTauxValue.set(null);
    this.newAmountValue.set(null);
    this.tauxComment = '';
    this.tauxError.set(null);
    this.avManualVerified.set(false);
    this.periodDateFrom = this.preEditDateFrom;
    this.periodDateTo = this.preEditDateTo;
  }

  /** Fetches the read-only email preview and opens the shared popup — the real submit
   * (doSubmitTaux below, byte-for-byte what this method used to do directly) only runs if
   * the user clicks "Envoyer" inside it. See docs/superpowers/specs (WIP email-preview
   * design) — same two-step pattern for validateTm()/submitLivrables() below. */
  submitTaux(): void {
    const taux = this.effectiveTauxPercent();
    if (taux === null || this.submittingTaux()) return;
    const editingId = this.editingTauxId();
    if (!this.canSubmitTaux()) return;
    this.submittingTaux.set(true);
    this.tauxError.set(null);
    const body: WipTauxSubmitBody = {
      periodDateFrom: this.periodDateFrom,
      periodDateTo: this.periodDateTo,
      tauxSaisi: taux,
      commentaire: this.tauxComment.trim() || null,
      // MONTANT mode: the typed amount is the source of truth, stored as-is server-side.
      montantSaisi: this.avInputMode() === 'MONTANT' ? this.newAmountValue() : null,
    };
    // En modification, la déclaration ne doit pas se compter elle-même (2026-12-18).
    this.svc.previewTauxEmail(this.affaire.id, body, editingId).subscribe({
      next: preview => {
        this.submittingTaux.set(false);
        this.emailPreviewModal().open(preview, (subject, emailBody, done) =>
          this.doSubmitTaux(editingId, { ...body, emailSubject: subject, emailBody }, done));
      },
      error: err => {
        this.submittingTaux.set(false);
        this.tauxError.set(err?.error?.detail ?? this.translate.instant('AFFAIRES.WIP.SUBMIT_ERROR'));
      },
    });
  }

  private doSubmitTaux(editingId: number | null, body: WipTauxSubmitBody, done: (errorMessage?: string) => void): void {
    const request$ = editingId !== null
      ? this.svc.updateTaux(editingId, body)
      : this.svc.submitTaux(this.affaire.id, body);
    request$.subscribe({
      next: () => {
        done();
        this.avInputMode.set('POURCENTAGE');
        this.newTauxValue.set(null);
        this.newAmountValue.set(null);
        this.tauxComment = '';
        this.avManualVerified.set(false);
        this.editingTauxId.set(null);
        this.loadTauxHistory();
        this.loadAvLineHistory();
        this.dataChanged.emit();
      },
      error: err => done(err?.error?.detail ?? this.translate.instant('AFFAIRES.WIP.SUBMIT_ERROR')),
    });
  }

  /** Suppression logique (V127), après confirmation dans une modale de la lib (plus de confirm()). */
  deleteTaux(taux: WipTauxDto): void {
    const t = (k: string) => this.translate.instant(k, {
      periode: this.formatWipPeriod(taux.periodDateFrom, taux.periodDateTo),
    });
    this.modals.open({
      title: t('AFFAIRES.WIP.AV_DELETE_TITLE'),
      icon:  'delete',
      size:  'sm',
      // Un taux validé se supprime aussi (règle du 2026-12-10) : sa facture est annulée.
      body:  t(taux.statut === 'VALIDE' ? 'AFFAIRES.WIP.AV_DELETE_CONFIRM_VALIDE' : 'AFFAIRES.WIP.AV_DELETE_CONFIRM'),
      buttons: [
        { label: t('AFFAIRES.WIP.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: t('AFFAIRES.WIP.DELETE'), variant: 'primary', icon: 'delete',
          action: r => {
            r.close();
            this.deleteTauxError.set(null);
            this.svc.deleteTaux(taux.id).subscribe({
              next: () => {
                if (this.editingTauxId() === taux.id) this.cancelEditTaux();
                this.toast.success(t('AFFAIRES.WIP.AV_DELETE_SUCCESS'));
                this.reloadAvAfterChange();
              },
              error: err => this.deleteTauxError.set(err?.error?.message ?? err?.error?.detail
                ?? this.translate.instant('AFFAIRES.WIP.DELETE_TAUX_ERROR')),
            });
          },
        },
      ],
    });
  }

  /** Restauration : un taux en attente retrouve une ligne « en attente client » (sans email). */
  restoreTaux(taux: WipTauxDto): void {
    const t = (k: string) => this.translate.instant(k, {
      periode: this.formatWipPeriod(taux.periodDateFrom, taux.periodDateTo),
    });
    this.modals.open({
      title: t('AFFAIRES.WIP.AV_RESTORE_TITLE'),
      icon:  'restore_from_trash',
      size:  'sm',
      body:  t('AFFAIRES.WIP.AV_RESTORE_BODY'),
      buttons: [
        { label: t('AFFAIRES.WIP.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: t('AFFAIRES.WIP.RESTORE'), variant: 'primary', icon: 'restore_from_trash',
          action: r => {
            r.close();
            this.svc.restoreTaux(taux.id).subscribe({
              next: () => { this.toast.success(t('AFFAIRES.WIP.AV_RESTORE_SUCCESS')); this.reloadAvAfterChange(); },
              error: err => this.toast.error(err?.error?.message ?? err?.error?.detail
                ?? this.translate.instant('AFFAIRES.WIP.AV_RESTORE_ERROR')),
            });
          },
        },
      ],
    });
  }

  private reloadAvAfterChange(): void {
    this.loadTauxHistory();
    this.loadAvLineHistory();
    this.dataChanged.emit();
  }

  // ── Historique des taux (AV) — daf-data-table, même bibliothèque que tmHistoryColumns/
  // tmHistoryRows/tmHistoryConfig plus bas, remplace l'ancien <table> fait main. ─────────
  readonly tauxHistoryColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    // Tri local (l'historique arrive entier, sans pagination), sur les valeurs brutes. Le
    // cumul reste celui de la ligne — calculé dans l'ordre des périodes, il ne change pas
    // quand on trie autrement.
    const src = (row: TableRow) => row['_source'] as WipTauxDto;
    return [
      { key: 'period',           label: t('AFFAIRES.WIP.COL_PERIOD'), sortable: true,
        sortAccessor: row => src(row).periodDateFrom },
      { key: 'taux',             label: t('AFFAIRES.WIP.COL_TAUX'), sortable: true,
        sortAccessor: row => src(row).tauxSaisi },
      { key: 'cumul',            label: t('AFFAIRES.WIP.COL_CUMUL'), sortable: true,
        sortAccessor: row => row['_cumul'] as number },
      { key: 'montant',          label: t('AFFAIRES.WIP.COL_INCREMENT'), sortable: true,
        sortAccessor: row => src(row).montantIncremental },
      { key: 'mtClient',         label: t('AFFAIRES.WIP.COL_MT_CLIENT'), type: 'custom', sortable: true, width: MT_CLIENT_COL_WIDTH,
        sortAccessor: row => (row['_line'] as LineDetailDto | null)?.montantHt ?? null },
      { key: 'factureProgress',  label: t('AFFAIRES.WIP.COL_FACTURE_PROGRESS'), type: 'custom', sortable: true,
        sortAccessor: row => this.ratio(row['_montantFacture'] as number | null, src(row).montantIncremental) },
      { key: 'statut',           label: t('AFFAIRES.WIP.COL_STATUS'), type: 'badge', sortable: true },
      { key: 'invoices',         label: t('AFFAIRES.WIP.COL_INVOICE'), type: 'custom', sortable: true,
        sortAccessor: row => (row['_invoices'] as { label: string }[])[0]?.label ?? null },
      // Colonne « Supprimée le » : seulement quand les taux supprimés sont affichés.
      ...(this.showDeletedTaux() ? [{
        key: 'deletedAt', label: t('AFFAIRES.WIP.COL_DELETED_AT'), sortable: true,
        sortAccessor: (row: TableRow) => src(row).deletedAt ?? null,
      } satisfies TableColumn] : []),
      // Actions de la ligne regroupées dans un menu (⋮), comme dans tous les WIP.
      { key: 'actions',          label: '', type: 'custom', width: WIP_MENU_COL_WIDTH },
    ];
  });

  /** Menu (⋮) d'une déclaration AV : Modifier, Supprimer, Restaurer, Valider le montant
   *  client — seules les actions possibles pour la ligne. */
  avRowMenu(row: TableRow): ActionMenuItem[] {
    const t = (k: string) => this.translate.instant(k);
    const taux = row['_source'] as WipTauxDto;
    const line = row['_line'] as LineDetailDto | null;
    const items: ActionMenuItem[] = [];
    if (this.isTauxEditable(taux)) {
      items.push({ id: 'edit', icon: 'edit', label: t('AFFAIRES.WIP.EDIT') });
    }
    // Tout statut est supprimable ; un taux validé demande FACT_DELETE_ENGAGED.
    if (!taux.deleted && (taux.statut !== 'VALIDE' || this.canDeleteEngaged())) {
      items.push({ id: 'delete', icon: 'delete', label: t('AFFAIRES.WIP.DELETE'), variant: 'danger' });
    }
    // Seulement sur un taux supprimé (filtre « Afficher les déclarations supprimées »).
    if (taux.deleted && this.canRestoreDeleted()) {
      items.push({ id: 'restore', icon: 'restore_from_trash', label: t('AFFAIRES.WIP.RESTORE') });
    }
    if (line?.statut === 'EN_ATTENTE_CLIENT') {
      // Champ vide = le montant calculé est accepté (voir confirmAvClientAmount) ; seul un
      // montant hors bornes ou un envoi en cours bloque.
      const input = this.getAvClientAmountInput(line.id);
      items.push({ id: 'validateClient', icon: 'check_circle', label: t('AFFAIRES.WIP.VALIDATE_CLIENT_AMOUNT'),
                   disabled: (input !== null && (input < 0 || input > line.montantHt))
                     || this.submittingAvClientLine() === line.id });
    }
    return items;
  }

  onAvRowMenu(row: TableRow, item: ActionMenuItem): void {
    const taux = row['_source'] as WipTauxDto;
    const line = row['_line'] as LineDetailDto | null;
    if (item.id === 'edit') this.requestEditTaux(taux);
    if (item.id === 'delete') this.deleteTaux(taux);
    if (item.id === 'restore') this.restoreTaux(taux);
    if (item.id === 'validateClient' && line) this.confirmAvClientAmount(line);
  }

  /** `cumul` is a pure display aid — the running sum of `tauxSaisi` down the table in its
   * existing period-ascending order (the backend already returns tauxHistory() sorted by
   * periodDateFrom), regardless of each row's own statut. This is deliberately simpler than
   * the backend's own sumValidatedTaux() (which only sums VALIDE rows for real business
   * validation) — here it's just "what do all the entries through this row add up to,"
   * matching the plain reading of the user's own example (September 10%, October 5%, running
   * total 15%) without needing to special-case pending/refused rows in the UI. */
  readonly tauxHistoryRows = computed<TableRow[]>(() => {
    let runningCumul = 0;
    const lines = this.avLineHistory();
    const invoiceNumbers = this.avInvoiceNumbers();
    const invoiceInfo = this.avInvoiceInfo();
    const draftLabel = this.translate.instant('AFFAIRES.WIP.INVOICE_DRAFT');
    // Les supprimés (liste vide tant que la case n'est pas cochée) s'intercalent par période,
    // mais n'entrent pas dans le cumul. Tri stable : l'ordre serveur est gardé.
    // Le cumul se calcule du plus ancien au plus récent ; l'affichage est ensuite inversé
    // (`.reverse()` en fin) : la dernière période en tête, comme les autres historiques.
    const all = [...this.tauxHistory(), ...this.deletedTauxHistory()]
      .sort((a, b) => a.periodDateFrom.localeCompare(b.periodDateFrom));
    return all.map(t => {
      // Rounded to 6 decimals at every step, not just for display: plain floating-point
      // addition drifts (e.g. 33.846 + 11.109 renders as 44.955000000000005) since binary
      // floats can't represent most decimal fractions exactly. taux values themselves are
      // never stored with more than 6 decimals (NUMERIC(9,6) since V86), so the running
      // total shouldn't show more either.
      if (!t.deleted) runningCumul = Number((runningCumul + t.tauxSaisi).toFixed(6));
      // Un taux supprimé n'a plus de ligne vivante (elle est ANNULE et déliée) : rien à afficher.
      const line = t.deleted ? null : lines.find(l => l.tauxAvancementId === t.id) ?? null;
      // factureProgress column — how much of montantIncremental has ACTUALLY been invoiced
      // so far, across every invoice touching this WIP period (the original MT Client amount
      // AND any later carry-forward pickups), not just the first one. `line` may be null in
      // the (not normally expected) case this row has no matching billing line at all —
      // mirrors `_line`'s own `?? null` defensiveness above: no crash, just a dash.
      // Depuis le 2026-11-23 : seules les factures soumises comptent (un brouillon créé par
      // la validation DF reste « Non facturé »), pour le montant saisi dans la facture.
      const { remainderPending, montantFacture, isComplete } =
        wipInvoicedProgress(t.montantIncremental, line, lines, invoiceInfo);
      return {
        id:      t.id,
        period:  this.formatWipPeriod(t.periodDateFrom, t.periodDateTo),
        taux:    `${t.tauxSaisi}%`,
        cumul:   t.deleted ? '—' : `${runningCumul}%`,
        _cumul:  t.deleted ? null : runningCumul,
        deletedAt: t.deletedAt ? this.formatDateTime(t.deletedAt) : '—',
        // Montant d'une période passée : taux moyen du mois de la période (celui de la ligne de
        // facturation si elle existe), comme le P&L — pas le taux du mois en cours.
        montant: this.currency.transform(t.montantIncremental, this.affaire.devise, periodFxAt(line ?? t)),
        // mtClient itself isn't set here — it's a type: 'custom' column (see the
        // dafCell="mtClient" template in the .html), rendered from `_line` directly,
        // since its content is either an input, formatted text, or a dash depending on
        // the linked line's own state (see
        // docs/superpowers/specs/2026-09-22-av-inline-client-amount-design.md §3).
        // Un taux supprimé affiche « Supprimée » à la place de son statut.
        statut:  t.deleted
          ? { label: this.translate.instant('AFFAIRES.WIP.DELETED_BADGE'),
              options: { variant: 'neutral', dot: true } } satisfies BadgeCell
          : { label: enumLabel(this.translate, 'WIP_TAUX_STATUT', t.statut),
              options: { variant: WIP_TAUX_STATUT_BADGE[t.statut] ?? 'neutral', dot: true } } satisfies BadgeCell,
        _source: t,
        _line:   line,
        // factureProgress itself isn't set here either — same reason as mtClient (type:
        // 'custom', see the dafCell="factureProgress" template) — these three are the raw
        // values it renders from.
        _remainderPending: remainderPending,
        _montantFacture:   montantFacture,
        _isComplete:       isComplete,
        // Colonne « Facture » (dafCell="invoices") : un lien par facture de la chaîne.
        _invoices: (line ? this.chainInvoiceIds(line, lines) : []).map(id => ({
          id, label: invoiceNumbers.get(id) ?? `${draftLabel} #${id}`,
        })),
      } satisfies TableRow;
    }).reverse();
  });

  /** Recherche + Filtres de la barre ajoutée au-dessus de l'historique des taux (AV). */
  readonly tauxHistorySearch  = signal('');
  readonly tauxHistoryFilters = signal<WipFilterValues>({});

  readonly tauxHistoryFilterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [{
      name:    'statut',
      label:   t('AFFAIRES.WIP.COL_STATUS'),
      type:    'multiselect',
      options: [...new Set(this.tauxHistory().map(x => x.statut))].sort()
        .map(value => ({ value, label: enumLabel(this.translate, 'WIP_TAUX_STATUT', value) })),
    }, {
      name:  'period',
      label: t('AFFAIRES.WIP.COL_PERIOD'),
      type:  'daterange',
    }, ...this.amountRangeFields(), {
      name:    'invoicing',
      label:   t('AFFAIRES.WIP.FILTER_INVOICING'),
      type:    'multiselect',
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

  readonly tauxHistoryFilterConfig = computed<SearchToolbarFilterConfig>(() => ({
    initialValues: {
      ...this.filterSeed(this.tauxHistoryFilters(), ['statut', 'invoicing', 'clientAmount']),
      // Case à cocher : un booléen, hors de tauxHistoryFilters (qui ne garde que du texte).
      showDeleted: this.showDeletedTaux(),
    } as FilterResult,
  }));

  onTauxHistoryFilterApply(result: FilterResult): void {
    const { showDeleted, ...rest } = result;
    this.tauxHistoryFilters.set(this.normalizeFilters(rest as FilterResult, ['period']));
    if ((showDeleted === true) !== this.showDeletedTaux()) {
      this.showDeletedTaux.set(showDeleted === true);
      this.loadDeletedTaux();
    }
  }

  /** Avancement de la facturation d'une ligne de taux — mêmes valeurs que la colonne
   *  « Facturé » (`_isComplete` / `_montantFacture`, voir tauxHistoryRows). */
  private tauxInvoicing(row: TableRow): 'NONE' | 'PARTIAL' | 'FULL' {
    if (row['_isComplete']) return 'FULL';
    const done = row['_montantFacture'] as number | null;
    return done != null && done >= 0.01 ? 'PARTIAL' : 'NONE';
  }

  readonly filteredTauxHistoryRows = computed(() => {
    const f       = this.tauxHistoryFilters();
    const statut  = this.filterList(f, 'statut');
    const range   = this.dayRange(f['period']);
    const min     = this.parseAmount(this.filterText(f, 'amountMin'));
    const max     = this.parseAmount(this.filterText(f, 'amountMax'));
    const billed  = this.filterList(f, 'invoicing');
    const client  = this.filterText(f, 'clientAmount');
    // Filtré sur les lignes déjà construites : le cumul reste celui de l'historique complet.
    const rows = this.tauxHistoryRows().filter(row => {
      const t    = row['_source'] as WipTauxDto;
      const line = row['_line'] as (LineDetailDto & { clientApprovedAmount?: number | null }) | null;
      if (statut.length && !statut.includes(t.statut)) return false;
      // Chevauchement : la période du taux croise la plage choisie.
      if (range && !(t.periodDateFrom.slice(0, 10) <= range[1] && t.periodDateTo.slice(0, 10) >= range[0])) return false;
      if (min != null && t.montantIncremental < min) return false;
      if (max != null && t.montantIncremental > max) return false;
      if (billed.length && !billed.includes(this.tauxInvoicing(row))) return false;
      if (client === 'PENDING' && line?.statut !== 'EN_ATTENTE_CLIENT') return false;
      if (client === 'ENTERED' && line?.clientApprovedAmount == null) return false;
      return true;
    });
    return searchTableRows(rows, this.tauxHistoryColumns(), this.tauxHistorySearch());
  });

  /** Tri d'en-tête courant de l'historique des taux — la lib trie elle-même l'affichage,
   *  on le suit seulement pour exporter dans l'ordre de l'écran. */
  readonly tauxHistorySort = signal<TableSort | null>(null);
  onTauxHistorySort(event: Parameters<typeof toTableSort>[0]): void {
    this.tauxHistorySort.set(toTableSort(event));
  }

  onTauxHistoryAction(id: string): void {
    if (id !== 'export' || this.exporting()) return;
    const rows = sortTableRows(this.filteredTauxHistoryRows(), this.tauxHistoryColumns(), this.tauxHistorySort());
    const ref = this.affaire.reference ?? String(this.affaire.id);
    this.runExport('av', this.exportSvc.avHistory(this.affaire.id, rows.map(r => r['id'] as number)),
      `Historique_Taux_${ref}.xlsx`);
  }

  readonly tauxHistoryConfig = computed<TableConfig>(() => ({
    showHeader: false,
    hoverable:  false,
    emptyMessage: this.translate.instant('AFFAIRES.WIP.NO_HISTORY'),
    ...tableTools(this.translate),
    // Actions de ligne : menu ⋮ de la colonne « actions » (avRowMenu), plus de boutons ici.
  }));

  /** Un taux supprimé ne se modifie pas : on le restaure d'abord. */
  private isTauxEditable(t: WipTauxDto): boolean {
    return !t.deleted && (t.statut === 'EN_ATTENTE' || t.statut === 'REFUSE'
      || (t.statut === 'VALIDE' && this.canEditEngaged()));
  }

  /** Modifier un élément validé ou facturé (2026-12-11). */
  canEditEngaged(): boolean {
    return this.userStore.hasPermission('FACT_EDIT_ENGAGED');
  }

  /** Un taux validé se modifie aussi : confirmation d'abord (facture annulée, retour en attente). */
  requestEditTaux(t: WipTauxDto): void {
    if (t.statut !== 'VALIDE') { this.startEditTaux(t); return; }
    const tr = (k: string) => this.translate.instant(k);
    this.modals.open({
      title: tr('AFFAIRES.WIP.EDIT_VALIDE_TITLE'),
      icon:  'edit',
      size:  'sm',
      body:  tr('AFFAIRES.WIP.EDIT_VALIDE_BODY'),
      buttons: [
        { label: tr('AFFAIRES.DETAIL.MODAL.CANCEL'), variant: 'secondary', action: r => r.close() },
        { label: tr('AFFAIRES.WIP.EDIT'), variant: 'primary', icon: 'edit',
          action: r => { r.close(); this.startEditTaux(t); } },
      ],
    });
  }

  // ── TM actions ────────────────────────────────────────────────────────────

  toggleTmDetails(): void {
    this.showTmDetails.set(!this.showTmDetails());
    this.selectedCollaboratorUserId.set(null);
  }

  /** Classeur généré par le backend (WipExportController) : « Résumé » une ligne par
   * collaborateur, « Détails » chaque saisie d'heures, « Heures par semaine » une colonne par
   * semaine ISO — recalculés côté serveur sur la même période que le preview affiché (le
   * changement de dates recharge le preview, donc tmDateFrom/To sont bien les siennes). */
  /** `ids` : entrées cochées dans la fenêtre « Choisir les heures » (sélection en cours).
   *  `userIds` : collaborateurs affichés par le tableau « Détails » après sa recherche et ses
   *  filtres (ou le collaborateur ouvert) ; absent / null = toute la sélection. */
  exportWipExcel(ids: number[] = this.tmSelection(), userIds?: number[] | null): void {
    if (!ids.length || this.exporting()) return;
    const affaireRef = this.affaire.reference ?? String(this.affaire.id);
    const dateFrom = this.tmDateFrom(), dateTo = this.tmDateTo();
    this.runExport('tm',
      this.svc.exportTm(this.affaire.id, { dateFrom, dateTo, recordIds: ids }, this.exportLang(), userIds),
      `WIP_${affaireRef}_${dateFrom}_${dateTo}.xlsx`);
  }

  loadTmPreview(): void {
    if (this.tmDateFrom() > this.tmDateTo()) {
      this.tmError.set(this.translate.instant('AFFAIRES.WIP.DATE_RANGE_INVALID'));
      return;
    }
    this.loadingTm.set(true);
    this.tmError.set(null);
    this.selectedCollaboratorUserId.set(null);
    this.resetWipStepper();
    this.svc.previewTm(this.affaire.id, this.tmBody(this.tmDateFrom(), this.tmDateTo())).subscribe({
      next: p => {
        this.tmPreview.set(p);
        this.loadingTm.set(false);
        // Step 1 (review) is satisfied the moment there's something to review — unlocks
        // step 2's manual-verification checkbox. Only advances the focused step, never
        // regresses it — if step 4 is already showing a pending client response, a fresh
        // preview for a new period must not steal focus away from it.
        if ((p.hours.length > 0 || p.carriedForwardAmount > 0) && this.wipStep() < 2) {
          this.wipStep.set(2);
        }
      },
      error: err => {
        this.tmPreview.set(null);
        this.loadingTm.set(false);
        this.tmError.set(err?.error?.detail ?? this.translate.instant('AFFAIRES.WIP.LOAD_ERROR'));
      },
    });
  }

  /** See submitTaux()'s comment above for the two-step preview-then-confirm pattern. */
  validateTm(): void {
    if (this.validatingTm() || this.tmDateFrom() > this.tmDateTo() || !this.wipManualVerified()) return;
    this.validatingTm.set(true);
    this.tmError.set(null);
    const dateFrom = this.tmDateFrom(), dateTo = this.tmDateTo();
    this.svc.previewValidateTmEmail(this.affaire.id, this.tmBody(dateFrom, dateTo)).subscribe({
      next: preview => {
        this.validatingTm.set(false);
        this.emailPreviewModal().open(preview, (subject, emailBody, done) =>
          this.doValidateTm(dateFrom, dateTo, subject, emailBody, done));
      },
      error: err => {
        this.validatingTm.set(false);
        this.tmError.set(err?.error?.detail ?? this.translate.instant('AFFAIRES.WIP.VALIDATE_ERROR'));
      },
    });
  }

  private doValidateTm(dateFrom: string, dateTo: string,
                        emailSubject: string, emailBody: string,
                        done: (errorMessage?: string) => void): void {
    this.svc.validateTm(this.affaire.id, { ...this.tmBody(dateFrom, dateTo), emailSubject, emailBody }).subscribe({
      next: () => {
        done();
        this.showTmDetails.set(false);
        // Les entrées validées sont maintenant verrouillées : sélection vidée, tout relu.
        this.tmSelection.set([]);
        this.tmPickerReset.update(n => n + 1);
        this.loadTmPreview();
        this.loadTmHistory();
        // The line just moved to EN_ATTENTE_CLIENT — focus the rail on step 4 even before
        // loadTmHistory()'s response confirms it (loadTmPreview()'s own reset runs first,
        // synchronously, so this has to come after it to win).
        this.wipStep.set(4);
        this.dataChanged.emit();
      },
      error: err => done(err?.error?.detail ?? this.translate.instant('AFFAIRES.WIP.VALIDATE_ERROR')),
    });
  }

  /** Every WIP period already validated for this affaire — the TM branch had no history
   * view at all before, unlike AV's tauxHistory table below its own form. */
  loadTmHistory(): void {
    this.loadingTmHistory.set(true);
    this.billingSvc.getBillingLinesDetailed(this.affaire.id).subscribe({
      next: lines => {
        // Plus récente période en tête (historique), comme les autres tableaux de la fiche.
        this.tmHistory.set(newestFirst(lines,
          l => l.periodDateFrom ?? `${l.periodYear}-${String(l.periodMonth).padStart(2, '0')}`, l => l.id));
        this.loadingTmHistory.set(false);
        // The client's reply just got recorded for the last pending line and none remain —
        // step 4 is done, so the rail moves on to a fresh cycle. Guarded on wipStep() === 4
        // so this never fires from ngOnInit's own initial load.
        if (this.wipStep() === 4 && this.pendingClientLines().length === 0) this.resetWipStepper();
      },
      error: () => this.loadingTmHistory.set(false),
    });
  }

  /** Une ligne facturée s'annule aussi (règle du 2026-12-10) : sa facture est annulée. */
  isTmLineCancellable(statut: string): boolean {
    return this.cancellableTmStatuses.has(statut) || (statut === 'FACTURE' && this.canDeleteEngaged());
  }

  /** Supprimer / annuler un élément validé ou facturé (2026-12-10). */
  canDeleteEngaged(): boolean {
    return this.userStore.hasPermission('FACT_DELETE_ENGAGED');
  }

  canRestoreDeleted(): boolean {
    return this.userStore.hasPermission('FACT_RESTORE_DELETED');
  }

  /** Cancelling releases the line's locked wip_tm_hours, so both the history table and the
   * current period's preview (which those hours may now fall back into) need a fresh reload. */
  cancelLine(billingLineId: number, statut?: string): void {
    const t = (k: string) => this.translate.instant(k);
    this.modals.open({
      title: t('AFFAIRES.WIP.CANCEL_LINE_TITLE'),
      icon:  'cancel',
      size:  'sm',
      body:  t(statut === 'FACTURE' ? 'AFFAIRES.WIP.CANCEL_LINE_CONFIRM_FACTURE' : 'AFFAIRES.WIP.CANCEL_LINE_CONFIRM'),
      buttons: [
        { label: t('AFFAIRES.WIP.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: t('AFFAIRES.WIP.CANCEL_LINE_ACTION'), variant: 'primary', icon: 'cancel',
          action: r => {
            r.close();
            this.cancelLineError.set(null);
            this.svc.cancelLine(this.affaire.id, billingLineId).subscribe({
              next: () => {
                this.clearClientAmountInput(billingLineId);
                this.toast.success(t('AFFAIRES.WIP.CANCEL_LINE_SUCCESS'));
                this.loadTmHistory();
                this.loadTmPreview();
                this.tmPickerReload.update(n => n + 1); // les heures de la ligne redeviennent disponibles
                this.dataChanged.emit();
              },
              error: err => this.cancelLineError.set(err?.error?.message ?? err?.error?.detail
                ?? t('AFFAIRES.WIP.CANCEL_LINE_ERROR')),
            });
          },
        },
      ],
    });
  }

  // ── Historique WIP — daf-data-table, remplace l'ancien <table> fait main ───────────
  readonly tmHistoryColumns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    // Tri local, sur les valeurs brutes : l'historique arrive entier, sans pagination.
    const src = (row: TableRow) => row['_source'] as LineDetailDto;
    return [
      { key: 'period',  label: t('AFFAIRES.WIP.COL_PERIOD'), sortable: true,
        sortAccessor: row => src(row).periodDateFrom
          ?? `${src(row).periodYear}-${String(src(row).periodMonth).padStart(2, '0')}` },
      { key: 'montant', label: t('AFFAIRES.WIP.COL_AMOUNT'), sortable: true,
        sortAccessor: row => src(row).montantHt },
      // Montant confirmé par le client : saisi dans la cellule tant que la ligne l'attend.
      { key: 'mtClient', label: t('AFFAIRES.WIP.COL_MT_CLIENT'), type: 'custom', sortable: true, width: MT_CLIENT_COL_WIDTH,
        sortAccessor: row => (src(row) as LineDetailDto & { clientApprovedAmount?: number | null }).clientApprovedAmount ?? null },
      { key: 'statut',  label: t('AFFAIRES.WIP.COL_STATUS'), type: 'badge', sortable: true },
      { key: 'actions', label: '', type: 'custom', width: WIP_MENU_COL_WIDTH },
    ];
  });

  /** Popup « Afficher tout » : lecture seule — montant client en texte, pas de menu. */
  readonly tmHistoryPopupColumns = computed<TableColumn[]>(() => this.tmHistoryColumns()
    .filter(c => c.key !== 'actions')
    .map(c => c.key === 'mtClient' ? { ...c, type: undefined } : c));

  private toHistoryRow(l: LineDetailDto): TableRow {
    const approved = (l as LineDetailDto & { clientApprovedAmount?: number | null }).clientApprovedAmount;
    return {
      id:      l.id,
      period:  (l.periodDateFrom && l.periodDateTo) ? this.formatWipPeriod(l.periodDateFrom, l.periodDateTo) : `${l.periodMonth}/${l.periodYear}`,
      montant: this.currency.transform(l.montantHt, l.devise || this.affaire.devise, periodFxAt(l)),
      mtClient: approved != null ? this.currency.transform(approved, l.devise || this.affaire.devise, periodFxAt(l)) : '—',
      statut:  { label: enumLabel(this.translate, 'BILLING_LINE_STATUT', l.statut),
                 options: { variant: BILLING_LINE_STATUT_BADGE[l.statut] ?? 'neutral', dot: true } } satisfies BadgeCell,
      _source: l,
    };
  }

  readonly tmHistoryRows = computed<TableRow[]>(() => this.tmHistory().map(l => this.toHistoryRow(l)));

  /** Recherche de la barre ajoutée au-dessus de l'historique WIP de la carte Régie (pas la
   * popup « Afficher tout », qui a sa propre recherche `historySearch`). */
  readonly tmHistoryCardSearch  = signal('');
  /** Filtres de la carte — mêmes champs que la popup (`historyFilterFields`), état à part :
   *  filtrer la carte ne change pas ce qu'affiche « Afficher tout », et inversement. */
  readonly tmHistoryCardFilters = signal<WipFilterValues>({});

  readonly tmHistoryCardFilterConfig = computed<SearchToolbarFilterConfig>(() => ({
    initialValues: this.filterSeed(this.tmHistoryCardFilters(), ['statut']),
  }));

  onTmHistoryCardFilterApply(result: FilterResult): void {
    this.tmHistoryCardFilters.set(this.normalizeFilters(result, ['period']));
  }

  readonly filteredTmHistoryRows = computed(() => {
    const f = this.tmHistoryCardFilters();
    const lines = this.filterTmLines(this.tmHistory(), this.filterList(f, 'statut'), this.dayRange(f['period']),
      this.parseAmount(this.filterText(f, 'amountMin')), this.parseAmount(this.filterText(f, 'amountMax')));
    return searchTableRows(lines.map(l => this.toHistoryRow(l)), this.tmHistoryColumns(), this.tmHistoryCardSearch());
  });

  readonly tmHistoryConfig = computed<TableConfig>(() => ({
    showHeader: false,
    hoverable:  false,
    emptyMessage: this.translate.instant('AFFAIRES.WIP.NO_HISTORY'),
    ...tableTools(this.translate),
    // Actions de ligne : menu ⋮ de la colonne « actions » (tmRowMenu).
  }));

  /** Menu (⋮) d'une ligne WIP régie : Valider le montant client (si elle l'attend), Annuler. */
  tmRowMenu(row: TableRow): ActionMenuItem[] {
    const t = (k: string) => this.translate.instant(k);
    const line = row['_source'] as LineDetailDto;
    const items: ActionMenuItem[] = [];
    if (line.statut === 'EN_ATTENTE_CLIENT') {
      // Champ vide = le montant calculé est accepté ; pas de plafond, seul un négatif bloque.
      const input = this.getClientAmountInput(line.id);
      items.push({ id: 'validateClient', icon: 'check_circle', label: t('AFFAIRES.WIP.VALIDATE_CLIENT_AMOUNT'),
                   disabled: (input !== null && input < 0) || this.submittingClientLine() !== null });
    }
    if (this.isTmLineCancellable(line.statut)) {
      items.push({ id: 'cancel', icon: 'cancel', label: t('AFFAIRES.WIP.CANCEL'), variant: 'danger' });
    }
    return items;
  }

  onTmRowMenu(row: TableRow, item: ActionMenuItem): void {
    const line = row['_source'] as LineDetailDto;
    if (item.id === 'validateClient') this.confirmClientAmount(line);
    if (item.id === 'cancel') this.cancelLine(line.id, line.statut);
  }

  // ── Popup "Afficher tout" — recherche + filtre Statut sur l'historique complet ──────
  readonly historyFilterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [{
      name:    'statut',
      label:   t('AFFAIRES.WIP.COL_STATUS'),
      type:    'multiselect',
      options: [...new Set(this.tmHistory().map(l => l.statut))].sort()
        .map(value => ({ value, label: enumLabel(this.translate, 'BILLING_LINE_STATUT', value) })),
    }, {
      name:  'period',
      label: t('AFFAIRES.WIP.COL_PERIOD'),
      type:  'daterange',
    }, {
      name:        'amountMin',
      label:       t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_MIN'),
      type:        'text',
      placeholder: t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_PH'),
    }, {
      name:        'amountMax',
      label:       t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_MAX'),
      type:        'text',
      placeholder: t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_PH'),
    }];
  });

  /** Seedé à chaque réouverture de la popup (`@if showHistoryPage`) — forme interne du
   * panneau : select → string[], daterange → Date[] | null. Libellés : défauts de la lib. */
  readonly historyFilterConfig = computed<SearchToolbarFilterConfig>(() => ({
    initialValues: {
      statut:    this.historyStatut(),
      period:    this.historyPeriodRange(),
      amountMin: this.historyAmountMin(),
      amountMax: this.historyAmountMax(),
    },
  }));

  /** Période de la ligne (plage réelle, sinon le mois calendaire) en jours 'yyyy-MM-dd'. */
  private lineDayBounds(l: LineDetailDto): [string, string] {
    if (l.periodDateFrom && l.periodDateTo) return [l.periodDateFrom.slice(0, 10), l.periodDateTo.slice(0, 10)];
    const first = new Date(l.periodYear, l.periodMonth - 1, 1);
    const last  = new Date(l.periodYear, l.periodMonth, 0);
    return [this.toIso(first), this.toIso(last)];
  }

  /** Statut, période (chevauchement) et bornes de montant — partagé par la carte Régie et sa
   *  popup « Afficher tout ». `range` en jours 'yyyy-MM-dd'. */
  private filterTmLines(lines: LineDetailDto[], statut: string[], range: [string, string] | null,
                        min: number | null, max: number | null): LineDetailDto[] {
    return lines
      .filter(l => !statut.length || statut.includes(l.statut))
      .filter(l => {
        if (!range) return true;
        const [start, end] = this.lineDayBounds(l);
        return start <= range[1] && end >= range[0];
      })
      .filter(l => (min == null || l.montantHt >= min) && (max == null || l.montantHt <= max));
  }

  /** Discipline, WBS, statut et bornes de budget — partagé par les deux tableaux Livrable de
   *  l'onglet et la popup « Afficher tout ». */
  private filterLivrables(items: AffaireLivrableDto[], f: {
    statut?: string[]; discipline: string[]; wbs: string[]; budgetMin: number | null; budgetMax: number | null;
  }): AffaireLivrableDto[] {
    return items
      .filter(l => !f.statut?.length || f.statut.includes(l.statut))
      .filter(l => !f.discipline.length || (!!l.disciplineLabel && f.discipline.includes(l.disciplineLabel)))
      .filter(l => !f.wbs.length || (!!l.wbsTitre && f.wbs.includes(l.wbsTitre)))
      .filter(l => f.budgetMin == null || (l.budgetAlloue ?? 0) >= f.budgetMin)
      .filter(l => f.budgetMax == null || (l.budgetAlloue ?? 0) <= f.budgetMax);
  }

  /** Champs « Montant HT min / max » communs aux panneaux Filtres de l'onglet. */
  private amountRangeFields(): FilterField[] {
    const t = (k: string) => this.translate.instant(k);
    return [{
      name: 'amountMin', label: t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_MIN'), type: 'text',
      placeholder: t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_PH'),
    }, {
      name: 'amountMax', label: t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_MAX'), type: 'text',
      placeholder: t('AFFAIRES.WIP.HISTORY_FILTER_AMOUNT_PH'),
    }];
  }

  /** Valeurs distinctes non vides, triées, en options de select (libellé = valeur). */
  private distinctOptions(values: (string | null | undefined)[]): { value: string; label: string }[] {
    return [...new Set(values.filter((v): v is string => !!v))].sort().map(value => ({ value, label: value }));
  }

  /** Résultat du panneau Filtres → valeurs à plat (voir `WipFilterValues`). */
  private normalizeFilters(result: FilterResult, dateKeys: string[] = []): WipFilterValues {
    const out: WipFilterValues = {};
    for (const key of Object.keys(result)) {
      const v = result[key];
      out[key] = dateKeys.includes(key)
        ? (Array.isArray(v) && v.length ? v as Date[] : null)
        // multiselect → string[] gardé entier ; select / texte → chaîne.
        : Array.isArray(v) ? many(v) : (typeof v === 'string' ? v : '');
    }
    return out;
  }

  /** Valeurs à plat → `initialValues` du panneau (un select y attend `string[]`). */
  private filterSeed(values: WipFilterValues, selectKeys: string[]): FilterResult {
    const seed: Record<string, string | string[] | Date[] | null> = {};
    for (const [key, v] of Object.entries(values)) {
      seed[key] = selectKeys.includes(key) ? many(v) : v;
    }
    return seed as FilterResult;
  }

  private filterText(values: WipFilterValues, key: string): string {
    const v = values[key];
    if (Array.isArray(v)) return typeof v[0] === 'string' ? v[0] : '';
    return typeof v === 'string' ? v : '';
  }

  /** Valeurs d'un champ multiselect (`[]` = tous). */
  private filterList(values: WipFilterValues, key: string): string[] {
    return many(values[key]);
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

  readonly filteredHistoryLines = computed<LineDetailDto[]>(() => {
    const q      = this.historySearch().trim().toLowerCase();
    const statut = this.historyStatut();
    const range  = this.historyPeriodRange();
    // 1 date = un seul jour ; comparaison en jours locaux (toIso), jamais toISOString().
    const from   = range?.length ? this.toIso(range[0]) : null;
    const to     = range?.length ? this.toIso(range[1] ?? range[0]) : null;
    const min    = this.parseAmount(this.historyAmountMin());
    const max    = this.parseAmount(this.historyAmountMax());
    return this.filterTmLines(this.tmHistory(), statut, from && to ? [from, to] : null, min, max)
      .filter(l => !q || `${l.periodDateFrom ?? ''} ${l.periodDateTo ?? ''} ${l.periodMonth}/${l.periodYear}`
        .toLowerCase().includes(q));
  });

  readonly filteredHistoryRows = computed<TableRow[]>(() =>
    this.filteredHistoryLines().map(l => this.toHistoryRow(l)));

  /** TEST : pagination daf-pagination — voir historyPage/historyPageSize plus haut. */
  readonly historyTotalPages = computed(() =>
    Math.max(1, Math.ceil(this.filteredHistoryRows().length / this.historyPageSize())));

  readonly paginatedHistoryRows = computed<TableRow[]>(() => {
    const size = this.historyPageSize();
    const page = Math.min(this.historyPage(), this.historyTotalPages() - 1);
    return sortTableRows(this.filteredHistoryRows(), this.tmHistoryColumns(), this.historyPopupSort())
      .slice(page * size, page * size + size);
  });

  /** Lignes de la carte « Historique WIP » après sa recherche et ses filtres : ce que la carte
   *  exporte (elle exportait tout l'historique, filtres ignorés). */
  readonly tmHistoryCardLines = computed<LineDetailDto[]>(() => {
    const ids = new Set(this.filteredTmHistoryRows().map(r => r['id']));
    return this.tmHistory().filter(l => ids.has(l.id));
  });

  /** Fichier généré par le backend (WipExportController) — appelé depuis la carte
   * (tmHistoryCardLines) et depuis la popup (filteredHistoryLines) : on envoie les ids des
   * lignes affichées, le serveur les relit en base. */
  exportHistoryExcel(lines: LineDetailDto[]): void {
    if (!lines.length || this.exporting()) return;
    const affaireRef = this.affaire.reference ?? String(this.affaire.id);
    this.runExport('history',
      this.svc.exportTmHistory(this.affaire.id, lines.map(l => l.id), this.exportLang()),
      `Historique_WIP_${affaireRef}.xlsx`);
  }

  onHistoryFilterApply(result: FilterResult): void {
    const period = result['period'];
    const text   = (key: string) => typeof result[key] === 'string' ? result[key] as string : '';
    this.historyStatut.set(many(result['statut']));
    this.historyPeriodRange.set(Array.isArray(period) && period.length ? period as Date[] : null);
    this.historyAmountMin.set(text('amountMin'));
    this.historyAmountMax.set(text('amountMax'));
    this.historyPage.set(0);
  }

  /** Local calendar date -> 'yyyy-MM-dd', deliberately not toISOString() (UTC-based, which
   * can shift the date by a day depending on the viewer's timezone offset). */
  private toIso(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  /** Même repli que TreasuryDashboardComponent.locale() : langue de l'app -> locale ICU
   * pour Intl/toLocaleDateString. */
  private locale(): string {
    return this.translate.currentLang() === 'en' ? 'en-GB' : 'fr-FR';
  }

  /** "2026-01-01" → "2026-01-31" (mois calendaire complet, du 1er au dernier jour du même
   * mois) s'affiche "Janvier 2026" plutôt que la plage de dates — toute autre période
   * (partielle, ou à cheval sur plusieurs mois) garde l'ancien affichage "dateFrom → dateTo". */
  formatWipPeriod(dateFrom: string, dateTo: string): string {
    const from = new Date(dateFrom + 'T00:00:00');
    const to = new Date(dateTo + 'T00:00:00');
    const lastDayOfFromMonth = new Date(from.getFullYear(), from.getMonth() + 1, 0).getDate();
    const isFullMonth = from.getDate() === 1
      && from.getFullYear() === to.getFullYear()
      && from.getMonth() === to.getMonth()
      && to.getDate() === lastDayOfFromMonth;
    if (!isFullMonth) return `${dateFrom} → ${dateTo}`;
    const label = from.toLocaleDateString(this.locale(), { month: 'long', year: 'numeric' });
    return label.charAt(0).toLocaleUpperCase() + label.slice(1);
  }

  // ── LIVRABLE actions ──────────────────────────────────────────────────────

  loadLivrables(): void {
    this.loadingLivrables.set(true);
    this.livrableSvc.getLivrables(this.affaire.id).subscribe({
      next: l => {
        this.livrables.set(l);
        // Reset every editable field back to "no change yet" — each pending document
        // starts at its own current cumulative %.
        this.enteredPct.set(new Map(
          l.filter(x => x.statut !== 'FACTURE' && x.statut !== 'ANNULE').map(x => [x.id, x.pctFacture]),
        ));
        this.loadingLivrables.set(false);
      },
      error: () => this.loadingLivrables.set(false),
    });
  }

  loadActiveBatches(): void {
    this.loadingActiveBatches.set(true);
    this.livrableSvc.getActiveBatches(this.affaire.id).subscribe({
      next: b => { this.activeBatches.set(newestFirst(b, x => x.billingDate, x => x.batchId)); this.loadingActiveBatches.set(false); },
      error: () => this.loadingActiveBatches.set(false),
    });
  }

  private currentPct(id: number): number {
    return this.livrables().find(l => l.id === id)?.pctFacture ?? 0;
  }

  getEnteredPct(id: number): number {
    return this.enteredPct().get(id) ?? this.currentPct(id);
  }

  setEnteredPct(id: number, value: number): void {
    const current = this.currentPct(id);
    const clamped = Number.isFinite(value) ? Math.min(100, Math.max(current, value)) : current;
    const map = new Map(this.enteredPct());
    map.set(id, clamped);
    this.enteredPct.set(map);
  }

  /** Live preview of what this one row would add to the batch at its currently entered %
   * — zero if the user hasn't raised it above the document's current cumulative %. */
  incrementalAmount(l: AffaireLivrableDto): number {
    const entered = this.enteredPct().get(l.id) ?? l.pctFacture;
    const delta = Math.max(0, entered - l.pctFacture);
    return (delta / 100) * l.budgetAlloue;
  }

  startEditBatch(batch: LivrableBatchDto): void {
    this.editingBatchId.set(batch.batchId);
    const map = new Map(this.enteredPct());
    batch.entries.forEach(e => map.set(e.livrableId, e.pctSaisi));
    this.enteredPct.set(map);
    this.livrableError.set(null);
    // Re-editing is effectively a fresh submission — same reasoning as AV's editTaux().
    this.livrableManualVerified.set(false);
  }

  cancelEditBatch(): void {
    this.editingBatchId.set(null);
    this.enteredPct.set(new Map(
      this.livrables().filter(x => x.statut !== 'FACTURE' && x.statut !== 'ANNULE').map(x => [x.id, x.pctFacture]),
    ));
    this.livrableError.set(null);
    this.livrableManualVerified.set(false);
  }

  /** Submits every document whose entered % was actually raised as one batch — lands on
   * EN_ATTENTE_CLIENT, waiting for the client's confirmation before DF ever sees it (see
   * docs/superpowers/specs/2026-09-04-livrable-df-approval-design.md). While editing an
   * existing batch, this calls editBatch instead, which returns a NEW batchId — the old one
   * is discarded either way once this resolves. */
  /** See submitTaux()'s comment above for the two-step preview-then-confirm pattern. */
  submitLivrables(): void {
    const entries = this.changedEntries();
    if (entries.length === 0 || this.submittingLivrables() || !this.livrableManualVerified()) return;
    this.submittingLivrables.set(true);
    this.livrableError.set(null);
    const editingId = this.editingBatchId();
    this.livrableSvc.previewLivrablesEmail(this.affaire.id, entries).subscribe({
      next: preview => {
        this.submittingLivrables.set(false);
        this.emailPreviewModal().open(preview, (subject, emailBody, done) =>
          this.doSubmitLivrables(editingId, entries, subject, emailBody, done));
      },
      error: err => {
        this.submittingLivrables.set(false);
        this.livrableError.set(err?.error?.detail ?? this.translate.instant('AFFAIRES.WIP.LIVRABLE_ERROR'));
      },
    });
  }

  private doSubmitLivrables(
    editingId: number | null,
    entries: { livrableId: number; pctSaisi: number }[],
    emailSubject: string,
    emailBody: string,
    done: (errorMessage?: string) => void,
  ): void {
    const request$ = editingId !== null
      ? this.livrableSvc.editBatch(this.affaire.id, editingId, entries)
      : this.livrableSvc.submitLivrables(this.affaire.id, entries, undefined, emailSubject, emailBody);
    request$.subscribe({
      next: () => {
        done();
        this.editingBatchId.set(null);
        this.livrableManualVerified.set(false);
        this.loadLivrables();
        this.loadActiveBatches();
        this.dataChanged.emit();
      },
      error: err => done(err?.error?.detail ?? this.translate.instant('AFFAIRES.WIP.LIVRABLE_ERROR')),
    });
  }

  /** Un lot facturé s'annule aussi (règle du 2026-12-10) : facture annulée, documents
   *  remis au % d'avant le lot. */
  cancelBatch(batchId: number, invoiced = false): void {
    const t = (k: string) => this.translate.instant(k);
    this.modals.open({
      title: t('AFFAIRES.WIP.CANCEL_BATCH_TITLE'),
      icon:  'cancel',
      size:  'sm',
      body:  t(invoiced ? 'AFFAIRES.WIP.CANCEL_BATCH_CONFIRM_FACTURE' : 'AFFAIRES.WIP.CANCEL_BATCH_CONFIRM'),
      buttons: [
        { label: t('AFFAIRES.WIP.CANCEL'), variant: 'secondary', action: r => r.close() },
        {
          label: t('AFFAIRES.WIP.CANCEL_BATCH_ACTION'), variant: 'primary', icon: 'cancel',
          action: r => {
            r.close();
            this.livrableCancelError.set(null);
            this.livrableSvc.cancelBatch(this.affaire.id, batchId).subscribe({
              next: () => {
                if (this.editingBatchId() === batchId) this.cancelEditBatch();
                this.setLivrableClientAmountInput(batchId, null);
                this.toast.success(t('AFFAIRES.WIP.CANCEL_BATCH_SUCCESS'));
                this.loadActiveBatches();
                this.loadInvoicedBatches();
                this.loadLivrables();
                this.dataChanged.emit();
              },
              error: err => this.livrableCancelError.set(err?.error?.message ?? err?.error?.detail
                ?? t('AFFAIRES.WIP.CANCEL_BATCH_ERROR')),
            });
          },
        },
      ],
    });
  }

  /** Lots déjà facturés — carte « Lots facturés », d'où on peut les annuler. */
  readonly invoicedBatches = signal<LivrableBatchDto[]>([]);

  loadInvoicedBatches(): void {
    this.livrableSvc.getInvoicedBatches(this.affaire.id).subscribe({
      next: b => this.invoicedBatches.set(b),
      error: () => this.invoicedBatches.set([]),
    });
  }

  getLivrableClientAmountInput(batchId: number): number | null {
    return this.livrableClientAmountInputs().get(batchId) ?? null;
  }

  setLivrableClientAmountInput(batchId: number, value: number | null): void {
    const map = new Map(this.livrableClientAmountInputs());
    map.set(batchId, value);
    this.livrableClientAmountInputs.set(map);
  }

  /** Champ « Mt client » du batch vide = le montant calculé est accepté (comme en AV et en
   *  régie) ; un montant saisi reste borné à ce montant (plafond des livrables conservé). */
  confirmLivrableClientAmount(batch: LivrableBatchDto): void {
    const amount = this.getLivrableClientAmountInput(batch.batchId) ?? batch.combinedMontant;
    if (amount < 0 || amount > batch.combinedMontant
      || this.submittingLivrableClientBatch() !== null) return;
    this.submittingLivrableClientBatch.set(batch.batchId);
    this.livrableClientAmountError.set(null);
    this.livrableSvc.enterClientAmountForBatch(this.affaire.id, batch.batchId, amount).subscribe({
      next: () => {
        this.submittingLivrableClientBatch.set(null);
        this.setLivrableClientAmountInput(batch.batchId, null);
        // The batch just moved to EN_ATTENTE_DF, where editBatch() is no longer allowed —
        // close any edit form left open on it, same guard cancelBatch() already has above.
        if (this.editingBatchId() === batch.batchId) this.cancelEditBatch();
        this.loadActiveBatches();
        this.dataChanged.emit();
      },
      error: err => {
        this.submittingLivrableClientBatch.set(null);
        this.livrableClientAmountError.set(
          err?.error?.detail ?? this.translate.instant('AFFAIRES.WIP.CLIENT_AMOUNT_ERROR'));
      },
    });
  }
}
