import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { RecouvrementAdminService } from './recouvrement-admin.service';

/** URLs et corps de l'administration du recouvrement — données fictives. */
describe('RecouvrementAdminService', () => {
  let service: RecouvrementAdminService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(RecouvrementAdminService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('entities / update / resync', () => {
    service.entities().subscribe();
    http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/settings/entities') && r.method === 'GET').flush([]);

    const body = { agingBounds: [30, 60], manualReceiptThresholdEur: 5000, defaultLanguage: 'FR' as const };
    service.update(7, body).subscribe();
    const put = http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/settings/7'));
    expect(put.request.method).toBe('PUT');
    expect(put.request.body).toEqual(body);
    put.flush({});

    service.resync(7).subscribe();
    const post = http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/receivables/resync'));
    expect(post.request.method).toBe('POST');
    expect(post.request.params.get('paysId')).toBe('7');
    post.flush({ paysId: 7, receivables: 3 });
  });

  it('escalation settings GET / PUT /settings/{paysId}/escalation (phase 2)', () => {
    service.escalation(53).subscribe();
    const get = http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/settings/53/escalation') && r.method === 'GET');
    get.flush({});

    const req = {
      tierAThresholdEur: 500000, tierCThresholdEur: 100000, tierADeltaDays: 15, tierAMinOffsetDays: 30,
      tierBDeltaDays: 0, tierCDeltaDays: -7, weekendDays: ['FRIDAY', 'SATURDAY'],
      overrideUnresponsiveWorkingDays: 10, paymentPlanGraceDays: 3,
    };
    service.updateEscalation(53, req).subscribe();
    const put = http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/settings/53/escalation') && r.method === 'PUT');
    expect(put.request.body).toEqual(req);
    put.flush({});
  });

  it('templates list / save / preview', () => {
    service.templates(7).subscribe();
    const get = http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/dunning/templates') && r.method === 'GET');
    expect(get.request.params.get('paysId')).toBe('7');
    get.flush([]);

    const tpl = { paysId: null, stepCode: 'J_PLUS_15', language: 'EN' as const, subject: 'S', body: 'B', isActive: true };
    service.saveTemplate(tpl).subscribe();
    const put = http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/dunning/templates') && r.method === 'PUT');
    expect(put.request.body).toEqual(tpl);
    put.flush({});

    service.preview({ invoiceId: 1, stepCode: 'J_PLUS_15', language: 'FR', subject: 'S', body: 'B' }).subscribe();
    const pv = http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/dunning/templates/preview'));
    expect(pv.request.method).toBe('POST');
    expect(pv.request.body.invoiceId).toBe(1);
    pv.flush({ available: true });
  });
});
