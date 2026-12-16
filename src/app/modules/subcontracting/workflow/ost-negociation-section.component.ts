import { afterNextRender, Component, computed, DestroyRef, ElementRef, inject, input, output, signal, viewChild } from '@angular/core';
import { Observable } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  BadgeVariant, ButtonComponent, DrawerComponent, SectionCardComponent, DrawerConfig, FormFieldComponent, SelectComponent, SelectOption,
  ModalButton, MultiDatePickerComponent,
} from '@khalilrebhiitec/daf360';
import { ModalButtonsMemo } from '../../../shared/modal-buttons';
import { IsoDateCache, isoOf } from '../../../shared/iso-date';
import { DafModalComponent } from '../../../shared/daf-modal.component';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { HistoryEntry, HistoryExportRow, HistoryTableComponent } from '../../../shared/history/history-table.component';
import { ExportService } from '../../../core/export.service';
import { StWorkflowService } from '../st-workflow.service';
import { stErrorText } from '../st-error';
import { stCircuitLabel } from '../subcontracting-display';
import {
  fmtAmt, OstDetailDto, StCanal, StCircuitDto, StNegociationTourDto, StPartie, StStepDto,
} from '../subcontracting.model';

/** Actions saisies dans la fiche. Chaque proposition du sous-traitant part en validation (circuit
 *  NEGOCIATION) : ARX répond par ses valideurs (boutons Valider / Refuser de la carte « À faire
 *  maintenant », traités par le panneau). Restent :
 *  - `first-request` : demande du sous-traitant quand aucun tour n'est en cours ;
 *  - après la contre-proposition d'un valideur : le sous-traitant accepte (`counter-accept`), refuse
 *    définitivement (`counter-refuse`) ou contre-propose par une nouvelle demande (`relaunch-st`) ;
 *  - tour ARX repris (données antérieures) : le sous-traitant accepte / refuse (`resp-*`). */
export type TourAction = 'first-request' | 'resp-accept' | 'resp-refuse' | 'counter-accept' | 'counter-refuse' | 'relaunch-st';

/** État du tour en cours, pour l'affichage et les actions possibles. */
export type TourState = 'EN_VALIDATION' | 'ATTENTE_ST' | 'ARX_SANS_REPONSE' | null;

/** Décision sur une étape d'un circuit NEGOCIATION : le dialogue est tenu par le panneau. */
export interface StepDecision { kind: 'approve' | 'reject'; stepId: number; devise: string; }

/** Négociation : carte « À faire maintenant » (la seule action attendue, avec son formulaire), puis
 *  le bouton « Historique de la négociation » qui ouvre le fil d'activité dans un tiroir (comme l'Activité de l'affaire).
 *  Confirmation en ligne (pas de confirm() natif : bloqué dans l'iframe MFE). */
@Component({
  selector: 'app-ost-negociation-section',
  imports: [TranslatePipe, DisplayCurrencyPipe, ButtonComponent, SectionCardComponent, FormFieldComponent, SelectComponent, DrawerComponent, DafModalComponent, HistoryTableComponent,
            MultiDatePickerComponent],
  templateUrl: './ost-negociation-section.component.html',
})
export class OstNegociationSectionComponent {
  readonly ordreId = input.required<number>();
  readonly devise = input.required<string>();
  readonly tours = input.required<StNegociationTourDto[]>();
  /** Circuits NEGOCIATION de la sous-traitance (un par proposition du sous-traitant). */
  readonly circuits = input<StCircuitDto[]>([]);
  /** Étape que l'utilisateur peut valider / refuser (toutes phases confondues). */
  readonly actionableStepId = input<number | null>(null);
  /** La sous-traitance est EN_NEGOCIATION : le tour en cours est actionnable. */
  readonly negotiating = input<boolean>(false);
  readonly canManage = input<boolean>(false);
  /** Carte affichée (étape Négociation visible dans le détail) ; sinon seul le tiroir de l'historique reste. */
  readonly showCard = input<boolean>(true);
  /** Négociation terminée : nombre de tours et montant retenu du dernier tour accepté. */
  readonly recap = computed(() => {
    const tours = this.tours();
    const kept = [...tours].reverse().find(t => t.montantRetenu != null)?.montantRetenu ?? null;
    return { n: tours.length, kept };
  });
  /** Référence de la sous-traitance (nom du fichier exporté). */
  readonly reference = input<string | null>(null);
  readonly changed = output<OstDetailDto>();
  readonly stepDecision = output<StepDecision>();

  private readonly wf = inject(StWorkflowService);
  private readonly translate = inject(TranslateService);
  private readonly exportSvc = inject(ExportService);
  readonly fmtAmt = fmtAmt;

  readonly current = computed(() => this.tours().find(t => t.issue === 'EN_COURS') ?? null);
  /** EN_VALIDATION : proposition du sous-traitant chez les valideurs ; ATTENTE_ST : contre-proposition
   *  (d'un valideur, ou du sous-traitant sur un tour ARX repris) à laquelle donner suite ;
   *  ARX_SANS_REPONSE : tour ARX repris sans réponse du sous-traitant. */
  readonly state = computed<TourState>(() => this.stateOf(this.current()));
  readonly action = signal<TourAction | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  /** Étape d'un circuit NEGOCIATION sur laquelle l'utilisateur doit décider. */
  readonly pendingStep = computed<{ circuit: StCircuitDto; step: StStepDto } | null>(() => {
    const id = this.actionableStepId();
    if (id == null) return null;
    for (const circuit of this.circuits()) {
      const step = circuit.steps.find(s => s.id === id);
      if (step) return { circuit, step };
    }
    return null;
  });

  /** Étape en attente dans la validation du tour en cours (chez un autre valideur). */
  readonly waitingStep = computed<StStepDto | null>(() => {
    const t = this.current();
    if (!t) return null;
    const c = this.circuits().find(x => x.tourId === t.id && x.statut === 'EN_COURS');
    return c?.steps.find(s => s.statut === 'EN_ATTENTE') ?? null;
  });

  /** La carte « À faire maintenant » : une décision à prendre, ou la négociation en cours (tour ouvert ou à ouvrir). */
  readonly showNext = computed(() => !!this.pendingStep() || this.negotiating());

  /** Aucun tour ni circuit : rien à raconter. */
  readonly noHistory = computed(() => !this.tours().length && !this.circuits().length);

  form: { montant: number; date: string; canal: StCanal | null; commentaire: string } = this.blankForm();

  readonly canalOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return [{ value: '', label: '—' },
      ...(['EMAIL', 'TELEPHONE', 'AUTRE'] as const).map(v => ({ value: v, label: this.translate.instant('SUBCONTRACTING.WF.CANAL.' + v) }))];
  });

  // ── Historique (tiroir « Historique de la négociation », comme l'Activité de l'affaire) ──

  /** Tiroir de l'historique, ouvert par le bouton à droite du titre. */
  readonly historyOpen = signal(false);

  /** Clé de l'explication affichée dans la bulle d'aide, selon ce qui est attendu. */
  readonly helpKey = computed(() => {
    if (this.pendingStep()) return 'SUBCONTRACTING.NEGO.NEXT.HELP.DECIDE';
    if (!this.current()) return 'SUBCONTRACTING.NEGO.NEXT.HELP.WAITING';
    return 'SUBCONTRACTING.NEGO.NEXT.HELP.' + this.state();
  });

  /** Titre de la carte : « Négociation · Tour n ». */
  readonly cardTitle = computed(() => {
    this.translate.currentLang();
    const n = this.pendingStep()?.circuit.tourNumero ?? this.current()?.numero;
    const title = this.translate.instant('SUBCONTRACTING.WF.SECTION.NEGO');
    return n ? title + ' · ' + this.translate.instant('SUBCONTRACTING.NEGO.TOUR_N', { n }) : title;
  });

  /** Consigne sous le titre de la carte, selon ce qui est attendu. */
  readonly subKey = computed(() => {
    if (this.pendingStep()) return 'SUBCONTRACTING.NEGO.NEXT.SUB.DECIDE';
    if (!this.current()) return this.negotiating() ? 'SUBCONTRACTING.NEGO.NEXT.SUB.WAITING' : 'SUBCONTRACTING.NEGO.NEXT.SUB.EMPTY';
    return 'SUBCONTRACTING.NEGO.NEXT.SUB.' + this.state();
  });

  /** Le tiroir vit sous <body> : dans le panneau, un parent le confinait (fond partiel, tiroir hors
   *  champ). Déplacé à la racine, il couvre toute la fenêtre comme « Activité de l'affaire ».
   *  Les liaisons Angular suivent le nœud déplacé ; il est retiré à la destruction. */
  private readonly historyHost = viewChild<ElementRef<HTMLElement>>('historyHost');
  private readonly portal = (() => {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const el = this.historyHost()?.nativeElement;
      if (el && typeof document !== 'undefined') document.body.appendChild(el);
    });
    destroyRef.onDestroy(() => this.historyHost()?.nativeElement.remove());
    return true;
  })();
  readonly historyConfig = computed<DrawerConfig>(() => {
    this.translate.currentLang();
    return {
      title: this.translate.instant('SUBCONTRACTING.NEGO.HISTORY'),
      icon: 'history',
      side: 'right',
      width: '760px',
      closeLabel: this.translate.instant('SUBCONTRACTING.NEGO.HISTORY'),
      showToggle: false,
    };
  });

  readonly categoryBadges: Record<string, BadgeVariant> = {
    PROPOSITION: 'primary', VALIDATION: 'info', REPONSE: 'warning', DECISION: 'success',
  };
  readonly categoryOrder = ['PROPOSITION', 'VALIDATION', 'REPONSE', 'DECISION'];
  readonly exporter = (rows: HistoryExportRow[]) => this.exportSvc.ordreNegociation(this.ordreId(), rows);
  readonly exportFileName = computed(() => `Negociation_${this.reference() ?? this.ordreId()}.xlsx`);

  /** Le fil du tiroir : chaque fait de la négociation (offre, décision d'un valideur, réponse,
   *  suite donnée, montant retenu) au format du composant partagé `app-history-table`.
   *  Les ids suivent ceux que le serveur reconnaît à l'export (`tour-<id>-…`, `step-<id>`). */
  readonly historyEntries = computed<HistoryEntry[]>(() => {
    this.translate.currentLang();
    const tr = (k: string) => this.translate.instant(k);
    const d = this.devise();
    const canal = (c: StCanal | null) => (c ? tr('SUBCONTRACTING.WF.CANAL.' + c) : null);
    const day = (v: string | null) => (v ? v.slice(8, 10) + '/' + v.slice(5, 7) + '/' + v.slice(0, 4) : null);
    const ch = (field: string, after: string | number | null | undefined) =>
      after == null || after === '' ? [] : [{ field, before: null, after: String(after) }];
    const out: HistoryEntry[] = [];
    const tourRef = new Map<number, string>();

    for (const t of this.tours()) {
      const ref = tr('SUBCONTRACTING.NEGO.TOUR_N').replace('{{n}}', String(t.numero));
      tourRef.set(t.id, ref);
      out.push({
        id: `tour-${t.id}-offre`, category: 'PROPOSITION', eventType: 'OFFRE_' + t.initiateur,
        performedAt: t.offreAt ?? t.offreDate, userId: null, userName: t.offreParName, reference: ref,
        comment: t.offreCommentaire,
        changes: [...ch('montant', fmtAmt(t.offreMontant, d)), ...ch('dateOffre', day(t.offreDate)), ...ch('canal', canal(t.offreCanal))],
      });
      if (t.reponse) {
        const gap = this.ecart(t);
        out.push({
          id: `tour-${t.id}-reponse`, category: 'REPONSE', eventType: 'REPONSE_' + t.reponse,
          performedAt: t.reponseAt ?? t.reponseDate ?? t.offreAt, userId: null, userName: t.reponseParName, reference: ref,
          comment: t.reponseCommentaire,
          changes: [...ch('partie', tr('SUBCONTRACTING.NEGO.PARTIE.' + this.other(t.initiateur))),
                    ...ch('contreMontant', t.contreMontant != null ? fmtAmt(t.contreMontant, d) : null),
                    ...ch('ecart', gap != null ? (gap > 0 ? '+' : gap < 0 ? '−' : '') + fmtAmt(Math.abs(gap), d) : null),
                    ...ch('dateReponse', day(t.reponseDate)), ...ch('canal', canal(t.reponseCanal))],
        });
      }
      if (t.decision) {
        const rel = this.relancePar(t);
        out.push({
          id: `tour-${t.id}-decision`, category: 'DECISION',
          eventType: rel ? 'RELANCE_' + rel : 'DECISION_' + t.decision,
          performedAt: t.decisionAt ?? t.reponseAt ?? t.offreAt, userId: null, userName: t.decisionParName, reference: ref,
          comment: t.decisionCommentaire, changes: [],
        });
      }
      if (t.montantRetenu != null) {
        out.push({
          id: `tour-${t.id}-retenu`, category: 'DECISION', eventType: 'RETENU',
          performedAt: t.decisionAt ?? t.reponseAt ?? t.offreAt, userId: null, userName: t.decisionParName ?? t.reponseParName,
          reference: ref, comment: null, changes: ch('montantRetenu', fmtAmt(t.montantRetenu, d)),
        });
      }
    }
    // Décisions des valideurs (étapes traitées des circuits NEGOCIATION).
    for (const c of this.circuits()) {
      const ref = (c.tourId != null ? tourRef.get(c.tourId) : null) ?? stCircuitLabel(this.translate, c);
      for (const s of c.steps) {
        if (s.statut === 'EN_ATTENTE' || !s.actedAt) continue;
        out.push({
          id: `step-${s.id}`, category: 'VALIDATION', eventType: 'STEP_' + s.statut,
          performedAt: s.actedAt, userId: s.acteurId, userName: s.acteurName, reference: ref, comment: s.commentaire,
          changes: [...ch('role', s.roleCode), ...ch('etape', s.stepOrder), ...ch('montant', fmtAmt(c.montant, c.devise))],
        });
      }
    }
    return out.sort((a, b) => (b.performedAt ?? '').localeCompare(a.performedAt ?? ''));
  });

  // ── Tours ────────────────────────────────────────────────────

  /** L'autre partie : celle qui répond à la proposition de `p`. */
  other(p: StPartie): StPartie { return p === 'ARX' ? 'SOUS_TRAITANT' : 'ARX'; }

  stateOf(t: StNegociationTourDto | null): TourState {
    if (!t || t.issue !== 'EN_COURS') return null;
    if (t.reponse === 'CONTRE_PROPOSE') return t.decision ? null : 'ATTENTE_ST';
    if (t.reponse) return null;
    return t.initiateur === 'SOUS_TRAITANT' ? 'EN_VALIDATION' : 'ARX_SANS_REPONSE';
  }

  /** Qui a relancé le tour `t` : l'initiateur du tour suivant. */
  relancePar(t: StNegociationTourDto): StPartie | null {
    return t.decision === 'RELANCE' ? (this.tours().find(x => x.numero === t.numero + 1)?.initiateur ?? null) : null;
  }

  /** Contre-proposition − proposition ; null sans contre-proposition. */
  ecart(t: StNegociationTourDto): number | null { return t.contreMontant == null ? null : t.contreMontant - t.offreMontant; }
  asStr(v: unknown): string { return v == null ? '' : String(v); }
  asNum(v: unknown): number { const n = Number(v); return Number.isFinite(n) ? n : 0; }
  onCanal(values: string[]): void { this.form.canal = (values[0] || null) as StCanal | null; }

  /** Valider / refuser l'étape en attente : la pop-up de décision est tenue par le panneau. */
  decide(kind: 'approve' | 'reject'): void {
    const p = this.pendingStep();
    if (!p) return;
    this.cancel();
    this.stepDecision.emit({ kind, stepId: p.step.id, devise: p.circuit.devise });
  }

  open(a: TourAction): void {
    this.error.set(null);
    this.form = this.blankForm();
    this.action.set(a);
  }

  /** Date du tour pour le calendrier de la lib (même objet pour la même date). */
  readonly dates = new IsoDateCache();
  readonly isoOf = isoOf;

  cancel(): void { this.action.set(null); this.error.set(null); }

  /** Pied de la pop-up (lib) : Annuler, puis Confirmer. */
  private readonly actionButtonsMemo = new ModalButtonsMemo();
  actionButtons(): ModalButton[] {
    const t = (k: string) => this.translate.instant(k);
    return this.actionButtonsMemo.of([
      { label: t('SUBCONTRACTING.WF.ACTION.CANCEL'), variant: 'secondary', action: () => this.cancel() },
      { label: t('SUBCONTRACTING.NEGO.CONFIRM'), variant: 'primary', icon: 'check',
        disabled: this.busy(), action: () => this.confirm() },
    ]);
  }

  /** Icône de la pop-up de saisie. */
  actionIcon(a: TourAction): string {
    return ({
      'first-request': 'request_quote', 'relaunch-st': 'sync_alt', 'counter-accept': 'handshake',
      'resp-accept': 'handshake', 'counter-refuse': 'block', 'resp-refuse': 'block',
    } as Record<TourAction, string>)[a];
  }

  /** Clé du titre de la confirmation : précisée par la partie qui agit quand elle varie. */
  dialogKey(a: TourAction): string {
    const t = this.current();
    const base = 'SUBCONTRACTING.NEGO.DIALOG.' + a;
    if (!t) return base;
    if (a === 'counter-accept' || a === 'counter-refuse') return `${base}.${t.initiateur}`;
    return base;
  }

  /** Montant obligatoire : demande du sous-traitant, initiale ou nouvelle (contre-proposition). */
  needsAmount(): boolean { const a = this.action(); return a === 'first-request' || a === 'relaunch-st'; }
  /** Numéro du tour qu'ouvrira la demande (tour suivant le dernier). */
  nextNumero(): number { return this.tours().reduce((m, t) => Math.max(m, t.numero), 0) + 1; }
  /** Date et canal : tout sauf accepter / refuser la contre-proposition (horodatés par le serveur). */
  needsDate(): boolean { const a = this.action(); return a !== null && a !== 'counter-accept' && a !== 'counter-refuse'; }
  /** Refus : la sous-traitance passera REFUSEE. */
  isDanger(): boolean { const a = this.action(); return a === 'resp-refuse' || a === 'counter-refuse'; }

  confirm(): void {
    const t = this.current();
    const a = this.action();
    if (!a || (!t && a !== 'first-request')) return;
    if (this.needsAmount() && !(Number(this.form.montant) > 0)) {
      this.error.set(this.translate.instant('SUBCONTRACTING.NEGO.ERR.AMOUNT')); return;
    }
    if (this.needsDate() && !this.form.date) {
      this.error.set(this.translate.instant('SUBCONTRACTING.NEGO.ERR.DATE')); return;
    }
    // daf-form-field n'a pas d'option max : la date future est refusée ici (le serveur revérifie, RG_ST_TOUR_DATE).
    if (this.needsDate() && this.form.date > this.today()) {
      this.error.set(this.translate.instant('SUBCONTRACTING.NEGO.ERR.DATE_FUTURE')); return;
    }
    const commentaire = this.form.commentaire.trim() || null;
    const offer = { montant: Number(this.form.montant), date: this.form.date, canal: this.form.canal, commentaire };
    const base = { date: this.form.date, canal: this.form.canal, commentaire };
    const id = this.ordreId();
    const tid = t?.id ?? 0;
    const call: Observable<OstDetailDto> =
      a === 'first-request' ? this.wf.openFirstRequest(id, offer)
      : a === 'resp-accept' ? this.wf.respond(id, tid, { reponse: 'ACCEPTE', ...base })
      : a === 'resp-refuse' ? this.wf.respond(id, tid, { reponse: 'REFUSE', ...base })
      : a === 'counter-accept' ? this.wf.decide(id, tid, { decision: 'ACCEPTE', commentaire })
      : a === 'counter-refuse' ? this.wf.decide(id, tid, { decision: 'REFUSE', commentaire })
      : this.wf.decide(id, tid, { decision: 'RELANCE', relancePar: 'SOUS_TRAITANT', commentaire: null, nouvelleOffre: offer });
    this.busy.set(true);
    this.error.set(null);
    call.subscribe({
      next: d => { this.busy.set(false); this.action.set(null); this.changed.emit(d); },
      error: e => { this.busy.set(false); this.error.set(stErrorText(this.translate, e)); },
    });
  }

  /** Date locale du jour, `YYYY-MM-DD`. */
  private today(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  private blankForm() {
    return { montant: 0, date: this.today(), canal: null as StCanal | null, commentaire: '' };
  }
}
