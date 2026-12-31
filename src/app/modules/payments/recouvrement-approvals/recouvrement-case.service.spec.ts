import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { throwError, of, firstValueFrom } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import { RecouvrementCaseService, asOptionalSection, asSection } from './recouvrement-case.service';

/** URLs et corps du dossier de recouvrement — données fictives uniquement. */
describe('RecouvrementCaseService', () => {
  let service: RecouvrementCaseService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(RecouvrementCaseService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('approvalHistory GETs /recouvrement/approvals/history with the paging params', () => {
    service.approvalHistory({ paysId: 7, from: '2026-12-01', page: 1, size: 10 }).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/approvals/history'));
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('paysId')).toBe('7');
    expect(req.request.params.get('from')).toBe('2026-12-01');
    expect(req.request.params.has('to')).toBe(false);
    expect(req.request.params.get('page')).toBe('1');
    expect(req.request.params.get('size')).toBe('10');
    req.flush({ items: [], total: 0, page: 1, size: 10 });
  });

  it('receivable and dunningEvents GET the invoice sub-resources', () => {
    service.receivable(12).subscribe();
    http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/invoices/12/receivable')).flush({});
    service.dunningEvents(12).subscribe();
    http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/invoices/12/dunning-events')).flush([]);
  });

  it('disputes GETs /invoices/{id}/disputes', () => {
    service.disputes(5).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/fact/invoices/5/disputes'));
    expect(req.request.method).toBe('GET');
    req.flush([]);
  });

  it('openDispute POSTs reason and disputedAmount, omits a null amount', () => {
    service.openDispute(5, { reason: 'Motif fictif', disputedAmount: 120.5 }).subscribe();
    let req = http.expectOne(r => r.url.endsWith('/api/fact/invoices/5/dispute'));
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ reason: 'Motif fictif', disputedAmount: 120.5 });
    req.flush({});

    service.openDispute(5, { reason: 'Motif fictif', disputedAmount: null }).subscribe();
    req = http.expectOne(r => r.url.endsWith('/api/fact/invoices/5/dispute'));
    expect(req.request.body).toEqual({ reason: 'Motif fictif' });
    req.flush({});
  });

  it('resolveDispute sends resolutionNotes (ResolveDisputeRequest)', () => {
    service.resolveDispute(5, 'Accord fictif').subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/fact/invoices/5/dispute/resolve'));
    expect(req.request.body).toEqual({ resolutionNotes: 'Accord fictif' });
    req.flush({});
  });

  it('contentious request / history / decisions hit /recouvrement/…', () => {
    service.requestContentious(9, { rationale: 'x'.repeat(25) }).subscribe();
    let req = http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/invoices/9/contentious-requests') && r.method === 'POST');
    expect(req.request.body).toEqual({ rationale: 'x'.repeat(25) });
    req.flush({});

    service.contentiousHistory(9).subscribe();
    http.expectOne(r => r.url.endsWith('/recouvrement/invoices/9/contentious-requests') && r.method === 'GET').flush([]);

    service.approveContentious(3, 'RH', null).subscribe();
    req = http.expectOne(r => r.url.endsWith('/recouvrement/contentious-requests/3/approve-rh'));
    expect(req.request.body).toEqual({ note: null });
    req.flush({});

    service.approveContentious(3, 'CD', 'OK').subscribe();
    req = http.expectOne(r => r.url.endsWith('/recouvrement/contentious-requests/3/approve-cd'));
    expect(req.request.body).toEqual({ note: 'OK' });
    req.flush({});

    service.rejectContentious(3, 'Refus fictif').subscribe();
    req = http.expectOne(r => r.url.endsWith('/recouvrement/contentious-requests/3/reject'));
    expect(req.request.body).toEqual({ note: 'Refus fictif' });
    req.flush({});

    service.cancelContentious(3).subscribe();
    http.expectOne(r => r.url.endsWith('/recouvrement/contentious-requests/3/cancel')).flush({});
  });

  it('write-off request / history / decisions hit /recouvrement/…', () => {
    service.requestWriteOff(9, { amount: 50, rationale: 'y'.repeat(30) }).subscribe();
    let req = http.expectOne(r => r.url.endsWith('/recouvrement/invoices/9/write-off-requests') && r.method === 'POST');
    expect(req.request.body).toEqual({ amount: 50, rationale: 'y'.repeat(30) });
    req.flush({});

    service.writeOffHistory(9).subscribe();
    http.expectOne(r => r.url.endsWith('/recouvrement/invoices/9/write-off-requests') && r.method === 'GET').flush([]);

    service.approveWriteOff(4, null).subscribe();
    http.expectOne(r => r.url.endsWith('/recouvrement/write-off-requests/4/approve')).flush({});
    service.rejectWriteOff(4, 'Non').subscribe();
    req = http.expectOne(r => r.url.endsWith('/recouvrement/write-off-requests/4/reject'));
    expect(req.request.body).toEqual({ note: 'Non' });
    req.flush({});
    service.cancelWriteOff(4).subscribe();
    http.expectOne(r => r.url.endsWith('/recouvrement/write-off-requests/4/cancel')).flush({});
  });

  it('inbox sends paysId only when given', () => {
    service.inbox(178).subscribe();
    let req = http.expectOne(r => r.url.endsWith('/recouvrement/approvals/inbox'));
    expect(req.request.params.get('paysId')).toBe('178');
    req.flush({ contentious: [], writeOffs: [] });

    service.inbox(null).subscribe();
    req = http.expectOne(r => r.url.endsWith('/recouvrement/approvals/inbox'));
    expect(req.request.params.has('paysId')).toBe(false);
    req.flush({ contentious: [], writeOffs: [] });
  });

  it('override requests: history, approve / reject with a note, cancel (phase 2)', () => {
    service.overrideHistory(5).subscribe();
    const hist = http.expectOne(r => r.url.endsWith('/recouvrement/invoices/5/override-requests'));
    expect(hist.request.method).toBe('GET');
    hist.flush([]);

    service.approveOverride(3, null).subscribe();
    const approve = http.expectOne(r => r.url.endsWith('/recouvrement/override-requests/3/approve'));
    expect(approve.request.method).toBe('POST');
    expect(approve.request.body).toEqual({ note: null });
    approve.flush({});

    service.rejectOverride(3, 'Motif fictif').subscribe();
    const reject = http.expectOne(r => r.url.endsWith('/recouvrement/override-requests/3/reject'));
    expect(reject.request.body).toEqual({ note: 'Motif fictif' });
    reject.flush({});

    service.cancelOverride(3).subscribe();
    http.expectOne(r => r.url.endsWith('/recouvrement/override-requests/3/cancel') && r.method === 'POST').flush({});
  });

  it('settings GETs /recouvrement/settings?paysId=', () => {
    service.settings(63).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/recouvrement/settings'));
    expect(req.request.params.get('paysId')).toBe('63');
    req.flush({ paysId: 63, agingBounds: [30, 60] });
  });
});

describe('asSection', () => {
  it('wraps data, maps 403 to forbidden and other errors to failed', async () => {
    expect(await firstValueFrom(asSection(of([1]), [] as number[]))).toEqual({ data: [1], forbidden: false, failed: false });
    expect(await firstValueFrom(asSection(throwError(() => new HttpErrorResponse({ status: 403 })), [] as number[])))
      .toEqual({ data: [], forbidden: true, failed: false });
    expect(await firstValueFrom(asSection(throwError(() => new HttpErrorResponse({ status: 500 })), [] as number[])))
      .toEqual({ data: [], forbidden: false, failed: true });
  });
});

describe('asOptionalSection', () => {
  const err = (status: number) => throwError(() => new HttpErrorResponse({ status }));

  it('404 = no resource: null data, neither forbidden nor failed (frontend fallback)', async () => {
    expect(await firstValueFrom(asOptionalSection(err(404)))).toEqual({ data: null, forbidden: false, failed: false });
  });

  it('403 = forbidden, 500 = failed', async () => {
    expect(await firstValueFrom(asOptionalSection(err(403)))).toEqual({ data: null, forbidden: true, failed: false });
    expect(await firstValueFrom(asOptionalSection(err(500)))).toEqual({ data: null, forbidden: false, failed: true });
  });

  it('passes data through', async () => {
    expect(await firstValueFrom(asOptionalSection(of({ amountDue: 10 })))).toEqual({ data: { amountDue: 10 }, forbidden: false, failed: false });
  });
});
