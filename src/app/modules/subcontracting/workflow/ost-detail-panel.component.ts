import { Component, computed, inject, input, linkedSignal, output, signal, viewChild } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { Observable } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ActionMenuComponent, ActionMenuItem, ProgressBarComponent, BadgeVariant, ButtonComponent, CardComponent, FileUploadComponent, FileUploadConfig, FormFieldComponent,
  AvatarComponent, MetricCardComponent, MetricCardOptions, MetricDelta, SectionCardComponent, SelectComponent, SelectOption, StatusBadgeComponent,
  ModalButton, StepperConfig, StepperStep, TabItem, TabsComponent, UploadedFile,
} from '@khalilrebhiitec/daf360';
import { ModalButtonsMemo } from '../../../shared/modal-buttons';
import { UserStore } from '../../../core/user.store';
import { StWorkflowService } from '../st-workflow.service';
import { StContactService } from '../st-contact.service';
import { OST_BADGE_VARIANT, ostPeriodText, stCircuitLabel } from '../subcontracting-display';
import { OstTarifsSectionComponent } from './ost-tarifs-section.component';
import { OstSituationsSectionComponent } from './ost-situations-section.component';
import { OstNegociationSectionComponent, StepDecision } from './ost-negociation-section.component';
import { StCounterLinesComponent } from './st-counter-lines.component';
import { DafModalComponent } from '../../../shared/daf-modal.component';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { CurrencyRateService } from '../../../core/currency-rate.service';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { fmtPct, OSTDto, OstDetailDto, StCircuitDto, StContactDto } from '../subcontracting.model';

type Dialog = null
  | { kind: 'approve'; stepId: number }
  /** `nego` : circuit NEGOCIATION — le refus porte la contre-proposition d'ARX (`devise` du circuit). */
  | { kind: 'reject'; stepId: number; nego?: boolean; devise?: string }
  | { kind: 'delete' };

/** Panneau de détail d'une sous-traitance, affiché en ligne sous le tableau de l'onglet affaire
 *  (pas de daf-drawer : collision avec le tiroir « Traçabilité » de la fiche affaire).
 *  Composants de la bibliothèque daf360 (carte, boutons, champs, badges). */
@Component({
  selector: 'app-ost-detail-panel',
  imports: [ActionMenuComponent, ProgressBarComponent, DatePipe, NgTemplateOutlet, TranslatePipe, StatusBadgeComponent, FileUploadComponent, ButtonComponent, CardComponent,
            FormFieldComponent, SelectComponent, AvatarComponent, SectionCardComponent, MetricCardComponent, TabsComponent,
            OstTarifsSectionComponent, OstSituationsSectionComponent,
            OstNegociationSectionComponent, StCounterLinesComponent, DafModalComponent, DisplayCurrencyPipe],
  providers: [DisplayCurrencyPipe],
  templateUrl: './ost-detail-panel.component.html',
  // Cartes KPI un peu plus petites (2026-12-15) : la lib n'a pas d'option de taille.
  styles: [`
    [data-ost-kpis] ::ng-deep .glass-card { padding: 0.75rem; }
    [data-ost-kpis] ::ng-deep .glass-card > div:first-child { margin-bottom: 0.375rem; }
    [data-ost-kpis] ::ng-deep .glass-card p.text-\\[22px\\] { font-size: 18px; }
  `],
})
export class OstDetailPanelComponent {
  readonly detail = input.required<OstDetailDto>();
  /** La même sous-traitance dans la liste de l'onglet : réalisé déjà converti par le serveur, coût
   *  par coût au taux moyen de son mois (absent hors de l'onglet affaire). */
  readonly listOrdre = input<OSTDto | null>(null);
  /** Le détail a changé côté serveur (nouvelle version à afficher et liste à recharger) ; null = supprimée. */
  readonly changed = output<OstDetailDto | null>();
  readonly editRequested = output<OstDetailDto>();
  /** Retour à la liste (bouton « Sous-traitances » de la barre du haut). */
  readonly back = output<void>();

  private readonly wf = inject(StWorkflowService);
  private readonly contactSvc = inject(StContactService);
  private readonly userStore = inject(UserStore);
  private readonly translate = inject(TranslateService);
  // Taux mensuels de la fiche affaire (MonthlyCurrencyRateService), comme la liste des OST.
  private readonly currency = inject(DisplayCurrencyPipe);
  private readonly rates = inject(CurrencyRateService);
  private readonly display = inject(CurrencyDisplayService);

  readonly badge = OST_BADGE_VARIANT;
  readonly String = String;
  readonly hasNoError = (f: UploadedFile) => !f.error;

  asStr(v: unknown): string { return v == null ? '' : String(v); }
  asNum(v: unknown): number { const n = Number(v); return Number.isFinite(n) ? n : 0; }

  stepVariant(s: string): BadgeVariant {
    return s === 'APPROUVE' ? 'success' : s === 'REFUSE' ? 'danger' : s === 'EN_ATTENTE' ? 'warning' : 'neutral';
  }

  dialogIcon(kind: string): string {
    return ({ approve: 'task_alt', reject: 'cancel', delete: 'delete' } as Record<string, string>)[kind] ?? 'help';
  }

  dialogTitle(dlg: NonNullable<Dialog>): string {
    const t = (k: string) => this.translate.instant(k);
    switch (dlg.kind) {
      case 'approve': return t('SUBCONTRACTING.WF.ACTION.APPROVE');
      case 'reject': return t('SUBCONTRACTING.WF.ACTION.REJECT');
      case 'delete': return t('SUBCONTRACTING.WF.ACTION.DELETE');
    }
  }

  /** Écart entre le montant demandé par le sous-traitant et le montant retenu (négociation). */
  readonly negotiatedGap = computed(() => {
    const { montantPropose: asked, montantBudget: kept } = this.detail().ordre;
    if (!asked || kept == null) return '—';
    const pct = (kept - asked) * 100 / asked;
    return (pct > 0 ? '+' : pct < 0 ? '−' : '') + fmtPct(Math.abs(pct));
  });

  readonly canManage = computed(() => this.userStore.hasPermission('FACT_MANAGE_ST'));
  readonly statut = computed(() => this.detail().ordre.statut);
  readonly is = (s: string) => this.statut() === s;
  /** Le sous-traitant a déjà répondu à un tour : la sous-traitance se refuse, elle ne se supprime plus. */
  readonly hasResponse = computed(() => this.detail().tours.some(t => t.reponse != null));
  /** Libellé de l'étape en cours : jeton « TOUR:n » traduit (« Tour n en cours » ; TOUR:0 = en attente de la
   *  demande du sous-traitant), sinon « En attente : <étape> ». */
  readonly stepLabel = computed(() => {
    this.translate.currentLang();
    const label = this.detail().ordre.currentStepLabel;
    if (!label) return null;
    const m = /^TOUR:(\d+)$/.exec(label);
    if (m?.[1] === '0') return this.translate.instant('SUBCONTRACTING.NEGO.WAITING_REQUEST');
    return m ? this.translate.instant('SUBCONTRACTING.NEGO.STEP', { n: m[1] })
             : this.translate.instant('SUBCONTRACTING.WF.STEP_WAITING', { label });
  });

  /** Frise d'avancement (Négociation → Contrat → Exécution → Clôture) : index de l'étape en cours
   *  selon le statut ; -1 = pas de frise (sous-traitance refusée). 4 = tout est terminé (clôturée). */
  readonly friseIndex = computed(() => {
    switch (this.statut()) {
      case 'BROUILLON': case 'VALIDATION_INITIALE': case 'EN_NEGOCIATION': return 0;
      case 'VALIDATION_FINALE': case 'CONTRAT_EN_ATTENTE': return 1;
      case 'ACTIVE': case 'SUSPENDUE': return 2;
      case 'CLOTUREE': return 4;
      default: return -1;
    }
  });

  /** Champ « Étape » des détails du lot (remplace la carte Progression, 2026-12-15) : l'étape en
   *  cours (Négociation, Contrat…) et, dessous, l'étape réelle ou le statut. Refusée : le statut seul. */
  readonly stepInfo = computed(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const idx = this.friseIndex();
    const statut = t('SUBCONTRACTING.WF.STATUT.' + this.statut());
    if (idx < 0) return { title: statut, sub: null as string | null };
    const keys = ['NEGOCIATION', 'CONTRAT', 'EXECUTION', 'CLOTURE'];
    return {
      title: t('SUBCONTRACTING.WF.FRISE.' + keys[Math.min(idx, 3)]),
      sub: idx > 3 ? t('SUBCONTRACTING.WF.FRISE.DONE') : (this.stepLabel() ?? statut),
    };
  });

  /** Étapes de la frise : la ligne sous l'étape en cours reprend l'étape réelle (« Tour 1 en cours »,
   *  « En attente : … ») ou, à défaut, le statut (Validation finale, Suspendue…). */
  readonly friseSteps = computed<StepperStep[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const idx = this.friseIndex();
    // Sous l'étape en cours : l'étape réelle (« Tour 1 en cours », « En attente : … ») ou le statut.
    const current = this.stepLabel() ?? t('SUBCONTRACTING.WF.STATUT.' + this.statut());
    return ['NEGOCIATION', 'CONTRAT', 'EXECUTION', 'CLOTURE'].map((k, i) => ({
      title: t('SUBCONTRACTING.WF.FRISE.' + k),
      subtitle: i === idx ? current : i < idx ? t('SUBCONTRACTING.WF.FRISE.DONE') : undefined,
      completed: i < idx,
      disabled: i > idx,
    }));
  });

  /** Dernier montant avancé par une partie : son offre quand elle ouvre le tour, sa contre-proposition
   *  quand elle répond. Tours dans l'ordre ; null si la partie n'a rien proposé. */
  private lastAmount(party: 'SOUS_TRAITANT' | 'ARX', first = false): number | null {
    let found: number | null = null;
    for (const t of [...this.detail().tours].sort((x, y) => x.numero - y.numero)) {
      const amt = t.initiateur === party ? t.offreMontant
        : t.reponse === 'CONTRE_PROPOSE' ? t.contreMontant : null;
      if (amt != null) { found = amt; if (first) break; }
    }
    return found;
  }

  /** Cartes KPI (daf-metric-card, comme en haut de la fiche affaire), selon l'avancement :
   *  négociation (ou refus) = demandé / proposition ARX / écart / tour ; contrat = retenu / demande
   *  initiale / écart négocié / tours ; exécution et clôture = retenu / réalisé / reste / consommation. */
  readonly kpis = computed<{ label: string; value: string; delta: MetricDelta | null; options: MetricCardOptions }[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant('SUBCONTRACTING.WF.OST_KPI.' + k);
    const { ordre: o, tours } = this.detail();
    // Devise d'affichage : montants négociés et budget = soldes, au taux de fin du mois en cours
    // (comme la colonne « Retenu » de la liste) ; réalisé = celui de la liste (coût par coût au
    // taux de son mois), sinon converti au taux moyen du mois en cours.
    const target = this.display.selectedCurrency();
    const amt = (v: number | null | undefined) => (v == null ? '—' : this.currency.transform(v, o.devise, 'stock'));
    const row = this.listOrdre();
    const fromList = row?.id === o.id && row.montantRealiseAffaireCcy != null
      && (row.convertedCurrency ?? '').toUpperCase() === target.toUpperCase();
    const realise = fromList ? row!.montantRealiseAffaireCcy! : this.rates.convert(o.montantRealise, o.devise, target);
    const realiseApprox = fromList ? !!row!.fxApproximate
      : o.devise.toUpperCase() !== target.toUpperCase() && (this.rates.needsFallbackRate(o.devise) || this.rates.needsFallbackRate(target));
    const budgetApprox = o.devise.toUpperCase() !== target.toUpperCase()
      && (this.rates.needsFallbackRate(o.devise, 'stock') || this.rates.needsFallbackRate(target, 'stock'));
    const inTarget = (v: number, approx: boolean) => this.currency.transform(v, target, undefined, approx);
    const gap = (to: number | null, from: number | null) => {
      if (to == null || !from) return '—';
      const pct = (to - from) * 100 / from;
      return (pct > 0 ? '+' : pct < 0 ? '−' : '') + fmtPct(Math.abs(pct));
    };
    const kpi = (key: string, value: string, icon: string, tone: string, extra: Partial<MetricCardOptions> = {}, delta: MetricDelta | null = null) =>
      ({ label: t(key), value, delta, options: { icon, iconColor: 'text-' + tone, iconBg: 'bg-' + tone + '/10', help: t(key + '_HELP'), ...extra } });
    const idx = this.friseIndex();
    if (idx < 1) {
      const st = this.lastAmount('SOUS_TRAITANT') ?? o.montantPropose;
      const arx = this.lastAmount('ARX');
      const last = tours.reduce<typeof tours[number] | null>((m, x) => (!m || x.numero > m.numero ? x : m), null);
      const open = !!last && last.issue === 'EN_COURS' && this.is('EN_NEGOCIATION');
      return [
        kpi('DEMANDE', amt(st), 'request_quote', 'primary'),
        kpi('ARX', amt(arx), 'handshake', 'teal'),
        kpi('ECART', gap(arx, st), 'compare_arrows', 'warning', { valueColor: 'text-warning' }),
        kpi('TOUR', last ? String(last.numero) : '—', 'forum', 'secondary', {},
            last ? { value: t(open ? 'TOUR_OPEN' : 'TOUR_CLOSED'), direction: 'neutral' } : null),
      ];
    }
    if (idx === 1) {
      return [
        kpi('RETENU', amt(o.montantBudget), 'task_alt', 'teal', { valueColor: 'text-teal' }),
        kpi('DEMANDE_INIT', amt(this.lastAmount('SOUS_TRAITANT', true) ?? o.montantPropose), 'request_quote', 'primary'),
        kpi('ECART_NEGO', gap(o.montantBudget, this.lastAmount('SOUS_TRAITANT', true) ?? o.montantPropose), 'compare_arrows', 'warning', { valueColor: 'text-warning' }),
        kpi('TOURS', String(tours.length), 'forum', 'secondary'),
      ];
    }
    const reste = this.rates.convert(o.montantBudget, o.devise, target, 'stock') - realise;
    return [
      kpi('RETENU', amt(o.montantBudget), 'task_alt', 'teal', { valueColor: 'text-teal' }),
      kpi('REALISE', inTarget(realise, realiseApprox), 'receipt_long', 'secondary'),
      kpi('RESTE', inTarget(reste, realiseApprox || budgetApprox), 'pending_actions', reste < 0 ? 'error' : 'warning', reste < 0 ? { valueColor: 'text-error' } : {}),
      kpi('CONSO', o.montantBudget ? fmtPct(o.montantRealise * 100 / o.montantBudget) : '—', 'donut_large', 'primary'),
    ];
  });

  readonly friseConfig = computed<StepperConfig>(() => {
    this.translate.currentLang();
    return { chrome: 'header-only', clickableSteps: true, labelDensity: 'quiet',
             stepperLabel: this.translate.instant('SUBCONTRACTING.WF.FRISE.LABEL') };
  });

  /** « décembre 2026 » pour un mois entier, sinon « jj/mm/aaaa → jj/mm/aaaa ». */
  readonly periodText = computed(() => {
    const { dateDebut, dateFin } = this.detail().ordre;
    const day = (v: string) => `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}`;
    return ostPeriodText(dateDebut, dateFin, this.translate.currentLang(), day);
  });

  /** Durée de la période en jours, bornes comprises (null si une date manque). */
  readonly periodDays = computed(() => {
    const { dateDebut, dateFin } = this.detail().ordre;
    if (!dateDebut || !dateFin) return null;
    const ms = new Date(dateFin).getTime() - new Date(dateDebut).getTime();
    return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 86_400_000) + 1 : null;
  });

  /** Part de la période déjà écoulée (0 à 100), bornes comprises ; null si une date manque. */
  readonly elapsedPct = computed(() => {
    const days = this.periodDays();
    const debut = this.detail().ordre.dateDebut;
    if (!days || !debut) return null;
    const done = Math.floor((Date.now() - new Date(debut).getTime()) / 86_400_000) + 1;
    return Math.min(100, Math.max(0, Math.round(done / days * 100)));
  });

  /** Étape en cours (0 à 3) ; une sous-traitance refusée reste sur la négociation. */
  readonly currentStep = computed(() => Math.min(Math.max(this.friseIndex(), 0), 3));
  /** Étape affichée dans la colonne principale : l'étape en cours, ou une étape passée cliquée dans la
   *  frise. Revient à l'étape en cours quand le détail change (autre sous-traitance, nouveau statut). */
  readonly shownStep = linkedSignal(() => this.currentStep());
  showStep(i: number): void {
    if (i > Math.max(this.friseIndex(), 0)) return;
    this.shownStep.set(Math.min(i, 3));
    // Frise → onglet : « Clôture » ouvre l'onglet clôture, « Exécution » le budget.
    if (i >= 3 && this.execTabs().some(t => t.id === 'cloture')) this.execTab.set('cloture');
    else if (i === 2) this.execTab.set(this.execTabs()[0]?.id ?? '');
  }

  /** Onglets d'exécution / clôture (daf-tabs sous les cartes KPI). */
  readonly execTabs = computed<TabItem[]>(() => {
    this.translate.currentLang();
    if (!(this.is('ACTIVE') || this.is('SUSPENDUE') || this.is('CLOTUREE'))) return [];
    const o = this.detail().ordre;
    const t = (k: string) => this.translate.instant(k);
    return [
      ...(this.is('CLOTUREE') ? [{ id: 'cloture', label: t('SUBCONTRACTING.WF.FRISE.CLOTURE'), icon: 'lock' }] : []),
      // Onglet « Budget » retiré le 2026-12-15 : ses chiffres sont déjà dans les cartes KPI.
      ...(o.typeContrat === 'REGIE' || o.typeContrat === 'LIVRABLE'
        ? [{ id: 'tarifs', label: t('SUBCONTRACTING.TARIF.TITLE_' + o.typeContrat), icon: 'tune' }] : []),
      { id: 'situations', label: t('SUBCONTRACTING.SIT.TITLE'), icon: 'receipt_long' },
    ];
  });
  /** Onglet actif : gardé tant qu'il existe (une action qui recharge le détail ne le change pas),
   *  sinon le premier (clôture si la sous-traitance est clôturée). */
  readonly execTab = linkedSignal<string, string>({
    source: () => this.execTabs().map(x => x.id).join(','),
    computation: (ids, prev) => {
      const list = ids.split(',');
      return prev && list.includes(prev.value) ? prev.value : list[0] ?? '';
    },
  });

  /** Périmètre du lot, replié par défaut dans la colonne de gauche. */
  readonly scopeOpen = signal(false);

  /** Le bouton « Historique de la négociation » est dans la barre du haut ; le tiroir reste dans la section. */
  private readonly nego = viewChild<OstNegociationSectionComponent>('nego');
  openNegoHistory(): void { this.nego()?.historyOpen.set(true); }

  /** Menu ⋮ de la carte du lot (2026-12-15) : remplace la barre de boutons du haut — historique de
   *  la négociation puis les actions du statut (modifier, suspendre, réactiver, clôturer, supprimer). */
  readonly menuItems = computed<ActionMenuItem[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const items: ActionMenuItem[] = [];
    if (this.detail().tours.length || this.negoCircuits().length)
      items.push({ id: 'history', icon: 'history', label: t('SUBCONTRACTING.NEGO.HISTORY') });
    if (this.canChangeContact() && !this.editingContact()) {
      const has = !!this.detail().ordre.contactName;
      items.push({ id: 'change-contact', icon: has ? 'edit' : 'person_add',
        label: t(has ? 'SUBCONTRACTING.WF.META.CHANGE' : 'SUBCONTRACTING.WF.META.ADD_CONTACT') });
    }
    if (this.canManage()) {
      const busy = this.busy();
      if (this.is('EN_NEGOCIATION')) items.push({ id: 'edit', icon: 'edit', label: t('SUBCONTRACTING.OST.EDIT') });
      if (this.is('ACTIVE')) items.push({ id: 'suspend', icon: 'pause_circle', label: t('SUBCONTRACTING.WF.ACTION.SUSPEND'), disabled: busy });
      if (this.is('SUSPENDUE')) items.push({ id: 'reactivate', icon: 'play_circle', label: t('SUBCONTRACTING.WF.ACTION.REACTIVATE'), disabled: busy });
      if (this.is('ACTIVE') || this.is('SUSPENDUE')) items.push({ id: 'close', icon: 'task_alt', label: t('SUBCONTRACTING.WF.ACTION.CLOSE'), disabled: busy });
      if ((this.is('EN_NEGOCIATION') && !this.hasResponse()) || this.is('REFUSEE'))
        items.push({ id: 'delete', icon: 'delete', label: t('SUBCONTRACTING.WF.ACTION.DELETE'), variant: 'danger' });
    }
    return items;
  });
  /** Ids du menu, posés sur son hôte (data-menu) : les tests y lisent les actions offertes. */
  readonly menuIds = computed(() => this.menuItems().map(i => i.id).join(' '));
  onMenu(id: string): void {
    switch (id) {
      case 'history':    this.openNegoHistory(); break;
      case 'change-contact': this.startContactEdit(); break;
      case 'edit':       this.editRequested.emit(this.detail()); break;
      case 'suspend':    this.status('suspendre'); break;
      case 'reactivate': this.status('reactiver'); break;
      case 'close':      this.status('cloturer'); break;
      case 'delete':     this.open({ kind: 'delete' }); break;
    }
  }

  readonly dialog = signal<Dialog>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  // Pieds des pop-ups (lib) : Annuler, puis l'action principale.
  private readonly dialogButtonsMemo = new ModalButtonsMemo();
  private readonly contactButtonsMemo = new ModalButtonsMemo();
  dialogButtons(): ModalButton[] {
    const t = (k: string) => this.translate.instant(k);
    return this.dialogButtonsMemo.of([
      { label: t('SUBCONTRACTING.WF.ACTION.CANCEL'), variant: 'secondary', action: () => this.dialog.set(null) },
      { label: t('SUBCONTRACTING.WF.ACTION.CONFIRM'), variant: 'primary', icon: 'check',
        disabled: this.busy(), action: () => this.confirm() },
    ]);
  }
  contactButtons(): ModalButton[] {
    const t = (k: string) => this.translate.instant(k);
    return this.contactButtonsMemo.of([
      { label: t('SUBCONTRACTING.WF.ACTION.CANCEL'), variant: 'secondary', action: () => this.editingContact.set(false) },
      { label: t('SUBCONTRACTING.WF.ACTION.SAVE'), variant: 'primary', icon: 'check',
        disabled: this.busy(), action: () => this.saveContact() },
    ]);
  }

  // champs des dialogues
  comment = '';
  /** Refus d'un circuit NEGOCIATION : contre-proposition d'ARX. */
  newAmount = 0;
  contratDescription = '';
  readonly contratFiles = signal<UploadedFile[]>([]);
  /** 10 Mo : limite du serveur (RG_ST_CONTRAT_SIZE). */
  readonly uploadConfig: FileUploadConfig = { accept: '.pdf,.doc,.docx,.png,.jpg,.jpeg', multiple: false, maxSizeMb: 10 };

  open(d: Dialog): void {
    this.comment = '';
    this.newAmount = 0;
    this.error.set(null);
    this.dialog.set(d);
  }

  confirm(): void {
    const d = this.dialog();
    if (!d) return;
    switch (d.kind) {
      case 'approve': return this.run(this.wf.approve(this.id(), d.stepId, this.comment.trim() || null));
      case 'reject':
        if (d.nego) {
          if (!(Number(this.newAmount) > 0)) { this.error.set(this.translate.instant('SUBCONTRACTING.WF.ERR.RG_ST_NOUVEAU_MONTANT')); return; }
          return this.run(this.wf.reject(this.id(), d.stepId, this.comment.trim() || null, Number(this.newAmount)));
        }
        if (!this.comment.trim()) { this.error.set(this.translate.instant('SUBCONTRACTING.WF.ERR.RG_ST_REFUS_MOTIF')); return; }
        return this.run(this.wf.reject(this.id(), d.stepId, this.comment.trim()));
      case 'delete':
        this.busy.set(true);
        this.error.set(null);
        this.wf.remove(this.id()).subscribe({
          next: () => { this.busy.set(false); this.dialog.set(null); this.changed.emit(null); },
          error: e => this.fail(e),
        });
    }
  }

  /** Circuits NEGOCIATION : affichés dans le fil de la négociation, pas dans le bloc « Circuit ». */
  readonly negoCircuits = computed(() => this.detail().circuits.filter(c => c.phase === 'NEGOCIATION'));
  readonly otherCircuits = computed(() => this.detail().circuits.filter(c => c.phase !== 'NEGOCIATION'));
  /** Le dialogue porte sur une étape d'un circuit NEGOCIATION : il s'ouvre en pop-up. */
  readonly negoDialog = computed(() => {
    const d = this.dialog();
    if (!d || d.kind === 'delete') return false;
    return this.negoCircuits().some(c => c.steps.some(s => s.id === d.stepId));
  });

  /** Valider / refuser une étape de négociation depuis la carte « À faire maintenant ». */
  onStepDecision(e: StepDecision): void {
    this.open(e.kind === 'approve' ? { kind: 'approve', stepId: e.stepId }
                                   : { kind: 'reject', stepId: e.stepId, nego: true, devise: e.devise });
  }

  /** Un tour de négociation a changé : nouvelle version du détail à afficher. */
  onNegoChanged(d: OstDetailDto): void { this.changed.emit(d); }

  /** « Validation initiale », « Avenant n°2 »… */
  circuitLabel(c: StCircuitDto): string { return stCircuitLabel(this.translate, c); }

  /** Contrat non bloquant : active la sous-traitance sans contrat (il se joint ensuite à cette étape). */
  activateWithoutContract(): void {
    this.run(this.wf.activateWithoutContract(this.id()));
  }

  attachContract(): void {
    const f = this.contratFiles().find(x => !x.error)?.file;
    if (!f || !this.contratDescription.trim()) return;
    this.run(this.wf.attachContract(this.id(), this.contratDescription.trim(), f), () => {
      this.contratDescription = '';
      this.contratFiles.set([]);
    });
  }

  download(): void {
    const c = this.detail().contrat;
    if (!c) return;
    this.wf.downloadContract(this.id()).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = c.fileName; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
      },
      error: e => this.fail(e),
    });
  }

  status(action: 'suspendre' | 'reactiver' | 'cloturer'): void { this.run(this.wf.changeStatus(this.id(), action)); }

  // ── Contact désigné (V151) : modifiable à tout moment sauf sous-traitance terminée ──
  readonly editingContact = signal(false);
  readonly contactChoices = signal<StContactDto[]>([]);
  contactChoice: number | null = null;
  /** « Aucun contact » (valeur vide) puis les contacts actifs du sous-traitant. */
  readonly contactOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return [
      { value: '', label: this.translate.instant('SUBCONTRACTING.WF.CONTACT.NONE') },
      ...this.contactChoices().map(c => ({ value: String(c.id), label: c.fullName + (c.fonction ? ' · ' + c.fonction : '') })),
    ];
  });

  onContactChoice(values: string[]): void { this.contactChoice = values[0] ? Number(values[0]) : null; }

  canChangeContact(): boolean {
    const s = this.detail().ordre.statut;
    return this.canManage() && s !== 'CLOTUREE' && s !== 'REFUSEE';
  }

  startContactEdit(): void {
    const o = this.detail().ordre;
    this.contactChoice = o.contactId ?? null;
    this.contactChoices.set([]);
    this.editingContact.set(true);
    this.contactSvc.list(o.sousTraitantId).subscribe({
      next: l => { if (this.detail().ordre.id === o.id) this.contactChoices.set(l); },
      error: e => this.fail(e),
    });
  }

  saveContact(): void {
    this.run(this.wf.changeContact(this.id(), this.contactChoice), () => this.editingContact.set(false));
  }

  private id(): number { return this.detail().ordre.id; }

  private run(obs: Observable<OstDetailDto>, after?: () => void): void {
    this.busy.set(true);
    this.error.set(null);
    obs.subscribe({
      next: d => { this.busy.set(false); this.dialog.set(null); after?.(); this.changed.emit(d); },
      error: e => this.fail(e),
    });
  }

  /** 422 → libellé de la règle (`rule`) s'il existe, sinon `detail` ; 403 → accès refusé. */
  private fail(e: unknown): void {
    this.busy.set(false);
    const { key, detail } = StWorkflowService.errorKey(e);
    const translated = key ? this.translate.instant(key) : null;
    if (translated && translated !== key) { this.error.set(translated); return; }
    const status = (e as { status?: number })?.status;
    this.error.set(status === 403 ? this.translate.instant('ERRORS.FORBIDDEN')
      : detail || this.translate.instant('ERRORS.SERVER'));
  }
}
