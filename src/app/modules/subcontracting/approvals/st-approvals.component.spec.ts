import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { StApprovalsComponent } from './st-approvals.component';
import { StPendingApprovalDto } from '../subcontracting.model';
import { environment } from '../../../../environments/environment';

const base = `${environment.factApiUrl}/api/fact`;

function row(phase: 'AVENANT' | 'FINALE' | 'NEGOCIATION', n: number | null): StPendingApprovalDto {
  return { stepId: phase === 'AVENANT' ? 1 : phase === 'FINALE' ? 2 : 3, ordreId: 7, referenceOst: 'OST-1', titre: 'Lot', affaireId: 25,
    affaireReference: 'AFF-1', sousTraitantName: 'Acme', phase, montant: 4200, devise: 'TND', montantEur: 1270,
    stepOrder: 1, stepCount: 2, roleCode: 'Chargé Financier', submittedAt: '2026-12-11T10:00:00',
    avenantId: phase === 'AVENANT' && n ? 5 : null, avenantNumero: phase === 'AVENANT' ? n : null,
    tourId: phase === 'NEGOCIATION' ? 9 : null, tourNumero: phase === 'NEGOCIATION' ? n : null };
}

describe('StApprovalsComponent', () => {
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [StApprovalsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService(), provideRouter([])],
    });
    const t = TestBed.inject(TranslateService);
    t.setTranslation('fr', { SUBCONTRACTING: { WF: { PHASE: { AVENANT: 'Avenant', FINALE: 'Validation finale' } },
                                               AV: { NUMERO_SHORT: 'n°{{n}}' },
                                               NEGO: { CIRCUIT_TITLE: 'Validation de la proposition — tour {{n}}' } } });
    t.use('fr');
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  function create(rows: StPendingApprovalDto[]) {
    const f = TestBed.createComponent(StApprovalsComponent);
    http.expectOne(`${base}/ordres-st/a-valider`).flush(rows);
    f.detectChanges();
    return f;
  }

  it('nomme les étapes d\'avenant et de proposition avec leur numéro', () => {
    const f = create([row('AVENANT', 2), row('FINALE', null), row('NEGOCIATION', 3)]);
    const cells = Array.from((f.nativeElement as HTMLElement).querySelectorAll('[data-col="phase"]'))
      .map(c => (c.textContent ?? '').replace(/\s+/g, ' ').trim());
    expect(cells).toEqual(['Avenant n°2', 'Validation finale', 'Validation de la proposition — tour 3']);
  });

  it('refus d\'une proposition (NEGOCIATION) : nouveau montant obligatoire, motif facultatif', () => {
    const r = row('NEGOCIATION', 1);
    const f = create([r]);
    const c = f.componentInstance;
    const el = f.nativeElement as HTMLElement;
    c.startReject(r);
    f.detectChanges();
    expect(el.querySelector('[data-field="new-amount"]')).not.toBeNull();
    c.confirmReject(r);
    http.expectNone(`${base}/ordres-st/7/etapes/3/refuser`);
    expect(c.error()).toBeTruthy();
    c.newAmount = 5000;
    c.confirmReject(r);
    const req = http.expectOne(`${base}/ordres-st/7/etapes/3/refuser`);
    expect(req.request.body).toEqual({ commentaire: null, nouveauMontant: 5000 });
    req.flush({});
    http.expectOne(`${base}/ordres-st/a-valider`).flush([]);
  });

  it('refus hors négociation : motif obligatoire, pas de nouveau montant', () => {
    const r = row('FINALE', null);
    const f = create([r]);
    const c = f.componentInstance;
    c.startReject(r);
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('[data-field="new-amount"]')).toBeNull();
    c.confirmReject(r);
    http.expectNone(`${base}/ordres-st/7/etapes/2/refuser`);
    c.reason = 'Hors budget';
    c.confirmReject(r);
    const req = http.expectOne(`${base}/ordres-st/7/etapes/2/refuser`);
    expect(req.request.body).toEqual({ commentaire: 'Hors budget', nouveauMontant: null });
    req.flush({});
    http.expectOne(`${base}/ordres-st/a-valider`).flush([]);
  });
});
