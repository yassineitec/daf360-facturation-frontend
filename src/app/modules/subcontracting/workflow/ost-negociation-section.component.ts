import { Component, computed, inject, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Observable } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { BadgeVariant, ButtonComponent, FormFieldComponent, SelectComponent, SelectOption, StatusBadgeComponent } from '@khalilrebhiitec/daf360';
import { StWorkflowService } from '../st-workflow.service';
import { stErrorText } from '../st-error';
import { fmtAmt, OstDetailDto, StCanal, StNegociationTourDto, StPartie, StTourIssue } from '../subcontracting.model';

/** Actions sur la négociation. Le tour est symétrique : l'initiateur propose, l'autre partie répond
 *  (`resp-*`) ; sur une contre-proposition, l'initiateur accepte / refuse, ou l'une des parties relance. */
export type TourAction = 'first-request' | 'edit-offer' | 'resp-accept' | 'resp-refuse' | 'resp-counter'
  | 'counter-accept' | 'counter-refuse' | 'relaunch-st' | 'relaunch-arx';

/** Négociation par tours : historique (une ligne par tour, détail au clic) + actions du tour en cours.
 *  Sans tour : attente de la demande du sous-traitant (premier montant).
 *  Confirmation en ligne (pas de confirm() natif : bloqué dans l'iframe MFE). */
@Component({
  selector: 'app-ost-negociation-section',
  imports: [DatePipe, TranslatePipe, StatusBadgeComponent, ButtonComponent, FormFieldComponent, SelectComponent],
  templateUrl: './ost-negociation-section.component.html',
})
export class OstNegociationSectionComponent {
  readonly ordreId = input.required<number>();
  readonly devise = input.required<string>();
  readonly tours = input.required<StNegociationTourDto[]>();
  /** La sous-traitance est EN_NEGOCIATION : le tour en cours est actionnable. */
  readonly negotiating = input<boolean>(false);
  readonly canManage = input<boolean>(false);
  readonly changed = output<OstDetailDto>();

  private readonly wf = inject(StWorkflowService);
  private readonly translate = inject(TranslateService);
  readonly fmtAmt = fmtAmt;

  readonly current = computed(() => this.tours().find(t => t.issue === 'EN_COURS') ?? null);
  readonly expanded = signal<number | null>(null);
  readonly action = signal<TourAction | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  form: { montant: number; date: string; canal: StCanal | null; commentaire: string } = this.empty();

  readonly canalOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return [{ value: '', label: '—' },
      ...(['EMAIL', 'TELEPHONE', 'AUTRE'] as const).map(v => ({ value: v, label: this.translate.instant('SUBCONTRACTING.WF.CANAL.' + v) }))];
  });

  /** L'autre partie : celle qui répond à la proposition de `p`. */
  other(p: StPartie): StPartie { return p === 'ARX' ? 'SOUS_TRAITANT' : 'ARX'; }

  /** Qui a relancé le tour `t` : l'initiateur du tour suivant. */
  relancePar(t: StNegociationTourDto): StPartie | null {
    return t.decision === 'RELANCE' ? (this.tours().find(x => x.numero === t.numero + 1)?.initiateur ?? null) : null;
  }

  issueVariant(i: StTourIssue): BadgeVariant {
    return i === 'ACCEPTEE' ? 'success' : i === 'REFUSEE' ? 'danger' : i === 'EN_COURS' ? 'warning' : 'neutral';
  }
  /** Contre-proposition − proposition ; null sans contre-proposition. */
  ecart(t: StNegociationTourDto): number | null { return t.contreMontant == null ? null : t.contreMontant - t.offreMontant; }
  toggle(n: number): void { this.expanded.set(this.expanded() === n ? null : n); }
  /** Espace sur une ligne : bascule le détail sans faire défiler la page. */
  onSpace(e: Event, n: number): void { e.preventDefault(); this.toggle(n); }
  asStr(v: unknown): string { return v == null ? '' : String(v); }
  asNum(v: unknown): number { const n = Number(v); return Number.isFinite(n) ? n : 0; }
  onCanal(values: string[]): void { this.form.canal = (values[0] || null) as StCanal | null; }

  open(a: TourAction): void {
    const t = this.current();
    this.error.set(null);
    this.form = this.empty();
    if (a === 'edit-offer' && t) {
      this.form = { montant: t.offreMontant, date: t.offreDate, canal: t.offreCanal, commentaire: t.offreCommentaire ?? '' };
    }
    if ((a === 'relaunch-st' || a === 'relaunch-arx') && t?.contreMontant != null) this.form.montant = t.contreMontant;
    this.action.set(a);
  }

  cancel(): void { this.action.set(null); this.error.set(null); }

  /** Clé du titre de la confirmation : précisée par la partie qui agit quand elle varie. */
  dialogKey(a: TourAction): string {
    const t = this.current();
    const base = 'SUBCONTRACTING.NEGO.DIALOG.' + a;
    if (!t) return base;
    if (a === 'resp-accept' || a === 'resp-refuse' || a === 'resp-counter') return `${base}.${this.other(t.initiateur)}`;
    if (a === 'counter-accept' || a === 'counter-refuse' || a === 'edit-offer') return `${base}.${t.initiateur}`;
    return base;
  }

  /** Montant obligatoire : demande initiale, modification, contre-proposition, relance. */
  needsAmount(): boolean {
    const a = this.action();
    return a === 'first-request' || a === 'edit-offer' || a === 'resp-counter' || a === 'relaunch-st' || a === 'relaunch-arx';
  }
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
      : a === 'edit-offer' ? this.wf.updateOffer(id, tid, offer)
      : a === 'resp-accept' ? this.wf.respond(id, tid, { reponse: 'ACCEPTE', ...base })
      : a === 'resp-refuse' ? this.wf.respond(id, tid, { reponse: 'REFUSE', ...base })
      : a === 'resp-counter' ? this.wf.respond(id, tid, { reponse: 'CONTRE_PROPOSE', contreMontant: Number(this.form.montant), ...base })
      : a === 'counter-accept' ? this.wf.decide(id, tid, { decision: 'ACCEPTE', commentaire })
      : a === 'counter-refuse' ? this.wf.decide(id, tid, { decision: 'REFUSE', commentaire })
      : this.wf.decide(id, tid, { decision: 'RELANCE', relancePar: a === 'relaunch-st' ? 'SOUS_TRAITANT' : 'ARX',
                                  commentaire: null, nouvelleOffre: offer });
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

  private empty() {
    return { montant: 0, date: this.today(), canal: null as StCanal | null, commentaire: '' };
  }
}
