import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { RecouvrementReportsService } from './recouvrement-reports.service';

/** URLs, verbes et paramètres des indicateurs et exports — données fictives uniquement. */
describe('RecouvrementReportsService', () => {
  let service: RecouvrementReportsService;
  let http: HttpTestingController;
  const base = '/api/fact/recouvrement';

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(RecouvrementReportsService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('kpi GETs /kpi with only the filled parameters', () => {
    service.kpi({ paysId: 53, currency: 'EUR', from: '2026-01-01', to: '2026-12-30' }).subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${base}/kpi`));
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('paysId')).toBe('53');
    expect(req.request.params.get('currency')).toBe('EUR');
    expect(req.request.params.get('from')).toBe('2026-01-01');
    expect(req.request.params.get('to')).toBe('2026-12-30');
    req.flush({});
    service.kpi({ paysId: null }).subscribe();
    const req2 = http.expectOne(r => r.url.endsWith(`${base}/kpi`));
    expect(req2.request.params.keys()).toEqual([]);
    req2.flush({});
  });

  it('exportFile GETs the .xlsx as a blob with its parameters', () => {
    service.exportFile('writeOffs', { paysId: '53', from: '2026-11-01', to: '2026-11-30', lang: 'fr' }).subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${base}/exports/write-offs.xlsx`));
    expect(req.request.method).toBe('GET');
    expect(req.request.responseType).toBe('blob');
    expect(req.request.params.get('lang')).toBe('fr');
    expect(req.request.params.get('from')).toBe('2026-11-01');
    req.flush(new Blob(['x']));
    service.exportFile('provisions', { from: '2026-11', to: '2026-11', lang: 'en' }).subscribe();
    http.expectOne(r => r.url.endsWith(`${base}/exports/provisions.xlsx`)).flush(new Blob(['x']));
    service.exportFile('receipts', { lang: 'en' }).subscribe();
    http.expectOne(r => r.url.endsWith(`${base}/exports/receipts.xlsx`)).flush(new Blob(['x']));
  });
});
