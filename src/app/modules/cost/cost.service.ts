import { Injectable, inject }            from '@angular/core';
import { HttpClient, HttpParams }        from '@angular/common/http';
import { Observable, catchError, map, of } from 'rxjs';
import { environment }                   from '../../../environments/environment';
import {
  CostApprovalThresholdDto, CreateCostApprovalThresholdRequest,
  CostLineDto,
  CostInvoiceDto, CreateCostInvoiceRequest, CostInvoiceAttachmentDto, CostInvoiceReglementDto,
  CostInvoiceChangeDto, CostInvoiceImportResult, PageResponse,
  CostReminderDto,
  ForexPreviewDto, CircuitPreviewDto,
  ListValueDto, SupplierSearchItem, SupplierLedgerDto, SupplierCostSummaryDto,
  RateComputationDto, CreateRateComputationRequest, UpdateRateComputationRequest,
  RateComputationLineDto, RateComputationAggregateDto, PoolCompositionDto,
  CreateReglementRequest, UpdateReglementRequest,
} from './cost.model';

@Injectable({ providedIn: 'root' })
export class CostService {

  private readonly base = `${environment.factApiUrl}/api/fact`;
  private readonly http = inject(HttpClient);

  // Cost categories: no dedicated endpoint any more. They are the COST_CATEGORY /
  // COST_SUB_CATEGORY configurable lists — read them with getListValues(type, paysId),
  // manage them in Admin → Listes (V84 retired /cost-categories and its table).

  // ── Approval thresholds ───────────────────────────────────────────────────────

  getThresholds(paysId: number): Observable<CostApprovalThresholdDto[]> {
    const params = new HttpParams().set('pays', String(paysId));
    return this.http.get<CostApprovalThresholdDto[]>(
      `${this.base}/cost/approval-thresholds`, { params },
    ).pipe(catchError(() => of([] as CostApprovalThresholdDto[])));
  }

  createThreshold(dto: CreateCostApprovalThresholdRequest): Observable<CostApprovalThresholdDto> {
    return this.http.post<CostApprovalThresholdDto>(`${this.base}/cost/approval-thresholds`, dto);
  }

  updateThreshold(id: number, patch: { minAmountEur?: number; maxAmountEur?: number | null; approverRoleCode?: string }): Observable<CostApprovalThresholdDto> {
    return this.http.patch<CostApprovalThresholdDto>(
      `${this.base}/cost/approval-thresholds/${id}`, patch,
    );
  }

  deactivateThreshold(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/cost/approval-thresholds/${id}`);
  }

  // ── Cost lines ───────────────────────────────────────────────────────────────

  getCostLines(filter: {
    paysId: number;
    status?: string | null;
    /** Cost-lines-by-supplier (2026-09-09 plan): mutually exclusive with `noSupplier`. */
    supplierId?: number | null;
    /** Cost-lines-by-supplier (2026-09-09 plan): mutually exclusive with `supplierId`. */
    noSupplier?: boolean;
    page?: number;
    size?: number;
    /** `champ,asc|desc` pour le `Pageable` de `GET /cost-lines` (champs de `CostLine`). */
    sort?: string | null;
  }): Observable<PageResponse<CostLineDto>> {
    let params = new HttpParams()
      .set('page', String(filter.page ?? 0))
      .set('size', String(filter.size ?? 25));
    if (filter.paysId)             params = params.set('paysId', String(filter.paysId));
    if (filter.status)             params = params.set('status', filter.status);
    if (filter.supplierId != null) params = params.set('supplierId', String(filter.supplierId));
    if (filter.noSupplier)         params = params.set('noSupplier', 'true');
    if (filter.sort)               params = params.set('sort', filter.sort);
    return this.http.get<PageResponse<CostLineDto>>(`${this.base}/cost-lines`, { params });
  }

  getCostLine(id: number): Observable<CostLineDto> {
    return this.http.get<CostLineDto>(`${this.base}/cost-lines/${id}`);
  }

  // ── Cost invoices (V93) — entry, approval, payment, attachments ──────────────

  getCostInvoices(filter: {
    /** Un id finance, ou plusieurs (`178,63`) ; null = tout le périmètre du rôle. */
    paysId: number | string | null;
    status?: string | null;
    supplierId?: number | null;
    noSupplier?: boolean;
    /** Sélection multiple de statuts (s'ajoute à `status`) ; [] = tous. */
    statuses?: string[];
    /** Recherche + filtres du panneau, appliqués par le serveur avant la pagination. */
    search?: string | null;
    /** Sélection multiple : une facture passe si une de ses lignes a l'une des catégories. */
    categoryIds?: number[];
    /** `yyyy-MM-dd`, bornes incluses sur la date de facture. */
    dateFrom?: string | null;
    dateTo?: string | null;
    /** Bornes incluses sur le TTC en devise locale. */
    amountMin?: number | null;
    amountMax?: number | null;
    page?: number;
    size?: number;
    /** `champ,asc|desc` pour le `Pageable` de `GET /cost-invoices` (champs de `CostInvoice`). */
    sort?: string | null;
  }): Observable<PageResponse<CostInvoiceDto>> {
    let params = new HttpParams()
      .set('page', String(filter.page ?? 0))
      .set('size', String(filter.size ?? 25));
    // « Tous les pays » : pas de paysId du tout (sinon « null » en texte → 500 côté serveur).
    if (filter.paysId != null && filter.paysId !== '') params = params.set('paysId', String(filter.paysId));
    const statuses = [...(filter.status ? [filter.status] : []), ...(filter.statuses ?? [])];
    if (statuses.length)           params = params.set('status', statuses.join(','));
    if (filter.supplierId != null) params = params.set('supplierId', String(filter.supplierId));
    if (filter.noSupplier)         params = params.set('noSupplier', 'true');
    const search = filter.search?.trim();
    if (search)                    params = params.set('search', search);
    if (filter.categoryIds?.length) params = params.set('categoryId', filter.categoryIds.join(','));
    if (filter.dateFrom)           params = params.set('dateFrom', filter.dateFrom);
    if (filter.dateTo)             params = params.set('dateTo', filter.dateTo);
    if (filter.amountMin != null)  params = params.set('amountMin', String(filter.amountMin));
    if (filter.amountMax != null)  params = params.set('amountMax', String(filter.amountMax));
    if (filter.sort)               params = params.set('sort', filter.sort);
    return this.http.get<PageResponse<CostInvoiceDto>>(`${this.base}/cost-invoices`, { params });
  }

  getCostInvoice(id: number): Observable<CostInvoiceDto> {
    return this.http.get<CostInvoiceDto>(`${this.base}/cost-invoices/${id}`);
  }

  createCostInvoice(req: CreateCostInvoiceRequest): Observable<CostInvoiceDto> {
    return this.http.post<CostInvoiceDto>(`${this.base}/cost-invoices`, req);
  }

  /** Full replace of a DRAFT invoice (header + lines); the server recomputes every amount. */
  updateCostInvoice(id: number, req: CreateCostInvoiceRequest): Observable<CostInvoiceDto> {
    return this.http.put<CostInvoiceDto>(`${this.base}/cost-invoices/${id}`, req);
  }

  getSupplierLedger(invoiceId: number): Observable<SupplierLedgerDto> {
    return this.http.get<SupplierLedgerDto>(`${this.base}/cost-invoices/${invoiceId}/supplier-ledger`).pipe(
      catchError(() => of({ supplier: null, rows: [] } as SupplierLedgerDto)),
    );
  }

  /** "By supplier" cards — invoice count + EUR totals per supplier, all statuses. */
  getCostInvoicesBySupplier(paysId: number | string | null, currency?: string): Observable<SupplierCostSummaryDto[]> {
    let params = paysId ? new HttpParams().set('paysId', String(paysId)) : new HttpParams();
    // Devise d'affichage : le serveur convertit chaque période comptable à son taux mensuel (P&L).
    if (currency) params = params.set('currency', currency);
    return this.http.get<SupplierCostSummaryDto[]>(`${this.base}/cost-invoices/by-supplier`, { params }).pipe(
      catchError(() => of([] as SupplierCostSummaryDto[])),
    );
  }

  /** Same ledger as `getSupplierLedger()`, entered directly by supplierId. */
  getLedgerForSupplier(supplierId: number): Observable<SupplierLedgerDto> {
    return this.http.get<SupplierLedgerDto>(`${this.base}/suppliers/${supplierId}/cost-ledger`).pipe(
      catchError(() => of({ supplier: null, rows: [] } as SupplierLedgerDto)),
    );
  }

  // ── Payment (règlement), one per invoice ──────────────────────────────────────

  createReglement(invoiceId: number, req: CreateReglementRequest): Observable<CostInvoiceReglementDto> {
    return this.http.post<CostInvoiceReglementDto>(`${this.base}/cost-invoices/${invoiceId}/reglement`, req);
  }

  updateReglement(reglementId: number, req: UpdateReglementRequest): Observable<CostInvoiceReglementDto> {
    return this.http.put<CostInvoiceReglementDto>(`${this.base}/cost-invoices/reglements/${reglementId}`, req);
  }

  deleteReglement(reglementId: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/cost-invoices/reglements/${reglementId}`);
  }

  getReglement(reglementId: number): Observable<CostInvoiceReglementDto> {
    return this.http.get<CostInvoiceReglementDto>(`${this.base}/cost-invoices/reglements/${reglementId}`);
  }

  // ── Approval workflow (per invoice) ───────────────────────────────────────────

  submitCostInvoice(id: number): Observable<CostInvoiceDto> {
    return this.http.post<CostInvoiceDto>(`${this.base}/cost-invoices/${id}/submit`, {});
  }

  approveCostInvoice(id: number, level: string, comment?: string): Observable<CostInvoiceDto> {
    const params = new HttpParams().set('level', level);
    return this.http.post<CostInvoiceDto>(`${this.base}/cost-invoices/${id}/approve`,
      { comment: comment ?? '' }, { params });
  }

  returnCostInvoice(id: number, level: string, comment: string): Observable<CostInvoiceDto> {
    const params = new HttpParams().set('level', level);
    return this.http.post<CostInvoiceDto>(`${this.base}/cost-invoices/${id}/return`, { comment }, { params });
  }

  rejectCostInvoice(id: number, level: string, comment: string): Observable<CostInvoiceDto> {
    const params = new HttpParams().set('level', level);
    return this.http.post<CostInvoiceDto>(`${this.base}/cost-invoices/${id}/reject`, { comment }, { params });
  }

  // ── Pending approvals queue ────────────────────────────────────────────────

  /** `paysId` : un id finance ou plusieurs (`178,63`) ; null = tout le périmètre du rôle. */
  getPendingApprovals(paysId: number | string | null): Observable<CostInvoiceDto[]> {
    const params = paysId ? new HttpParams().set('pays', String(paysId)) : new HttpParams();
    return this.http.get<CostInvoiceDto[]>(`${this.base}/cost/approvals/pending`, { params }).pipe(
      catchError(() => of([] as CostInvoiceDto[])),
    );
  }

  // ── Edit after validation, DAF only (V94) ─────────────────────────────────────

  /** APPROVED / POSTED invoice: full new content + mandatory justification; status kept. */
  editValidatedCostInvoice(id: number, invoice: CreateCostInvoiceRequest, justification: string): Observable<CostInvoiceDto> {
    return this.http.put<CostInvoiceDto>(`${this.base}/cost-invoices/${id}/validated-edit`, { invoice, justification });
  }

  /** Edits made after validation, newest first. */
  getCostInvoiceChanges(id: number): Observable<CostInvoiceChangeDto[]> {
    return this.http.get<CostInvoiceChangeDto[]>(`${this.base}/cost-invoices/${id}/changes`).pipe(
      catchError(() => of([] as CostInvoiceChangeDto[])),
    );
  }

  // ── Reminders (per invoice) ───────────────────────────────────────────────────

  getCostInvoiceReminders(id: number): Observable<CostReminderDto[]> {
    return this.http.get<CostReminderDto[]>(`${this.base}/cost-invoices/${id}/reminders`).pipe(
      catchError(() => of([] as CostReminderDto[])),
    );
  }

  suspendCostInvoiceReminders(id: number, reason: string | null): Observable<void> {
    return this.http.post<void>(`${this.base}/cost-invoices/${id}/suspend-reminders`, { reason });
  }

  reactivateCostInvoiceReminders(id: number): Observable<void> {
    return this.http.post<void>(`${this.base}/cost-invoices/${id}/reactivate-reminders`, {});
  }

  // ── Historical import (reprise de l'ancienne base) ─────────────────────────────

  /** `dryRun` = check only. Any error → nothing saved (all or nothing). */
  importCostInvoices(file: File, paysId: number, dryRun: boolean): Observable<CostInvoiceImportResult> {
    const form = new FormData();
    form.append('file', file);
    form.append('paysId', String(paysId));
    form.append('dryRun', String(dryRun));
    return this.http.post<CostInvoiceImportResult>(`${this.base}/cost-invoices/import`, form);
  }

  // ── D3-127: Forex preview ──────────────────────────────────────────────────

  /** `invoiceDate` (AAAA-MM-JJ) : taux mensuel de ce mois, comme à l'enregistrement ; absente = mois en cours. */
  getForexPreview(amount: number, currency: string, invoiceDate?: string | null): Observable<ForexPreviewDto> {
    let params = new HttpParams()
      .set('amount', String(amount))
      .set('currency', currency);
    if (invoiceDate) params = params.set('invoiceDate', invoiceDate.slice(0, 10));
    return this.http.get<ForexPreviewDto>(`${this.base}/cost-lines/forex-preview`, { params });
  }

  /** Approval route of an invoice being entered: its TTC in EUR against every category of its lines. */
  getCircuitPreview(
    amountEur: number, paysId: number, costCategoryIds: (number | null | undefined)[] = [],
  ): Observable<CircuitPreviewDto> {
    let params = new HttpParams()
      .set('amountEur', String(amountEur))
      .set('paysId', String(paysId));
    for (const id of new Set(costCategoryIds.filter((c): c is number => c != null))) {
      params = params.append('costCategoryIds', String(id));
    }
    return this.http.get<CircuitPreviewDto>(`${this.base}/cost-lines/circuit-preview`, { params });
  }

  // ── Attachments (per invoice) ──────────────────────────────────────────────

  addAttachment(invoiceId: number, file: File): Observable<CostInvoiceAttachmentDto> {
    const formData = new FormData();
    formData.append('file', file);
    return this.http.post<CostInvoiceAttachmentDto>(`${this.base}/cost-invoices/${invoiceId}/attachments`, formData);
  }

  listAttachments(invoiceId: number): Observable<CostInvoiceAttachmentDto[]> {
    return this.http.get<CostInvoiceAttachmentDto[]>(`${this.base}/cost-invoices/${invoiceId}/attachments`).pipe(
      catchError(() => of([] as CostInvoiceAttachmentDto[])),
    );
  }

  /** The file itself, through the HttpClient so the auth header goes with it. */
  downloadAttachment(invoiceId: number, attachId: number): Observable<Blob> {
    return this.http.get(`${this.base}/cost-invoices/${invoiceId}/attachments/${attachId}/download`,
      { responseType: 'blob' });
  }

  removeAttachment(invoiceId: number, attachId: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/cost-invoices/${invoiceId}/attachments/${attachId}`);
  }

  // ── D3-112: Configurable list values ─────────────────────────────────────────

  getListValues(typeCode: string, paysId?: number): Observable<ListValueDto[]> {
    if (paysId == null) return of([]);
    const params = new HttpParams().set('pays', String(paysId));
    return this.http.get<ListValueDto[]>(`${this.base}/lists/${typeCode}`, { params }).pipe(
      catchError(() => of([] as ListValueDto[])),
    );
  }

  // ── D3-113: Supplier search autocomplete ──────────────────────────────────────

  searchSuppliers(paysId: number, q?: string): Observable<SupplierSearchItem[]> {
    let params = new HttpParams().set('paysId', String(paysId)).set('size', '15');
    if (q) params = params.set('q', q);
    return this.http.get<{ content: SupplierSearchItem[] }>(`${this.base}/suppliers/search`, { params }).pipe(
      map(page => page.content),
      catchError(() => of([] as SupplierSearchItem[])),
    );
  }

  getSupplier(id: number): Observable<SupplierSearchItem> {
    return this.http.get<SupplierSearchItem>(`${this.base}/suppliers/${id}`);
  }

  // ── Rate computations (F.04 barèmes de taux) ───────────────────────────────

  getRateComputations(paysId: number): Observable<RateComputationDto[]> {
    const params = new HttpParams().set('paysId', String(paysId));
    return this.http.get<RateComputationDto[]>(`${this.base}/rate-computations`, { params }).pipe(
      catchError(() => of([] as RateComputationDto[])),
    );
  }

  createRateComputation(req: CreateRateComputationRequest): Observable<RateComputationDto> {
    return this.http.post<RateComputationDto>(`${this.base}/rate-computations`, req);
  }

  updateRateComputation(id: number, req: UpdateRateComputationRequest): Observable<RateComputationDto> {
    return this.http.put<RateComputationDto>(`${this.base}/rate-computations/${id}`, req);
  }

  deleteRateComputation(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/rate-computations/${id}`);
  }

  computeRateComputation(id: number): Observable<RateComputationDto> {
    return this.http.post<RateComputationDto>(`${this.base}/rate-computations/${id}/compute`, {});
  }

  validateRateComputation(id: number): Observable<RateComputationDto> {
    return this.http.post<RateComputationDto>(`${this.base}/rate-computations/${id}/validate`, {});
  }

  approveRateComputation(id: number): Observable<RateComputationDto> {
    return this.http.post<RateComputationDto>(`${this.base}/rate-computations/${id}/approve`, {});
  }

  returnRateComputation(id: number): Observable<RateComputationDto> {
    return this.http.post<RateComputationDto>(`${this.base}/rate-computations/${id}/return`, {});
  }

  getRateComputationLines(id: number): Observable<RateComputationLineDto[]> {
    return this.http.get<RateComputationLineDto[]>(`${this.base}/rate-computations/${id}/lines`);
  }

  getRateComputationAggregates(id: number): Observable<RateComputationAggregateDto[]> {
    return this.http.get<RateComputationAggregateDto[]>(`${this.base}/rate-computations/${id}/aggregates`);
  }

  getPoolComposition(paysId: number): Observable<PoolCompositionDto> {
    const params = new HttpParams().set('paysId', String(paysId));
    return this.http.get<PoolCompositionDto>(`${this.base}/rate-computations/pool-categories`, { params });
  }

  savePoolComposition(paysId: number, codes: string[]): Observable<PoolCompositionDto> {
    const params = new HttpParams().set('paysId', String(paysId));
    return this.http.put<PoolCompositionDto>(`${this.base}/rate-computations/pool-categories`, codes, { params });
  }

  /**
   * Excel template of the historical import for one pays, generated by the backend
   * (CostImportTemplateService): Instructions sheet, the "Factures" sheet to fill, and
   * drop-downs fed by the pays' live suppliers / categories / affaires / rates.
   */
  downloadImportTemplate(paysId: number): Observable<Blob> {
    return this.http.get(`${this.base}/cost-invoices/import/template`,
      { params: { paysId: String(paysId) }, responseType: 'blob' });
  }
}
