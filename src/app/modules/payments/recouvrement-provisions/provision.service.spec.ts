import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { ProvisionService } from './provision.service';

/** URLs, verbes et paramètres des provisions — données fictives uniquement. */
describe('ProvisionService', () => {
  let service: ProvisionService;
  let http: HttpTestingController;
  const base = '/api/fact/recouvrement/provisions';

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(ProvisionService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('rates GETs /rates with paysId, without it when absent', () => {
    service.rates(178).subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${base}/rates`));
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('paysId')).toBe('178');
    req.flush({});
    service.rates(null).subscribe();
    const req2 = http.expectOne(r => r.url.endsWith(`${base}/rates`));
    expect(req2.request.params.has('paysId')).toBe(false);
    req2.flush({});
  });

  it('requestChange PUTs /rates/{paysId} with rates, flag and rationale', () => {
    const body = { rates: { '0-30': 0 }, pendingAccountantValidation: false, rationale: 'Justification fictive de test' };
    service.requestChange(53, body).subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${base}/rates/53`));
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual(body);
    req.flush({});
  });

  it('rate requests: list with optional status, approve / reject with a note, cancel', () => {
    service.rateRequests(53, 'PENDING').subscribe();
    const list = http.expectOne(r => r.url.endsWith(`${base}/rate-requests`));
    expect(list.request.params.get('paysId')).toBe('53');
    expect(list.request.params.get('status')).toBe('PENDING');
    list.flush([]);

    service.approveRequest(9, null).subscribe();
    const approve = http.expectOne(r => r.url.endsWith(`${base}/rate-requests/9/approve`));
    expect(approve.request.method).toBe('POST');
    expect(approve.request.body).toEqual({ note: null });
    approve.flush({});

    service.rejectRequest(9, 'Motif fictif').subscribe();
    const reject = http.expectOne(r => r.url.endsWith(`${base}/rate-requests/9/reject`));
    expect(reject.request.body).toEqual({ note: 'Motif fictif' });
    reject.flush({});

    service.cancelRequest(9).subscribe();
    const cancel = http.expectOne(r => r.url.endsWith(`${base}/rate-requests/9/cancel`));
    expect(cancel.request.method).toBe('POST');
    cancel.flush({});
  });

  it('run POSTs /run with paysId and period as query parameters, no body', () => {
    service.run(53, '2026-11').subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${base}/run`));
    expect(req.request.method).toBe('POST');
    expect(req.request.params.get('paysId')).toBe('53');
    expect(req.request.params.get('period')).toBe('2026-11');
    expect(req.request.body).toBeNull();
    req.flush({ outcome: 'COMPUTED', created: true, run: {} });
  });

  it('periods and snapshot (bucket filter, page, size capped at 200)', () => {
    service.periods(53).subscribe();
    http.expectOne(r => r.url.endsWith(`${base}/periods`) && r.params.get('paysId') === '53').flush([]);

    service.snapshot({ paysId: 53, period: '2026-11', bucket: 'CONTENTIOUS', page: 2, size: 500 }).subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${base}/snapshot`));
    expect(req.request.params.get('period')).toBe('2026-11');
    expect(req.request.params.get('bucket')).toBe('CONTENTIOUS');
    expect(req.request.params.get('page')).toBe('2');
    expect(req.request.params.get('size')).toBe('200');
    req.flush({});

    service.snapshot({ paysId: 53, period: '2026-11', bucket: '' }).subscribe();
    const req2 = http.expectOne(r => r.url.endsWith(`${base}/snapshot`));
    expect(req2.request.params.has('bucket')).toBe(false);
    expect(req2.request.params.get('size')).toBe('50');
    req2.flush({});
  });

  it('review POSTs /review?paysId&period with the optional note', () => {
    service.review(53, '2026-11', 'Note fictive').subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${base}/review`));
    expect(req.request.method).toBe('POST');
    expect(req.request.params.get('paysId')).toBe('53');
    expect(req.request.params.get('period')).toBe('2026-11');
    expect(req.request.body).toEqual({ note: 'Note fictive' });
    req.flush({});
  });
});
