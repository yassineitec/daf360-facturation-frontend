import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Observable } from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  ActionMenuComponent, ActionMenuItem, DafCellDirective, DataTableComponent, FieldMessageComponent, FormFieldComponent, SectionCardComponent,
  ModalButton, SelectComponent, SelectOption, StatusBadgeComponent, TableAction, TableColumn, TableConfig, TableRow,
} from '@khalilrebhiitec/daf360';
import { StExecutionService } from '../st-execution.service';
import { StWorkflowService } from '../st-workflow.service';
import { stErrorText } from '../st-error';
import { DafModalComponent } from '../../../shared/daf-modal.component';
import { ModalButtonsMemo } from '../../../shared/modal-buttons';
import { fmtAmt, OSTDto, OstDetailDto, SaveStTarifLigneRequest, StTarifLigneDto } from '../subcontracting.model';

/** Paramétrage d'une sous-traitance en régie (positions) ou au livrable (livrables) [D10]. */
@Component({
  selector: 'app-ost-tarifs-section',
  imports: [TranslatePipe, StatusBadgeComponent, SectionCardComponent, FormFieldComponent,
            FieldMessageComponent, DataTableComponent, DafCellDirective, DafModalComponent, SelectComponent,
            ActionMenuComponent],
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
  /** Ligne inutilisée dont la suppression attend confirmation (pop-up). */
  readonly confirmDelete = signal<StTarifLigneDto | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  // Pieds des pop-ups (lib) : Annuler, puis l'action principale.
  private readonly formButtonsMemo = new ModalButtonsMemo();
  private readonly deleteButtonsMemo = new ModalButtonsMemo();
  formButtons(): ModalButton[] {
    const t = (k: string) => this.translate.instant(k);
    return this.formButtonsMemo.of([
      { label: t('SUBCONTRACTING.WF.ACTION.CANCEL'), variant: 'secondary', action: () => this.editing.set(null) },
      { label: t('SUBCONTRACTING.WF.ACTION.SAVE'), variant: 'primary', icon: 'check',
        disabled: this.busy() || !this.form.libelle.trim(), action: () => this.save() },
    ]);
  }
  deleteButtons(): ModalButton[] {
    const t = (k: string) => this.translate.instant(k);
    return this.deleteButtonsMemo.of([
      { label: t('SUBCONTRACTING.WF.ACTION.CANCEL'), variant: 'secondary', action: () => this.confirmDelete.set(null) },
      { label: t('SUBCONTRACTING.WF.ACTION.CONFIRM'), variant: 'primary', icon: 'delete',
        disabled: this.busy(), action: () => this.confirmRemove() },
    ]);
  }
  readonly editable = computed(() => this.canManage() && !['CLOTUREE', 'REFUSEE'].includes(this.ordre().statut));
  readonly isLivrable = computed(() => this.ordre().typeContrat === 'LIVRABLE');
  /** Unités d'une position : Jour / Heure, plus l'unité actuelle d'une ancienne ligne si elle est autre
   *  (l'unité était saisie librement avant). */
  uniteOptions(): SelectOption[] {
    const t = (v: string) => this.translate.instant('SUBCONTRACTING.TARIF.UNITE_OPT.' + v);
    const opts: SelectOption[] = ['JOUR', 'HEURE'].map(v => ({ value: v, label: t(v) }));
    const cur = this.form.unite;
    return cur && cur !== 'JOUR' && cur !== 'HEURE' ? [...opts, { value: cur, label: cur }] : opts;
  }
  /** Valeur initiale statique : `empty()` lit l'entrée `ordre`, indisponible à la construction. */
  form: SaveStTarifLigneRequest = { libelle: '', unite: null, tarif: 0, quantitePrevue: null, ordreAffichage: null, isActive: true };

  readonly columns = computed<TableColumn[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant('SUBCONTRACTING.TARIF.' + k);
    return [
      { key: 'libelle', label: t(this.isLivrable() ? 'LIVRABLE' : 'POSTE'), type: 'custom', sortable: true, sortAccessor: r => (r['_raw'] as StTarifLigneDto).libelle },
      ...(this.isLivrable() ? [] : [{ key: 'unite', label: t('UNITE'), type: 'text' } as TableColumn]),
      // Livrable : tarif unitaire, puis quantité prévue et total prévu (quantité × tarif).
      { key: 'tarif', label: t(this.isLivrable() ? 'TARIF_UNIT' : 'TARIF'), type: 'text', align: 'right', sortable: true, sortAccessor: r => (r['_raw'] as StTarifLigneDto).tarif },
      ...(this.isLivrable() ? [
        { key: 'qte', label: t('QTE_PREVUE'), type: 'text', align: 'right' } as TableColumn,
        { key: 'total', label: t('TOTAL_PREVU'), type: 'text', align: 'right' } as TableColumn,
      ] : []),
      // Actions de ligne : un seul bouton « ⋮ » (daf-action-menu), comme le tableau Facturation.
      { key: '_menu', label: '', type: 'custom', align: 'right', width: '4rem' },
    ];
  });

  readonly rows = computed<TableRow[]>(() => {
    const dev = this.ordre().devise;
    return this.lignes().map(l => ({
      id: l.id, libelle: l.libelle,
      unite: l.unite === 'JOUR' || l.unite === 'HEURE' ? this.translate.instant('SUBCONTRACTING.TARIF.UNITE_OPT.' + l.unite) : (l.unite ?? '—'), tarif: fmtAmt(l.tarif, dev),
      qte: l.quantitePrevue == null ? '—' : String(l.quantitePrevue),
      total: l.quantitePrevue == null ? '—' : fmtAmt(Math.round(l.quantitePrevue * l.tarif * 100) / 100, dev), _raw: l,
    }));
  });

  /** Actions de ligne de la lib : modifier ; supprimer (inutilisée) ou désactiver (utilisée) ; réactiver. */
  readonly actions = computed<TableAction[]>(() => {
    this.translate.currentLang();
    const t = (k: string) => this.translate.instant(k);
    const l = (r: TableRow) => r['_raw'] as StTarifLigneDto;
    const off = () => !this.editable();
    return [
      { id: 'edit-tarif', icon: 'stylus', tooltip: t('SUBCONTRACTING.TARIF.EDIT'), onClick: r => this.openEdit(l(r)), hidden: off },
      { id: 'deactivate-tarif', icon: 'block', variant: 'danger', tooltip: t('SUBCONTRACTING.TARIF.DEACTIVATE'),
        onClick: r => this.remove(l(r)), hidden: r => off() || !l(r).isActive || !l(r).used, disabled: () => this.busy() },
      { id: 'delete-tarif', icon: 'delete', variant: 'danger', tooltip: t('SUBCONTRACTING.WF.ACTION.DELETE'),
        onClick: r => this.remove(l(r)), hidden: r => off() || !l(r).isActive || l(r).used, disabled: () => this.busy() },
      { id: 'reactivate-tarif', icon: 'restart_alt', tooltip: t('SUBCONTRACTING.TARIF.REACTIVATE'),
        onClick: r => this.reactivate(l(r)), hidden: r => off() || l(r).isActive, disabled: () => this.busy() },
    ];
  });

  readonly tableConfig = computed<TableConfig>(() => ({
    showHeader: false,
    hoverable: true,
    rowId: r => r['id'] as number,
    emptyMessage: this.translate.instant('SUBCONTRACTING.TARIF.EMPTY'),
  }));

  /** Entrées du menu « ⋮ » de chaque ligne : les actions visibles de actions(), libellé = infobulle. */
  readonly rowMenus = computed(() => {
    const defs = this.actions();
    return new Map(this.rows().map(r => [r['id'] as number, defs
      .filter(a => !a.hidden?.(r))
      .map(a => ({ id: a.id, icon: a.icon, label: a.tooltip ?? a.id, variant: a.variant,
                   disabled: !!a.disabled?.(r) }) satisfies ActionMenuItem)]));
  });

  onRowMenu(item: ActionMenuItem, row: TableRow): void {
    this.actions().find(a => a.id === item.id)?.onClick(row);
  }

  readonly str = (v: unknown) => (v == null ? '' : String(v));
  readonly num = (v: unknown) => (v == null || v === '' ? 0 : Number(v));
  readonly numOrNull = (v: unknown) => (v == null || v === '' ? null : Number(v));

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
