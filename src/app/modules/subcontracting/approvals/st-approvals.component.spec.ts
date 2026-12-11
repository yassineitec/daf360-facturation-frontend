import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { StApprovalsComponent } from './st-approvals.component';
import { StPendingApprovalDto } from '../subcontracting.model';
import { environment } from '../../../../environments/environment';

const base = `${environment.factApiUrl}/api/fact`;

function row(phase: 'AVENANT' | 'FINALE', n: number | null): StPendingApprovalDto {
  return { stepId: phase === 'AVENANT' ? 1 : 2, ordreId: 7, referenceOst: 'OST-1', titre: 'Lot', affaireId: 25,
    affaireReference: 'AFF-1', sousTraitantName: 'Acme', phase, montant: 4200, devise: 'TND', montantEur: 1270,
    stepOrder: 1, stepCount: 2, roleCode: 'Chargé Financier', submittedAt: '2026-12-11T10:00:00',
    avenantId: n ? 5 : null, avenantNumero: n };
}

describe('StApprovalsComponent', () => {
  it('nomme les étapes d\'avenant avec leur numéro', () => {
    TestBed.configureTestingModule({
      imports: [StApprovalsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService(), provideRouter([])],
    });
    const t = TestBed.inject(TranslateService);
    t.setTranslation('fr', { SUBCONTRACTING: { WF: { PHASE: { AVENANT: 'Avenant', FINALE: 'Validation finale' } },
                                               AV: { NUMERO_SHORT: 'n°{{n}}' } } });
    t.use('fr');
    const http = TestBed.inject(HttpTestingController);
    const f = TestBed.createComponent(StApprovalsComponent);
    http.expectOne(`${base}/ordres-st/a-valider`).flush([row('AVENANT', 2), row('FINALE', null)]);
    f.detectChanges();
    const cells = Array.from((f.nativeElement as HTMLElement).querySelectorAll('[data-col="phase"]'))
      .map(c => (c.textContent ?? '').replace(/\s+/g, ' ').trim());
    expect(cells).toEqual(['Avenant n°2', 'Validation finale']);
  });
});
