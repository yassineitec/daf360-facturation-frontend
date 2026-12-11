import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ButtonComponent, SkeletonComponent } from '@khalilrebhiitec/daf360';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { TableActionComponent } from '../../../shared/table-action.component';
import { SubcontractingService } from '../subcontracting.service';
import { StWorkflowService } from '../st-workflow.service';
import { StInvoicePickerComponent } from '../components/st-invoice-picker.component';
import { CoutSTDto, CreateCoutSTRequest, OSTDto, OstDetailDto } from '../subcontracting.model';

/** Coûts réalisés d'une sous-traitance (ex-tiroir de l'onglet affaire), en ligne dans le panneau
 *  de détail. Saisie, suppression et rattachement d'une facture fournisseur : ordre ACTIVE
 *  uniquement (le serveur refuse les coûts sur un autre statut). */
@Component({
  selector: 'app-ost-couts-section',
  imports: [FormsModule, DatePipe, TranslatePipe, DisplayCurrencyPipe, StInvoicePickerComponent,
            ButtonComponent, SkeletonComponent, TableActionComponent],
  templateUrl: './ost-couts-section.component.html',
  styleUrls: ['../st-buttons.scss'],
})
export class OstCoutsSectionComponent {
  readonly ordre = input.required<OSTDto>();
  readonly canManage = input<boolean>(false);
  /** Un coût a été ajouté, supprimé ou rattaché : détail rechargé (réalisé à jour). */
  readonly changed = output<OstDetailDto>();

  private readonly svc = inject(SubcontractingService);
  private readonly wf = inject(StWorkflowService);
  private readonly translate = inject(TranslateService);

  readonly editable = computed(() => this.canManage() && this.ordre().statut === 'ACTIVE');
  readonly couts = signal<CoutSTDto[]>([]);
  readonly loading = signal(false);
  readonly showAdd = signal(false);
  readonly showInvoicePicker = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly today = new Date().toISOString().slice(0, 10);
  form = { montant: 0, dateCout: this.today, devise: '', description: '' };

  /** Recharge à chaque nouvelle version du détail (situation validée → coût automatique, paiement…) ;
   *  les formulaires ouverts ne sont refermés que lorsqu'on change d'ordre. */
  private loadedId: number | null = null;
  /** Réponses périmées ignorées (plusieurs rechargements peuvent se croiser). */
  private requestSeq = 0;
  private readonly reload = effect(() => {
    const id = this.ordre().id;
    untracked(() => {
      if (id !== this.loadedId) {
        this.loadedId = id;
        this.couts.set([]);
        this.showAdd.set(false);
        this.showInvoicePicker.set(false);
        this.error.set(null);
      }
      this.loadCouts();
    });
  });

  openAdd(): void {
    this.form = { montant: 0, dateCout: this.today, devise: this.ordre().devise, description: '' };
    this.error.set(null);
    this.showInvoicePicker.set(false);
    this.showAdd.set(true);
  }

  openInvoicePicker(): void {
    this.error.set(null);
    this.showAdd.set(false);
    this.showInvoicePicker.set(true);
  }

  addCout(): void {
    if (!this.form.montant || !this.form.dateCout) return;
    const id = this.ordre().id;
    this.saving.set(true);
    this.error.set(null);
    const req: CreateCoutSTRequest = {
      montant:     +this.form.montant,
      dateCout:    this.form.dateCout,
      devise:      this.form.devise || null,
      description: this.form.description || null,
    };
    this.svc.addCout(id, req).subscribe({
      next: () => { this.saving.set(false); this.showAdd.set(false); this.refresh(); },
      error: e => { this.saving.set(false); this.error.set(this.errorText(e, 'SUBCONTRACTING.OST.ERROR_ADD')); },
    });
  }

  removeCout(c: CoutSTDto): void {
    this.error.set(null);
    this.svc.removeCout(this.ordre().id, c.id).subscribe({
      next: () => this.refresh(),
      error: e => this.error.set(this.errorText(e, 'SUBCONTRACTING.OST.ERROR_GENERIC')),
    });
  }

  /** Un coût vient d'être créé depuis une facture fournisseur. */
  onInvoiceLinked(): void {
    this.showInvoicePicker.set(false);
    this.refresh();
  }

  private loadCouts(): void {
    const id = this.ordre().id;
    const seq = ++this.requestSeq;
    this.loading.set(true);
    this.svc.listCouts(id).subscribe({
      next: l => { if (seq === this.requestSeq) { this.couts.set(l); this.loading.set(false); } },
      error: () => { if (seq === this.requestSeq) this.loading.set(false); },
    });
  }

  /** Recharge le détail (réalisé, KPI de l'onglet) : la nouvelle version recharge la liste des
   *  coûts ; détail indisponible → au moins la liste. */
  private refresh(): void {
    this.wf.detail(this.ordre().id).subscribe({ next: d => this.changed.emit(d), error: () => this.loadCouts() });
  }

  private errorText(e: unknown, fallbackKey: string): string {
    const { key, detail } = StWorkflowService.errorKey(e);
    const t = key ? this.translate.instant(key) : null;
    if (t && t !== key) return t;
    if ((e as { status?: number })?.status === 403) return this.translate.instant('ERRORS.FORBIDDEN');
    return detail || this.translate.instant(fallbackKey);
  }
}
