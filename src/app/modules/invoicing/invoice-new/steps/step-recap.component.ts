import { Component, inject, input, output, signal, computed, effect } from '@angular/core';
import { Router, ActivatedRoute } from '@angular/router';
import { FinancePaths } from '../../../../core/finance-paths';
import { TranslateService, TranslatePipe } from '@ngx-translate/core';
import { forkJoin } from 'rxjs';
import { InvoiceService } from '../../invoice.service';
import { CONDITIONS_PAIEMENT } from '../../invoice.model';
import { ClientService } from '../../../clients/client.service';
import { ClientDetailDto } from '../../../clients/client.model';
import { ClientContactService } from '../../../clients/contacts/client-contact.service';
import { AffaireContactDto }    from '../../../clients/contacts/client-contact.model';
import { AffaireService } from '../../../affaires/affaire.service';
import { StepAffaireValue, isCombinedStepValue } from './step-affaire.component';
import { invoiceTypeLabel } from '../../../../core/invoice-type-labels.service';
import { FactListService } from '../../../../core/fact-list.service';
import { CurrencyContextService } from '../../../../core/currency-context.service';
import { ListValueDto } from '../../../cost/cost.model';
import { StepLinesValue } from './step-lines.component';
import { StepConditionsValue } from './step-conditions.component';

@Component({
  selector: 'app-step-recap',
  standalone: true,
  imports: [TranslatePipe],
  template: `
<div class="step-recap">

  <!-- Informations générales -->
  <div class="recap-section">
    <h3>{{ 'INVOICING.STEP_RECAP.INFO_TITLE' | translate }}</h3>
    <div class="recap-grid">
      <div class="recap-row">
        <span class="recap-label">{{ 'INVOICING.STEP_RECAP.TYPE' | translate }}</span>
        <span class="recap-val">{{ invoiceTypeLabel() }}</span>
      </div>
      @if (affaireData().affaireId) {
        <div class="recap-row">
          <span class="recap-label">{{ 'INVOICING.STEP_RECAP.AFFAIRE' | translate }}</span>
          <span class="recap-val">ID {{ affaireData().affaireId }}</span>
        </div>
      }
      <div class="recap-row">
        <span class="recap-label">{{ 'INVOICING.STEP_RECAP.CONDITIONS' | translate }}</span>
        <span class="recap-val">{{ conditionLabel(conditionsData().conditionsPaiement) | translate }}</span>
      </div>
      @if (amendMode() && conditionsData().dateEmission) {
        <div class="recap-row">
          <span class="recap-label">{{ 'INVOICING.STEP_RECAP.ISSUE_DATE' | translate }}</span>
          <span class="recap-val">{{ formatDate(conditionsData().dateEmission) }}</span>
        </div>
      }
      <div class="recap-row">
        <span class="recap-label">{{ 'INVOICING.STEP_RECAP.DUE_DATE' | translate }}</span>
        <span class="recap-val">{{ formatDate(conditionsData().dateEcheance) }}</span>
      </div>
      @if (conditionsData().bonDeCommande) {
        <div class="recap-row">
          <span class="recap-label">{{ 'INVOICING.STEP_RECAP.BDC' | translate }}</span>
          <span class="recap-val">{{ conditionsData().bonDeCommande }}</span>
        </div>
      }
    </div>
  </div>

  <!-- Client -->
  @if (client(); as c) {
    <div class="recap-section">
      <h3>{{ 'INVOICING.STEP_RECAP.CLIENT_TITLE' | translate }}</h3>
      <div class="recap-grid">
        <div class="recap-row">
          <span class="recap-label">{{ 'INVOICING.STEP_RECAP.CLIENT_NAME' | translate }}</span>
          <span class="recap-val">{{ c.clientName }}</span>
        </div>
        @if (c.address) {
          <div class="recap-row">
            <span class="recap-label">{{ 'INVOICING.STEP_RECAP.CLIENT_ADDRESS' | translate }}</span>
            <span class="recap-val">{{ c.address }}</span>
          </div>
        }
        @if (c.taxId) {
          <div class="recap-row">
            <span class="recap-label">{{ 'INVOICING.STEP_RECAP.CLIENT_TAX_ID' | translate }}</span>
            <span class="recap-val">{{ c.taxId }}</span>
          </div>
        }
        @if (billingContact(); as bc) {
          <div class="recap-row">
            <span class="recap-label">{{ 'INVOICING.STEP_RECAP.CLIENT_REFERENT' | translate }}</span>
            <span class="recap-val">
              {{ bc.fullName }}@if (bc.email) { — {{ bc.email }} }
            </span>
          </div>
        }
      </div>
    </div>
  }

  <!-- Lignes -->
  <div class="recap-section">
    <h3>{{ 'INVOICING.STEP_RECAP.LINES_TITLE' | translate }}</h3>
    <table class="recap-lines">
      <thead>
        <tr>
          @if (isCombined()) {
            <th>{{ 'INVOICING.STEP_RECAP.AFFAIRE' | translate }}</th>
          }
          <th>{{ 'INVOICING.STEP_RECAP.DESC' | translate }}</th>
          @if (usesAvancementColumns()) {
            <th>{{ 'INVOICING.STEP_LINES.BUDGET_AFFAIRE' | translate }}</th>
            <th>{{ 'INVOICING.STEP_LINES.PCT_FACTURE' | translate }}</th>
            <th>{{ 'INVOICING.STEP_LINES.PCT_AVANCEMENT' | translate }}</th>
            <th>{{ 'INVOICING.STEP_LINES.PCT_A_FACTURER' | translate }}</th>
            <th>{{ 'INVOICING.STEP_LINES.MONTANT_HT' | translate }}</th>
          } @else {
            <th>{{ 'INVOICING.STEP_RECAP.QTY' | translate }}</th>
            <th>{{ 'INVOICING.STEP_RECAP.UNIT_PRICE' | translate }}</th>
          }
          <th>{{ 'INVOICING.STEP_RECAP.VAT' | translate }}</th>
          @if (usesAvancementColumns()) {
            <th>{{ 'INVOICING.STEP_RECAP.TOTAL_TTC' | translate }}</th>
          } @else {
            <th>{{ 'INVOICING.STEP_RECAP.TOTAL_HT' | translate }}</th>
            <th>{{ 'INVOICING.STEP_RECAP.TOTAL_TTC' | translate }}</th>
          }
        </tr>
      </thead>
      <tbody>
        @for (l of linesData().lines; track $index) {
          <tr>
            @if (isCombined()) {
              <td>{{ affaireLabel(l.affaireId) }}</td>
            }
            <td>{{ l.description }}</td>
            @if (usesAvancementColumns()) {
              <td class="num">{{ formatAmount(l.budgetAffaire ?? 0) }}</td>
              <td class="num">{{ l.pctFacture ?? 0 }}%</td>
              <td class="num">{{ l.pctAvancement ?? 0 }}%</td>
              <td class="num">{{ l.pctAFacturer ?? 0 }}%</td>
              <td class="num">{{ formatAmount(l.quantity * l.unitRate) }}</td>
            } @else {
              <td class="num">{{ l.quantity }}</td>
              <td class="num">{{ formatAmount(l.unitRate) }}</td>
            }
            <td class="num">{{ l.vatRatePct }}%</td>
            @if (usesAvancementColumns()) {
              <td class="num">{{ formatAmount(l.quantity * l.unitRate * (1 + l.vatRatePct / 100)) }}</td>
            } @else {
              <td class="num">{{ formatAmount(l.quantity * l.unitRate) }}</td>
              <td class="num">{{ formatAmount(l.quantity * l.unitRate * (1 + l.vatRatePct / 100)) }}</td>
            }
          </tr>
        }
      </tbody>
      <tfoot>
        <tr>
          @if (usesAvancementColumns()) {
            <td [attr.colspan]="isCombined() ? 8 : 7" class="total-label">{{ 'INVOICING.STEP_RECAP.TOTAL' | translate }}</td>
            <td class="num total-ttc">{{ formatAmount(totalTtc()) }}</td>
          } @else {
            <td colspan="4" class="total-label">{{ 'INVOICING.STEP_RECAP.TOTAL' | translate }}</td>
            <td class="num total-ht">{{ formatAmount(totalHt()) }}</td>
            <td class="num total-ttc">{{ formatAmount(totalTtc()) }}</td>
          }
        </tr>
      </tfoot>
    </table>
  </div>

  @if (deductionBreakdown().length > 0) {
    <div class="recap-section deduction-breakdown">
      @for (d of deductionBreakdown(); track d.label) {
        <div class="reminder-preview-row">
          <span class="rp-label">{{ d.label }}</span>
          <span class="rp-date">-{{ formatAmount(d.total) }}</span>
        </div>
      }
      <div class="reminder-preview-row net-payable-row">
        <span class="rp-label">{{ 'INVOICING.STEP_RECAP.NET_PAYABLE' | translate }}</span>
        <span class="rp-date">{{ formatAmount(netPayable()) }}</span>
      </div>
    </div>
  }

  <!-- Rappels planifiés -->
  <div class="recap-section">
    <h3>{{ 'INVOICING.STEP_RECAP.REMINDERS_TITLE' | translate }}</h3>
    <div class="reminder-preview-list">
      @for (r of reminderPreview(); track r.label) {
        <div class="reminder-preview-row">
          <span class="rp-label">{{ r.label }}</span>
          <span class="rp-date">{{ r.date }}</span>
        </div>
      }
    </div>
  </div>

  @if (serverError()) {
    <div class="server-error">{{ serverError() }}</div>
  }

  @if (wipSyncWarning()) {
    <div class="wip-sync-warning">{{ wipSyncWarning() }}</div>
  }

  @if (savedInvoiceId(); as invId) {
    <!-- Post-enregistrement : on ne navigue plus automatiquement — l'export PDF (mode
         AV) doit rester possible depuis CETTE étape, donc on affiche les actions ici
         plutôt que de quitter immédiatement vers le détail de la facture. -->
    <div class="recap-success">
      <span class="material-symbols-outlined">check_circle</span>
      <span>{{ 'INVOICING.STEP_RECAP.SAVED_MSG' | translate }}</span>
      <div class="recap-success-actions">
        @if (usesAvancementColumns()) {
          <button type="button" class="btn-draft" [disabled]="exportingPdf()" (click)="exportPdf(invId)">
            <span class="material-symbols-outlined">picture_as_pdf</span>
            {{ exportingPdf() ? ('INVOICING.STEP_RECAP.EXPORTING' | translate) : ('INVOICING.STEP_RECAP.EXPORT_PDF' | translate) }}
          </button>
        }
        <!-- Facture d'une seule affaire : lien vers sa fiche. Une facture combinée
             (plusieurs affaires, affaireId null) n'a pas de fiche unique : pas de bouton. -->
        @if (affaireData().affaireId; as affId) {
          <button type="button" class="btn-draft" (click)="goToAffaire(affId)">
            <span class="material-symbols-outlined">work</span>
            {{ 'INVOICING.STEP_RECAP.VIEW_AFFAIRE' | translate }}
          </button>
        }
        <button type="button" class="btn-submit" (click)="goToInvoice(invId)">
          {{ 'INVOICING.STEP_RECAP.VIEW_INVOICE' | translate }}
          <span class="material-symbols-outlined">arrow_forward</span>
        </button>
      </div>
    </div>
    @if (exportError()) {
      <div class="server-error">{{ exportError() }}</div>
    }
  } @else if (showActions()) {
  <div class="step-actions">
    <button type="button" class="btn-back" (click)="prevStep.emit()">
      <span class="material-symbols-outlined">arrow_back</span>
      {{ 'INVOICING.STEP_RECAP.BACK' | translate }}
    </button>
    <div class="recap-actions">
      <button type="button" class="btn-draft" [disabled]="saving()" (click)="saveDraft()">
        <span class="material-symbols-outlined">save</span>
        {{ saving()
            ? ('INVOICING.STEP_RECAP.SAVING' | translate)
            : (amendMode() ? ('INVOICING.STEP_RECAP.SAVE_AMEND' | translate) : ('INVOICING.STEP_RECAP.DRAFT' | translate)) }}
      </button>
      @if (!amendMode()) {
        <button type="button" class="btn-submit" [disabled]="saving()" (click)="saveAndSubmit()">
          {{ saving() ? ('INVOICING.STEP_RECAP.SENDING' | translate) : ('INVOICING.STEP_RECAP.SUBMIT' | translate) }}
          <span class="material-symbols-outlined">send</span>
        </button>
      }
    </div>
  </div>
  }
</div>
  `,
  styleUrl: './step.component.scss',
})
export class StepRecapComponent {
  private readonly svc          = inject(InvoiceService);
  private readonly clientSvc    = inject(ClientService);
  private readonly contactSvc   = inject(ClientContactService);
  private readonly affSvc       = inject(AffaireService);
  private readonly router       = inject(Router);
  private readonly paths        = inject(FinancePaths);
  private readonly route        = inject(ActivatedRoute);
  private readonly translate    = inject(TranslateService);
  private readonly factListSvc  = inject(FactListService);
  private readonly currencyContext = inject(CurrencyContextService);

  showActions    = input<boolean>(true);
  affaireData    = input.required<StepAffaireValue>();
  linesData      = input.required<StepLinesValue>();
  conditionsData = input.required<StepConditionsValue>();
  /** Non-null when editing an existing DRAFT — saveDraft/saveAndSubmit then call
   * updateDraft() on this id instead of creating a new invoice. */
  editInvoiceId  = input<number | null>(null);
  /** When true, saveOrUpdateDraft() calls amendEmittedInvoice() instead of updateDraft() —
   * set by invoice-new.component.ts when the loaded invoice is EMITTED/SENT, not DRAFT. */
  amendMode      = input<boolean>(false);
  prevStep       = output<void>();

  saving         = signal(false);
  serverError    = signal<string | null>(null);
  wipSyncWarning = signal<string | null>(null);

  /** Fiche client complète (nom, adresse, matricule fiscal, contact) — le reste du
   * wizard ne porte que `clientId`, jamais l'objet complet. */
  readonly client = signal<ClientDetailDto | null>(null);

  /** Non-null une fois le brouillon enregistré — bascule le pied de page vers le
   * panneau "Exporter en PDF / Voir la facture" plutôt que de naviguer aussitôt. */
  readonly savedInvoiceId = signal<number | null>(null);
  readonly exportingPdf   = signal(false);
  readonly exportError    = signal<string | null>(null);

  constructor() {
    effect(() => {
      const clientId = this.affaireData().clientId;
      if (clientId) {
        this.clientSvc.getClient(clientId).subscribe({
          next:  c => this.client.set(c),
          error: () => this.client.set(null),
        });
      } else {
        this.client.set(null);
      }
    });

    // Le référent imprimé sur la facture est celui de L'AFFAIRE, pas le contact unique
    // du client : c'est lui qui recevra le PDF par mail. Le récapitulatif doit donc
    // montrer le même nom que le document.
    effect(() => {
      const affaireId = this.affaireData().affaireId;
      if (!affaireId) { this.affaireContacts.set([]); return; }
      this.contactSvc.getAffaireContacts(affaireId)
        .subscribe(list => this.affaireContacts.set(list));
    });

    effect(() => {
      if (this.isCombined()) {
        this.resolveAffaireLabels(this.linesData().lines.map(l => l.affaireId));
      }
    });

    effect(() => {
      const paysId = this.affaireData().paysId;
      if (!paysId) { this.invoiceTypeValues.set([]); return; }
      this.factListSvc.getListValues('INVOICE_TYPE', paysId)
        .subscribe(values => this.invoiceTypeValues.set(values));
    });
  }

  private readonly affaireContacts = signal<AffaireContactDto[]>([]);

  /**
   * Le destinataire des factures de l'affaire : le contact marqué « Référent », sinon le
   * premier rattaché — le même ordre que la résolution serveur.
   */
  readonly billingContact = computed<AffaireContactDto | null>(() => {
    const list = this.affaireContacts();
    return list.find(c => c.isBilling) ?? list[0] ?? null;
  });

  /** Liste INVOICE_TYPE de /finance/admin — même source que le choix fait à l'étape 1
   * (déjà en cache dans FactListService, pas de second appel). */
  private readonly invoiceTypeValues = signal<ListValueDto[]>([]);

  readonly invoiceTypeLabel = computed(() =>
    invoiceTypeLabel(this.invoiceTypeValues(), this.affaireData().invoiceType, this.translate));

  /** AV (Forfaitaire) et T&M (WIP validé) affichent budget/%avancement au lieu de
   * Qté/PU HT — mêmes colonnes qu'à la saisie (step-lines) et qu'à la fiche facture
   * une fois enregistrée (invoice-detail), pour ne jamais montrer une vue différente
   * de ce que l'utilisateur vient de saisir/valider. */
  readonly usesAvancementColumns = computed(() => {
    const mode = this.affaireData().billingMode;
    return mode === 'FORFAIT' || mode === 'REGIE' || mode === 'LIVRABLE' || mode === 'TS' || mode === 'MIXED';
  });

  /** Combined (multi-affaire) invoice -- each line carries its own affaireId/billingMode
   * (see StepLinesValue), so the recap table must show which affaire each line belongs to
   * (the Affaire column below) -- the one screen a DF validator needs it most, right before
   * committing. Detected via a null affaireId (the real, universal signal), NOT
   * billingMode === 'MIXED': a combined invoice whose lines all share the same mode keeps
   * that single mode as its billingMode and only gets literal "MIXED" when the combined
   * lines actually span different modes (see DFValidationService). Same-affaire combined
   * invoices carry a real affaireId since 2026-11-11 -- see isCombinedStepValue(). */
  readonly isCombined = computed(() => isCombinedStepValue(this.affaireData()));

  /** affaireId -> "REF — Intitulé", resolved once per distinct affaireId among the combined
   * invoice's lines. Empty until resolveAffaireLabels() resolves (see the effect in the
   * constructor) -- same pattern as step-lines.component.ts / invoice-detail.component.ts. */
  readonly affaireLabels = signal<Map<number, string>>(new Map());

  private resolveAffaireLabels(affaireIds: (number | null | undefined)[]): void {
    const distinct = [...new Set(affaireIds.filter((id): id is number => id != null))];
    if (distinct.length === 0) return;
    forkJoin(distinct.map(id => this.affSvc.getAffaire(id))).subscribe({
      next: affaires => {
        const map = new Map<number, string>();
        for (const a of affaires) map.set(a.id, `${a.reference} — ${a.intitule}`);
        this.affaireLabels.set(map);
      },
    });
  }

  affaireLabel(affaireId: number | null | undefined): string {
    if (affaireId == null) return '—';
    return this.affaireLabels().get(affaireId) ?? `#${affaireId}`;
  }

  readonly totalHt = computed(() =>
    this.linesData().lines.reduce((s, l) => s + l.quantity * l.unitRate, 0)
  );
  readonly totalTtc = computed(() =>
    this.linesData().lines.reduce((s, l) => s + l.quantity * l.unitRate * (1 + l.vatRatePct / 100), 0)
  );

  private deductionTotalFor(columnPosition: 1 | 2 | 3): number {
    return this.linesData().lines.reduce((s, l) => {
      const pct = (l as unknown as Record<string, number | undefined>)[`deductionPct${columnPosition}`];
      if (!pct) return s;
      // Assiette TTC (pas HT) -- même base que InvoiceService.computeDeductionTotal côté serveur.
      const ttc = l.quantity * l.unitRate * (1 + l.vatRatePct / 100);
      return s + ttc * (pct / 100);
    }, 0);
  }

  readonly deductionBreakdown = computed(() => {
    const cols = this.linesData().deductionColumns ?? [null, null, null];
    return [0, 1, 2]
      .map(i => ({ label: cols[i], total: this.deductionTotalFor((i + 1) as 1 | 2 | 3) }))
      .filter((d): d is { label: string; total: number } => !!d.label && d.total > 0);
  });

  readonly netPayable = computed(() =>
    this.totalTtc() - this.deductionBreakdown().reduce((s, d) => s + d.total, 0)
  );

  readonly reminderPreview = computed(() => {
    this.translate.currentLang();
    const echeance = this.conditionsData().dateEcheance;
    if (!echeance) return [];
    const t = (k: string) => this.translate.instant(k);
    const due = new Date(echeance);
    const offsetDays = (d: number) => {
      const dt = new Date(due); dt.setDate(dt.getDate() + d);
      return this.formatDate(dt.toISOString().slice(0, 10));
    };
    return [
      { label: t('INVOICING.STEP_RECAP.REMINDERS.J_MINUS_7'), date: offsetDays(-7) },
      { label: t('INVOICING.STEP_RECAP.REMINDERS.J0'),        date: offsetDays(0)  },
      { label: t('INVOICING.STEP_RECAP.REMINDERS.J7'),        date: offsetDays(7)  },
      { label: t('INVOICING.STEP_RECAP.REMINDERS.J15'),       date: offsetDays(15) },
      { label: t('INVOICING.STEP_RECAP.REMINDERS.J30'),       date: offsetDays(30) },
    ];
  });

  conditionLabel(code: string): string {
    return CONDITIONS_PAIEMENT[code as keyof typeof CONDITIONS_PAIEMENT] ?? code;
  }

  /** Le corps envoyé à l'enregistrement — public pour « Voir la facture » de la barre
   * d'actions, qui prévisualise exactement ce qui sera enregistré. */
  buildRequest() {
    const a = this.affaireData(), l = this.linesData(), c = this.conditionsData();
    const cols = l.deductionColumns ?? [null, null, null];
    return {
      paysId:        a.paysId,
      affaireId:     a.affaireId,
      clientId:      a.clientId,
      invoiceType:   a.invoiceType,
      billingMode:   a.billingMode,
      currency:      a.currency,
      tsId:          a.tsId,
      // yyyy-MM-dd only: the backend field is a LocalDate (see invoice-new's seed).
      emittedAt:     c.dateEmission ? c.dateEmission.slice(0, 10) : null,
      dueDate:       c.dateEcheance,
      notes:         c.notes,
      conditionsPaiement: c.conditionsPaiement,
      bonDeCommande: c.bonDeCommande,
      deductionLabel1: cols[0] ?? null,
      deductionLabel2: cols[1] ?? null,
      deductionLabel3: cols[2] ?? null,
      lines:         l.lines,
      periodFrom:    l.periodFrom,
      periodTo:      l.periodTo,
      invoiceNumber: c.invoiceNumber || null,
    };
  }

  /** createDraft (new invoice), updateDraft (editing a DRAFT), or amendEmittedInvoice
   * (editing an already-EMITTED/SENT invoice) — same request shape for all three. */
  private saveOrUpdateDraft() {
    const id = this.editInvoiceId();
    if (id == null) return this.svc.createDraft(this.buildRequest());
    return this.amendMode()
      ? this.svc.amendEmittedInvoice(id, this.buildRequest())
      : this.svc.updateDraft(id, this.buildRequest());
  }

  saveDraft(): void {
    this.saving.set(true);
    this.serverError.set(null);
    this.wipSyncWarning.set(null);
    this.saveOrUpdateDraft().subscribe({
      next:  inv => {
        this.saving.set(false);
        this.savedInvoiceId.set(inv.id);
        if (this.amendMode()) this.wipSyncWarning.set(inv.wipSyncWarning ?? null);
      },
      error: err => { this.saving.set(false); this.serverError.set(err?.error?.message ?? 'Erreur.'); },
    });
  }

  saveAndSubmit(): void {
    this.saving.set(true);
    this.serverError.set(null);
    this.saveOrUpdateDraft().subscribe({
      next: inv => {
        this.svc.submit(inv.id).subscribe({
          next:  () => { this.saving.set(false); this.savedInvoiceId.set(inv.id); },
          error: err => { this.saving.set(false); this.serverError.set(err?.error?.message ?? 'Erreur lors de la soumission.'); },
        });
      },
      error: err => { this.saving.set(false); this.serverError.set(err?.error?.message ?? 'Erreur.'); },
    });
  }

  goToAffaire(id: number): void {
    this.router.navigate(this.paths.affaire(id));
  }

  goToInvoice(id: number): void {
    this.router.navigate(this.paths.invoice(id));
  }

  /** Télécharge l'aperçu PDF (brouillon, non numéroté — mode AV uniquement). */
  exportPdf(id: number): void {
    this.exportingPdf.set(true);
    this.exportError.set(null);
    this.svc.exportPdfPreview(id, this.translate.currentLang() ?? undefined).subscribe({
      next: blob => {
        this.exportingPdf.set(false);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `facture-apercu-${id}.pdf`;
        a.click();
        URL.revokeObjectURL(url);
      },
      error: (err: unknown) => {
        this.exportingPdf.set(false);
        this.readBlobError(err).then(msg => this.exportError.set(msg));
      },
    });
  }

  /** Avec `responseType: 'blob'`, le corps d'une réponse d'erreur arrive AUSSI en Blob
   * (jamais déjà parsé en JSON) — il faut le relire en texte pour en extraire le
   * vrai message (`ProblemDetail.detail` côté backend), sinon `err.error?.detail`
   * vaut toujours `undefined`. */
  private async readBlobError(err: unknown): Promise<string> {
    const fallback = "Erreur lors de l'export PDF.";
    const body = (err as { error?: unknown } | null)?.error;
    if (body instanceof Blob) {
      try {
        const text = await body.text();
        const parsed = JSON.parse(text);
        return parsed?.detail ?? parsed?.message ?? fallback;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }

  formatAmount(v: number): string {
    return new Intl.NumberFormat('fr-FR', {
      style: 'currency', currency: this.affaireData().currency ?? this.currencyContext.defaultCurrency() ?? 'EUR',
    }).format(v);
  }

  formatDate(d: string): string {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
  }
}
