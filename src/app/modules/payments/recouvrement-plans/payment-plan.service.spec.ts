import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { PaymentPlanService } from './payment-plan.service';

/** URLs, verbes et paramètres des plans de paiement — données fictives uniquement. */
describe('PaymentPlanService', () => {
  let service: PaymentPlanService;
  let http: HttpTestingController;
  const rec = '/api/fact/recouvrement';

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(PaymentPlanService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('history and create on /invoices/{id}/payment-plans', () => {
    service.history(42).subscribe();
    const get = http.expectOne(r => r.url.endsWith(`${rec}/invoices/42/payment-plans`));
    expect(get.request.method).toBe('GET');
    get.flush([]);

    const body = { instalments: [{ dueDate: '2027-01-15', amount: 100 }], notes: null };
    service.create(42, body).subscribe();
    const post = http.expectOne(r => r.url.endsWith(`${rec}/invoices/42/payment-plans`));
    expect(post.request.method).toBe('POST');
    expect(post.request.body).toEqual(body);
    post.flush({});
  });

  it('get and cancel (reason in the body)', () => {
    service.get(7).subscribe();
    http.expectOne(r => r.url.endsWith(`${rec}/payment-plans/7`) && r.method === 'GET').flush({});

    service.cancel(7, 'Motif fictif').subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${rec}/payment-plans/7/cancel`));
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ reason: 'Motif fictif' });
    req.flush({});
  });

  it('list sends one paysId and repeated status parameters', () => {
    service.list(53, ['ACTIVE', 'BROKEN']).subscribe();
    const req = http.expectOne(r => r.url.endsWith(`${rec}/payment-plans`));
    expect(req.request.params.get('paysId')).toBe('53');
    expect(req.request.params.getAll('status')).toEqual(['ACTIVE', 'BROKEN']);
    req.flush([]);

    service.list(null).subscribe();
    const req2 = http.expectOne(r => r.url.endsWith(`${rec}/payment-plans`));
    expect(req2.request.params.has('paysId')).toBe(false);
    expect(req2.request.params.has('status')).toBe(false);
    req2.flush([]);
  });
});
