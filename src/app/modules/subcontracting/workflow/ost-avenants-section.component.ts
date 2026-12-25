import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Observable } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ButtonComponent, FormFieldComponent, StatusBadgeComponent } from '@khalilrebhiitec/daf360';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { TableActionComponent } from '../../../shared/table-action.component';
import { StExecutionService } from '../st-execution.service';
import { StWorkflowService } from '../st-workflow.service';
import { stErrorText } from '../st-error';
import { AVENANT_BADGE_VARIANT } from '../subcontracting-display';
import { fmtAmt, OSTDto, OstDetailDto, SaveStAvenantRequest, StAvenantDto } from '../subcontracting.model';

type AvDialog = null | { kind: 'form'; avenant: StAvenantDto | null } | { kind: 'delete'; avenant: StAvenantDto };

/** Avenants d'une sous-traitance (RG-13..15) : brouillon, soumission au circuit de la matrice
 *  (phase AVENANT, affiché dans la section Circuit du panneau) [D2]. */
@Component({
  selector: 'app-ost-avenants-section',
  imports: [DatePipe, TranslatePipe, DisplayCurrencyPipe, StatusBadgeComponent, ButtonComponent, FormFieldComponent, TableActionComponent],
  templateUrl: './ost-avenants-section.component.html',
})
export class OstAvenantsSectionComponent {
  readonly ordre = input.required<OSTDto>();
  readonly canManage = input<boolean>(false);
  /** Avenant créé, soumis ou supprimé : détail rechargé (circuit, budget). */
  readonly changed = output<OstDetailDto>();

  private readonly exec = inject(StExecutionService);
  private readonly wf = inject(StWorkflowService);
  private readonly translate = inject(TranslateService);

  readonly badge = AVENANT_BADGE_VARIANT;
  readonly fmtAmt = fmtAmt;
  readonly avenants = signal<StAvenantDto[]>([]);
  readonly dialog = signal<AvDialog>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly today = new Date().toISOString().slice(0, 10);
  readonly manage = computed(() => this.canManage()
    && (this.ordre().statut === 'ACTIVE' || this.ordre().statut === 'SUSPENDUE'));
  readonly pending = computed(() => this.avenants().some(a => a.statut === 'EN_VALIDATION'));
  form: SaveStAvenantRequest = { dateAvenant: this.today, nouveauMontant: 0, motif: '' };

  private readonly reload = effect(() => {
    const id = this.ordre().id;
    untracked(() => this.load(id));
  });

  openForm(a: StAvenantDto | null): void {
    this.error.set(null);
    this.form = a ? { dateAvenant: a.dateAvenant, nouveauMontant: a.nouveauMontant, motif: a.motif }
                  : { dateAvenant: this.today, nouveauMontant: this.ordre().montantBudget, motif: '' };
    this.dialog.set({ kind: 'form', avenant: a });
  }

  openDelete(a: StAvenantDto): void { this.error.set(null); this.dialog.set({ kind: 'delete', avenant: a }); }

  /** Formulaire complet : motif, date et nouveau montant strictement positif (RG_ST_AVENANT_MONTANT). */
  canSave(): boolean {
    return !!this.form.motif.trim() && !!this.form.dateAvenant && Number(this.form.nouveauMontant) > 0;
  }

  save(): void {
    const d = this.dialog();
    if (d?.kind !== 'form' || !this.canSave()) return;
    const req: SaveStAvenantRequest = { dateAvenant: this.form.dateAvenant, nouveauMontant: Number(this.form.nouveauMontant),
                                        motif: this.form.motif.trim() };
    this.run(d.avenant ? this.exec.updateAvenant(d.avenant.id, req) : this.exec.createAvenant(this.ordre().id, req));
  }

  confirmDelete(): void {
    const d = this.dialog();
    if (d?.kind !== 'delete') return;
    this.run(this.exec.deleteAvenant(d.avenant.id));
  }

  submit(a: StAvenantDto): void { this.run(this.exec.submitAvenant(a.id)); }

  private run(obs: Observable<unknown>): void {
    this.busy.set(true);
    this.error.set(null);
    obs.subscribe({
      next: () => { this.busy.set(false); this.dialog.set(null); this.refresh(); },
      error: e => { this.busy.set(false); this.error.set(stErrorText(this.translate, e)); },
    });
  }

  private load(id: number): void {
    this.exec.avenants(id).subscribe({
      next: l => { if (this.ordre().id === id) this.avenants.set([...l].sort((a, b) => b.numero - a.numero)); },   // dernier avenant en tête
      error: e => this.error.set(stErrorText(this.translate, e)),
    });
  }

  private refresh(): void {
    const id = this.ordre().id;
    this.wf.detail(id).subscribe({ next: d => this.changed.emit(d), error: () => this.load(id) });
  }
}
