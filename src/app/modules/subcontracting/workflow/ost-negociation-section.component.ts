import { Component, computed, inject, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Observable } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { BadgeVariant, ButtonComponent, FormFieldComponent, SelectComponent, SelectOption, StatusBadgeComponent } from '@khalilrebhiitec/daf360';
import { StWorkflowService } from '../st-workflow.service';
import { stErrorText } from '../st-error';
import { fmtAmt, OstDetailDto, StCanal, StNegociationTourDto, StTourIssue } from '../subcontracting.model';

export type TourAction = 'edit-offer' | 'st-accept' | 'st-refuse' | 'st-counter' | 'arx-accept' | 'arx-refuse' | 'arx-relaunch';

/** Négociation par tours : historique (une ligne par tour, détail au clic) + actions du tour en cours.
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

  issueVariant(i: StTourIssue): BadgeVariant {
    return i === 'ACCEPTEE' ? 'success' : i === 'REFUSEE' ? 'danger' : i === 'EN_COURS' ? 'warning' : 'neutral';
  }
  /** Contre-proposition − offre ARX ; null sans contre-proposition. */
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
    if (a === 'arx-relaunch' && t?.contreMontant != null) this.form.montant = t.contreMontant;
    this.action.set(a);
  }

  cancel(): void { this.action.set(null); this.error.set(null); }

  /** Montant obligatoire pour modifier l'offre, contre-proposer, relancer. */
  needsAmount(): boolean { const a = this.action(); return a === 'edit-offer' || a === 'st-counter' || a === 'arx-relaunch'; }
  /** Date et canal : tout sauf la décision ARX accepter/refuser (horodatée par le serveur). */
  needsDate(): boolean { const a = this.action(); return a !== null && a !== 'arx-accept' && a !== 'arx-refuse'; }
  /** Refus : la sous-traitance passera REFUSEE. */
  isDanger(): boolean { const a = this.action(); return a === 'st-refuse' || a === 'arx-refuse'; }

  confirm(): void {
    const t = this.current();
    const a = this.action();
    if (!t || !a) return;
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
    const call: Observable<OstDetailDto> =
      a === 'edit-offer' ? this.wf.updateOffer(id, t.id, offer)
      : a === 'st-accept' ? this.wf.respond(id, t.id, { reponse: 'ACCEPTE', ...base })
      : a === 'st-refuse' ? this.wf.respond(id, t.id, { reponse: 'REFUSE', ...base })
      : a === 'st-counter' ? this.wf.respond(id, t.id, { reponse: 'CONTRE_PROPOSE', contreMontant: Number(this.form.montant), ...base })
      : a === 'arx-accept' ? this.wf.decide(id, t.id, { decision: 'ACCEPTE', commentaire })
      : a === 'arx-refuse' ? this.wf.decide(id, t.id, { decision: 'REFUSE', commentaire })
      : this.wf.decide(id, t.id, { decision: 'RELANCE', commentaire: null, nouvelleOffre: offer });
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
