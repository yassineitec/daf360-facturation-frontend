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

/** Catalogue des raisons (F.06 phase 3, P3-F1b) : lu une fois, gardé ; un échec est retenté. */
describe('ReconciliationService.matchReasons (cache)', () => {
  let service: ReconciliationService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        { provide: HeaderPaysService, useValue: { paysList: signal<string | undefined>('53') } },
        { provide: ClientService, useValue: { getMyPays: () => of(53) } },
      ],
    });
    service = TestBed.inject(ReconciliationService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const url = (r: { url: string }) => r.url.endsWith('/api/fact/bank-reconciliation/match-reasons');

  it('reads the catalogue once and serves every later caller from the cache', () => {
    const got: unknown[] = [];
    service.matchReasons().subscribe(l => got.push(l));
    service.matchReasons().subscribe(l => got.push(l));
    const req = http.expectOne(url);
    expect(req.request.method).toBe('GET');
    req.flush([{ code: 'AMOUNT_EXACT', labelFr: 'Montant = reste dû', labelEn: 'Amount = remaining due' }]);
    service.matchReasons().subscribe(l => got.push(l));
    http.expectNone(url);
    expect(got).toHaveLength(3);
    expect((got[2] as { code: string }[])[0].code).toBe('AMOUNT_EXACT');
  });

  it('answers an empty list on failure and retries on the next call', () => {
    let first: unknown = null;
    service.matchReasons().subscribe(l => (first = l));
    http.expectOne(url).flush('boom', { status: 500, statusText: 'Server Error' });
    expect(first).toEqual([]);

    let second: unknown = null;
    service.matchReasons().subscribe(l => (second = l));
    http.expectOne(url).flush([{ code: 'NO_CANDIDATE', labelFr: 'Aucune facture', labelEn: 'No invoice' }]);
    expect((second as { code: string }[])[0].code).toBe('NO_CANDIDATE');
  });

  it('keeps an empty catalogue after a 403 (no right) instead of asking again', () => {
    let first: unknown = null;
    service.matchReasons().subscribe(l => (first = l));
    http.expectOne(url).flush({ detail: 'Accès refusé' }, { status: 403, statusText: 'Forbidden' });
    expect(first).toEqual([]);
    let second: unknown = null;
    service.matchReasons().subscribe(l => (second = l));
    http.expectNone(url);
    expect(second).toEqual([]);
  });
});

/** Confirmation et saisie manuelle : formes envoyées (F.06 phase 3, P3-F1b). Données fictives. */
describe('ReconciliationService — confirm and manual entry', () => {
  let service: ReconciliationService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        { provide: HeaderPaysService, useValue: { paysList: signal<string | undefined>('53') } },
        { provide: ClientService, useValue: { getMyPays: () => of(53) } },
      ],
    });
    service = TestBed.inject(ReconciliationService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('confirms with the chosen invoice and returns the confirmed line (receipt id)', () => {
    let paymentId: number | null | undefined;
    service.confirmMatch(7, 502).subscribe(t => (paymentId = t.paymentId));
    const req = http.expectOne(r => r.url.endsWith('/api/fact/bank-reconciliation/transactions/7/confirm'));
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ invoiceId: 502 });
    req.flush({ id: 7, paymentId: 900 });
    expect(paymentId).toBe(900);
  });

  it('sends the account, the source document, the MT103 reference and the payer of a manual entry', () => {
    service.createManualTransaction({
      transactionDate: '2026-12-15', amount: 1500, currency: 'EGP', bankAccountId: 4,
      sourceDocumentRef: 'AVIS-TEST-0001', mt103Reference: 'MT103-TEST-0001', counterpartyName: 'Payeur Test',
    }).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/fact/bank-reconciliation/transactions/manual'));
    expect(req.request.params.get('paysId')).toBe('53');
    expect(req.request.body).toEqual({
      transactionDate: '2026-12-15', amount: 1500, currency: 'EGP', bankAccountId: 4,
      sourceDocumentRef: 'AVIS-TEST-0001', mt103Reference: 'MT103-TEST-0001', counterpartyName: 'Payeur Test',
    });
    req.flush({ id: 8, importId: 30 });
  });
});
