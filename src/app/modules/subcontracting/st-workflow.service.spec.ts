import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { StWorkflowService } from './st-workflow.service';
import { environment } from '../../../environments/environment';

describe('StWorkflowService', () => {
  let svc: StWorkflowService;
  let http: HttpTestingController;
  const base = `${environment.factApiUrl}/api/fact`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    svc = TestBed.inject(StWorkflowService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('modifie l offre du tour en cours', () => {
    const body = { montant: 5000, date: '2026-12-14', canal: 'EMAIL' as const, commentaire: null };
    svc.updateOffer(7, 3, body).subscribe();
    const req = http.expectOne(`${base}/ordres-st/7/tours/3/offre`);
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual(body);
    req.flush({});
  });

  it('saisit la réponse du sous-traitant', () => {
    svc.respond(7, 3, { reponse: 'CONTRE_PROPOSE', contreMontant: 5800, date: '2026-12-14' }).subscribe();
    const req = http.expectOne(`${base}/ordres-st/7/tours/3/reponse`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body.reponse).toBe('CONTRE_PROPOSE');
    req.flush({});
  });

  it('enregistre la décision ARX', () => {
    svc.decide(7, 3, { decision: 'RELANCE', relancePar: 'ARX', nouvelleOffre: { montant: 5400, date: '2026-12-14' } }).subscribe();
    const req = http.expectOne(`${base}/ordres-st/7/tours/3/decision`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body.nouvelleOffre.montant).toBe(5400);
    expect(req.request.body.relancePar).toBe('ARX');
    req.flush({});
  });

  it('saisit la demande du sous-traitant (tour 1)', () => {
    svc.openFirstRequest(7, { montant: 6000, date: '2026-12-14' }).subscribe();
    const req = http.expectOne(`${base}/ordres-st/7/tours`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body.montant).toBe(6000);
    req.flush({});
  });

  it('refuse une étape avec le motif', () => {
    svc.reject(7, 1000, 'trop cher').subscribe();
    const req = http.expectOne(`${base}/ordres-st/7/etapes/1000/refuser`);
    expect(req.request.body).toEqual({ commentaire: 'trop cher', nouveauMontant: null });
    req.flush({});
  });

  it('refuse une proposition du sous-traitant avec la contre-proposition d ARX', () => {
    svc.reject(7, 1000, null, 5000).subscribe();
    const req = http.expectOne(`${base}/ordres-st/7/etapes/1000/refuser`);
    expect(req.request.body).toEqual({ commentaire: null, nouveauMontant: 5000 });
    req.flush({});
  });

  it('envoie le contrat en multipart', () => {
    const f = new File([new Uint8Array([1])], 'c.pdf', { type: 'application/pdf' });
    svc.attachContract(7, 'Signé', f).subscribe();
    const req = http.expectOne(`${base}/ordres-st/7/contrat`);
    const body = req.request.body as FormData;
    expect(body.get('description')).toBe('Signé');
    expect((body.get('file') as File).name).toBe('c.pdf');
    req.flush({});
  });

  it('liste la matrice d un pays', () => {
    svc.listTiers(179).subscribe();
    http.expectOne(`${base}/st-approval-tiers?paysId=179`).flush([]);
  });
});
