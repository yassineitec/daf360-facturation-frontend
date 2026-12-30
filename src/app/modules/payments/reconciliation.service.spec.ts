import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { ReconciliationService } from './reconciliation.service';
import { HeaderPaysService } from '../../core/header-pays.service';
import { ClientService } from '../clients/client.service';

/** Import d'un relevé : entité de l'action + compte bancaire facultatif (F.06 phase 3). Fichier fictif. */
describe('ReconciliationService.importFile', () => {
  let service: ReconciliationService;
  let http: HttpTestingController;
  const flags = signal<string | undefined>('53');

  beforeEach(() => {
    flags.set('53');
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        { provide: HeaderPaysService, useValue: { paysList: flags } },
        { provide: ClientService, useValue: { getMyPays: () => of(53) } },
      ],
    });
    service = TestBed.inject(ReconciliationService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const file = () => new File(['<Document/>'], 'releve.xml', { type: 'text/xml' });

  it('sends bankAccountId with the file when an account is chosen', () => {
    service.importFile(file(), 'CAMT053', 12).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/fact/bank-reconciliation/import'));
    expect(req.request.method).toBe('POST');
    expect(req.request.params.get('paysId')).toBe('53');
    const body = req.request.body as FormData;
    expect(body.get('format')).toBe('CAMT053');
    expect(body.get('bankAccountId')).toBe('12');
    expect((body.get('file') as File).name).toBe('releve.xml');
    req.flush({});
  });

  it('no account chosen: no bankAccountId at all (statement not linked)', () => {
    service.importFile(file(), 'OFX').subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/fact/bank-reconciliation/import'));
    expect((req.request.body as FormData).has('bankAccountId')).toBe(false);
    req.flush({});

    service.importFile(file(), 'OFX', null).subscribe();
    const again = http.expectOne(r => r.url.endsWith('/api/fact/bank-reconciliation/import'));
    expect((again.request.body as FormData).has('bankAccountId')).toBe(false);
    again.flush({});
  });
});
