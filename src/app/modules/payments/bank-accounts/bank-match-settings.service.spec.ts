import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { BankMatchSettingsService } from './bank-match-settings.service';

/** Tolérance de rapprochement de l'entité (F.06 phase 3, P3-F1b) : formes envoyées. Valeurs fictives. */
describe('BankMatchSettingsService', () => {
  let service: BankMatchSettingsService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    service = TestBed.inject(BankMatchSettingsService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const url = (r: { url: string }) => r.url.endsWith('/api/fact/bank-reconciliation/admin/matching-settings');

  it('reads the settings of one entity (or the user\'s without paysId)', () => {
    service.get(53).subscribe();
    const req = http.expectOne(url);
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('paysId')).toBe('53');
    req.flush({ paysId: 53, defaultTolerancePct: 0.5, systemDefaultPct: 0.5, stored: false, updatedAt: null, updatedBy: null });

    service.get(null).subscribe();
    const own = http.expectOne(url);
    expect(own.request.params.has('paysId')).toBe(false);
    own.flush({});
  });

  it('writes the entity default tolerance with PUT ?paysId=', () => {
    service.update(179, 0.75).subscribe();
    const req = http.expectOne(url);
    expect(req.request.method).toBe('PUT');
    expect(req.request.params.get('paysId')).toBe('179');
    expect(req.request.body).toEqual({ defaultTolerancePct: 0.75 });
    req.flush({});
  });
});
