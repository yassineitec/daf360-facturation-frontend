import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ButtonComponent, StatusBadgeComponent } from '@khalilrebhiitec/daf360';
import { TableActionComponent } from '../../../shared/table-action.component';
import { StExecutionService } from '../st-execution.service';
import { StWorkflowService } from '../st-workflow.service';
import { stErrorText } from '../st-error';
import { fmtAmt, OSTDto, OstDetailDto, SaveStTarifLigneRequest, StTarifLigneDto } from '../subcontracting.model';

/** Paramétrage d'une sous-traitance en régie (positions) ou au livrable (livrables) [D10]. */
@Component({
  selector: 'app-ost-tarifs-section',
  imports: [FormsModule, TranslatePipe, ButtonComponent, StatusBadgeComponent, TableActionComponent],
  templateUrl: './ost-tarifs-section.component.html',
  styleUrls: ['../st-buttons.scss'],
})
export class OstTarifsSectionComponent {
  readonly ordre = input.required<OSTDto>();
  readonly canManage = input<boolean>(false);
  /** Paramétrage modifié : détail rechargé (les autres sections — situations — se rechargent). */
  readonly changed = output<OstDetailDto>();

  private readonly exec = inject(StExecutionService);
  private readonly wf = inject(StWorkflowService);
  private readonly translate = inject(TranslateService);

  readonly fmtAmt = fmtAmt;
  readonly lignes = signal<StTarifLigneDto[]>([]);
  /** Ligne en cours d'édition : son id, 'new' pour une création, null sinon. */
  readonly editing = signal<number | 'new' | null>(null);
  /** Ligne éditée déjà utilisée par une situation : tarif et unité figés (libellé seul modifiable). */
  readonly editingUsed = signal(false);
  /** Ligne inutilisée dont la suppression attend confirmation (dialogue en ligne). */
  readonly confirmDelete = signal<StTarifLigneDto | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly editable = computed(() => this.canManage() && !['CLOTUREE', 'REFUSEE'].includes(this.ordre().statut));
  readonly isLivrable = computed(() => this.ordre().typeContrat === 'LIVRABLE');
  /** Valeur initiale statique : `empty()` lit l'entrée `ordre`, indisponible à la construction. */
  form: SaveStTarifLigneRequest = { libelle: '', unite: null, tarif: 0, quantitePrevue: null, ordreAffichage: null, isActive: true };

  private readonly reload = effect(() => {
    const id = this.ordre().id;
    untracked(() => this.load(id));
  });

  openNew(): void {
    this.form = this.empty();
    this.error.set(null);
    this.editingUsed.set(false);
    this.confirmDelete.set(null);
    this.editing.set('new');
  }

  openEdit(l: StTarifLigneDto): void {
    this.form = { libelle: l.libelle, unite: l.unite, tarif: l.tarif, quantitePrevue: l.quantitePrevue,
                  ordreAffichage: l.ordreAffichage, isActive: l.isActive };
    this.error.set(null);
    this.editingUsed.set(l.used);
    this.confirmDelete.set(null);
    this.editing.set(l.id);
  }

  save(): void {
    const e = this.editing();
    if (e === null || !this.form.libelle?.trim()) return;
    const qte = this.form.quantitePrevue;
    const req: SaveStTarifLigneRequest = {
      ...this.form,
      libelle: this.form.libelle.trim(),
      unite: this.form.unite?.trim() || null,
      tarif: Number(this.form.tarif),
      quantitePrevue: qte == null || String(qte) === '' ? null : Number(qte),
    };
    const id = this.ordre().id;
    this.run(e === 'new' ? this.exec.createTarif(id, req) : this.exec.updateTarif(id, e, req));
  }

  /** Utilisée : désactivée directement (réversible) ; inutilisée : suppression après confirmation
   *  en ligne. Le serveur décide en dernier ressort (supprimée si inutilisée, désactivée sinon). */
  remove(l: StTarifLigneDto): void {
    this.error.set(null);
    if (l.used) { this.run(this.exec.deleteTarif(this.ordre().id, l.id)); return; }
    this.editing.set(null);
    this.confirmDelete.set(l);
  }

  confirmRemove(): void {
    const l = this.confirmDelete();
    if (l) this.run(this.exec.deleteTarif(this.ordre().id, l.id));
  }

  reactivate(l: StTarifLigneDto): void {
    this.run(this.exec.updateTarif(this.ordre().id, l.id, {
      libelle: l.libelle, unite: l.unite, tarif: l.tarif, quantitePrevue: l.quantitePrevue,
      ordreAffichage: l.ordreAffichage, isActive: true,
    }));
  }

  private run(obs: Observable<unknown>): void {
    this.busy.set(true);
    this.error.set(null);
    obs.subscribe({
      next: () => { this.busy.set(false); this.editing.set(null); this.confirmDelete.set(null); this.refresh(); },
      error: e => { this.busy.set(false); this.error.set(stErrorText(this.translate, e)); },
    });
  }

  private load(id: number): void {
    this.exec.tarifs(id).subscribe({
      next: l => { if (this.ordre().id === id) this.lignes.set(l); },
      error: e => this.error.set(stErrorText(this.translate, e)),
    });
  }

  /** Nouveau détail → toutes les sections se rechargent ; détail indisponible → au moins cette liste. */
  private refresh(): void {
    const id = this.ordre().id;
    this.wf.detail(id).subscribe({ next: d => this.changed.emit(d), error: () => this.load(id) });
  }

  private empty(): SaveStTarifLigneRequest {
    return { libelle: '', unite: this.isLivrable() ? null : 'JOUR', tarif: 0, quantitePrevue: null,
             ordreAffichage: null, isActive: true };
  }
}
