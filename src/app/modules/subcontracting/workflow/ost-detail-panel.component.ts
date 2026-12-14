import { Component, computed, inject, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Observable } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  BadgeVariant, ButtonComponent, CardComponent, FileUploadComponent, FileUploadConfig, FormFieldComponent,
  SelectComponent, SelectOption, StatusBadgeComponent, UploadedFile,
} from '@khalilrebhiitec/daf360';
import { UserStore } from '../../../core/user.store';
import { StWorkflowService } from '../st-workflow.service';
import { StContactService } from '../st-contact.service';
import { OST_BADGE_VARIANT, stCircuitLabel } from '../subcontracting-display';
import { OstCoutsSectionComponent } from './ost-couts-section.component';
import { OstBudgetSectionComponent } from './ost-budget-section.component';
import { OstTarifsSectionComponent } from './ost-tarifs-section.component';
import { OstSituationsSectionComponent } from './ost-situations-section.component';
import { OstAvenantsSectionComponent } from './ost-avenants-section.component';
import { OstNegociationSectionComponent } from './ost-negociation-section.component';
import { fmtAmt, OstDetailDto, StCircuitDto, StContactDto } from '../subcontracting.model';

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
  imports: [DatePipe, TranslatePipe, StatusBadgeComponent, FileUploadComponent, ButtonComponent, CardComponent,
            FormFieldComponent, SelectComponent,
            OstCoutsSectionComponent, OstBudgetSectionComponent, OstTarifsSectionComponent, OstSituationsSectionComponent, OstAvenantsSectionComponent,
            OstNegociationSectionComponent],
  templateUrl: './ost-detail-panel.component.html',
})
export class OstDetailPanelComponent {
  readonly detail = input.required<OstDetailDto>();
  /** Le détail a changé côté serveur (nouvelle version à afficher et liste à recharger) ; null = supprimée. */
  readonly changed = output<OstDetailDto | null>();
  readonly editRequested = output<OstDetailDto>();
  /** Bouton « Masquer » de l'en-tête. */
  readonly closed = output<void>();

  private readonly wf = inject(StWorkflowService);
  private readonly contactSvc = inject(StContactService);
  private readonly userStore = inject(UserStore);
  private readonly translate = inject(TranslateService);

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
  readonly fmtAmt = fmtAmt;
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

  readonly dialog = signal<Dialog>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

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

  /** Un tour de négociation a changé : nouvelle version du détail à afficher. */
  onNegoChanged(d: OstDetailDto): void { this.changed.emit(d); }

  /** « Validation initiale », « Avenant n°2 »… */
  circuitLabel(c: StCircuitDto): string { return stCircuitLabel(this.translate, c); }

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
