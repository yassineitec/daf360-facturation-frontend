import { Injectable, inject } from '@angular/core';
import { HttpClient }          from '@angular/common/http';
import { Observable }          from 'rxjs';
import { environment }         from '../../../../environments/environment';
import { LivrableBatchDto } from '../livrable.model';
import { EmailPreviewDto } from '../wip/wip.model';
import { UserStore }           from '../../../core/user.store';

// ── Statut enums ──────────────────────────────────────────────────────────────

export type BillingLineStatut= 'EN_ATTENTE_CLIENT' | 'EN_ATTENTE_DF' | 'VALIDE_DF' | 'FACTURE' | 'A_VERIFIER' | 'RETOURNE' | 'ANNULE';
export type JalonStatut      = 'A_FACTURER' | 'EN_ATTENTE_VALIDATION' | 'FACTURE' | 'ANNULE';
// Les quatre valeurs de la contrainte `CK_Expense_Statut`. `REFUSE` n'existe pas en
// base — c'est `REJETE` — et le code le cherchait donc en vain : un frais rejeté
// n'était jamais reconnu et son statut s'affichait brut.
export type ExpenseStatut    = 'EN_ATTENTE' | 'VALIDE' | 'REJETE' | 'INTEGRE';

// ── Core DTOs ─────────────────────────────────────────────────────────────────

export interface BillingLineDto {
  id:          number;
  affaireId:   number;
  reference:   string;
  periode:     string | null;
  dateBilling: string;
  montantHt:   number;
  mode:        string;
  wip:         number;
  statut:      BillingLineStatut;
  factureRef:  string | null;
  motifRetour: string | null;
  /** Set once DF validation has created the draft invoice for this line
   * (DFValidationService.validateDF) — null before that. */
  invoiceId?:  number | null;
}

/** One billing line DFValidationService.validateDFCombined() left out of the combined
 * invoice -- either it failed its own validation or its affaire's currency/pays didn't
 * match the rest of the selection. */
export interface SkippedLineDto {
  lineId:    number;
  affaireId: number;
  reason:    string;
}

/** Response of the now-combined-invoice-aware validate-batch endpoint -- unlike the
 * per-affaire batching it replaces, there is only ever one invoice now. */
export interface DFCombinedValidationResultDto {
  invoiceId: number;
  skipped:   SkippedLineDto[];
}

export interface JalonDto {
  id:        number;
  affaireId: number;
  ordre:     number;
  label:     string;
  montant:   number;
  echeance:  string | null;
  statut:    JalonStatut;
}

/**
 * Aligné champ pour champ sur `ExpenseItemDto` du backend — il ne l'était pas.
 *
 * L'interface déclarait `categorie`, `dateDepense` et `soumisAt`, trois noms que le
 * serveur n'envoie jamais (`expenseCategoryId`, `expenseDate`, `createdAt`) : la
 * catégorie, la date et l'horodatage étaient donc systématiquement vides dans le
 * tableau des frais. Les champs de validation et de rejet, eux, n'étaient pas déclarés
 * du tout, alors qu'ils portent l'essentiel de l'historique.
 */
export interface ExpenseDto {
  id:                number;
  affaireId:         number;
  userId:            number;
  expenseCategoryId: number;
  montant:           number;
  devise:            string;
  expenseDate:       string;
  commentaire:       string | null;
  /** Null depuis que le justificatif dépend de la catégorie (V32/V33). */
  justificatifUrl:   string | null;
  justificatifName:  string | null;
  statut:            ExpenseStatut;
  billingLotId:      number | null;
  /** Facture (brouillon ou au-delà) à laquelle ce frais est rattaché — null tant qu'il
   * n'a pas été ajouté comme ligne « remboursable » d'une facture. */
  invoiceId?:        number | null;
  motifRejet:        string | null;
  validatedBy:       number | null;
  validatedAt:       string | null;
  createdAt:         string;
  /** Suppression logique (colonne is_deleted) ; deletedAt / deletedBy renseignés
   * seulement dans `getDeletedExpenses`. */
  deleted?:          boolean;
  deletedAt?:        string | null;
  deletedBy?:        number | null;
}

export interface AuditLogEntryDto {
  id:          number;
  action:      string;
  entityType:  string;
  entityId:    number;
  userId:      number;
  userNom:     string;
  commentaire: string | null;
  createdAt:   string;
}

// ── Extended DTOs for approval queue (backend adds affaire context) ────────────

/** Deliberately not `extends JalonDto` — field names don't match what the backend actually
 * sends; this interface mirrors the backend's record field-for-field instead. */
export interface PendingJalonDto {
  id:                 number;
  affaireId:          number;
  affaireRef:         string;
  affaireIntitule:    string;
  label:              string;
  montant:            number;
  datePrevisionnelle: string | null;
  statut:             JalonStatut;
  ordre:              number;
}

export interface PendingBillingLineDto extends BillingLineDto {
  affaireRef:      string;
  affaireIntitule: string;
  /** Devise de la ligne (celle de la future facture) : convertie au taux du mois de `dateBilling`. */
  devise?:         string | null;
}

/** One row per LIVRABLE batch sitting at EN_ATTENTE_DF, cross-affaire — mirrors the
 * backend's PendingLivrableBatchDto. Grouped by batch, unlike PendingBillingLineDto which
 * every other mode still lists one row per document/line. */
export interface PendingLivrableBatchDto {
  batchId:         number;
  affaireId:       number;
  affaireRef:      string;
  affaireIntitule: string;
  documentCount:   number;
  combinedMontant: number;
  billingDate:     string;
  /** Devise du lot : convertie au taux du mois de `billingDate`. */
  devise?:         string | null;
}

/**
 * Mirrors the backend's PendingCreditNoteDto. Unlike the three lists above, a credit
 * note isn't a BillingLine — it's a real Invoice (invoiceType=CREDIT_NOTE) submitted
 * directly at creation (see InvoiceService.createCreditNote), so validating one goes
 * through the ordinary invoicing approve+emit endpoints (InvoiceService in the
 * `invoicing` module), not DFValidationService.
 */
export interface PendingCreditNoteDto {
  id:                   number;
  affaireId:            number | null;
  affaireRef:           string | null;
  affaireIntitule:      string | null;
  linkedInvoiceId:      number | null;
  linkedInvoiceNumber:  string | null;
  montantTtc:           number;
  creditNoteReason:     string | null;
  creditNoteReasonFree: string | null;
  submittedAt:          string;
  /** Copied from the original invoice at creation — FORFAIT/REGIE/LIVRABLE, routes this
   * credit note into the matching approval-queue tab. */
  billingMode:          string | null;
  /** Devise de l'avoir : converti au taux du mois de soumission. */
  devise?:              string | null;
}

// ── Service ──────────────────────────────────────────────────────────────────

@Injectable({ providedIn: 'root' })
export class BillingService {
  private readonly http = inject(HttpClient);
  private readonly store = inject(UserStore);
  private readonly base = `${environment.factApiUrl}/api/fact`;
  private readonly opts = { withCredentials: true };

  // ── Jalons (JAL) ──────────────────────────────────────────────────────────

  getJalons(affaireId: number): Observable<JalonDto[]> {
    return this.http.get<JalonDto[]>(
      `${this.base}/billing/jal/${affaireId}/jalons`, this.opts);
  }

  submitJalon(jalonId: number): Observable<JalonDto> {
    return this.http.post<JalonDto>(
      `${this.base}/billing/jalons/${jalonId}/submit`, {}, this.opts);
  }

  validateJalon(jalonId: number): Observable<JalonDto> {
    return this.http.post<JalonDto>(
      `${this.base}/billing/jal/jalons/${jalonId}/validate`, {}, this.opts);
  }

  refuseJalon(jalonId: number, motif: string): Observable<JalonDto> {
    return this.http.post<JalonDto>(
      `${this.base}/billing/jal/jalons/${jalonId}/refuse`, { motif }, this.opts);
  }

  // ── Billing Lines ──────────────────────────────────────────────────────────

  getBillingLines(affaireId: number): Observable<BillingLineDto[]> {
    return this.http.get<BillingLineDto[]>(
      `${this.base}/affaires/${affaireId}/billing-lines`, this.opts);
  }

  createBillingLineTM(affaireId: number, body: { periode: string; montantHt: number }): Observable<BillingLineDto> {
    return this.http.post<BillingLineDto>(
      `${this.base}/affaires/${affaireId}/billing-lines/tm`, body, this.opts);
  }

  createBillingLineCP(affaireId: number, body: { periode: string; montantHt: number; note?: string | null }): Observable<BillingLineDto> {
    return this.http.post<BillingLineDto>(
      `${this.base}/affaires/${affaireId}/billing-lines/cp`, body, this.opts);
  }

  validateDF(lineId: number): Observable<BillingLineDto> {
    return this.http.post<BillingLineDto>(
      `${this.base}/billing/df/lines/${lineId}/validate`, {}, this.opts);
  }

  /** Bulk variant of validateDF() -- builds ONE invoice from lines that may span several
   * affaires, billing modes, and clients. `clientId` is only required when the selected
   * lines' affaires don't already share one client. */
  validateDFBatch(lineIds: number[], clientId?: number | null): Observable<DFCombinedValidationResultDto> {
    return this.http.post<DFCombinedValidationResultDto>(
      `${this.base}/billing/df/lines/validate-batch`, { lineIds, clientId: clientId ?? null }, this.opts);
  }

  returnDF(lineId: number, motif: string): Observable<BillingLineDto> {
    return this.http.post<BillingLineDto>(
      `${this.base}/billing/df/lines/${lineId}/return`,
      { actionType: 'RETOURNE', motif }, this.opts);
  }

  cancelLine(lineId: number, motif: string): Observable<BillingLineDto> {
    return this.http.post<BillingLineDto>(
      `${this.base}/billing/df/lines/${lineId}/return`,
      { actionType: 'ANNULE', motif }, this.opts);
  }

  // ── Expenses (RMB) ─────────────────────────────────────────────────────────

  /** Modification d'un frais (2026-12-11) — même multipart que la saisie. */
  updateExpense(expenseId: number, formData: FormData): Observable<ExpenseDto> {
    return this.http.put<ExpenseDto>(
      `${this.base}/billing/rmb/expenses/${expenseId}`, formData, this.opts);
  }

  submitExpense(affaireId: number, formData: FormData): Observable<ExpenseDto> {
    return this.http.post<ExpenseDto>(
      `${this.base}/billing/rmb/${affaireId}/expenses`, formData, this.opts);
  }

  getExpenses(affaireId: number): Observable<ExpenseDto[]> {
    return this.http.get<ExpenseDto[]>(
      `${this.base}/billing/rmb/${affaireId}/expenses`, this.opts);
  }

  /** Frais VALIDE, non encore facturés, dans la devise de l'affaire — pour le picker de la facture. */
  getBillableExpenses(affaireId: number, devise: string): Observable<ExpenseDto[]> {
    return this.http.get<ExpenseDto[]>(
      `${this.base}/billing/rmb/${affaireId}/expenses/billable?devise=${encodeURIComponent(devise)}`,
      this.opts);
  }

  validateExpense(expenseId: number): Observable<ExpenseDto> {
    return this.http.post<ExpenseDto>(
      `${this.base}/billing/rmb/expenses/${expenseId}/validate`, {}, this.opts);
  }

  refuseExpense(expenseId: number, motif: string): Observable<ExpenseDto> {
    return this.http.post<ExpenseDto>(
      `${this.base}/billing/rmb/expenses/${expenseId}/reject`, { motif }, this.opts);
  }

  /** Suppression logique (frais EN_ATTENTE ou REJETE non facturé). */
  deleteExpense(expenseId: number): Observable<void> {
    return this.http.delete<void>(
      `${this.base}/billing/rmb/expenses/${expenseId}`, this.opts);
  }

  /** Restauration d'un frais supprimé : il revient avec son statut d'avant. */
  restoreExpense(expenseId: number): Observable<ExpenseDto> {
    return this.http.post<ExpenseDto>(
      `${this.base}/billing/rmb/expenses/${expenseId}/restore`, {}, this.opts);
  }

  /** Frais supprimés de l'affaire, avec `deletedAt` / `deletedBy`. */
  getDeletedExpenses(affaireId: number): Observable<ExpenseDto[]> {
    return this.http.get<ExpenseDto[]>(
      `${this.base}/billing/rmb/${affaireId}/expenses/deleted`, this.opts);
  }

  // ── Approval Queues ────────────────────────────────────────────────────────

  getPendingJalons(): Observable<PendingJalonDto[]> {
    return this.http.get<PendingJalonDto[]>(
      `${this.base}/billing/pending-rf/jalons`, this.opts);
  }

  /** `paysId` : drapeau de la navbar (pays de l'affaire) ; absent = tous les pays. */
  getPendingDFLines(paysId?: number | string | null): Observable<PendingBillingLineDto[]> {
    return this.http.get<PendingBillingLineDto[]>(
      `${this.base}/billing/pending-df`, this.paysOpts(paysId));
  }

  /** LIVRABLE's own grouped-by-batch pending-DF listing — excluded from getPendingDFLines()
   * on the backend so a multi-document submission shows as one row here instead of several
   * ungrouped ones there. */
  getPendingLivrableBatches(paysId?: number | string | null): Observable<PendingLivrableBatchDto[]> {
    return this.http.get<PendingLivrableBatchDto[]>(
      `${this.base}/billing/pending-df/livrable-batches`, this.paysOpts(paysId));
  }

  /** Credit notes (avoirs) sitting SUBMITTED, cross-affaire — see PendingCreditNoteDto. */
  getPendingCreditNotes(paysId?: number | string | null): Observable<PendingCreditNoteDto[]> {
    return this.http.get<PendingCreditNoteDto[]>(
      `${this.base}/billing/pending-df/credit-notes`, this.paysOpts(paysId));
  }

  /** `withCredentials` + `?paysId=` quand un pays est choisi. */
  /** Un id finance ou plusieurs séparés par des virgules (`178,63`, drapeaux de la barre). */
  private paysOpts(paysId?: number | string | null) {
    return paysId ? { ...this.opts, params: { paysId: String(paysId) } } : this.opts;
  }

  getLivrableBatchDetail(batchId: number): Observable<LivrableBatchDto> {
    return this.http.get<LivrableBatchDto>(
      `${this.base}/billing/livrable-batches/${batchId}`, this.opts);
  }

  /** Validating creates one shared invoice server-side, emitted immediately — same
   * redirect-on-invoiceId pattern as validateDF() above. */
  validateLivrableBatch(batchId: number): Observable<LivrableBatchDto> {
    return this.http.post<LivrableBatchDto>(
      `${this.base}/billing/livrable-batches/${batchId}/validate`, {}, this.opts);
  }

  /** Bulk variant of validateLivrableBatch() — several batches of the SAME affaire combined
   * into one shared draft invoice. Each returned batch DTO keeps its own documents/entries,
   * but all share the new invoiceId. */
  validateLivrableBatchBatch(batchIds: number[]): Observable<LivrableBatchDto[]> {
    return this.http.post<LivrableBatchDto[]>(
      `${this.base}/billing/livrable-batches/validate-batch`, { batchIds }, this.opts);
  }

  /** Undoes validateDF()/validateLivrableBatch() when the user cancels the invoice stepper
   * they redirect to — deletes the still-DRAFT invoice and puts its line(s) back to
   * EN_ATTENTE_DF, logging a CANCEL_VALIDATE_DF history entry (DFValidationService.revertValidation). */
  revertDfValidation(invoiceId: number): Observable<void> {
    return this.http.post<void>(
      `${this.base}/billing/df/invoices/${invoiceId}/revert`, {}, this.opts);
  }

  /** Same revert, fired while the tab is closing/reloading (InvoiceNewComponent.onPageHide).
   * An HttpClient request is cancelled with the page, so this uses fetch with `keepalive`,
   * which the browser completes after unload — and therefore bypasses the auth interceptor,
   * hence the Bearer token set here by hand. Fire-and-forget: nobody is left to read the
   * response. */
  revertDfValidationOnUnload(invoiceId: number): void {
    const token = this.store.user()?.rhToken;
    fetch(`${this.base}/billing/df/invoices/${invoiceId}/revert`, {
      method: 'POST',
      keepalive: true,
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }).catch(() => { /* page is gone — nothing to report to */ });
  }

  returnLivrableBatch(batchId: number, motif: string): Observable<LivrableBatchDto> {
    return this.http.post<LivrableBatchDto>(
      `${this.base}/billing/livrable-batches/${batchId}/return`,
      { actionType: 'RETOURNE', motif }, this.opts);
  }

  // ── Audit Log ──────────────────────────────────────────────────────────────

  /** Tout le journal de la file (plus de fenêtre des 200 dernières actions), limité aux
   *  affaires des pays du drapeau quand `paysId` est donné. */
  getAuditLog(affaireId?: number, paysId?: number | string | null): Observable<AuditLogEntryDto[]> {
    const params: Record<string, string> = {};
    if (affaireId) params['affaireId'] = String(affaireId);
    else if (paysId) params['paysId'] = String(paysId);
    return this.http.get<AuditLogEntryDto[]>(
      `${this.base}/billing/audit`, { ...this.opts, params });
  }

  /** Full history for one entity (before/after status + who + when) — used by the approval detail page. */
  getAuditByEntity(entityType: string, entityId: number): Observable<EntityAuditLogDto[]> {
    return this.http.get<EntityAuditLogDto[]>(
      `${this.base}/billing/audit/${entityType}/${entityId}`, this.opts);
  }

  // ── Approval detail page — single-item fetches ──────────────────────────────
  // These mirror the REAL backend records field-for-field — their field names deliberately
  // don't match `JalonDto`/`BillingLineDto` above.

  getJalonDetail(jalonId: number): Observable<JalonDetailDto> {
    return this.http.get<JalonDetailDto>(`${this.base}/billing/jal/jalons/${jalonId}`, this.opts);
  }

  getLineDetail(lineId: number): Observable<LineDetailDto> {
    return this.http.get<LineDetailDto>(`${this.base}/billing/df/lines/${lineId}`, this.opts);
  }

  /** Same endpoints as `getJalons`/`getBillingLines`, correctly typed for the detail page. */
  getJalonsDetailed(affaireId: number): Observable<JalonDetailDto[]> {
    return this.http.get<JalonDetailDto[]>(`${this.base}/billing/jal/${affaireId}/jalons`, this.opts);
  }

  getBillingLinesDetailed(affaireId: number): Observable<LineDetailDto[]> {
    return this.http.get<LineDetailDto[]>(`${this.base}/affaires/${affaireId}/billing-lines`, this.opts);
  }
}

export interface EntityAuditLogDto {
  id:           number;
  affaireId:    number | null;
  entityType:   string;
  entityId:     number;
  action:       string;
  actorId:      number;
  actorRole:    string | null;
  statutAvant:  string | null;
  statutApres:  string | null;
  commentaire:  string | null;
  timestampUtc: string;
  billingMode:  string | null;
  metadata:     string | null;
}

export interface JalonDetailDto {
  id:                 number;
  affaireId:          number;
  label:              string;
  description:        string | null;
  montant:            number;
  ordre:              number;
  datePrevisionnelle: string | null;
  statut:             JalonStatut;
  invoiceId:          number | null;
  createdBy:          number | null;
}

export interface LineDetailDto {
  id:               number;
  affaireId:        number;
  billingMode:      string;
  periodYear:       number;
  periodMonth:      number;
  billingDate:      string;
  /** Real date range for a WIP T&M line (arbitrary range, not tied to a calendar month) or
   * an AV line (mirrors its taux's range) — null for every other billing mode, which still
   * only ever has periodYear/periodMonth. */
  periodDateFrom:   string | null;
  periodDateTo:     string | null;
  montantHt:        number;
  tvaRate:          number;
  montantTva:       number;
  montantTtc:       number;
  devise:           string;
  tauxAvancementId: number | null;
  jalonId:          number | null;
  /** Added for TS (Travaux Supplémentaires) — this generic per-affaire endpoint predates TS
   * and was never updated with its own per-mode id column, unlike jalonId above. */
  tsId:             number | null;
  wipAmount:        number | null;
  statut:           BillingLineStatut;
  submittedAt:      string | null;
  rfValidatedBy:    number | null;
  rfValidatedAt:    string | null;
  rfMotif:          string | null;
  dfValidatedBy:    number | null;
  dfValidatedAt:    string | null;
  dfMotif:          string | null;
  invoiceId:        number | null;
  createdBy:        number | null;
  /** WIP T&M client-approval workflow — null for every other billing mode. */
  clientApprovedAmount:     number | null;
  wipCarriedForward:        number | null;
  carriedForwardFromLineId: number | null;
  clientNotifiedAt:         string | null;
}
