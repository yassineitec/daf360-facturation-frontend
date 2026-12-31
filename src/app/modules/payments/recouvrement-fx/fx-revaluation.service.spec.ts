import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { FxRevaluationService } from './fx-revaluation.service';

/** URLs, verbes et paramètres des instantanés de réévaluation (F.06 phase 3) — données fictives uniquement. */
describe('FxRevaluationService', () => {
  let service: FxRevaluationService;
  let http: HttpTestingController;
  const base = '/api/fact/recouvrement/fx-revaluation';

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(FxRevaluationService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('runs GETs /runs with paysId, without it when absent', () => {
    service.runs(900).subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${base}/runs`));
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('paysId')).toBe('900');
    req.flush([]);
    service.runs(null).subscribe();
    const req2 = http.expectOne(r => r.url.endsWith(`${base}/runs`));
    expect(req2.request.params.has('paysId')).toBe(false);
    req2.flush([]);
  });

  it('lines GETs /lines with period, reporting currency (upper-cased), page and a size capped at 200', () => {
    service.lines({ paysId: 900, period: '2026-11', reportingCurrency: 'eur', page: 2, size: 500 }).subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${base}/lines`));
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('paysId')).toBe('900');
    expect(req.request.params.get('period')).toBe('2026-11');
    expect(req.request.params.get('reportingCurrency')).toBe('EUR');
    expect(req.request.params.get('page')).toBe('2');
    expect(req.request.params.get('size')).toBe('200');
    req.flush({ run: null, totals: [], lines: [], page: 2, size: 200, totalElements: 0 });

    service.lines({ paysId: 900 }).subscribe();
    const req2 = http.expectOne(r => r.url.endsWith(`${base}/lines`));
    expect(req2.request.params.has('period')).toBe(false);
    expect(req2.request.params.has('reportingCurrency')).toBe(false);
    expect(req2.request.params.get('page')).toBe('0');
    expect(req2.request.params.get('size')).toBe('50');
    req2.flush({ run: null, totals: [], lines: [], page: 0, size: 50, totalElements: 0 });
  });

  it('run POSTs /run with paysId and period as query parameters, no body', () => {
    service.run(900, '2026-11').subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${base}/run`));
    expect(req.request.method).toBe('POST');
    expect(req.request.params.get('paysId')).toBe('900');
    expect(req.request.params.get('period')).toBe('2026-11');
    expect(req.request.body).toBeNull();
    req.flush({ outcome: 'COMPUTED', created: true, run: null });
  });

  it('close POSTs /close with the period and the note in the body (null when empty)', () => {
    service.close(900, '2026-11', 'Note fictive').subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${base}/close`));
    expect(req.request.method).toBe('POST');
    expect(req.request.params.get('paysId')).toBe('900');
    expect(req.request.params.get('period')).toBe('2026-11');
    expect(req.request.body).toEqual({ note: 'Note fictive' });
    req.flush({ run: null });

    service.close(900, '2026-11', null).subscribe();
    const req2 = http.expectOne(r => r.url.endsWith(`${base}/close`));
    expect(req2.request.body).toEqual({ note: null });
    req2.flush({ run: null });
  });
});
