import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { RecouvrementDunningService } from './recouvrement-dunning.service';

/** URLs et paramètres de la file de relance — données fictives uniquement. */
describe('RecouvrementDunningService', () => {
  let service: RecouvrementDunningService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(RecouvrementDunningService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('queue sends paysId, step, agingBucket, page and size', () => {
    service.queue({ paysId: '178,63', step: 'J_PLUS_30', agingBucket: '31-60', page: 2, size: 50 }).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/dunning/queue'));
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('paysId')).toBe('178,63');
    expect(req.request.params.get('step')).toBe('J_PLUS_30');
    expect(req.request.params.get('agingBucket')).toBe('31-60');
    expect(req.request.params.get('page')).toBe('2');
    expect(req.request.params.get('size')).toBe('50');
    req.flush({ content: [], totalElements: 0, totalPages: 0, size: 50, number: 2 });
  });

  it('queue omits empty filters and defaults page 0 / size 20', () => {
    service.queue({ paysId: null, step: '  ', agingBucket: '' }).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/recouvrement/dunning/queue'));
    expect(req.request.params.has('paysId')).toBe(false);
    expect(req.request.params.has('step')).toBe(false);
    expect(req.request.params.has('agingBucket')).toBe(false);
    expect(req.request.params.get('page')).toBe('0');
    expect(req.request.params.get('size')).toBe('20');
    req.flush({ content: [], totalElements: 0, totalPages: 0, size: 20, number: 0 });
  });

  it('counts GETs /queue/counts with paysId and agingBucket only', () => {
    let result: Record<string, number> | undefined;
    service.counts({ paysId: '178', agingBucket: 'NOT_DUE' }).subscribe(c => (result = c));
    const req = http.expectOne(r => r.url.endsWith('/recouvrement/dunning/queue/counts'));
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('paysId')).toBe('178');
    expect(req.request.params.get('agingBucket')).toBe('NOT_DUE');
    expect(req.request.params.has('step')).toBe(false);
    req.flush({ J_PLUS_30: 3, CONTENTIEUX: 1 });
    expect(result).toEqual({ J_PLUS_30: 3, CONTENTIEUX: 1 });
  });

  it('detail GETs /dunning/{id}', () => {
    service.detail(42).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/fact/recouvrement/dunning/42'));
    expect(req.request.method).toBe('GET');
    req.flush({});
  });

  it('send POSTs subject, body, language and notes to /dunning/{id}/send', () => {
    service.send(7, { subject: 'Rappel', body: 'Bonjour', language: 'FR', notes: null }).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/recouvrement/dunning/7/send'));
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ subject: 'Rappel', body: 'Bonjour', language: 'FR', notes: null });
    req.flush({ eventId: 7, status: 'DONE', mailOutcome: 'SUNK', message: 'ok' });
  });

  it('log POSTs action, notes and evidenceRef to /dunning/{id}/log', () => {
    service.log(7, { action: 'CALL_LOGGED', notes: 'Appel fictif', evidenceRef: null }).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/recouvrement/dunning/7/log'));
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ action: 'CALL_LOGGED', notes: 'Appel fictif', evidenceRef: null });
    req.flush({ eventId: 7, status: 'DONE', mailOutcome: null, message: 'Action consignée.' });
  });

  it('log accepts CLIENT_RESPONSE (phase 2)', () => {
    service.log(7, { action: 'CLIENT_RESPONSE', notes: 'Réponse fictive du client' }).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/recouvrement/dunning/7/log'));
    expect(req.request.body.action).toBe('CLIENT_RESPONSE');
    req.flush({ eventId: 7, status: 'DONE', mailOutcome: null, message: 'ok' });
  });

  it('override eligibility GETs and override request POSTs rationale + communicationRef (phase 2)', () => {
    service.overrideEligibility(7).subscribe();
    const get = http.expectOne(r => r.url.endsWith('/recouvrement/dunning/7/override-eligibility'));
    expect(get.request.method).toBe('GET');
    get.flush({ dunningEventId: 7, eligible: true, reason: null, workingDays: 11, requiredDays: 10 });

    const body = { rationale: 'Justification fictive de plus de vingt caractères', communicationRef: 'REF-TEST-1' };
    service.requestOverride(7, body).subscribe();
    const post = http.expectOne(r => r.url.endsWith('/recouvrement/dunning/7/override-requests'));
    expect(post.request.method).toBe('POST');
    expect(post.request.body).toEqual(body);
    post.flush({ id: 1, status: 'PENDING' });
  });

  it('preview POSTs to /dunning/templates/preview', () => {
    service.preview({ invoiceId: 5, stepCode: 'J_PLUS_7', language: 'EN' }).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/recouvrement/dunning/templates/preview'));
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ invoiceId: 5, stepCode: 'J_PLUS_7', language: 'EN' });
    req.flush({ available: true, templateId: 1, language: 'EN', subject: 's', body: 'b' });
  });
});
