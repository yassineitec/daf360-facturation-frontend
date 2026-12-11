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
import { OST_BADGE_VARIANT } from '../subcontracting-display';
import { OstCoutsSectionComponent } from './ost-couts-section.component';
import { OstBudgetSectionComponent } from './ost-budget-section.component';
import { OstTarifsSectionComponent } from './ost-tarifs-section.component';
import { OstSituationsSectionComponent } from './ost-situations-section.component';
import { OstAvenantsSectionComponent } from './ost-avenants-section.component';
import { fmtAmt, CreatePropositionRequest, OstDetailDto, StCircuitDto, StContactDto, StPropositionDto } from '../subcontracting.model';

type Dialog = null
  | { kind: 'reject' | 'approve'; stepId: number }
  | { kind: 'proposal'; emetteur: 'ARX' | 'SOUS_TRAITANT' }
  | { kind: 'refuse-def' }
  | { kind: 'delete' };

/** Panneau de détail d'une sous-traitance, affiché en ligne sous le tableau de l'onglet affaire
 *  (pas de daf-drawer : collision avec le tiroir « Traçabilité » de la fiche affaire).
 *  Composants de la bibliothèque daf360 (carte, boutons, champs, badges). */
@Component({
  selector: 'app-ost-detail-panel',
  imports: [DatePipe, TranslatePipe, StatusBadgeComponent, FileUploadComponent, ButtonComponent, CardComponent,
            FormFieldComponent, SelectComponent,
            OstCoutsSectionComponent, OstBudgetSectionComponent, OstTarifsSectionComponent, OstSituationsSectionComponent, OstAvenantsSectionComponent],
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

  issueVariant(s: string): BadgeVariant {
    return s === 'ACCEPTEE' ? 'success' : s === 'REFUSEE_DEFINITIVEMENT' ? 'danger'
      : s === 'EN_ATTENTE' ? 'warning' : 'neutral';
  }

  readonly canalOptions = computed<SelectOption[]>(() => {
    this.translate.currentLang();
    return ['EMAIL', 'TELEPHONE', 'AUTRE'].map(v => ({ value: v, label: this.translate.instant('SUBCONTRACTING.WF.CANAL.' + v) }));
  });

  onCanalSelect(values: string[]): void {
    if (values[0]) this.proposal.canal = values[0] as CreatePropositionRequest['canal'];
  }

  dialogIcon(kind: string): string {
    return ({ approve: 'task_alt', reject: 'cancel', proposal: 'request_quote', 'refuse-def': 'block', delete: 'delete' } as Record<string, string>)[kind] ?? 'help';
  }

  dialogTitle(dlg: NonNullable<Dialog>): string {
    const t = (k: string) => this.translate.instant(k);
    switch (dlg.kind) {
      case 'approve': return t('SUBCONTRACTING.WF.ACTION.APPROVE');
      case 'reject': return t('SUBCONTRACTING.WF.ACTION.REJECT');
      case 'proposal': return t(dlg.emetteur === 'ARX' ? 'SUBCONTRACTING.WF.ACTION.ARX_COUNTER' : 'SUBCONTRACTING.WF.ACTION.ST_REPLY');
      case 'refuse-def': return t('SUBCONTRACTING.WF.ACTION.REFUSE_DEF');
      case 'delete': return t('SUBCONTRACTING.WF.ACTION.DELETE');
    }
  }
  readonly fmtAmt = fmtAmt;
  readonly canManage = computed(() => this.userStore.hasPermission('FACT_MANAGE_ST'));
  readonly statut = computed(() => this.detail().ordre.statut);
  readonly is = (s: string) => this.statut() === s;
  readonly pendingProposal = computed<StPropositionDto | null>(() =>
    this.detail().propositions.find(p => p.issue === 'EN_ATTENTE') ?? null);

  readonly dialog = signal<Dialog>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  // champs des dialogues
  comment = '';
  proposal: CreatePropositionRequest = this.emptyProposal('ARX');
  contratDescription = '';
  readonly contratFiles = signal<UploadedFile[]>([]);
  /** 10 Mo : limite du serveur (RG_ST_CONTRAT_SIZE). */
  readonly uploadConfig: FileUploadConfig = { accept: '.pdf,.doc,.docx,.png,.jpg,.jpeg', multiple: false, maxSizeMb: 10 };

  open(d: Dialog): void {
    this.comment = '';
    if (d?.kind === 'proposal') this.proposal = this.emptyProposal(d.emetteur);
    this.error.set(null);
    this.dialog.set(d);
  }

  submit(): void { this.run(this.wf.submit(this.id())); }

  confirm(): void {
    const d = this.dialog();
    if (!d) return;
    switch (d.kind) {
      case 'approve': return this.run(this.wf.approve(this.id(), d.stepId, this.comment.trim() || null));
      case 'reject':
        if (!this.comment.trim()) { this.error.set(this.translate.instant('SUBCONTRACTING.WF.ERR.RG_ST_REFUS_MOTIF')); return; }
        return this.run(this.wf.reject(this.id(), d.stepId, this.comment.trim()));
      case 'proposal': return this.run(this.wf.propose(this.id(), { ...this.proposal, montant: Number(this.proposal.montant) }));
      case 'refuse-def': return this.run(this.wf.refuseDefinitively(this.id(), this.comment.trim() || null));
      case 'delete':
        this.busy.set(true);
        this.error.set(null);
        this.wf.remove(this.id()).subscribe({
          next: () => { this.busy.set(false); this.dialog.set(null); this.changed.emit(null); },
          error: e => this.fail(e),
        });
    }
  }

  accept(p: StPropositionDto): void { this.run(this.wf.accept(this.id(), p.id)); }

  /** « Validation initiale », « Avenant n°2 »… */
  circuitLabel(c: StCircuitDto): string {
    const phase = this.translate.instant('SUBCONTRACTING.WF.PHASE.' + c.phase);
    return c.avenantNumero
      ? `${phase} ${this.translate.instant('SUBCONTRACTING.AV.NUMERO_SHORT', { n: c.avenantNumero })}`
      : phase;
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

  private emptyProposal(emetteur: 'ARX' | 'SOUS_TRAITANT'): CreatePropositionRequest {
    return { emetteur, montant: 0, canal: 'EMAIL', dateProposition: new Date().toISOString().slice(0, 10), commentaire: '' };
  }
}
