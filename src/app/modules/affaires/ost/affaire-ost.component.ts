import { Component, OnInit, effect, inject, input, signal, untracked } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { FormsModule } from '@angular/forms';
import { PermissionDirective } from '../../../shared/permission.directive';
import { BodyPortalDirective } from '../../../shared/body-portal.directive';
import { SubcontractingService } from '../../subcontracting/subcontracting.service';
import { CurrencyContextService } from '../../../core/currency-context.service';
import { DisplayCurrencyPipe } from '../../../shared/display-currency.pipe';
import { CurrencyDisplayService } from '../../../core/currency-display.service';
import { ostBudgetText, ostRealizedText } from '../../subcontracting/subcontracting-display';
import { StInvoicePickerComponent } from '../../subcontracting/components/st-invoice-picker.component';
import {
  OSTDto, CoutSTDto,
  CreateCoutSTRequest,
  ostBudgetPct, ostIsOver, fmtAmt,
} from '../../subcontracting/subcontracting.model';

@Component({
  selector: 'app-affaire-ost',
  imports: [FormsModule, PermissionDirective, BodyPortalDirective, DisplayCurrencyPipe, StInvoicePickerComponent],
  templateUrl: './affaire-ost.component.html',
  styleUrl: './affaire-ost.component.scss',
  providers: [DisplayCurrencyPipe],
})
export class AffaireOstComponent implements OnInit {
  affaireId     = input.required<number>();
  paysId        = input.required<number>();
  devise        = input<string>(inject(CurrencyContextService).defaultCurrency() ?? 'EUR');
  affaireStatut = input<string>('');

  private readonly svc = inject(SubcontractingService);
  private readonly translate = inject(TranslateService);
  private readonly currencyContext = inject(CurrencyContextService);
  private readonly currencyPipe = inject(DisplayCurrencyPipe);
  private readonly displayCurrency = inject(CurrencyDisplayService);

  /** Devise dans laquelle les OST ont été demandés au serveur (null = pas encore chargés). */
  private ordresCurrencyAsked: string | null = null;
  /** Budget et réalisé convertis côté serveur, comme sur la page Sous-traitance : changer de
   *  devise redemande les OST. */
  private readonly reloadOrdresOnCurrency = effect(() => {
    const cur = this.displayCurrency.selectedCurrency();
    if (this.ordresCurrencyAsked === null || cur === this.ordresCurrencyAsked) return;
    untracked(() => this.loadOrdres());
  });

  /** Budget (taux de fin de mois) et réalisé (coût par coût, au taux de son mois), comme le P&L
   *  et la page Sous-traitance (mêmes helpers). */
  ostBudget(o: OSTDto | null): string { return o ? ostBudgetText(this.currencyPipe, o) : '—'; }
  ostRealized(o: OSTDto | null): string { return o ? ostRealizedText(this.currencyPipe, o) : '—'; }

  ordres  = signal<OSTDto[]>([]);
  loading = signal(true);
  error   = signal<string | null>(null);

  // Costs drawer
  drawerOpen   = signal(false);
  drawerOst    = signal<OSTDto | null>(null);
  coutsList    = signal<CoutSTDto[]>([]);
  coutsLoading = signal(false);
  showAddCout  = signal(false);
  /** Sélecteur « Depuis une facture fournisseur » (V145). */
  showInvoicePicker = signal(false);
  // Unreachable in practice -- openAddCout() (below) always resets devise from the parent
  // OST's own devise before the drawer opens.
  coutForm     = { montant: 0, dateCout: '', devise: inject(CurrencyContextService).defaultCurrency() ?? 'EUR', description: '' };
  coutSaving   = signal(false);
  coutError    = signal<string | null>(null);

  readonly today = new Date().toISOString().slice(0, 10);

  ngOnInit(): void {
    this.loadOrdres();
  }

  loadOrdres(): void {
    this.loading.set(true);
    const currency = this.displayCurrency.selectedCurrency();
    this.ordresCurrencyAsked = currency;
    this.svc.listOSTByAffaire(this.affaireId(), currency).subscribe({
      next: l => {
        if (currency !== this.ordresCurrencyAsked) return;
        this.ordres.set(l.ordres); this.loading.set(false);
        // Le tiroir garde l'OST ouvert à jour (montants convertis dans la nouvelle devise).
        const open = this.drawerOst();
        if (open) this.drawerOst.set(l.ordres.find(o => o.id === open.id) ?? open);
      },
      error: () => { this.error.set('Impossible de charger les ordres ST.'); this.loading.set(false); },
    });
  }

  // ── Costs drawer ──────────────────────────────────────────────────────

  openDrawer(o: OSTDto): void {
    this.drawerOst.set(o);
    this.drawerOpen.set(true);
    this.showAddCout.set(false);
    this.showInvoicePicker.set(false);
    this.coutError.set(null);
    this.coutForm = { montant: 0, dateCout: this.today, devise: o.devise, description: '' };
    this.coutsLoading.set(true);
    this.svc.listCouts(o.id).subscribe({
      next: l => { this.coutsList.set(l); this.coutsLoading.set(false); },
      error: () => this.coutsLoading.set(false),
    });
  }

  closeDrawer(): void {
    this.drawerOpen.set(false);
    this.drawerOst.set(null);
  }

  addCout(): void {
    const ost = this.drawerOst();
    if (!ost || !this.coutForm.montant || !this.coutForm.dateCout) return;
    this.coutSaving.set(true);
    this.coutError.set(null);
    const req: CreateCoutSTRequest = {
      montant:     +this.coutForm.montant,
      dateCout:    this.coutForm.dateCout,
      devise:      this.coutForm.devise || null,
      description: this.coutForm.description || null,
    };
    this.svc.addCout(ost.id, req).subscribe({
      next: () => {
        this.coutSaving.set(false);
        this.showAddCout.set(false);
        this.svc.listCouts(ost.id).subscribe(l => this.coutsList.set(l));
        this.loadOrdres();
      },
      error: err => { this.coutSaving.set(false); this.coutError.set(err?.error?.message ?? 'Erreur lors de l\'ajout.'); },
    });
  }

  /** Un coût vient d'être créé depuis une facture : recharge les coûts et les ordres. */
  onInvoiceLinked(): void {
    const ost = this.drawerOst();
    if (!ost) return;
    this.svc.listCouts(ost.id).subscribe(l => this.coutsList.set(l));
    this.loadOrdres();
  }

  removeCout(cout: CoutSTDto): void {
    const ost = this.drawerOst();
    if (!ost) return;
    this.svc.removeCout(ost.id, cout.id).subscribe({
      next: () => {
        this.svc.listCouts(ost.id).subscribe(l => this.coutsList.set(l));
        this.loadOrdres();
      },
    });
  }

  // ── Utilities ─────────────────────────────────────────────────────────

  budgetPct(o: OSTDto): number { return ostBudgetPct(o); }
  isOver(o: OSTDto): boolean   { return ostIsOver(o); }
  statLabel(s: string): string { return this.translate.instant('SUBCONTRACTING.WF.STATUT.' + s); }
  amt(v: number | null, d?: string): string { return fmtAmt(v, d ?? this.devise()); }
  fmtDate(d: string): string { return new Date(d).toLocaleDateString('fr-FR'); }

  statColor(statut: string): { bg: string; color: string; border: string } {
    const map: Record<string, { bg: string; color: string; border: string }> = {
      ACTIVE:   { bg: '#e0f5f8', color: '#1a6b7c', border: '#1a6b7c' },
      SUSPENDUE: { bg: '#fef3c7', color: '#92400e', border: '#f59e0b' },
      REFUSEE:  { bg: '#fee2e2', color: '#991b1b', border: '#ef4444' },
      CLOTUREE: { bg: '#f1f5f9', color: '#475569', border: '#94a3b8' },
    };
    return map[statut] ?? { bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' };
  }
}
