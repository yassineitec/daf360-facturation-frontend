import { Component, ElementRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { concatMap, from, switchMap, toArray } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  AvatarCell, BadgeCell, ButtonComponent, DafCellDirective, DataTableComponent, FilterField, FilterResult,
  FormFieldComponent, SearchToolbarFilterConfig, MetricCardComponent, MetricCardOptions, SearchToolbarComponent, SelectComponent, SelectOption,
  ModalButton, MultiDatePickerComponent, SkeletonComponent, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { ModalButtonsMemo } from '../../../shared/modal-buttons';
import { IsoDateCache, isoOf } from '../../../shared/iso-date';
import { newestFirst, tableTools } from '../../../shared/table-tools';
import { PermissionDirective } from '../../../shared/permission.directive';
import { DafModalComponent } from '../../../shared/daf-modal.component';
import { ExcelExportButtonComponent } from '../../../shared/excel-export-button.component';
import { ExportService } from '../../../core/export.service';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { CurrencyContextService } from '../../../core/currency-context.service';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { FactListService } from '../../../core/fact-list.service';
import { ListValueDto, localizedLabel } from '../../cost/cost.model';
import { SubcontractingService } from '../../subcontracting/subcontracting.service';
import { StWorkflowService } from '../../subcontracting/st-workflow.service';
import { StContactService } from '../../subcontracting/st-contact.service';
import { StExecutionService } from '../../subcontracting/st-execution.service';
import { OST_BADGE_VARIANT, initials, ostBudgetText, ostPeriodText, ostRealizedText, ostStatutKey } from '../../subcontracting/subcontracting-display';
import { OstDetailPanelComponent } from '../../subcontracting/workflow/ost-detail-panel.component';
import {
  fmtAmt, fmtPct, AffaireStKpiDto, OSTDto, OstDetailDto, SaveSousTraitanceRequest, SousTraitantDto, StContactDto, StTypeContrat,
} from '../../subcontracting/subcontracting.model';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Ligne de paramétrage saisie dans la pop-up de création (régie : position ; livrable : livrable). */
interface TarifDraft { libelle: string; unite: string | null; tarif: number | null; quantitePrevue: number | null; }

/** Onglet « Sous-traitance » de la fiche affaire : KPI, tableau, création/modification de brouillon
 *  et panneau de détail (circuit, négociation, contrat, actions). */
@Component({
  selector: 'app-affaire-ost',
  imports: [DatePipe, TranslatePipe, ButtonComponent, DafCellDirective, DataTableComponent,
            FormFieldComponent, MetricCardComponent, SearchToolbarComponent, SelectComponent, SkeletonComponent,
            PermissionDirective, DisplayCurrencyPipe, OstDetailPanelComponent, DafModalComponent,
            ExcelExportButtonComponent, MultiDatePickerComponent],
  templateUrl: './affaire-ost.component.html',
  providers: [DisplayCurrencyPipe],
})
export class AffaireOstComponent {
  affaireId        = input.required<number>();
  paysId           = input.required<number>();
  devise           = input<string>(inject(CurrencyContextService).defaultCurrency() ?? 'EUR');
  affaireStatut    = input<string>('');
  /** Référence de l'affaire, pour le nom du fichier Excel (comme les autres onglets). */
  affaireRef       = input<string | null>(null);
  affaireDateDebut = input<string | null>(null);
  affaireDateFin   = input<string | null>(null);

  private readonly svc = inject(SubcontractingService);
  private readonly wf = inject(StWorkflowService);
  private readonly contactSvc = inject(StContactService);
  private readonly exec = inject(StExecutionService);
  private readonly displayCurrency = inject(CurrencyDisplayService);
  private readonly currencyPipe = inject(DisplayCurrencyPipe);
  private readonly translate = inject(TranslateService);
  private readonly exportSvc = inject(ExportService);
  private readonly listSvc = inject(FactListService);
  private readonly fx = inject(CurrencyRateService);

  // ── Devise de la sous-traitance (liste CURRENCY de Finance › Admin, pays de l'affaire) ──
  private readonly currencies = signal<ListValueDto[]>([]);
  private readonly loadCurrencies = effect(() => {
    const paysId = this.paysId();
    untracked(() => this.listSvc.getListValues('CURRENCY', paysId).subscribe(v => this.currencies.set(v)));
  });
  /** Devises de l'admin ; la devise du formulaire (sous-traitant, affaire) reste proposée si l'admin
   *  ne l'a pas (sinon le select s'afficherait vide). */
  currencyOptions(): SelectOption[] {
    const lang = this.translate.currentLang();
    const opts: SelectOption[] = this.currencies().map(c => ({
      value: c.code, label: `${c.code} — ${localizedLabel(c.labelFr, c.labelEn, lang) ?? c.code}`,
    }));
    const cur = this.form.devise;
    if (cur && !opts.some(o => o.value === cur)) opts.unshift({ value: cur, label: cur });
    return opts;
  }
  /** Devise figée en modification d'un OST déjà chiffré (le serveur refuse aussi le changement). */
  deviseLocked(): boolean { return !!this.editingId() && this.editingHasAmount; }
  onDeviseSelect(values: string[]): void { if (values[0]) this.form.devise = values[0]; }
  /** Montant saisi converti dans la devise de l'affaire, au taux moyen mensuel du mois en cours. */
  convertedAmount(): number | null {
    const a = this.editingId() ? Number(this.form.montantPropose) : this.requestedAmount();
    if (!a || !(a > 0) || !this.form.devise) return null;
    return this.fx.convert(a, this.form.devise, this.devise());
  }
  /** Pas de taux mensuel (mois en cours) pour l'une des deux devises : le montant ne peut être converti. */
  deviseNoRate(): boolean {
    const d = this.form.devise;
    return !!d && d !== this.devise() && (this.fx.needsFallbackRate(d) || this.fx.needsFallbackRate(this.devise()));
  }
  readonly currentMonthLabel = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' }).format(new Date());
  fmtAffaire(v: number): string { return fmtAmt(v, this.devise()); }

  readonly String = String;
  readonly badge = OST_BADGE_VARIANT;
  readonly fmtPct = fmtPct;
  readonly ordres = signal<OSTDto[]>([]);
  readonly kpi = signal<AffaireStKpiDto | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly selected = signal<OstDetailDto | null>(null);
  /** La sous-traitance ouverte telle que la liste l'a reçue (montants convertis par le serveur). */
  readonly selectedListRow = computed(() => {
    const d = this.selected();
    return d ? this.ordres().find(o => o.id === d.ordre.id) ?? null : null;
  });
  /** Filtre local (référence, titre, sous-traitant, contact). */
  readonly filter = signal('');
  readonly table = viewChild(DataTableComponent);
  private readonly detailAnchor = viewChild<ElementRef<HTMLElement>>('detailAnchor');

  /** Une sous-traitance ne se crée que sur une affaire en cours (le serveur le revérifie). */
  readonly canCreate = computed(() => this.affaireStatut() === 'EN_COURS');

  /** Classes Tailwind littérales sur les jetons de la bibliothèque (comme l'onglet Ordres ST). */
  readonly kpiCount  : MetricCardOptions = { icon: 'assignment', iconColor: 'text-primary', iconBg: 'bg-primary/10' };
  readonly kpiRetenu : MetricCardOptions = { icon: 'account_balance_wallet', iconColor: 'text-secondary', iconBg: 'bg-secondary/10' };
  readonly kpiRealise: MetricCardOptions = { icon: 'payments', iconColor: 'text-teal', iconBg: 'bg-teal/10' };
  readonly kpiPart   : MetricCardOptions = { icon: 'pie_chart', iconColor: 'text-tertiary', iconBg: 'bg-tertiary/10' };

  // ── Filtres (panneau « Filtres » de la barre, comme les onglets Factures / Paiements) ──
  readonly fStatuts = signal<string[]>([]);
  readonly fSts     = signal<string[]>([]);
  readonly fTypes   = signal<string[]>([]);
  readonly fPeriod  = signal<Date[] | null>(null);
  readonly exporting = signal(false);

  /** Recherche ou filtre actif : sert au message de tableau vide. */
  readonly anyFilter = computed(() => !!this.filter().trim() || !!this.fStatuts().length || !!this.fSts().length
    || !!this.fTypes().length || !!this.fPeriod());

  readonly visibleOrdres = computed(() => {
    const q = this.filter().trim().toLowerCase();
    const statuts = this.fStatuts(), sts = this.fSts(), types = this.fTypes(), period = this.fPeriod();
    // Période : on garde les sous-traitances dont les dates chevauchent l'intervalle choisi.
    const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const from = period?.[0] ? day(period[0]) : null;
    const to   = period?.[1] ? day(period[1]) : from;
    return newestFirst(this.ordres(), o => o.dateDebut ?? o.createdAt, o => o.id).filter(o =>
      (!q || [o.referenceOst, o.titre, o.sousTraitantName, o.contactName].some(v => (v ?? '').toLowerCase().includes(q)))
      && (!statuts.length || statuts.includes(o.statut))
      && (!sts.length || sts.includes(String(o.sousTraitantId)))
      && (!types.length || (!!o.typeContrat && types.includes(o.typeContrat)))
      && (!from || ((o.dateFin ?? o.dateDebut ?? '') >= from && (o.dateDebut ?? o.dateFin ?? '') <= (to ?? from))));
  });

  /**
   * Tuiles affichées : celles du serveur sans recherche ni filtre ; sinon le même calcul que
   * le serveur (OstDetailMapper.listForAffaire) sur les seuls ordres filtrés — nombre, retenu
   * (statuts engagés), réalisé, part du budget de l'affaire — pour qu'elles suivent la liste.
   */
  readonly shownKpi = computed<AffaireStKpiDto | null>(() => {
    const k = this.kpi();
    if (!k || !this.anyFilter()) return k;
    const rows = this.visibleOrdres();
    const committed = new Set<string>(['ACTIVE', 'SUSPENDUE', 'CLOTUREE']);
    const retenu = rows.filter(o => committed.has(o.statut))
      .reduce((s, o) => s + (Number(o.montantBudgetAffaireCcy) || 0), 0);
    const realise = rows.reduce((s, o) => s + (Number(o.montantRealiseAffaireCcy) || 0), 0);
    const budget = Number(k.budgetAffaire) || 0;
    return {
      ...k,
      count: rows.length,
      totalRetenu: retenu,
      totalRealise: realise,
      partBudgetPct: budget > 0 ? Math.round(retenu * 1000 / budget) / 10 : null,
    };
  });

  readonly filterFields = computed<FilterField[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const uniq = <T>(xs: T[]) => [...new Set(xs)];
    const stNames = new Map(this.ordres().map(o => [String(o.sousTraitantId), o.sousTraitantName]));
    return [{
      name: 'statut', label: t('SUBCONTRACTING.WF.COL.STATUT'), type: 'multiselect',
      options: uniq(this.ordres().map(o => o.statut)).map(v => ({ value: v, label: t(ostStatutKey(v)) })),
    }, {
      name: 'st', label: t('SUBCONTRACTING.WF.COL.ST'), type: 'multiselect',
      options: [...stNames].map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    }, {
      name: 'type', label: t('SUBCONTRACTING.WF.COL.TYPE'), type: 'multiselect',
      options: uniq(this.ordres().map(o => o.typeContrat).filter((v): v is StTypeContrat => !!v))
        .map(v => ({ value: v, label: t('SUBCONTRACTING.WF.TYPE.' + v) })),
    }, {
      name: 'period', label: t('SUBCONTRACTING.WF.COL.DATES'), type: 'daterange',
    }];
  });

  /** Mêmes libellés que les autres onglets ; initialValues : le panneau est recréé à chaque
   *  retour sur l'onglet et ne doit pas paraître vide alors qu'un filtre reste appliqué. */
  readonly filterConfig = computed<SearchToolbarFilterConfig>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return {
      title:        t('AFFAIRES.DETAIL.TOOLBAR.FILTERS'),
      applyLabel:   t('AFFAIRES.DETAIL.TOOLBAR.APPLY'),
      cancelLabel:  t('AFFAIRES.DETAIL.MODAL.CANCEL'),
      resetLabel:   t('AFFAIRES.DETAIL.TOOLBAR.RESET'),
      triggerLabel: t('AFFAIRES.DETAIL.TOOLBAR.FILTERS'),
      initialValues: {
        statut: this.fStatuts(),
        st:     this.fSts(),
        type:   this.fTypes(),
        period: this.fPeriod(),
      },
    };
  });

  onFilterApply(r: FilterResult): void {
    const list = (k: string) => { const v = r[k]; return Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? [v] : []; };
    this.fStatuts.set(list('statut'));
    this.fSts.set(list('st'));
    this.fTypes.set(list('type'));
    const p = r['period'];
    this.fPeriod.set(Array.isArray(p) && p.length ? p as Date[] : null);
  }

  onFilterReset(): void {
    this.fStatuts.set([]); this.fSts.set([]); this.fTypes.set([]); this.fPeriod.set(null);
  }

  /** Excel généré par le serveur (AffaireExportController) : lignes affichées, dans l'ordre. */
  exportExcel(): void {
    this.exportSvc.download(this.exportSvc.affaireSousTraitances(this.affaireId(), this.visibleOrdres().map(o => o.id)),
      `Sous-traitance_${this.affaireRef() ?? this.affaireId()}.xlsx`, this.exporting);
  }

  readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    return [
      { key: 'reference', label: t('SUBCONTRACTING.WF.COL.REF'), type: 'text', sortable: true },
      { key: 'st',        label: t('SUBCONTRACTING.WF.COL.ST'), type: 'avatar', sortable: true },
      // Mode de la sous-traitance : Forfait, Régie, Livrable (le type de sous-traitant est sous le nom).
      { key: 'type',      label: t('SUBCONTRACTING.WF.COL.TYPE'), type: 'badge', sortable: true,
        sortAccessor: r => (r['_raw'] as OSTDto).typeContrat ?? '' },
      { key: 'period',    label: t('SUBCONTRACTING.WF.COL.DATES'), type: 'text', sortable: true,
        sortAccessor: r => (r['_raw'] as OSTDto).dateDebut ?? '' },
      { key: 'retenu',    label: t('SUBCONTRACTING.WF.COL.RETENU'), type: 'text', align: 'right', sortable: true,
        sortAccessor: r => (r['_raw'] as OSTDto).montantBudget ?? 0 },
      { key: 'realise',   label: t('SUBCONTRACTING.WF.COL.REALISE'), type: 'text', align: 'right', sortable: true,
        sortAccessor: r => (r['_raw'] as OSTDto).montantRealise ?? 0 },
      { key: 'statut',    label: t('SUBCONTRACTING.WF.COL.STATUT'), type: 'badge', sortable: true },
      // Triable comme les autres colonnes : la lib affiche en majuscules les en-têtes non triables.
      { key: 'step',      label: t('SUBCONTRACTING.WF.COL.STEP'), type: 'custom', sortable: true,
        sortAccessor: r => String(r['step'] ?? '') },
    ];
  });

  readonly rows = computed<TableRow[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const d = (v: string | null | undefined) => v ? v.slice(8, 10) + '/' + v.slice(5, 7) + '/' + v.slice(2, 4) : '—';
    return this.visibleOrdres().map(o => ({
      id: o.id,
      reference: o.referenceOst,
      // Colonne étroite (fiche affaire à deux colonnes) : titre et type de sous-traitant (V165 : 3rd / Interco)
      // en sous-titre ; le mode (Forfait / Régie / Livrable) a sa colonne.
      st: { name: o.sousTraitantName, initials: initials(o.sousTraitantName),
            subtitle: [o.titre, t('SUBCONTRACTING.ST.TYPE.' + (o.sousTraitantType === 'INTER_COMPANY' ? 'INTER_COMPANY' : 'THIRD_PARTY'))]
              .filter(Boolean).join(' · ') || undefined } satisfies AvatarCell,
      type: o.typeContrat
        ? { label: t('SUBCONTRACTING.WF.TYPE.' + o.typeContrat),
            options: { variant: o.typeContrat === 'REGIE' ? 'info' : o.typeContrat === 'LIVRABLE' ? 'teal' : 'neutral', size: 'sm' } } satisfies BadgeCell
        : { label: '—', options: { variant: 'neutral', size: 'sm' } } satisfies BadgeCell,
      period: ostPeriodText(o.dateDebut, o.dateFin, this.translate.currentLang(), d),
      retenu: this.ostBudget(o),
      realise: this.ostRealized(o),
      statut: { label: t(ostStatutKey(o.statut)),
                options: { variant: OST_BADGE_VARIANT[o.statut] ?? 'neutral', dot: true, size: 'sm' } } satisfies BadgeCell,
      step: this.stepText(o.currentStepLabel),
      _raw: o,
    }));
  });

  /** Colonne « étape » : le jeton « TOUR:n » de la négociation devient « Tour n en cours »
   *  (TOUR:0 : en attente de la demande du sous-traitant). */
  private stepText(label: string | null | undefined): string {
    const m = /^TOUR:(\d+)$/.exec(label ?? '');
    if (m?.[1] === '0') return this.translate.instant('SUBCONTRACTING.NEGO.WAITING_REQUEST');
    return m ? this.translate.instant('SUBCONTRACTING.NEGO.STEP', { n: m[1] }) : (label ?? '');
  }

  readonly tableConfig = computed<TableConfig>(() => ({
    showHeader: false,
    hoverable: true,
    loading: this.loading(),
    skeletonRows: 4,
    emptyMessage: this.translate.instant(this.anyFilter() ? 'SUBCONTRACTING.WF.EMPTY_FILTER' : 'SUBCONTRACTING.WF.EMPTY'),
    ...tableTools(this.translate),
  }));

  readonly typeOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return this.types.map(v => ({ value: v, label: this.translate.instant('SUBCONTRACTING.WF.TYPE.' + v) }));
  });


  asStr(v: unknown): string { return v == null ? '' : String(v); }
  /** Montant facultatif : champ vide → null. */
  optNum(v: unknown): number | null { return v == null || v === '' ? null : this.asNum(v); }
  /** Comme optNum, mais une valeur négative (collée) est écartée. */
  nonNeg(v: unknown): number | null { const n = this.optNum(v); return n != null && n < 0 ? null : n; }
  /** Touches qui donneraient un nombre négatif ou en notation scientifique : ignorées. */
  blockSign(e: KeyboardEvent): void {
    if (e.key === '-' || e.key === '+' || e.key === 'e' || e.key === 'E') e.preventDefault();
  }

  asNum(v: unknown): number { const n = Number(v); return Number.isFinite(n) ? n : 0; }
  onTypeSelect(values: string[]): void {
    if (!values[0] || values[0] === this.form.typeContrat) return;
    this.form.typeContrat = values[0] as StTypeContrat;
    // Changement de mode : les lignes saisies pour l'autre mode ne valent plus (unité / quantité différentes).
    this.tarifLines = this.showTarifs() ? [this.emptyTarif()] : [];
    // Le bloc Paramétrage apparaît en bas de la pop-up : on l'amène à l'écran (après son rendu).
    if (this.showTarifs()) {
      setTimeout(() => document.querySelector('[data-section="create-tarifs"]')
        ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    }
  }

  // ── Paramétrage à la création (régie : positions et tarifs ; livrable : livrables et tarifs) ──
  /** Lignes saisies dans la pop-up ; envoyées après la création de la sous-traitance. */
  tarifLines: TarifDraft[] = [];
  /** Section affichée à la création seulement (en modification, le paramétrage est dans l'onglet Paramétrage). */
  showTarifs(): boolean { return !this.editingId() && (this.form.typeContrat === 'REGIE' || this.form.typeContrat === 'LIVRABLE'); }
  isLivrable(): boolean { return this.form.typeContrat === 'LIVRABLE'; }
  /** Unités d'une position en régie : Jour / Heure (codes enregistrés JOUR / HEURE). */
  readonly uniteOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return ['JOUR', 'HEURE'].map(v => ({ value: v, label: this.translate.instant('SUBCONTRACTING.TARIF.UNITE_OPT.' + v) }));
  });
  addTarif(): void { this.tarifLines = [...this.tarifLines, this.emptyTarif()]; }
  removeTarif(i: number): void { this.tarifLines = this.tarifLines.filter((_, k) => k !== i); }
  private emptyTarif(): TarifDraft {
    return { libelle: '', unite: this.isLivrable() ? null : 'JOUR', tarif: null, quantitePrevue: null };
  }
  /** Lignes à envoyer : celles qui ont un libellé (une ligne laissée vide est ignorée). */
  private filledTarifs(): TarifDraft[] { return this.showTarifs() ? this.tarifLines.filter(l => l.libelle.trim()) : []; }
  /** Une ligne avec un libellé doit avoir un tarif ≥ 0 (quantité prévue ≥ 0 si saisie). */
  tarifLineInvalid(l: TarifDraft): boolean {
    return !!l.libelle.trim() && (l.tarif == null || l.tarif < 0 || (l.quantitePrevue != null && l.quantitePrevue < 0));
  }

  /** Livrable : le tarif est unitaire → total prévu = quantité prévue × tarif (null si l'un manque). */
  tarifLineTotal(l: TarifDraft): number | null {
    return l.quantitePrevue == null || l.tarif == null ? null : Math.round(l.quantitePrevue * l.tarif * 100) / 100;
  }
  /** Somme des totaux prévus des lignes complètes. */
  tarifLinesTotal(): number {
    return Math.round(this.tarifLines.reduce((s, l) => s + (this.tarifLineTotal(l) ?? 0), 0) * 100) / 100;
  }
  fmtTarif(v: number | null): string { return fmtAmt(v, this.form.devise || 'EUR'); }

  /** Régie / livrable (création) : montant demandé obligatoire, pour ouvrir le tour 1 (Valider / Refuser)
   *  dès la création. Livrable : laissé vide, il vaut le total prévu des lignes. */
  amountRequired(): boolean { return !this.editingId() && this.showTarifs(); }
  /** Montant envoyé à la création (null : aucun tour ouvert). */
  requestedAmount(): number | null {
    const typed = Number(this.form.montantPropose);
    if (this.form.montantPropose != null && typed > 0) return typed;
    if (this.isLivrable() && this.tarifLinesTotal() > 0) return this.tarifLinesTotal();
    return null;
  }
  amountMissing(): boolean { return this.amountRequired() && this.requestedAmount() == null; }

  formValid(): boolean {
    const f = this.form;
    return !this.saving() && !this.dateError() && !!f.sousTraitantId && !!f.titre.trim() && !!f.perimetre.trim()
      && !!f.dateDebut && !!f.dateFin && (f.montantPropose == null || Number(f.montantPropose) >= 0)
      && !this.amountMissing()
      && !this.filledTarifs().some(l => this.tarifLineInvalid(l));
  }

  onRowClick(row: TableRow): void { this.select(row['_raw'] as OSTDto); }

  // formulaire création / modification (brouillon), dans une daf modal
  readonly formOpen = signal(false);
  readonly editingId = signal<number | null>(null);
  readonly stList = signal<SousTraitantDto[]>([]);
  readonly stOptions = computed<SelectOption[]>(() => this.stList().map(s => ({ value: String(s.id), label: s.name })));
  readonly types: StTypeContrat[] = ['FORFAIT', 'REGIE', 'LIVRABLE'];
  form: SaveSousTraitanceRequest = this.emptyForm();
  readonly formError = signal<string | null>(null);
  readonly saving = signal(false);
  /** Dates du formulaire pour le calendrier de la lib (même objet pour la même date). */
  readonly dates = new IsoDateCache();
  readonly isoOf = isoOf;

  /** Pied de la modale (lib) : Annuler, puis Enregistrer / Créer et lancer la négociation. */
  private readonly formButtonsMemo = new ModalButtonsMemo();
  formButtons(): ModalButton[] {
    const t = (k: string) => this.translate.instant(k);
    return this.formButtonsMemo.of([
      { label: t('SUBCONTRACTING.WF.ACTION.CANCEL'), variant: 'secondary', action: () => this.formOpen.set(false) },
      { label: t(this.editingId() ? 'SUBCONTRACTING.WF.ACTION.SAVE' : 'SUBCONTRACTING.NEGO.CREATE_AND_START'),
        variant: 'primary', icon: 'save', disabled: !this.formValid(), action: () => this.save() },
    ]);
  }

  // ── Contact du sous-traitant (V151), comme le contact client de l'assistant d'affaire ──
  /** Contacts actifs du sous-traitant choisi. */
  readonly stContacts = signal<StContactDto[]>([]);
  readonly loadingContacts = signal(false);
  readonly contactOptions = computed<SelectOption[]>(() => this.stContacts().map(c => ({
    value: String(c.id),
    label: [c.fullName, c.fonction].filter(Boolean).join(' · ')
      + (c.isPrimary ? ` (${this.translate.instant('SUBCONTRACTING.ST.CONTACTS.PRIMARY_BADGE')})` : ''),
  })));
  /** Sous-traitant dont `stContacts` est la liste : ignore une réponse périmée. */
  private contactsFor: number | null = null;

  readonly newContactOpen = signal(false);
  readonly savingContact = signal(false);
  readonly newContactError = signal<string | null>(null);
  newContact = { fullName: '', fonction: '', email: '', phone: '' };

  /** Budget retenu et réalisé dans la devise d'affichage, convertis par le serveur (mêmes helpers
   *  que la page Sous-traitance et le P&L). */
  ostBudget(o: OSTDto): string { return ostBudgetText(this.currencyPipe, o); }
  ostRealized(o: OSTDto): string { return ostRealizedText(this.currencyPipe, o); }

  /** RG-01/02 en direct ; le serveur revérifie. */
  dateError(): string | null {
    const f = this.form, s = this.affaireDateDebut(), e = this.affaireDateFin();
    if (f.dateDebut && f.dateFin && f.dateFin < f.dateDebut) return 'SUBCONTRACTING.WF.ERR.RG_ST_DATES_ORDER';
    if (s && f.dateDebut && f.dateDebut < s.slice(0, 10)) return 'SUBCONTRACTING.WF.ERR.RG_01';
    if (e && f.dateFin && f.dateFin > e.slice(0, 10)) return 'SUBCONTRACTING.WF.ERR.RG_02';
    return null;
  }

  /** Affaire + devise d'affichage de la dernière demande : changer de devise redemande la liste
   *  (montants convertis côté serveur). */
  private asked: string | null = null;
  private readonly reload = effect(() => {
    const key = `${this.affaireId()}|${this.displayCurrency.selectedCurrency()}`;
    untracked(() => { if (this.asked !== key) this.load(); });
  });

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    const currency = this.displayCurrency.selectedCurrency();
    const key = `${this.affaireId()}|${currency}`;
    this.asked = key;
    this.svc.listOSTByAffaire(this.affaireId(), currency).subscribe({
      next: r => {
        if (this.asked !== key) return;
        this.ordres.set(r.ordres); this.kpi.set(r.kpi); this.loading.set(false);
      },
      error: () => {
        if (this.asked !== key) return;
        this.error.set(this.translate.instant('SUBCONTRACTING.OST.ERROR_LOAD')); this.loading.set(false);
      },
    });
  }

  select(o: OSTDto): void {
    if (this.selected()?.ordre.id === o.id) { this.selected.set(null); return; }
    this.wf.detail(o.id).subscribe({
      next: d => {
        this.selected.set(d);
        // Le détail s'ouvre sous le tableau : on l'amène à l'écran.
        setTimeout(() => this.detailAnchor()?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      },
      error: e => this.error.set(this.errorText(e)),
    });
  }

  onPanelChanged(d: OstDetailDto | null): void {
    this.selected.set(d);
    this.load();
  }

  openCreate(): void {
    this.editingId.set(null);
    this.form = this.emptyForm();
    this.editingHasAmount = false;
    this.tarifLines = [];
    this.resetContacts();
    this.openForm();
  }

  openEdit(d: OstDetailDto): void {
    const o = d.ordre;
    this.editingId.set(o.id);
    this.form = { sousTraitantId: o.sousTraitantId, titre: o.titre ?? '', perimetre: o.perimetre ?? '',
      dateDebut: o.dateDebut ?? '', dateFin: o.dateFin ?? '', typeContrat: o.typeContrat ?? 'FORFAIT',
      montantPropose: o.montantPropose ?? null, devise: o.devise, alerteDepassementPct: o.alerteDepassementPct,
      contactId: o.contactId ?? null };
    this.editingHasAmount = o.montantPropose != null;
    this.resetContacts();
    this.loadContacts(o.sousTraitantId, false);
    this.openForm();
  }

  /** Changer de sous-traitant invalide le contact choisi : ceux du précédent ne lui appartiennent pas. */
  onStSelect(values: string[]): void {
    const id = values[0] ? Number(values[0]) : 0;
    if (id === this.form.sousTraitantId) return;
    this.form.sousTraitantId = id;
    this.form.contactId = null;
    this.form.devise = this.deviseFor(id);
    this.resetContacts();
    if (id) this.loadContacts(id, true);
  }

  /**
   * Devise des montants du formulaire : celle du sous-traitant (fiche, V167), sinon celle de
   * l'affaire. Figée dès qu'un montant est enregistré (le serveur refuse aussi le changement) :
   * en modification d'un OST déjà chiffré, on garde la sienne.
   */
  private deviseFor(stId: number): string {
    if (this.editingId() && this.editingHasAmount) return this.form.devise ?? this.devise();
    return this.stList().find(s => s.id === stId)?.currency || this.devise();
  }
  /** OST en modification qui a déjà un montant demandé : sa devise ne bouge plus. */
  private editingHasAmount = false;

  /** Devise du formulaire différente de celle de l'affaire : la ligne d'aide le dit. */
  deviseDiffersFromAffaire(): boolean {
    return !!this.form.devise && this.form.devise !== this.devise();
  }

  onContactSelect(values: string[]): void { this.form.contactId = values[0] ? Number(values[0]) : null; }

  /**
   * Contacts actifs du sous-traitant. `preselect` : à la création, le contact principal est
   * proposé d'office ; un sous-traitant sans contact ouvre directement la saisie rapide (rien à
   * choisir, un clic de plus serait inutile).
   */
  loadContacts(stId: number, preselect: boolean): void {
    this.contactsFor = stId;
    this.loadingContacts.set(true);
    this.contactSvc.list(stId).subscribe({
      next: list => {
        if (this.contactsFor !== stId) return;
        this.stContacts.set(list);
        this.loadingContacts.set(false);
        if (preselect && this.form.contactId == null) {
          this.form.contactId = list.find(c => c.isPrimary)?.id ?? list[0]?.id ?? null;
        }
        if (!list.length) this.newContactOpen.set(true);
      },
      error: e => {
        if (this.contactsFor !== stId) return;
        this.loadingContacts.set(false);
        this.formError.set(this.errorText(e));
      },
    });
  }

  newContactValid(): boolean {
    const c = this.newContact;
    return !!c.fullName.trim() && (!c.email.trim() || EMAIL_RE.test(c.email.trim()));
  }

  /** Saisie rapide d'un contact sans quitter le formulaire ; il est aussitôt sélectionné. */
  saveNewContact(): void {
    const stId = this.form.sousTraitantId;
    if (!stId || !this.newContactValid()) return;
    const c = this.newContact;
    this.savingContact.set(true);
    this.newContactError.set(null);
    this.contactSvc.create(stId, {
      fullName: c.fullName.trim(), fonction: c.fonction.trim() || null,
      email: c.email.trim() || null, phone: c.phone.trim() || null, isPrimary: null, notes: null,
    }).subscribe({
      next: created => {
        this.savingContact.set(false);
        if (this.form.sousTraitantId !== stId) return;
        this.stContacts.update(l => [...l.map(x => created.isPrimary ? { ...x, isPrimary: false } : x), created]);
        this.form.contactId = created.id;
        this.newContactOpen.set(false);
        this.newContact = { fullName: '', fonction: '', email: '', phone: '' };
      },
      error: e => { this.savingContact.set(false); this.newContactError.set(this.errorText(e)); },
    });
  }

  private resetContacts(): void {
    this.contactsFor = null;
    this.stContacts.set([]);
    this.loadingContacts.set(false);
    this.newContactOpen.set(false);
    this.newContactError.set(null);
    this.newContact = { fullName: '', fonction: '', email: '', phone: '' };
  }

  save(): void {
    if (!this.formValid()) return;
    this.saving.set(true);
    this.formError.set(null);
    const id = this.editingId();
    // Montant demandé par le sous-traitant : facultatif au forfait (vide ou 0 → null, pas de tour), obligatoire
    // en régie / livrable (livrable vide → total prévu) ; jamais modifié par la fiche (null = inchangé).
    const req: SaveSousTraitanceRequest = { ...this.form, montantPropose: id ? null : this.requestedAmount() };
    const tarifs = id ? [] : this.filledTarifs();
    (id ? this.wf.update(id, req) : this.wf.create(this.affaireId(), req)).subscribe({
      next: d => {
        if (!tarifs.length) { this.saving.set(false); this.formOpen.set(false); this.selected.set(d); this.load(); return; }
        this.saveTarifs(d, tarifs);
      },
      error: e => { this.saving.set(false); this.formError.set(this.errorText(e)); },
    });
  }

  /** Lignes de paramétrage de la sous-traitance qui vient d'être créée, une par une, dans l'ordre saisi,
   *  puis détail rechargé. Un échec n'annule pas la création : la pop-up se ferme et le message dit
   *  de compléter dans l'onglet Paramétrage. */
  private saveTarifs(created: OstDetailDto, lines: TarifDraft[]): void {
    const ordreId = created.ordre.id;
    from(lines).pipe(
      concatMap((l, i) => this.exec.createTarif(ordreId, {
        libelle: l.libelle.trim(),
        unite: this.isLivrable() ? null : (l.unite?.trim() || null),
        tarif: Number(l.tarif),
        quantitePrevue: this.isLivrable() ? l.quantitePrevue : null,
        ordreAffichage: i + 1,
        isActive: true,
      })),
      toArray(),
      switchMap(() => this.wf.detail(ordreId)),
    ).subscribe({
      next: d => { this.saving.set(false); this.formOpen.set(false); this.selected.set(d); this.load(); },
      error: e => {
        this.saving.set(false);
        this.formOpen.set(false);
        this.selected.set(created);
        this.load();
        this.error.set(this.translate.instant('SUBCONTRACTING.TARIF.CREATE_PARTIAL', { error: this.errorText(e) }));
      },
    });
  }

  /** 422 → libellé de la règle (`rule`) s'il existe, sinon `detail` ; 403 → accès refusé. */
  private errorText(e: unknown): string {
    const { key, detail } = StWorkflowService.errorKey(e);
    const t = key ? this.translate.instant(key) : null;
    if (t && t !== key) return t;
    if ((e as { status?: number })?.status === 403) return this.translate.instant('ERRORS.FORBIDDEN');
    return detail || this.translate.instant('ERRORS.SERVER');
  }

  private openForm(): void {
    this.formError.set(null);
    this.formOpen.set(true);
    if (!this.stList().length) this.svc.listSousTraitantsForAffaire(this.affaireId()).subscribe({ next: l => this.stList.set(l), error: e => this.formError.set((e as { error?: { detail?: string } })?.error?.detail ?? null) });
  }

  private emptyForm(): SaveSousTraitanceRequest {
    return { sousTraitantId: 0, titre: '', perimetre: '', dateDebut: '', dateFin: '', typeContrat: 'FORFAIT',
             montantPropose: null, devise: this.devise(), alerteDepassementPct: 10, contactId: null };
  }
}
