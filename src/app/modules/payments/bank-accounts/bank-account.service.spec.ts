import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { BankAccountService } from './bank-account.service';
import type { BankAccountRequest } from './bank-account.model';

/** URLs et corps de l'administration des comptes bancaires — données fictives, aucun identifiant réel. */
describe('BankAccountService', () => {
  let service: BankAccountService;
  let http: HttpTestingController;
  const base = '/api/fact/bank-reconciliation/admin/bank-accounts';

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(BankAccountService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lists one entity (activeOnly for the import picker), or the user\'s own without paysId', () => {
    service.list(53).subscribe();
    const all = http.expectOne(r => r.url.endsWith(base) && r.method === 'GET');
    expect(all.request.params.get('paysId')).toBe('53');
    expect(all.request.params.has('activeOnly')).toBe(false);
    all.flush([]);

    service.list(179, true).subscribe();
    const active = http.expectOne(r => r.url.endsWith(base) && r.method === 'GET');
    expect(active.request.params.get('paysId')).toBe('179');
    expect(active.request.params.get('activeOnly')).toBe('true');
    active.flush([]);

    service.list(null, true).subscribe();
    const own = http.expectOne(r => r.url.endsWith(base) && r.method === 'GET');
    expect(own.request.params.has('paysId')).toBe(false);
    own.flush([]);
  });

  it('encryption status', () => {
    let available: boolean | undefined;
    service.encryption().subscribe(r => { available = r.available; });
    http.expectOne(r => r.url.endsWith(`${base}/encryption`) && r.method === 'GET').flush({ available: false });
    expect(available).toBe(false);
  });

  it('create / update / deactivate / reactivate — no DELETE', () => {
    const req: BankAccountRequest = {
      label: 'Compte principal', bankName: null, currency: 'EUR', strategy: 'SWIFT_AUTO_MATCH',
      matchTolerancePct: null, identifierType: null, identifier: null,
    };
    service.create(53, req).subscribe();
    const post = http.expectOne(r => r.url.endsWith(base) && r.method === 'POST');
    expect(post.request.params.get('paysId')).toBe('53');
    expect(post.request.body).toEqual(req);
    post.flush({});

    service.update(9, req).subscribe();
    const put = http.expectOne(r => r.url.endsWith(`${base}/9`) && r.method === 'PUT');
    expect(put.request.body).toEqual(req);
    put.flush({});

    service.deactivate(9).subscribe();
    http.expectOne(r => r.url.endsWith(`${base}/9/deactivate`) && r.method === 'POST').flush({});
    service.reactivate(9).subscribe();
    http.expectOne(r => r.url.endsWith(`${base}/9/reactivate`) && r.method === 'POST').flush({});
  });
});
