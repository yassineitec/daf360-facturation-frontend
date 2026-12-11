import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { Observable } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ButtonComponent, FileUploadComponent, FileUploadConfig, FormFieldComponent, StatusBadgeComponent, UploadedFile,
} from '@khalilrebhiitec/daf360';
import { TableActionComponent } from '../../../shared/table-action.component';
import { StExecutionService } from '../st-execution.service';
import { StWorkflowService } from '../st-workflow.service';
import { stErrorText } from '../st-error';
import { SITUATION_BADGE_VARIANT } from '../subcontracting-display';
import {
  fmtAmt, fmtPct, forfaitAmount, linesAmount, monthToPeriode, periodeToMonth,
  OSTDto, OstDetailDto, SaveStSituationRequest, StSituationDto, StSituationVersionDto, StTarifLigneDto,
} from '../subcontracting.model';

type SitAction = 'validate' | 'refuse' | 'invoice' | 'pay' | 'delete' | 'versions';
type SitDialog = null
  | { kind: 'form'; situation: StSituationDto | null }
  | { kind: SitAction; situation: StSituationDto };

interface LineInput { tarifLigneId: number; libelle: string; unite: string | null; tarif: number; quantite: number | null; }

/** Situations de facturation d'une sous-traitance engagée : saisie (forfait : % du mois ; régie /
 *  livrable : quantités par ligne), soumission, validation par montant ou %, refus et correction,
 *  facture, paiement, versions. Saisie et validation : sous-traitance ACTIVE seulement [D5]. */
@Component({
  selector: 'app-ost-situations-section',
  imports: [FormsModule, DatePipe, TranslatePipe, StatusBadgeComponent, FileUploadComponent, ButtonComponent,
            FormFieldComponent, TableActionComponent],
  templateUrl: './ost-situations-section.component.html',
  styleUrls: ['../st-buttons.scss'],
})
export class OstSituationsSectionComponent {
  readonly ordre = input.required<OSTDto>();
  readonly canManage = input<boolean>(false);
  /** Une situation a changé : détail rechargé (budget, coûts réalisés, KPI de l'onglet). */
  readonly changed = output<OstDetailDto>();

  private readonly exec = inject(StExecutionService);
  private readonly wf = inject(StWorkflowService);
  private readonly translate = inject(TranslateService);

  readonly badge = SITUATION_BADGE_VARIANT;
  readonly fmtAmt = fmtAmt;
  readonly fmtPct = fmtPct;
  readonly situations = signal<StSituationDto[]>([]);
  readonly tarifs = signal<StTarifLigneDto[]>([]);
  /** Ordre dont le paramétrage est chargé (régie / livrable) : « Nouvelle situation » attend ce chargement. */
  private readonly tarifsFor = signal<number | null>(null);
  readonly dialog = signal<SitDialog>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly invoiceFiles = signal<UploadedFile[]>([]);
  /** 10 Mo : limite du serveur (RG_ST_FACTURE_SIZE). */
  readonly uploadConfig: FileUploadConfig = { accept: '.pdf,.doc,.docx,.png,.jpg,.jpeg', multiple: false, maxSizeMb: 10 };
  readonly today = new Date().toISOString().slice(0, 10);

  /** Régie / livrable : quantités par ligne ; sinon (forfait, ou type absent comme côté serveur) : un %. */
  readonly byLines = computed(() => this.ordre().typeContrat === 'REGIE' || this.ordre().typeContrat === 'LIVRABLE');
  readonly isActive = computed(() => this.ordre().statut === 'ACTIVE');
  readonly manage = computed(() => this.canManage() && this.isActive());
  readonly tarifsReady = computed(() => !this.byLines() || this.tarifsFor() === this.ordre().id);

  // formulaire de situation
  month = '';
  pct: number | null = null;
  lines: LineInput[] = [];
  // dialogues
  validation: { mode: 'MONTANT' | 'POURCENTAGE'; montant: number | null; pourcentage: number | null } =
    { mode: 'MONTANT', montant: null, pourcentage: null };
  motif = '';
  invoice: { numero: string; date: string; montant: number | null } = { numero: '', date: this.today, montant: null };
  payment = { date: this.today, reference: '' };

  /** Rechargé à chaque nouvelle version du détail. */
  private readonly reload = effect(() => {
    const id = this.ordre().id;
    untracked(() => this.load(id));
  });

  /** Montant affiché pendant la saisie (le serveur recalcule à l'enregistrement). */
  previewAmount(): number {
    return this.byLines() ? linesAmount(this.lines) : forfaitAmount(this.ordre().montantBudget, this.pct);
  }

  validationPreview(): number {
    return this.validation.mode === 'POURCENTAGE'
      ? forfaitAmount(this.ordre().montantBudget, this.validation.pourcentage)
      : Number(this.validation.montant) || 0;
  }

  openForm(s: StSituationDto | null): void {
    this.error.set(null);
    this.month = s ? periodeToMonth(s.periode) : this.today.slice(0, 7);
    this.pct = s?.pctAvancement ?? null;
    const qty = new Map((s?.lignes ?? []).map(l => [l.tarifLigneId, l.quantite]));
    this.lines = this.tarifs().filter(t => t.isActive).map(t => ({
      tarifLigneId: t.id, libelle: t.libelle, unite: t.unite, tarif: t.tarif, quantite: qty.get(t.id) ?? null,
    }));
    this.dialog.set({ kind: 'form', situation: s });
  }

  open(kind: SitAction, s: StSituationDto): void {
    this.error.set(null);
    this.motif = '';
    if (kind === 'validate') this.validation = { mode: 'MONTANT', montant: s.montantInitial, pourcentage: null };
    if (kind === 'invoice') {
      this.invoice = { numero: s.factureNumero ?? '', date: s.factureDate ?? this.today, montant: s.factureMontant };
      this.invoiceFiles.set([]);
    }
    if (kind === 'pay') this.payment = { date: this.today, reference: '' };
    this.dialog.set({ kind, situation: s });
  }

  saveForm(): void {
    const d = this.dialog();
    if (d?.kind !== 'form' || !this.month) return;
    const req: SaveStSituationRequest = this.byLines()
      ? { periode: monthToPeriode(this.month),
          lignes: this.lines.filter(l => Number(l.quantite) > 0)
                            .map(l => ({ tarifLigneId: l.tarifLigneId, quantite: Number(l.quantite) })) }
      : { periode: monthToPeriode(this.month), pctAvancement: Number(this.pct) };
    this.run(d.situation ? this.exec.updateSituation(d.situation.id, req) : this.exec.createSituation(this.ordre().id, req));
  }

  /** Bouton « Confirmer » : la facture exige un fichier valide, un numéro et une date. */
  canConfirm(): boolean {
    const d = this.dialog();
    if (d?.kind !== 'invoice') return true;
    return !!this.invoiceFiles().find(x => !x.error)?.file && !!this.invoice.numero.trim() && !!this.invoice.date;
  }

  submit(s: StSituationDto): void { this.run(this.exec.submitSituation(s.id)); }
  correct(s: StSituationDto): void { this.run(this.exec.correctSituation(s.id)); }

  confirm(): void {
    const d = this.dialog();
    if (!d || d.kind === 'form' || d.kind === 'versions') return;
    const s = d.situation;
    switch (d.kind) {
      case 'validate':
        return this.run(this.exec.validateSituation(s.id, this.validation.mode === 'POURCENTAGE'
          ? { mode: 'POURCENTAGE', pourcentage: Number(this.validation.pourcentage) }
          : { mode: 'MONTANT', montant: Number(this.validation.montant) }));
      case 'refuse':
        if (!this.motif.trim()) {
          this.error.set(this.translate.instant('SUBCONTRACTING.WF.ERR.RG_ST_SITUATION_MOTIF'));
          return;
        }
        return this.run(this.exec.refuseSituation(s.id, this.motif.trim()));
      case 'invoice': {
        const f = this.invoiceFiles().find(x => !x.error)?.file;
        if (!f || !this.invoice.numero.trim() || !this.invoice.date) return;
        const m = this.invoice.montant;
        return this.run(this.exec.attachInvoice(s.id, this.invoice.numero.trim(), this.invoice.date,
          m == null || String(m) === '' ? null : Number(m), f));
      }
      case 'pay':
        return this.run(this.exec.paySituation(s.id,
          { datePaiement: this.payment.date, referencePaiement: this.payment.reference.trim() || null }));
      case 'delete':
        return this.run(this.exec.deleteSituation(s.id));
    }
  }

  download(s: StSituationDto): void {
    this.exec.downloadInvoice(s.id).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = s.factureFileName ?? 'facture'; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
      },
      // 404 : corps blob illisible → message dédié plutôt que le texte générique.
      error: e => this.error.set((e as { status?: number })?.status === 404
        ? this.translate.instant('SUBCONTRACTING.SIT.NO_INVOICE')
        : stErrorText(this.translate, e)),
    });
  }

  /** Versions d'une situation (le dialogue « versions » porte toujours une situation). */
  versionsOf(s: StSituationDto | null): StSituationVersionDto[] { return s?.versions ?? []; }

  /** Montant initial d'une version figée (JSON du serveur). */
  versionAmount(json: string): number | null {
    try { return (JSON.parse(json) as { montantInitial?: number }).montantInitial ?? null; } catch { return null; }
  }

  private run(obs: Observable<unknown>): void {
    this.busy.set(true);
    this.error.set(null);
    obs.subscribe({
      next: () => { this.busy.set(false); this.dialog.set(null); this.refresh(); },
      error: e => { this.busy.set(false); this.error.set(stErrorText(this.translate, e)); },
    });
  }

  private load(id: number): void {
    this.exec.situations(id).subscribe({
      next: l => { if (this.ordre().id === id) this.situations.set(l); },
      error: e => this.error.set(stErrorText(this.translate, e)),
    });
    if (this.byLines()) {
      this.exec.tarifs(id).subscribe({
        next: t => { if (this.ordre().id === id) { this.tarifs.set(t); this.tarifsFor.set(id); } },
        error: e => { if (this.ordre().id === id) this.error.set(stErrorText(this.translate, e)); },
      });
    }
  }

  private refresh(): void {
    const id = this.ordre().id;
    this.wf.detail(id).subscribe({ next: d => this.changed.emit(d), error: () => this.load(id) });
  }
}
